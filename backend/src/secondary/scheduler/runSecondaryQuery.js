import prisma from "../../prisma.js";
import { SITE_FIELDS } from "./getNextSecondaryQuery.js";
import { fetchViagogoAvailability } from "../fetch/fetchViagogoAvailability.js";
import { fetchStubhubAvailability } from "../fetch/fetchStubhubAvailability.js";
import { fetchGigsbergAvailability } from "../fetch/fetchGigsbergAvailability.js";
import { fetchVividAvailability } from "../fetch/fetchVividAvailability.js";
import { fetchTicomboAvailability } from "../fetch/fetchTicomboAvailability.js";

/* ======================================================================
 * Fetcher Registry — add new site fetchers here
 * ====================================================================== */
const SITE_FETCHERS = {
  viagogo:  fetchViagogoAvailability,
  stubhub:  fetchStubhubAvailability,
  gigsberg: fetchGigsbergAvailability,
  vivid:    fetchVividAvailability,
  ticombo:  fetchTicomboAvailability,
  // tixstock: fetchTixStockAvailability,   ← future
};

/**
 * Maps site names to the price fields on SecondaryQuery that they update.
 */
const SITE_PRICE_FIELDS = {
  viagogo:  { price: "viagogoPrice",  currency: "viagogoCurrency" },
  stubhub:  { price: "stubhubPrice",  currency: "stubhubCurrency" },
  gigsberg: { price: "gigsbergPrice", currency: "gigsbergCurrency" },
  vivid:    { price: "vividPrice",    currency: "vividCurrency" },
  ticombo:  { price: "ticomboPrice",  currency: "ticomboCurrency" },
};

/**
 * Computes the overall best (minimum) price across all site-specific price fields.
 * Returns { bestPrice, bestSite } or { bestPrice: null, bestSite: null }.
 *
 * @param {object} currentQuery - The current SecondaryQuery record from DB
 * @param {string} currentSite - The site that just ran
 * @param {number|null} currentSitePrice - The price that was just found by this site
 */
function computeBestPrice(currentQuery, currentSite, currentSitePrice) {
  const sitePrices = [];

  for (const [siteKey, fields] of Object.entries(SITE_PRICE_FIELDS)) {
    let price;
    if (siteKey === currentSite) {
      price = currentSitePrice;
    } else {
      price = currentQuery[fields.price];
    }

    if (price != null && price > 0) {
      sitePrices.push({ site: siteKey, price });
    }
  }

  if (sitePrices.length === 0) {
    return { bestPrice: null, bestSite: null };
  }

  sitePrices.sort((a, b) => a.price - b.price);
  return { bestPrice: sitePrices[0].price, bestSite: sitePrices[0].site };
}

/**
 * Runs a single check for a SecondaryQuery using the specified site fetcher.
 *
 * Uses SITE_FIELDS to determine which URL and section fields to read
 * for the given site. This allows each site to have its own eventUrl
 * and section mapping on the same query record.
 *
 * @param {object} query - SecondaryQuery record from Prisma
 * @param {string} site - Site identifier ("viagogo", "stubhub", etc.)
 * @returns {Promise<object>} The fetcher result
 */
export async function runSecondaryQuery(query, site = "viagogo") {
  const { id, minSeats, maxPrice } = query;

  const fetcher = SITE_FETCHERS[site];
  if (!fetcher) {
    console.error(`[secondary-run] Unknown site: ${site}`);
    return { success: false, errorMessage: `Unknown site: ${site}` };
  }

  // Read URL and section from site-specific fields
  const siteConfig = SITE_FIELDS[site];
  if (!siteConfig) {
    console.error(`[secondary-run] No SITE_FIELDS config for: ${site}`);
    return { success: false, errorMessage: `No config for site: ${site}` };
  }

  const eventUrl = query[siteConfig.urlField];
  const section = query[siteConfig.sectionField];

  if (!eventUrl || !String(eventUrl).trim()) {
    return { success: false, errorMessage: `No URL configured for ${site}` };
  }

  const shortId = id.slice(0, 8);
  const eventName = query.eventName ? query.eventName.slice(0, 30) : "?";
  console.log(
    `\n═══ [secondary:${site}] ${eventName} (${shortId}) ═══`
  );
  console.log(
    `    section=${section || "ALL"} minSeats=${minSeats} maxPrice=${maxPrice ? (maxPrice/100).toFixed(2) + " EUR" : "∞"}`
  );

  const result = await fetcher({
    eventUrl,
    section,
    minSeats,
    maxPrice,
  });

  const now = new Date();
  const priceField = SITE_PRICE_FIELDS[site];

  if (result.success) {
    const updateData = {
      lastCheckedAt: now,
      lastErrorMessage: null,
    };

    // Determine site-specific price from result
    let sitePrice = null;
    if (priceField) {
      sitePrice = result[priceField.price] ?? result.foundPrice ?? null;
      updateData[priceField.price] = sitePrice;

      const siteCurrency = result[priceField.currency] ?? null;
      if (siteCurrency) {
        updateData[priceField.currency] = siteCurrency;
      }
    }

    // ── Compute overall best (minimum) price across all sites ──
    const { bestPrice, bestSite } = computeBestPrice(query, site, sitePrice);

    updateData.foundPrice = bestPrice;
    updateData.bestSite = bestSite;

    // Determine overall availability status based on the best price
    let isAvailableOverall = false;
    let priceExceededOverall = false;

    if (bestPrice != null) {
      if (maxPrice != null && bestPrice > maxPrice) {
        priceExceededOverall = true;
      } else {
        isAvailableOverall = true;
      }
    }

    updateData.isAvailable = isAvailableOverall;
    updateData.priceExceeded = priceExceededOverall;
    updateData.status = isAvailableOverall ? "FOUND" : "FINDING";

    // Card-level display fields (placesCount, foundSection, etc.) come from Viagogo or active site if Viagogo URL is missing
    if (site === "viagogo" || !query.eventUrl) {
      if (result.foundSection) updateData.foundSection = result.foundSection;
      updateData.placesCount = result.placesCount;
      updateData.totalPlacesCount = result.totalPlacesCount;
      if (result.foundQuantity !== undefined) updateData.foundQuantity = result.foundQuantity;
    }

    await prisma.secondaryQuery.update({
      where: { id },
      data: updateData,
    });

    // Log the check result
    await prisma.secondaryCheckResult.create({
      data: {
        queryId: id,
        status: updateData.status,
        isAvailable: updateData.isAvailable,
        foundPrice: sitePrice,
        priceExceeded: result.priceExceeded,
        foundSection: result.foundSection,
        placesCount: result.placesCount,
        totalPlacesCount: result.totalPlacesCount ?? null,
        foundQuantity: result.foundQuantity,
        site,
        latencyMs: result.latencyMs,
      },
    });

    const statusEmoji = isAvailableOverall ? "✅" : (priceExceededOverall ? "💰" : "🔍");
    const priceStr = bestPrice ? `${(bestPrice / 100).toFixed(2)} EUR` : "–";
    const siteStr = bestSite ? ` (${bestSite})` : "";
    console.log(
      `    ${statusEmoji} ${updateData.status} | best=${priceStr}${siteStr} | section=${result.foundSection ?? "–"} | ` +
      `listings=${result.placesCount} | toplam=${result.totalPlacesCount ?? "–"} | ${result.latencyMs}ms`
    );
    console.log(`═══ [/${shortId}] ═══\n`);
  } else {
    // Error — keep previous results
    await prisma.secondaryQuery.update({
      where: { id },
      data: {
        lastCheckedAt: now,
        status: "ERROR",
        lastErrorMessage: result.errorMessage,
      },
    });

    await prisma.secondaryCheckResult.create({
      data: {
        queryId: id,
        status: "ERROR",
        isAvailable: query.isAvailable,
        foundPrice: query.foundPrice,
        site,
        errorMessage: result.errorMessage,
        latencyMs: result.latencyMs,
      },
    });

    console.error(
      `    ❌ HATA: ${result.errorMessage} (${result.latencyMs}ms)`
    );
    console.log(`═══ [/${shortId}] ═══\n`);
  }

  return result;
}
