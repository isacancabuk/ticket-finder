/**
 * Floor kategorisini isimden bulma (docs/event-prep/README.md §5.1.3d).
 * Bulunamazsa kullanıcı kategoriler bölümünde elle işaretler.
 */
export const FLOOR_KEYWORDS = [
  "floor",
  "pitch",
  "field",
  "innenraum",
  "stehplatz",
  "golden circle",
  "standing",
  "standplaats",
  "staanplaats",
  "parterre",
  "pelouse",
  "fosso",
  "pista",
  "general admission",
  "ga", // sadece tek kelime olarak ("GA", "GA Floor"); "Gallery" eşleşmez
];

const PATTERNS = FLOOR_KEYWORDS.map(
  (k) => new RegExp(`(^|[^\\p{L}\\p{N}])${k.replace(/ /g, "\\s+")}($|[^\\p{L}\\p{N}])`, "iu"),
);

/** @param {string} categoryName */
export function isFloorCategory(categoryName) {
  const name = String(categoryName || "");
  return PATTERNS.some((re) => re.test(name));
}
