/**
 * Multi-language month names mapping for date parsing.
 */
const MONTH_NAMES = {
  // French
  janvier: 0, février: 1, mars: 2, avril: 3, mai: 4, juin: 5,
  juillet: 6, août: 7, septembre: 8, octobre: 9, novembre: 10, décembre: 11,
  fevrier: 1, aout: 7, decembre: 11,

  // Turkish (seanceDate / eventDate may use Turkish locale)
  ocak: 0, şubat: 1, mart: 2, nisan: 3, mayıs: 4, haziran: 5,
  temmuz: 6, ağustos: 7, eylül: 8, ekim: 9, kasım: 10, aralık: 11,
  subat: 1, mayis: 4, agustos: 7, eylul: 8, kasim: 10, aralik: 11,

  // English
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
  jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,

  // German
  januar: 0, februar: 1, märz: 2, maerz: 2, mai: 4, juni: 5,
  juli: 6, august: 7, september: 8, oktober: 9, november: 10, dezember: 11,

  // Spanish / Italian
  enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5,
  julio: 6, agosto: 7, septiembre: 8, setiembre: 8, octubre: 9, noviembre: 10, diciembre: 11,
  gennaio: 0, febbraio: 1, marzo: 2, aprile: 3, maggio: 4, giugno: 5,
  luglio: 6, agosto: 7, settembre: 8, ottobre: 9, novembre: 10, dicembre: 11,
};

/**
 * Parses various event / séance date string formats into a Date object.
 * Supports:
 *   - ISO: "2026-06-11" or "2026-06-11T18:00:00"
 *   - Dot: "12.06.2026" or "12.06.2026 - 18:00" (DD.MM.YYYY)
 *   - Slash: "12/06/2026" or "12/06/2026 18:00" (DD/MM/YYYY)
 *   - Text month: "Mer. 10 juin 2026 - 20h00", "15 October 2026", "10 Ekim 2026"
 *   - Generic fallback to native Date parsing
 *
 * Returns null if parsing fails, or if input is empty / null / "NULL".
 *
 * @param {string|null|undefined} dateStr
 * @returns {Date|null}
 */
export function parseExpireDate(dateStr) {
  if (!dateStr || typeof dateStr !== "string") return null;
  const str = dateStr.trim();
  if (!str || str.toUpperCase() === "NULL") return null;

  // 1) ISO: "2026-06-11" or "2026-06-11T18:00:00"
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    return new Date(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10));
  }

  // 2) Dot format: "12.06.2026" or "12.06.2026 - 18:00" (DD.MM.YYYY)
  const dotMatch = str.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (dotMatch) {
    const [, day, month, year] = dotMatch;
    return new Date(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10));
  }

  // 3) Slash format: "12/06/2026" or "12/06/2026 18:00" (DD/MM/YYYY)
  const slashMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slashMatch) {
    const [, day, month, year] = slashMatch;
    return new Date(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10));
  }

  // 4) Text month format: "10 juin 2026", "Mer. 10 juin 2026 - 20h00", "15 October 2026", "10 Ekim 2026"
  const textMonthMatch = str.match(/(\d{1,2})\s+([a-züéûôşığçöäöü\u0131]+)\s+(\d{4})/i);
  if (textMonthMatch) {
    const [, dayStr, monthName, yearStr] = textMonthMatch;
    const monthIdx = MONTH_NAMES[monthName.toLowerCase()];
    if (monthIdx !== undefined) {
      return new Date(parseInt(yearStr, 10), monthIdx, parseInt(dayStr, 10));
    }
  }

  // 5) Generic fallback — try native Date constructor
  const fallback = new Date(str);
  if (!isNaN(fallback.getTime())) {
    return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
  }

  return null;
}

/**
 * Checks whether the given date is strictly before today's start (00:00:00).
 *
 * @param {string|null|undefined} dateStr
 * @param {Date} [now=new Date()]
 * @returns {boolean} true if expired, false if valid future date / today / unparseable / null
 */
export function isDateExpired(dateStr, now = new Date()) {
  const parsed = parseExpireDate(dateStr);
  if (!parsed) return false;
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return parsed < todayStart;
}
