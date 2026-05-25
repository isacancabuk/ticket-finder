import prisma from "../prisma.js";
import { getNextQueryToRun } from "../services/getNextQueryToRun.js";
import { runQuery } from "../services/runQuery.js";
import { runQueryGroup } from "../services/runQueryGroup.js";
import { buildNotificationDecision } from "../services/buildNotificationDecision.js";
import { buildTelegramMessage } from "../services/buildTelegramMessage.js";
import { sendTelegramMessage } from "../services/sendTelegramMessage.js";

const DEFAULT_TICK_INTERVAL_MS = 8 * 1000; // 8 seconds

/**
 * Domains that support grouped execution (European map-based availability API).
 * UK and MX use quickpicks pagination, FR and FIFA have special internal handling.
 */
const GROUPABLE_DOMAINS = ["DE", "ES", "NL", "PL", "BE", "SE", "CH"];

/**
 * Starts a scheduler lane.
 *
 * @param {string} lane - Lane identifier (e.g., 'uk', 'non-uk', 'all') for logging
 * @param {Function} querySelectorFn - Function that returns the next query to run
 *                                     (defaults to getNextQueryToRun for backward compatibility)
 * @param {number} tickIntervalMs - Tick interval in milliseconds (defaults to 8000ms)
 * @param {number} jitterMs - Random jitter added to each tick (0 = no jitter)
 */
export function startScheduler(
  lane = "all",
  querySelectorFn = getNextQueryToRun,
  tickIntervalMs = DEFAULT_TICK_INTERVAL_MS,
  jitterMs = 0,
) {
  let isRunning = false;

  const jitterStr = jitterMs > 0 ? ` + 0–${jitterMs}ms jitter` : "";
  console.log(
    `[scheduler-${lane}] Scheduler started (tick every ${tickIntervalMs}ms${jitterStr})`,
  );

  setInterval(async () => {
    if (isRunning) {
      console.log(`[scheduler-${lane}] Skipping tick (still running)`);
      return;
    }

    isRunning = true;

    try {
      // Apply random jitter before running the query
      if (jitterMs > 0) {
        const delay = Math.random() * jitterMs;
        await new Promise((r) => setTimeout(r, delay));
      }

      const query = await querySelectorFn();

      if (!query) {
        console.log(`[scheduler-${lane}] No active queries`);
        return;
      }

      let results;

      // ── Grouped execution for map-based EU domains ──────────
      if (GROUPABLE_DOMAINS.includes(query.domain)) {
        // Find sibling queries for the same event
        const siblings = await prisma.query.findMany({
          where: {
            eventId: query.eventId,
            domain: query.domain,
            status: { notIn: ["STOPPED", "PURCHASED"] },
          },
        });

        if (siblings.length > 1) {
          // Grouped execution — single fetch, multi-query evaluation
          console.log(
            `[scheduler-${lane}] 🔗 Grouped execution: ${siblings.length} queries for event ${query.eventId} (domain=${query.domain})`,
          );
          results = await runQueryGroup(siblings);
        } else {
          // Single query — use normal runQuery path
          console.log(
            `[scheduler-${lane}] Running query (domain=${query.domain} eventId=${query.eventId} eventName="${query.eventName || "Unknown Event"}" section=${query.section || "ALL"} priority=${query.priority ?? 5})`,
          );
          const result = await runQuery(query.id);
          results = [result];
        }
      } else if (query.domain === "FR") {
        // ── FR séance-based grouping ──────────────────────────
        // FR queries sharing the same eventId + seanceId (or eventDate
        // if no seanceId) are grouped. The FR fetcher uses frCache for
        // séance + pricing data, so sequential execution within a group
        // avoids redundant API calls for those layers.
        const groupKey = query.seanceId || query.eventDate || null;
        const siblingWhere = {
          eventId: query.eventId,
          domain: "FR",
          status: { notIn: ["STOPPED", "PURCHASED"] },
        };
        // Group by seanceId if available, otherwise by eventDate
        if (query.seanceId) {
          siblingWhere.seanceId = query.seanceId;
        } else if (query.eventDate) {
          siblingWhere.eventDate = query.eventDate;
          siblingWhere.seanceId = null;
        }

        const siblings = await prisma.query.findMany({ where: siblingWhere });

        if (siblings.length > 1) {
          console.log(
            `[scheduler-${lane}] 🔗 FR séance group: ${siblings.length} queries for event ${query.eventId} (séance=${groupKey || "default"})`,
          );
          results = [];
          for (const sibling of siblings) {
            try {
              console.log(
                `[scheduler-${lane}]   ├─ Running FR query ${sibling.id.slice(0, 8)}… section=${sibling.section || "ALL"} minSeats=${sibling.minSeats || 1}`,
              );
              const result = await runQuery(sibling.id);
              results.push(result);
            } catch (err) {
              console.error(
                `[scheduler-${lane}]   ├─ FR query ${sibling.id.slice(0, 8)}… failed: ${err.message}`,
              );
            }
          }
          console.log(
            `[scheduler-${lane}]   └─ FR group complete: ${results.length}/${siblings.length} queries processed`,
          );
        } else {
          console.log(
            `[scheduler-${lane}] Running query (domain=FR eventId=${query.eventId} eventName="${query.eventName || "Unknown Event"}" section=${query.section || "ALL"} priority=${query.priority ?? 5})`,
          );
          const result = await runQuery(query.id);
          results = [result];
        }
      } else {
        // Non-groupable domains (UK, MX, FIFA) — individual execution
        console.log(
          `[scheduler-${lane}] Running query (domain=${query.domain} eventId=${query.eventId} eventName="${query.eventName || "Unknown Event"}" section=${query.section || "ALL"} priority=${query.priority ?? 5})`,
        );
        const result = await runQuery(query.id);
        results = [result];
      }

      // ── Per-query notification decisions ────────────────────
      for (const result of results) {
        try {
          const decision = buildNotificationDecision(result);
          if (decision.shouldNotify) {
            const message = await buildTelegramMessage(result.updatedQuery);
            await sendTelegramMessage(message);
          }
        } catch (notifyErr) {
          console.error(
            `[scheduler-${lane}] Notification error:`,
            notifyErr.message,
          );
        }
      }
    } catch (err) {
      console.error(`[scheduler-${lane}] Error:`, err.message);
    } finally {
      isRunning = false;
    }
  }, tickIntervalMs);
}
