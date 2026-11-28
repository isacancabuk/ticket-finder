import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { isAccessiblePick } from "../utils/accessiblePick.js";
import { matchesSection, getDisplayName } from "../utils/ukSectionMapper.js";
import { getTmCookie } from "../utils/tmCookieStore.js";
import { reportTmBlock, reportTmSuccess } from "../utils/tmCookieHarvester.js";

if (!getTmCookie("UK")) {
  console.warn(
    "[SCRAPER-UK] UYARI: TM_UK_COOKIE PrimaryCookies.env içinde tanımlı değil — UK istekleri başarısız olacak.",
  );
}

const headersUK = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.ticketmaster.co.uk/",
  Origin: "https://www.ticketmaster.co.uk",
  get Cookie() {
    return getTmCookie("UK");
  },
};

// ── Pagination sabitleri ──────────────────────────────────────
const PAGE_SIZE = 20;
const MAX_PAGES = 50;      // Güvenlik sınırı → max ~1000 bilet taranır
const BASE_DELAY_MS = 20000;
const JITTER_MS = 10000;

/**
 * Quickpicks URL'sini oluşturur (pagination destekli).
 * Primary sorguları için qty DAİMA 1'dir; yalnızca listing pricing 2 / 4 gönderir
 * (backend-scheduler.md §14).
 *
 * @param {string} eventId
 * @param {number} offset
 * @param {number} [qty=1]
 * @returns {string}
 */
function buildQuickpicksUrl(eventId, offset, qty = 1) {
  const params = new URLSearchParams({
    sort: "best",
    offset: String(offset),
    qty: String(qty),
    defaultToOne: "true",
    promoted: "primary",
    primary: "true",
    resale: "true",
  });
  return `https://www.ticketmaster.co.uk/api/quickpicks/${eventId}/list?${params}`;
}

/**
 * Ticketmaster UK quickpicks API üzerinden bilet müsaitlik kontrolü yapar.
 *
 * Multi-section tek fetch stratejisi:
 * - Tüm hedef section'lar tek bir pagination döngüsünde taranır
 * - Her section için en ucuz fiyat ayrı ayrı takip edilir
 * - Tüm section'lar bulunduğunda erken çıkış yapılır
 *
 * Section eşleştirme:
 * - Case-insensitive
 * - Alias-aware (ukSectionMapper üzerinden çift yönlü eşleştirme)
 *
 * Sonuç değerlendirme:
 * - Birden fazla section bulunduysa → en ucuz section(lar) döndürülür
 * - Aynı fiyattaki section'lar birleştirilir (Örn: "GA, GCNTH")
 * - Tek section bulunduysa → sadece o döndürülür
 *
 * Primary sorgularında qty her zaman 1'dir — minSeats post-fetch validasyonu yapılmaz.
 *
 * @param {object} opts
 * @param {string} opts.eventId - Alfanümerik event ID
 * @param {string[]|null} opts.sectionsToCheck - Hedef section code'ları dizisi (null = broad mode)
 * @param {number|null} opts.maxPrice - Bilet başına tavan fiyat, cents cinsinden (null = sınırsız)
 * @param {number} [opts.qty=1] - Yalnızca listing pricing için (2 / 4); Primary sorguları göndermez
 * @returns {Promise<object>} - isAvailable, foundPrice, priceExceeded, foundSections, placesCount
 */
export async function fetchUK({ eventId, sectionsToCheck = null, maxPrice, qty = 1 }) {
  const start = Date.now();

  // ── Broad mode kontrolü ─────────────────────────────────────
  const isBroadMode = !sectionsToCheck || sectionsToCheck.length === 0;

  // ── Section bazında fiyat takip state'i ─────────────────────
  // key: section code (uppercase), value: en ucuz fiyat (cents) veya null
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

  console.log(
    `[SCRAPER-UK] 🔍 Tarama başlıyor — sections=[${sectionsLabel}], maxPrice=${maxPrice ?? "sınırsız"}`,
  );

  for (let page = 0; page < MAX_PAGES; page++) {
    // ── Sayfalar arası gecikme (ilk sayfa hariç) ──────────────
    if (page > 0) {
      const delay = BASE_DELAY_MS + Math.floor(Math.random() * JITTER_MS);
      await new Promise((r) => setTimeout(r, delay));
    }

    const url = buildQuickpicksUrl(eventId, offset, qty);
    let data;

    try {
      const res = await axios.get(url, {
        headers: headersUK,
        timeout: 10000,
      });
      data = res.data;
    } catch (err) {
      // ── Kısmi başarı: akış ortasında hata yönetimi ──────────
      if (!firstPageValidated) {
        // İlk sayfa başarısız → tam hata döndür
        const latencyMs = Date.now() - start;
        const normalized = normalizeError(err);
        if (normalized.httpStatus === 403 || normalized.category === "BLOCK") {
          await reportTmBlock("UK", `quickpicks ${normalized.httpStatus ?? "block"}`);
        }
        console.error(
          `[SCRAPER-UK] ❌ İlk sayfa başarısız — category=${normalized.category}, message="${normalized.message}"`,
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

      // Önceki sayfalardan veri var → kır ve değerlendir
      console.warn(
        `[SCRAPER-UK] ⚠️ Sayfa ${page} engellendi (offset=${offset}), önceki ${seenIds.size} pick ile değerlendiriliyor`,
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
          `[SCRAPER-UK] ❌ Yapısal hata — 'picks' dizisi bulunamadı`,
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
      reportTmSuccess("UK");
    }

    // ── picks + promoted birleştirme (deduplicate) ────────────
    const pagePicks = [
      ...(Array.isArray(data.picks) ? data.picks : []),
      ...(Array.isArray(data.promoted) ? data.promoted : []),
    ];

    // Durdurma koşulu 1: boş sayfa
    if (pagePicks.length === 0) {
      console.log(`[SCRAPER-UK] 📭 Sayfa ${page} boş — döngü sonlandırılıyor`);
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
          if (!matchesSection(pick.section, targetSec)) continue;

          const key = targetSec.toUpperCase();
          if (sectionPrices[key] === null || priceCents < sectionPrices[key]) {
            sectionPrices[key] = priceCents;
            console.log(
              `[SCRAPER-UK] 🎯 Section eşleşmesi: ${pick.section} → ${targetSec} — £${rawPrice} (${priceCents} cents)`,
            );
          }
          pageMatchCount++;
          break; // Bir pick sadece bir hedef section ile eşleşir
        }
      }
    }

    console.log(
      `[SCRAPER-UK] 📄 Sayfa ${page} — offset=${offset}, yeni pick=${newCount}, eşleşme=${pageMatchCount}, toplam=${seenIds.size}`,
    );

    // ── Erken çıkış: tüm hedef section'lar bulundu ───────────
    if (!isBroadMode) {
      const allFound = sectionsToCheck.every(
        (sec) => sectionPrices[sec.toUpperCase()] !== null,
      );
      if (allFound) {
        console.log(
          `[SCRAPER-UK] ⚡ Erken çıkış — tüm hedef section'lar bulundu`,
        );
        break;
      }
    }

    // Broad mode'da eşleşme bulduysa çık
    if (isBroadMode && broadCheapestPrice !== null) {
      console.log(
        `[SCRAPER-UK] ⚡ Erken çıkış — broad mode eşleşme bulundu`,
      );
      break;
    }

    // Durdurma koşulu 2: tüm kayıtlar yinelenmiş → sunucu sonuçları geri dönüştürüyor
    if (newCount === 0) {
      console.log(
        `[SCRAPER-UK] 🔄 Sayfa ${page} tamamen yineleme — döngü sonlandırılıyor`,
      );
      break;
    }

    // Durdurma koşulu 3: toplam sayıya ulaşıldı
    if (totalFromApi != null && seenIds.size >= totalFromApi) {
      console.log(
        `[SCRAPER-UK] 🏁 Toplam bilet sayısına ulaşıldı (${totalFromApi}) — döngü sonlandırılıyor`,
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
      `[SCRAPER-UK] ✅ Sonuç (broad) — isAvailable=${isAvailable}, foundPrice=${foundPrice}, priceExceeded=${priceExceeded}, placesCount=${placesCount}, erişilebilir atlanan=${accessibleSkipped}`,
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
  // Bulunan section'ları ve fiyatlarını topla
  const foundEntries = [];
  for (const [secKey, price] of Object.entries(sectionPrices)) {
    if (price !== null) {
      foundEntries.push({ section: secKey, price });
    }
  }

  if (foundEntries.length === 0) {
    // Hiçbir hedef section bulunamadı
    console.log(
      `[SCRAPER-UK] ❌ Sonuç — hiçbir hedef section bulunamadı, placesCount=${placesCount}, erişilebilir atlanan=${accessibleSkipped}`,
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

  // maxPrice kontrolü: en düşük fiyat bile aşıyorsa → priceExceeded
  let isAvailable = false;
  let priceExceeded = false;

  if (!maxPrice || lowestPrice <= maxPrice) {
    isAvailable = true;
  } else {
    priceExceeded = true;
  }

  // foundSections belirle:
  // - Aynı fiyattaki section'lar birleştirilir
  // - Farklı fiyattaysa sadece en ucuzu döndürülür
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
    `[SCRAPER-UK] ✅ Sonuç — isAvailable=${isAvailable}, foundPrice=${lowestPrice}, priceExceeded=${priceExceeded}, ` +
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
