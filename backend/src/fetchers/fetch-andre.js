import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
};

/**
 * Checks ticket availability on Andre Rieu / Paylogic Storefront & Seating APIs.
 *
 * @param {object} opts
 * @param {string} opts.eventId - 32-char hex UUID for the sale event
 * @param {string|null} opts.section - Target section (null = broad mode)
 * @param {number} opts.minSeats - Minimum seats desired (for matching queries)
 * @param {number|null} opts.maxPrice - Max price ceiling in cents (null = no limit)
 * @returns {Promise<object>}
 */
export async function fetchANDRE({ eventId, section, minSeats = 1, maxPrice }) {
  const start = Date.now();

  // Parse target sections if specified (comma or space separated)
  let targetSections = null;
  if (section) {
    targetSections = section
      .split(/[\s,]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
  }

  try {
    // 0. Retrieve the required JWT token from sales API
    const salesUrl = `https://shopping-api.paylogic.com/sales/${eventId}`;
    let token = null;
    try {
      const salesRes = await axios.get(salesUrl, { headers, timeout: 10000 });
      token = salesRes.data?.jwt_token;
    } catch (err) {
      const status = err.response?.status;
      if (status === 404) {
        return {
          success: true,
          isAvailable: false,
          foundPrice: null,
          priceExceeded: false,
          placesCount: 0,
          eventName: "Andre Rieu Event",
          latencyMs: Date.now() - start,
        };
      }
      throw err;
    }

    if (!token) {
      throw new Error("Failed to retrieve JWT token from sales API");
    }

    // 1. Fetch storefront metadata & mappings using the JWT Bearer token
    const storefrontUrl = `https://shopping-api.paylogic.com/storefront?sale=https://shopping-api.paylogic.com/sales/${eventId}`;
    let storefrontRes;
    try {
      storefrontRes = await axios.get(storefrontUrl, {
        headers: {
          ...headers,
          Authorization: `Bearer ${token}`,
        },
        timeout: 10000,
      });
    } catch (err) {
      // Graceful handling for waiting-list / 404 / errors
      const status = err.response?.status;
      if (status === 404) {
        return {
          success: true,
          isAvailable: false,
          foundPrice: null,
          priceExceeded: false,
          placesCount: 0,
          eventName: "Andre Rieu Event",
          latencyMs: Date.now() - start,
        };
      }
      throw err;
    }

    const storefrontData = storefrontRes.data;
    if (!storefrontData || typeof storefrontData !== "object") {
      throw new Error("Invalid storefront response structure");
    }

    // Map product URL -> pricing & category details
    const productMap = {};
    const embeddedProducts = storefrontData._embedded?.["shop:product"] || [];
    const categories = storefrontData.categories || [];

    // Loop categories and items to get pricing
    for (const cat of categories) {
      const items = cat.items || [];
      for (const item of items) {
        const productHref = item.product; // e.g. "https://shopping-api.paylogic.com/products/e1e0686e459f49c181016a38b9097f74"
        if (productHref && item.unit_price) {
          const priceCents = Math.round(parseFloat(item.unit_price.amount) * 100);
          productMap[productHref] = {
            price: priceCents, // e.g. 16575 cents
            isSoldOut: item.is_sold_out || false,
          };
        }
      }
    }

    // Resolve category names from shop:product
    for (const p of embeddedProducts) {
      const productHref = p._links?.self?.href;
      if (productHref && productMap[productHref]) {
        productMap[productHref].name = p.name?.en || p.name?.nl || "Bilet";
      }
    }

    // Map section URL -> section code/name
    const sectionMap = {};
    const embeddedSections = storefrontData._embedded?.["shop:section"] || [];
    for (const s of embeddedSections) {
      const sectionHref = s._links?.self?.href;
      if (sectionHref) {
        sectionMap[sectionHref] = {
          code: s.code?.toUpperCase() || "",
          name: s.name || "",
        };
      }
    }

    // Get event info
    const eventInfo = storefrontData._embedded?.["shop:event"];
    const eventName = eventInfo?.title?.en || eventInfo?.title?.nl || "Andre Rieu Event";

    // 2. Fetch seating status using the JWT Bearer token
    const seatingUrl = `https://shopping-api.paylogic.com/storefront/seating?sale=https://shopping-api.paylogic.com/sales/${eventId}&cache_allowed=true`;
    let seatingRes;
    try {
      seatingRes = await axios.get(seatingUrl, {
        headers: {
          ...headers,
          Authorization: `Bearer ${token}`,
        },
        timeout: 15000,
      });
    } catch (err) {
      const status = err.response?.status;
      if (status === 404) {
        return {
          success: true,
          isAvailable: false,
          foundPrice: null,
          priceExceeded: false,
          placesCount: 0,
          eventName,
          latencyMs: Date.now() - start,
        };
      }
      throw err;
    }

    const seatingData = seatingRes.data;
    if (!seatingData || typeof seatingData !== "object" || !seatingData._embedded) {
      throw new Error("Invalid seating response structure");
    }

    const seats = seatingData._embedded["shop:seat"] || [];

    // Loop seats and check matching criteria
    let isAvailable = false;
    let cheapestMatchingPrice = null;
    let priceExceeded = false;
    let matchedSectionsSet = new Set();
    let totalAvailableSeatsCount = 0;

    for (const seat of seats) {
      if (!seat.is_available) continue;

      // Count ALL available seats in the entire event
      totalAvailableSeatsCount++;

      // Resolve section
      const seatSectionHref = seat._links?.["shop:section"]?.href;
      const mappedSection = sectionMap[seatSectionHref];
      const sectionCode = mappedSection ? mappedSection.code : "";

      // Verify section matches target list
      if (targetSections) {
        if (!sectionCode || !targetSections.includes(sectionCode)) {
          continue;
        }
      }

      // Resolve product pricing
      const seatProductHref = seat._links?.["shop:product"]?.[0]?.href;
      const mappedProduct = productMap[seatProductHref];
      if (!mappedProduct) continue;

      const priceCents = mappedProduct.price;

      // Keep track of cheapest matching price
      if (cheapestMatchingPrice === null || priceCents < cheapestMatchingPrice) {
        cheapestMatchingPrice = priceCents;
      }

      // Check if price is within limits
      if (!maxPrice || priceCents <= maxPrice) {
        isAvailable = true;
        if (sectionCode) {
          matchedSectionsSet.add(sectionCode);
        }
      }
    }

    // Check if price exceeded limit
    if (cheapestMatchingPrice !== null && !isAvailable) {
      priceExceeded = true;
      // Collect sections where tickets are available even if they exceed price
      for (const seat of seats) {
        if (!seat.is_available) continue;
        const seatSectionHref = seat._links?.["shop:section"]?.href;
        const mappedSection = sectionMap[seatSectionHref];
        const sectionCode = mappedSection ? mappedSection.code : "";
        if (targetSections && (!sectionCode || !targetSections.includes(sectionCode))) continue;
        if (sectionCode) {
          matchedSectionsSet.add(sectionCode);
        }
      }
    }

    const foundSection = matchedSectionsSet.size > 0 ? [...matchedSectionsSet].join(", ") : null;

    return {
      success: true,
      isAvailable,
      foundPrice: cheapestMatchingPrice,
      priceExceeded,
      placesCount: totalAvailableSeatsCount,
      foundSection,
      eventName,
      latencyMs: Date.now() - start,
    };

  } catch (err) {
    const normalized = normalizeError(err);
    return {
      success: false,
      errorMessage: `${normalized.category}: ${normalized.message}`,
      errorCategory: normalized.category,
      httpStatus: normalized.httpStatus,
      retryable: normalized.retryable,
      latencyMs: Date.now() - start,
    };
  }
}
