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

  const seatingSecs = (ticket.seating || []).map((s) => (s.section || "").toUpperCase().trim()).filter(Boolean);
  const seatingCats = (ticket.seating || []).map((s) => (s.category || "").toUpperCase().trim()).filter(Boolean);

  for (const target of targetSections) {
    if (!target) continue;

    // 1. Direct match
    if (listingSec === target || listingCat === target) return true;
    if (seatingSecs.includes(target) || seatingCats.includes(target)) return true;

    // 2. Segment match (word-boundary aware)
    if (listingSec && containsAsSegment(listingSec, target)) return true;
    if (listingCat && containsAsSegment(listingCat, target)) return true;
    if (seatingSecs.some((s) => containsAsSegment(s, target)) || seatingCats.some((c) => containsAsSegment(c, target))) return true;

    // 3. Clean leading prefixes like "SECTION ", "SECTOR ", "BLOCK ", "VAK "
    const targetClean = target.replace(/^(SECTION|SECTOR|BLOCK|VAK)\s+/, "").trim();
    if (targetClean && targetClean !== "SECTION") {
      if (listingSec === targetClean || containsAsSegment(listingSec, targetClean)) return true;
      if (seatingSecs.some((s) => s === targetClean || containsAsSegment(s, targetClean))) return true;
    }
  }

  return false;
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
    const candidateUrls = [
      `${TICOMBO_BASE}/prod/discovery/events/${cleanEventId}/listings?limit=50&include=$total&populate=rel.user:seller%7Creservations:amount,expiresAt,price&sort=lowestprice&hideUnavailableListings=false&allInPricing=true&platform=tc_de`,
      `${TICOMBO_BASE}/prod/discovery/events/${cleanEventId}/listings?limit=50&sort=lowestprice&allInPricing=true&platform=tc_de`,
      `${TICOMBO_BASE}/prod/discovery/events/${cleanEventId}/listings?limit=50&allInPricing=true`,
    ];

    let lastErrorStatus = null;
    let lastErrorText = "";

    for (let i = 0; i < candidateUrls.length; i++) {
      const url = candidateUrls[i];
      try {
        const headers = getTicomboHeaders();
        const res = await fetch(url, { method: "GET", headers });
        updateTicomboCookiesFromResponse(res);

        if (res.ok) {
          data = await res.json();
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

    // Track total event ticket count
    totalPlacesCount += listingAmount;

    // Filter by minSeats availability
    if (listingAmount < minSeats) continue;

    // Filter by section match
    if (!matchesSection(item, targetSections)) continue;

    // Section-specific listing ticket count
    sectionPlacesCount += listingAmount;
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
      foundQuantityVal = listingAmount;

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
