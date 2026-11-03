/* ======================================================================
 * Zamanlama (§7 Scheduler, §11 Lifecycle, §16 ilk açılış)
 * Tarihler server'ın yerel saatine göre (§11: saat dilimi farkı önemsenmez).
 * ====================================================================== */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Check interval tablosu (§7 Karar 1): etkinliğe kalan gün → interval */
const INTERVALS = [
  { minDays: 180, ms: 24 * HOUR },
  { minDays: 90, ms: 12 * HOUR },
  { minDays: 30, ms: 6 * HOUR },
  { minDays: 10, ms: 3 * HOUR },
];
const SHORTEST_INTERVAL_MS = 1 * HOUR; // 0–9 gün

const JITTER_MIN_MS = 10 * MINUTE; // §7 Karar 2: 10–20 dk
const JITTER_MAX_MS = 20 * MINUTE;
const RETRY_BASE_MS = 15 * MINUTE; // §7 Karar 7: 15 dk'dan başlayıp 2 katına çıkar
const INITIAL_SPREAD_MS = 60 * MINUTE; // §16 Karar 5: ilk açılışta check'ler ilk 1 saate yayılır

/** Date → yerel "YYYY-MM-DD" */
export function localDateString(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** "YYYY-MM-DD" etkinlik tarihine kalan tam gün (bugün = 0, geçmiş = negatif) */
export function daysToEvent(eventDate, now = new Date()) {
  const [y, m, d] = String(eventDate).split("-").map(Number);
  const event = Date.UTC(y, m - 1, d);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((event - today) / DAY);
}

/** Etkinlik günü aktif, ertesi gün sona erer (§11 Karar 4; Secondary'deki isDateExpired ile aynı kural) */
export function isEventExpired(eventDate, now = new Date()) {
  return Boolean(eventDate) && String(eventDate) < localDateString(now);
}

export function checkIntervalMs(eventDate, now = new Date()) {
  const days = daysToEvent(eventDate, now);
  const row = INTERVALS.find((r) => days >= r.minDays);
  return row ? row.ms : SHORTEST_INTERVAL_MS;
}

/** Başarılı check sonrası: şimdi + interval + 10–20 dk jitter */
export function nextCheckAfterSuccess(eventDate, now = new Date(), random = Math.random) {
  const jitter = JITTER_MIN_MS + Math.floor(random() * (JITTER_MAX_MS - JITTER_MIN_MS));
  return new Date(now.getTime() + checkIntervalMs(eventDate, now) + jitter);
}

/**
 * Hatalı check sonrası: 15 dk × 2^(n−1), normal interval'i geçmez.
 * @param {number} consecutiveErrors - Bu hata dahil art arda hata sayısı (≥ 1)
 */
export function nextCheckAfterError(eventDate, consecutiveErrors, now = new Date()) {
  const delay = RETRY_BASE_MS * 2 ** Math.max(0, consecutiveErrors - 1);
  return new Date(now.getTime() + Math.min(delay, checkIntervalMs(eventDate, now)));
}

/** İlk açılışta mevcut listing'ler için: şimdi + 0–60 dk */
export function initialSpreadCheckAt(now = new Date(), random = Math.random) {
  return new Date(now.getTime() + Math.floor(random() * INITIAL_SPREAD_MS));
}
