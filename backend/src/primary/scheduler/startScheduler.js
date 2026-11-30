import prisma from "../../prisma.js";
import { getNextQueryToRun } from "../services/getNextQueryToRun.js";
import { runQuery } from "../services/runQuery.js";
import { runQueryGroup } from "../services/runQueryGroup.js";
import { buildNotificationDecision } from "../services/buildNotificationDecision.js";
import { buildTelegramMessage } from "../services/buildTelegramMessage.js";
import { sendTelegramMessage } from "../services/sendTelegramMessage.js";
import { runNextPricingJob, startPricingHousekeeping } from "../../pricing/scheduler/pricingJobs.js";
import {
  ensureTmCookiesReadyForQuery,
  startTmCookieMonitor,
  waitForActiveTmHarvest,
} from "../utils/tmCookieHarvester.js";
import {
  getFrGlobalCooldownSec,
  syncFrHarvesterState,
} from "../utils/frProxyClient.js";
import {
  getEventimGlobalCooldownSec,
  syncEventimHarvesterState,
} from "../utils/eventimTokenProvider.js";
import {
  markTickEnd,
  markTickStart,
  recordSiteResult,
  recordTick,
  siteOfQuery,
  summarizePrimaryResults,
} from "../../shared/health/heartbeat.js";

const DEFAULT_TICK_INTERVAL_MS = 8 * 1000; // 8 seconds

/**
 * Domains that support grouped execution (European map-based availability API).
 * UK and MX use quickpicks pagination, FR has séance-based grouping,
 * FIFA has eventId-based grouping with shared availability data.
 */
const GROUPABLE_DOMAINS = ["DE", "ES", "NL", "PL", "BE", "SE", "CH", "AT", "DK", "CZ", "AE", "FI"];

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
  startPricingHousekeeping("ticketmaster", { lane });
  startTmCookieMonitor(lane);

  setInterval(async () => {
    if (isRunning) {
      console.log(`[scheduler-${lane}] Skipping tick (still running)`);
      return;
    }

    isRunning = true;
    markTickStart();

    try {
      // Apply random jitter before running the query
      if (jitterMs > 0) {
        const delay = Math.random() * jitterMs;
        await new Promise((r) => setTimeout(r, delay));
      }

      // Cookie yenilemesi devam ediyorsa aynı anda API isteği atıp IP'yi yormamak için bitmesini bekle
      await waitForActiveTmHarvest();

      // FR lane: harvester global devre kesicideyse hiç sorgu/DB yükü oluşturmadan tick'i atla
      if (lane === "fr") {
        await syncFrHarvesterState();
        const globalSec = getFrGlobalCooldownSec();
        if (globalSec > 0) {
          console.log(`[scheduler-${lane}] ⏸ Global blok bekleme süresi aktif (${globalSec}s) — tick atlandı`);
          recordTick("blocked", `FR global blok (${globalSec}s kaldı)`);
          return;
        }
      }

      // Eventim lane: harvester global güvenlik bloğundaysa Akamai soğuması bitene kadar tick'i atla
      if (lane === "eventim") {
        await syncEventimHarvesterState();
        const globalSec = getEventimGlobalCooldownSec();
        if (globalSec > 0) {
          console.log(`[scheduler-${lane}] ⏸ Eventim global blok bekleme süresi aktif (${globalSec}s) — tick atlandı`);
          recordTick("blocked", `Eventim global blok (${globalSec}s kaldı)`);
          return;
        }
      }

      // Listing pricing: bu lane'in Ticketmaster domain'lerinde zamanı gelmiş pricing işi varsa önce o
      // (PRICING_ENABLED=true iken; backend-scheduler.md §14 Karar 10)
      if (await runNextPricingJob("ticketmaster", { lane })) {
        recordTick("ok");
        return;
      }

      const query = await querySelectorFn();

      if (!query) {
        console.log(`[scheduler-${lane}] No active queries`);
        recordTick("ok");
        return;
      }

      // Sorgunun çalışacağı TM domain'inin cookie'si >6sa (kesin ölü) ise 403 fırtınası yaratmadan önce yenilemeyi bekle
      if (!(await ensureTmCookiesReadyForQuery(query.domain, lane))) {
        recordTick("blocked", `${query.domain} TM cookie'si hazır değil (yenileme bekleniyor)`);
        return;
      }

      let results;

      // ── Grouped execution for map-based EU domains ──────────
      if (query.site === "TICKETMASTER" && GROUPABLE_DOMAINS.includes(query.domain)) {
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
            `[scheduler-${lane}] 🎫 Running query → "${query.eventName || "Unknown Event"}"`,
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
          const eventName = query.eventName || "Unknown Event";
          console.log(
            `[scheduler-${lane}] 🔗 FR séance group: ${siblings.length} queries for "${eventName}" (eventId=${query.eventId}, séance=${groupKey || "default"})`,
          );
          results = [];
          const queryCount = siblings.length;

          for (let i = 0; i < queryCount; i++) {
            const sibling = siblings[i];
            const isLast = i === queryCount - 1;
            const treeChar = isLast ? "└─" : "├─";
            const sectionLabel = sibling.section || "Tümü";
            const seatsLabel = sibling.minSeats || 1;
            const priceLabel = sibling.maxPrice
              ? `${(sibling.maxPrice / 100).toFixed(0)}€`
              : "∞";

            try {
              const result = await runQuery(sibling.id);
              results.push(result);

              // Build match label matching runQueryGroup style
              let matchLabel;
              if (result.currentStatus === "ERROR") {
                matchLabel = `⚠️ ERROR (${result.errorMessage || "unknown"})`;
              } else if (result.currentIsAvailable) {
                const priceStr = result.foundPrice != null && result.foundPrice !== -1
                  ? `€${(result.foundPrice / 100).toFixed(2)}`
                  : "fiyat yok";
                const sectionStr = result.updatedQuery?.foundSection || "—";
                matchLabel = `✅ MATCH (${priceStr} in ${sectionStr})`;
              } else if (result.priceExceeded) {
                const priceStr = result.foundPrice != null
                  ? `€${(result.foundPrice / 100).toFixed(2)}`
                  : "—";
                matchLabel = `⚠️ PRICE_EXCEEDED (${priceStr})`;
              } else {
                matchLabel = "❌ NO MATCH";
              }

              console.log(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ${matchLabel}`,
              );

              // Geçici blok / kuyruk / harvester kapalı: kalan kardeş sorguları aynı turda tekrar vurma
              const hitFrInfraStop =
                result.errorCategory === "COOLDOWN_SKIP" ||
                Boolean(result._frGlobalBlock) ||
                (result.currentStatus === "ERROR" && /FR_BLOCK|FR_QUEUE|FR_HARVESTER_DOWN/.test(result.errorMessage || ""));
              if (hitFrInfraStop && !isLast) {
                const remainingIds = siblings.slice(i + 1).map((s) => s.id);
                console.log(
                  `[scheduler-${lane}]   ⏭️ Kalan ${remainingIds.length} kardeş sorgu geçici engel nedeniyle atlandı`,
                );
                // Atlanan kardeşlerin lastCheckedAt değerini güncelle (status ve CheckResult'a dokunmadan)
                // ki bir sonraki tick'te aynı bloklu grup tekrar kuyruğun en başına yapışmasın
                if (remainingIds.length > 0) {
                  await prisma.query
                    .updateMany({
                      where: { id: { in: remainingIds } },
                      data: { lastCheckedAt: new Date() },
                    })
                    .catch(() => {});
                }
                break;
              }
            } catch (err) {
              console.error(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ⚠️ FAILED: ${err.message}`,
              );
            }
          }
        } else {
          console.log(
            `[scheduler-${lane}] 🎫 Running query → "${query.eventName || "Unknown Event"}"`,
          );
          const result = await runQuery(query.id);
          results = [result];
        }
      } else if (query.domain === "SG") {
        // ── SG eventId + seanceId grouping ────────────────────
        const siblingWhere = {
          eventId: query.eventId,
          domain: "SG",
          status: { notIn: ["STOPPED", "PURCHASED"] },
        };
        if (query.seanceId) {
          siblingWhere.seanceId = query.seanceId;
        } else {
          siblingWhere.seanceId = null;
        }
        const siblings = await prisma.query.findMany({ where: siblingWhere });

        if (siblings.length > 1) {
          const eventName = query.eventName || "Unknown Event";
          console.log(
            `[scheduler-${lane}] 🇸🇬 SG grouped execution: ${siblings.length} queries for "${eventName}" (eventId=${query.eventId}, seanceId=${query.seanceId || "default"})`,
          );
          results = [];
          let sharedData = null;
          const queryCount = siblings.length;

          for (let i = 0; i < queryCount; i++) {
            const sibling = siblings[i];
            const isLast = i === queryCount - 1;
            const treeChar = isLast ? "└─" : "├─";
            const sectionLabel = sibling.section || "Tümü";
            const seatsLabel = sibling.minSeats || 1;
            const priceLabel = sibling.maxPrice
              ? `S$${(sibling.maxPrice / 100).toFixed(0)}`
              : "∞";

            try {
              const result = await runQuery(sibling.id, {
                sgSharedData: sharedData,
              });
              results.push(result);

              if (!sharedData && result._sgSharedPayload) {
                sharedData = result._sgSharedPayload;
              }

              let matchLabel;
              if (result.currentStatus === "ERROR") {
                matchLabel = `⚠️ ERROR (${result.errorMessage || "unknown"})`;
              } else if (result.currentIsAvailable) {
                const priceStr =
                  result.foundPrice != null && result.foundPrice !== -1
                    ? `S$${(result.foundPrice / 100).toFixed(2)}`
                    : "fiyat yok";
                const sectionStr = result.updatedQuery?.foundSection || "—";
                matchLabel = `✅ MATCH (${priceStr} in ${sectionStr})`;
              } else if (result.priceExceeded) {
                const priceStr =
                  result.foundPrice != null
                    ? `S$${(result.foundPrice / 100).toFixed(2)}`
                    : "—";
                matchLabel = `⚠️ PRICE_EXCEEDED (${priceStr})`;
              } else {
                matchLabel = "❌ NO MATCH";
              }

              console.log(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ${matchLabel}`,
              );

              if (
                (result.errorCategory === "COOLDOWN_SKIP" ||
                  result.errorCategory === "BLOCK" ||
                  result.errorCategory === "SG_QUEUE") &&
                !isLast
              ) {
                const remainingIds = siblings.slice(i + 1).map((s) => s.id);
                if (remainingIds.length > 0) {
                  await prisma.query
                    .updateMany({
                      where: { id: { in: remainingIds } },
                      data: { lastCheckedAt: new Date() },
                    })
                    .catch(() => {});
                }
                break;
              }
            } catch (err) {
              console.error(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ⚠️ FAILED: ${err.message}`,
              );
            }
          }
        } else {
          console.log(
            `[scheduler-${lane}] 🎫 Running query → "${query.eventName || "Unknown Event"}"`,
          );
          const result = await runQuery(query.id);
          results = [result];
        }
      } else if (query.domain === "FIFA") {
        // ── FIFA eventId-based grouping ───────────────────────
        // FIFA availability API returns ALL categories in a single response.
        // First sibling makes the full API call (cookies, rate limit, metadata, availability).
        // Remaining siblings reuse the shared availability data for evaluation only (no HTTP calls).
        const siblings = await prisma.query.findMany({
          where: {
            eventId: query.eventId,
            domain: "FIFA",
            status: { notIn: ["STOPPED", "PURCHASED"] },
          },
        });

        if (siblings.length > 1) {
          const eventName = query.eventName || "Unknown Event";
          console.log(
            `[scheduler-${lane}] 🔗 FIFA grouped execution: ${siblings.length} queries for "${eventName}" (eventId=${query.eventId})`,
          );
          results = [];
          let sharedData = null;
          const queryCount = siblings.length;

          for (let i = 0; i < queryCount; i++) {
            const sibling = siblings[i];
            const isLast = i === queryCount - 1;
            const treeChar = isLast ? "└─" : "├─";
            const sectionLabel = sibling.section || "Tümü";
            const seatsLabel = sibling.minSeats || 1;
            const priceLabel = sibling.maxPrice
              ? `$${(sibling.maxPrice / 100).toFixed(0)}`
              : "∞";

            try {
              // First sibling: full API call. Remaining: shared data evaluation only.
              const result = await runQuery(sibling.id, {
                fifaSharedData: sharedData,
              });
              results.push(result);

              // Capture shared payload from first successful result
              if (!sharedData && result._fifaSharedPayload) {
                sharedData = result._fifaSharedPayload;
                console.log(
                  `[scheduler-${lane}]   ⚡ Captured shared availability data from leader query`,
                );
              }

              // Build match label
              let matchLabel;
              if (result.currentStatus === "ERROR") {
                matchLabel = `⚠️ ERROR (${result.errorMessage || "unknown"})`;
              } else if (result.currentIsAvailable) {
                const priceStr = result.foundPrice != null && result.foundPrice !== -1
                  ? `$${(result.foundPrice / 100).toFixed(2)}`
                  : "fiyat yok";
                const sectionStr = result.updatedQuery?.foundSection || "—";
                matchLabel = `✅ MATCH (${priceStr} in ${sectionStr})`;
              } else if (result.priceExceeded) {
                const priceStr = result.foundPrice != null
                  ? `$${(result.foundPrice / 100).toFixed(2)}`
                  : "—";
                matchLabel = `⚠️ PRICE_EXCEEDED (${priceStr})`;
              } else {
                matchLabel = "❌ NO MATCH";
              }

              console.log(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ${matchLabel}`,
              );
            } catch (err) {
              console.error(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ⚠️ FAILED: ${err.message}`,
              );
            }
          }
        } else {
          // Single FIFA query — normal path
          console.log(
            `[scheduler-${lane}] 🎫 Running query → "${query.eventName || "Unknown Event"}"`,
          );
          const result = await runQuery(query.id);
          results = [result];
        }
      } else if (query.domain === "FIFA_SHOP") {
        // ── FIFA Shop eventId-based grouping ───────────────────
        // Same pattern as FIFA resale — availability API returns ALL categories
        // in a single response. First sibling makes the full API call,
        // remaining siblings reuse the shared availability data.
        const siblings = await prisma.query.findMany({
          where: {
            eventId: query.eventId,
            domain: "FIFA_SHOP",
            status: { notIn: ["STOPPED", "PURCHASED"] },
          },
        });

        if (siblings.length > 1) {
          const eventName = query.eventName || "Unknown Event";
          console.log(
            `[scheduler-${lane}] 🔗 FIFA Shop grouped execution: ${siblings.length} queries for "${eventName}" (eventId=${query.eventId})`,
          );
          results = [];
          let sharedData = null;
          const queryCount = siblings.length;

          for (let i = 0; i < queryCount; i++) {
            const sibling = siblings[i];
            const isLast = i === queryCount - 1;
            const treeChar = isLast ? "└─" : "├─";
            const sectionLabel = sibling.section || "Tümü";
            const seatsLabel = sibling.minSeats || 1;
            const priceLabel = sibling.maxPrice
              ? `$${(sibling.maxPrice / 100).toFixed(0)}`
              : "∞";

            try {
              // First sibling: full API call. Remaining: shared data evaluation only.
              const result = await runQuery(sibling.id, {
                fifaShopSharedData: sharedData,
              });
              results.push(result);

              // Capture shared payload from first successful result
              if (!sharedData && result._fifaShopSharedPayload) {
                sharedData = result._fifaShopSharedPayload;
                console.log(
                  `[scheduler-${lane}]   ⚡ Captured shared availability data from leader query`,
                );
              }

              // Build match label
              let matchLabel;
              if (result.currentStatus === "ERROR") {
                matchLabel = `⚠️ ERROR (${result.errorMessage || "unknown"})`;
              } else if (result.currentIsAvailable) {
                const priceStr = result.foundPrice != null && result.foundPrice !== -1
                  ? `$${(result.foundPrice / 100).toFixed(2)}`
                  : "fiyat yok";
                const sectionStr = result.updatedQuery?.foundSection || "—";
                matchLabel = `✅ MATCH (${priceStr} in ${sectionStr})`;
              } else if (result.priceExceeded) {
                const priceStr = result.foundPrice != null
                  ? `$${(result.foundPrice / 100).toFixed(2)}`
                  : "—";
                matchLabel = `⚠️ PRICE_EXCEEDED (${priceStr})`;
              } else {
                matchLabel = "❌ NO MATCH";
              }

              console.log(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ${matchLabel}`,
              );
            } catch (err) {
              console.error(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ⚠️ FAILED: ${err.message}`,
              );
            }
          }
        } else {
          // Single FIFA Shop query — normal path
          console.log(
            `[scheduler-${lane}] 🎫 Running query → "${query.eventName || "Unknown Event"}"`,
          );
          const result = await runQuery(query.id);
          results = [result];
        }
      } else if (query.domain === "ANDRE") {
        // ── ANDRE eventId-based grouping ───────────────────────
        // Paylogic seating API returns ALL sections in a single response.
        // First sibling makes the full API call (sales → storefront → seating).
        // Remaining siblings reuse the shared data for evaluation only (no HTTP calls).
        const siblings = await prisma.query.findMany({
          where: {
            eventId: query.eventId,
            domain: "ANDRE",
            status: { notIn: ["STOPPED", "PURCHASED"] },
          },
        });

        if (siblings.length > 1) {
          const eventName = query.eventName || "Unknown Event";
          console.log(
            `[scheduler-${lane}] 🎻 ANDRE grouped execution: ${siblings.length} queries for "${eventName}" (eventId=${query.eventId})`,
          );
          results = [];
          let sharedData = null;
          const queryCount = siblings.length;

          for (let i = 0; i < queryCount; i++) {
            const sibling = siblings[i];
            const isLast = i === queryCount - 1;
            const treeChar = isLast ? "└─" : "├─";
            const sectionLabel = sibling.section || "Tümü";
            const seatsLabel = sibling.minSeats || 1;
            const priceLabel = sibling.maxPrice
              ? `€${(sibling.maxPrice / 100).toFixed(0)}`
              : "∞";

            try {
              // First sibling: full API call. Remaining: shared data evaluation only.
              const result = await runQuery(sibling.id, {
                andreSharedData: sharedData,
              });
              results.push(result);

              // Capture shared payload from first successful result
              if (!sharedData && result._andreSharedPayload) {
                sharedData = result._andreSharedPayload;
                console.log(
                  `[scheduler-${lane}]   ⚡ Captured shared Paylogic data from leader query`,
                );
              }

              // Build match label
              let matchLabel;
              if (result.currentStatus === "ERROR") {
                matchLabel = `⚠️ ERROR (${result.errorMessage || "unknown"})`;
              } else if (result.currentIsAvailable) {
                const priceStr = result.foundPrice != null && result.foundPrice !== -1
                  ? `€${(result.foundPrice / 100).toFixed(2)}`
                  : "fiyat yok";
                const sectionStr = result.updatedQuery?.foundSection || "—";
                matchLabel = `✅ MATCH (${priceStr} in ${sectionStr})`;
              } else if (result.priceExceeded) {
                const priceStr = result.foundPrice != null
                  ? `€${(result.foundPrice / 100).toFixed(2)}`
                  : "—";
                matchLabel = `⚠️ PRICE_EXCEEDED (${priceStr})`;
              } else {
                matchLabel = "❌ NO MATCH";
              }

              console.log(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ${matchLabel}`,
              );
            } catch (err) {
              console.error(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ⚠️ FAILED: ${err.message}`,
              );
            }
          }
        } else {
          // Single ANDRE query — normal path
          console.log(
            `[scheduler-${lane}] 🎻 Running query → "${query.eventName || "Unknown Event"}"`,
          );
          const result = await runQuery(query.id);
          results = [result];
        }
      } else if (query.site === "EVENTIM") {
        // ── Eventim (eventim.de vb.) etkinlik bazlı gruplama ───
        // Aynı etkinliğin (eventId + domain + site=EVENTIM) sorguları art arda çalışır;
        // 30 sn shortCache + harvester token/resale cache'i grup içinde paylaşılır.
        const siblings = await prisma.query.findMany({
          where: {
            eventId: query.eventId,
            domain: query.domain,
            site: "EVENTIM",
            status: { notIn: ["STOPPED", "PURCHASED"] },
          },
          orderBy: { createdAt: "asc" },
        });

        if (siblings.length > 1) {
          console.log(
            `[scheduler-${lane}] 🎪 Eventim etkinlik grubu: ${siblings.length} sorgu → "${query.eventName || "Unknown Event"}" (eventId=${query.eventId})`,
          );
          results = [];
          for (let i = 0; i < siblings.length; i++) {
            const sibling = siblings[i];
            const treeChar = i === siblings.length - 1 ? "└─" : "├─";
            const label = `Query ${sibling.id.slice(0, 8)}… (Section=${sibling.section || "Tümü"}, MinSeats=${sibling.minSeats || 1}, MaxPrice=${sibling.maxPrice ? `${(sibling.maxPrice / 100).toFixed(0)}€` : "∞"})`;
            try {
              const result = await runQuery(sibling.id);
              results.push(result);

              let matchLabel;
              if (result.currentStatus === "ERROR") {
                matchLabel = `⚠️ ERROR (${result.errorMessage || "unknown"})`;
              } else if (result.currentIsAvailable) {
                const priceStr = result.foundPrice != null && result.foundPrice !== -1
                  ? `€${(result.foundPrice / 100).toFixed(2)}`
                  : "fiyat yok";
                matchLabel = `✅ MATCH (${priceStr} in ${result.updatedQuery?.foundSection || "—"})`;
              } else if (result.priceExceeded) {
                matchLabel = `⚠️ PRICE_EXCEEDED (${result.foundPrice != null ? `€${(result.foundPrice / 100).toFixed(2)}` : "—"})`;
              } else {
                matchLabel = "❌ NO MATCH";
              }
              console.log(`[scheduler-${lane}]   ${treeChar} ${label} → ${matchLabel}`);

              if (
                i < siblings.length - 1 &&
                result.currentStatus === "ERROR" &&
                /TOKEN_HARVEST_FAILED|HARVESTER_DOWN|Access Denied|güvenlik bloğu|soğumada|cooldown/i.test(
                  result.errorMessage || "",
                )
              ) {
                const remainingIds = siblings.slice(i + 1).map((s) => s.id);
                console.log(
                  `[scheduler-${lane}]   ⏭️ Kalan ${remainingIds.length} kardeş sorgu harvester bloğu nedeniyle atlandı`,
                );
                await prisma.query
                  .updateMany({
                    where: { id: { in: remainingIds } },
                    data: { lastCheckedAt: new Date() },
                  })
                  .catch(() => {});
                break;
              }
            } catch (err) {
              console.error(`[scheduler-${lane}]   ${treeChar} ${label} → ⚠️ FAILED: ${err.message}`);
            }
          }
        } else {
          console.log(
            `[scheduler-${lane}] 🎪 Running query → "${query.eventName || "Unknown Event"}"`,
          );
          const result = await runQuery(query.id);
          results = [result];
        }
      } else if (query.domain === "IT") {
        // ── IT (TicketOne / Ticketmaster IT / Shop IT / Fansale) etkinlik bazlı gruplama ──
        // Aynı etkinliğin (eventId + site) sorguları art arda çalışır. Fetcher'lar availability
        // yanıtlarını 30 sn paylaştığı (shortCache.js) ve TicketOne token'ları cache'lendiği için
        // grubun tamamı tek veri çekimiyle değerlendirilir.
        const siblings = await prisma.query.findMany({
          where: {
            eventId: query.eventId,
            domain: "IT",
            site: query.site,
            status: { notIn: ["STOPPED", "PURCHASED"] },
          },
          orderBy: { createdAt: "asc" },
        });

        if (siblings.length > 1) {
          console.log(
            `[scheduler-${lane}] 🔗 IT etkinlik grubu: ${siblings.length} sorgu → "${query.eventName || "Unknown Event"}" (${query.site}, eventId=${query.eventId})`,
          );
          results = [];
          for (let i = 0; i < siblings.length; i++) {
            const sibling = siblings[i];
            const treeChar = i === siblings.length - 1 ? "└─" : "├─";
            const label = `Query ${sibling.id.slice(0, 8)}… (Section=${sibling.section || "Tümü"}, MinSeats=${sibling.minSeats || 1}, MaxPrice=${sibling.maxPrice ? `${(sibling.maxPrice / 100).toFixed(0)}€` : "∞"})`;
            try {
              const result = await runQuery(sibling.id);
              results.push(result);

              let matchLabel;
              if (result.currentStatus === "ERROR") {
                matchLabel = `⚠️ ERROR (${result.errorMessage || "unknown"})`;
              } else if (result.currentIsAvailable) {
                const priceStr = result.foundPrice != null && result.foundPrice !== -1
                  ? `€${(result.foundPrice / 100).toFixed(2)}`
                  : "fiyat yok";
                matchLabel = `✅ MATCH (${priceStr} in ${result.updatedQuery?.foundSection || "—"})`;
              } else if (result.priceExceeded) {
                matchLabel = `⚠️ PRICE_EXCEEDED (${result.foundPrice != null ? `€${(result.foundPrice / 100).toFixed(2)}` : "—"})`;
              } else {
                matchLabel = "❌ NO MATCH";
              }
              console.log(`[scheduler-${lane}]   ${treeChar} ${label} → ${matchLabel}`);

              if (
                i < siblings.length - 1 &&
                result.currentStatus === "ERROR" &&
                /TOKEN_HARVEST_FAILED|HARVESTER_DOWN|Access Denied|güvenlik bloğu|soğumada|cooldown/i.test(
                  result.errorMessage || "",
                )
              ) {
                const remainingIds = siblings.slice(i + 1).map((s) => s.id);
                console.log(
                  `[scheduler-${lane}]   ⏭️ Kalan ${remainingIds.length} kardeş sorgu harvester bloğu nedeniyle atlandı`,
                );
                await prisma.query
                  .updateMany({
                    where: { id: { in: remainingIds } },
                    data: { lastCheckedAt: new Date() },
                  })
                  .catch(() => {});
                break;
              }
            } catch (err) {
              console.error(`[scheduler-${lane}]   ${treeChar} ${label} → ⚠️ FAILED: ${err.message}`);
            }
          }
        } else {
          console.log(
            `[scheduler-${lane}] 🎫 Running query → "${query.eventName || "Unknown Event"}"`,
          );
          const result = await runQuery(query.id);
          results = [result];
        }
      } else if (query.domain === "FEVER") {
        // ── FEVER eventId-based grouping ───────────────────────
        // Fever SSR page returns all categories/waves/dates in one HTML fetch.
        // First sibling makes the HTTP call; remaining siblings reuse _feverSharedPayload.
        const siblings = await prisma.query.findMany({
          where: {
            eventId: query.eventId,
            domain: "FEVER",
            status: { notIn: ["STOPPED", "PURCHASED"] },
          },
          orderBy: { createdAt: "asc" },
        });

        if (siblings.length > 1) {
          const eventName = query.eventName || "Unknown Event";
          console.log(
            `[scheduler-${lane}] 🔥 FEVER grouped execution: ${siblings.length} queries for "${eventName}" (eventId=${query.eventId})`,
          );
          results = [];
          let sharedData = null;

          for (let i = 0; i < siblings.length; i++) {
            const sibling = siblings[i];
            const treeChar = i === siblings.length - 1 ? "└─" : "├─";
            const sectionLabel = sibling.section || "Tümü";
            const seatsLabel = sibling.minSeats || 1;
            const siblingCurrency = sibling.priceCurrency || "EUR";
            const priceLabel = sibling.maxPrice
              ? `${(sibling.maxPrice / 100).toFixed(0)} ${siblingCurrency}`
              : "∞";

            try {
              const result = await runQuery(sibling.id, {
                feverSharedData: sharedData,
              });
              results.push(result);

              if (!sharedData && result._feverSharedPayload) {
                sharedData = result._feverSharedPayload;
              }

              const effectiveCurrency =
                result.updatedQuery?.priceCurrency || sibling.priceCurrency || "EUR";
              let matchLabel;
              if (result.currentStatus === "ERROR") {
                matchLabel = `⚠️ ERROR (${result.errorMessage || "unknown"})`;
              } else if (result.currentIsAvailable) {
                const priceStr =
                  result.foundPrice != null && result.foundPrice !== -1
                    ? `${(result.foundPrice / 100).toFixed(2)} ${effectiveCurrency}`
                    : "fiyat yok";
                const sectionStr = result.updatedQuery?.foundSection || "—";
                matchLabel = `✅ MATCH (${priceStr} in ${sectionStr})`;
              } else if (result.priceExceeded) {
                const priceStr =
                  result.foundPrice != null
                    ? `${(result.foundPrice / 100).toFixed(2)} ${effectiveCurrency}`
                    : "—";
                matchLabel = `⚠️ PRICE_EXCEEDED (${priceStr})`;
              } else {
                matchLabel = "❌ NO MATCH";
              }

              console.log(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ${matchLabel}`,
              );
            } catch (err) {
              console.error(
                `[scheduler-${lane}]   ${treeChar} Query ${sibling.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ⚠️ FAILED: ${err.message}`,
              );
            }
          }
        } else {
          console.log(
            `[scheduler-${lane}] 🔥 Running query → "${query.eventName || "Unknown Event"}"`,
          );
          const result = await runQuery(query.id);
          results = [result];
        }
      } else {
        // Non-groupable domains (UK, MX) — individual execution
        console.log(
          `[scheduler-${lane}] 🎫 Running query → "${query.eventName || "Unknown Event"}"`,
        );
        const result = await runQuery(query.id);
        results = [result];
      }

      {
        const { outcome, detail } = summarizePrimaryResults(results);
        recordTick(outcome, detail);
        recordSiteResult(siteOfQuery(query), outcome, detail);
      }

      // ── Per-query notification decisions ────────────────────
      for (const result of results) {
        try {
          // Skip if notifications are disabled for this query
          if (result.updatedQuery && result.updatedQuery.telegramNotify === false) {
            continue;
          }
          const decision = buildNotificationDecision(result);
          if (decision.shouldNotify) {
            const queryName = result.updatedQuery?.eventName || result.eventName || "Query";
            const queryIdShort = (result.id || result.queryId || "").slice(0, 8);
            const foundSec = result.updatedQuery?.foundSection || result.currentFoundSection || "—";
            console.log(
              `[scheduler-${lane}] 📢 Notification triggered (${decision.reason}) for "${queryName}" (${queryIdShort}) → Section: ${foundSec}`,
            );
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
      recordTick("error", err.message);
    } finally {
      isRunning = false;
      markTickEnd();
    }
  }, tickIntervalMs);
}
