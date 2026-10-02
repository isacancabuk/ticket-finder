import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { frCache } from "../utils/frCache.js";
import { parseTicketmasterUrl } from "../utils/parseTicketmasterUrl.js";

import { getFrHeadersOrThrow } from "../utils/frCookieHelper.js";

const partnerId = "78768"; // Standard partner ID for ticketmaster.fr

/**
 * Normalizes the new /api/liste-seance response format to the legacy
 * grille-tarifaire format that downstream code expects.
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
    ...(s.infoCategories ? { infoCategories: s.infoCategories } : {}),
  }));
}

/**
 * Fetches Tribune blocks and price categories for a Ticketmaster FR manifestation
 * and returns them as a unified list of selectable sections.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric manifestation ID (idmanif)
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchFRManifestSections({ eventId, seanceId = null, eventUrl = null }) {
  const idmanif = eventId.toString();

  // Called from HTTP routes: stale FR cookies → error result, not process.exit
  let dynamicHeaders;
  try {
    dynamicHeaders = await getFrHeadersOrThrow();
  } catch (err) {
    return { success: false, error: err.message };
  }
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
    // 1. Get/Fetch Séance ID
    let idseanc = seanceId ? seanceId.toString() : null;
    if (!idseanc && eventUrl) {
      try {
        const parsedUrl = new URL(eventUrl);
        const segments = parsedUrl.pathname.split("/").filter(Boolean);
        const idx = segments.indexOf("idseance");
        if (idx !== -1 && idx + 1 < segments.length) {
          idseanc = segments[idx + 1];
          console.log(`[fetchFRManifestSections] Extracted seanceId ${idseanc} from eventUrl`);
        }
      } catch (e) {
        // ignore
      }
    }
    const cachedSeance = frCache.getSeance(idmanif);
    
    if (cachedSeance) {
      if (!idseanc) {
        idseanc = cachedSeance.idseanc ? cachedSeance.idseanc.toString() : null;
      }
    } else {
      let fetchSuccess = false;
      let rawSeances = [];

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
        }
      } catch (err) {
        console.warn(`[fetchFRManifestSections] liste-seance API call failed, trying fallback:`, err.message);
      }

      // If new API failed and we have seanceId, try the single-seance grille-tarifaire fallback
      if (!fetchSuccess && idseanc) {
        try {
          const newUrl = `https://www.ticketmaster.fr/api/grille-tarifaire/manifestation/idmanif/${idmanif}/seance/idseance/${idseanc}/${partnerId}?codLang=FR&codmodco=WEB`;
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
          }
        } catch (err) {
          console.error(`[fetchFRManifestSections] Single-seance fallback API also failed:`, err.message);
        }
      }

      if (fetchSuccess && rawSeances.length > 0) {
        if (!idseanc) {
          const activeSeance = rawSeances.find(s => s.hasPlacesDispo) || rawSeances[0];
          idseanc = activeSeance.idseanc ? activeSeance.idseanc.toString() : null;
        }
        frCache.setSeance(idmanif, idseanc, rawSeances);
      } else {
        return {
          success: false,
          error: "Ticketmaster FR bot korumasına takıldı veya çerez süresi doldu. Lütfen backend/.env dosyasındaki TM_FR_COOKIE çerezini yenileyin.",
        };
      }
    }

    if (!idseanc) {
      return { success: false, error: "Etkinlik seans ID'si alınamadı." };
    }

    const sectionsList = [];

    // 2. Fetch Pricing Grid (for Categories)
    let priceMap = frCache.getPriceMap(idseanc);
    if (!priceMap) {
      const cachedSeance = frCache.getSeance(idmanif);
      const seanceObj = cachedSeance?.seancesArray?.find(s => s.idseanc.toString() === idseanc.toString());
      if (seanceObj && Array.isArray(seanceObj.infoCategories) && seanceObj.infoCategories.length > 0) {
        priceMap = {};
        const categoryNames = {};
        seanceObj.infoCategories.forEach(item => {
          const catCode = isPack ? (item.llcCatPl || item.codCatPl) : item.codCatPl;
          const priceEuros = item.priceMin || item.priceOrdre;
          if (catCode && priceEuros != null) {
            priceMap[catCode] = priceEuros;
            const desc = item.llgCatPl || item.llcCatPl || catCode;
            categoryNames[catCode] = desc;
            sectionsList.push({
              code: catCode,
              name: isPack ? `Paket Kategori: ${desc} (${priceEuros} €)` : `Kategori: ${desc} (${priceEuros} €)`,
            });
          }
        });
        frCache.setPriceMap(idseanc, priceMap, categoryNames);
      } else {
        try {
          const priceUrl = `https://www.ticketmaster.fr/api/grille-tarifaire/ism/${idseanc}/${partnerId}?codCodMod=WEB&codLang=FR`;
          const res = await axios.post(priceUrl, {}, { headers: headersFR, timeout: 30000 });
          
          const isHtml = typeof res.data === "string" && res.data.trim().startsWith("<");
          if (isHtml || (res.status === 200 && !Array.isArray(res.data))) {
            const errorMsg = (typeof res.data === "string" && res.data.includes("queue-it"))
              ? "Ticketmaster FR kuyruk (Queue-it) korumasına takıldı. Lütfen backend/.env dosyasındaki TM_FR_COOKIE çerezini yenileyin."
              : "Ticketmaster FR bot korumasına takıldı veya çerez süresi doldu. Lütfen backend/.env dosyasındaki TM_FR_COOKIE çerezini yenileyin.";
            return { success: false, error: errorMsg };
          }

          if (res.status === 200 && Array.isArray(res.data)) {
            priceMap = {};
            const categoryNames = {};
            res.data.forEach(item => {
              if (item.codcatpl && item.mntplace != null) {
                priceMap[item.codcatpl] = item.mntplace;
                const desc = item.llgcatpl || item.llccatpl || item.codcatpl;
                categoryNames[item.codcatpl] = desc;
                sectionsList.push({
                  code: item.codcatpl,
                  name: `Kategori: ${desc} (${item.mntplace} €)`,
                });
              }
            });
            frCache.setPriceMap(idseanc, priceMap, categoryNames);
          }
        } catch (priceErr) {
          console.warn("[fetchFRManifestSections] Price grid fetch failed:", priceErr.message);
        }
      }
    } else {
      // Re-populate from cached price map keys (with description lookup support)
      const categoryNames = frCache.getCategoryNames(idseanc);
      Object.keys(priceMap).forEach(code => {
        const desc = categoryNames[code] || code;
        sectionsList.push({
          code,
          name: isPack ? `Paket Kategori: ${desc} (${priceMap[code]} €)` : `Kategori: ${desc} (${priceMap[code]} €)`,
        });
      });
    }

    if (isPack) {
      return { success: true, sections: sectionsList };
    }

    // 3. Fetch Interactive Plan Blocks (for Tribunes)
    let blocks = frCache.getBlocks(idseanc);
    if (!blocks || blocks.length === 0) {
      try {
        const planUrl = `https://www.ticketmaster.fr/api/ism/donnee-plan-interactif/${idseanc}/${partnerId}/${idmanif}/WEB?ts=${Date.now()}`;
        const payload = {
          idseanc: idseanc.toString(),
          param: JSON.stringify({ e: 2 }),
        };
        const cacheBustingHeaders = {
          ...headersFR,
          "Cache-Control": "no-cache, no-store, must-revalidate",
          "Pragma": "no-cache",
          "Expires": "0",
        };

        let seatsData = null;
        try {
          const res = await axios.post(planUrl, payload, { headers: cacheBustingHeaders, timeout: 30000 });
          
          const isHtml = typeof res.data === "string" && res.data.trim().startsWith("<");
          if (isHtml) {
            console.warn("[fetchFRManifestSections] Tribune fetch returned HTML redirect");
          } else if (res.status === 200 && Array.isArray(res.data)) {
            seatsData = res.data;
          }
        } catch (planErr) {
          console.warn("[fetchFRManifestSections] JSON payload POST failed, retrying with form-urlencoded...", planErr.message);
        }

        if (!seatsData) {
          const qs = (await import("qs")).default;
          const formPayload = qs.stringify({
            idseanc: idseanc.toString(),
            param: JSON.stringify({ e: 2 }),
          });
          const res = await axios.post(planUrl, formPayload, {
            headers: {
              ...cacheBustingHeaders,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            timeout: 30000,
          });
          
          const isHtml = typeof res.data === "string" && res.data.trim().startsWith("<");
          if (!isHtml && res.status === 200 && Array.isArray(res.data)) {
            seatsData = res.data;
          }
        }

        if (seatsData && Array.isArray(seatsData)) {
          const standardBlocks = seatsData[2] || [];
          if (standardBlocks.length > 0) {
            blocks = standardBlocks;
          } else {
            // Fallback for Resale Maps (seatsData[1] contains seats data)
            const seats = seatsData[1] || [];
            const isResaleMap =
              Array.isArray(seatsData[0]) &&
              seats.length > 0 &&
              Array.isArray(seats[0]) &&
              seats[0].length === 11;

            if (isResaleMap) {
              const uniqueBlockNames = [...new Set(seats.map(s => s[6]).filter(Boolean))];
              blocks = uniqueBlockNames.map(bName => [null, bName, bName]);
            } else {
              blocks = [];
            }
          }
          frCache.setBlocks(idseanc, blocks);
        }
      } catch (planErr) {
        console.warn("[fetchFRManifestSections] Plan blocks fetch failed:", planErr.message);
      }
    }

    if (blocks && Array.isArray(blocks)) {
      blocks.forEach(b => {
        if (b && b[1]) {
          sectionsList.push({
            code: b[1],
            name: `Blok: ${b[2] || b[1]}`,
          });
        }
      });
    }

    // Sort: Categories first, then Blocks alphabetically
    sectionsList.sort((a, b) => {
      const aIsCat = a.name.startsWith("Kategori:");
      const bIsCat = b.name.startsWith("Kategori:");
      if (aIsCat && !bIsCat) return -1;
      if (!aIsCat && bIsCat) return 1;
      return a.code.localeCompare(b.code);
    });

    return { success: true, sections: sectionsList };
  } catch (err) {
    const normalized = normalizeError(err);
    const resData = err.response?.data;
    const isHtml = typeof resData === "string" && resData.trim().startsWith("<");
    if (isHtml || err.response?.status === 403 || err.response?.status === 502) {
      const containsQueueIt = typeof resData === "string" && resData.includes("queue-it");
      const errorMsg = containsQueueIt
        ? "Ticketmaster FR kuyruk (Queue-it) korumasına takıldı. Lütfen backend/.env dosyasındaki TM_FR_COOKIE çerezini yenileyin."
        : "Ticketmaster FR bot korumasına takıldı veya çerez süresi doldu. Lütfen backend/.env dosyasındaki TM_FR_COOKIE çerezini yenileyin.";
      return { success: false, error: errorMsg };
    }
    return {
      success: false,
      error: `${normalized.category}: ${normalized.message}`,
    };
  }
}
