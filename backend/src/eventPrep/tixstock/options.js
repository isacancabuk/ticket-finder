/**
 * TixStock ilan formu seçenekleri (GET inventory/options): Ticket type ve Restrictions.
 * Bellekte 24 saat tutulur; hata olursa eski kopya varsa o döner.
 */
import { tixstockRequest } from "./client.js";

const TTL_MS = 24 * 60 * 60 * 1000;

/** Panelin formda gösterdiği adlar (inventory/options ham ad döndürüyor: "mobile" vb.) */
const TICKET_TYPE_LABELS = {
  eticket: "E-ticket",
  mobile: "External Transfer",
  "mobile-link": "Mobile Link/PKPASS",
  "season-cards": "Members / Season Card",
  paper: "Paper",
  "local-delivery": "Local Delivery",
};
const SUB_TYPE_LABELS = { pdf: "PDF E-Ticket", "mobile-qr": "Mobile QR" };

let cache = null; // { at, value }

export function normalizeOptions(data) {
  const subTypesOf = (t) => t.children || t.sub_types || t.subtypes || t.sub_ticket_types || [];
  return {
    ticketTypes: (data.ticket_types || []).map((t) => ({
      id: t.id,
      name: TICKET_TYPE_LABELS[t.id] || t.name || t.id,
      subTypes: subTypesOf(t).map((s) => ({ id: s.id, name: SUB_TYPE_LABELS[s.id] || s.name || s.id })),
    })),
    restrictions: (data.restrictions || [])
      .map((r) => ({ id: Number(r.id), name: r.name ?? r.title ?? String(r.id) }))
      .filter((r) => Number.isFinite(r.id)),
  };
}

export async function getListingOptions() {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  try {
    const json = await tixstockRequest("GET", "inventory/options");
    cache = { at: Date.now(), value: normalizeOptions(json.data || {}) };
    return cache.value;
  } catch (err) {
    if (cache) {
      console.warn("[event-prep] inventory/options alınamadı, eski kopya kullanılıyor:", err.message);
      return cache.value;
    }
    throw err;
  }
}
