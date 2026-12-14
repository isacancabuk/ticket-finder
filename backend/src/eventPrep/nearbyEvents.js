/**
 * Yakın tarih bulma (docs/event-prep/README.md §2.1): aynı mekan + aynı etkinlik adı + ±7 gün.
 * Örn. André Rieu Ziggo Dome 08.01 ve 09.01 aynı şablona girer; 10.01'deki başka sanatçı girmez.
 */
import { searchTixstockEvents } from "./tixstock/search.js";

export const NEARBY_DAYS = 7;

const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

/** Aynı etkinlik mi? (ad + mekan aynı, tarih ±NEARBY_DAYS içinde, kendisi değil) */
export function isNearbySameEvent(base, candidate, days = NEARBY_DAYS) {
  if (!base?.date || !candidate?.date || candidate.id === base.id) return false;
  if (norm(candidate.name) !== norm(base.name)) return false;
  if (norm(candidate.venueName) !== norm(base.venueName)) return false;
  const diffDays = Math.abs(Date.parse(candidate.date) - Date.parse(base.date)) / 86_400_000;
  return diffDays <= days;
}

/**
 * @param {{ id: string, name: string, date: string, venueName: string }} base
 * @returns {Promise<ReturnType<import("./tixstock/search.js").normalizeHit>[]>} tarihe göre sıralı
 */
export async function findNearbyEvents(base) {
  if (!base?.date || !base?.name) return [];
  const center = Math.floor(Date.parse(`${base.date}T00:00:00Z`) / 1000);
  const span = (NEARBY_DAYS + 1) * 86_400;
  const hits = await searchTixstockEvents(base.name, { fromSec: center - span, toSec: center + span, limit: 50 });
  return hits.filter((h) => isNearbySameEvent(base, h)).sort((a, b) => a.date.localeCompare(b.date));
}
