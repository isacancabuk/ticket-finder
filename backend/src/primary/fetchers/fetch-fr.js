import axios from "axios";
import { readFile, writeFile, rename } from "fs/promises";
import path from "path";
import { normalizeError } from "../utils/normalizeError.js";
import { frCache } from "../utils/frCache.js";
import { parseTicketmasterUrl } from "../utils/parseTicketmasterUrl.js";

import { getFrHeaders } from "../utils/frCookieHelper.js";

const partnerId = "78768"; // Standard partner ID for ticketmaster.fr

/**
 * Normalizes the new /api/liste-seance response format to the legacy
 * grille-tarifaire format that downstream code expects.
 *
 * New API fields → Legacy fields:
 *   idSeance  → idseanc
 *   available → hasPlacesDispo
 *   labels[0] → llgseanc
 *   priceMin  → (kept as-is, no infoCategories in new API)
 */
function normalizeSeanceResponse(data) {
  if (!Array.isArray(data)) return [];
  return data.map(s => ({
    idseanc: s.idSeance ?? s.idseanc,
    dateSeance: s.dateSeance,
    hasPlacesDispo: s.available ?? s.hasPlacesDispo ?? true,
    llgseanc: s.labels?.[0] ?? s.llgseanc ?? null,
    priceMin: s.priceMin,
    resaleAvailable: s.resaleAvailable || false,
    // Preserve infoCategories if present (old API had them, new API doesn't)
    ...(s.infoCategories ? { infoCategories: s.infoCategories } : {}),
  }));
}

// Checks if a window of seats is consecutive (all diffs are consistently either 1 or 2)
function isConsecutiveGroup(windowSeats) {
  if (windowSeats.length < 2) return true;
  
  const diffs = [];
  for (let k = 1; k < windowSeats.length; k++) {
    const diff = windowSeats[k].num - windowSeats[k - 1].num;
    diffs.push(diff);
  }
  
  const firstDiff = diffs[0];
  if (firstDiff !== 1 && firstDiff !== 2) return false;
  
  return diffs.every(d => d === firstDiff);
}

/**
 * Checks if a block name matches a searched section code.
 * - If `sec` is letter-only (e.g. "E", "Z"), use prefix matching so "E" matches "E1", "E14", etc.
 * - If `sec` contains digits (e.g. "E2", "Z1"), require exact match so "E2" does NOT match "E21".
 */
function matchesFRBlock(blockNameUpper, sec) {
  if (!blockNameUpper || !sec) return false;
  const isLetterOnly = /^[A-Z]+$/i.test(sec);
  if (isLetterOnly) {
    return blockNameUpper === sec || blockNameUpper.startsWith(sec);
  }
  return blockNameUpper === sec;
}

// Restricted/offline disabled categories on Ticketmaster FR (PMR / Wheelchair / Companion)
const RESTRICTED_CELINE_CATEGORIES = new Set(["A8", "H8"]);

/**
 * Checks if a category code belongs to restricted/offline disabled categories (A8, H8) on Celine Dion.
 * Returns true only if the event is Celine Dion, category is restricted AND the user did NOT explicitly search for it.
 *
 * @param {string} categoryCode
 * @param {string[]} sectionsList
 * @param {boolean} isCelineDion
 * @returns {boolean}
 */
function isRestrictedFRCategory(categoryCode, sectionsList, isCelineDion) {
  if (!isCelineDion || !categoryCode) return false;
  const catUpper = categoryCode.toUpperCase().trim();
  if (!RESTRICTED_CELINE_CATEGORIES.has(catUpper)) return false;
  // Allow if user explicitly searched for A8 or H8
  const explicitlySearched = sectionsList.some(sec => sec.toUpperCase() === catUpper);
  return !explicitlySearched;
}

/**
 * French Ticketmaster Fetcher
 *
 * Checks if seats matching the constraints (section, minSeats, maxPrice) are available.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric manifestation ID (idmanif)
 * @param {string|null} opts.section - Tribune block (e.g. "T1") or Category code (e.g. "CO")
 * @param {number} [opts.minSeats=1] - Minimum consecutive seats needed
 * @param {number|null} opts.maxPrice - Max price per ticket in cents
 * @param {string|null} [opts.eventUrl=null]
 * @param {string|null} [opts.dbEventName=null]
 * @returns {Promise<{
 *   success: boolean,
 *   isAvailable: boolean,
 *   foundPrice: number|null,
 *   priceExceeded: boolean,
 *   eventName?: string,
 *   eventDate?: string,
 *   latencyMs: number
 * }>}
 */
export async function fetchFR({ eventId, seanceId = null, section, minSeats = 1, maxPrice, eventUrl = null, dbEventName = null }) {
  const idmanif = eventId.toString();
  const start = Date.now();

  const isCelineDion =
    /celine/i.test(dbEventName || "") ||
    /celine/i.test(eventUrl || "") ||
    idmanif === "655006";

  const dynamicHeaders = await getFrHeaders();
  const headersFR = {
    "User-Agent": dynamicHeaders.userAgent,
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
    Referer: "https://www.ticketmaster.fr/",
    Cookie: dynamicHeaders.cookieString,
  };

  let isPack = false;
  if (eventUrl) {
    try {
      const parsed = parseTicketmasterUrl(eventUrl);
      isPack = parsed.isPack;
    } catch (err) {
      // ignore
    }
  }

  try {
    // 1. Get Séance ID (check cache first)
    let idseanc = seanceId ? seanceId.toString() : null;
    if (!idseanc && eventUrl) {
      try {
        const parsedUrl = new URL(eventUrl);
        const segments = parsedUrl.pathname.split("/").filter(Boolean);
        const idx = segments.indexOf("idseance");
        if (idx !== -1 && idx + 1 < segments.length) {
          idseanc = segments[idx + 1];
          console.log(`[fetch-fr] Extracted seanceId ${idseanc} from eventUrl`);
        }
      } catch (e) {
        // ignore
      }
    }
    let activeSeanceDate = null;
    let seancesArray = [];
    const cachedSeance = frCache.getSeance(idmanif);

    if (cachedSeance) {
      if (!idseanc) {
        idseanc = cachedSeance.idseanc ? cachedSeance.idseanc.toString() : null;
      }
      seancesArray = cachedSeance.seancesArray || [];
      if (seancesArray.length > 0 && idseanc) {
        const matchingSeance = seancesArray.find(s => s.idseanc && s.idseanc.toString() === idseanc);
        if (matchingSeance && matchingSeance.dateSeance) {
          activeSeanceDate = matchingSeance.dateSeance.split("T")[0];
        }
      }
    } else {
      let fetchSuccess = false;
      let rawSeances = [];
      let lastErrorMessage = null;
      let lastHttpStatus = null;

      // Try the new liste-seance endpoint first (grille-tarifaire was deprecated and returns 404)
      try {
        const seancesUrl = isPack
          ? `https://www.ticketmaster.fr/api/grille-tarifaire/pack/idpack/${idmanif}/${partnerId}?codLang=FR&codCoMod=WEB`
          : `https://www.ticketmaster.fr/api/liste-seance/manifestation/idmanif/${idmanif}/idtier/${partnerId}?codLang=FR&codmodco=WEB`;
        const res = await axios.get(seancesUrl, { headers: headersFR, timeout: 30000 });
        
        const isHtml = typeof res.data === "string" && res.data.trim().startsWith("<");
        if (!isHtml && res.status === 200) {
          if (isPack && res.data?.seances) {
            rawSeances = res.data.seances;
            fetchSuccess = true;
          } else if (!isPack && Array.isArray(res.data)) {
            rawSeances = normalizeSeanceResponse(res.data);
            fetchSuccess = true;
          }
        } else if (isHtml || (res.status === 200 && !Array.isArray(res.data) && !isPack)) {
          const isQueueIt = typeof res.data === "string" && (res.data.includes("queue-it") || res.data.includes("Queue-it") || res.data.includes("wait.ticketmaster"));
          if (isQueueIt) {
            lastErrorMessage = "Ticketmaster FR Queue-it bekleme odasına takıldı. Harvester üzerinden sırayı geçiniz.";
            lastHttpStatus = res.status;
          } else {
            lastErrorMessage = "Ticketmaster FR bot korumasına (Akamai/HTML) takıldı veya oturum geçersiz.";
            lastHttpStatus = res.status;
          }
        }
      } catch (err) {
        console.warn(`[fetch-fr] liste-seance API call failed, will try fallback if seanceId is available:`, err.message);
        lastErrorMessage = `liste-seance API error: ${err.message}`;
        lastHttpStatus = err.response?.status;
      }

      // If new endpoint failed or returned empty, and we have a seanceId, try the single-seance grille-tarifaire fallback
      if (!fetchSuccess && idseanc) {
        try {
          const newUrl = `https://www.ticketmaster.fr/api/grille-tarifaire/manifestation/idmanif/${idmanif}/seance/idseance/${idseanc}/${partnerId}?codLang=FR&codmodco=WEB`;
          console.log(`[fetch-fr] Trying single-seance fallback API: ${newUrl}`);
          const res = await axios.get(newUrl, { headers: headersFR, timeout: 30000 });
          const isHtml = typeof res.data === "string" && res.data.trim().startsWith("<");
          if (!isHtml && res.status === 200 && res.data && typeof res.data === "object" && (res.data.idseanc || res.data.idSeance)) {
            const normalized = res.data.idSeance ? normalizeSeanceResponse([res.data])[0] : res.data;
            const seanceObj = {
              ...normalized,
              fromNewApi: true
            };
            rawSeances = [seanceObj];
            fetchSuccess = true;
          } else if (isHtml) {
            lastErrorMessage = "Ticketmaster FR tekil seans API bot korumasına (HTML) takıldı.";
            lastHttpStatus = res.status;
          }
        } catch (err) {
          console.error(`[fetch-fr] Single-seance fallback API also failed:`, err.message);
          lastErrorMessage = `Single-seance fallback error: ${err.message}`;
          lastHttpStatus = err.response?.status;
        }
      }

      if (fetchSuccess && rawSeances.length > 0) {
        seancesArray = rawSeances;
        if (!idseanc) {
          const activeSeance = rawSeances.find(s => s.hasPlacesDispo) || rawSeances[0];
          idseanc = activeSeance.idseanc ? activeSeance.idseanc.toString() : null;
        }
        
        if (idseanc) {
          const matchingSeance = seancesArray.find(s => s.idseanc && s.idseanc.toString() === idseanc);
          if (matchingSeance && matchingSeance.dateSeance) {
            activeSeanceDate = matchingSeance.dateSeance.split("T")[0];
          }
        }
        
        frCache.setSeance(idmanif, idseanc, rawSeances);
      } else if (fetchSuccess && rawSeances.length === 0) {
        // API succeeded with valid JSON, but array is empty -> event has no séances
        console.log(`[fetch-fr] No séances found for event ${idmanif}`);
        return {
          success: true,
          isAvailable: false,
          foundPrice: null,
          priceExceeded: false,
          placesCount: 0,
          latencyMs: Date.now() - start,
        };
      } else {
        return {
          success: false,
          errorMessage: lastErrorMessage || "Ticketmaster FR bot korumasına takıldı veya çerez süresi doldu. Lütfen fr-harvester'ı çalıştırın.",
          errorCategory: "AUTH_OR_BLOCK",
          httpStatus: lastHttpStatus,
          latencyMs: Date.now() - start,
        };
      }
    }

    if (!idseanc) {
      return {
        success: false,
        errorMessage: "COULD_NOT_OBTAIN_SEANCE_ID",
        errorCategory: "API_ERROR",
        latencyMs: Date.now() - start,
      };
    }

    // Early return: if the selected séance is explicitly sold out, skip pricing grid
    // Prevents FAILED_TO_FETCH_PRICING_GRID errors when TM FR pricing API returns 400 for sold-out séances
    const selectedSeance = seancesArray.find(s => s.idseanc && s.idseanc.toString() === idseanc);
    if (selectedSeance && selectedSeance.hasPlacesDispo === false && !selectedSeance.resaleAvailable) {
      console.log(`[fetch-fr] Séance ${idseanc} is sold out (available=false, resaleAvailable=false) — returning no tickets`);
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        eventDate: activeSeanceDate,
        placesCount: 0,
        latencyMs: Date.now() - start,
      };
    }

    // 2. Get Pricing Grid in Cents (check cache first)
    let priceMap = frCache.getPriceMap(idseanc);
    if (!priceMap) {
      const seanceObj = seancesArray.find(s => s.idseanc.toString() === idseanc.toString());
      if (seanceObj && Array.isArray(seanceObj.infoCategories) && seanceObj.infoCategories.length > 0) {
        priceMap = {};
        const categoryNames = {};
        seanceObj.infoCategories.forEach(item => {
          const catCode = isPack ? (item.llcCatPl || item.codCatPl) : item.codCatPl;
          const priceEuros = item.priceMin || item.priceOrdre;
          if (catCode && priceEuros != null) {
            priceMap[catCode] = priceEuros;
            categoryNames[catCode] = item.llgCatPl || item.llcCatPl || catCode;
          }
        });

        // Supplement with ISM API for PACK/VIP categories missing from infoCategories
        // infoCategories often only contains STD (standard) categories, missing PCK (pack) types
        // like YL (CASHMERE THOUGHTS VIP), 5K (96 & FOREVER VIP), etc.
        try {
          const ismUrl = `https://www.ticketmaster.fr/api/grille-tarifaire/ism/${idseanc}/${partnerId}?codCodMod=WEB&codLang=FR`;
          const ismRes = await axios.post(ismUrl, {}, { headers: headersFR, timeout: 30000 });
          if (ismRes.status === 200 && Array.isArray(ismRes.data)) {
            let supplemented = 0;
            ismRes.data.forEach(item => {
              if (item.codcatpl && item.mntplace != null && !priceMap[item.codcatpl]) {
                priceMap[item.codcatpl] = item.mntplace;
                categoryNames[item.codcatpl] = item.llgcatpl || item.llccatpl || item.codcatpl;
                supplemented++;
              }
            });
            if (supplemented > 0) {
              console.log(`[fetch-fr] 💰 Supplemented priceMap with ${supplemented} categories from ISM API (PACK/VIP)`);
            }
          }
        } catch (ismErr) {
          console.warn(`[fetch-fr] ⚠️ ISM supplement failed (non-critical): ${ismErr.message}`);
        }

        frCache.setPriceMap(idseanc, priceMap, categoryNames);
      } else {
        try {
          const priceUrl = `https://www.ticketmaster.fr/api/grille-tarifaire/ism/${idseanc}/${partnerId}?codCodMod=WEB&codLang=FR`;
          const res = await axios.post(priceUrl, {}, { headers: headersFR, timeout: 30000 });
          
          if (res.status === 200 && Array.isArray(res.data)) {
            priceMap = {};
            const categoryNames = {};
            res.data.forEach(item => {
              if (item.codcatpl && item.mntplace != null) {
                // Store in Euros to match fetchFRManifestSections!
                priceMap[item.codcatpl] = item.mntplace;
                categoryNames[item.codcatpl] = item.llgcatpl || item.llccatpl || item.codcatpl;
              }
            });
            frCache.setPriceMap(idseanc, priceMap, categoryNames);
          } else {
            console.warn(`[fetch-fr] ISM pricing API returned unexpected format (status=${res.status})`);
            return {
              success: false,
              errorMessage: `FAILED_TO_FETCH_PRICING_GRID: Unexpected format (status=${res.status})`,
              errorCategory: "API_ERROR",
              httpStatus: res.status,
              latencyMs: Date.now() - start,
            };
          }
        } catch (priceErr) {
          const pricingHttpStatus = priceErr.response?.status;
          return {
            success: false,
            errorMessage: `FAILED_TO_FETCH_PRICING_GRID: ${priceErr.message}`,
            errorCategory: pricingHttpStatus === 403 ? "AUTH_OR_BLOCK" : "API_ERROR",
            httpStatus: pricingHttpStatus,
            latencyMs: Date.now() - start,
          };
        }
      }
    }

    // 3. Fetch Interactive Map Seats (Real-time availability - do not cache)
    if (isPack) {
      const activeSeance = seancesArray.find(s => s.idseanc.toString() === idseanc.toString());
      const infoCategories = activeSeance?.infoCategories || [];
      
      const sectionsList = section
        ? section.split(/[\s,]+/).map(s => s.trim().toUpperCase()).filter(s => s.length > 0)
        : [];
      
      let cheapestAvailablePrice = null;
      let cheapestAvailableBlocks = [];
      let cheapestExceededPrice = null;
      let cheapestExceededBlocks = [];
      let totalMatchingPlaces = 0;
      let absoluteTotalPlaces = 0;

      infoCategories.forEach(catInfo => {
        const catCode = catInfo.llcCatPl || catInfo.codCatPl;
        if (!catCode) return;
        if (isRestrictedFRCategory(catCode, sectionsList, isCelineDion)) return;

        const nbPlaces = catInfo.nbPlaces || 0;
        absoluteTotalPlaces += nbPlaces;

        const matchesSection = sectionsList.length === 0 || sectionsList.some(sec => {
          return (
            catCode.toUpperCase() === sec ||
            (catInfo.llgCatPl && catInfo.llgCatPl.toUpperCase() === sec)
          );
        });

        if (!matchesSection) return;

        totalMatchingPlaces += nbPlaces;
        if (nbPlaces >= minSeats) {
          const priceEuros = catInfo.priceMin || catInfo.priceOrdre;
          const priceCents = priceEuros != null ? Math.round(priceEuros * 100) : null;
          const blockLabel = catInfo.llgCatPl || catInfo.llcCatPl || catCode;

          if (priceCents != null) {
            const isWithinBudget = !maxPrice || priceCents <= maxPrice;
            if (isWithinBudget) {
              if (cheapestAvailablePrice === null || priceCents < cheapestAvailablePrice) {
                cheapestAvailablePrice = priceCents;
                cheapestAvailableBlocks = [blockLabel];
              } else if (priceCents === cheapestAvailablePrice) {
                if (!cheapestAvailableBlocks.includes(blockLabel)) {
                  cheapestAvailableBlocks.push(blockLabel);
                }
              }
            } else {
              if (cheapestExceededPrice === null || priceCents < cheapestExceededPrice) {
                cheapestExceededPrice = priceCents;
                cheapestExceededBlocks = [blockLabel];
              } else if (priceCents === cheapestExceededPrice) {
                if (!cheapestExceededBlocks.includes(blockLabel)) {
                  cheapestExceededBlocks.push(blockLabel);
                }
              }
            }
          }
        }
      });

      const latencyMs = Date.now() - start;

      if (cheapestAvailableBlocks.length > 0) {
        const foundSection = cheapestAvailableBlocks.join(", ");
        return {
          success: true,
          isAvailable: true,
          foundPrice: cheapestAvailablePrice,
          priceExceeded: false,
          foundSection,
          eventDate: activeSeanceDate,
          placesCount: absoluteTotalPlaces,
          latencyMs,
        };
      } else if (cheapestExceededBlocks.length > 0) {
        const foundSection = cheapestExceededBlocks.join(", ");
        return {
          success: true,
          isAvailable: false,
          foundPrice: cheapestExceededPrice,
          priceExceeded: true,
          foundSection,
          eventDate: activeSeanceDate,
          placesCount: absoluteTotalPlaces,
          latencyMs,
        };
      }

      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        eventDate: activeSeanceDate,
        placesCount: absoluteTotalPlaces,
        latencyMs,
      };
    }

    // 3. Fetch Interactive Map Seats (Real-time availability - cache for 30s to allow grouped queries to share)
    let cachedSeats = frCache.getSeatsMap(idseanc);
    let normalizedSeats = [];
    let isResaleMap = false;
    let absoluteTotalPlaces = 0;
    let planFetchAttempted = false;
    let planFetchSucceeded = false;
    let lastPlanError = null;

    if (cachedSeats) {
      console.log(`[fetch-fr] Using cached seats map for seance ${idseanc}`);
      normalizedSeats = cachedSeats.normalizedSeats;
      isResaleMap = cachedSeats.isResaleMap;
      absoluteTotalPlaces = cachedSeats.absoluteTotalPlaces;
      planFetchSucceeded = true;
    } else {
      const planUrl = `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/${idseanc}/${partnerId}/${idmanif}/WEB?ts=${Date.now()}`;
      const cacheBustingHeaders = {
        ...headersFR,
        "Cache-Control": "no-cache, no-store, must-revalidate",
        "Pragma": "no-cache",
        "Expires": "0",
      };

    const fetchPlanData = async (eVal) => {
      planFetchAttempted = true;
      const payload = {
        idseanc: idseanc.toString(),
        param: JSON.stringify({ e: eVal }),
      };

      let data = null;
      try {
        const res = await axios.post(planUrl, payload, { headers: cacheBustingHeaders, timeout: 30000 });
        if (res.status === 200 && Array.isArray(res.data)) {
          data = res.data;
          planFetchSucceeded = true;
        } else if (typeof res.data === "string" && res.data.trim().startsWith("<")) {
          lastPlanError = "HTML response on seatmap API (bot challenge/redirect)";
        }
      } catch (planErr) {
        lastPlanError = planErr.message;
        console.warn(`[fetch-fr] JSON payload POST failed for e: ${eVal}, retrying with form-urlencoded...`, planErr.message);
      }

      if (!data) {
        try {
          const qs = (await import("qs")).default;
          const formPayload = qs.stringify(payload);
          const res = await axios.post(planUrl, formPayload, {
            headers: {
              ...cacheBustingHeaders,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            timeout: 30000,
          });
          if (res.status === 200 && Array.isArray(res.data)) {
            data = res.data;
            planFetchSucceeded = true;
          } else if (typeof res.data === "string" && res.data.trim().startsWith("<")) {
            lastPlanError = "HTML response on seatmap API form post (bot challenge/redirect)";
          }
        } catch (formErr) {
          lastPlanError = formErr.message;
          console.warn(`[fetch-fr] form-urlencoded POST also failed for e: ${eVal}`, formErr.message);
        }
      }
      return data;
    };

      let seatsData = null;
      let gaSeatsData = null;

    const getNormalizedSeats = (data) => {
      if (!data || !Array.isArray(data)) return [];
      const categories = data[1] || [];
      const blocks = data[2] || [];
      const seats = data[3] || [];

      const detectResale =
        blocks.length === 0 &&
        seats.length === 0 &&
        Array.isArray(data[0]) &&
        Array.isArray(data[1]) &&
        data[1].length > 0 &&
        Array.isArray(data[1][0]) &&
        data[1][0].length === 11;

      const detectGA =
        seats.length > 0 &&
        Array.isArray(seats[0]) &&
        seats[0].length === 9;

      const norm = [];
      if (detectResale) {
        const listings = data[0] || [];
        const resaleSeats = data[1] || [];

        resaleSeats.forEach(s => {
          const listingIdx = parseInt(s[0], 10);
          const listing = listings[listingIdx];
          const categoryCode = listing ? listing[6] : null;
          const blockName = s[6];
          const rowName = s[7];
          const seatNum = parseInt(s[8], 10);
          const rowId = s[9];

          const priceStr = s[4] ? s[4].replace(",", ".") : null;
          const seatPriceEuros = priceStr ? parseFloat(priceStr) : null;
          const priceCents = seatPriceEuros != null ? Math.round(seatPriceEuros * 100) : null;

          norm.push({
            seatId: s[1],
            categoryCode,
            blockName,
            rowName,
            seatNum,
            rowId,
            priceCents,
          });
        });
      } else if (detectGA) {
        seats.forEach(s => {
          const catIdx = parseInt(s[5], 10);
          const categoryCode = categories[catIdx] ? categories[catIdx][0] : null;
          const blockIdx = parseInt(s[6], 10);
          const block = blocks[blockIdx];
          const blockName = block ? block[1] || block[0] : "DEBOUT";
          
          const availableQty = parseInt(s[8], 10);
          if (availableQty > 0) {
            const seatPriceEuros = categoryCode ? priceMap[categoryCode] : null;
            const priceCents = seatPriceEuros != null ? Math.round(seatPriceEuros * 100) : null;
            
            norm.push({
              seatId: s[0],
              categoryCode,
              blockName,
              rowName: "Placement Libre",
              seatNum: null,
              rowId: `${blockName}_GA`,
              priceCents,
              isGA: true,
              availableQty,
            });
          }
        });
      } else {
        // Ticketmaster empty/orphan seat rule bypass: treat all physical seats present in JSON as unsold
        const availableSeats = seats;
        availableSeats.forEach(s => {
          const catIdx = parseInt(s[2], 10);
          const categoryCode = categories[catIdx] ? categories[catIdx][0] : null;
          const blockIdx = parseInt(s[4], 10);
          const block = blocks[blockIdx];
          const blockName = block ? block[2] || block[1] : null;
          const rowName = s[6];
          const seatNum = parseInt(s[7], 10);
          const rowId = s[11];

          const seatPriceEuros = categoryCode ? priceMap[categoryCode] : null;
          const priceCents = seatPriceEuros != null ? Math.round(seatPriceEuros * 100) : null;

          norm.push({
            seatId: s[0],
            categoryCode,
            blockName,
            rowName,
            seatNum,
            rowId,
            priceCents,
          });
        });
      }
      return { detectResale, norm };
    };

    console.log("[fetch-fr] Fetching standard seats map (e:2)...");
    seatsData = await fetchPlanData(2);
    if (seatsData) {
      const parsed = getNormalizedSeats(seatsData);
      isResaleMap = parsed.detectResale;
      normalizedSeats.push(...parsed.norm);
    }

    console.log("[fetch-fr] Waiting 3 seconds before checking GA/Standing map (e:3)...");
    await new Promise((r) => setTimeout(r, 3000));

    console.log("[fetch-fr] Fetching GA/Standing seats map (e:3)...");
    gaSeatsData = await fetchPlanData(3);
    if (gaSeatsData) {
      const parsed = getNormalizedSeats(gaSeatsData);
      normalizedSeats.push(...parsed.norm);
    }

    // Unconditionally check for resale tickets with e:5 to merge them with standard tickets
    console.log("[fetch-fr] Waiting 3 seconds before checking resale seats with e:5...");
    await new Promise((r) => setTimeout(r, 3000));
    console.log("[fetch-fr] Checking resale seats with e:5...");
    const resaleSeatsData = await fetchPlanData(5);
    if (resaleSeatsData) {
      const parsed = getNormalizedSeats(resaleSeatsData);
      if (parsed.norm.length > 0) {
        console.log(`[fetch-fr] Found ${parsed.norm.length} resale seats with e:5!`);
        isResaleMap = isResaleMap || parsed.detectResale;
        normalizedSeats.push(...parsed.norm);
      }
    }

    // Unconditionally check the resale lots API (lotbilletrevente) to merge them as well
    console.log("[fetch-fr] Waiting 3 seconds before checking resale lot API...");
    await new Promise((r) => setTimeout(r, 3000));
    console.log("[fetch-fr] Checking resale lot API...");
    try {
      const resaleLotUrl = `https://www.ticketmaster.fr/api/seance/lotbilletrevente/manifestation/idmanif/${idmanif}/seance/idseance/${idseanc}/${partnerId}`;
      const resalePayload = {
        idseanc: Number(idseanc),
        nbrbillets: 1
      };
      const res = await axios.post(resaleLotUrl, resalePayload, { headers: cacheBustingHeaders, timeout: 30000 });
      if (res.status === 200 && Array.isArray(res.data) && res.data.length > 0) {
        const lotSections = res.data.map(lot => {
          const blockName = lot.billetsRevente?.[0]?.refzone || lot.categoryCode || "unknown";
          return blockName;
        });
        console.log(`[fetch-fr] Found ${res.data.length} lots from resale lot API! (Sections: ${lotSections.join(", ")})`);
        isResaleMap = true;
        res.data.forEach(lot => {
          const categoryCode = lot.categoryCode;
          const blockName = lot.billetsRevente?.[0]?.refzone;
          lot.billetsRevente?.forEach(ticket => {
            normalizedSeats.push({
              seatId: ticket.ordonnancementPlace?.toString() || ticket.numeroFiscal?.toString(),
              categoryCode,
              blockName: ticket.refzone || blockName,
              rowName: ticket.rangPlace,
              seatNum: parseInt(ticket.numeroPlace, 10),
              rowId: `${ticket.refzone || blockName}_${ticket.rangPlace}`,
              priceCents: ticket.montantRevente != null ? Math.round(ticket.montantRevente * 100) : null
            });
          });
        });
      }
    } catch (lotErr) {
      console.warn("[fetch-fr] Resale lot API failed:", lotErr.message);
    }

    // Filter duplicates: if the seat is present in both standard and resale lot APIs,
    // we keep the record that has the precise resale price (s.priceCents is not null) or standard one
    const seenSeats = new Map();
    normalizedSeats.forEach(s => {
      const seatKey = s.seatNum != null 
        ? `${s.blockName || ""}_${s.rowName || ""}_${s.seatNum}`
        : `${s.seatId}`;
      
      const existing = seenSeats.get(seatKey);
      if (!existing || (s.priceCents != null && existing.priceCents === null)) {
        seenSeats.set(seatKey, s);
      }
    });
    normalizedSeats = Array.from(seenSeats.values());

    // Calculate absolute total available tickets on the page (unfiltered by section and minSeats)
    // 1. General Admission from infoCategories (unfiltered by sectionsList)
    const allCategories = Object.keys(priceMap);
    allCategories.forEach(catCode => {
      const totalSeatsInMapForCat = normalizedSeats.filter(s => {
        return s.categoryCode && s.categoryCode.toUpperCase() === catCode;
      }).length;

      if (totalSeatsInMapForCat === 0) {
        const activeSeance = seancesArray ? seancesArray.find(s => s.idseanc.toString() === idseanc.toString()) : null;
        const infoCategories = activeSeance?.infoCategories || [];
        const catInfo = infoCategories.find(c => c.codCatPl && c.codCatPl.toUpperCase() === catCode);
        if (catInfo) {
          absoluteTotalPlaces += (catInfo.nbPlaces || 0);
        }
      }
    });

    // 2. General Admission from normalizedSeats (unfiltered by sectionsList)
    normalizedSeats.filter(s => s.isGA).forEach(firstSeat => {
      absoluteTotalPlaces += firstSeat.availableQty;
    });

    // 3. Numbered seats from normalizedSeats (unfiltered by sectionsList)
    absoluteTotalPlaces += normalizedSeats.filter(s => !s.isGA).length;

    // Cache the result for subsequent queries in the same seance group
    frCache.setSeatsMap(idseanc, {
      normalizedSeats,
      isResaleMap,
      absoluteTotalPlaces
    });
  }

  let hasInfoCategories = false;
  if (idseanc) {
    const activeSeance = seancesArray ? seancesArray.find(s => s.idseanc.toString() === idseanc.toString()) : null;
    if (activeSeance?.infoCategories?.length > 0) {
      hasInfoCategories = true;
    }
  }

  if (!planFetchSucceeded && planFetchAttempted && normalizedSeats.length === 0 && !hasInfoCategories) {
    return {
      success: false,
      errorMessage: `SEAT_PLAN_FETCH_FAILED: ${lastPlanError || "Failed to fetch seat plan from Ticketmaster FR"}`,
      errorCategory: "API_ERROR",
      latencyMs: Date.now() - start,
    };
  }

  if (normalizedSeats.length === 0 && !hasInfoCategories) {
    return {
      success: true,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      eventDate: activeSeanceDate,
      latencyMs: Date.now() - start,
    };
  }

  // Parse multiple sections if present
  const sectionsList = section
    ? section.split(/[\s,]+/).map(s => s.trim().toUpperCase()).filter(s => s.length > 0)
    : [];

  let cheapestAvailablePrice = null;
  let cheapestAvailableBlocks = [];
  let cheapestExceededPrice = null;
  let cheapestExceededBlocks = [];
  let totalMatchingPlaces = 0;

    // 1. Process General Admission / Standing areas from infoCategories
    // We check categories in sectionsList (or if sectionsList is empty, all categories in priceMap)
    // that have 0 mapped seats in normalizedSeats.
    const categoriesToCheck = sectionsList.length > 0
      ? sectionsList.filter(sec => priceMap[sec] !== undefined)
      : Object.keys(priceMap);

    categoriesToCheck.forEach(catCode => {
      if (isRestrictedFRCategory(catCode, sectionsList, isCelineDion)) return;

      const totalSeatsInMapForCat = normalizedSeats.filter(s => {
        return s.categoryCode && s.categoryCode.toUpperCase() === catCode;
      }).length;

      if (totalSeatsInMapForCat === 0) {
        // Fall back to infoCategories real-time availability in the seance details
        const activeSeance = seancesArray ? seancesArray.find(s => s.idseanc.toString() === idseanc.toString()) : null;
        const infoCategories = activeSeance?.infoCategories || [];
        const catInfo = infoCategories.find(c => c.codCatPl && c.codCatPl.toUpperCase() === catCode);
        if (catInfo) {
          const nbPlaces = catInfo.nbPlaces || 0;
          totalMatchingPlaces += nbPlaces;
          if (nbPlaces >= minSeats) {
            const priceEuros = catInfo.priceMin || catInfo.priceOrdre;
            const priceCents = priceEuros != null ? Math.round(priceEuros * 100) : null;
            const blockLabel = `${catInfo.llgCatPl || catInfo.llcCatPl || catCode} (Placement Libre)`;

            if (priceCents != null) {
              const isWithinBudget = !maxPrice || priceCents <= maxPrice;
              if (isWithinBudget) {
                if (cheapestAvailablePrice === null || priceCents < cheapestAvailablePrice) {
                  cheapestAvailablePrice = priceCents;
                  cheapestAvailableBlocks = [blockLabel];
                } else if (priceCents === cheapestAvailablePrice) {
                  if (!cheapestAvailableBlocks.includes(blockLabel)) {
                    cheapestAvailableBlocks.push(blockLabel);
                  }
                }
              } else {
                if (cheapestExceededPrice === null || priceCents < cheapestExceededPrice) {
                  cheapestExceededPrice = priceCents;
                  cheapestExceededBlocks = [blockLabel];
                } else if (priceCents === cheapestExceededPrice) {
                  if (!cheapestExceededBlocks.includes(blockLabel)) {
                    cheapestExceededBlocks.push(blockLabel);
                  }
                }
              }
            } else {
              // No price data available for this category
              if (maxPrice) {
                // maxPrice set → can't evaluate price constraint → skip
                console.log(`[fetch-fr]      ↳ skipped GA category "${blockLabel}" (no price data, cannot evaluate against maxPrice)`);
              } else if (cheapestAvailablePrice === null) {
                // No maxPrice limit → treat as available with unknown price
                if (!cheapestAvailableBlocks.includes(blockLabel)) {
                  cheapestAvailableBlocks.push(blockLabel);
                }
              }
            }
          }
        }
      }
    });

    // 2. Process General Admission seats from e:3 (Placement Libre)
    normalizedSeats.filter(s => s.isGA).forEach(firstSeat => {
      if (isRestrictedFRCategory(firstSeat.categoryCode, sectionsList, isCelineDion)) return;

      // Check if it matches sectionsList (using prefix match for blockNames)
      const matchesSection = sectionsList.length === 0 || sectionsList.some(sec => {
        const isCategory = priceMap[sec] !== undefined;
        if (isCategory) {
          return firstSeat.categoryCode && firstSeat.categoryCode.toUpperCase() === sec;
        }
        return (
          (firstSeat.blockName && matchesFRBlock(firstSeat.blockName.toUpperCase(), sec)) ||
          (firstSeat.rowName && firstSeat.rowName.toUpperCase() === sec)
        );
      });

      if (!matchesSection) return;

      totalMatchingPlaces += firstSeat.availableQty;

      // Check quantity
      if (firstSeat.availableQty < minSeats) return;

      const blockLabel = firstSeat.categoryCode
        ? `${firstSeat.categoryCode} (${firstSeat.blockName})`
        : firstSeat.blockName;

      if (firstSeat.priceCents != null) {
        const isWithinBudget = !maxPrice || firstSeat.priceCents <= maxPrice;
        if (isWithinBudget) {
          if (cheapestAvailablePrice === null || firstSeat.priceCents < cheapestAvailablePrice) {
            cheapestAvailablePrice = firstSeat.priceCents;
            cheapestAvailableBlocks = [blockLabel];
          } else if (firstSeat.priceCents === cheapestAvailablePrice) {
            if (!cheapestAvailableBlocks.includes(blockLabel)) {
              cheapestAvailableBlocks.push(blockLabel);
            }
          }
        } else {
          if (cheapestExceededPrice === null || firstSeat.priceCents < cheapestExceededPrice) {
            cheapestExceededPrice = firstSeat.priceCents;
            cheapestExceededBlocks = [blockLabel];
          } else if (firstSeat.priceCents === cheapestExceededPrice) {
            if (!cheapestExceededBlocks.includes(blockLabel)) {
              cheapestExceededBlocks.push(blockLabel);
            }
          }
        }
      } else {
        // No price data available for this GA seat
        if (maxPrice) {
          // maxPrice set → can't evaluate price constraint → skip
          console.log(`[fetch-fr]      ↳ skipped GA seat "${blockLabel}" (no price data, cannot evaluate against maxPrice)`);
        } else if (cheapestAvailablePrice === null) {
          // No maxPrice limit → treat as available with unknown price
          if (!cheapestAvailableBlocks.includes(blockLabel)) {
            cheapestAvailableBlocks.push(blockLabel);
          }
        }
      }
    });

    // 3. Process Mapped Seats (numbered seats from the plans)
    // Filter seats based on sectionsList constraint and exclude GA seats
    const matchedSeats = normalizedSeats.filter(s => !s.isGA).filter(s => {
      if (isRestrictedFRCategory(s.categoryCode, sectionsList, isCelineDion)) {
        return false;
      }
      if (sectionsList.length === 0) return true;

      return sectionsList.some(sec => {
        const isCategory = priceMap[sec] !== undefined;
        if (isCategory) {
          return s.categoryCode && s.categoryCode.toUpperCase() === sec;
        }
        return (
          (s.blockName && matchesFRBlock(s.blockName.toUpperCase(), sec)) ||
          (s.rowName && s.rowName.toUpperCase() === sec)
        );
      });
    });

    // Group by blockName + rowName to uniquely define a physical row for both standard and resale seats
    const rows = {};
    matchedSeats.forEach(s => {
      const rowKey = `${s.blockName || ""}_${s.rowName || ""}`;
      if (!rows[rowKey]) {
        rows[rowKey] = [];
      }
      rows[rowKey].push(s);
    });

    // Search for adjacent seats of minSeats size in each row
    const countedSeatIds = new Set();
    for (const rowKey of Object.keys(rows)) {
      const rowSeats = rows[rowKey];
      
      const sorted = rowSeats
         .map(s => ({
           seat: s,
           num: s.seatNum,
         }))
         .filter(x => x.num !== null && !isNaN(x.num))
         .sort((a, b) => a.num - b.num);

      if (sorted.length < minSeats) continue;

      for (let i = 0; i <= sorted.length - minSeats; i++) {
        const windowSeats = sorted.slice(i, i + minSeats);
        if (isConsecutiveGroup(windowSeats)) {
          windowSeats.forEach(ws => countedSeatIds.add(ws.seat.seatId));
          const firstSeat = windowSeats[0].seat;
          const blockLabel = firstSeat.categoryCode
            ? `${firstSeat.categoryCode} (${firstSeat.blockName})`
            : firstSeat.blockName;

          if (firstSeat.priceCents != null) {
            const isWithinBudget = !maxPrice || firstSeat.priceCents <= maxPrice;
            if (isWithinBudget) {
              if (cheapestAvailablePrice === null || firstSeat.priceCents < cheapestAvailablePrice) {
                cheapestAvailablePrice = firstSeat.priceCents;
                cheapestAvailableBlocks = [blockLabel];
              } else if (firstSeat.priceCents === cheapestAvailablePrice) {
                if (!cheapestAvailableBlocks.includes(blockLabel)) {
                  cheapestAvailableBlocks.push(blockLabel);
                }
              }
            } else {
              if (cheapestExceededPrice === null || firstSeat.priceCents < cheapestExceededPrice) {
                cheapestExceededPrice = firstSeat.priceCents;
                cheapestExceededBlocks = [blockLabel];
              } else if (firstSeat.priceCents === cheapestExceededPrice) {
                if (!cheapestExceededBlocks.includes(blockLabel)) {
                  cheapestExceededBlocks.push(blockLabel);
                }
              }
            }
          } else {
            // No price data available for this numbered seat
            if (maxPrice) {
              // maxPrice set → can't evaluate price constraint → skip
              console.log(`[fetch-fr]      ↳ skipped seat in "${blockLabel}" (no price data, cannot evaluate against maxPrice)`);
            } else if (cheapestAvailablePrice === null) {
              // No maxPrice limit → treat as available with unknown price
              if (!cheapestAvailableBlocks.includes(blockLabel)) {
                cheapestAvailableBlocks.push(blockLabel);
              }
            }
          }
        }
      }
    }

    totalMatchingPlaces += matchedSeats.length;
    console.log(`[fetch-fr] Absolute total available: ${absoluteTotalPlaces} | Matching section "${section || "Tümü"}": ${totalMatchingPlaces}`);

    const latencyMs = Date.now() - start;

    if (cheapestAvailableBlocks.length > 0) {
      const foundSection = cheapestAvailableBlocks.join(", ");
      return {
        success: true,
        isAvailable: true,
        foundPrice: cheapestAvailablePrice,
        priceExceeded: false,
        foundSection,
        eventDate: activeSeanceDate,
        placesCount: absoluteTotalPlaces,
        latencyMs,
      };
    } else if (cheapestExceededBlocks.length > 0) {
      const foundSection = cheapestExceededBlocks.join(", ");
      return {
        success: true,
        isAvailable: false,
        foundPrice: cheapestExceededPrice,
        priceExceeded: true,
        foundSection,
        eventDate: activeSeanceDate,
        placesCount: absoluteTotalPlaces,
        latencyMs,
      };
    }

    return {
      success: true,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      eventDate: activeSeanceDate,
      placesCount: absoluteTotalPlaces,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const normalized = normalizeError(err);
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
