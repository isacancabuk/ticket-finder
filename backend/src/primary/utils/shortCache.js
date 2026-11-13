/**
 * Kısa ömürlü istek cache'i (aynı process içinde).
 *
 * Aynı etkinliğe ait sorgular art arda (grup halinde) çalıştırıldığında her biri aynı
 * availability verisini yeniden çekmesin diye kullanılır. Varsayılan ömür 30 saniyedir:
 * bir grubun tamamı tek veri çekimini paylaşır, bir sonraki turda veri yeniden çekilir.
 *
 * - Aynı anahtar için devam eden istek varsa ona bağlanılır (tek uçuş).
 * - Hata fırlatan istekler cache'lenmez.
 * - `keep(value) === false` dönen sonuçlar cache'lenmez (ör. "OK" olmayan API yanıtı).
 */

const DEFAULT_TTL_MS = 30 * 1000;
const MAX_ENTRIES = 300;

const entries = new Map(); // key → { value, at }
const inFlight = new Map(); // key → Promise

function prune(now) {
  if (entries.size <= MAX_ENTRIES) return;
  for (const [key, entry] of entries) {
    if (now - entry.at > entry.ttl) entries.delete(key);
  }
  // Hâlâ kalabalıksa en eskileri at (Map ekleme sırasını korur)
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
}

/**
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} fn
 * @param {{ ttlMs?: number, keep?: (value: T) => boolean }} [opts]
 * @returns {Promise<{ value: T, cached: boolean }>}
 */
export async function memoRequest(key, fn, { ttlMs = DEFAULT_TTL_MS, keep = null } = {}) {
  const now = Date.now();
  const hit = entries.get(key);
  if (hit && now - hit.at <= hit.ttl) return { value: hit.value, cached: true };

  const pending = inFlight.get(key);
  if (pending) return { value: await pending, cached: true };

  const promise = (async () => fn())();
  inFlight.set(key, promise);
  try {
    const value = await promise;
    if (!keep || keep(value)) {
      entries.set(key, { value, at: Date.now(), ttl: ttlMs });
      prune(Date.now());
    }
    return { value, cached: false };
  } finally {
    inFlight.delete(key);
  }
}
