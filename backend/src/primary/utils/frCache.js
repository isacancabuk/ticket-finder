// In-memory cache for Ticketmaster FR endpoints to minimize requests and avoid bot blocks
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
// Fiyat grid'i daha sık yenilenir: yeni açılan bir kategori priceMap'te yoksa koltuklarının
// fiyatı bilinmez ve maxPrice'lı sorgular o koltukları atlar.
const PRICE_TTL_MS = 10 * 60 * 1000; // 10 dakika

const cache = {
  seances: new Map(),      // idmanif -> { idseanc, seancesArray, timestamp }
  priceMaps: new Map(),    // idseanc -> { priceMap, timestamp }
  blocks: new Map(),       // idseanc -> { blocks, timestamp }
  metadata: new Map(),     // idmanif -> { eventLocation, eventDate, timestamp }
  nonIsm: new Map(),       // idseanc -> timestamp (koltuk planı olmayan, kategori bazlı satılan séance)
  seatsMap: new Map(),     // idseanc -> { normalizedSeats, isResaleMap, absoluteTotalPlaces, timestamp }
};

export const frCache = {
  getSeance(idmanif) {
    const entry = cache.seances.get(idmanif.toString());
    if (entry && Date.now() - entry.timestamp < CACHE_TTL_MS) {
      return entry;
    }
    return null;
  },

  setSeance(idmanif, idseanc, seancesArray) {
    cache.seances.set(idmanif.toString(), {
      idseanc,
      seancesArray,
      timestamp: Date.now(),
    });
  },

  getPriceMap(idseanc) {
    const entry = cache.priceMaps.get(idseanc.toString());
    if (entry && Date.now() - entry.timestamp < PRICE_TTL_MS) {
      return entry.priceMap;
    }
    return null;
  },

  getCategoryNames(idseanc) {
    const entry = cache.priceMaps.get(idseanc.toString());
    if (entry && Date.now() - entry.timestamp < PRICE_TTL_MS) {
      return entry.categoryNames || {};
    }
    return {};
  },

  setPriceMap(idseanc, priceMap, categoryNames = {}) {
    cache.priceMaps.set(idseanc.toString(), {
      priceMap,
      categoryNames,
      timestamp: Date.now(),
    });
  },

  getBlocks(idseanc) {
    const entry = cache.blocks.get(idseanc.toString());
    if (entry && Date.now() - entry.timestamp < CACHE_TTL_MS) {
      return entry.blocks;
    }
    return null;
  },

  setBlocks(idseanc, blocks) {
    cache.blocks.set(idseanc.toString(), {
      blocks,
      timestamp: Date.now(),
    });
  },

  getMetadata(idmanif) {
    const entry = cache.metadata.get(idmanif.toString());
    if (entry && Date.now() - entry.timestamp < CACHE_TTL_MS) {
      return entry;
    }
    return null;
  },

  setMetadata(idmanif, eventLocation, eventDate) {
    cache.metadata.set(idmanif.toString(), {
      eventLocation,
      eventDate,
      timestamp: Date.now(),
    });
  },

  /** true → bu séance'ta ISM (koltuk planı) yok; sadece kategori grid'i ile sorgulanır. */
  isNonIsm(idseanc) {
    const ts = cache.nonIsm.get(idseanc.toString());
    return Boolean(ts && Date.now() - ts < CACHE_TTL_MS);
  },

  setNonIsm(idseanc) {
    cache.nonIsm.set(idseanc.toString(), Date.now());
  },

  getSeatsMap(idseanc) {
    const entry = cache.seatsMap.get(idseanc.toString());
    if (entry && Date.now() - entry.timestamp < 30 * 1000) { // 30 seconds TTL
      return entry.data;
    }
    return null;
  },

  setSeatsMap(idseanc, data) {
    cache.seatsMap.set(idseanc.toString(), {
      data,
      timestamp: Date.now(),
    });
  },
};
