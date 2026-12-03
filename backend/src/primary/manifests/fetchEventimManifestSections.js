import axios from "axios";
import {
  getEventimTokens,
  proxyEventimJson,
  fetchEventimSubBlockEntrances,
} from "../utils/eventimTokenProvider.js";
import {
  buildEventimV7Urls,
  EVENTIM_V7_HEADERS,
} from "../utils/ticketoneHelpers.js";
import {
  buildSeeTicketsManifestSections,
  getEventimPortalInfo,
} from "../utils/seeticketsParser.js";
import {
  cacheVenueSections,
  getCachedVenueSections,
} from "../utils/venueSectionCache.js";

function formatMoney(priceCents, priceEur, formattedPrice, symbol) {
  if (formattedPrice) {
    return String(formattedPrice).replace(/\u00A0/g, " ").trim();
  }
  const val = priceCents != null ? priceCents / 100 : priceEur || 0;
  return `${symbol}${val.toFixed(2)}`;
}

/**
 * Deduplicates CTS Eventim price categories (which may appear multiple times with
 * different prices/availability — e.g. 2x "Circle Seated") and merges price ranges.
 */
function buildCategorySections(categories, symbol, { withStatusIcon = false } = {}) {
  const byName = new Map();
  for (const pc of categories || []) {
    if (!pc?.name) continue;
    const upper = pc.name.toUpperCase().trim();
    let entry = byName.get(upper);
    if (!entry) {
      entry = {
        name: pc.name.trim(),
        code: upper,
        available: false,
        minCents: null,
        maxCents: null,
        singleFormatted: null,
      };
      byName.set(upper, entry);
    }
    if (pc.available) entry.available = true;
    const cents =
      pc.priceCents != null
        ? pc.priceCents
        : pc.priceEur > 0
          ? Math.round(pc.priceEur * 100)
          : null;
    if (cents != null && cents > 0) {
      if (entry.minCents == null || cents < entry.minCents) {
        entry.minCents = cents;
        entry.singleFormatted = pc.formattedPrice || null;
      }
      if (entry.maxCents == null || cents > entry.maxCents) {
        entry.maxCents = cents;
      }
    }
  }

  const out = [];
  for (const entry of byName.values()) {
    let priceLabel = "";
    if (entry.minCents != null) {
      if (entry.maxCents != null && entry.maxCents !== entry.minCents) {
        priceLabel = `${formatMoney(entry.minCents, null, null, symbol)} - ${formatMoney(entry.maxCents, null, null, symbol)}`;
      } else {
        priceLabel = formatMoney(entry.minCents, null, entry.singleFormatted, symbol);
      }
    }
    const prefix = withStatusIcon ? (entry.available ? "✅ " : "❌ ") : "";
    const displayName = priceLabel
      ? `${prefix}${entry.name} (${priceLabel})`
      : `${prefix}${entry.name}`;
    out.push({ code: entry.code, name: displayName });
  }
  return out;
}

/**
 * Fetches manifest sections (price categories + bookable seated & GA blocks)
 * for Eventim DE, Eventim UK, and See Tickets UK v2 events.
 */
export async function fetchEventimManifestSections({ eventId, eventUrl }) {
  try {
    const portalInfo = getEventimPortalInfo(eventUrl);
    let tokens = await getEventimTokens(eventUrl);
    const { seatmapOptions, priceCategories, metadata } = tokens;

    // ── SEE TICKETS UK v2 ────────────────────────────────────────────
    if (tokens.engine === "seetickets" || portalInfo.engine === "seetickets") {
      const venueName =
        tokens.seeTicketsData?.metadata?.venueName ||
        tokens.metadata?.eventLocation ||
        metadata?.eventLocation;
      const venueCached = venueName ? await getCachedVenueSections(venueName) : null;
      const { sections, liveBlockNames } = buildSeeTicketsManifestSections(
        tokens.seeTicketsData,
        venueCached,
      );

      if (venueName && liveBlockNames.length > 0) {
        cacheVenueSections(venueName, sections, liveBlockNames).catch(() => {});
      }

      console.log(
        `[fetchEventimManifestSections] 🎫 SeeTickets returning ${sections.length} sections (${liveBlockNames.length} live blocks)`,
      );
      return { success: true, sections };
    }

    // ── CTS EVENTIM (DE & UK) ────────────────────────────────────────
    const currSym = portalInfo.symbol || "€";
    const origin = portalInfo.origin || "https://www.eventim.de";
    const locale = portalInfo.portal === "UK" ? "en" : "de";

    async function buildLiteModeResult(tkns) {
      const cats = tkns.priceCategories || [];
      const meta = tkns.metadata || metadata;
      const sections = buildCategorySections(cats, currSym, { withStatusIcon: true });
      const seenNames = new Set(sections.map((s) => s.code));

      const venueName = meta?.eventLocation;
      if (venueName) {
        const cached = await getCachedVenueSections(venueName);
        if (cached) {
          sections.push({
            code: "__VENUE_HEADER__",
            name: `── 📍 Mekan Bölümleri (${cached.rawVenueName}) ──`,
            isHeader: true,
          });
          for (const blockName of cached.blockNames) {
            const upper = blockName.toUpperCase();
            if (!seenNames.has(upper)) {
              seenNames.add(upper);
              sections.push({ code: upper, name: blockName });
            }
          }
        }
      }

      return { success: true, sections };
    }

    if (!seatmapOptions || !seatmapOptions.mappingUrl) {
      return buildLiteModeResult(tokens);
    }

    const fetchSeatmapAndMapping = async (tkns) => {
      const { seatmapUrl, mappingUrl } = buildEventimV7Urls(tkns.seatmapOptions);
      const headers = EVENTIM_V7_HEADERS(tkns.userAgent, origin, eventUrl);
      const getJson = async (url) => {
        try {
          return (await axios.get(url, { headers, timeout: 15000 })).data;
        } catch (err) {
          if (err.response?.status === 403 || err.response?.status === 401) {
            const proxied = await proxyEventimJson(url, origin).catch(() => null);
            if (proxied) return proxied;
          }
          throw err;
        }
      };

      const [seatmapData, mappingData] = await Promise.all([
        getJson(seatmapUrl),
        getJson(mappingUrl),
      ]);
      return { seatmapData, mappingData, seatmapUrl, headers };
    };

    let seatmapData = null;
    let mappingData = null;
    let seatmapUrl = null;
    let v7Headers = null;

    try {
      ({ seatmapData, mappingData, seatmapUrl, headers: v7Headers } =
        await fetchSeatmapAndMapping(tokens));
    } catch (err) {
      if (err.response?.status === 403 || err.response?.status === 401) {
        tokens = await getEventimTokens(eventUrl, true);
        if (!tokens.seatmapOptions || !tokens.seatmapOptions.mappingUrl) {
          return buildLiteModeResult(tokens);
        }
        try {
          ({ seatmapData, mappingData, seatmapUrl, headers: v7Headers } =
            await fetchSeatmapAndMapping(tokens));
        } catch {
          return buildLiteModeResult(tokens);
        }
      } else {
        return buildLiteModeResult(tokens);
      }
    }

    // Collect mapped GA IDs (excluding unmapped decorative blocks)
    const mappedGaIds = new Set();
    let gaId = 0;
    let gaCol1 = 0;
    let gaPc = 0;
    for (const g of mappingData?.generalAdmissions || []) {
      gaId += g[0];
      gaCol1 += g[1];
      gaPc += g[2];
      if (gaPc > 0) mappedGaIds.add(gaId);
    }

    const allBlocks = (seatmapData?.areas || []).flatMap((a) => a?.blocks || []);
    const bookableBlocks = allBlocks.filter(
      (b) =>
        (Array.isArray(b?.rows) && b.rows.length > 0) ||
        (b?.generalAdmissions || []).some((ga) => mappedGaIds.has(ga?.id)),
    );

    // Fetch per-block sub-blocks (`seatInfos[].entrance`, e.g. "Circle Block 1" .. "Circle Block 11")
    const subBlocksByBlockId = await fetchEventimSubBlockEntrances({
      seatmapData,
      seatmapUrl,
      headers: v7Headers,
      origin,
      locale,
    });

    const freshPriceCategories =
      tokens.priceCategories || priceCategories || [];
    const sections = buildCategorySections(freshPriceCategories, currSym, {
      withStatusIcon: Boolean(tokens.seatmapOptions?.fromResaleWidget),
    });
    const seenNames = new Set(sections.map((s) => s.code));

    // Bookable seated + GA blocks + expanded sub-blocks (including sold-out resalewidget events)
    const blockNames = [];
    const sortedBlocks = [...bookableBlocks].sort((a, b) => {
      const na = String(a?.name || a?.description || "").trim();
      const nb = String(b?.name || b?.description || "").trim();
      return na.localeCompare(nb, locale, { numeric: true });
    });

    for (const blk of sortedBlocks) {
      const name = String(blk?.name || blk?.description || "").trim();
      if (!name) continue;
      const upper = name.toUpperCase();
      if (!seenNames.has(upper)) {
        seenNames.add(upper);
        sections.push({ code: upper, name });
        blockNames.push(name);
      }

      const subInfo = blk?.id != null ? subBlocksByBlockId.get(blk.id) : null;
      if (subInfo?.entrances?.length >= 2) {
        for (const subName of subInfo.entrances) {
          const subUpper = subName.toUpperCase();
          if (!seenNames.has(subUpper)) {
            seenNames.add(subUpper);
            sections.push({ code: subUpper, name: subName });
            blockNames.push(subName);
          }
        }
      }
    }

    const venueName =
      metadata?.eventLocation || tokens.metadata?.eventLocation;
    if (venueName && blockNames.length > 0) {
      cacheVenueSections(venueName, sections, blockNames).catch(() => {});
    } else if (venueName && blockNames.length === 0) {
      const cached = await getCachedVenueSections(venueName);
      if (cached?.blockNames?.length > 0) {
        sections.push({
          code: "__VENUE_HEADER__",
          name: `── 📍 Mekan Bölümleri (${cached.rawVenueName}) ──`,
          isHeader: true,
        });
        for (const name of cached.blockNames) {
          const upper = name.toUpperCase();
          if (!seenNames.has(upper)) {
            seenNames.add(upper);
            sections.push({ code: upper, name });
          }
        }
      }
    }

    console.log(
      `[fetchEventimManifestSections] ✅ Returning ${sections.length} sections (${blockNames.length} blocks + ${freshPriceCategories.length} categories, portal=${portalInfo.portal})`,
    );

    return { success: true, sections };
  } catch (err) {
    console.error(
      `[fetchEventimManifestSections] ❌ Error: ${err.message}`,
    );
    const isHarvesterUnavailable = /güvenlik bloğu|HARVESTER_DOWN|soğumada|cooldown|Access Denied/i.test(
      err.message || "",
    );
    return {
      success: false,
      ...(isHarvesterUnavailable ? { status: 503 } : {}),
      sections: [],
      error: `Eventim manifest sections failed: ${err.message}`,
    };
  }
}
