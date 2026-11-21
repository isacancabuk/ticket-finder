import axios from "axios";
import { normalizeError } from "./normalizeError.js";
import { getTmCookie } from "./tmCookieStore.js";

const DOMAIN_CONFIG = {
  ES: {
    baseUrl: "https://availability.ticketmaster.es/api/ticketselection",
    referer: "https://www.ticketmaster.es/",
    origin: "https://www.ticketmaster.es",
    cookieEnv: "TM_ES_COOKIE",
  },
  BE: {
    baseUrl: "https://availability.ticketmaster.be/api/ticketselection",
    referer: "https://www.ticketmaster.be/",
    origin: "https://www.ticketmaster.be",
    cookieEnv: "TM_BE_COOKIE",
  },
  CH: {
    baseUrl: "https://availability.ticketmaster.ch/api/ticketselection",
    referer: "https://www.ticketmaster.ch/",
    origin: "https://www.ticketmaster.ch",
    cookieEnv: "TM_CH_COOKIE",
  },
};

export const TICKET_SELECTION_DOMAINS = ["ES", "BE", "CH"];

/**
 * Fetches the raw ticket selection payload once for an event.
 * Grouped execution calls this a single time and evaluates each query in memory.
 *
 * @returns {Promise<{success: true, data: object} | {success: false, errorMessage: string, errorCategory: string, httpStatus: number|null, retryable: boolean}>}
 */
export async function fetchTicketSelectionData(eventId, domain) {
  const config = DOMAIN_CONFIG[domain];
  if (!config) {
    return {
      success: false,
      errorMessage: `CONFIG_ERROR: ticket selection desteklenmiyor (${domain})`,
      errorCategory: "CONFIG_ERROR",
      httpStatus: null,
      retryable: false,
    };
  }

  const cookie = getTmCookie(domain);
  const url = `${config.baseUrl}/${eventId}?subChannelId=1`;
  const headers = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    Referer: config.referer,
    Origin: config.origin,
    Cookie: cookie,
  };

  try {
    const res = await axios.get(url, { headers, timeout: 7000 });
    const data = res.data;

    if (!data || typeof data !== "object" || !Array.isArray(data.ticketTypes)) {
      return {
        success: false,
        errorMessage: "PARSING_ERROR: ticket selection response missing ticketTypes",
        errorCategory: "PARSING_ERROR",
        httpStatus: res.status,
        retryable: false,
      };
    }

    return { success: true, data };
  } catch (err) {
    const normalized = normalizeError(err);
    return {
      success: false,
      errorMessage: `${normalized.category}: ${normalized.message}`,
      errorCategory: normalized.category,
      httpStatus: normalized.httpStatus,
      retryable: normalized.retryable,
    };
  }
}

/**
 * Evaluates a ticket selection payload against one query's criteria.
 * `section` virgülle ayrılmış birden fazla bölüm içerebilir (başlıkta içerme eşleşmesi).
 * Uygun biletler içinde en ucuz fiyat seçilir; hepsi maxPrice'ı aşıyorsa aşan en ucuz fiyat
 * priceExceeded ile döner.
 */
export function evaluateTicketSelection(data, { section, maxPrice, minSeats = 1 }) {
  const targetSections = section
    ? section.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
    : [];

  let available = null;
  let exceeded = null;

  for (const tt of data.ticketTypes) {
    if (tt.locked || tt.membershipLocked) continue;

    // Check if quantities allow at least minSeats
    const quantities = Array.isArray(tt.quantities) ? tt.quantities : [];
    const hasEnoughSeats = quantities.some((q) => q >= minSeats && q > 0);
    if (!hasEnoughSeats) continue;

    // Section matching if specified
    if (targetSections.length > 0) {
      const titleLower = (tt.title || "").toLowerCase();
      if (!targetSections.some((target) => titleLower.includes(target))) continue;
    }

    // Find the maximum available quantity in this group to report placesCount
    const maxAvailableQuantity = Math.max(...quantities.filter((q) => q > 0), 0);
    const title = tt.title || "General Admission";

    // Check prices
    const prices = Array.isArray(tt.prices) ? tt.prices : [];
    for (const p of prices) {
      // faceValue is in EUR (e.g. 110), serviceFeeChargesValue is in EUR (e.g. 14.50)
      // Convert to cents
      const rawFace = typeof p.faceValue === "number" ? p.faceValue : 0;
      const rawFee = typeof p.serviceFeeChargesValue === "number" ? p.serviceFeeChargesValue : 0;
      const totalPriceCents = Math.round((rawFace + rawFee) * 100);

      if (totalPriceCents <= 0) continue;

      const candidate = { price: totalPriceCents, section: title, placesCount: maxAvailableQuantity };
      if (maxPrice && totalPriceCents > maxPrice) {
        if (!exceeded || totalPriceCents < exceeded.price) exceeded = candidate;
      } else if (!available || totalPriceCents < available.price) {
        available = candidate;
      }
    }
  }

  const best = available || exceeded;
  return {
    success: true,
    isAvailable: !!available,
    foundPrice: best?.price ?? null,
    priceExceeded: !available && !!exceeded,
    foundSection: best?.section ?? null,
    placesCount: best?.placesCount ?? 0,
  };
}

/**
 * Fetches ticket selection schema for an event and evaluates availability.
 * Strict rules applied to prevent false positives.
 */
export async function fetchTicketSelection(eventId, section, maxPrice, domain, minSeats = 1) {
  const fetched = await fetchTicketSelectionData(eventId, domain);
  if (!fetched.success) return fetched;
  return evaluateTicketSelection(fetched.data, { section, maxPrice, minSeats });
}
