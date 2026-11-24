import { getNextSecondaryQueryForSite } from "./getNextSecondaryQuery.js";
import { runSecondaryQuery } from "./runSecondaryQuery.js";
import { runNextPricingJob, startPricingHousekeeping } from "../../pricing/scheduler/pricingJobs.js";
import {
  markTickEnd,
  markTickStart,
  recordTick,
  summarizeSecondaryResult,
} from "../../shared/health/heartbeat.js";

const DEFAULT_TICK_INTERVAL_MS = 15 * 1000;

/**
 * Starts a secondary scheduler for a specific site.
 *
 * Each site runs in its own terminal/process and independently
 * cycles through all active SecondaryQueries.
 *
 * @param {string} site - Site identifier ("viagogo", "tixstock", etc.)
 * @param {number} tickIntervalMs - Tick interval in milliseconds
 */
export function startSecondaryScheduler(
  site = "viagogo",
  tickIntervalMs = DEFAULT_TICK_INTERVAL_MS
) {
  let isRunning = false;

  console.log(
    `[secondary-${site}] Scheduler started (tick every ${tickIntervalMs}ms)`
  );
  startPricingHousekeeping(site);

  setInterval(async () => {
    if (isRunning) {
      console.log(`[secondary-${site}] Skipping tick (still running)`);
      return;
    }

    isRunning = true;
    markTickStart();

    try {
      // Listing pricing: zamanı gelmiş pricing işi varsa önce o (PRICING_ENABLED=true iken; backend-scheduler.md §7)
      if (await runNextPricingJob(site)) {
        recordTick("ok");
        return;
      }

      const query = await getNextSecondaryQueryForSite(site);

      if (!query) {
        // No eligible queries — skip tick silently
        recordTick("ok");
        return;
      }

      const result = await runSecondaryQuery(query, site);
      const { outcome, detail } = summarizeSecondaryResult(result);
      recordTick(outcome, detail);
    } catch (err) {
      console.error(
        `[secondary-${site}] Unhandled error: ${err.message}`
      );
      recordTick("error", err.message);
    } finally {
      isRunning = false;
      markTickEnd();
    }
  }, tickIntervalMs);
}
