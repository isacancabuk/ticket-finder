import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";

const PAYLOGIC_API = "https://shopping-api.protected.paylogic.com";

const headers = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
};

/**
 * Extracts the UUID (last path segment) from a Paylogic href URL.
 * This prevents domain mismatch between storefront metadata and seating API responses.
 *
 * e.g. "https://shopping-api.protected.paylogic.com/sections/20b397ad..." → "20b397ad..."
 * e.g. "https://shopping-api.paylogic.com/sections/20b397ad..."          → "20b397ad..."
 *
 * @param {string} href
 * @returns {string}
 */
function extractUUID(href) {
  if (!href) return "";
  const parts = href.split("/");
  return parts[parts.length - 1] || "";
}

/**
 * Checks ticket availability on Andre Rieu / Paylogic Storefront & Seating APIs.
 *
 * @param {object} opts
 * @param {string} opts.eventId - 32-char hex UUID for the sale event
 * @param {string|null} opts.section - Target section (null = broad mode)
 * @param {number} opts.minSeats - Minimum seats desired (for matching queries)
 * @param {number|null} opts.maxPrice - Max price ceiling in cents (null = no limit)
 * @param {object|null} opts._sharedData - Pre-fetched shared data for grouped execution.
 * @returns {Promise<object>}
 */
export async function fetchANDRE({ eventId, section, minSeats = 1, maxPrice, _sharedData = null }) {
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
    let productMap, sectionMap, eventName, seats;

    if (_sharedData) {
      // ── Grouped execution: skip all HTTP calls, use shared data ──
      console.log(
        `[ANDRE] 🔗 Using shared data for evaluation (eventId=${eventId} section=${section || "ALL"})`,
      );
      productMap = _sharedData.productMap;
      sectionMap = _sharedData.sectionMap;
      eventName = _sharedData.eventName;
      seats = _sharedData.seats;
    } else {
      // ── Full API fetch ──

      // 0. Retrieve the required JWT token from sales API
      const salesUrl = `${PAYLOGIC_API}/sales/${eventId}`;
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

      const authHeaders = {
        ...headers,
        Authorization: `Bearer ${token}`,
      };

      // 1. Fetch storefront metadata & mappings using the JWT Bearer token
      const storefrontUrl = `${PAYLOGIC_API}/storefront?sale=${PAYLOGIC_API}/sales/${eventId}`;
      let storefrontRes;
      try {
        storefrontRes = await axios.get(storefrontUrl, {
          headers: authHeaders,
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

      // Map product UUID -> pricing & category details (UUID-based to prevent domain mismatch)
      productMap = {};
      const embeddedProducts = storefrontData._embedded?.["shop:product"] || [];
      const categories = storefrontData.categories || [];

      // Loop categories and items to get pricing
      for (const cat of categories) {
        const items = cat.items || [];
        for (const item of items) {
          const productHref = item.product;
          if (productHref && item.unit_price) {
            const productUUID = extractUUID(productHref);
            const priceCents = Math.round(parseFloat(item.unit_price.amount) * 100);
            productMap[productUUID] = {
              price: priceCents, // e.g. 16575 cents
              isSoldOut: item.is_sold_out || false,
            };
          }
        }
      }

      // Resolve category names from shop:product
      for (const p of embeddedProducts) {
        const productHref = p._links?.self?.href;
        const productUUID = extractUUID(productHref);
        if (productUUID && productMap[productUUID]) {
          productMap[productUUID].name = p.name?.en || p.name?.nl || "Bilet";
        }
      }

      // Map section UUID -> section code/name (UUID-based to prevent domain mismatch)
      sectionMap = {};
      const embeddedSections = storefrontData._embedded?.["shop:section"] || [];
      for (const s of embeddedSections) {
        const sectionHref = s._links?.self?.href;
        const sectionUUID = extractUUID(sectionHref);
        if (sectionUUID) {
          sectionMap[sectionUUID] = {
            code: s.code?.toUpperCase() || "",
            name: s.name || "",
          };
        }
      }

      // Get event info
      const eventInfo = storefrontData._embedded?.["shop:event"];
      eventName = eventInfo?.title?.en || eventInfo?.title?.nl || "Andre Rieu Event";

      // 2. Fetch seating status using the JWT Bearer token
      const seatingUrl = `${PAYLOGIC_API}/storefront/seating?sale=${PAYLOGIC_API}/sales/${eventId}&cache_allowed=true`;
      let seatingRes;
      try {
        seatingRes = await axios.get(seatingUrl, {
          headers: authHeaders,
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

      seats = seatingData._embedded["shop:seat"] || [];
    }

    // ── Evaluate seats against query criteria ──

    let isAvailable = false;
    let cheapestMatchingPrice = null;
    let priceExceeded = false;
    let matchedSectionsSet = new Set();
    let totalAvailableSeatsCount = 0;
    let unmappedSectionCount = 0;
    let unmappedProductCount = 0;

    // Phase 1: Group available seats by section+row for consecutive seat detection.
    // Structure: { sectionCode: { rowName: [{ position, priceCents }] } }
    const sectionRowSeats = {};

    for (const seat of seats) {
      if (!seat.is_available) continue;

      // Count ALL available seats in the entire event
      totalAvailableSeatsCount++;

      // Resolve section via UUID-based mapping
      const seatSectionHref = seat._links?.["shop:section"]?.href;
      const seatSectionUUID = extractUUID(seatSectionHref);
      const mappedSection = sectionMap[seatSectionUUID];
      const sectionCode = mappedSection ? mappedSection.code : "";

      if (!mappedSection && seatSectionUUID) {
        unmappedSectionCount++;
      }

      // Verify section matches target list
      if (targetSections) {
        if (!sectionCode || !targetSections.includes(sectionCode)) {
          continue;
        }
      }

      // Resolve product pricing via UUID-based mapping
      const seatProductHref = seat._links?.["shop:product"]?.[0]?.href;
      const seatProductUUID = extractUUID(seatProductHref);
      const mappedProduct = productMap[seatProductUUID];
      if (!mappedProduct) {
        if (seatProductUUID) unmappedProductCount++;
        continue;
      }

      const priceCents = mappedProduct.price;
      const rowName = seat.row?.name || seat.row?.code || "UNKNOWN";
      const position = seat.position ?? -1;

      // Group seat by section and row for adjacency checking
      const secKey = sectionCode || "UNKNOWN";
      if (!sectionRowSeats[secKey]) sectionRowSeats[secKey] = {};
      if (!sectionRowSeats[secKey][rowName]) sectionRowSeats[secKey][rowName] = [];
      sectionRowSeats[secKey][rowName].push({ position, priceCents });
    }

    // Phase 2: Evaluate each section's rows for consecutive seats.
    // Price and section tracking ONLY happens for valid consecutive groups.
    for (const [secCode, rows] of Object.entries(sectionRowSeats)) {
      for (const [rowName, rowSeats] of Object.entries(rows)) {
        // Sort by position for adjacency detection
        rowSeats.sort((a, b) => a.position - b.position);

        if (minSeats <= 1) {
          // minSeats=1: any single seat is enough — track its price
          for (const s of rowSeats) {
            // Track price for this qualifying seat
            if (cheapestMatchingPrice === null || s.priceCents < cheapestMatchingPrice) {
              cheapestMatchingPrice = s.priceCents;
            }
            if (!maxPrice || s.priceCents <= maxPrice) {
              isAvailable = true;
              if (secCode !== "UNKNOWN") matchedSectionsSet.add(secCode);
            } else {
              if (secCode !== "UNKNOWN") matchedSectionsSet.add(secCode);
            }
          }
        } else {
          // minSeats > 1: find all consecutive runs, only track price for valid groups.
          // Use a sliding window to find all consecutive runs.
          let runStart = 0;
          for (let i = 1; i <= rowSeats.length; i++) {
            const isConsecutive = i < rowSeats.length && rowSeats[i].position === rowSeats[i - 1].position + 1;

            if (!isConsecutive) {
              // End of a run: runStart..i-1
              const runLength = i - runStart;

              if (runLength >= minSeats) {
                // This is a valid consecutive group — now evaluate price
                const runSeats = rowSeats.slice(runStart, i);
                const runCheapest = Math.min(...runSeats.map((s) => s.priceCents));
                const allWithinBudget = runSeats.every((s) => !maxPrice || s.priceCents <= maxPrice);

                // Track cheapest price among valid consecutive groups
                if (cheapestMatchingPrice === null || runCheapest < cheapestMatchingPrice) {
                  cheapestMatchingPrice = runCheapest;
                }

                if (allWithinBudget) {
                  isAvailable = true;
                  if (secCode !== "UNKNOWN") matchedSectionsSet.add(secCode);
                } else {
                  // Consecutive seats exist but above budget
                  if (secCode !== "UNKNOWN") matchedSectionsSet.add(secCode);
                }
              }
              // No else — scattered seats below minSeats contribute nothing

              runStart = i;
            }
          }
        }
      }
    }

    // priceExceeded is ONLY true when consecutive groups exist but all exceed maxPrice.
    // If no consecutive groups exist at all, cheapestMatchingPrice stays null → no priceExceeded.
    if (cheapestMatchingPrice !== null && !isAvailable) {
      priceExceeded = true;
    }

    // Log warnings for unmapped sections/products (helps debug mapping issues)
    if (unmappedSectionCount > 0) {
      console.warn(
        `[ANDRE] ⚠️ ${unmappedSectionCount} available seats had unmapped section UUIDs (eventId=${eventId})`,
      );
    }
    if (unmappedProductCount > 0) {
      console.warn(
        `[ANDRE] ⚠️ ${unmappedProductCount} available seats had unmapped product UUIDs (eventId=${eventId})`,
      );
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
      // Shared payload for grouped execution (only on full fetch, not shared data re-evaluation)
      _sharedPayload: !_sharedData ? { productMap, sectionMap, eventName, seats } : undefined,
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
