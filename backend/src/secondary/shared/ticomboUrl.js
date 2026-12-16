import { TICOMBO_BASE } from "./ticomboCookieStore.js";

/**
 * Builds canonical or direct event URL for Ticombo events.
 *
 * Pattern:
 *   https://www.ticombo.com/:lang/:category-tickets/:subcategory-tickets/:safeUrlName/:eventId?quantity=0
 *
 * If category or subcategory cannot be reliably established, falls back to:
 *   https://www.ticombo.com/:lang/discover/event/:eventId?quantity=0
 *
 * @param {object} item — Raw event object from Ticombo API
 * @param {string} [lang="en"] — Language code
 * @returns {string} Fully qualified, valid Ticombo event URL
 */
export function buildTicomboEventUrl(item, lang = "en") {
  if (!item) return "";
  const eventId = item.eventId || item._id || item.id || "";
  if (!eventId) return "";

  const translation =
    item.translations?.find((t) => t.lang === lang) ||
    item.translations?.find((t) => t.lang === item.defaultLang);
  const safeUrlName = (
    translation?.safeUrlName ||
    item.safeUrlName ||
    eventId
  ).toLowerCase();

  let cat = (item.category || "").toLowerCase().trim();
  if (cat && !cat.endsWith("-tickets")) cat += "-tickets";

  let subcat = (item.subcategory || "").toLowerCase().trim().replace(/\s+/g, "-");
  if (subcat && !subcat.endsWith("-tickets")) subcat += "-tickets";

  // Yeni etkinlik ID'leri kısa ve büyük/küçük harfe duyarlı (ör. LK3rccaDTB); küçük harfe
  // çevrilirse Ticombo API'si 400 dönüyor. ID'ye dokunma.
  const shortOrEventId = item.shortId || eventId;

  if (cat && subcat && safeUrlName) {
    return `${TICOMBO_BASE}/${lang}/${cat}/${subcat}/${safeUrlName}/${shortOrEventId}?quantity=0`;
  }

  return `${TICOMBO_BASE}/${lang}/discover/event/${shortOrEventId}?quantity=0`;
}

/**
 * Sanitizes existing or incoming Ticombo URLs.
 * If a URL is missing its subcategory segment (the common 4-segment bug:
 * /:lang/:category-tickets/:safeUrlName/:uuid), it rewrites it to the
 * guaranteed working Ticombo direct event route:
 * https://www.ticombo.com/:lang/discover/event/:uuid?quantity=0
 *
 * @param {string} url
 * @returns {string} Sanitized URL
 */
export function sanitizeTicomboEventUrl(url) {
  if (!url || typeof url !== "string") return url;
  if (!url.includes("ticombo.com")) return url;

  const uuidMatch = url.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
  if (!uuidMatch) return url;
  const uuid = uuidMatch[1];

  const cleanPath = url.split("?")[0].replace(/^https?:\/\/[^\/]+/, "");
  const segments = cleanPath.split("/").filter(Boolean);

  // If broken 4-segment link: /en/[category]-tickets/[safeUrlName]/[uuid]
  if (segments.length === 4 && segments[1].endsWith("-tickets") && !segments[2].endsWith("-tickets")) {
    const lang = segments[0] || "en";
    return `https://www.ticombo.com/${lang}/discover/event/${uuid}?quantity=0`;
  }

  return url;
}
