import { getFansaleBrowserPage } from "../utils/fansaleBrowserProvider.js";
import { normalizeError } from "../utils/normalizeError.js";

/**
 * Matches user section input against block names or category names.
 * Splitting is done ONLY by comma to preserve spaces in section names.
 */
function matchesSection(blockOrCategoryName, targetSection) {
  if (!targetSection) return true;
  if (!blockOrCategoryName) return false;

  const targets = targetSection
    .split(/,+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
  const name = blockOrCategoryName.toUpperCase();

  return targets.some((target) => {
    if (name === target) return true;
    if (name.includes(target)) return true;
    if (name.startsWith(`${target} `) || name.endsWith(` ${target}`)) return true;
    if (name.startsWith(`${target}-`) || name.endsWith(`-${target}`)) return true;
    return false;
  });
}

/**
 * Verifies that the seats within a matched offer are consecutive/adjacent.
 */
function checkConsecutiveSeats(seats, minSeats) {
  if (seats.length < minSeats) return false;
  if (minSeats <= 1) return true;

  const nums = seats
    .map((s) => parseInt(String(s).replace(/\D/g, ""), 10))
    .filter((n) => !isNaN(n))
    .sort((a, b) => a - b);

  if (nums.length < minSeats) {
    return true; // Non-numeric seats (GA), assume consecutive
  }

  let run = 1;
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] === nums[i - 1] + 1) {
      run++;
      if (run >= minSeats) return true;
    } else {
      run = 1;
    }
  }
  return false;
}

/**
 * Fetches ticket availability for a Fansale event.
 *
 * Uses a persistent Chrome browser with a shared isolated profile.
 * This is required because Akamai's _abck cookie needs the browser's
 * JavaScript sensor to run dynamically — static cookies (axios/got-scraping)
 * always get 403.
 *
 * The browser stays on the fansale.it event page and calls the /json/offers/
 * API via same-origin fetch() — no event page navigation needed.
 *
 * @param {{
 *   eventId: string,
 *   section: string|null,
 *   minSeats: number,
 *   maxPrice: number|null,
 *   eventUrl: string
 * }} params
 * @returns {Promise<object>}
 */
export async function fetchFansale({ eventId, section, minSeats, maxPrice, eventUrl }) {
  const start = Date.now();
  console.log(`[SCRAPER-FANSALE] 🔄 Running availability check for event ${eventId} (url=${eventUrl})...`);

  try {
    const page = await getFansaleBrowserPage();

    let data;
    let attempts = 0;
    const maxAttempts = 3;

    while (attempts < maxAttempts) {
      attempts++;
      try {
        // Navigate to the event page — API returns 403 from homepage but 200 from event page!
        const currentUrl = page.url();
        if (!currentUrl.includes(`/${eventId}`)) {
          console.log(`[SCRAPER-FANSALE] Navigating to event page: ${eventUrl}`);
          await page.goto(eventUrl, { waitUntil: "networkidle2", timeout: 30000 });
          await new Promise((r) => setTimeout(r, 3000));
        }

        // Call the API via same-origin fetch from within the browser context
        const apiUrl = `/json/offers/${eventId}`;
        console.log(`[SCRAPER-FANSALE] 📡 Calling API from browser context (attempt ${attempts}): ${apiUrl}`);

        data = await page.evaluate(async (url) => {
          const res = await fetch(url);
          if (!res.ok) {
            throw new Error(`HTTP Error status: ${res.status}`);
          }
          return await res.json();
        }, apiUrl);

        break; // Success
      } catch (err) {
        console.warn(`[SCRAPER-FANSALE] Attempt ${attempts} failed: ${err.message}`);
        if (attempts >= maxAttempts) throw err;

        // Try reloading the event page to refresh Akamai sensor
        console.log(`[SCRAPER-FANSALE] 🔄 Reloading event page to refresh Akamai session...`);
        await page.goto(eventUrl, { waitUntil: "networkidle2", timeout: 30000 });
        await new Promise((r) => setTimeout(r, 5000));
      }
    }

    if (!data || !Array.isArray(data.offers)) {
      throw new Error("Invalid API response: offers array is missing");
    }

    let totalEventAvailableCount = 0;
    const matchedOffers = [];

    data.offers.forEach((offer) => {
      totalEventAvailableCount += offer.currentAmount || 0;
    });

    for (const offer of data.offers) {
      const currentAmount = offer.currentAmount || 0;
      if (currentAmount < minSeats) continue;

      const groups = offer.ticketBlockRowSeatGroups || [];
      const matchesTargetSection = groups.some((g) => {
        const seatInfo = g.seatInfo;
        const relBlock = g.relatedBlockName;
        return matchesSection(seatInfo, section) || matchesSection(relBlock, section);
      });

      if (!matchesTargetSection) continue;

      const seats = offer.tickets ? offer.tickets.map((t) => t.seat).filter(Boolean) : [];
      const isConsecutive = checkConsecutiveSeats(seats, minSeats);
      if (!isConsecutive) continue;

      // Determine price in cents per single ticket
      const totalAmount = offer.currentAmount || 1;
      const singlePriceEur = offer.tickets?.[0]?.priceForTicket ||
        ((offer.minPurchasablePriceWithoutBuyerCommission || offer.currentPrice || 0) / totalAmount);
      const priceCents = Math.round(singlePriceEur * 100);

      matchedOffers.push({
        id: offer.id,
        priceCents,
        sections: groups.map((g) => g.seatInfo || g.relatedBlockName).filter(Boolean),
      });
    }

    const underBudget = matchedOffers.filter((o) => !maxPrice || o.priceCents <= maxPrice);
    const overBudget = matchedOffers.filter((o) => maxPrice && o.priceCents > maxPrice);

    let isAvailable = false;
    let priceExceeded = false;
    let foundPrice = null;
    const foundSectionsSet = new Set();

    if (underBudget.length > 0) {
      isAvailable = true;
      let cheapest = underBudget[0];
      for (const o of underBudget) {
        if (o.priceCents < cheapest.priceCents) cheapest = o;
      }
      foundPrice = cheapest.priceCents;
      underBudget.forEach((o) => {
        if (o.priceCents === foundPrice) {
          o.sections.forEach((s) => foundSectionsSet.add(s));
        }
      });
    } else if (overBudget.length > 0) {
      priceExceeded = true;
      let cheapest = overBudget[0];
      for (const o of overBudget) {
        if (o.priceCents < cheapest.priceCents) cheapest = o;
      }
      foundPrice = cheapest.priceCents;
      overBudget.forEach((o) => {
        if (o.priceCents === foundPrice) {
          o.sections.forEach((s) => foundSectionsSet.add(s));
        }
      });
    }

    const latencyMs = Date.now() - start;
    let foundSection = null;
    if (foundSectionsSet.size > 0) {
      foundSection = Array.from(foundSectionsSet).join(", ");
    }

    const eventName = data.offers[0]?.cleanedEventName || null;

    console.log(
      `[SCRAPER-FANSALE] 📋 Result: available=${isAvailable}, price=${foundPrice}, exceeded=${priceExceeded}, ` +
        `section="${foundSection}", totalEvent=${totalEventAvailableCount}, latency=${latencyMs}ms`
    );

    return {
      success: true,
      isAvailable,
      foundPrice,
      priceExceeded,
      foundSection,
      placesCount: totalEventAvailableCount,
      eventName,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const normalized = normalizeError(err);
    console.error(`[SCRAPER-FANSALE] ❌ Error checking availability: ${normalized.category} - ${normalized.message}`);

    return {
      success: false,
      errorMessage: `${normalized.category}: ${normalized.message}`,
      errorCategory: normalized.category,
      httpStatus: normalized.httpStatus,
      retryable: normalized.retryable,
      latencyMs,
    };
  }
}
