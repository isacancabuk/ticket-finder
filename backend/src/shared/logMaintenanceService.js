/**
 * Log Maintenance Service — Downsampling & Cleanup
 *
 * Periodically compacts old check-result logs to reduce database bloat.
 * Runs every 6 hours when the API server is active (mode = "all" or "api").
 *
 * Four-step pipeline:
 *   1. Garbage cleanup  — delete worthless rows older than 3 days
 *   2. Primary downsampling — compact CheckResult per (queryId, hour)
 *   3. Secondary downsampling — compact SecondaryCheckResult per (queryId, site, hour)
 *   4. Pricing cleanup — delete PricingCheckResult older than 30 days
 *
 * Safety:
 *   - Last 24 hours are NEVER touched (real-time data preserved)
 *   - All deletes are batched (5 000 rows max per DELETE) to avoid lock contention
 *   - Errors are caught per-batch; the service never crashes the process
 */

import prisma from "../prisma.js";

// ── Configuration ────────────────────────────────────────────────────────────
const BATCH_SIZE = 5000;
const BATCH_DELAY_MS = 100;                  // breathing room between batches
const INTERVAL_MS = 6 * 60 * 60 * 1000;     // 6 hours
const INITIAL_DELAY_MS = 60 * 1000;          // 60 seconds after startup

// ── Helpers ──────────────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Delete rows matching `whereClause` in batches of BATCH_SIZE.
 * Returns total deleted count.
 */
async function batchDelete(table, whereClause) {
  let totalDeleted = 0;
  let deleted;

  do {
    const result = await prisma.$executeRawUnsafe(`
      DELETE FROM "${table}"
      WHERE id IN (
        SELECT id FROM "${table}"
        WHERE ${whereClause}
        LIMIT ${BATCH_SIZE}
      )
    `);
    deleted = result;
    totalDeleted += deleted;

    if (deleted > 0) {
      await sleep(BATCH_DELAY_MS);
    }
  } while (deleted >= BATCH_SIZE);

  return totalDeleted;
}

// ── Step 1: Garbage Cleanup ──────────────────────────────────────────────────
/**
 * Delete rows older than 3 days that carry zero trend data:
 *   status = 'FINDING', placesCount IS NULL, foundPrice IS NULL
 */
async function cleanupGarbage() {
  console.log("[log-maintenance] Step 1: Garbage cleanup starting…");

  const primaryDeleted = await batchDelete(
    "CheckResult",
    `"checkedAt" < NOW() - INTERVAL '3 days'
     AND "status" = 'FINDING'
     AND "placesCount" IS NULL
     AND "foundPrice" IS NULL`
  );

  const secondaryDeleted = await batchDelete(
    "SecondaryCheckResult",
    `"checkedAt" < NOW() - INTERVAL '3 days'
     AND "status" = 'FINDING'
     AND "placesCount" IS NULL
     AND "foundPrice" IS NULL`
  );

  console.log(
    `[log-maintenance] Step 1 done — deleted ${primaryDeleted} primary, ${secondaryDeleted} secondary garbage rows.`
  );

  return { primaryDeleted, secondaryDeleted };
}

// ── Step 2: Primary Downsampling ─────────────────────────────────────────────
/**
 * For each (queryId, hour) bucket older than 24 h that has 2+ rows,
 * create one summary row and delete the rest.
 *
 * Summary row values:
 *   placesCount  → MAX(placesCount)
 *   foundPrice   → MIN(foundPrice)   — best price wins
 *   isAvailable  → BOOL_OR(isAvailable)
 *   status       → FOUND if any isAvailable, else FINDING
 *   checkedAt    → truncated to the hour
 */
async function downsamplePrimary() {
  console.log("[log-maintenance] Step 2: Primary downsampling starting…");

  // Find all (queryId, hour) groups older than 24h with 2+ rows
  const groups = await prisma.$queryRaw`
    SELECT
      "queryId",
      DATE_TRUNC('hour', "checkedAt") AS "bucket",
      COUNT(*)::int AS "cnt"
    FROM "CheckResult"
    WHERE "checkedAt" < NOW() - INTERVAL '24 hours'
    GROUP BY "queryId", DATE_TRUNC('hour', "checkedAt")
    HAVING COUNT(*) >= 2
    ORDER BY "bucket" ASC
  `;

  let summarized = 0;
  let deleted = 0;

  for (const group of groups) {
    try {
      // Compute aggregate values for this group
      const [agg] = await prisma.$queryRaw`
        SELECT
          MAX("placesCount")                                        AS "maxPlaces",
          MIN(CASE WHEN "foundPrice" > 0 THEN "foundPrice" END)     AS "minPrice",
          BOOL_OR("isAvailable")                                    AS "anyAvailable",
          BOOL_OR("priceExceeded")                                  AS "anyPriceExceeded",
          (ARRAY_AGG("eventName" ORDER BY "checkedAt" DESC)
            FILTER (WHERE "eventName" IS NOT NULL))[1]              AS "eventName",
          (ARRAY_AGG("foundSection" ORDER BY "checkedAt" DESC)
            FILTER (WHERE "foundSection" IS NOT NULL))[1]           AS "foundSection"
        FROM "CheckResult"
        WHERE "queryId" = ${group.queryId}
          AND DATE_TRUNC('hour', "checkedAt") = ${group.bucket}
      `;

      const isAvailable = agg.anyAvailable === true;
      const status = isAvailable ? "FOUND" : "FINDING";

      // Insert summary row
      await prisma.$executeRaw`
        INSERT INTO "CheckResult"
          ("id", "queryId", "checkedAt", "status", "isAvailable",
           "foundPrice", "priceExceeded", "foundSection", "placesCount", "eventName")
        VALUES (
          gen_random_uuid(),
          ${group.queryId},
          ${group.bucket},
          ${status}::"QueryStatus",
          ${isAvailable},
          ${agg.minPrice ? Number(agg.minPrice) : null}::int,
          ${agg.anyPriceExceeded === true},
          ${agg.foundSection || null},
          ${agg.maxPlaces !== null ? Number(agg.maxPlaces) : null}::int,
          ${agg.eventName || null}
        )
      `;

      summarized++;

      // Delete ALL original rows for this group (the summary has a new id)
      const del = await prisma.$executeRaw`
        DELETE FROM "CheckResult"
        WHERE "queryId" = ${group.queryId}
          AND DATE_TRUNC('hour', "checkedAt") = ${group.bucket}
          AND "checkedAt" != ${group.bucket}
      `;
      deleted += del;

      // Breathe
      if (summarized % 100 === 0) {
        await sleep(BATCH_DELAY_MS);
      }
    } catch (err) {
      console.error(
        `[log-maintenance] Primary downsample error for queryId=${group.queryId} bucket=${group.bucket}:`,
        err.message
      );
    }
  }

  console.log(
    `[log-maintenance] Step 2 done — ${summarized} hourly summaries created, ${deleted} redundant primary rows deleted.`
  );

  return { summarized, deleted };
}

// ── Step 3: Secondary Downsampling ───────────────────────────────────────────
/**
 * Same logic as primary but grouped by (queryId, site, hour).
 * Additional field: totalPlacesCount → MAX(totalPlacesCount).
 * Site segregation guarantees data from different sites is NEVER mixed.
 */
async function downsampleSecondary() {
  console.log("[log-maintenance] Step 3: Secondary downsampling starting…");

  const groups = await prisma.$queryRaw`
    SELECT
      "queryId",
      "site",
      DATE_TRUNC('hour', "checkedAt") AS "bucket",
      COUNT(*)::int AS "cnt"
    FROM "SecondaryCheckResult"
    WHERE "checkedAt" < NOW() - INTERVAL '24 hours'
    GROUP BY "queryId", "site", DATE_TRUNC('hour', "checkedAt")
    HAVING COUNT(*) >= 2
    ORDER BY "bucket" ASC
  `;

  let summarized = 0;
  let deleted = 0;

  for (const group of groups) {
    try {
      const siteVal = group.site || null;

      // Build site filter — handle NULL site gracefully
      const [agg] = siteVal
        ? await prisma.$queryRaw`
            SELECT
              MAX("placesCount")                                        AS "maxPlaces",
              MAX("totalPlacesCount")                                   AS "maxTotalPlaces",
              MIN(CASE WHEN "foundPrice" > 0 THEN "foundPrice" END)     AS "minPrice",
              BOOL_OR("isAvailable")                                    AS "anyAvailable",
              BOOL_OR("priceExceeded")                                  AS "anyPriceExceeded",
              (ARRAY_AGG("foundSection" ORDER BY "checkedAt" DESC)
                FILTER (WHERE "foundSection" IS NOT NULL))[1]           AS "foundSection",
              (ARRAY_AGG("foundQuantity" ORDER BY "checkedAt" DESC)
                FILTER (WHERE "foundQuantity" IS NOT NULL))[1]          AS "foundQuantity"
            FROM "SecondaryCheckResult"
            WHERE "queryId" = ${group.queryId}
              AND "site" = ${siteVal}
              AND DATE_TRUNC('hour', "checkedAt") = ${group.bucket}
          `
        : await prisma.$queryRaw`
            SELECT
              MAX("placesCount")                                        AS "maxPlaces",
              MAX("totalPlacesCount")                                   AS "maxTotalPlaces",
              MIN(CASE WHEN "foundPrice" > 0 THEN "foundPrice" END)     AS "minPrice",
              BOOL_OR("isAvailable")                                    AS "anyAvailable",
              BOOL_OR("priceExceeded")                                  AS "anyPriceExceeded",
              (ARRAY_AGG("foundSection" ORDER BY "checkedAt" DESC)
                FILTER (WHERE "foundSection" IS NOT NULL))[1]           AS "foundSection",
              (ARRAY_AGG("foundQuantity" ORDER BY "checkedAt" DESC)
                FILTER (WHERE "foundQuantity" IS NOT NULL))[1]          AS "foundQuantity"
            FROM "SecondaryCheckResult"
            WHERE "queryId" = ${group.queryId}
              AND "site" IS NULL
              AND DATE_TRUNC('hour', "checkedAt") = ${group.bucket}
          `;

      const isAvailable = agg.anyAvailable === true;
      const status = isAvailable ? "FOUND" : "FINDING";

      // Insert summary row
      await prisma.$executeRaw`
        INSERT INTO "SecondaryCheckResult"
          ("id", "queryId", "checkedAt", "status", "isAvailable",
           "foundPrice", "priceExceeded", "foundSection",
           "placesCount", "totalPlacesCount", "foundQuantity", "site")
        VALUES (
          gen_random_uuid(),
          ${group.queryId},
          ${group.bucket},
          ${status}::"QueryStatus",
          ${isAvailable},
          ${agg.minPrice ? Number(agg.minPrice) : null}::int,
          ${agg.anyPriceExceeded === true},
          ${agg.foundSection || null},
          ${agg.maxPlaces !== null ? Number(agg.maxPlaces) : null}::int,
          ${agg.maxTotalPlaces !== null ? Number(agg.maxTotalPlaces) : null}::int,
          ${agg.foundQuantity !== null ? Number(agg.foundQuantity) : null}::int,
          ${siteVal}
        )
      `;

      summarized++;

      // Delete ALL original rows for this group
      const del = siteVal
        ? await prisma.$executeRaw`
            DELETE FROM "SecondaryCheckResult"
            WHERE "queryId" = ${group.queryId}
              AND "site" = ${siteVal}
              AND DATE_TRUNC('hour', "checkedAt") = ${group.bucket}
              AND "checkedAt" != ${group.bucket}
          `
        : await prisma.$executeRaw`
            DELETE FROM "SecondaryCheckResult"
            WHERE "queryId" = ${group.queryId}
              AND "site" IS NULL
              AND DATE_TRUNC('hour', "checkedAt") = ${group.bucket}
              AND "checkedAt" != ${group.bucket}
          `;
      deleted += del;

      if (summarized % 100 === 0) {
        await sleep(BATCH_DELAY_MS);
      }
    } catch (err) {
      console.error(
        `[log-maintenance] Secondary downsample error for queryId=${group.queryId} site=${group.site} bucket=${group.bucket}:`,
        err.message
      );
    }
  }

  console.log(
    `[log-maintenance] Step 3 done — ${summarized} hourly summaries created, ${deleted} redundant secondary rows deleted.`
  );

  return { summarized, deleted };
}
// ── Step 4: Listing pricing check kayıtları ──────────────────────────────────
/**
 * PricingCheckResult 30 gün tutulur (backend-scheduler.md §8 Karar 2, §15 Karar 5).
 * Snapshot'lar (fiyat geçmişi) kalıcıdır, silinmez.
 */
async function cleanupPricingChecks() {
  const deleted = await batchDelete("PricingCheckResult", `"checkedAt" < NOW() - INTERVAL '30 days'`);
  console.log(`[log-maintenance] Step 4 done — deleted ${deleted} pricing check rows older than 30 days.`);
  return { deleted };
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Run the full maintenance pipeline once.
 * Safe to call manually for testing.
 */
export async function runLogMaintenance() {
  const startTime = Date.now();
  console.log("[log-maintenance] ═══ Maintenance cycle starting ═══");

  try {
    const garbage = await cleanupGarbage();
    const primary = await downsamplePrimary();
    const secondary = await downsampleSecondary();
    const pricing = await cleanupPricingChecks();

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(
      `[log-maintenance] ═══ Cycle complete in ${elapsed}s ═══\n` +
      `  Garbage:   ${garbage.primaryDeleted + garbage.secondaryDeleted} rows deleted\n` +
      `  Primary:   ${primary.summarized} summaries, ${primary.deleted} rows deleted\n` +
      `  Secondary: ${secondary.summarized} summaries, ${secondary.deleted} rows deleted\n` +
      `  Pricing:   ${pricing.deleted} check rows deleted`
    );
  } catch (err) {
    console.error("[log-maintenance] Fatal error in maintenance cycle:", err.message);
  }
}

/**
 * Start the periodic maintenance loop.
 * First run after INITIAL_DELAY_MS, then every INTERVAL_MS.
 */
export function startLogMaintenance() {
  console.log(
    `[log-maintenance] Scheduled — first run in ${INITIAL_DELAY_MS / 1000}s, then every ${INTERVAL_MS / 3600000}h.`
  );

  setTimeout(async () => {
    await runLogMaintenance();
    setInterval(() => runLogMaintenance(), INTERVAL_MS);
  }, INITIAL_DELAY_MS);
}
