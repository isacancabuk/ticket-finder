import axios from "axios";

/* ======================================================================
 * Kıta Avrupası Ticketmaster manifest yardımcıları (DE, ES, NL, PL, BE, SE, CH, AT, DK, CZ, AE, FI)
 *
 * 1. getWithRetry: birincil availability manifest'i bot koruması (403), hız sınırı (429),
 *    5xx veya ağ hatasında bir kez daha dener.
 * 2. fetchPubapiSections: cookie gerektirmeyen pubapi fallback manifest'i. Section adları
 *    kat önekli gelir ("U-201", "E1-A1", "IS-ST") — hem yedek kaynak, hem de
 *    section → kat (level) bağı için kullanılır.
 *
 * Section'lara eklenen `category` / `isCategory` alanları ilan fiyatlandırma sihirbazı
 * içindir; Primary SectionPicker yalnızca code + name okur.
 * ====================================================================== */

const RETRY_DELAY_MS = 800;
const PUBAPI_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isRetryable(err) {
  const status = err?.response?.status;
  if (!status) return true; // ağ hatası / zaman aşımı
  return status === 403 || status === 429 || status >= 500;
}

/** axios.get + geçici hatalarda tek seferlik yeniden deneme */
export async function getWithRetry(url, headers, { timeout = 10000 } = {}) {
  try {
    return await axios.get(url, { headers, timeout });
  } catch (err) {
    if (!isRetryable(err)) throw err;
    await sleep(RETRY_DELAY_MS);
    return axios.get(url, { headers, timeout });
  }
}

/**
 * pubapi fallback manifest → [{ levelCode, suffix, name }]
 * @param {string} region - "DE", "ES", "NL", "PL", "BE", "SE", "CH"
 * @returns {Promise<Array<{levelCode: string, suffix: string, name: string}> | null>}
 */
export async function fetchPubapiSections(region, eventId) {
  try {
    const res = await axios.get(`https://pubapi.ticketmaster.com/sdk/static/manifest/v1/${region}-${eventId}`, {
      headers: PUBAPI_HEADERS,
      timeout: 10000,
    });
    const list = Array.isArray(res.data?.manifestSections) ? res.data.manifestSections : [];
    return list
      .map((ms) => {
        const name = String(ms.name || "");
        const dash = name.indexOf("-");
        if (dash <= 0 || dash === name.length - 1) return null;
        return { levelCode: name.slice(0, dash), suffix: name.slice(dash + 1), name };
      })
      .filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * Suffix → kat kodu haritası. Aynı suffix birden fazla katta geçiyorsa (örn. ES "Planta 0/1"
 * içinde "1") belirsizdir ve haritaya alınmaz.
 */
export function suffixLevelMap(fallback) {
  const map = new Map();
  const ambiguous = new Set();
  for (const s of fallback || []) {
    const key = s.suffix.toUpperCase();
    if (map.has(key) && map.get(key) !== s.levelCode) ambiguous.add(key);
    else map.set(key, s.levelCode);
  }
  ambiguous.forEach((k) => map.delete(k));
  return map;
}

/** levels dizisi → Map(code → name) */
export function levelNameMap(levels) {
  return new Map((Array.isArray(levels) ? levels : []).filter((l) => l.code && l.name).map((l) => [l.code, l.name]));
}

/**
 * Birincil section'lara kat bilgisini ekler (code + name aynen korunur).
 * @param {Array<{code, name}>} sections
 * @param {Map<string,string>} levelOf - suffix → levelCode
 * @param {Map<string,string>} levelNames - levelCode → levelName
 */
export function annotateCategories(sections, levelOf, levelNames) {
  return sections.map((s) => {
    if (s.category !== undefined) return s;
    const levelCode = levelOf.get(String(s.code).toUpperCase());
    return { ...s, category: levelCode ? levelNames.get(levelCode) || levelCode : null };
  });
}

/**
 * Birincil manifest tamamen erişilemezse fallback'ten section listesi kurar.
 * @param {"suffix"|"compound"} codeStyle - servisin birincil API'den döndürdüğü kod biçimi:
 *   "suffix"   → DE/ES/CH ("201", "A1"); aynı suffix birden fazla katta varsa compound kullanılır
 *   "compound" → NL/PL/BE/SE zenginleştirmesi ("1-101", "D-D1")
 */
export function sectionsFromFallback(fallback, codeStyle) {
  const levelOf = suffixLevelMap(fallback);
  const seen = new Set();
  const out = [];
  for (const s of fallback) {
    const unique = levelOf.has(s.suffix.toUpperCase());
    const code = codeStyle === "suffix" && unique ? s.suffix : s.name;
    if (seen.has(code.toUpperCase())) continue;
    seen.add(code.toUpperCase());
    out.push({ code, name: codeStyle === "suffix" ? code : `${s.levelCode} ${s.suffix}`, category: s.levelCode });
  }
  return out;
}

/**
 * DE / ES / CH / AT: birincil availability manifest (yeniden denemeli) + pubapi fallback.
 *   - Birincil başarılı → section'lar aynen, `category` fallback'teki kat önekinden
 *   - Birincil başarısız → fallback section'ları (kodlar birincil API ile aynı biçimde)
 *
 * @returns {Promise<{ ok: true, sections: Array } | { ok: false, err: Error }>}
 */
export async function fetchSuffixStyleManifest({ url, headers, region, eventId, logTag }) {
  const [primary, fallback] = await Promise.all([
    getWithRetry(url, headers).then(
      (res) => ({ ok: true, data: res.data }),
      (err) => ({ ok: false, err })
    ),
    fetchPubapiSections(region, eventId),
  ]);

  if (primary.ok) {
    const data = primary.data;
    if (!data || typeof data !== "object") {
      return { ok: false, err: new Error("Manifest response missing expected object structure") };
    }
    const rawItems =
      Array.isArray(data.sections) && data.sections.length > 0
        ? data.sections
        : Array.isArray(data.levels)
          ? data.levels
          : [];
    if (rawItems.length === 0) {
      return { ok: false, err: new Error("Manifest response missing sections and levels arrays") };
    }
    const sections = rawItems.filter((s) => s.code && s.name).map((s) => ({ code: s.code, name: s.name }));
    return { ok: true, sections: annotateCategories(sections, suffixLevelMap(fallback), levelNameMap(data.levels)) };
  }

  if (fallback && fallback.length > 0) {
    console.warn(
      `[${logTag}] Primary manifest failed (${primary.err?.response?.status || primary.err?.message}); using pubapi fallback`
    );
    return { ok: true, sections: sectionsFromFallback(fallback, "suffix") };
  }

  return { ok: false, err: primary.err };
}

/**
 * NL / PL / BE / SE (level + fallback zenginleştirmeli servisler): kat satırlarını kategori
 * olarak işaretler, "1-101" gibi önekli alt-section'lara katının adını ekler.
 */
export function annotateLevelEnriched(sections, levels) {
  const names = levelNameMap(levels);
  return sections.map((s) => {
    if (names.has(s.code)) return { ...s, category: names.get(s.code), isCategory: true };
    if (s.category !== undefined) return s;
    const dash = String(s.code).indexOf("-");
    const prefix = dash > 0 ? s.code.slice(0, dash) : null;
    return { ...s, category: prefix && names.has(prefix) ? names.get(prefix) : null };
  });
}

/**
 * Birincil manifest tamamen başarısız olduğunda pubapi fallback ile sonuç üretir
 * (NL / PL / BE / SE zenginleştirmesiyle aynı "1-101" kod biçimi). Fallback da yoksa null.
 */
export async function fallbackOnlyResult(region, eventId, logTag, err, sortFn) {
  const fallback = await fetchPubapiSections(region, eventId);
  if (!fallback || fallback.length === 0) return null;
  console.warn(`[${logTag}] Primary manifest failed (${err?.response?.status || err?.message}); using pubapi fallback`);
  return { success: true, sections: sortFn(sectionsFromFallback(fallback, "compound")) };
}

/**
 * AT / DK: kat + blok yapılı manifest. Birincil manifest blokları katsız (çoğu zaman eksik) verir;
 * cookie'siz pubapi manifest'i tüm "<kat>-<blok>" anahtarlarını verir ("E3-I", "1-102", "G-STP").
 * İkisi birleştirilip seçici listesi kat sırasıyla üretilir:
 *   { code: "<kat>", name: "<kat adı> (<allLabel>)", category, isCategory: true }  → katın tamamı
 *   { code: <blok kodu>, name: "<kat adı> · <blok adı>", category }               → tek blok
 *
 * codeStyle:
 *   "compound"     → blok kodu her zaman "<kat>-<blok>" (AT: blok harfleri katlar arasında tekrar eder)
 *   "uniqueSuffix" → blok yalnız bir katta geçiyorsa kısa kod ("102"), değilse "<kat>-<blok>" (DK, CZ, AE, FI)
 *
 * Birincil manifest önce cookie'siz istenir: süresi dolmuş cookie ile 403 {"response":"block"} dönüyor.
 *
 * @returns {Promise<{ ok: true, sections: Array } | { ok: false, err: Error }>}
 */
export async function fetchLevelBlockManifest({
  url,
  headers,
  cookieHeaders,
  region,
  eventId,
  logTag,
  codeStyle = "compound",
  allLabel = "tüm bloklar",
  blockLabel = (suffix) => suffix,
}) {
  const [primary, compounds] = await Promise.all([
    getWithRetry(url, headers)
      .catch(() => getWithRetry(url, cookieHeaders || headers))
      .then(
        (res) => ({ ok: true, data: res.data }),
        (err) => ({ ok: false, err })
      ),
    fetchPubapiSections(region, eventId),
  ]);

  const levels = primary.ok && Array.isArray(primary.data?.levels) ? primary.data.levels : [];
  const levelNames = levelNameMap(levels);
  const blockNames = new Map(
    (primary.ok && Array.isArray(primary.data?.sections) ? primary.data.sections : [])
      .filter((s) => s.code && s.name)
      .map((s) => [String(s.code).toUpperCase(), s.name])
  );

  if (!compounds || compounds.length === 0) {
    if (!primary.ok) return { ok: false, err: primary.err };
    // Kat-blok listesi alınamadı: en azından katların tamamı (ve varsa birincil bloklar) seçilebilsin
    console.warn(`[${logTag}] pubapi manifest alınamadı (eventId=${eventId}); yalnızca katlar listeleniyor`);
    const sections = levels
      .filter((l) => l.code && l.name)
      .map((l) => ({ code: l.code, name: `${l.name} (${allLabel})`, category: l.name, isCategory: true }));
    if (codeStyle === "uniqueSuffix") {
      for (const [code, name] of blockNames) sections.push({ code, name, category: null });
    }
    return { ok: true, sections };
  }

  const uniqueSuffix = suffixLevelMap(compounds);
  const levelOrder = [...levelNames.keys()];
  for (const s of compounds) if (!levelOrder.includes(s.levelCode)) levelOrder.push(s.levelCode);

  // Kısa kod bir kat koduyla aynıysa ("PE" hem PERMANTO katı hem PE-PE bölümü) kat-blok kodu kullanılır;
  // aksi halde seçicide iki satır aynı kodu taşır ve kat araması o bölümle karışır.
  const levelCodes = new Set(levelOrder.map((c) => String(c).toUpperCase()));

  const sections = [];
  for (const levelCode of levelOrder) {
    const levelName = levelNames.get(levelCode) || levelCode;
    const blocks = compounds.filter((s) => s.levelCode === levelCode);
    if (blocks.length === 0) continue;
    sections.push({ code: levelCode, name: `${levelName} (${allLabel})`, category: levelName, isCategory: true });
    for (const b of blocks) {
      const key = b.suffix.toUpperCase();
      const useShort = codeStyle === "uniqueSuffix" && uniqueSuffix.has(key) && !levelCodes.has(key);
      const code = useShort ? b.suffix : b.name;
      sections.push({ code, name: `${levelName} · ${blockNames.get(key) || blockLabel(b.suffix)}`, category: levelName });
    }
  }

  if (!primary.ok) {
    console.warn(
      `[${logTag}] Birincil manifest alınamadı (${primary.err?.response?.status || primary.err?.message}); kat/blok adları kodlardan üretildi`
    );
  }
  return { ok: true, sections };
}
