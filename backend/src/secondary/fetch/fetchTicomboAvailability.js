import {
  getTicomboHeaders,
  updateTicomboCookiesFromResponse,
  reloadTicomboCookiesFromDisk,
  TICOMBO_BASE,
} from "../shared/ticomboCookieStore.js";
import { extractTicomboEventId, fetchTicomboCategoryNames } from "../manifest/fetchTicomboManifestSections.js";
import { parseTicomboSectionCode } from "../shared/ticomboSectionCode.js";

// TixStock kaynaklı ilanlar istek başına en fazla 50 geliyor; limit 50'yi geçince API sayfalamayı
// erken bitirip kalan ilanları hiç vermiyor (ör. 230 ilanın 56'sı). 50'nin üstüne çıkarma.
export const TICOMBO_PAGE_LIMIT = 50;
const MAX_PAGES = 13; // ~650 ilan

/**
 * Section matching logic for Ticombo ticket listings.
 * Compares requested section/category string against Ticombo listing fields.
 */
/**
 * Check if str contains sub as a whole word/segment (not as a substring of a longer word).
 */
function containsAsSegment(str, sub) {
  if (str === sub) return true;
  const idx = str.indexOf(sub);
  if (idx === -1) return false;
  const before = idx > 0 ? str[idx - 1] : " ";
  const after = idx + sub.length < str.length ? str[idx + sub.length] : " ";
  return !/[A-Z0-9]/i.test(before) && !/[A-Z0-9]/i.test(after);
}

function matchesSection(item, targetSections) {
  if (!targetSections || targetSections.length === 0) return true;

  const ticket = item.ticket || {};
  const listingSec = (ticket.section || "").toUpperCase().trim();
  const listingCat = (ticket.category || "").toUpperCase().trim();
  const fullListingStr = `${listingCat} ${listingSec}`.trim();

  const seatingSecs = (ticket.seating || []).map((s) => (s.section || "").toUpperCase().trim()).filter(Boolean);
  const seatingCats = (ticket.seating || []).map((s) => (s.category || "").toUpperCase().trim()).filter(Boolean);

  for (const target of targetSections) {
    if (!target) continue;

    // 0. "UPPER TIER › 23": category and section must both match exactly
    const exact = parseTicomboSectionCode(target);
    if (exact) {
      const pairs = [ticket, ...(ticket.seating || [])];
      if (
        pairs.some(
          (p) =>
            (p.category || "").toUpperCase().trim() === exact.category &&
            (p.section || "").toUpperCase().trim() === exact.section
        )
      ) {
        return true;
      }
      continue;
    }

    // Plain number: only the section field counts, otherwise "2" would match the category "Level 2"
    if (/^\d+$/.test(target)) {
      if ([listingSec, ...seatingSecs].some((s) => s && containsAsSegment(s, target))) return true;
      continue;
    }

    // 1. Direct match or combined Category + Section match
    if (listingSec === target || listingCat === target || fullListingStr === target) return true;
    if (seatingSecs.includes(target) || seatingCats.includes(target)) return true;

    // 2. Segment match (word-boundary aware)
    if (listingSec && containsAsSegment(listingSec, target)) return true;
    if (listingCat && containsAsSegment(listingCat, target)) return true;
    if (fullListingStr && containsAsSegment(fullListingStr, target)) return true;
    if (seatingSecs.some((s) => containsAsSegment(s, target)) || seatingCats.some((c) => containsAsSegment(c, target))) return true;

    // 3. Clean leading prefixes like "SECTION ", "SECTOR ", "BLOCK ", "VAK ", "UPPER ", "LOWER ", "FLOOR "
    const targetClean = target.replace(/^(SECTION|SECTOR|BLOCK|VAK|UPPER|LOWER|FLOOR)\s+/i, "").trim();
    if (targetClean && targetClean !== target) {
      if (listingSec === targetClean || containsAsSegment(listingSec, targetClean)) return true;
      if (seatingSecs.some((s) => s === targetClean || containsAsSegment(s, targetClean))) return true;
    }
  }

  return false;
}

/**
 * Whether the section-filtered listings answer every target. A single-token code with a number
 * ("23", "VE-17") is a section, so if the filter works at all a missing one is sold out; anything
 * else ("UPPER TIER", "KAT. 1") may be a category, which the section filter doesn't know.
 */
function coversSections(listings, targetSections) {
  return targetSections.every((target) => {
    if (!parseTicomboSectionCode(target) && /^\S*\d\S*$/.test(target)) return listings.length > 0;
    return /\d/.test(target) && listings.some((item) => matchesSection(item, [target]));
  });
}

/** `&categories=` filter for the targets, in the event's own category casing */
async function buildCategoryQuery(eventId, targetSections) {
  const wanted = new Set(targetSections.map((t) => parseTicomboSectionCode(t)?.category || t));
  const names = new Set(wanted);
  try {
    for (const name of await fetchTicomboCategoryNames(eventId)) {
      if (wanted.has(name.toUpperCase())) names.add(name);
    }
  } catch (err) {
    console.warn(`[ticombo] ${eventId}: category adları alınamadı (${err.message})`);
  }
  return `&categories=${encodeURIComponent([...names].map((n) => `1:${n}|4:${n}`).join("|"))}`;
}

const TICOMBO_CATEGORIES = new Set([
  "UPPER",
  "LOWER",
  "FLOOR",
  "FRONT STAGE",
  "GRADA",
  "GRADA INFERIOR",
  "GRADA SUPERIOR",
  "PISTA",
  "TERRAZA",
  "GARDEN",
  "PLATINUM",
  "PRESTIGE",
  "VIP",
  "VIP 3",
  "DIAMOND",
  "CARRE OR",
  "CATEGORY 1",
  "CATEGORY 2",
  "CATEGORY OR",
  "GENERAL ADMISSION",
  "STANDING",
]);

/**
 * Builds Ticombo-native filter query parameters (&sections=... or &categories=...)
 * based on user-provided section string to query Ticombo database-indexed listings directly.
 * Fully supports multi-section searches (e.g. "414, 415", "Upper 414, Upper 415").
 */
export function buildTicomboFilterQuery(sectionStr) {
  if (!sectionStr) return "";

  const parts = String(sectionStr).includes(",")
    ? String(sectionStr).split(",")
    : [String(sectionStr)];

  const sectionCodes = [];
  const categoryNames = [];

  for (const part of parts) {
    const raw = part.trim();
    if (!raw) continue;

    const exact = parseTicomboSectionCode(raw);
    if (exact) {
      sectionCodes.push(exact.section);
      continue;
    }

    // Check if raw input is directly a recognized category e.g. "Front Stage" or "Upper"
    if (TICOMBO_CATEGORIES.has(raw.toUpperCase())) {
      categoryNames.push(raw);
      continue;
    }

    // Clean delimiters e.g. "Front Stage › Section A" -> "Front Stage Section A"
    const cleanedDelim = raw.replace(/[-–—›>]/g, " ").trim();

    // Strip category prefixes e.g. "Front Stage A" -> "A", "Upper 414" -> "414"
    const withoutCategory = cleanedDelim
      .replace(/^(UPPER|LOWER|FLOOR|FRONT STAGE|GRADA INFERIOR|GRADA SUPERIOR|GRADA|PISTA)\s+/i, "")
      .trim();

    // Strip section/block prefix e.g. "Section A" -> "A", "Block 102" -> "102"
    const sectionOnly = withoutCategory
      .replace(/^(SECTION|SECTOR|BLOCK|VAK)\s+/i, "")
      .trim();

    if (sectionOnly) {
      sectionCodes.push(sectionOnly);
    } else if (withoutCategory) {
      sectionCodes.push(withoutCategory);
    } else {
      sectionCodes.push(raw);
    }
  }

  if (sectionCodes.length > 0) {
    // Combine all requested section codes with pipe (|)
    // e.g. "414, 415" -> "1:414|4:414|1:415|4:415"
    const val = sectionCodes.map((s) => `1:${s}|4:${s}`).join("|");
    return `&sections=${encodeURIComponent(val)}`;
  }

  if (categoryNames.length > 0) {
    // e.g. "Upper, Lower" -> "categories=1:Upper|4:Upper|1:Lower|4:Lower"
    const val = categoryNames.map((c) => `1:${c}|4:${c}`).join("|");
    return `&categories=${encodeURIComponent(val)}`;
  }

  return "";
}

/**
 * Parses user section parameter into clean search tokens.
 */
function parseTargetSections(sectionStr) {
  if (!sectionStr) return [];
  const parts = String(sectionStr).includes(",")
    ? String(sectionStr).split(",")
    : [String(sectionStr)];

  return parts
    .map((s) => s.toUpperCase().trim())
    .filter((s) => s.length > 0);
}

/**
 * Verifies whether a listing allows purchasing `minSeats` tickets
 * according to Ticombo's splitType rules:
 * - 0 (Any): Can buy any quantity from 1 to amount.
 * - 1 (None): Can only buy the entire batch (amount === minSeats).
 * - 2 (PreventSingle): Cannot leave exactly 1 ticket unsold (remaining !== 1).
 * - 3 (Multiples): Must buy in multiples of quantityStep.
 */
export function canPurchaseQuantity(ticket, minSeats) {
  const amount = ticket.amount || 1;
  const splitType = ticket.splitType ?? 0;
  const step = ticket.quantityStep || 1;

  if (amount < minSeats) return false;
  if (amount === minSeats) return true;

  // Bo.None = 1: Must buy all tickets together
  if (splitType === 1) {
    return false;
  }

  // Bo.PreventSingle = 2: Cannot leave exactly 1 ticket alone
  if (splitType === 2) {
    const remaining = amount - minSeats;
    return remaining !== 1;
  }

  // Bo.Multiples = 3: Multiples of quantityStep
  if (splitType === 3) {
    if (minSeats % step !== 0) return false;
    const remaining = amount - minSeats;
    return remaining % step === 0;
  }

  // Bo.Any = 0
  return true;
}

/**
 * Ticombo'ya tek bir GET isteği (cookie'li header + yanıttaki cookie'lerin kaydı).
 * Secondary ve listing pricing (backend-scheduler.md §6.1) ortak kullanır; ham Response döner.
 *
 * @param {string} url
 * @returns {Promise<Response>}
 */
export async function fetchTicomboUrl(url) {
  const headers = getTicomboHeaders();
  const res = await fetch(url, { method: "GET", headers });
  updateTicomboCookiesFromResponse(res);
  return res;
}

/**
 * Main Ticombo Availability Fetcher
 *
 * @param {object} params
 * @param {string} [params.eventUrl] — Full Ticombo event URL
 * @param {string} [params.eventId] — Ticombo UUID event ID
 * @param {string|null} [params.section] — Target section(s), e.g. "227" or "Upper Tier"
 * @param {number} [params.minSeats=1] — Minimum consecutive seats required
 * @param {number|null} [params.maxPrice=null] — Total group max price limit in EUR cents
 * @param {object|null} [params._sharedData=null] — Shared data payload
 * @returns {Promise<object>} Standard fetcher result contract
 */
export async function fetchTicomboAvailability({
  eventUrl = null,
  eventId = null,
  section = null,
  minSeats = 1,
  maxPrice = null,
  _sharedData = null,
}) {
  const startTime = Date.now();
  const inputTarget = eventId || eventUrl;

  if (!inputTarget) {
    return {
      success: false,
      errorMessage: "eventId or eventUrl is required",
      errorCategory: "CONFIG_ERROR",
      retryable: false,
      latencyMs: Date.now() - startTime,
    };
  }

  const cleanEventId = extractTicomboEventId(inputTarget);
  if (!cleanEventId) {
    return {
      success: false,
      errorMessage: "Could not parse event ID from provided input",
      errorCategory: "CONFIG_ERROR",
      retryable: false,
      latencyMs: Date.now() - startTime,
    };
  }

  let data = _sharedData;

  const targetSections = parseTargetSections(section);

  // Step 1 — Fetch raw listings API if not supplied in _sharedData
  if (!data) {
    const listingsUrl = `${TICOMBO_BASE}/prod/discovery/events/${cleanEventId}/listings?limit=${TICOMBO_PAGE_LIMIT}`;
    const fullParams = "&include=$total&sort=lowestprice&hideUnavailableListings=false&allInPricing=true&platform=tc_de";
    let lastErrorStatus = null;
    let lastErrorText = "";

    // Fetches a listings URL with all its cursor pages; null if the first page fails
    const fetchAllPages = async (url) => {
      let result = null;
      try {
        for (let page = 1, cursor = null; page === 1 || (cursor && page <= MAX_PAGES); page++) {
          const res = await fetchTicomboUrl(cursor ? `${url}&page=${encodeURIComponent(cursor)}` : url);
          if (!res.ok) {
            if (!result) {
              lastErrorStatus = res.status;
              lastErrorText = await res.text().catch(() => "");
            }
            if (res.status === 401 || res.status === 403) reloadTicomboCookiesFromDisk();
            break;
          }
          const json = await res.json();
          const items = json.payload || [];
          if (result) result.payload.push(...items);
          else result = { ...json, payload: [...items] };
          if (items.length === 0) break;
          cursor = json.meta?.cursor?.next || null;
        }
      } catch (err) {
        lastErrorText = err.message;
      }
      return result;
    };

    // Targeted requests: sections first, then categories. Results are merged, so "UPPER TIER, 23" works too.
    const sectionQuery = buildTicomboFilterQuery(section);
    if (sectionQuery) {
      const bySection = await fetchAllPages(`${listingsUrl}${fullParams}&quantity=${minSeats}${sectionQuery}`);
      if (bySection && coversSections(bySection.payload, targetSections)) {
        data = bySection;
      } else {
        const categoryQuery = await buildCategoryQuery(cleanEventId, targetSections);
        const byCategory = await fetchAllPages(`${listingsUrl}${fullParams}&quantity=${minSeats}${categoryQuery}`);
        const merged = new Map(
          [...(bySection?.payload || []), ...(byCategory?.payload || [])].map((item) => [item.listingId || item._id, item])
        );
        const listings = [...merged.values()];
        // "Upper Tier › 23" is fully answered by its category; other unmatched targets may be partial names
        const answered =
          byCategory &&
          targetSections.every(
            (t) =>
              parseTicomboSectionCode(t) ||
              (bySection && coversSections(bySection.payload, [t])) ||
              listings.some((item) => matchesSection(item, [t]))
          );
        if (answered) data = { ...byCategory, payload: listings };
      }
    }

    // Broad fallback candidate URLs (stadium-wide)
    const broadUrls = [
      `${listingsUrl}${fullParams}&quantity=${minSeats}`,
      `${listingsUrl}&sort=lowestprice&allInPricing=true&platform=tc_de&quantity=${minSeats}`,
      `${listingsUrl}&allInPricing=true&quantity=${minSeats}`,
      `${listingsUrl}&allInPricing=true`,
    ];
    for (let i = 0; i < broadUrls.length && !data; i++) {
      data = await fetchAllPages(broadUrls[i]);
    }

    if (!data) {
      return {
        success: false,
        errorMessage: `Ticombo availability API returned status ${lastErrorStatus || 400}: ${lastErrorText.slice(0, 100)}`,
        errorCategory: "HTTP_ERROR",
        httpStatus: lastErrorStatus || 400,
        retryable: lastErrorStatus >= 500 || lastErrorStatus === 429,
        latencyMs: Date.now() - startTime,
      };
    }
  }

  const rawListings = data.payload || [];

  let totalPlacesCount = 0;
  let sectionPlacesCount = 0;

  let minFoundTotalPriceCent = null;
  let matchedListingsCount = 0;
  let foundSectionName = null;
  let foundSections = new Set();
  let foundQuantityVal = null;

  for (const item of rawListings) {
    if (item.status && item.status !== "ACTIVE") continue;

    const ticket = item.ticket || {};
    const listingAmount = ticket.amount || 1;

    // Track total event ticket count (stadium-wide)
    totalPlacesCount += listingAmount;

    // Track section-specific ticket count
    const isSecMatch = matchesSection(item, targetSections);
    if (isSecMatch) {
      sectionPlacesCount += listingAmount;
    }

    // Check reservations (active carts/holds)
    const nowMs = Date.now();
    const reservedCount = (item.reservations || [])
      .filter((r) => !r.expiresAt || new Date(r.expiresAt).getTime() > nowMs)
      .reduce((sum, r) => sum + (r.amount || 0), 0);
    const effectiveAmount = Math.max(0, listingAmount - reservedCount);
    if (effectiveAmount < minSeats) continue;

    // Filter by split rules (cannot buy 2 tickets from a 3-ticket listing with PreventSingle)
    const effectiveTicket = { ...ticket, amount: effectiveAmount };
    if (!canPurchaseQuantity(effectiveTicket, minSeats)) continue;

    // Must match targeted section(s)
    if (!isSecMatch) continue;

    matchedListingsCount++;

    // Calculate buyer all-in per-ticket price in EUR
    const sellingEur = Number(item.price?.sellingEur || item.price?.selling?.value || 0);
    const commissionRate = Number(item.price?.commissionRate || 30);
    const perTicketBuyerPrice = sellingEur * (1 + commissionRate / 100);

    // Calculate total group price in EUR cents for minSeats
    const groupPriceEur = perTicketBuyerPrice * minSeats;
    const groupPriceCent = Math.round(groupPriceEur * 100);

    if (minFoundTotalPriceCent === null || groupPriceCent < minFoundTotalPriceCent) {
      minFoundTotalPriceCent = groupPriceCent;
      foundQuantityVal = minSeats;

      const secName = (ticket.section || "").trim();
      const catName = (ticket.category || "").trim();
      let label;
      if (secName && catName && secName.toLowerCase() !== catName.toLowerCase()) {
        label = `${catName} › Section ${secName}`;
      } else {
        label = secName || catName || "General Admission";
      }
      foundSectionName = label;
      foundSections = new Set([label]);
    } else if (groupPriceCent === minFoundTotalPriceCent) {
      const secName = (ticket.section || "").trim();
      const catName = (ticket.category || "").trim();
      let label;
      if (secName && catName && secName.toLowerCase() !== catName.toLowerCase()) {
        label = `${catName} › Section ${secName}`;
      } else {
        label = secName || catName || "General Admission";
      }
      if (label) foundSections.add(label);
    }
  }

  // Determine placesCount according to section filter
  const placesCount = targetSections.length > 0 ? sectionPlacesCount : totalPlacesCount;

  if (matchedListingsCount === 0 || minFoundTotalPriceCent === null) {
    return {
      success: true,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      placesCount,
      totalPlacesCount,
      foundSection: null,
      foundQuantity: null,
      latencyMs: Date.now() - startTime,
      _sharedPayload: data,
    };
  }

  // In Secondary, maxPrice is already the total group max price in EUR cents
  const isOverPrice = maxPrice != null && minFoundTotalPriceCent > maxPrice;

  return {
    success: true,
    isAvailable: !isOverPrice,
    foundPrice: minFoundTotalPriceCent,
    priceExceeded: isOverPrice,
    placesCount,
    totalPlacesCount,
    foundSection: foundSections.size > 1 ? [...foundSections].join(", ") : foundSectionName,
    foundQuantity: foundQuantityVal,
    latencyMs: Date.now() - startTime,
    _sharedPayload: data,
  };
}
