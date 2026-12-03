import { parseTicketmasterUrl } from "../utils/parseTicketmasterUrl.js";
import {
  sgGet,
  extractZoneMap,
  fetchSGCalendarEvents,
  detectSGSmartQueue,
} from "../utils/sgClient.js";
import {
  buildSGManifestFromZone,
  rememberSgSections,
  getKnownSgSections,
} from "../utils/sgKnownSections.js";

/**
 * Fetches Ticketmaster SG sections (categories + blocks with A/B/C sub-zones)
 * via `/ticket/get-area-map/{slug}/{gameId}`.
 *
 * When an event is Hard Sold Out (302 -> /activity), falls back to cached
 * event sections or cached venue/stadium sections (`sgKnownSections.js`).
 */
export async function fetchSGManifestSections({
  eventId,
  seanceId = null,
  eventUrl = null,
}) {
  const slug = String(eventId || "").trim();
  if (!slug) {
    return { success: false, status: 400, error: "SG etkinlik kodu eksik" };
  }

  let gameId = seanceId ? String(seanceId).trim() : null;
  if (!gameId && eventUrl) {
    try {
      const parsed = parseTicketmasterUrl(eventUrl);
      if (parsed.seanceId) gameId = String(parsed.seanceId);
    } catch {
      // ignore
    }
  }

  const cal = await fetchSGCalendarEvents(slug);
  if (!cal.ok && cal.blocked) {
    return { success: false, status: 502, error: cal.errorMessage };
  }
  if (!cal.ok && cal.queueBlocked) {
    const cached = getKnownSgSections({ eventId: slug, venueName: null });
    if (cached) {
      return { success: true, sections: cached.sections, cached: true };
    }
    return { success: false, status: 502, error: cal.errorMessage };
  }

  let venueName = cal.venueName || null;
  if (gameId && Array.isArray(cal.events)) {
    const matched = cal.events.find((e) => String(e.id) === gameId);
    if (matched?.fieldName) venueName = matched.fieldName;
  }

  if (!gameId && Array.isArray(cal.events) && cal.events.length > 0) {
    const active =
      cal.events.find(
        (e) => !String(e.class || "").toLowerCase().includes("soldout"),
      ) || cal.events[0];
    gameId = active?.id ? String(active.id) : null;
    if (active?.fieldName) venueName = active.fieldName;
  }

  if (!gameId) {
    const cached = getKnownSgSections({ eventId: slug, venueName });
    if (cached) {
      return { success: true, sections: cached.sections, cached: true };
    }
    return {
      success: false,
      status: 404,
      error:
        "Ticketmaster SG seans/tarih bilgisi bulunamadı. Section alanını boş bırakarak tüm salon araması başlatabilirsiniz.",
    };
  }

  const mapUrl = `https://ticketmaster.sg/ticket/get-area-map/${encodeURIComponent(slug)}/${encodeURIComponent(gameId)}`;
  const areaPageUrl = `https://ticketmaster.sg/ticket/area/${encodeURIComponent(slug)}/${encodeURIComponent(gameId)}`;

  const res = await sgGet(mapUrl, { referer: areaPageUrl, xhr: true });

  if (res.ok) {
    const zoneObj = extractZoneMap(res.rawText);
    if (zoneObj && Object.keys(zoneObj).length > 0) {
      rememberSgSections({ eventId: slug, venueName, zoneObj });
      const { eventSections } = buildSGManifestFromZone(zoneObj, venueName);
      return { success: true, sections: eventSections };
    }
  }

  if (res.blocked) {
    const isSmartQueue = await detectSGSmartQueue(slug, gameId);
    if (isSmartQueue) {
      const cached = getKnownSgSections({ eventId: slug, venueName });
      if (cached) {
        return { success: true, sections: cached.sections, cached: true };
      }
      return {
        success: false,
        status: 404,
        error:
          "Etkinlik şu an SmartQueue bekleme odasında ve bu mekan için önbellekte bölüm bulunmuyor. Section alanını boş bırakarak tüm stadyum araması başlatabilirsiniz.",
      };
    }
    return { success: false, status: 502, error: res.errorMessage };
  }

  if (res.queueBlocked) {
    const cached = getKnownSgSections({ eventId: slug, venueName });
    if (cached) {
      return { success: true, sections: cached.sections, cached: true };
    }
    return { success: false, status: 502, error: res.errorMessage };
  }

  if (res.soldOutRedirect || !res.ok) {
    const cached = getKnownSgSections({ eventId: slug, venueName });
    if (cached) {
      return { success: true, sections: cached.sections, cached: true };
    }
    return {
      success: false,
      status: 404,
      error:
        "Etkinlik şu an tamamen tükendi (harita kapalı) ve bu mekan için önbellekte bölüm bulunmuyor. Section alanını boş bırakarak tüm stadyum araması başlatabilirsiniz.",
    };
  }

  return {
    success: false,
    status: 502,
    error: "Ticketmaster SG bölüm listesi ayrıştırılamadı.",
  };
}
