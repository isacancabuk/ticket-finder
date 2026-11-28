import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { isAccessiblePick } from "../utils/accessiblePick.js";
import { getTmCookie } from "../utils/tmCookieStore.js";
import { reportTmBlock, reportTmSuccess } from "../utils/tmCookieHarvester.js";

/* ======================================================================
 * Ticketmaster quickpicks fetcher'ı (MX ve AU ortak; fetch-mx.js'ten taşındı, davranış aynı).
 *
 * Her site bir yapılandırma nesnesiyle çağrılır:
 *   {
 *     domain: "MX",                         // cookie anahtarı + harvester raporu
 *     tag: "SCRAPER-MX",                    // log öneki
 *     host: "www.ticketmaster.com.mx",      // quickpicks host'u
 *     origin: "https://www.ticketmaster.com.mx",
 *     manifestUrl: (eventId) => "...",      // GA (floor) bayraklı static manifest
 *     matchesSection: (pickSection, target) => boolean,
 *     currency: "MXN",                      // yalnızca log
 *   }
 * Floor-only sorguda qty=1 + erken çıkış; oturmalı sorguda qty=minSeats ve tüm sayfalar taranır.
 * ====================================================================== */

/** Site cookie'si her istekte güncel okunur (PrimaryCookies.env hot-reload) */
function siteHeaders(site) {
  return {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    Accept: "application/json, text/plain, */*",
    Referer: `${site.origin}/`,
    Origin: site.origin,
    Cookie: getTmCookie(site.domain),
  };
}

// ── Pagination sabitleri ──────────────────────────────────────
const PAGE_SIZE = 20;
const MAX_PAGES = 50;       // Güvenlik sınırı → max ~1000 bilet taranır
const BASE_DELAY_MS = 30000;
const JITTER_MS = 10000;

/**
 * Quickpicks URL'sini oluşturur (pagination destekli).
 * qty parametresi çağrı anında belirlenir.
 *
 * @param {string} eventId
 * @param {number} qty
 * @param {number} offset
 * @returns {string}
 */
function buildQuickpicksUrl(site, eventId, qty, offset) {
  const params = new URLSearchParams({
    sort: "price",
    offset: String(offset),
    qty: String(qty),
    defaultToOne: "true",
    primary: "true",
    resale: "true",
  });
  return `https://${site.host}/api/quickpicks/${eventId}/list?${params}`;
}

/**
 * Static manifest'ten manifestSections dizisini çeker.
 * Her section'ın ga (floor) bayrağını içerir.
 *
 * @param {object} site
 * @param {string} eventId
 * @returns {Promise<Map<string, boolean>>} - Section code (uppercase) → isFloor
 */
async function fetchManifestFloorMap(site, eventId) {
  const floorMap = new Map();
  try {
    const url = site.manifestUrl(eventId);
    const res = await axios.get(url, { headers: siteHeaders(site), timeout: 10000 });
    const sections = res.data?.manifestSections;
    if (Array.isArray(sections)) {
      for (const s of sections) {
        if (s.name) {
          floorMap.set(s.name.toUpperCase(), s.ga === true);
        }
      }
    }
    console.log(
      `[${site.tag}] 📋 Manifest yüklendi — ${floorMap.size} section, ${[...floorMap.values()].filter(Boolean).length} floor (GA)`,
    );
  } catch (err) {
    console.warn(
      `[${site.tag}] ⚠️ Manifest yüklenemedi — tüm section'lar seating olarak değerlendirilecek: ${err.message}`,
    );
  }
  return floorMap;
}

/**
 * Ticketmaster MX quickpicks API üzerinden bilet müsaitlik kontrolü yapar.
 *
 * Multi-section tek fetch stratejisi (UK ile aynı pattern):
 * - Tüm hedef section'lar tek bir pagination döngüsünde taranır
 * - Her section için en ucuz fiyat ayrı ayrı takip edilir
 *
 * Floor (GA) vs Seating ayrımı:
 * - Floor-only query: qty=1, ilk eşleşmede erken çıkış
 * - Seating query (en az bir non-GA section): qty=minSeats, tüm sayfalarda en ucuzu tara
 *
 * Section eşleştirme:
 * - Case-insensitive
 * - Alias-aware (mxSectionMapper üzerinden çift yönlü eşleştirme)
 *
 * Sonuç değerlendirme:
 * - Birden fazla section bulunduysa → en ucuz section(lar) döndürülür
 * - Aynı fiyattaki section'lar birleştirilir
 * - Tek section bulunduysa → sadece o döndürülür
 *
 * @param {object} opts
 * @param {string} opts.eventId - Alfanümerik event ID
 * @param {string[]|null} opts.sectionsToCheck - Hedef section code'ları dizisi (null = broad mode)
 * @param {number} opts.minSeats - Minimum yan yana koltuk sayısı
 * @param {number|null} opts.maxPrice - Bilet başına tavan fiyat, cents cinsinden (null = sınırsız)
 * @returns {Promise<object>}
 */
export async function fetchQuickpicks(site, { eventId, sectionsToCheck = null, minSeats = 1, maxPrice }) {
  const start = Date.now();

  // ── Broad mode kontrolü ─────────────────────────────────────
  const isBroadMode = !sectionsToCheck || sectionsToCheck.length === 0;

  // ── Manifest'ten floor (GA) haritasını çek ──────────────────
  const floorMap = await fetchManifestFloorMap(site, eventId);

  // ── Floor-only query tespiti ────────────────────────────────
  // Tüm hedef section'ların GA olup olmadığını kontrol et
  let isFloorOnly = false;
  if (!isBroadMode) {
    isFloorOnly = sectionsToCheck.every((sec) => {
      const upper = sec.toUpperCase();
      // floorMap'te varsa bayrağını kullan, yoksa seating varsay
      return floorMap.has(upper) ? floorMap.get(upper) : false;
    });
  }

  // ── qty belirleme ───────────────────────────────────────────
  // Floor-only → qty=1 (consecutive seat kontrolü gereksiz)
  // Seating veya mixed → qty=minSeats
  const qty = isFloorOnly ? 1 : (minSeats || 1);

  // ── Section bazında fiyat takip state'i ─────────────────────
  const sectionPrices = {};
  if (!isBroadMode) {
    for (const sec of sectionsToCheck) {
      sectionPrices[sec.toUpperCase()] = null;
    }
  }

  // ── Broad mode fiyat ve bölüm takibi ───────────────────────
  let broadCheapestPrice = null;
  const broadCheapestSections = new Set();

  // ── Genel birikim state'i ───────────────────────────────────
  const seenIds = new Set();
  let accessibleSkipped = 0;
  let totalFromApi = null;
  let offset = 0;
  let firstPageValidated = false;

  const sectionsLabel = isBroadMode
    ? "BROAD"
    : sectionsToCheck.join(", ");

  const modeLabel = isBroadMode ? "broad" : (isFloorOnly ? "floor-only" : "seating");

  console.log(
    `[${site.tag}] 🔍 Tarama başlıyor — sections=[${sectionsLabel}], mode=${modeLabel}, qty=${qty}, maxPrice=${maxPrice ?? "sınırsız"}`,
  );

  for (let page = 0; page < MAX_PAGES; page++) {
    // ── Sayfalar arası gecikme (ilk sayfa hariç) ──────────────
    if (page > 0) {
      const delay = BASE_DELAY_MS + Math.floor(Math.random() * JITTER_MS);
      await new Promise((r) => setTimeout(r, delay));
    }

    const url = buildQuickpicksUrl(site, eventId, qty, offset);
    let data;

    try {
      const res = await axios.get(url, {
        headers: siteHeaders(site),
        timeout: 10000,
      });
      data = res.data;
    } catch (err) {
      // ── Kısmi başarı: akış ortasında hata yönetimi ──────────
      if (!firstPageValidated) {
        const latencyMs = Date.now() - start;
        const normalized = normalizeError(err);
        if (normalized.httpStatus === 403 || normalized.category === "BLOCK") {
          await reportTmBlock(site.domain, `quickpicks ${normalized.httpStatus ?? "block"}`);
        }
        console.error(
          `[${site.tag}] ❌ İlk sayfa başarısız — category=${normalized.category}, message="${normalized.message}"`,
        );
        return {
          success: false,
          errorMessage: `${normalized.category}: ${normalized.message}`,
          errorCategory: normalized.category,
          httpStatus: normalized.httpStatus,
          responseBody: normalized.responseBody,
          retryable: normalized.retryable,
          latencyMs,
        };
      }

      console.warn(
        `[${site.tag}] ⚠️ Sayfa ${page} engellendi (offset=${offset}), önceki ${seenIds.size} pick ile değerlendiriliyor`,
      );
      break;
    }

    // ── İlk sayfa yapısal doğrulama ───────────────────────────
    if (!firstPageValidated) {
      if (!data || typeof data !== "object" || !Array.isArray(data.picks)) {
        const latencyMs = Date.now() - start;
        const bodySnippet =
          typeof data === "string"
            ? data.slice(0, 500)
            : JSON.stringify(data).slice(0, 500);

        console.error(
          `[${site.tag}] ❌ Yapısal hata — 'picks' dizisi bulunamadı`,
        );
        return {
          success: false,
          errorMessage:
            "PARSING_ERROR: response missing expected 'picks' array",
          errorCategory: "PARSING_ERROR",
          httpStatus: 200,
          responseBody: bodySnippet,
          retryable: false,
          latencyMs,
        };
      }
      totalFromApi = typeof data.total === "number" ? data.total : null;
      firstPageValidated = true;
      reportTmSuccess(site.domain);
    }

    // ── picks + promoted birleştirme (deduplicate) ────────────
    const pagePicks = [
      ...(Array.isArray(data.picks) ? data.picks : []),
      ...(Array.isArray(data.promoted) ? data.promoted : []),
    ];

    // Durdurma koşulu 1: boş sayfa
    if (pagePicks.length === 0) {
      console.log(`[${site.tag}] 📭 Sayfa ${page} boş — döngü sonlandırılıyor`);
      break;
    }

    let newCount = 0;
    let pageMatchCount = 0;

    for (const pick of pagePicks) {
      // Benzersiz ID: pick.id > resaleListingId > composite key
      const id =
        pick.id ||
        pick.resaleListingId ||
        `${pick.section}-${pick.row}-${pick.seatFrom}`;

      if (seenIds.has(id)) continue;
      seenIds.add(id);
      newCount++;

      // Erişilebilir (tekerlekli sandalye / refakatçi) kontenjanı normal akıştan alınamaz → atla
      if (isAccessiblePick(pick)) {
        accessibleSkipped++;
        continue;
      }

      // ── Pick fiyat kontrolü ─────────────────────────────────
      const rawPrice = pick.originalPrice;
      if (rawPrice == null) continue;
      const priceCents = Math.round(rawPrice * 100);

      if (isBroadMode) {
        // Broad mode: herhangi bir section'dan en ucuzu takip et
        if (broadCheapestPrice === null || priceCents < broadCheapestPrice) {
          broadCheapestPrice = priceCents;
          broadCheapestSections.clear();
          if (pick.section) broadCheapestSections.add(pick.section);
        } else if (priceCents === broadCheapestPrice) {
          if (pick.section) broadCheapestSections.add(pick.section);
        }
        pageMatchCount++;
      } else {
        // ── Multi-section mode: alias-aware eşleştirme ────────
        if (!pick.section) continue;

        for (const targetSec of sectionsToCheck) {
          if (!site.matchesSection(pick.section, targetSec)) continue;

          const key = targetSec.toUpperCase();
          if (sectionPrices[key] === null || priceCents < sectionPrices[key]) {
            sectionPrices[key] = priceCents;
            console.log(
              `[${site.tag}] 🎯 Section eşleşmesi: ${pick.section} → ${targetSec} — ${rawPrice} ${site.currency} (${priceCents} cents)`,
            );
          }
          pageMatchCount++;
          break; // Bir pick sadece bir hedef section ile eşleşir
        }
      }
    }

    console.log(
      `[${site.tag}] 📄 Sayfa ${page} — offset=${offset}, yeni pick=${newCount}, eşleşme=${pageMatchCount}, toplam=${seenIds.size}`,
    );

    // ── Erken çıkış mantığı ───────────────────────────────────
    if (!isBroadMode && isFloorOnly) {
      // Floor-only: tüm hedef section'lar bulunduğunda erken çıkış
      const allFound = sectionsToCheck.every(
        (sec) => sectionPrices[sec.toUpperCase()] !== null,
      );
      if (allFound) {
        console.log(
          `[${site.tag}] ⚡ Erken çıkış — tüm floor section'lar bulundu`,
        );
        break;
      }
    }
    // Seating mode'da erken çıkış YOK — en ucuzu bulmak için tüm sayfalar taranır

    // Broad mode'da eşleşme bulduysa çık
    if (isBroadMode && broadCheapestPrice !== null) {
      console.log(
        `[${site.tag}] ⚡ Erken çıkış — broad mode eşleşme bulundu`,
      );
      break;
    }

    // Durdurma koşulu 2: tüm kayıtlar yinelenmiş
    if (newCount === 0) {
      console.log(
        `[${site.tag}] 🔄 Sayfa ${page} tamamen yineleme — döngü sonlandırılıyor`,
      );
      break;
    }

    // Durdurma koşulu 3: toplam sayıya ulaşıldı
    if (totalFromApi != null && seenIds.size >= totalFromApi) {
      console.log(
        `[${site.tag}] 🏁 Toplam bilet sayısına ulaşıldı (${totalFromApi}) — döngü sonlandırılıyor`,
      );
      break;
    }

    offset += PAGE_SIZE;
  }

  const latencyMs = Date.now() - start;

  // ── Sonuç değerlendirmesi ───────────────────────────────────
  const placesCount = totalFromApi != null ? totalFromApi : seenIds.size;

  if (isBroadMode) {
    // Broad mode sonuç
    let isAvailable = false;
    let foundPrice = null;
    let priceExceeded = false;

    if (broadCheapestPrice !== null) {
      foundPrice = broadCheapestPrice;
      if (!maxPrice || broadCheapestPrice <= maxPrice) {
        isAvailable = true;
      } else {
        priceExceeded = true;
      }
    }

    console.log(
      `[${site.tag}] ✅ Sonuç (broad) — isAvailable=${isAvailable}, foundPrice=${foundPrice}, priceExceeded=${priceExceeded}, placesCount=${placesCount}, erişilebilir atlanan=${accessibleSkipped}`,
    );

    return {
      success: true,
      isAvailable,
      foundPrice,
      priceExceeded,
      foundSections: Array.from(broadCheapestSections),
      placesCount,
      eventName: null,
      latencyMs,
    };
  }

  // ── Multi-section sonuç değerlendirmesi ─────────────────────
  const foundEntries = [];
  for (const [secKey, price] of Object.entries(sectionPrices)) {
    if (price !== null) {
      foundEntries.push({ section: secKey, price });
    }
  }

  if (foundEntries.length === 0) {
    console.log(
      `[${site.tag}] ❌ Sonuç — hiçbir hedef section bulunamadı, placesCount=${placesCount}, erişilebilir atlanan=${accessibleSkipped}`,
    );
    return {
      success: true,
      isAvailable: false,
      foundPrice: null,
      priceExceeded: false,
      foundSections: [],
      placesCount,
      eventName: null,
      latencyMs,
    };
  }

  // En düşük fiyatı bul
  const lowestPrice = Math.min(...foundEntries.map((e) => e.price));

  // maxPrice kontrolü
  let isAvailable = false;
  let priceExceeded = false;

  if (!maxPrice || lowestPrice <= maxPrice) {
    isAvailable = true;
  } else {
    priceExceeded = true;
  }

  // foundSections belirle: en ucuz fiyattaki section'ları seç
  const cheapestSections = foundEntries
    .filter((e) => e.price === lowestPrice)
    .map((e) => {
      // Orijinal kullanıcı girişindeki case'i koru
      const original = sectionsToCheck.find(
        (s) => s.toUpperCase() === e.section,
      );
      return original || e.section;
    });

  console.log(
    `[${site.tag}] ✅ Sonuç — isAvailable=${isAvailable}, foundPrice=${lowestPrice}, priceExceeded=${priceExceeded}, ` +
    `sections=[${cheapestSections.join(", ")}], placesCount=${placesCount}, erişilebilir atlanan=${accessibleSkipped}`,
  );

  return {
    success: true,
    isAvailable,
    foundPrice: lowestPrice,
    priceExceeded,
    foundSections: cheapestSections,
    placesCount,
    eventName: null,
    latencyMs,
  };
}
