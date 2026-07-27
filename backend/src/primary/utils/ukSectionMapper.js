/**
 * ukSectionMapper.js
 *
 * Ticketmaster UK section code → display name alias eşleştirmeleri.
 * Quickpicks API'den gelen kısa section code'larını kullanıcı dostu
 * isimlere çevirir ve section matching sırasında her iki yönde de
 * (code → name, name → code) karşılaştırma yapılmasını sağlar.
 *
 * Kullanım alanları:
 *   - fetch-uk.js: Pick section'ını kullanıcı hedef section'ına karşı eşleştirme
 *   - fetchUKManifestSections.js: Section picker'da kullanıcı dostu isim gösterimi
 */

// ── Alias Dictionary ──────────────────────────────────────────────
// key: section code (BÜYÜK HARF), value: kullanıcı dostu display name
const UK_SECTION_ALIASES = {
  GA: "General Admission",
  GCNTH: "Gold Circle North",
  GCSTH: "Gold Circle South",
  GCSST: "Gold Circle South",
  GOLD: "Gold Circle",
  GC: "Gold Circle",
  MPITCH: "Main Pitch Standing",
  FPITCH: "Front Pitch",
  GENAD: "General Admission",
  GAEPIT: "East Pit",
  GAWPIT: "West Pit",
};

// ── Ters eşleştirme tablosu (display name → code dizisi) ──────────
// Bir display name birden fazla code'a karşılık gelebilir
// (Örn: "Gold Circle South" → ["GCSTH", "GCSST"])
const REVERSE_ALIASES = {};
for (const [code, displayName] of Object.entries(UK_SECTION_ALIASES)) {
  const key = displayName.toUpperCase();
  if (!REVERSE_ALIASES[key]) {
    REVERSE_ALIASES[key] = [];
  }
  REVERSE_ALIASES[key].push(code.toUpperCase());
}

/**
 * Verilen section code için kullanıcı dostu display name döndürür.
 * Alias map'te tanımlı değilse orijinal code'u döndürür.
 *
 * @param {string} code - Section code (Örn: "GA", "GCNTH")
 * @returns {string} - Display name (Örn: "General Admission", "Gold Circle North")
 */
export function getDisplayName(code) {
  if (!code) return code;
  const upper = String(code).toUpperCase().trim();
  return UK_SECTION_ALIASES[upper] || code;
}

/**
 * Bir pick'in section'ının kullanıcının hedef section'ı ile eşleşip
 * eşleşmediğini kontrol eder. Case-insensitive karşılaştırma yapar
 * ve alias'lar üzerinden çift yönlü eşleştirme destekler.
 *
 * Eşleştirme mantığı:
 *   1. Doğrudan eşleşme: pickSection === targetSection (case-insensitive)
 *   2. Code → Name: pickSection code'u, targetSection display name'ine eşit mi?
 *   3. Name → Code: targetSection display name'i, pickSection code'una eşit mi?
 *
 * @param {string} pickSection - API'den gelen pick section (Örn: "GA", "GCSTH")
 * @param {string} targetSection - Kullanıcının girdiği hedef section (Örn: "GA", "General Admission")
 * @returns {boolean}
 */
export function matchesSection(pickSection, targetSection) {
  if (!pickSection || !targetSection) return false;

  const pickUpper = String(pickSection).toUpperCase().trim();
  const targetUpper = String(targetSection).toUpperCase().trim();

  // 1. Doğrudan eşleşme (code === code veya name === name)
  if (pickUpper === targetUpper) return true;

  // 2. Pick code'unun display name'i ile target karşılaştır
  //    Örn: pick="GA" → displayName="GENERAL ADMISSION", target="General Admission"
  const pickDisplayName = UK_SECTION_ALIASES[pickUpper];
  if (pickDisplayName && pickDisplayName.toUpperCase() === targetUpper) {
    return true;
  }

  // 3. Target display name üzerinden ters eşleştirme
  //    Örn: target="General Admission" → codes=["GA"], pick="GA"
  const targetCodes = REVERSE_ALIASES[targetUpper];
  if (targetCodes && targetCodes.includes(pickUpper)) {
    return true;
  }

  // 4. Target bir code ise, onun display name'i pick'in display name'i ile eşleşiyor mu?
  //    Örn: target="GCSST", pick="GCSTH" — ikisi de "Gold Circle South"
  const targetDisplayName = UK_SECTION_ALIASES[targetUpper];
  if (
    targetDisplayName &&
    pickDisplayName &&
    targetDisplayName.toUpperCase() === pickDisplayName.toUpperCase()
  ) {
    return true;
  }

  return false;
}
