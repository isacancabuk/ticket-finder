import { normalizeError } from "../utils/normalizeError.js";
import { paylogicGet } from "../utils/andreTelemetryProvider.js";
import { isAndreIndirectId, resolveAndreSale } from "../utils/andreShortLink.js";

const PAYLOGIC_API = "https://shopping-api.protected.paylogic.com";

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

// Waiting-list satışları (requires_approval) için storefront/seating çağrılarını atlamak üzere kısa önbellek
const WAITING_LIST_TTL_MS = 10 * 60 * 1000;
const waitingListSales = new Map(); // saleId -> expiresAt

/**
 * Satış şu an bilet satmıyor (Paylogic satışı yok ya da yalnız waiting list) → bulunamadı.
 * Boş `_sharedPayload` döner; gruptaki diğer sorgular HTTP yapmadan aynı sonucu alır.
 */
function notOnSaleResult(start, saleState) {
  return {
    success: true,
    isAvailable: false,
    foundPrice: null,
    priceExceeded: false,
    placesCount: 0,
    foundSection: null,
    eventName: null,
    eventDate: null,
    saleState,
    latencyMs: Date.now() - start,
    _sharedPayload: { productMap: {}, sectionMap: {}, eventName: null, eventDate: null, seats: [] },
  };
}

/** Test yardımcısı */
export function _resetAndreWaitingListCache() {
  waitingListSales.clear();
}

/**
 * Checks ticket availability on Andre Rieu / Paylogic Storefront & Seating APIs.
 *
 * @param {object} opts
 * @param {string} opts.eventId - 32-char hex UUID for the sale event, or a short-link key
 *   (`tix:<kod>` / `tour:<dil>/<slug>`) resolved to the current sale via andreShortLink.js
 * @param {string|null} opts.section - Target section (null = broad mode)
 * @param {number} opts.minSeats - Minimum seats desired (for matching queries)
 * @param {number|null} opts.maxPrice - Max price ceiling in cents (null = no limit)
 * @param {object|null} opts._sharedData - Pre-fetched shared data for grouped execution.
 * @returns {Promise<object>}
 */
export async function fetchANDRE({ eventId, section, minSeats = 1, maxPrice, _sharedData = null }) {
  const start = Date.now();

  // Parse target sections if specified (comma-separated; spaces are valid inside section codes like "202 NOORD")
  let targetSections = null;
  if (section) {
    targetSections = section
      .split(/,+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
  }

  try {
    let productMap, sectionMap, eventName, eventDate, seats;

    if (_sharedData) {
      // ── Grouped execution: skip all HTTP calls, use shared data ──
      console.log(
        `[ANDRE] 🔗 Using shared data for evaluation (eventId=${eventId} section=${section || "ALL"})`,
      );
      productMap = _sharedData.productMap;
      sectionMap = _sharedData.sectionMap;
      eventName = _sharedData.eventName;
      eventDate = _sharedData.eventDate ?? null;
      seats = _sharedData.seats;
    } else {
      // ── Full API fetch ──

      // Kısa link / etkinlik sayfası sorgusu: o anki Paylogic satış id'sini çöz
      let saleId = eventId;
      if (isAndreIndirectId(eventId)) {
        const resolved = await resolveAndreSale(eventId);
        if (!resolved.saleId) return notOnSaleResult(start, "NO_SALE");
        saleId = resolved.saleId;
      }
      if ((waitingListSales.get(saleId) || 0) > Date.now()) {
        return notOnSaleResult(start, "WAITING_LIST");
      }

      // 0. Retrieve the required JWT token from sales API
      const salesUrl = `${PAYLOGIC_API}/sales/${saleId}`;
      let token = null;
      try {
        const salesRes = await paylogicGet(salesUrl, { timeout: 10000 });
        token = salesRes.data?.jwt_token;
        // Waiting list ayrı bir "talep" satışıdır (requires_approval); koltuk/bilet satmaz
        if (salesRes.data?.requires_approval === true) {
          waitingListSales.set(saleId, Date.now() + WAITING_LIST_TTL_MS);
          console.log(
            `[ANDRE] ⏳ Satış ${saleId} waiting list (requires_approval) — bilet satışı değil, bulunamadı (eventId=${eventId})`,
          );
          return notOnSaleResult(start, "WAITING_LIST");
        }
      } catch (err) {
        const status = err.response?.status;
        if (status === 404) {
          return {
            success: true,
            isAvailable: false,
            foundPrice: null,
            priceExceeded: false,
            placesCount: 0,
            foundSection: null,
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
        Authorization: `Bearer ${token}`,
      };

      // 1. Fetch storefront metadata & mappings using the JWT Bearer token
      const storefrontUrl = `${PAYLOGIC_API}/storefront?sale=${PAYLOGIC_API}/sales/${saleId}`;
      let storefrontRes;
      try {
        storefrontRes = await paylogicGet(storefrontUrl, {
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
            foundSection: null,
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
      eventName =
        eventInfo?.title?.en ||
        eventInfo?.title?.nl ||
        Object.values(eventInfo?.title || {}).find(Boolean) ||
        "Andre Rieu Event";
      eventDate = eventInfo?.event_start ? eventInfo.event_start.split("T")[0] : null;

      // 2. Fetch seating status using the JWT Bearer token
      const seatingUrl = `${PAYLOGIC_API}/storefront/seating?sale=${PAYLOGIC_API}/sales/${saleId}&cache_allowed=true`;
      let seatingRes;
      try {
        seatingRes = await paylogicGet(seatingUrl, {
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
            foundSection: null,
            eventName,
            eventDate,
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

    // Phase 2: Her sıradaki ardışık koltuk dizilerinde minSeats genişliğinde kayan pencere.
    // Pencere fiyatı = penceredeki en pahalı koltuk (minSeats bilet alınınca bilet başı tavan);
    // pencere bütçe içindeyse bilet bulunmuştur. Böylece pahalı koltuklarla aynı dizideki
    // ucuz bir 2'li de yakalanır.
    const windowSize = Math.max(1, minSeats || 1);
    let bestAvailablePrice = null;
    let bestExceededPrice = null;
    const availableSections = new Set();
    const exceededSectionsByPrice = new Map(); // price -> Set<sectionCode>

    for (const [secCode, rows] of Object.entries(sectionRowSeats)) {
      for (const rowSeats of Object.values(rows)) {
        // Sort by position for adjacency detection
        rowSeats.sort((a, b) => a.position - b.position);

        // Ardışık dizilere böl (position farkı 1)
        const runs = [];
        for (const s of rowSeats) {
          const run = runs[runs.length - 1];
          if (run && s.position === run[run.length - 1].position + 1) run.push(s);
          else runs.push([s]);
        }

        for (const run of runs) {
          for (let i = 0; i + windowSize <= run.length; i++) {
            const windowPrice = Math.max(...run.slice(i, i + windowSize).map((s) => s.priceCents));

            if (!maxPrice || windowPrice <= maxPrice) {
              if (bestAvailablePrice === null || windowPrice < bestAvailablePrice) {
                bestAvailablePrice = windowPrice;
              }
              if (secCode !== "UNKNOWN") availableSections.add(secCode);
            } else {
              if (bestExceededPrice === null || windowPrice < bestExceededPrice) {
                bestExceededPrice = windowPrice;
              }
              if (secCode !== "UNKNOWN") {
                if (!exceededSectionsByPrice.has(windowPrice)) exceededSectionsByPrice.set(windowPrice, new Set());
                exceededSectionsByPrice.get(windowPrice).add(secCode);
              }
            }
          }
        }
      }
    }

    // priceExceeded yalnızca kriterlere uyan grup var ama hepsi maxPrice'ı aşıyorsa true olur.
    const isAvailable = bestAvailablePrice !== null;
    const priceExceeded = !isAvailable && bestExceededPrice !== null;
    const cheapestMatchingPrice = isAvailable ? bestAvailablePrice : bestExceededPrice;
    // Bulunan bölüm: bütçe içi pencere olan section'lar; yoksa en ucuz aşan fiyattaki section'lar
    const matchedSectionsSet = isAvailable
      ? availableSections
      : exceededSectionsByPrice.get(bestExceededPrice) || new Set();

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
      eventDate,
      latencyMs: Date.now() - start,
      // Shared payload for grouped execution (only on full fetch, not shared data re-evaluation)
      _sharedPayload: !_sharedData ? { productMap, sectionMap, eventName, eventDate, seats } : undefined,
    };

  } catch (err) {
    const normalized = normalizeError(err);
    return {
      success: false,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      placesCount: 0,
      foundSection: null,
      eventName: null,
      errorMessage: `${normalized.category}: ${normalized.message}`,
      errorCategory: normalized.category,
      httpStatus: normalized.httpStatus,
      retryable: normalized.retryable,
      latencyMs: Date.now() - start,
    };
  }
}
