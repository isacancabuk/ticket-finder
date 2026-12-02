import prisma from "../../prisma.js";
import axios from "axios";
import { fetchFIFA } from "../fetchers/fetch-fifa.js";
import { fetchFIFAShop } from "../fetchers/fetch-fifa-shop.js";
import { fetchStDefrance } from "../fetchers/fetch-stdefrance.js";
import { fetchMX } from "../fetchers/fetch-mx.js";
import { fetchAU } from "../fetchers/fetch-au.js";
import { fetchUK } from "../fetchers/fetch-uk.js";
import { fetchFR } from "../fetchers/fetch-fr.js";
import { fetchSG } from "../fetchers/fetch-sg.js";
import { fetchIT } from "../fetchers/fetch-it.js";
import { fetchTicketOne } from "../fetchers/fetch-ticketone.js";
import { fetchEventim } from "../fetchers/fetch-eventim.js";
import { fetchANDRE } from "../fetchers/fetch-andre.js";
import { fetchHU } from "../fetchers/fetch-hu.js";
import { fetchFansale } from "../fetchers/fetch-fansale.js";
import { fetchFever } from "../fetchers/fetch-fever.js";
import { parseTicketmasterUrl } from "../utils/parseTicketmasterUrl.js";
import { normalizeError } from "../utils/normalizeError.js";
import { getPriceContext } from "./priceMapFetcher.js";
import { fetchTicketSelection, TICKET_SELECTION_DOMAINS } from "../utils/fetchTicketSelection.js";
import { resolvePageExperience } from "../utils/resolvePageExperience.js";
import {
  evaluateAvailability,
  calculatePlacesCount,
  buildOffersMap,
} from "./evaluateAvailability.js";
import {
  normalizePricesToEUR,
  calculateProfitLoss,
} from "../utils/enrichQueryResponse.js";
import { getTmCookie } from "../utils/tmCookieStore.js";
import { reportTmBlock, reportTmSuccess } from "../utils/tmCookieHarvester.js";

/**
 * EU map-based domains that return ALL sections in a single API response.
 * For these domains, we make ONE direct HTTP call and evaluate criteria in memory.
 */
export const EU_MAP_DOMAINS = ["DE", "ES", "NL", "PL", "BE", "SE", "CH", "AT", "DK", "CZ", "AE", "FI"];

/**
 * Domain-specific configuration for direct HTTP fetching (same as runQueryGroup).
 */
export const EU_DOMAIN_CONFIG = {
  DE: {
    baseUrl: "https://availability.ticketmaster.de/api/v2/TM_DE/availability",
    cookieEnv: "TM_DE_COOKIE",
    referer: "https://www.ticketmaster.de/",
    origin: "https://www.ticketmaster.de",
    priceDomain: "de",
    enablePrefixMatch: false,
  },
  ES: {
    baseUrl: "https://availability.ticketmaster.es/api/v2/TM_ES/availability",
    cookieEnv: "TM_ES_COOKIE",
    referer: "https://www.ticketmaster.es/",
    origin: "https://www.ticketmaster.es",
    priceDomain: "es",
    enablePrefixMatch: false,
  },
  NL: {
    baseUrl: "https://availability.ticketmaster.nl/api/v2/TM_NL/availability",
    cookieEnv: "TM_NL_COOKIE",
    referer: "https://www.ticketmaster.nl/",
    origin: "https://www.ticketmaster.nl",
    priceDomain: "nl",
    enablePrefixMatch: true,  // NL picker'da levels (1, 2, V) + compound codes (1-102) gösterilir
  },
  PL: {
    baseUrl: "https://availability.ticketmaster.pl/api/v2/TM_PL/availability",
    cookieEnv: "TM_PL_COOKIE",
    referer: "https://www.ticketmaster.pl/",
    origin: "https://www.ticketmaster.pl",
    priceDomain: "pl",
    enablePrefixMatch: true,  // PL compound codes (D-D1, G-G15, K1-K11) ve level matching
  },
  BE: {
    baseUrl: "https://availability.ticketmaster.be/api/v2/TM_BE/availability",
    cookieEnv: "TM_BE_COOKIE",
    referer: "https://www.ticketmaster.be/",
    origin: "https://www.ticketmaster.be",
    priceDomain: "be",
    enablePrefixMatch: true,  // BE picker'da levels (TR, BA, P) + compound codes (TR-103) gösterilir
  },
  SE: {
    baseUrl: "https://availability.ticketmaster.se/api/v2/TM_SE/availability",
    cookieEnv: "TM_SE_COOKIE",
    referer: "https://www.ticketmaster.se/",
    origin: "https://www.ticketmaster.se",
    priceDomain: "se",
    enablePrefixMatch: true,  // SE picker'da da compound (A-A1) ve level (A) kodları kullanılabilir
  },
  CH: {
    baseUrl: "https://availability.ticketmaster.ch/api/v2/TM_CH/availability",
    cookieEnv: "TM_CH_COOKIE",
    referer: "https://www.ticketmaster.ch/",
    origin: "https://www.ticketmaster.ch",
    priceDomain: "ch",
    enablePrefixMatch: false,
  },
  AT: {
    baseUrl: "https://availability.ticketmaster.at/api/v2/TM_AT/availability",
    cookieEnv: "TM_AT_COOKIE",
    referer: "https://www.ticketmaster.at/",
    origin: "https://www.ticketmaster.at",
    priceDomain: "at",
    // AT anahtarları "<kat>-<blok>" ("E3-I", "E1-J", "I-GA1"); blok harfleri katlar arasında tekrar
    // eder. Seçici birleşik kodlar ("E3-I") ve kat kodları ("E3") verir → yalnızca tam anahtar /
    // kat öneki eşleşir (fetchATManifestSections.js).
    enablePrefixMatch: false,
    compoundKeyMatch: true,
  },
  DK: {
    baseUrl: "https://availability.ticketmaster.dk/api/v2/TM_DK/availability",
    cookieEnv: "TM_DK_COOKIE",
    referer: "https://www.ticketmaster.dk/",
    origin: "https://www.ticketmaster.dk",
    priceDomain: "dk",
    // DK anahtarları "<kat>-<bölüm>" ("1-102", "3-318", "G-STP"); bölüm kodları katlar arasında
    // tekrar etmez. "102" / "1-102" o bölümü, "1" katın tamamını bulur; "10" gibi kısmi kodlar
    // 102–109'u yakalamasın diye bölüm tam eşleşir (fetchDKManifestSections.js).
    enablePrefixMatch: true,
    exactSuffixMatch: true,
  },
  CZ: {
    baseUrl: "https://availability.ticketmaster.cz/api/v2/TM_CZ/availability",
    cookieEnv: "TM_CZ_COOKIE",
    referer: "https://www.ticketmaster.cz/",
    origin: "https://www.ticketmaster.cz",
    priceDomain: "cz",
    // DK ile aynı: anahtarlar "<kat>-<bölüm>" ("1P-101", "1P-103Z", "4P-425", "PL-ST"), bölüm kodları
    // katlar arasında tekrar etmez. "101" / "1P-101" o bölümü, "1P" katın tamamını bulur; "103"
    // ZTP bölümü "103Z"yi yakalamasın diye bölüm tam eşleşir (fetchCZManifestSections.js).
    enablePrefixMatch: true,
    exactSuffixMatch: true,
  },
  AE: {
    baseUrl: "https://availability.ticketmaster.ae/api/v2/TM_AE/availability",
    cookieEnv: "TM_AE_COOKIE",
    referer: "https://www.ticketmaster.ae/",
    origin: "https://www.ticketmaster.ae",
    priceDomain: "ae",
    // DK / CZ ile aynı: anahtarlar "<kat>-<bölüm>" ("1-101", "3-315", "FL-FLR"), bölüm kodları katlar
    // arasında tekrar etmez. "101" / "1-101" o bölümü, "1" katın tamamını bulur (fetchAEManifestSections.js).
    enablePrefixMatch: true,
    exactSuffixMatch: true,
  },
  FI: {
    baseUrl: "https://availability.ticketmaster.fi/api/v2/TM_FI/availability",
    cookieEnv: "TM_FI_COOKIE",
    referer: "https://www.ticketmaster.fi/",
    origin: "https://www.ticketmaster.fi",
    priceDomain: "fi",
    // AE / CZ / DK ile aynı: anahtarlar "<kat>-<bölüm>" ("A-108", "B-A121", "Y-312", "P-PY"), bölüm
    // kodları katlar arasında tekrar etmez. "108" / "A-108" o bölümü, "A" Alakatsomo'nun tamamını,
    // "A121" o aitio'yu bulur (fetchFIManifestSections.js).
    enablePrefixMatch: true,
    exactSuffixMatch: true,
  },
};

/**
 * Executes a query and updates the database with the result.
 *
 * @param {string} queryId - ID of the query to run
 * @param {object} [options] - Optional execution options
 * @param {object|null} [options.fifaSharedData] - Pre-fetched FIFA availability data for grouped execution.
 *   When provided, fetchFIFA skips all HTTP calls and evaluates directly.
 * @returns {Promise<object>}
 */

// Geçici engellerde (FR blok / sıra beklemesi, Fansale blok) önceki durumun korunacağı en uzun süre.
// queryId → ilk geçici engelin zamanı (başarılı ya da gerçek hatalı her çalışmada silinir).
const SOFT_SKIP_MAX_MS = 15 * 60 * 1000;
const GLOBAL_BLOCK_SOFT_SKIP_MAX_MS = 30 * 60 * 1000;
const softSkipSince = new Map();

/**
 * Fetcher geçici bir engel bildirdiyse (`_softSkip` / `_frSoftSkip`) sorguyu HATA'ya düşürmeden
 * önceki durumunu koruyan sonucu döner. Engel SOFT_SKIP_MAX_MS'ten uzun sürdüyse ya da sonuç
 * geçici engel değilse null döner (çağıran normal akışa devam eder).
 */
async function preserveStateOnSoftSkip(query, queryId, start, sectionResult) {
  if (!sectionResult?._softSkip && !sectionResult?._frSoftSkip) {
    softSkipSince.delete(queryId);
    return null;
  }
  const since = softSkipSince.get(queryId) ?? Date.now();
  softSkipSince.set(queryId, since);
  const maxSoftMs = sectionResult._frGlobalBlock ? GLOBAL_BLOCK_SOFT_SKIP_MAX_MS : SOFT_SKIP_MAX_MS;
  if (Date.now() - since > maxSoftMs) return null; // gerçek bir sorun var → normal HATA akışı

  console.log(
    `[runQuery] ${query.site || query.domain} query ${queryId} geçici engel (${sectionResult.errorMessage}) — önceki durum korunuyor`,
  );
  const latencyMs = Date.now() - start;
  await prisma.checkResult.create({
    data: {
      queryId: queryId,
      status: query.status === "FOUND" ? "FOUND" : "FINDING",
      isAvailable: query.isAvailable ?? false,
      foundPrice: query.foundPrice ?? null,
      priceExceeded: query.priceExceeded ?? false,
      foundSection: query.foundSection ?? null,
      placesCount: query.placesCount ?? null,
      eventName: query.eventName,
      httpStatus: sectionResult.httpStatus ?? null,
      errorMessage: sectionResult.errorMessage,
      latencyMs,
    },
  });
  // Daha önce HATA'daysa geçici engel onu HATA'da tutmasın
  const softData = { lastCheckedAt: new Date() };
  if (query.status === "ERROR") {
    softData.status = query.isAvailable ? "FOUND" : "FINDING";
    softData.lastErrorMessage = null;
  }
  const softQuery = await prisma.query.update({ where: { id: queryId }, data: softData });
  return {
    ...softQuery,
    updatedQuery: softQuery,
    previousStatus: query.status,
    previousIsAvailable: query.isAvailable,
    previousFoundSection: query.foundSection,
    currentStatus: softQuery.status,
    currentIsAvailable: softQuery.isAvailable,
    currentFoundSection: softQuery.foundSection,
    foundPrice: softQuery.foundPrice,
    priceExceeded: softQuery.priceExceeded,
    errorMessage: sectionResult.errorMessage,
    errorCategory: "COOLDOWN_SKIP",
    _frGlobalBlock: Boolean(sectionResult._frGlobalBlock),
  };
}

export async function runQuery(queryId, options = {}) {
  const { fifaSharedData = null, fifaShopSharedData = null, stdefranceSharedData = null, andreSharedData = null, sgSharedData = null, feverSharedData = null } = options;
  const query = await prisma.query.findUnique({
    where: { id: queryId },
  });

  if (!query) {
    throw new Error("QUERY_NOT_FOUND");
  }

  if (query.status === "STOPPED") {
    throw new Error("QUERY_STOPPED");
  }

  // Mark query as actively being checked.
  // Skip status change for already-FOUND queries to prevent
  // FOUND→FINDING→FOUND flicker during slow rechecks (UK pagination).
  await prisma.query.update({
    where: { id: queryId },
    data: {
      ...(query.status !== "FOUND" && { status: "FINDING" }),
      lastCheckedAt: new Date(),
      lastErrorMessage: null,
    },
  });

  const start = Date.now();

  let result;

  try {
    // ── EU map-based domains: single HTTP fetch + in-memory evaluation ───
    // Instead of calling per-domain fetchers (which each make their own
    // API + priceMap calls), we make ONE availability API call and ONE
    // priceMap call, then evaluate section criteria entirely in memory.
    if (query.site === "TICKETMASTER" && EU_MAP_DOMAINS.includes(query.domain)) {
      const config = EU_DOMAIN_CONFIG[query.domain];
      const cookie = getTmCookie(query.domain);
      const apiUrl = `${config.baseUrl}/${query.eventId}?subChannelId=1`;
      const headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        Accept: "application/json, text/plain, */*",
        Referer: config.referer,
        Origin: config.origin,
        Cookie: cookie,
      };

      let data;
      let res;
      let hasBlockOrEmpty = false;

      try {
        res = await axios.get(apiUrl, {
          headers,
          timeout: 10000,
          validateStatus: (status) => status < 500,
        });
        data = res.data;

        if (
          res.status === 403 ||
          (data && typeof data === "object" && (data.response === "block" || data.response === "dynamic_block")) ||
          (data && Array.isArray(data.groups) && data.groups.length === 0)
        ) {
          hasBlockOrEmpty = true;
        }

        if (!hasBlockOrEmpty && (!data || typeof data !== "object" || !Array.isArray(data.groups))) {
          result = {
            success: false,
            errorMessage: "PARSING_ERROR: response missing expected structure",
            errorCategory: "PARSING_ERROR",
            httpStatus: res.status,
          };
        } else if (!hasBlockOrEmpty) {
          reportTmSuccess(query.domain);
          // Single fetch succeeded — evaluate in memory
          const placesCount = calculatePlacesCount(data);
          const offersMap = buildOffersMap(data);
          const { priceMap, salesClosed } = await getPriceContext(query.eventId, config.priceDomain, cookie);

          const sectionString = query.section ? query.section.trim() : null;
          const evalResult = evaluateAvailability({
            data,
            offersMap,
            priceMap,
            section: sectionString,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
            placesCount,
            domain: query.domain,
            enablePrefixMatch: config.enablePrefixMatch ?? false,
            compoundKeyMatch: config.compoundKeyMatch ?? false,
            exactSuffixMatch: config.exactSuffixMatch ?? false,
            salesClosed,
          });

          result = {
            success: true,
            isAvailable: evalResult.isAvailable ?? false,
            foundPrice: evalResult.foundPrice ?? null,
            priceExceeded: evalResult.priceExceeded ?? false,
            foundSections: evalResult.foundSections || [],
            placesCount,
            eventName: data.event?.name || null,
          };
        }
      } catch (fetchErr) {
        // Only trigger catch for actual network failures or 5xx
        const normalized = normalizeError(fetchErr);
        result = {
          success: false,
          errorMessage: `${normalized.category}: ${normalized.message}`,
          errorCategory: normalized.category,
          httpStatus: normalized.httpStatus,
          retryable: normalized.retryable,
        };
      }

      // ── staticMap / block fallback (ES, BE, CH) ──
      if (hasBlockOrEmpty && TICKET_SELECTION_DOMAINS.includes(query.domain)) {
        const pageExperience = await resolvePageExperience(
          query.domain,
          query.eventId,
          query.eventUrl,
          query.eventLocation
        );

        if (pageExperience === "staticMap") {
          const sectionString = query.section ? query.section.trim() : null;
          const tsFallback = await fetchTicketSelection(
            query.eventId,
            sectionString,
            query.maxPrice,
            query.domain,
            query.minSeats || 1
          );

          if (tsFallback.success) {
            result = {
              success: true,
              isAvailable: tsFallback.isAvailable,
              foundPrice: tsFallback.foundPrice,
              priceExceeded: tsFallback.priceExceeded,
              foundSections: tsFallback.foundSection ? [tsFallback.foundSection] : [],
              placesCount: tsFallback.placesCount || 0,
              eventName: query.eventName || "Static Map Event",
            };
          } else {
            // staticMap etkinliğinde availability her zaman boştur; tek veri kaynağı olan
            // ticket selection başarısızsa sonuç "bilet yok" değil, bilinmiyor (ERROR) olmalı.
            result = tsFallback;
          }
        }
      }

      // ── Safety net: hasBlockOrEmpty with no fallback result ──
      // When `result` is still unset after the staticMap fallback check,
      // we need to distinguish two cases:
      //   a) 200 + empty groups → valid "no tickets" response (not an error)
      //   b) 403 / explicit block → real error, retry later
      if (!result) {
        const isActualBlock =
          res?.status === 403 ||
          (data && typeof data === "object" && (data.response === "block" || data.response === "dynamic_block"));

        if (isActualBlock) {
          await reportTmBlock(query.domain, `HTTP ${res?.status ?? "block"}`);
          result = {
            success: false,
            errorMessage: `BLOCK: API returned ${res?.status ?? "unknown"} / block response`,
            errorCategory: "BLOCK",
            httpStatus: res?.status ?? null,
            retryable: true,
          };
        } else {
          reportTmSuccess(query.domain);
          // 200 + empty groups = etkinlikte bilet yok, bu normal bir sonuç
          result = {
            success: true,
            isAvailable: false,
            foundPrice: null,
            priceExceeded: false,
            foundSections: [],
            placesCount: 0,
            eventName: data?.event?.name || null,
          };
        }
      }
    } else {
      // ── Non-EU/Custom domains: UK, MX, FR, FIFA, IT ──────────────────────
      // These domains have special fetch patterns (pagination, cookies, throttling).
      const sectionString = query.section ? query.section.trim() : null;

      // ── UK domain: tek fetch ile multi-section tarama ───────────────────
      // UK fetchUK fonksiyonu section dizisini kabul eder ve tüm section'ları
      // tek bir pagination döngüsünde tarar. Per-section döngüsüne girmez.
      if (query.domain === "UK" && query.site === "TICKETMASTER") {
        const ukSections = sectionString
          ? sectionString
              .split(/,+/)
              .map((s) => s.trim())
              .filter((s) => s.length > 0)
          : null;

        result = await fetchUK({
          eventId: query.eventId,
          sectionsToCheck: ukSections,
          maxPrice: query.maxPrice,
        });
      } else if (query.domain === "MX" || query.domain === "AU") {
      // ── MX / AU (quickpicks): tek fetch ile multi-section tarama ────────
      // fetchMX / fetchAU section dizisini kabul eder, manifest'ten
      // GA/seating ayrımını dinamik olarak tespit eder ve tüm section'ları
      // tek pagination döngüsünde tarar (ortak quickpicksFetcher.js).
        const mxSections = sectionString
          ? sectionString
              .split(/,+/)
              .map((s) => s.trim())
              .filter((s) => s.length > 0)
          : null;

        result = await (query.domain === "AU" ? fetchAU : fetchMX)({
          eventId: query.eventId,
          sectionsToCheck: mxSections,
          minSeats: query.minSeats || 1,
          maxPrice: query.maxPrice,
        });
      } else {
      // ── Diğer non-EU domain'ler: FR, FIFA, IT ───────────────────────
      // Section loop bu domain'ler için korunur.
      let sectionsToCheck;
      if (!sectionString) {
        sectionsToCheck = [null]; // null = broad availability mode
      } else if (query.domain === "FIFA" || query.domain === "FIFA_SHOP" || query.domain === "FR" || query.domain === "SG" || query.domain === "IT" || query.domain === "ANDRE" || query.domain === "HU" || query.domain === "STDEFRANCE" || query.domain === "FEVER" || query.site === "TICKETONE" || query.site === "FANSALE" || query.site === "EVENTIM") {
        // FIFA, FR, IT, ANDRE, HU and TICKETONE: Ayrı section'lara bölme.
        // API tüm kategorileri/blokları tek yanıtta döndürür.
        // Bu fetcher'lar multi-section eşleştirmeyi dahili olarak tek çağrıda yapar.
        sectionsToCheck = [sectionString];
      } else {
        // Section isimlerini sadece virgülle böl — boşluk ayırıcı olarak kullanılMAZ.
        const splitRegex = /,+/;
        sectionsToCheck = sectionString
          .split(splitRegex)
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
      }

      // Check each section and merge results
      let mergedResult = {
        success: false,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        foundSections: [],
      };

      // Track prices separately to avoid mixing available vs price-exceeded results
      let lowestAvailablePrice = null;
      let lowestPriceExceededPrice = null;

      for (const section of sectionsToCheck) {
        let sectionResult;

        if (query.domain === "FR") {
          sectionResult = await fetchFR({
            eventId: query.eventId,
            seanceId: query.seanceId,
            section: section,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
            eventUrl: query.eventUrl,
            dbEventName: query.eventName || null,
          });

          // Geçici blok / Queue-it beklemesi: sorguyu HATA'ya düşürme, önceki durumu koru.
          const softResult = await preserveStateOnSoftSkip(query, queryId, start, sectionResult);
          if (softResult) return softResult;
        } else if (query.domain === "SG") {
          sectionResult = await fetchSG({
            eventId: query.eventId,
            seanceId: query.seanceId,
            section: section,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
            eventUrl: query.eventUrl,
            dbEventName: query.eventName || null,
            _sharedData: sgSharedData,
          });

          const sgSoftResult = await preserveStateOnSoftSkip(query, queryId, start, sectionResult);
          if (sgSoftResult) return sgSoftResult;
        } else if (query.domain === "FIFA") {
          // FIFA is resale-only — extract variant and enforce
          let variant = "resale"; // default resale-only
          try {
            const parsed = parseTicketmasterUrl(query.eventUrl);
            if (parsed.variant) {
              variant = parsed.variant;
            }
          } catch {
            // If parsing fails, use default resale variant
          }

          // Fail explicitly if variant is not resale
          if (variant !== "resale") {
            console.error(
              `[runQuery] FIFA query ${queryId} has non-resale variant "${variant}" — failing explicitly`,
            );
            sectionResult = {
              success: false,
              errorMessage: `FIFA_VARIANT_ERROR: Only resale variant is supported, got: "${variant}"`,
              errorCategory: "CONFIG_ERROR",
              retryable: false,
            };
          } else {
            sectionResult = await fetchFIFA({
              eventId: query.eventId,
              section: section,
              minSeats: query.minSeats || 1,
              maxPrice: query.maxPrice,
              variant: "resale",
              productId: query.fifaProductId || null,
              dbEventName: query.eventName || null,
              _sharedData: fifaSharedData,
            });

            // Persist extracted productId to DB if not already stored
            if (
              sectionResult._extractedProductId &&
              !query.fifaProductId
            ) {
              try {
                await prisma.query.update({
                  where: { id: queryId },
                  data: { fifaProductId: sectionResult._extractedProductId },
                });
                console.log(
                  `[runQuery] FIFA productId persisted: ${sectionResult._extractedProductId} (queryId=${queryId})`,
                );
              } catch (persistErr) {
                console.error(
                  `[runQuery] Failed to persist FIFA productId: ${persistErr.message}`,
                );
              }
            }

            // Handle cooldown skip — don't mark as ERROR
            if (sectionResult._fifaCooldownSkipped) {
              console.log(
                `[runQuery] FIFA query ${queryId} skipped (cooldown active) — preserving previous state`,
              );
              // Return early with a non-error result — preserve previous state
              const latencyMs = Date.now() - start;
              await prisma.checkResult.create({
                data: {
                  queryId: queryId,
                  status: query.status === "FOUND" ? "FOUND" : "FINDING",
                  isAvailable: query.isAvailable ?? false,
                  foundPrice: query.foundPrice ?? null,
                  priceExceeded: query.priceExceeded ?? false,
                  foundSection: query.foundSection ?? null,
                  placesCount: query.placesCount ?? null,
                  eventName: query.eventName,
                  errorMessage: sectionResult.errorMessage,
                  latencyMs,
                },
              });
              // Restore the lastCheckedAt without changing status
              await prisma.query.update({
                where: { id: queryId },
                data: { lastCheckedAt: new Date() },
              });
              return {
                ...query,
                updatedQuery: query,
                previousStatus: query.status,
                previousIsAvailable: query.isAvailable,
                previousFoundSection: query.foundSection,
                currentStatus: query.status,
                currentIsAvailable: query.isAvailable,
                currentFoundSection: query.foundSection,
                foundPrice: query.foundPrice,
                priceExceeded: query.priceExceeded,
                errorMessage: sectionResult.errorMessage,
                errorCategory: "COOLDOWN_SKIP",
              };
            }

            // Handle FIFA availability 403 — soft temporary state, preserve previous query state
            if (sectionResult._fifaAvail403) {
              console.log(
                `[runQuery] FIFA query ${queryId} got availability 403 — SOFT TEMPORARY, preserving previous state ` +
                `(status=${query.status}, foundPrice=${query.foundPrice}, foundSection=${query.foundSection}, priceExceeded=${query.priceExceeded})`,
              );
              const latencyMs = Date.now() - start;
              await prisma.checkResult.create({
                data: {
                  queryId: queryId,
                  status: query.status === "FOUND" ? "FOUND" : "FINDING",
                  isAvailable: query.isAvailable ?? false,
                  foundPrice: query.foundPrice ?? null,
                  priceExceeded: query.priceExceeded ?? false,
                  foundSection: query.foundSection ?? null,
                  placesCount: query.placesCount ?? null,
                  eventName: query.eventName,
                  errorMessage: sectionResult.errorMessage,
                  latencyMs,
                },
              });
              // Update lastCheckedAt only — do NOT change status, foundPrice, etc.
              await prisma.query.update({
                where: { id: queryId },
                data: { lastCheckedAt: new Date() },
              });
              return {
                ...query,
                updatedQuery: query,
                previousStatus: query.status,
                previousIsAvailable: query.isAvailable,
                previousFoundSection: query.foundSection,
                currentStatus: query.status,
                currentIsAvailable: query.isAvailable,
                currentFoundSection: query.foundSection,
                foundPrice: query.foundPrice,
                priceExceeded: query.priceExceeded,
                errorMessage: sectionResult.errorMessage,
                errorCategory: "FIFA_TEMP_403",
              };
            }
          }
        } else if (query.domain === "FIFA_SHOP") {
          sectionResult = await fetchFIFAShop({
            eventId: query.eventId,
            section: section,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
            productId: query.fifaProductId || null,
            dbEventName: query.eventName || null,
            _sharedData: fifaShopSharedData,
          });

          // Persist extracted productId to DB if not already stored
          if (
            sectionResult._extractedProductId &&
            !query.fifaProductId
          ) {
            try {
              await prisma.query.update({
                where: { id: queryId },
                data: { fifaProductId: sectionResult._extractedProductId },
              });
              console.log(
                `[runQuery] FIFA Shop productId persisted: ${sectionResult._extractedProductId} (queryId=${queryId})`,
              );
            } catch (persistErr) {
              console.error(
                `[runQuery] Failed to persist FIFA Shop productId: ${persistErr.message}`,
              );
            }
          }

          // Handle cooldown skip — don't mark as ERROR
          if (sectionResult._fifaShopCooldownSkipped) {
            console.log(
              `[runQuery] FIFA Shop query ${queryId} skipped (cooldown active) — preserving previous state`,
            );
            const latencyMs = Date.now() - start;
            await prisma.checkResult.create({
              data: {
                queryId: queryId,
                status: query.status === "FOUND" ? "FOUND" : "FINDING",
                isAvailable: query.isAvailable ?? false,
                foundPrice: query.foundPrice ?? null,
                priceExceeded: query.priceExceeded ?? false,
                foundSection: query.foundSection ?? null,
                placesCount: query.placesCount ?? null,
                eventName: query.eventName,
                errorMessage: sectionResult.errorMessage,
                latencyMs,
              },
            });
            await prisma.query.update({
              where: { id: queryId },
              data: { lastCheckedAt: new Date() },
            });
            return {
              ...query,
              updatedQuery: query,
              previousStatus: query.status,
              previousIsAvailable: query.isAvailable,
              previousFoundSection: query.foundSection,
              currentStatus: query.status,
              currentIsAvailable: query.isAvailable,
              currentFoundSection: query.foundSection,
              foundPrice: query.foundPrice,
              priceExceeded: query.priceExceeded,
              errorMessage: sectionResult.errorMessage,
              errorCategory: "COOLDOWN_SKIP",
            };
          }

          // Handle FIFA Shop availability 403 — soft temporary state
          if (sectionResult._fifaShopAvail403) {
            console.log(
              `[runQuery] FIFA Shop query ${queryId} got availability 403 — SOFT TEMPORARY, preserving previous state ` +
              `(status=${query.status}, foundPrice=${query.foundPrice}, foundSection=${query.foundSection}, priceExceeded=${query.priceExceeded})`,
            );
            const latencyMs = Date.now() - start;
            await prisma.checkResult.create({
              data: {
                queryId: queryId,
                status: query.status === "FOUND" ? "FOUND" : "FINDING",
                isAvailable: query.isAvailable ?? false,
                foundPrice: query.foundPrice ?? null,
                priceExceeded: query.priceExceeded ?? false,
                foundSection: query.foundSection ?? null,
                placesCount: query.placesCount ?? null,
                eventName: query.eventName,
                errorMessage: sectionResult.errorMessage,
                latencyMs,
              },
            });
            await prisma.query.update({
              where: { id: queryId },
              data: { lastCheckedAt: new Date() },
            });
            return {
              ...query,
              updatedQuery: query,
              previousStatus: query.status,
              previousIsAvailable: query.isAvailable,
              previousFoundSection: query.foundSection,
              currentStatus: query.status,
              currentIsAvailable: query.isAvailable,
              currentFoundSection: query.foundSection,
              foundPrice: query.foundPrice,
              priceExceeded: query.priceExceeded,
              errorMessage: sectionResult.errorMessage,
              errorCategory: "FIFA_SHOP_TEMP_403",
            };
          }
        } else if (query.domain === "STDEFRANCE") {
          sectionResult = await fetchStDefrance({
            eventId: query.eventId,
            section: section,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
            dbEventName: query.eventName || null,
            _sharedData: stdefranceSharedData,
          });

          // Handle cooldown skip
          if (sectionResult._sdfCooldownSkipped) {
            console.log(
              `[runQuery] SdF query ${queryId} skipped (cooldown active) — preserving previous state`,
            );
            const latencyMs = Date.now() - start;
            await prisma.checkResult.create({
              data: {
                queryId: queryId,
                status: query.status === "FOUND" ? "FOUND" : "FINDING",
                isAvailable: query.isAvailable ?? false,
                foundPrice: query.foundPrice ?? null,
                priceExceeded: query.priceExceeded ?? false,
                foundSection: query.foundSection ?? null,
                placesCount: query.placesCount ?? null,
                eventName: query.eventName,
                errorMessage: sectionResult.errorMessage,
                latencyMs,
              },
            });
            await prisma.query.update({
              where: { id: queryId },
              data: { lastCheckedAt: new Date() },
            });
            return {
              ...query,
              updatedQuery: query,
              previousStatus: query.status,
              previousIsAvailable: query.isAvailable,
              previousFoundSection: query.foundSection,
              currentStatus: query.status,
              currentIsAvailable: query.isAvailable,
              currentFoundSection: query.foundSection,
              foundPrice: query.foundPrice,
              priceExceeded: query.priceExceeded,
              errorMessage: sectionResult.errorMessage,
              errorCategory: "COOLDOWN_SKIP",
            };
          }

          // Handle availability 403 — soft temporary state
          if (sectionResult._sdfAvail403) {
            console.log(
              `[runQuery] SdF query ${queryId} got availability 403 — SOFT TEMPORARY, preserving previous state ` +
              `(status=${query.status}, foundPrice=${query.foundPrice}, foundSection=${query.foundSection}, priceExceeded=${query.priceExceeded})`,
            );
            const latencyMs = Date.now() - start;
            await prisma.checkResult.create({
              data: {
                queryId: queryId,
                status: query.status === "FOUND" ? "FOUND" : "FINDING",
                isAvailable: query.isAvailable ?? false,
                foundPrice: query.foundPrice ?? null,
                priceExceeded: query.priceExceeded ?? false,
                foundSection: query.foundSection ?? null,
                placesCount: query.placesCount ?? null,
                eventName: query.eventName,
                errorMessage: sectionResult.errorMessage,
                latencyMs,
              },
            });
            await prisma.query.update({
              where: { id: queryId },
              data: { lastCheckedAt: new Date() },
            });
            return {
              ...query,
              updatedQuery: query,
              previousStatus: query.status,
              previousIsAvailable: query.isAvailable,
              previousFoundSection: query.foundSection,
              currentStatus: query.status,
              currentIsAvailable: query.isAvailable,
              currentFoundSection: query.foundSection,
              foundPrice: query.foundPrice,
              priceExceeded: query.priceExceeded,
              errorMessage: sectionResult.errorMessage,
              errorCategory: "SDF_TEMP_403",
            };
          }
        } else if (query.domain === "MX" || query.domain === "AU") {
          // MX / AU domain'i artık bu döngüye girmemeli — yukarıda tek çağrı ile işleniyor.
          // Bu dal sadece güvenlik amaçlı korunuyor.
          throw new Error("MX_UNEXPECTED_LOOP: MX domain should not enter per-section loop");
        } else if (query.domain === "UK" && query.site === "TICKETMASTER") {
          // UK domain'i artık bu döngüye girmemeli — yukarıda tek çağrı ile işleniyor.
          // Bu dal sadece güvenlik amaçlı korunuyor.
          throw new Error("UK_UNEXPECTED_LOOP: UK domain should not enter per-section loop");
        } else if (query.domain === "IT" && query.site === "FANSALE") {
          sectionResult = await fetchFansale({
            eventId: query.eventId,
            section: section,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
            eventUrl: query.eventUrl,
          });

          // Fansale blok beklemesi: önceki durumu koru (uzarsa HATA olur)
          const fansaleSoft = await preserveStateOnSoftSkip(query, queryId, start, sectionResult);
          if (fansaleSoft) return fansaleSoft;
        } else if (query.site === "EVENTIM") {
          sectionResult = await fetchEventim({
            eventId: query.eventId,
            section: section,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
            eventUrl: query.eventUrl,
          });
        } else if (query.domain === "IT" && query.site === "TICKETONE") {
          sectionResult = await fetchTicketOne({
            eventId: query.eventId,
            section: section,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
            eventUrl: query.eventUrl,
          });
        } else if (query.domain === "IT") {
          sectionResult = await fetchIT({
            eventId: query.eventId,
            section: section,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
            eventUrl: query.eventUrl,
          });
        } else if (query.domain === "ANDRE") {
          sectionResult = await fetchANDRE({
            eventId: query.eventId,
            section: section,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
            _sharedData: andreSharedData,
          });
        } else if (query.domain === "HU") {
          sectionResult = await fetchHU({
            eventId: query.eventId,
            section: section,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
          });
        } else if (query.domain === "FEVER") {
          sectionResult = await fetchFever({
            eventId: query.eventId,
            section: section,
            minSeats: query.minSeats || 1,
            maxPrice: query.maxPrice,
            dbEventName: query.eventName || null,
            _sharedData: feverSharedData,
          });
        } else {
          throw new Error("UNSUPPORTED_DOMAIN");
        }

        // Merge results: if any section found tickets, mark as found
        if (sectionResult.success) {
          if (!mergedResult.success) {
            mergedResult = {
              success: true,
              isAvailable: false,
              foundPrice: null,
              priceExceeded: false,
              foundSections: [],
            };
          } else {
            mergedResult.success = true;
          }

          // Propagate eventName if returned by the fetcher (e.g. FIFA)
          if (sectionResult.eventName && !mergedResult.eventName) {
            mergedResult.eventName = sectionResult.eventName;
          }

          // Propagate eventDate if returned by the fetcher (e.g. FIFA)
          if (sectionResult.eventDate && !mergedResult.eventDate) {
            mergedResult.eventDate = sectionResult.eventDate;
          }

          // Propagate priceCurrency if returned by the fetcher (e.g. FEVER)
          if (sectionResult.priceCurrency && !mergedResult.priceCurrency) {
            mergedResult.priceCurrency = sectionResult.priceCurrency;
          }

          // Propagate placesCount if returned by the fetcher
          if (sectionResult.placesCount != null) {
            mergedResult.placesCount = sectionResult.placesCount;
          } else if (query.domain === "SG" || query.site === "TICKETONE" || query.site === "EVENTIM") {
            mergedResult.placesCount = null;
          }

          // Propagate FIFA shared payload for grouped execution
          if (sectionResult._sharedPayload && !mergedResult._sharedPayload) {
            mergedResult._sharedPayload = sectionResult._sharedPayload;
          }

          // Track priceExceeded independently
          if (sectionResult.priceExceeded) {
            mergedResult.priceExceeded = true;
          }

          if (sectionResult.isAvailable) {
            mergedResult.isAvailable = true;
            if ((query.domain === "FIFA" || query.domain === "FIFA_SHOP" || query.domain === "FR" || query.domain === "SG" || query.domain === "IT" || query.domain === "ANDRE" || query.domain === "HU" || query.domain === "STDEFRANCE" || query.domain === "FEVER" || query.site === "TICKETONE" || query.site === "EVENTIM") && sectionResult.foundSection) {
              mergedResult.foundSections.push(sectionResult.foundSection);
            } else if (section) {
              mergedResult.foundSections.push(section);
            }
            if (sectionResult.foundPrice != null) {
              if (
                lowestAvailablePrice == null ||
                sectionResult.foundPrice < lowestAvailablePrice
              ) {
                lowestAvailablePrice = sectionResult.foundPrice;
              }
            }
          } else if (
            sectionResult.priceExceeded &&
            sectionResult.foundPrice != null
          ) {
            if ((query.domain === "FIFA" || query.domain === "FIFA_SHOP" || query.domain === "FR" || query.domain === "SG" || query.domain === "IT" || query.domain === "ANDRE" || query.domain === "HU" || query.domain === "STDEFRANCE" || query.domain === "FEVER" || query.site === "TICKETONE" || query.site === "EVENTIM") && sectionResult.foundSection) {
              mergedResult.foundSections.push(sectionResult.foundSection);
            } else if (section) {
              mergedResult.foundSections.push(section);
            }
            if (
              lowestPriceExceededPrice == null ||
              sectionResult.foundPrice < lowestPriceExceededPrice
            ) {
              lowestPriceExceededPrice = sectionResult.foundPrice;
            }
          }
        } else {
          // If any section fails, propagate error
          if (!mergedResult.success) {
            mergedResult = sectionResult;
          }
        }
      }

      // Set final foundPrice: prefer available prices over price-exceeded prices
      if (lowestAvailablePrice != null) {
        mergedResult.foundPrice = lowestAvailablePrice;
        mergedResult.priceExceeded = false;
      } else if (lowestPriceExceededPrice != null) {
        mergedResult.foundPrice = lowestPriceExceededPrice;
        mergedResult.priceExceeded = true;
      }

      result = mergedResult;
      } // UK else bloğunu kapat
    }
  } catch (err) {
    result = {
      success: false,
      errorMessage: err.message,
      errorCategory: "UNKNOWN",
    };
  }

  const latencyMs = Date.now() - start;

  let newStatus = "ERROR";
  let isAvailable = query.isAvailable ?? false;
  let foundPrice = query.foundPrice ?? null;
  let priceExceeded = query.priceExceeded ?? false;
  let foundSectionStr = query.foundSection ?? null;
  let placesCount = query.placesCount ?? null;
  let httpStatus = null;
  let errorMessage = null;
  let errorCategory = null;

  if (result.success) {
    isAvailable = result.isAvailable ?? false;
    newStatus = result.isAvailable ? "FOUND" : "FINDING";
    foundPrice = result.foundPrice ?? null;
    priceExceeded = result.priceExceeded ?? false;
    placesCount = (query.domain === "SG" || query.site === "TICKETONE" || query.site === "EVENTIM") ? (result.placesCount ?? null) : (result.placesCount ?? 0);

    // Format found sections string (deduplicate and join with comma)
    if (result.foundSections && result.foundSections.length > 0) {
      foundSectionStr = [...new Set(result.foundSections)].join(", ");
    } else {
      foundSectionStr = null;
    }
  } else {
    newStatus = "ERROR";
    errorMessage = result.errorMessage || "UNKNOWN: Unknown error";
    httpStatus = result.httpStatus || null;
    errorCategory = result.errorCategory || "UNKNOWN";

    // Structured log for observability
    console.error(
      `[runQuery] queryId=${queryId} category=${errorCategory} ` +
        `httpStatus=${httpStatus} retryable=${result.retryable ?? "unknown"} ` +
        `message="${errorMessage}"`,
    );
  }

  // Persist results to database
  try {
    const updatedQuery = await prisma.query.update({
      where: { id: queryId },
      data: {
        status: newStatus,
        isAvailable,
        foundPrice,
        priceExceeded,
        foundSection: foundSectionStr,
        placesCount,
        lastErrorMessage: errorMessage,
        lastCheckedAt: new Date(),
        // Populate eventName and eventDate from fetcher if not yet set (or generic fallbacks)
        ...(result.eventName &&
          (!query.eventName ||
            [
              "Funcode Event",
              "TicketOne Event",
              "Andre Rieu Event",
              "Ticketmaster Event",
              "Ticketmaster UK Event",
              "Ticketmaster DE Event",
              "Ticketmaster ES Event",
              "Ticketmaster NL Event",
              "Ticketmaster PL Event",
              "Ticketmaster BE Event",
              "Ticketmaster SE Event",
              "Ticketmaster CH Event",
              "Ticketmaster MX Event",
              "Ticketmaster FR Event",
              "Ticketmaster IT Event",
              "FIFA Event",
              "FIFA Shop Event",
              "Stade de France Event",
              "Fever Event",
            ].includes(query.eventName)) && { eventName: result.eventName }),
        ...(result.eventDate &&
          !query.eventDate && { eventDate: result.eventDate }),
        ...(result.priceCurrency &&
          result.priceCurrency !== query.priceCurrency && { priceCurrency: result.priceCurrency }),
      },
    });

    // EUR normalization for Telegram message
    const { salePriceInEUR, foundPriceInEUR } =
      await normalizePricesToEUR(updatedQuery);
    const { profitLoss, profitLossCurrency } = calculateProfitLoss(
      salePriceInEUR,
      foundPriceInEUR,
    );

    // Log kaydı
    await prisma.checkResult.create({
      data: {
        queryId: queryId,
        status: newStatus,
        isAvailable,
        foundPrice,
        priceExceeded,
        foundSection: foundSectionStr,
        placesCount,
        eventName: updatedQuery.eventName,
        httpStatus,
        errorMessage,
        latencyMs,
      },
    });

    return {
      ...updatedQuery,
      updatedQuery: {
        ...updatedQuery,
        salePriceInEUR,
        foundPriceInEUR,
        profitLoss,
        profitLossCurrency,
      },
      previousStatus: query.status,
      previousIsAvailable: query.isAvailable,
      previousFoundSection: query.foundSection,
      currentStatus: newStatus,
      currentIsAvailable: isAvailable,
      currentFoundSection: foundSectionStr,
      foundPrice,
      priceExceeded,
      errorMessage,
      errorCategory,
      // FIFA grouped execution: pass shared payload to scheduler (domain-specific)
      _fifaSharedPayload: query.domain === "FIFA" ? (result._sharedPayload || null) : null,
      // FIFA Shop grouped execution: pass shared payload to scheduler (domain-specific)
      _fifaShopSharedPayload: query.domain === "FIFA_SHOP" ? (result._sharedPayload || null) : null,
      _stdefranceSharedPayload: query.domain === "STDEFRANCE" ? (result._sharedPayload || null) : null,
      _andreSharedPayload: query.domain === "ANDRE" ? (result._sharedPayload || null) : null,
      _sgSharedPayload: query.domain === "SG" ? (result._sharedPayload || null) : null,
      _feverSharedPayload: query.domain === "FEVER" ? (result._sharedPayload || null) : null,
    };
  } catch (dbErr) {
    console.error(
      `[runQuery] DB write failed for queryId=${queryId}:`,
      dbErr.message,
    );
    throw new Error("DB_WRITE_FAILED");
  }
}
