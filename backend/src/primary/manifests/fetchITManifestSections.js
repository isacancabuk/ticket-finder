import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";
import { getITShopCredentials } from "../utils/itShopCookieProvider.js";
import { base32Decode } from "../fetchers/fetch-it.js";
import { getTmCookie } from "../utils/tmCookieStore.js";

const headersIT = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.it/",
  Origin: "https://www.ticketmaster.it",
  get Cookie() {
    return getTmCookie("IT");
  },
};

/**
 * Fetches the manifest for a Ticketmaster IT event and extracts
 * section code + name pairs from the map/status zones.
 */
export async function fetchITManifestSections({ eventId, eventUrl }) {
  // Directly delegate to HTML parsing mode if it is a category/HTML-only event URL
  if (eventUrl && eventUrl.includes("/tickets/")) {
    console.log(`[fetchITManifestSections] 📝 Event detected as HTML-only (category page). Delegating directly to fetchITManifestSectionsFromHTML...`);
    return fetchITManifestSectionsFromHTML({ eventUrl });
  }

  if (/^\d+$/.test(eventId)) {
    const idProduct = parseInt(eventId, 10);
    const url = "https://shop.ticketmaster.it/mapHandler.json";
    
    // Parse cdApplication from eventUrl
    let cdApplication = "PARTNER2";
    if (eventUrl && eventUrl.includes("/partner/")) {
      cdApplication = "PARTNER0";
    }

    let creds = await getITShopCredentials(cdApplication, eventUrl);
    let headers = {
      "User-Agent": creds.userAgent,
      Accept: "application/json, text/plain, */*",
      "Content-Type": "application/json",
      Referer: eventUrl || "https://shop.ticketmaster.it/",
      Origin: "https://shop.ticketmaster.it",
      Cookie: creds.cookieString,
    };

    const payload = {
      idProduct: idProduct,
      idProductItem: null,
      idProductItemSel: null,
      idPerformance: null,
      cdCommand: "LOAD",
      cdApplication: cdApplication,
      cdLanguage: "it",
      cdFilter: "",
      cdValuta: null,
      mapMode: null,
      idHold: null,
      idHoldCode: null,
      cdDelivery: null,
      cdCard: null,
      cdCardCode: null,
      idVenueSchemaView: null,
      idSeat: null,
      idSeats: null,
      cdPriceSection: null,
      cdSection: null,
      qtSeats: null,
      seatSelectionInfos: null,
      isJoinedSeats: null,
      isLoadSeats: null,
      isSeason: false,
      isFiscal: null,
      idTicketNumberSeasonFreeTurn: null,
      idHoldCodeTo: null,
      seatInfoSelectedList: null,
      cdHoldCodeAlias: null
    };

    try {
      let res;
      try {
        res = await axios.post(
          url,
          payload,
          {
            headers: headers,
            timeout: 15000,
          }
        );
      } catch (err) {
        if (err.response?.status === 403 || err.response?.status === 412) {
          console.warn("[fetchITManifestSections] LOAD got 403/412. Triggering self-healing cookie refresh...");
          creds = await getITShopCredentials(cdApplication, eventUrl, true); // Force refresh
          headers = {
            "User-Agent": creds.userAgent,
            Accept: "application/json, text/plain, */*",
            "Content-Type": "application/json",
            Referer: eventUrl || "https://shop.ticketmaster.it/",
            Origin: "https://shop.ticketmaster.it",
            Cookie: creds.cookieString,
          };
          console.log("[fetchITManifestSections] Retrying LOAD with fresh session cookies...");
          res = await axios.post(
            url,
            payload,
            {
              headers: headers,
              timeout: 15000,
            }
          );
        } else {
          throw err;
        }
      }

      const data = res.data;
      if (
        !data ||
        data.cdResponseCode !== "OK" ||
        !Array.isArray(data.venueSchemaViewList)
      ) {
        console.warn(
          `[fetchITManifestSections] mapHandler LOAD did not return OK (received: "${data?.cdResponseCode || "EMPTY"}"). ` +
          `Falling back to HTML parsing mode to retrieve categories as sections.`
        );
        return fetchITManifestSectionsFromHTML({ eventUrl });
      }

      // Extract unique sections from venueSchemaViewList
      const sections = data.venueSchemaViewList
        .filter((v) => v.cdSection)
        .map((v) => ({
          code: v.cdSection.toUpperCase(),
          name: v.nmVenueSchemaView || v.cdSection,
        }));

      const seenCodes = new Set();
      const uniqueSections = [];
      for (const sec of sections) {
        if (!seenCodes.has(sec.code)) {
          seenCodes.add(sec.code);
          uniqueSections.push(sec);
        }
      }

      const sorted = sortManifestSections(uniqueSections);
      return { success: true, sections: sorted };
    } catch (err) {
      const normalized = normalizeError(err);
      return {
        success: false,
        error: `${normalized.category}: ${normalized.message}`,
      };
    }
  }

  let channel = "ticketmaster";
  let url = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/map/status/it-IT/${channel}`;
  let res;

  try {
    try {
      res = await axios.get(url, {
        headers: headersIT,
        timeout: 15000,
      });
    } catch (err) {
      if (err.response?.status === 404 && channel === "ticketmaster") {
        console.log(`[fetchITManifestSections] Received 404 with channel "ticketmaster", retrying with channel "default"...`);
        channel = "default";
        url = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/map/status/it-IT/${channel}`;
        res = await axios.get(url, {
          headers: headersIT,
          timeout: 15000,
        });
      } else {
        throw err;
      }
    }

    const data = res.data;

    if (!data || typeof data !== "object" || !Array.isArray(data.zones)) {
      return {
        success: false,
        error: "Status response missing expected zones array for IT manifest",
      };
    }

    // Extract code + name pairs
    // e.g. zoneName: "B16", internalName: "B16"
    // We map code to zoneName and name to zoneName
    const sections = data.zones
      .filter((z) => z.zoneName)
      .map((z) => ({
        code: z.zoneName.toUpperCase(),
        name: z.zoneName,
      }));

    // Remove duplicates if any
    const seenCodes = new Set();
    const uniqueSections = [];
    for (const sec of sections) {
      if (!seenCodes.has(sec.code)) {
        seenCodes.add(sec.code);
        uniqueSections.push(sec);
      }
    }

    // Sort using semantic classification helper
    const sorted = sortManifestSections(uniqueSections);

    // İlan fiyatlandırma sihirbazı için kategori bilgisi (fiyat bölgesi → zone'lar). Primary ekranı yalnızca
    // code / name kullanır; kategori alınamazsa liste olduğu gibi döner.
    const categories = await fetchITZoneCategories(eventId, channel, data).catch((err) => {
      console.warn(`[fetchITManifestSections] Kategori bilgisi alınamadı: ${err.message}`);
      return null;
    });
    if (!categories) return { success: true, sections: sorted };
    return {
      success: true,
      sections: sorted.map((s) => {
        const ga = categories.gaZones.get(s.code);
        if (ga) return { ...s, category: ga, isCategory: true };
        const category = categories.byZone.get(s.code);
        return category ? { ...s, category } : s;
      }),
    };
  } catch (err) {
    if (err.response?.status === 404) {
      console.log(`[fetchITManifestSections] Received 404 from Ticketmaster IT API for event ${eventId}. Gracefully returning empty sections.`);
      return { success: true, sections: [] };
    }
    const normalized = normalizeError(err);
    return {
      success: false,
      error: `${normalized.category}: ${normalized.message}`,
    };
  }
}

/**
 * map yanıtından zone → fiyat bölgesi ("Primo Settore") ve ayakta alan zone'ları.
 * Koltuklu bölümlerde zone, seat code'un çözülmüş halinden ("B5:16:8") gelir; bir zone birden fazla bölümde
 * görünürse (ör. paket) map'teki ilk bölüm kullanılır. Ayakta alan zone'u, adı zone'la aynı olan ya da zone'daki
 * tek GA bölümünün adıyla kategori olur (fetchIT'nin GA eşleşmesiyle aynı kural).
 */
async function fetchITZoneCategories(eventId, channel, statusData) {
  const res = await axios.get(`https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/map/it-IT/${channel}`, {
    headers: headersIT,
    timeout: 15000,
  });
  const mapData = res.data;
  if (!mapData || !Array.isArray(mapData.sections)) return null;
  const norm = (v) => String(v || "").trim().toUpperCase();

  const byZone = new Map();
  for (const sec of mapData.sections.filter((x) => !x.isGA)) {
    for (const group of sec.saleGroups || []) {
      for (const code of group.seatCodes || []) {
        const zone = norm(base32Decode(code).split(":")[0]);
        if (zone && !byZone.has(zone)) byZone.set(zone, sec.name);
      }
    }
  }

  const zoneNameById = new Map((statusData.zones || []).map((z) => [z.zoneId, z.zoneName]));
  const gaByZone = new Map();
  for (const ga of statusData.gaSections || []) {
    const zone = zoneNameById.get(ga.externalId);
    if (!zone) continue;
    const name = mapData.sections.find((x) => x.sectionId === ga.sectionId)?.name || zone;
    gaByZone.set(zone, [...(gaByZone.get(zone) || []), name]);
  }
  const gaZones = new Map();
  for (const [zone, names] of gaByZone) {
    gaZones.set(norm(zone), names.length === 1 ? names[0] : names.find((n) => norm(n) === norm(zone)) || zone);
  }
  return { byZone, gaZones };
}

/**
 * HTML Parsing Fallback Mode: fetches raw HTML of the event page and parses
 * available ticket categories as section names.
 */
async function fetchITManifestSectionsFromHTML({ eventUrl }) {
  // Parse cdApplication from eventUrl
  let cdApplication = "PARTNER2";
  if (eventUrl && eventUrl.includes("/partner/")) {
    cdApplication = "PARTNER0";
  }

  let creds = await getITShopCredentials(cdApplication, eventUrl);
  let headers = {
    "User-Agent": creds.userAgent,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
    Referer: eventUrl || "https://shop.ticketmaster.it/",
    Origin: "https://shop.ticketmaster.it",
    Cookie: creds.cookieString,
  };

  try {
    console.log(`[fetchITManifestSections-html] Fetching HTML content to parse categories: ${eventUrl}...`);
    let htmlRes;
    try {
      htmlRes = await axios.get(eventUrl, { headers, timeout: 15000 });
    } catch (err) {
      if (err.response?.status === 403 || err.response?.status === 412) {
        console.warn(`[fetchITManifestSections-html] 🛡️ HTML fetch got HTTP ${err.response.status}. Attempting cookie self-healing...`);
        creds = await getITShopCredentials(cdApplication, eventUrl, true); // force fresh credentials
        headers.Cookie = creds.cookieString;
        headers["User-Agent"] = creds.userAgent;
        console.log("[fetchITManifestSections-html] 🔄 Retrying HTML fetch with fresh session cookies...");
        htmlRes = await axios.get(eventUrl, { headers, timeout: 15000 });
      } else {
        throw err;
      }
    }

    let html = htmlRes.data;
    if (typeof html !== "string") {
      throw new Error("HTML response is not a valid string");
    }

    // Check if we got blocked by Incapsula/Imperva
    if (html.includes("Incapsula") && html.includes("incident_id")) {
      console.warn(`[fetchITManifestSections-html] 🛡️ HTML response detected as Incapsula block page. Triggering self-healing cookie refresh...`);
      creds = await getITShopCredentials(cdApplication, eventUrl, true); // force fresh credentials
      headers.Cookie = creds.cookieString;
      headers["User-Agent"] = creds.userAgent;
      console.log("[fetchITManifestSections-html] 🔄 Retrying HTML fetch with fresh session cookies...");
      const retryRes = await axios.get(eventUrl, { headers, timeout: 15000 });
      html = retryRes.data;
      if (typeof html !== "string" || (html.includes("Incapsula") && html.includes("incident_id"))) {
        throw new Error("HTML fetch repeatedly blocked by Incapsula even after cookie refresh.");
      }
    }

    // Regex to find all ticket type rows: <tr class="tr-1-2"> ... </tr>
    const trRegex = /<tr class="tr-1-2">([\s\S]*?)<\/tr>/g;
    let match;
    const sections = [];
    const seenNames = new Set();

    while ((match = trRegex.exec(html)) !== null) {
      const block = match[1];

      // Extract Name
      const nameMatch = block.match(/<h3 class="text_h4">([\s\S]*?)<\/h3>/i);
      if (!nameMatch) continue;
      
      let name = nameMatch[1].replace(/<[^>]*>/g, "").trim();
      // Remove newline/br descriptions and keep clean category title
      name = name.split(/\r?\n|<br\s*\/?>/i)[0].trim();

      if (name && !seenNames.has(name.toUpperCase())) {
        seenNames.add(name.toUpperCase());
        sections.push({
          code: name.toUpperCase(),
          name: name
        });
      }
    }

    console.log(`[fetchITManifestSections-html] Extracted ${sections.length} categories as sections.`);

    if (sections.length === 0) {
      throw new Error("Could not parse any categories from HTML content.");
    }

    return { success: true, sections };
  } catch (err) {
    const normalized = normalizeError(err);
    return {
      success: false,
      error: `HTML_PARSING_FAILED: ${normalized.category}: ${normalized.message}`,
    };
  }
}
