import { normalizeError } from "../utils/normalizeError.js";
import { frCache } from "../utils/frCache.js";
import { parseTicketmasterUrl } from "../utils/parseTicketmasterUrl.js";
import { rememberFrBlocks, getKnownFrBlocks } from "../utils/frKnownBlocks.js";

import { frHttp, frEventPageUrl, isFrInfraError, isFrNonIsmError, frCategoryGridUrl } from "../utils/frProxyClient.js";

const partnerId = "78768"; // Standard partner ID for ticketmaster.fr

// Koltuk planından blok → kategori kodu (séance başına; plan isteğiyle güncellenir)
const blockCategoryBySeance = new Map();

/**
 * İlan fiyatlandırma sihirbazı için kategori bilgisi: "Kategori: …" satırları kategori (kendi kodlarıyla seçilebilir),
 * bloklar koltuk planındaki kategorilerinin altında. Primary ekranı yalnızca code / name kullanır.
 */
function annotateCategories(sections, idseanc) {
  const catName = new Map();
  for (const s of sections) {
    const m = /^(?:Paket )?Kategori: (.*?)(?: \([\d.,]+ €\))?$/.exec(s.name);
    if (m) catName.set(String(s.code), m[1]);
  }
  const blockCats = blockCategoryBySeance.get(String(idseanc)) || new Map();
  return sections.map((s) => {
    if (catName.has(String(s.code)) && /Kategori: /.test(s.name)) return { ...s, category: catName.get(String(s.code)), isCategory: true };
    const cat = blockCats.get(String(s.code));
    return cat && catName.has(cat) ? { ...s, category: catName.get(cat) } : s;
  });
}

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

  let isPack = false;
  if (eventUrl) {
    try {
      const parsed = parseTicketmasterUrl(eventUrl);
      isPack = parsed.isPack;
    } catch (err) {
      // ignore
    }
  }

  // İstekler FR Harvester proxy'si üzerinden gider (bkz. frProxyClient.js)
  const reqOpts = { eventUrl: frEventPageUrl(eventUrl, idmanif, isPack) };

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
        const res = await frHttp.get(seancesUrl, reqOpts);
        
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
        if (isFrInfraError(err)) return { success: false, error: err.message };
        console.warn(`[fetchFRManifestSections] liste-seance API call failed, trying fallback:`, err.message);
      }

      // If new API failed and we have seanceId, try the single-seance grille-tarifaire fallback
      if (!fetchSuccess && idseanc) {
        try {
          const newUrl = `https://www.ticketmaster.fr/api/grille-tarifaire/manifestation/idmanif/${idmanif}/seance/idseance/${idseanc}/${partnerId}?codLang=FR&codmodco=WEB`;
          const res = await frHttp.get(newUrl, reqOpts);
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
          if (isFrInfraError(err)) return { success: false, error: err.message };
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
          error: "Ticketmaster FR séance listesi alınamadı (beklenmeyen yanıt).",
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
          const res = await frHttp.post(priceUrl, {}, reqOpts);
          
          const isHtml = typeof res.data === "string" && res.data.trim().startsWith("<");
          if (isHtml || (res.status === 200 && !Array.isArray(res.data))) {
            const errorMsg = (typeof res.data === "string" && res.data.includes("queue-it"))
              ? "Ticketmaster FR kuyruk (Queue-it) sayfası döndü. FR Harvester penceresini kontrol edin."
              : "Ticketmaster FR beklenmeyen bir yanıt döndü (bot koruması olabilir). FR Harvester'ı kontrol edin.";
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
          if (isFrInfraError(priceErr)) return { success: false, error: priceErr.message };
          if (isFrNonIsmError(priceErr)) {
            // ISM (koltuk planı) yok: sadece kategoriler seçilebilir, blok listesi yoktur
            frCache.setNonIsm(idseanc);
            const gridRes = await frHttp.get(frCategoryGridUrl(idmanif, idseanc, partnerId), reqOpts);
            const cats = Array.isArray(gridRes.data?.infoCategories) ? gridRes.data.infoCategories : [];
            return {
              success: true,
              sections: annotateCategories(cats
                .filter((c) => c && c.codCatPl)
                .map((c) => {
                  const price = c.priceMin ?? c.priceOrdre;
                  return {
                    code: c.codCatPl,
                    name: `Kategori: ${c.llgCatPl || c.llcCatPl || c.codCatPl}${price != null ? ` (${price} €)` : ""}`,
                  };
                }), idseanc),
            };
          }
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
      return { success: true, sections: annotateCategories(sectionsList, idseanc) };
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
        let seatsData = null;
        try {
          const res = await frHttp.post(planUrl, payload, reqOpts);
          
          const isHtml = typeof res.data === "string" && res.data.trim().startsWith("<");
          if (isHtml) {
            console.warn("[fetchFRManifestSections] Tribune fetch returned HTML redirect");
          } else if (res.status === 200 && Array.isArray(res.data)) {
            seatsData = res.data;
          }
        } catch (planErr) {
          if (isFrInfraError(planErr)) throw planErr;
          console.warn("[fetchFRManifestSections] JSON payload POST failed, retrying with form-urlencoded...", planErr.message);
        }

        if (!seatsData) {
          const qs = (await import("qs")).default;
          const formPayload = qs.stringify({
            idseanc: idseanc.toString(),
            param: JSON.stringify({ e: 2 }),
          });
          const res = await frHttp.post(planUrl, formPayload, {
            ...reqOpts,
            contentType: "application/x-www-form-urlencoded",
          });
          
          const isHtml = typeof res.data === "string" && res.data.trim().startsWith("<");
          if (!isHtml && res.status === 200 && Array.isArray(res.data)) {
            seatsData = res.data;
          }
        }

        if (seatsData && Array.isArray(seatsData)) {
          const standardBlocks = seatsData[2] || [];
          // Koltuk: [.., kategori indeksi (2), .., blok indeksi (4), ..]
          const planCats = seatsData[1] || [];
          const blockCats = new Map();
          for (const seat of seatsData[3] || []) {
            const cat = planCats[parseInt(seat?.[2], 10)]?.[0];
            const block = standardBlocks[parseInt(seat?.[4], 10)]?.[1];
            if (cat && block && !blockCats.has(String(block))) blockCats.set(String(block), String(cat));
          }
          if (blockCats.size) blockCategoryBySeance.set(String(idseanc), blockCats);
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

    const currentBlockCodes = new Set();
    if (blocks && Array.isArray(blocks)) {
      blocks.forEach(b => {
        if (b && b[1]) {
          currentBlockCodes.add(String(b[1]));
          sectionsList.push({
            code: b[1],
            name: `Blok: ${b[2] || b[1]}`,
          });
        }
      });
      rememberFrBlocks(idmanif, blocks.filter(b => b && b[1]).map(b => ({ code: b[1], name: b[2] || b[1] })));
    }

    // Koltuk planı API'si yalnızca o an koltuğu olan blokları döner. Bu etkinlikte daha önce
    // (herhangi bir séance'ta) görülmüş ama şu an koltuğu olmayan bloklar da seçilebilsin.
    getKnownFrBlocks(idmanif).forEach(({ code, name }) => {
      if (!currentBlockCodes.has(String(code))) {
        sectionsList.push({ code, name: `Blok: ${name} (şu an koltuk yok)` });
      }
    });

    // Sort: Categories first, then Blocks alphabetically
    sectionsList.sort((a, b) => {
      const aIsCat = a.name.startsWith("Kategori:");
      const bIsCat = b.name.startsWith("Kategori:");
      if (aIsCat && !bIsCat) return -1;
      if (!aIsCat && bIsCat) return 1;
      return a.code.localeCompare(b.code);
    });

    return { success: true, sections: annotateCategories(sectionsList, idseanc) };
  } catch (err) {
    if (isFrInfraError(err)) return { success: false, error: err.message };
    const normalized = normalizeError(err);
    const resData = err.response?.data;
    const isHtml = typeof resData === "string" && resData.trim().startsWith("<");
    if (isHtml || err.response?.status === 403 || err.response?.status === 502) {
      const containsQueueIt = typeof resData === "string" && resData.includes("queue-it");
      const errorMsg = containsQueueIt
        ? "Ticketmaster FR kuyruk (Queue-it) sayfası döndü. FR Harvester penceresini kontrol edin."
        : "Ticketmaster FR beklenmeyen bir yanıt döndü (bot koruması olabilir). FR Harvester'ı kontrol edin.";
      return { success: false, error: errorMsg };
    }
    return {
      success: false,
      error: `${normalized.category}: ${normalized.message}`,
    };
  }
}
