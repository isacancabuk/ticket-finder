/**
 * auSectionMapper.js — Ticketmaster AU bölüm eşleştirme ve görünen adlar.
 *
 * AU quickpicks bölüm kodları manifest'teki adlarla aynıdır: "115A", "223", "FRNTGA", "PS18".
 *
 * Eşleştirme (büyük/küçük harf duyarsız):
 *   1. Tam eşleşme: "223" → "223"
 *   2. Harf ekli alt bölüm: "115" → "115A", "115B", "115C"; "102" → "102A", "102B"
 *      Rakamla devam eden kodlar eşleşmez: "12" → "120"–"127" değil, "PS1" → "PS10"–"PS18" değil
 */

// Manifest'te yalnızca kod olarak gelen ayakta alanlar için okunur adlar
const AU_SECTION_ALIASES = {
  FRNTGA: "Front General Admission (Standing)",
  REARGA: "Rear General Admission (Standing)",
};

/** Seçicide gösterilecek ad: bilinen ayakta alanlar adıyla, diğerleri kodla */
export function getDisplayName(code) {
  if (!code) return code;
  return AU_SECTION_ALIASES[String(code).toUpperCase().trim()] || code;
}

/**
 * @param {string} pickSection - Quickpicks'ten gelen bölüm ("115A")
 * @param {string} targetSection - Kullanıcının aradığı bölüm ("115", "115A")
 * @returns {boolean}
 */
export function matchesSection(pickSection, targetSection) {
  if (!pickSection || !targetSection) return false;
  const pick = String(pickSection).toUpperCase().trim();
  const target = String(targetSection).toUpperCase().trim();
  if (pick === target) return true;
  if (pick.length > target.length && pick.startsWith(target)) {
    return !/[0-9]/.test(pick[target.length]);
  }
  return false;
}
