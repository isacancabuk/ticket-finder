import { fansaleOffers } from "../utils/fansaleService.js";
import { normalizeError } from "../utils/normalizeError.js";
import { memoRequest } from "../utils/shortCache.js";

/**
 * Matches user section input against block names or category names.
 * Splitting is done ONLY by comma to preserve spaces in section names.
 */
export function matchesSection(blockOrCategoryName, targetSection) {
  if (!targetSection) return true;
  if (!blockOrCategoryName) return false;

  const tokenize = (str) => String(str).toUpperCase().split(/[^0-9A-ZÀ-Ü]+/).filter(Boolean);
  const nameTokens = tokenize(blockOrCategoryName);
  const name = blockOrCategoryName.toUpperCase().trim();

  const targets = targetSection
    .split(/,+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);

  return targets.some((target) => {
    if (name === target) return true;
    // Bütün-token eşleşmesi: hedefin kelimeleri adda aynı sırayla ve bitişik geçmeli.
    // "TRIBUNA" ↔ "TRIBUNA EST" ve "B1" ↔ "SETTORE B1 FILA 3" eşleşir;
    // "1" ↔ "101" ve "B1" ↔ "B12" EŞLEŞMEZ (eskiden alt dizgi araması yüzünden eşleşiyordu).
    const targetTokens = tokenize(target);
    if (targetTokens.length === 0 || targetTokens.length > nameTokens.length) return false;
    for (let i = 0; i <= nameTokens.length - targetTokens.length; i++) {
      if (targetTokens.every((tok, j) => nameTokens[i + j] === tok)) return true;
    }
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
 * Teklifler kalıcı bir Chrome'un içinden (same-origin fetch) alınır; tarayıcıyı, blok
 * beklemesini ve oturum sıfırlamayı fansaleService.js yönetir.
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
    // Teklif listesi Fansale tarayıcısının sahibinden (fansaleService) alınır; aynı etkinliğin
    // sorguları (grup) yanıtı 30 sn paylaşır. Blok / bekleme durumları cache'lenmez.
    const { value: outcome } = await memoRequest(
      `fansale:${eventId}`,
      () => fansaleOffers(eventId, eventUrl),
      { keep: (o) => o?.kind === "ok" && Array.isArray(o.data?.offers) },
    );

    if (outcome.kind === "block") {
      // Geçici engel: runQuery önceki durumu korur (HATA'ya düşürmez), uzarsa HATA olur
      return {
        success: false,
        _softSkip: true,
        errorMessage: `FANSALE_BLOCK: ${outcome.message}${outcome.retryInSec ? ` — ${Math.ceil(outcome.retryInSec / 60)} dk sonra tekrar denenecek` : ""}`,
        errorCategory: "AUTH_OR_BLOCK",
        httpStatus: 403,
        retryable: true,
        latencyMs: Date.now() - start,
      };
    }
    if (outcome.kind !== "ok") {
      throw new Error(outcome.message || "Fansale teklifleri alınamadı");
    }
    const data = outcome.data;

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
