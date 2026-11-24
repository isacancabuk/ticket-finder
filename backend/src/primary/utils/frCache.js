import fs from "fs";
import path from "path";

/**
 * Ticketmaster FR önbelleği (kalıcı disk + bellek).
 *
 * - Kalıcı (fr-cache-state.json): seances, priceMaps, blocks, metadata, nonIsm, skippedParts, resaleChecks
 *   → nodemon / process restart sonrası cold-start istek fırtınasını önler ve API + scheduler süreçleri
 *     arasında paylaşılır.
 * - Yalnızca bellek: seatsMap (30 sn TTL — canlı koltuk verisi asla diske yazılmaz).
 */

const DEFAULT_STORE_FILE = path.resolve("fr-cache-state.json");

const SEANCE_TTL_MS = 2 * 60 * 60 * 1000; // 2 saat (seanceId / tarih nadir değişir)
const PRICE_TTL_MS = 20 * 60 * 1000; // 20 dakika
const BLOCKS_TTL_MS = 2 * 60 * 60 * 1000; // 2 saat
const METADATA_TTL_MS = 2 * 60 * 60 * 1000; // 2 saat
const NON_ISM_TTL_MS = 60 * 60 * 1000; // 1 saat
const SEATS_MAP_TTL_MS = 30 * 1000; // 30 saniye (yalnızca bellek)
const DEFAULT_PART_SKIP_MS = 30 * 60 * 1000; // 30 dakika
const RESALE_FALSE_RECHECK_MS = 10 * 60 * 1000; // resaleAvailable=false iken 10 dk
const RESALE_UNKNOWN_RECHECK_MS = 5 * 60 * 1000; // bilinmiyorken boş dönmüşse 5 dk
const DEFAULT_EMPTY_SEANCE_TTL_MS = 5 * 60 * 1000; // "No séances found" yanıtı için 5 dk

export function createFrCache(opts = {}) {
  const storeFile = opts.storeFile === undefined ? DEFAULT_STORE_FILE : opts.storeFile;
  const nowFn = opts.now || (() => Date.now());
  const saveDebounceMs = opts.saveDebounceMs ?? 400;

  const cache = {
    seances: new Map(), // idmanif -> { idseanc, seancesArray, timestamp }
    emptySeances: new Map(), // idmanif -> untilMs (boş liste-seance yanıtı)
    priceMaps: new Map(), // idseanc -> { priceMap, categoryNames, timestamp }
    blocks: new Map(), // idseanc -> { blocks, timestamp }
    metadata: new Map(), // idmanif -> { eventLocation, eventDate, timestamp }
    nonIsm: new Map(), // idseanc -> timestamp
    skippedParts: new Map(), // `${idseanc}:${part}` -> { until, status }
    resaleChecks: new Map(), // idseanc -> { checkedAt, hadResale }
    seatsMap: new Map(), // idseanc -> { ..., timestamp } (yalnızca bellek)
  };

  let loadedMtimeMs = -1;
  let dirty = false;
  let saveTimer = null;

  function pruneAndLoadBucket(targetMap, rawObj, isAliveFn) {
    if (!rawObj || typeof rawObj !== "object") return;
    for (const [k, v] of Object.entries(rawObj)) {
      if (v != null && isAliveFn(v)) {
        targetMap.set(k, v);
      }
    }
  }

  function reloadIfChanged() {
    if (!storeFile) return;
    try {
      const { mtimeMs } = fs.statSync(storeFile);
      if (mtimeMs === loadedMtimeMs) return;
      const parsed = JSON.parse(fs.readFileSync(storeFile, "utf-8"));
      if (!parsed || typeof parsed !== "object") return;

      const now = nowFn();
      // Diskteki taze kayıtları bellekle birleştir (bellekte daha yeni kayıt varsa ezme)
      const mergeTimestamped = (map, rawObj, ttl) => {
        if (!rawObj || typeof rawObj !== "object") return;
        for (const [k, v] of Object.entries(rawObj)) {
          if (!v || typeof v !== "object" || typeof v.timestamp !== "number") continue;
          if (now - v.timestamp >= ttl) continue;
          const cur = map.get(k);
          if (!cur || cur.timestamp < v.timestamp) map.set(k, v);
        }
      };

      mergeTimestamped(cache.seances, parsed.seances, SEANCE_TTL_MS);
      mergeTimestamped(cache.priceMaps, parsed.priceMaps, PRICE_TTL_MS);
      mergeTimestamped(cache.blocks, parsed.blocks, BLOCKS_TTL_MS);
      mergeTimestamped(cache.metadata, parsed.metadata, METADATA_TTL_MS);

      if (parsed.nonIsm && typeof parsed.nonIsm === "object") {
        for (const [k, ts] of Object.entries(parsed.nonIsm)) {
          if (typeof ts !== "number" || now - ts >= NON_ISM_TTL_MS) continue;
          const cur = cache.nonIsm.get(k);
          if (!cur || cur < ts) cache.nonIsm.set(k, ts);
        }
      }

      if (parsed.skippedParts && typeof parsed.skippedParts === "object") {
        for (const [k, v] of Object.entries(parsed.skippedParts)) {
          if (!v || typeof v.until !== "number" || now >= v.until) continue;
          const cur = cache.skippedParts.get(k);
          if (!cur || cur.until < v.until) cache.skippedParts.set(k, v);
        }
      }

      if (parsed.resaleChecks && typeof parsed.resaleChecks === "object") {
        for (const [k, v] of Object.entries(parsed.resaleChecks)) {
          if (!v || typeof v.checkedAt !== "number" || now - v.checkedAt >= RESALE_FALSE_RECHECK_MS) continue;
          const cur = cache.resaleChecks.get(k);
          if (!cur || cur.checkedAt < v.checkedAt) cache.resaleChecks.set(k, v);
        }
      }

      if (parsed.emptySeances && typeof parsed.emptySeances === "object") {
        for (const [k, until] of Object.entries(parsed.emptySeances)) {
          if (typeof until !== "number" || now >= until) continue;
          const cur = cache.emptySeances.get(k);
          if (!cur || cur < until) cache.emptySeances.set(k, until);
        }
      }

      loadedMtimeMs = mtimeMs;
    } catch (err) {
      if (err.code === "ENOENT") loadedMtimeMs = -1;
    }
  }

  function serializeAlive(map, isAliveFn) {
    const out = {};
    for (const [k, v] of map) {
      if (isAliveFn(v)) out[k] = v;
      else map.delete(k);
    }
    return out;
  }

  function flushSync() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!storeFile || !dirty) return;
    dirty = false;
    try {
      const now = nowFn();
      const payload = {
        seances: serializeAlive(cache.seances, (v) => now - v.timestamp < SEANCE_TTL_MS),
        emptySeances: serializeAlive(cache.emptySeances, (until) => now < until),
        priceMaps: serializeAlive(cache.priceMaps, (v) => now - v.timestamp < PRICE_TTL_MS),
        blocks: serializeAlive(cache.blocks, (v) => now - v.timestamp < BLOCKS_TTL_MS),
        metadata: serializeAlive(cache.metadata, (v) => now - v.timestamp < METADATA_TTL_MS),
        nonIsm: serializeAlive(cache.nonIsm, (ts) => now - ts < NON_ISM_TTL_MS),
        skippedParts: serializeAlive(cache.skippedParts, (v) => now < v.until),
        resaleChecks: serializeAlive(cache.resaleChecks, (v) => now - v.checkedAt < RESALE_FALSE_RECHECK_MS),
      };
      const tmp = `${storeFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), "utf-8");
      fs.renameSync(tmp, storeFile);
      loadedMtimeMs = fs.statSync(storeFile).mtimeMs;
    } catch (err) {
      console.warn("[frCache] Kalıcı önbellek yazılamadı:", err.message);
    }
  }

  function scheduleSave() {
    if (!storeFile) return;
    dirty = true;
    if (saveDebounceMs <= 0) {
      flushSync();
      return;
    }
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      flushSync();
    }, saveDebounceMs);
    saveTimer.unref?.();
  }

  // İlk açılışta mevcut dosyayı yükle
  if (storeFile) {
    try {
      if (fs.existsSync(storeFile)) {
        const parsed = JSON.parse(fs.readFileSync(storeFile, "utf-8"));
        const now = nowFn();
        pruneAndLoadBucket(cache.seances, parsed.seances, (v) => typeof v.timestamp === "number" && now - v.timestamp < SEANCE_TTL_MS);
        pruneAndLoadBucket(cache.emptySeances, parsed.emptySeances, (until) => typeof until === "number" && now < until);
        pruneAndLoadBucket(cache.priceMaps, parsed.priceMaps, (v) => typeof v.timestamp === "number" && now - v.timestamp < PRICE_TTL_MS);
        pruneAndLoadBucket(cache.blocks, parsed.blocks, (v) => typeof v.timestamp === "number" && now - v.timestamp < BLOCKS_TTL_MS);
        pruneAndLoadBucket(cache.metadata, parsed.metadata, (v) => typeof v.timestamp === "number" && now - v.timestamp < METADATA_TTL_MS);
        pruneAndLoadBucket(cache.nonIsm, parsed.nonIsm, (ts) => typeof ts === "number" && now - ts < NON_ISM_TTL_MS);
        pruneAndLoadBucket(cache.skippedParts, parsed.skippedParts, (v) => typeof v.until === "number" && now < v.until);
        pruneAndLoadBucket(cache.resaleChecks, parsed.resaleChecks, (v) => typeof v.checkedAt === "number" && now - v.checkedAt < RESALE_FALSE_RECHECK_MS);
        loadedMtimeMs = fs.statSync(storeFile).mtimeMs;
      }
    } catch {
      // Bozuk veya okunamayan önbellek dosyası sorun yaratmasın
    }
  }

  return {
    getSeance(idmanif) {
      reloadIfChanged();
      const entry = cache.seances.get(idmanif.toString());
      if (entry && nowFn() - entry.timestamp < SEANCE_TTL_MS) {
        return entry;
      }
      return null;
    },

    setSeance(idmanif, idseanc, seancesArray) {
      const key = idmanif.toString();
      cache.emptySeances.delete(key);
      cache.seances.set(key, {
        idseanc,
        seancesArray,
        timestamp: nowFn(),
      });
      scheduleSave();
    },

    isEmptySeance(idmanif) {
      reloadIfChanged();
      const key = idmanif.toString();
      const until = cache.emptySeances.get(key);
      if (!until) return false;
      if (nowFn() >= until) {
        cache.emptySeances.delete(key);
        return false;
      }
      return true;
    },

    setEmptySeance(idmanif, ttlMs = DEFAULT_EMPTY_SEANCE_TTL_MS) {
      cache.emptySeances.set(idmanif.toString(), nowFn() + ttlMs);
      scheduleSave();
    },

    getPriceMap(idseanc) {
      reloadIfChanged();
      const entry = cache.priceMaps.get(idseanc.toString());
      if (entry && nowFn() - entry.timestamp < PRICE_TTL_MS) {
        return entry.priceMap;
      }
      return null;
    },

    getCategoryNames(idseanc) {
      reloadIfChanged();
      const entry = cache.priceMaps.get(idseanc.toString());
      if (entry && nowFn() - entry.timestamp < PRICE_TTL_MS) {
        return entry.categoryNames || {};
      }
      return {};
    },

    setPriceMap(idseanc, priceMap, categoryNames = {}) {
      cache.priceMaps.set(idseanc.toString(), {
        priceMap,
        categoryNames,
        timestamp: nowFn(),
      });
      scheduleSave();
    },

    getBlocks(idseanc) {
      reloadIfChanged();
      const entry = cache.blocks.get(idseanc.toString());
      if (entry && nowFn() - entry.timestamp < BLOCKS_TTL_MS) {
        return entry.blocks;
      }
      return null;
    },

    setBlocks(idseanc, blocks) {
      cache.blocks.set(idseanc.toString(), {
        blocks,
        timestamp: nowFn(),
      });
      scheduleSave();
    },

    getMetadata(idmanif) {
      reloadIfChanged();
      const entry = cache.metadata.get(idmanif.toString());
      if (entry && nowFn() - entry.timestamp < METADATA_TTL_MS) {
        return entry;
      }
      return null;
    },

    setMetadata(idmanif, eventLocation, eventDate) {
      cache.metadata.set(idmanif.toString(), {
        eventLocation,
        eventDate,
        timestamp: nowFn(),
      });
      scheduleSave();
    },

    /** true → bu séance'ta ISM (koltuk planı) yok; sadece kategori grid'i ile sorgulanır. */
    isNonIsm(idseanc) {
      reloadIfChanged();
      const ts = cache.nonIsm.get(idseanc.toString());
      return Boolean(ts && nowFn() - ts < NON_ISM_TTL_MS);
    },

    setNonIsm(idseanc) {
      cache.nonIsm.set(idseanc.toString(), nowFn());
      scheduleSave();
    },

    /** 400/404/409/410 dönen koltuk planı parçalarını (e:3, e:5, lot) kalıcı olarak atla. */
    isPartSkipped(idseanc, part) {
      reloadIfChanged();
      const key = `${idseanc}:${part}`;
      const entry = cache.skippedParts.get(key);
      if (!entry) return false;
      if (nowFn() >= entry.until) {
        cache.skippedParts.delete(key);
        return false;
      }
      return true;
    },

    markPartSkipped(idseanc, part, status, ttlMs = DEFAULT_PART_SKIP_MS) {
      const key = `${idseanc}:${part}`;
      cache.skippedParts.set(key, { until: nowFn() + ttlMs, status });
      scheduleSave();
    },

    /**
     * Resale (e:5 + lot) kontrol edilmeli mi?
     * - resaleAvailable === true ise her zaman kontrol et.
     * - Önceki kontrolde resale koltuk bulunduysa (hadResale) her zaman kontrol et.
     * - resaleAvailable === false ise 10 dk'da bir kontrol et.
     * - resaleAvailable bilinmiyorsa (seanceId doğrudan DB'den geldi) ve son kontrolde resale yoksa 5 dk'da bir kontrol et.
     */
    shouldCheckResale(idseanc, resaleAvailable) {
      if (resaleAvailable === true) return true;
      reloadIfChanged();
      const entry = cache.resaleChecks.get(idseanc.toString());
      if (!entry || entry.hadResale) return true;
      const ttl = resaleAvailable === false ? RESALE_FALSE_RECHECK_MS : RESALE_UNKNOWN_RECHECK_MS;
      return nowFn() - entry.checkedAt >= ttl;
    },

    markResaleChecked(idseanc, hadResale) {
      cache.resaleChecks.set(idseanc.toString(), {
        checkedAt: nowFn(),
        hadResale: Boolean(hadResale),
      });
      scheduleSave();
    },

    getSeatsMap(idseanc) {
      const entry = cache.seatsMap.get(idseanc.toString());
      if (entry && nowFn() - entry.timestamp < SEATS_MAP_TTL_MS) {
        return entry.data;
      }
      return null;
    },

    setSeatsMap(idseanc, data) {
      cache.seatsMap.set(idseanc.toString(), {
        data,
        timestamp: nowFn(),
      });
    },

    flushSync,
  };
}

export const frCache = createFrCache();
