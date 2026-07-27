/**
 * mxSectionMapper.js
 *
 * Ticketmaster MX section code → display name alias eşleştirmeleri.
 * Quickpicks API'den gelen kısa section code'larını kullanıcı dostu
 * isimlere çevirir ve section matching sırasında her iki yönde de
 * (code → name, name → code) karşılaştırma yapılmasını sağlar.
 *
 * Kullanım alanları:
 *   - fetch-mx.js: Pick section'ını kullanıcı hedef section'ına karşı eşleştirme
 *   - fetchMXManifestSections.js: Section picker'da kullanıcı dostu isim gösterimi
 */

// ── Alias Dictionary ──────────────────────────────────────────────
// key: section code (BÜYÜK HARF), value: kullanıcı dostu display name
const MX_SECTION_ALIASES = {
  // GA / Standing alanlar
  CANGRA: "Cancha General",
  NTEGRA: "Norte General",
  PITDER: "Pit Derecho",
  PITIZQ: "Pit Izquierdo",
  "VIP-A": "VIP Zona A",
  "VIP-B": "VIP Zona B",
  "GRAL-A": "General A",
  "GRAL-B": "General B",
  "GRAL-C": "General C",
  // Patio bölgeleri
  PCD: "Patio Central Derecho",
  // Gold Circle (varsa ileride eklenecek)
  GOLDER: "Gold Circle Derecho",
  GOLIZQ: "Gold Circle Izquierdo",
};

// ── Ters eşleştirme tablosu (display name → code dizisi) ──────────
// Bir display name birden fazla code'a karşılık gelebilir
const REVERSE_ALIASES = {};
for (const [code, displayName] of Object.entries(MX_SECTION_ALIASES)) {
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
 * @param {string} code - Section code (Örn: "CANGRA", "PITDER")
 * @returns {string} - Display name (Örn: "Cancha General", "Pit Derecho")
 */
export function getDisplayName(code) {
  if (!code) return code;
  const upper = String(code).toUpperCase().trim();
  return MX_SECTION_ALIASES[upper] || code;
}

/**
 * Bir pick'in section'ının kullanıcının hedef section'ı ile eşleşip
 * eşleşmediğini kontrol eder. Case-insensitive karşılaştırma yapar
 * ve alias'lar üzerinden çift yönlü eşleştirme destekler.
 *
 * Eşleştirme mantığı:
 *   1. Doğrudan eşleşme: pickSection === targetSection (case-insensitive)
 *   2. Prefix eşleştirme: pick section, target ile başlıyorsa eşleşir
 *      Örn: target="D 32" → pick="D 32U" eşleşir (tek yönlü)
 *      Örn: target="D 32U" → pick="D 32" eşleşMEZ
 *   3. Code → Name: pickSection code'u, targetSection display name'ine eşit mi?
 *   4. Name → Code: targetSection display name'i, pickSection code'una eşit mi?
 *   5. Aynı display name paylaşıyorlar mı?
 *
 * @param {string} pickSection - API'den gelen pick section (Örn: "CANGRA", "D 32U")
 * @param {string} targetSection - Kullanıcının girdiği hedef section (Örn: "Cancha General", "D 32")
 * @returns {boolean}
 */
export function matchesSection(pickSection, targetSection) {
  if (!pickSection || !targetSection) return false;

  const pickUpper = String(pickSection).toUpperCase().trim();
  const targetUpper = String(targetSection).toUpperCase().trim();

  // 1. Doğrudan eşleşme (code === code veya name === name)
  if (pickUpper === targetUpper) return true;

  // 2. Prefix eşleştirme: pick section, target ile başlıyorsa eşleşir
  //    "D 32" → "D 32U" eşleşir (pick target ile başlar)
  //    "D 32U" → "D 32" eşleşMEZ (pick target ile başlamaz)
  if (pickUpper.startsWith(targetUpper) && pickUpper.length > targetUpper.length) {
    return true;
  }

  // 3. Pick code'unun display name'i ile target karşılaştır
  const pickDisplayName = MX_SECTION_ALIASES[pickUpper];
  if (pickDisplayName && pickDisplayName.toUpperCase() === targetUpper) {
    return true;
  }

  // 4. Target display name üzerinden ters eşleştirme
  const targetCodes = REVERSE_ALIASES[targetUpper];
  if (targetCodes && targetCodes.includes(pickUpper)) {
    return true;
  }

  // 5. Target bir code ise, onun display name'i pick'in display name'i ile eşleşiyor mu?
  const targetDisplayName = MX_SECTION_ALIASES[targetUpper];
  if (
    targetDisplayName &&
    pickDisplayName &&
    targetDisplayName.toUpperCase() === pickDisplayName.toUpperCase()
  ) {
    return true;
  }

  return false;
}
