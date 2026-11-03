import {
  getTicomboHeaders,
  updateTicomboCookiesFromResponse,
  reloadTicomboCookiesFromDisk,
  TICOMBO_BASE,
} from "../shared/ticomboCookieStore.js";
import { extractTicomboEventId } from "../manifest/fetchTicomboManifestSections.js";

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

  // Step 1 — Fetch raw listings API if not supplied in _sharedData
  if (!data) {
    const filterQuery = buildTicomboFilterQuery(section);

    const candidateUrls = [];
    if (filterQuery) {
      candidateUrls.push(
        `${TICOMBO_BASE}/prod/discovery/events/${cleanEventId}/listings?limit=80&include=$total&sort=lowestprice&hideUnavailableListings=false&allInPricing=true&platform=tc_de&quantity=${minSeats}${filterQuery}`,
        `${TICOMBO_BASE}/prod/discovery/events/${cleanEventId}/listings?limit=80&sort=lowestprice&allInPricing=true&platform=tc_de&quantity=${minSeats}${filterQuery}`
      );
    }

    // Broad fallback candidate URLs (stadium-wide)
    candidateUrls.push(
      `${TICOMBO_BASE}/prod/discovery/events/${cleanEventId}/listings?limit=80&include=$total&sort=lowestprice&hideUnavailableListings=false&allInPricing=true&platform=tc_de&quantity=${minSeats}`,
      `${TICOMBO_BASE}/prod/discovery/events/${cleanEventId}/listings?limit=80&sort=lowestprice&allInPricing=true&platform=tc_de&quantity=${minSeats}`,
      `${TICOMBO_BASE}/prod/discovery/events/${cleanEventId}/listings?limit=80&allInPricing=true&quantity=${minSeats}`,
      `${TICOMBO_BASE}/prod/discovery/events/${cleanEventId}/listings?limit=80&allInPricing=true`
    );

    let lastErrorStatus = null;
    let lastErrorText = "";
    let successfulUrl = null;

    for (let i = 0; i < candidateUrls.length; i++) {
      const url = candidateUrls[i];
      try {
        const res = await fetchTicomboUrl(url);

        if (res.ok) {
          const json = await res.json();
          // If targeted filter returned 0 listings, fall back to broad search
          if (filterQuery && i < 2 && (!json.payload || json.payload.length === 0)) {
            continue;
          }
          data = json;
          successfulUrl = url;
          break;
        }

        lastErrorStatus = res.status;
        lastErrorText = await res.text().catch(() => "");

        if (res.status === 401 || res.status === 403) {
          reloadTicomboCookiesFromDisk();
        }
      } catch (err) {
        lastErrorText = err.message;
      }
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

    // Step 1.5 — Cursor-based pagination to collect additional listings across all pages
    if (successfulUrl && data.payload && data.meta?.cursor?.next) {
      const allListings = [...data.payload];
      let cursor = data.meta.cursor.next;
      let pageCount = 1;
      const MAX_PAGES = 8; // Fetch up to 8 pages (~640 listings)

      while (cursor && pageCount < MAX_PAGES) {
        pageCount++;
        try {
          const nextUrl = `${successfulUrl}&page=${encodeURIComponent(cursor)}`;
          const res = await fetchTicomboUrl(nextUrl);

          if (res.ok) {
            const pageData = await res.json();
            const pageItems = pageData.payload || [];
            if (pageItems.length === 0) break;
            allListings.push(...pageItems);
            cursor = pageData.meta?.cursor?.next || null;
          } else {
            break;
          }
        } catch {
          break;
        }
      }

      data = {
        ...data,
        payload: allListings,
      };
    }
  }

  const rawListings = data.payload || [];
  const targetSections = parseTargetSections(section);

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
