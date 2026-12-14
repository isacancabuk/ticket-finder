/**
 * TixStock etkinlik araması (Algolia, açık arama anahtarı; giriş gerektirmez).
 * Filtre TixStock panelindeki ile aynı: TixStock kaynaklı, gelecek tarihli (ya da tarihsiz) etkinlikler.
 * Aynı anahtar Secondary'de de kullanılıyor (secondary/search/tixstockSearch.js).
 */
const ALGOLIA_URL =
  "https://f7og3i0bkj-dsn.algolia.net/1/indexes/*/queries?x-algolia-application-id=F7OG3I0BKJ&x-algolia-api-key=d30249901497557fd15833ffb79a02a6";

const ATTRIBUTES = "id,name,event_date_local,venue_name,city,map_url";

/** event_date_local mekanın yerel saatini epoch olarak kodlar → UTC olarak okunur */
export function localEpochToDateTime(epoch) {
  if (!epoch) return { date: null, time: null };
  const d = new Date(epoch * 1000);
  if (Number.isNaN(d.getTime())) return { date: null, time: null };
  return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) };
}

export function normalizeHit(hit) {
  const { date, time } = localEpochToDateTime(hit.event_date_local);
  return {
    id: hit.id,
    name: hit.name || "",
    date,
    time,
    venueName: hit.venue_name || "",
    city: hit.city || "",
    mapUrl: hit.map_url || null,
  };
}

/**
 * @param {string} query
 * @param {{ fromSec?: number, toSec?: number, limit?: number }} [opts] tarih aralığı (yerel epoch saniye)
 */
export async function searchTixstockEvents(query, { fromSec, toSec, limit = 30 } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const dateFilter =
    fromSec || toSec
      ? `event_date_local:${fromSec ?? nowSec} TO ${toSec ?? 2147483647}`
      : `(event_date_local >= ${nowSec} OR event_date_local = 0)`;
  const filters = `is_source_tixstock = 1 AND ${dateFilter}`;

  const res = await fetch(ALGOLIA_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: [
        {
          indexName: "events",
          query,
          params: `hitsPerPage=${limit}&attributesToHighlight=[]&attributesToRetrieve=${ATTRIBUTES}&filters=${encodeURIComponent(filters)}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw Object.assign(new Error(`TixStock araması başarısız (${res.status})`), { status: 502 });
  const data = await res.json();
  return (data.results?.[0]?.hits || []).map(normalizeHit);
}
