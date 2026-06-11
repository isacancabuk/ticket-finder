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
    // Exact match
    if (name === target) return true;
    // Contains match
    if (name.includes(target)) return true;
    // Starts/ends with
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

  // Extract numeric part of seats
  const nums = seats
    .map((s) => parseInt(String(s).replace(/\D/g, ""), 10))
    .filter((n) => !isNaN(n))
    .sort((a, b) => a - b);

  if (nums.length < minSeats) {
    // If we can't extract numeric seats (e.g., General Admission),
    // assume they are consecutive/together since they belong to a single listing.
    return true;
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
  console.log(`[fetch-fansale] 🔄 Running availability check for event ${eventId} (url=${eventUrl})...`);

  try {
    // 1. Get persistent browser page
    const page = await getFansaleBrowserPage();

    let data;
    let attempts = 0;
    const maxAttempts = 2;

    while (attempts < maxAttempts) {
      attempts++;
      try {
        const currentUrl = page.url();
        // Force re-navigation/refresh if this is a retry attempt (attempts > 1)
        if (currentUrl !== eventUrl || attempts > 1) {
          console.log(`[fetch-fansale] Navigating/Reloading event URL (attempt ${attempts}): ${eventUrl}`);
          await page.goto(eventUrl, { waitUntil: "networkidle2", timeout: 30000 });
          await new Promise((r) => setTimeout(r, 2000)); // allow stabilisation & turnstile/Akamai to settle
        } else {
          console.log(`[fetch-fansale] ⚡ Browser is already on the event URL. Skipping page navigation.`);
        }

        // Verify that the page is not blocked (e.g. Access Denied screen)
        const pageContent = await page.evaluate(() => document.body.innerText || "");
        if (pageContent.includes("Access Denied") || pageContent.includes("You don't have permission")) {
          throw new Error("Page navigation resulted in Access Denied (403)");
        }

        // 3. Evaluate fetch to offers API inside page context
        const apiUrl = `/json/offers/${eventId}`;
        console.log(`[fetch-fansale] Evaluating fetch to: ${apiUrl}`);

        data = await page.evaluate(async (url) => {
          const res = await fetch(url);
          if (!res.ok) {
            throw new Error(`HTTP Error status: ${res.status}`);
          }
          return await res.json();
        }, apiUrl);

        // If fetch succeeded, break the retry loop
        break;
      } catch (err) {
        console.warn(`[fetch-fansale] Attempt ${attempts} failed: ${err.message}`);
        if (attempts >= maxAttempts) {
          throw err; // Rethrow on final attempt
        }
        // Self-heal: Navigating to homepage to settle session cookies and solve TURNSTILE/Akamai challenges
        console.log(`[fetch-fansale] 🔄 Refreshing session cookies via homepage navigation before retry...`);
        await page.goto("https://www.fansale.it/", { waitUntil: "networkidle2", timeout: 30000 });
        await new Promise((r) => setTimeout(r, 2500));
      }
    }

    if (!data || !Array.isArray(data.offers)) {
      throw new Error("Invalid API response: offers array is missing");
    }

    let totalEventAvailableCount = 0;
    const matchedOffers = [];

    // Calculate total available tickets across all listings
    data.offers.forEach((offer) => {
      totalEventAvailableCount += offer.currentAmount || 0;
    });

    // 4. Iterate through offers and apply filtering rules
    for (const offer of data.offers) {
      // A. Check if this offer has at least minSeats tickets
      const currentAmount = offer.currentAmount || 0;
      if (currentAmount < minSeats) continue;

      // B. Check if sections match
      const groups = offer.ticketBlockRowSeatGroups || [];
      const matchesTargetSection = groups.some((g) => {
        const seatInfo = g.seatInfo;
        const relBlock = g.relatedBlockName;
        return matchesSection(seatInfo, section) || matchesSection(relBlock, section);
      });

      if (!matchesTargetSection) continue;

      // C. Verify adjacent/consecutive seats
      const seats = offer.tickets ? offer.tickets.map((t) => t.seat).filter(Boolean) : [];
      const isConsecutive = checkConsecutiveSeats(seats, minSeats);
      if (!isConsecutive) continue;

      // D. Determine price in cents (Without Buyer Commission is face value)
      const priceEur = offer.minPurchasablePriceWithoutBuyerCommission || offer.currentPrice || 0;
      const priceCents = Math.round(priceEur * 100);

      matchedOffers.push({
        id: offer.id,
        priceCents,
        sections: groups.map((g) => g.seatInfo || g.relatedBlockName).filter(Boolean),
      });
    }

    // 5. Categorize results: under budget vs over budget
    const underBudget = matchedOffers.filter(
      (o) => !maxPrice || o.priceCents <= maxPrice
    );
    const overBudget = matchedOffers.filter(
      (o) => maxPrice && o.priceCents > maxPrice
    );

    let isAvailable = false;
    let priceExceeded = false;
    let foundPrice = null;
    const foundSectionsSet = new Set();

    if (underBudget.length > 0) {
      isAvailable = true;
      // Find cheapest option
      let cheapest = underBudget[0];
      for (const o of underBudget) {
        if (o.priceCents < cheapest.priceCents) cheapest = o;
      }
      foundPrice = cheapest.priceCents;

      // Collect section names for matching cheapest offers
      underBudget.forEach((o) => {
        if (o.priceCents === foundPrice) {
          o.sections.forEach((s) => foundSectionsSet.add(s));
        }
      });
    } else if (overBudget.length > 0) {
      priceExceeded = true;
      // Find cheapest over budget option
      let cheapest = overBudget[0];
      for (const o of overBudget) {
        if (o.priceCents < cheapest.priceCents) cheapest = o;
      }
      foundPrice = cheapest.priceCents;

      // Collect section names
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

    // Scrape event name from page context for logging/updating DB if not set
    const eventName = data.offers[0]?.cleanedEventName || null;

    console.log(
      `[fetch-fansale] 📋 Result: available=${isAvailable}, price=${foundPrice}, exceeded=${priceExceeded}, ` +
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
    console.error(`[fetch-fansale] ❌ Error checking availability: ${normalized.category} - ${normalized.message}`);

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
