import prisma from "../../prisma.js";
import { SITE_FIELDS } from "./getNextSecondaryQuery.js";
import { fetchViagogoAvailability } from "../fetch/fetchViagogoAvailability.js";
import { fetchStubhubAvailability } from "../fetch/fetchStubhubAvailability.js";
import { fetchGigsbergAvailability } from "../fetch/fetchGigsbergAvailability.js";
import { fetchVividAvailability } from "../fetch/fetchVividAvailability.js";
import { fetchTicomboAvailability } from "../fetch/fetchTicomboAvailability.js";
import { fetchTixstockAvailability } from "../fetch/fetchTixstockAvailability.js";
import { sendSecondaryTelegramMessage } from "../services/sendSecondaryTelegramMessage.js";
import { buildSecondaryTelegramMessage } from "../services/buildSecondaryTelegramMessage.js";
import { isDateExpired } from "../../shared/dateUtils.js";

/* ======================================================================
 * Fetcher Registry — add new site fetchers here
 * ====================================================================== */
const SITE_FETCHERS = {
  viagogo:  fetchViagogoAvailability,
  stubhub:  fetchStubhubAvailability,
  gigsberg: fetchGigsbergAvailability,
  vivid:    fetchVividAvailability,
  ticombo:  fetchTicomboAvailability,
  tixstock: fetchTixstockAvailability,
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
  tixstock: { price: "tixstockPrice", currency: "tixstockCurrency" },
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

  // Auto-expire check: if eventDate is present and has passed, stop query immediately without scraping
  if (query.eventDate && isDateExpired(query.eventDate)) {
    console.log(
      `[secondary:${site}] ⏰ Event date has passed (${query.eventDate}) for "${eventName}" (${shortId}) — auto-stopping query`
    );
    await prisma.secondaryQuery.update({
      where: { id },
      data: { status: "STOPPED", isActive: false },
    });
    return { success: false, errorMessage: "Event date has passed (auto-stopped)" };
  }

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
    };

    let sitePrice = null;

    // Save site-specific price and foundSection
    if (siteConfig) {
      if (siteConfig.priceField) {
        sitePrice = result[siteConfig.priceField] ?? result.foundPrice ?? null;
        updateData[siteConfig.priceField] = sitePrice;
      }
      if (siteConfig.currencyField) {
        const siteCurrency = result[siteConfig.currencyField] ?? null;
        if (siteCurrency) {
          updateData[siteConfig.currencyField] = siteCurrency;
        }
      }
      if (siteConfig.foundSectionField) {
        updateData[siteConfig.foundSectionField] = result.foundSection || null;
      }
      if (siteConfig.placesCountField) {
        updateData[siteConfig.placesCountField] = result.placesCount ?? null;
      }
      if (siteConfig.totalPlacesCountField) {
        updateData[siteConfig.totalPlacesCountField] = result.totalPlacesCount ?? null;
      }
      if (siteConfig.errorField) {
        updateData[siteConfig.errorField] = null; // Clear site error on success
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

    // Card-level display fields (placesCount, foundSection, etc.) update when this site is the bestSite or viagogo fallback
    if (bestSite === site || (!bestSite && site === "viagogo")) {
      updateData.foundSection = result.foundSection || null;
      updateData.placesCount = result.placesCount;
      updateData.totalPlacesCount = result.totalPlacesCount;
      if (result.foundQuantity !== undefined) updateData.foundQuantity = result.foundQuantity;
    }

    const updatedQuery = await prisma.secondaryQuery.update({
      where: { id },
      data: updateData,
    });

    // ── Telegram notification for secondary queries ──────────────
    // Notify only when:
    //   1. telegramNotify is enabled for this query
    //   2. Previous state was NOT available, now it IS available
    if (query.telegramNotify && !query.isAvailable && isAvailableOverall) {
      try {
        const message = buildSecondaryTelegramMessage(updatedQuery);
        await sendSecondaryTelegramMessage(message);
        console.log(`    📩 Telegram bildirimi gönderildi (secondary)`);
      } catch (notifyErr) {
        console.error(`    ⚠️ Telegram bildirim hatası:`, notifyErr.message);
      }
    }

    // Log the check result for this specific site
    const siteIsAvailable = result.isAvailable ?? false;
    const siteStatus = siteIsAvailable ? "FOUND" : (result.priceExceeded ? "FOUND" : "FINDING");

    await prisma.secondaryCheckResult.create({
      data: {
        queryId: id,
        status: siteStatus,
        isAvailable: siteIsAvailable,
        foundPrice: sitePrice,
        priceExceeded: Boolean(result.priceExceeded),
        foundSection: result.foundSection || null,
        placesCount: result.placesCount ?? 0,
        totalPlacesCount: result.totalPlacesCount ?? null,
        foundQuantity: result.foundQuantity ?? null,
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
    // Single site error — do NOT drop overall query status to ERROR unless no other site is working!
    const updateData = {
      lastCheckedAt: now,
    };

    if (siteConfig) {
      if (siteConfig.priceField) updateData[siteConfig.priceField] = null;
      if (siteConfig.foundSectionField) updateData[siteConfig.foundSectionField] = null;
      if (siteConfig.placesCountField) updateData[siteConfig.placesCountField] = null;
      if (siteConfig.totalPlacesCountField) updateData[siteConfig.totalPlacesCountField] = null;
      if (siteConfig.errorField) updateData[siteConfig.errorField] = result.errorMessage || "Hata";
    }

    // Re-compute best price among remaining active sites
    const { bestPrice, bestSite } = computeBestPrice(query, site, null);

    updateData.foundPrice = bestPrice;
    updateData.bestSite = bestSite;

    if (bestPrice != null) {
      const isExceeded = maxPrice != null && bestPrice > maxPrice;
      updateData.isAvailable = !isExceeded;
      updateData.priceExceeded = isExceeded;
      updateData.status = "FINDING";
    } else {
      // Keep FINDING unless user manually stopped
      updateData.isAvailable = false;
      updateData.priceExceeded = false;
      updateData.status = query.status === "STOPPED" ? "STOPPED" : "FINDING";
    }

    await prisma.secondaryQuery.update({
      where: { id },
      data: updateData,
    });

    await prisma.secondaryCheckResult.create({
      data: {
        queryId: id,
        status: "ERROR",
        isAvailable: false,
        foundPrice: null,
        site,
        errorMessage: result.errorMessage,
        latencyMs: result.latencyMs,
      },
    });

    console.error(
      `    ❌ HATA [${site}]: ${result.errorMessage} (${result.latencyMs}ms)`
    );
    console.log(`═══ [/${shortId}] ═══\n`);
  }

  return result;
}
