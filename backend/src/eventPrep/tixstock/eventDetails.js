/**
 * TixStock etkinlik detayı: kategori / section listesi, harita, exchange'ler.
 * POST events/details?event_id[]=… (birden çok etkinlik tek istekte).
 */
import { tixstockRequest, TixstockError } from "./client.js";

/**
 * TixStock cevabındaki tek etkinliği şablonda saklanan şekle çevirir (PrepTemplateEvent.layout + üst alanlar).
 * ID'ler bilgi için tutulur; şablon isimle çalışır (ID'ler tarih başına farklı).
 */
export function normalizeEventDetails(e) {
  const categories = (e.categories || []).map((c) => {
    // Aynı kategori içinde aynı adlı birden çok section olabiliyor (Bon Jovi Vienna: "Unterrang" ×3):
    // ad tekil tutulur, ID'lerin hepsi saklanır.
    const byName = new Map();
    for (const s of c.sections || []) {
      const name = String(s.name ?? "").trim();
      if (!name) continue;
      if (!byName.has(name)) byName.set(name, { name, ids: [] });
      byName.get(name).ids.push(s.id);
    }
    return { id: c.id, name: String(c.name ?? "").trim(), sections: [...byName.values()] };
  });
  return {
    tixstockEventId: e.id,
    name: e.name || "",
    date: e.date || null, // YYYY-MM-DD (yerel)
    time: e.time || null, // HH:mm
    address: e.address || "", // "Ziggo Dome, Amsterdam, Netherlands"
    country: e.country || "",
    mapUrl: e.map_url || null,
    performers: (e.performers || []).map((p) => p.name).filter(Boolean),
    exchanges: (e.event_exchanges || []).map((x) => ({
      id: x.exchange_id,
      title: x.title,
      requiresRowAndFirstSeat: Boolean(x.requires_row_and_first_seat),
      requiresDeliveryOption: Boolean(x.requires_delivery_option),
    })),
    categories,
  };
}

/** "Ziggo Dome, Amsterdam, Netherlands" → "Amsterdam" (sondan bir önceki parça) */
export function cityFromAddress(address) {
  const parts = String(address || "").split(",").map((p) => p.trim()).filter(Boolean);
  return parts.length >= 3 ? parts[parts.length - 2] : "";
}

/**
 * @param {string[]} eventIds
 * @returns {Promise<Map<string, ReturnType<typeof normalizeEventDetails>>>}
 */
export async function fetchEventDetails(eventIds) {
  const ids = [...new Set(eventIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const query = ids.map((id) => `event_id[]=${encodeURIComponent(id)}`).join("&");
  const json = await tixstockRequest("POST", "events/details", { query });
  const list = Array.isArray(json.data) ? json.data : json.data ? [json.data] : [];
  const out = new Map(list.map((e) => [e.id, normalizeEventDetails(e)]));
  const missing = ids.filter((id) => !out.has(id));
  if (missing.length) {
    throw new TixstockError(`TixStock etkinliği bulunamadı: ${missing.join(", ")}`, { status: 404, code: "TIXSTOCK_EVENT_NOT_FOUND" });
  }
  return out;
}
