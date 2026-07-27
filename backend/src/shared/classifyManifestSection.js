/**
 * Classify and sort manifest sections intelligently for picker UI.
 * Works cross-domain (Germany, Spain, etc.) by considering both code and name semantics.
 *
 * Priority buckets (in display order):
 * 0. Floor/Standing/Special Premium Areas (Pista, Gold Circle, Standing, Floor, Pit, Stehplatz, etc.)
 * 1. Near-Floor Premium Areas (Business Balkon, Riser — floor'a yakın özel alanlar)
 * 2. Non-numeric codes (e.g., ET, GCL, GCR, Palco, Movilidad)
 * 3. Numeric/Sector Seating Sections
 * 4. Box, Club, VIP — Sector'lerden sonra gösterilir
 * 5. Loge ve Studio sections (en altta gösterilir)
 * 6. Unknown/Fallback Items
 */

/**
 * İsimden "prefix" grubunu çıkarır — aynı isimdeki section'ları bir arada tutar.
 * "Bloc A" → "bloc", "Balcon 1" → "balcon", "Tribune 3" → "tribune"
 * "Disabled zone A" → "disabled zone"
 *
 * Kural: Son kelimeyi (alfanümerik tanımlayıcı: A, B, 1, 2, L23) çıkar,
 * kalan kısmı prefix olarak döndür.
 */
function extractNamePrefix(name) {
  if (!name) return "";
  const trimmed = name.trim().toLowerCase();
  const lastSpaceIdx = trimmed.lastIndexOf(" ");
  if (lastSpaceIdx <= 0) return trimmed; // tek kelime → prefix kendisi
  return trimmed.substring(0, lastSpaceIdx).trim();
}

/**
 * İsimden sondaki sayısal kısmı çıkarır.
 * "Sector 215" → 215, "Bloc A" → NaN, "Balcon 3" → 3
 */
function extractTrailingNumber(name) {
  if (!name) return NaN;
  const m = name.match(/(\d+)\s*$/);
  return m ? parseInt(m[1], 10) : NaN;
}

/**
 * İsimden ilk sayısal kısmı çıkarır.
 * "Sector 508 B" → 508, "Sector 100" → 100, "Bloc A" → NaN
 */
function extractFirstNumber(name) {
  if (!name) return NaN;
  const m = name.match(/(\d+)/);
  return m ? parseInt(m[1], 10) : NaN;
}

/**
 * Classify a single section item into a priority bucket.
 * @param {object} item - { code: string, name: string }
 * @returns {number} - Priority value (lower = higher priority, appears first)
 */

export function classifySectionPriority(item) {
  if (!item || !item.code || !item.name) return 7;

  const codeLower = String(item.code).toLowerCase().trim();
  const nameLower = String(item.name).toLowerCase().trim();
  const combined = `${codeLower} ${nameLower}`;

  // Priority 6: Test/Trash/Unknown/Fallback items (ensure they go to the bottom)
  if (combined.includes("test")) {
    return 6;
  }

  // Priority 5: Loge, Studio, and Polish Loże sections — en altta gösterilir
  // Check this early so even if a code starts with V- (like Vloer/V-), if it contains loże/loze it falls back to the bottom
  if (
    combined.includes("loge") ||
    combined.includes("studio") ||
    combined.includes("loże") ||
    combined.includes("loze")
  ) {
    return 5;
  }

  // Direct code overrides for floor/standing/wheelchair areas to ensure they bubble to the top
  const isDirectFloorCode = [
    "gc", "rol", "s",
    "v-gc", "v-rol", "v-s", "v",
    "standing", "floor", "pista",
    "st", "st3", "fsx", "fsy"
  ].includes(codeLower);

  // Priority 0: Floor/Standing/Special Premium Areas
  // Keywords cover DE, ES, UK, NL, SE, etc. generic/local terms
  const floorKeywords = [
    "pista",
    "general",
    "standing",
    "standing floor",
    "floor",
    "pit",
    "pitch",
    "patio",
    "pcd",
    "admission",
    "gold circle",
    "golden circle",
    "goldc",
    "gasth",
    "ga ",
    "genad",
    "snake",
    "kiss",
    "square",
    "steh",
    "stehplatz",
    "innenraum",
    "parterre",
    "vloer",
    "staan",
    "rolstoel",
    "begeleider",
    "stå",
    "ståplats",
  ];

  // Exclude tribunes and sectors from floor standing (e.g. Poland V is Trybuna dolna, not Vloer floor)
  const isTribuneOrSektor = combined.includes("trybuna") || combined.includes("sektor");
  const isFloor = (isDirectFloorCode || floorKeywords.some((kw) => combined.includes(kw))) && !isTribuneOrSektor;

  if (isFloor) {
    return 0;
  }

  // Priority 1: Near-Floor Premium Areas
  // Stehplatz'ların hemen altında gösterilir (Business Balkon, Riser vb.)
  const nearFloorKeywords = ["business balkon", "riser"];
  if (nearFloorKeywords.some((kw) => combined.includes(kw))) {
    return 1;
  }

  // Priority 4: Box, Club, VIP — Sector'lerden sonra gösterilir
  // But exclude pure numeric codes/names to keep those in seating section bucket
  const specialKeywords = ["box", "club", "vip"];
  const hasSpecialKeyword = specialKeywords.some((kw) => combined.includes(kw));
  const isNumericOnly = /^\d+$/.test(codeLower);
  if (hasSpecialKeyword && !isNumericOnly) {
    return 4;
  }

  // Priority 3 (early): İsmi "Sector" ile başlayan section'lar — kodu
  // non-numeric olsa bile (508B, H4, Z8 vb.) diğer Sector'lerle birlikte
  // sıralanmalı. Bu ES gibi domain'lerde Sector 508 B'nin Sector 100'den
  // önce çıkmasını engeller.
  if (nameLower.startsWith("sector")) {
    return 3;
  }

  // Priority 2: Non-numeric codes (e.g., ET, GCL, GCR, ST*, L*)
  // These are typically special or premium sections
  if (!/^\d+$/.test(codeLower)) {
    return 2;
  }

  // Priority 3: Numeric seating sections
  if (/^\d+$/.test(codeLower)) {
    return 3;
  }

  // Priority 6: Unknown/fallback
  return 6;
}

/**
 * Sort manifest sections by priority and secondary criteria.
 * @param {Array<{code: string, name: string}>} sections
 * @returns {Array<{code: string, name: string}>} - Sorted copy
 */
export function sortManifestSections(sections) {
  if (!Array.isArray(sections)) return [];

  // Create array with priority info for sorting
  const withPriority = sections.map((item) => ({
    ...item,
    priority: classifySectionPriority(item),
  }));

  // Sort by priority, then by secondary criteria within priority group
  withPriority.sort((a, b) => {
    // First: compare by priority
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }

    // Within same priority:
    const priorityGroup = a.priority;

    // Numeric/Sector/Box codes: sort by number in name first (most reliable),
    // then fall back to code-based numeric sort.
    // Name-based is primary because code formats vary wildly:
    //   "Sector 505" → code "7I" (parseInt=7, wrong!), name number=505 (correct!)
    //   "Sector 100" → code "100" (parseInt=100), name number=100
    //   "Sector 508 B" → code "508B" (parseInt=508), name number=508
    if (priorityGroup === 3 || priorityGroup === 4) {
      // Primary: name-based number sort (handles all code formats correctly)
      const nameNumA = extractFirstNumber(a.name);
      const nameNumB = extractFirstNumber(b.name);
      if (!isNaN(nameNumA) && !isNaN(nameNumB)) {
        return nameNumA - nameNumB;
      }

      // Fallback: code-based numeric sort (for items without numbers in name)
      const numA = parseInt(a.code, 10);
      const numB = parseInt(b.code, 10);
      if (!isNaN(numA) && !isNaN(numB)) {
        return numA - numB;
      }
    }

    // Non-numeric codes: aynı isim grubundaki section'ları bir arada tut.
    // "Bloc A", "Bloc B" → prefix "bloc" | "Balcon 1" → prefix "balcon"
    // Böylece Bloc'ların arasına Balcon, Tribune, Disabled giremez.
    if (priorityGroup === 2 || priorityGroup === 5) {
      const prefixA = extractNamePrefix(a.name);
      const prefixB = extractNamePrefix(b.name);
      if (prefixA !== prefixB) {
        return prefixA.localeCompare(prefixB);
      }

      // Aynı prefix grubunda → isimdeki sondaki sayıya göre sırala
      // "Sector 200", "Sector 201", "Sector 215" → 200, 201, 215
      const numA = extractTrailingNumber(a.name);
      const numB = extractTrailingNumber(b.name);
      if (!isNaN(numA) && !isNaN(numB)) {
        return numA - numB;
      }
    }

    // Everything else: sort alphabetically by code
    return String(a.code).localeCompare(String(b.code));
  });

  // Strip priority info before returning
  return withPriority.map(({ priority, ...rest }) => rest);
}
