import prisma from "../../prisma.js";
import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { getPriceContext } from "./priceMapFetcher.js";
import {
  fetchTicketSelectionData,
  evaluateTicketSelection,
  TICKET_SELECTION_DOMAINS,
} from "../utils/fetchTicketSelection.js";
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
 * Domain-specific configuration for the availability API.
 */
const DOMAIN_CONFIG = {
  DE: {
    baseUrl: "https://availability.ticketmaster.de/api/v2/TM_DE/availability",
    cookieEnv: "TM_DE_COOKIE",
    referer: "https://www.ticketmaster.de/",
    origin: "https://www.ticketmaster.de",
    priceDomain: "de",
  },
  ES: {
    baseUrl: "https://availability.ticketmaster.es/api/v2/TM_ES/availability",
    cookieEnv: "TM_ES_COOKIE",
    referer: "https://www.ticketmaster.es/",
    origin: "https://www.ticketmaster.es",
    priceDomain: "es",
  },
  NL: {
    baseUrl: "https://availability.ticketmaster.nl/api/v2/TM_NL/availability",
    cookieEnv: "TM_NL_COOKIE",
    referer: "https://www.ticketmaster.nl/",
    origin: "https://www.ticketmaster.nl",
    priceDomain: "nl",
    enablePrefixMatch: true,
  },
  PL: {
    baseUrl: "https://availability.ticketmaster.pl/api/v2/TM_PL/availability",
    cookieEnv: "TM_PL_COOKIE",
    referer: "https://www.ticketmaster.pl/",
    origin: "https://www.ticketmaster.pl",
    priceDomain: "pl",
    enablePrefixMatch: true,
  },
  BE: {
    baseUrl: "https://availability.ticketmaster.be/api/v2/TM_BE/availability",
    cookieEnv: "TM_BE_COOKIE",
    referer: "https://www.ticketmaster.be/",
    origin: "https://www.ticketmaster.be",
    priceDomain: "be",
    enablePrefixMatch: true,
  },
  SE: {
    baseUrl: "https://availability.ticketmaster.se/api/v2/TM_SE/availability",
    cookieEnv: "TM_SE_COOKIE",
    referer: "https://www.ticketmaster.se/",
    origin: "https://www.ticketmaster.se",
    priceDomain: "se",
    enablePrefixMatch: true,
  },
  CH: {
    baseUrl: "https://availability.ticketmaster.ch/api/v2/TM_CH/availability",
    cookieEnv: "TM_CH_COOKIE",
    referer: "https://www.ticketmaster.ch/",
    origin: "https://www.ticketmaster.ch",
    priceDomain: "ch",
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
 * Executes a grouped query check: performs a SINGLE API fetch for the event,
 * then evaluates the response against each query's individual criteria.
 *
 * @param {Array<object>} queries - Array of Prisma Query records sharing the same eventId + domain
 * @returns {Promise<Array<object>>} Array of results (same shape as runQuery return value)
 */
export async function runQueryGroup(queries) {
  if (!queries || queries.length === 0) return [];

  const { eventId, domain } = queries[0];
  const config = DOMAIN_CONFIG[domain];

  if (!config) {
    throw new Error(`[runQueryGroup] Unsupported domain for grouping: ${domain}`);
  }

  const cookie = getTmCookie(domain);
  const url = `${config.baseUrl}/${eventId}?subChannelId=1`;
  const headers = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    Accept: "application/json, text/plain, */*",
    Referer: config.referer,
    Origin: config.origin,
    Cookie: cookie,
  };

  const start = Date.now();
  const eventName = queries[0].eventName || "Unknown Event";

  // Mark all queries as actively being checked
  await Promise.all(
    queries.map((q) =>
      prisma.query.update({
        where: { id: q.id },
        data: {
          ...(q.status !== "FOUND" && { status: "FINDING" }),
          lastCheckedAt: new Date(),
          lastErrorMessage: null,
        },
      }),
    ),
  );

  // ── Single API fetch ──────────────────────────────────────────
  let data;
  let res;
  let hasBlockOrEmpty = false;
  try {
    res = await axios.get(url, {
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

    // Response shape validation
    if (!hasBlockOrEmpty && (!data || typeof data !== "object" || !Array.isArray(data.groups))) {
      const bodySnippet =
        typeof data === "string"
          ? data.slice(0, 500)
          : JSON.stringify(data).slice(0, 500);

      const errorResult = {
        success: false,
        errorMessage: "PARSING_ERROR: response missing expected structure",
        errorCategory: "PARSING_ERROR",
        httpStatus: res.status,
        responseBody: bodySnippet,
        retryable: false,
      };

      // Propagate error to all queries
      return handleGroupError(queries, errorResult, start);
    }
  } catch (err) {
    const normalized = normalizeError(err);
    const errorResult = {
      success: false,
      errorMessage: `${normalized.category}: ${normalized.message}`,
      errorCategory: normalized.category,
      httpStatus: normalized.httpStatus,
      retryable: normalized.retryable,
    };

    return handleGroupError(queries, errorResult, start);
  }

  // ── staticMap / block fallback (ES, BE, CH) ──
  if (hasBlockOrEmpty && TICKET_SELECTION_DOMAINS.includes(domain)) {
    const pageExperience = await resolvePageExperience(
      domain,
      eventId,
      queries[0].eventUrl,
      queries[0].eventLocation
    );

    if (pageExperience === "staticMap") {
      // Tek HTTP isteği; hata tüm gruba yayılır ve önceki durum korunur
      const ticketSelection = await fetchTicketSelectionData(eventId, domain);
      if (!ticketSelection.success) {
        if (ticketSelection.httpStatus === 403 || ticketSelection.errorCategory === "BLOCK") {
          await reportTmBlock(domain, `ticketSelection ${ticketSelection.httpStatus ?? "block"}`);
        }
        return handleGroupError(queries, ticketSelection, start);
      }
      reportTmSuccess(domain);

      const latencyMs = Date.now() - start;
      console.log(
        `[runQueryGroup] 🔗 Grouped check for "${eventName}" (eventId=${eventId}, domain=${domain}) — ticketSelection fallback used`,
      );

      const results = [];
      for (let i = 0; i < queries.length; i++) {
        const query = queries[i];
        const treeChar = i === queries.length - 1 ? "└─" : "├─";
        const sectionString = query.section ? query.section.trim() : null;
        const evalResult = evaluateTicketSelection(ticketSelection.data, {
          section: sectionString,
          maxPrice: query.maxPrice,
          minSeats: query.minSeats || 1,
        });

        results.push(
          await persistEvaluation(query, {
            isAvailable: evalResult.isAvailable,
            foundPrice: evalResult.foundPrice,
            priceExceeded: evalResult.priceExceeded,
            foundSectionStr: evalResult.foundSection,
            placesCount: evalResult.placesCount,
            eventName: null,
            latencyMs,
            treeChar,
          }),
        );
      }
      return results;
    }
  }

  // ── Safety net: hasBlockOrEmpty with no fallback ──
  // Distinguish between actual blocks and valid empty responses:
  //   a) 403 / explicit block → error, retry later
  //   b) 200 + empty groups → valid "no tickets", let normal evaluation proceed
  if (hasBlockOrEmpty) {
    const isActualBlock =
      res?.status === 403 ||
      (data && typeof data === "object" && (data.response === "block" || data.response === "dynamic_block"));

    if (isActualBlock) {
      await reportTmBlock(domain, `HTTP ${res?.status ?? "block"}`);
      const errorResult = {
        success: false,
        errorMessage: `BLOCK: API returned ${res?.status ?? "unknown"} / block response`,
        errorCategory: "BLOCK",
        httpStatus: res?.status ?? null,
        retryable: true,
      };
      return handleGroupError(queries, errorResult, start);
    }
    // else: 200 + empty groups → fall through to normal evaluation
    // data.groups is [] so calculatePlacesCount → 0, evaluateAvailability → isAvailable:false
  }

  reportTmSuccess(domain);

  // ── Shared pre-computation ────────────────────────────────────
  const latencyMs = Date.now() - start;
  const placesCount = calculatePlacesCount(data);
  const offersMap = buildOffersMap(data);
  const { priceMap, salesClosed } = await getPriceContext(eventId, config.priceDomain, cookie);

  // ── Log group header ──────────────────────────────────────────
  // Collect all section keys from the response for the log
  const allAvailableSections = new Set();
  for (const g of data.groups) {
    const places = g.places || {};
    for (const key of Object.keys(places)) {
      // Extract section code from key (format: "PREFIX-SECTIONCODE")
      const parts = key.split("-");
      if (parts.length > 1) {
        allAvailableSections.add(parts[parts.length - 1]);
      }
    }
  }

  console.log(
    `[runQueryGroup] 🔗 Grouped check for "${eventName}" (eventId=${eventId}, domain=${domain})`,
  );
  console.log(
    `[runQueryGroup]   ├─ Fetched availability: ${placesCount} total seats, ${allAvailableSections.size} sections found [${[...allAvailableSections].slice(0, 15).join(", ")}${allAvailableSections.size > 15 ? "..." : ""}]`,
  );
  if (salesClosed) {
    console.log(
      `[runQueryGroup]   ├─ 🚫 Satış kapalı (hasEnabledTicketTypes=false) — fiyatsız koltuklar bilet sayılmıyor`,
    );
  }

  // ── Per-query evaluation ──────────────────────────────────────
  const results = [];
  const queryCount = queries.length;

  for (let i = 0; i < queryCount; i++) {
    const query = queries[i];
    const isLast = i === queryCount - 1;
    const treeChar = isLast ? "└─" : "├─";

    // Evaluate this query's criteria against the shared payload
    const sectionString = query.section ? query.section.trim() : null;
    const evalResult = evaluateAvailability({
      data,
      offersMap,
      priceMap,
      section: sectionString,
      minSeats: query.minSeats || 1,
      maxPrice: query.maxPrice,
      placesCount,
      domain: domain,
      enablePrefixMatch: config.enablePrefixMatch ?? false,
      compoundKeyMatch: config.compoundKeyMatch ?? false,
      exactSuffixMatch: config.exactSuffixMatch ?? false,
      salesClosed,
    });

    results.push(
      await persistEvaluation(query, {
        isAvailable: evalResult.isAvailable ?? false,
        foundPrice: evalResult.foundPrice ?? null,
        priceExceeded: evalResult.priceExceeded ?? false,
        foundSectionStr:
          evalResult.foundSections && evalResult.foundSections.length > 0
            ? [...new Set(evalResult.foundSections)].join(", ")
            : null,
        placesCount,
        eventName: data.event?.name || null,
        latencyMs,
        treeChar,
      }),
    );
  }

  return results;
}

/**
 * Logs one query's evaluation, persists it (Query + CheckResult) and returns the
 * result shape the scheduler needs for notification decisions (same as runQuery).
 *
 * @param {object} query - Prisma Query record
 * @param {object} evaluation - Evaluated state plus eventName, latencyMs and log treeChar
 * @returns {Promise<object>}
 */
async function persistEvaluation(
  query,
  { isAvailable, foundPrice, priceExceeded, foundSectionStr, placesCount, eventName, latencyMs, treeChar },
) {
  const newStatus = isAvailable ? "FOUND" : "FINDING";

  // Log per-query evaluation
  const sectionLabel = query.section?.trim() || "Tümü";
  const seatsLabel = query.minSeats || 1;
  const priceLabel = query.maxPrice
    ? `${(query.maxPrice / 100).toFixed(0)}€`
    : "∞";
  const matchLabel = isAvailable
    ? `✅ MATCH (${foundPrice != null && foundPrice !== -1 ? `€${(foundPrice / 100).toFixed(2)}` : "fiyat yok"} in ${foundSectionStr || "—"})`
    : priceExceeded
      ? `⚠️ PRICE_EXCEEDED (€${foundPrice != null ? (foundPrice / 100).toFixed(2) : "—"})`
      : "❌ NO MATCH";

  console.log(
    `[runQueryGroup]   ${treeChar} Query ${query.id.slice(0, 8)}… (Section=${sectionLabel}, MinSeats=${seatsLabel}, MaxPrice=${priceLabel}) → ${matchLabel}`,
  );

  try {
    // Persist results to database
    const updatedQuery = await prisma.query.update({
      where: { id: query.id },
      data: {
        status: newStatus,
        isAvailable,
        foundPrice,
        priceExceeded,
        foundSection: foundSectionStr,
        placesCount,
        lastErrorMessage: null,
        lastCheckedAt: new Date(),
        ...(eventName && !query.eventName && { eventName }),
      },
    });

    // EUR normalization for Telegram message
    const { salePriceInEUR, foundPriceInEUR } =
      await normalizePricesToEUR(updatedQuery);
    const { profitLoss, profitLossCurrency } = calculateProfitLoss(
      salePriceInEUR,
      foundPriceInEUR,
    );

    // Log entry
    await prisma.checkResult.create({
      data: {
        queryId: query.id,
        status: newStatus,
        isAvailable,
        foundPrice,
        priceExceeded,
        foundSection: foundSectionStr,
        placesCount,
        eventName: updatedQuery.eventName,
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
      errorMessage: null,
      errorCategory: null,
    };
  } catch (dbErr) {
    console.error(
      `[runQueryGroup]   ${treeChar} Query ${query.id.slice(0, 8)}… DB write failed: ${dbErr.message}`,
    );
    // Still add a result so the scheduler can process notifications
    return {
      ...query,
      updatedQuery: query,
      previousStatus: query.status,
      previousIsAvailable: query.isAvailable,
      currentStatus: "ERROR",
      currentIsAvailable: query.isAvailable,
      foundPrice: query.foundPrice,
      priceExceeded: query.priceExceeded,
      errorMessage: `DB_WRITE_FAILED: ${dbErr.message}`,
      errorCategory: "DB_ERROR",
    };
  }
}

/**
 * Handles API fetch errors for all queries in the group.
 * Preserves previous isAvailable/foundPrice/foundSection during errors
 * (matching existing runQuery behavior).
 *
 * @param {Array<object>} queries - The grouped queries
 * @param {object} errorResult - Error details from the fetch attempt
 * @param {number} startTime - Timestamp when fetch started
 * @returns {Promise<Array<object>>} Array of error results
 */
async function handleGroupError(queries, errorResult, startTime) {
  const latencyMs = Date.now() - startTime;
  const results = [];

  console.error(
    `[runQueryGroup] ❌ Grouped check FAILED (eventId=${queries[0].eventId}, domain=${queries[0].domain}): ${errorResult.errorMessage}`,
  );

  for (const query of queries) {
    try {
      // Retain previous availability state during errors (prevents notification spam)
      const updatedQuery = await prisma.query.update({
        where: { id: query.id },
        data: {
          status: "ERROR",
          lastErrorMessage: errorResult.errorMessage,
          lastCheckedAt: new Date(),
          // isAvailable, foundPrice, foundSection, priceExceeded are RETAINED
        },
      });

      await prisma.checkResult.create({
        data: {
          queryId: query.id,
          status: "ERROR",
          isAvailable: query.isAvailable ?? false,
          foundPrice: query.foundPrice ?? null,
          priceExceeded: query.priceExceeded ?? false,
          foundSection: query.foundSection ?? null,
          placesCount: query.placesCount ?? null,
          eventName: query.eventName,
          httpStatus: errorResult.httpStatus || null,
          errorMessage: errorResult.errorMessage,
          latencyMs,
        },
      });

      results.push({
        ...updatedQuery,
        updatedQuery: updatedQuery,
        previousStatus: query.status,
        previousIsAvailable: query.isAvailable,
        currentStatus: "ERROR",
        currentIsAvailable: query.isAvailable,
        foundPrice: query.foundPrice,
        priceExceeded: query.priceExceeded,
        errorMessage: errorResult.errorMessage,
        errorCategory: errorResult.errorCategory || "UNKNOWN",
      });
    } catch (dbErr) {
      console.error(
        `[runQueryGroup] DB write failed for error state (query ${query.id}):`,
        dbErr.message,
      );
      results.push({
        ...query,
        updatedQuery: query,
        previousStatus: query.status,
        previousIsAvailable: query.isAvailable,
        currentStatus: "ERROR",
        currentIsAvailable: query.isAvailable,
        errorMessage: errorResult.errorMessage,
        errorCategory: errorResult.errorCategory || "UNKNOWN",
      });
    }
  }

  return results;
}
