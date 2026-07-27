import axios from "axios";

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
 * Fetches ticket selection schema for an event and evaluates availability.
 * Strict rules applied to prevent false positives.
 */
export async function fetchTicketSelection(eventId, section, maxPrice, latencyMs, domain, minSeats = 1) {
  const config = DOMAIN_CONFIG[domain];
  if (!config) {
    return { success: false, isAvailable: false };
  }

  const cookie = process.env[config.cookieEnv] || "";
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
      return { success: false, isAvailable: false };
    }

    let isAvailable = false;
    let foundPrice = null;
    let priceExceeded = false;
    let foundSection = null;
    let placesCount = 0;

    // Filter and evaluate ticketTypes
    for (const tt of data.ticketTypes) {
      if (tt.locked || tt.membershipLocked) continue;

      // Check if quantities allow at least minSeats
      const quantities = Array.isArray(tt.quantities) ? tt.quantities : [];
      const hasEnoughSeats = quantities.some((q) => q >= minSeats && q > 0);
      if (!hasEnoughSeats) continue;

      // Find the maximum available quantity in this group to report placesCount
      const maxAvailableQuantity = Math.max(...quantities.filter((q) => q > 0), 0);

      // Section matching if specified
      if (section) {
        const titleLower = (tt.title || "").toLowerCase();
        const secLower = section.toLowerCase();
        if (!titleLower.includes(secLower)) {
          continue;
        }
      }

      // Check prices
      const prices = Array.isArray(tt.prices) ? tt.prices : [];
      for (const p of prices) {
        // faceValue is in EUR (e.g. 110), serviceFeeChargesValue is in EUR (e.g. 14.50)
        // Convert to cents
        const rawFace = typeof p.faceValue === "number" ? p.faceValue : 0;
        const rawFee = typeof p.serviceFeeChargesValue === "number" ? p.serviceFeeChargesValue : 0;
        const totalPriceCents = Math.round((rawFace + rawFee) * 100);

        if (totalPriceCents <= 0) continue;

        if (maxPrice && totalPriceCents > maxPrice) {
          priceExceeded = true;
          continue;
        }

        // We found a match!
        isAvailable = true;
        priceExceeded = false; // Reset if we found a valid price
        foundPrice = totalPriceCents;
        foundSection = tt.title || "General Admission";
        placesCount = maxAvailableQuantity;
        break;
      }

      if (isAvailable) break;
    }

    return {
      success: true,
      isAvailable,
      foundPrice,
      priceExceeded,
      foundSection,
      placesCount,
    };
  } catch (err) {
    return { success: false, isAvailable: false, error: err.message };
  }
}
