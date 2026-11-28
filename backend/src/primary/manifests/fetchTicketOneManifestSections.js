import axios from "axios";
import { getTicketOneTokens } from "../utils/ticketoneTokenProvider.js";
import {
  buildEventimV7Urls,
  EVENTIM_V7_HEADERS,
} from "../utils/ticketoneHelpers.js";
import {
  cacheVenueSections,
  getCachedVenueSections,
} from "../utils/venueSectionCache.js";

/**
 * Fetches manifest sections (block names + price categories) for a TicketOne event
 * using Eventim Seatmap API v7.
 */
export async function fetchTicketOneManifestSections({ eventId, eventUrl }) {
  try {
    let tokens = await getTicketOneTokens(eventUrl);
    const { seatmapOptions, priceCategories, metadata } = tokens;

    async function buildLiteModeResult(tkns) {
      const cats = tkns.priceCategories || [];
      const meta = tkns.metadata || metadata;
      const sections = [];
      const seenNames = new Set();

      for (const pc of cats) {
        const availIcon = pc.available ? "✅" : "❌";
        const priceStr = pc.formattedPrice || `€${pc.priceEur.toFixed(2)}`;
        const displayName = `${availIcon} ${pc.name} (${priceStr})`;
        const upper = pc.name.toUpperCase();
        if (!seenNames.has(upper)) {
          seenNames.add(upper);
          sections.push({ code: upper, name: displayName });
        }
      }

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
          console.log(
            `[fetchTicketOneManifestSections] 📍 Added ${cached.blockNames.length} cached venue sections from "${cached.rawVenueName}"`,
          );
        } else {
          console.log(
            `[fetchTicketOneManifestSections] ℹ️ No cached venue data for "${venueName}".`,
          );
        }
      }

      console.log(
        `[fetchTicketOneManifestSections] ✅ Lite mode: returning ${sections.length} sections`,
      );
      return { success: true, sections };
    }

    if (tokens.liteMode || !seatmapOptions) {
      console.log(
        `[fetchTicketOneManifestSections] 🔄 Lite mode for event ${eventId} — using page-level data`,
      );
      return buildLiteModeResult(tokens);
    }

    const fetchSeatmapAndMapping = async (tkns) => {
      const { seatmapUrl, mappingUrl } = buildEventimV7Urls(tkns.seatmapOptions);
      const headers = EVENTIM_V7_HEADERS(
        tkns.userAgent,
        "https://www.ticketone.it",
        eventUrl,
      );
      const [seatmapRes, mappingRes] = await Promise.all([
        axios.get(seatmapUrl, { headers, timeout: 15000 }),
        axios.get(mappingUrl, { headers, timeout: 15000 }),
      ]);
      return { seatmapData: seatmapRes.data, mappingData: mappingRes.data };
    };

    let seatmapData = null;
    let mappingData = null;

    try {
      ({ seatmapData, mappingData } = await fetchSeatmapAndMapping(tokens));
    } catch (err) {
      if (err.response?.status === 403 || err.response?.status === 401) {
        console.warn(
          `[fetchTicketOneManifestSections] Eventim v7 ${err.response.status} — refreshing tokens...`,
        );
        tokens = await getTicketOneTokens(eventUrl, true);
        if (tokens.liteMode || !tokens.seatmapOptions) {
          return buildLiteModeResult(tokens);
        }
        try {
          ({ seatmapData, mappingData } = await fetchSeatmapAndMapping(tokens));
        } catch (retryErr) {
          console.warn(
            `[fetchTicketOneManifestSections] Eventim v7 retry failed (${retryErr.response?.status || retryErr.message}) — falling back to lite mode`,
          );
          return buildLiteModeResult(tokens);
        }
      } else {
        console.warn(
          `[fetchTicketOneManifestSections] Eventim v7 failed (${err.response?.status || err.message}) — falling back to lite mode`,
        );
        return buildLiteModeResult(tokens);
      }
    }

    // Collect mapped GA IDs so unmapped decorative blocks (Disabili, Sky Box, Upgrade, VIP 1) are filtered out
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

    const sections = [];
    const seenNames = new Set();

    // 1. Add price categories (adult Intero price via leadingTicketType)
    const freshPriceCategories =
      tokens.priceCategories || priceCategories || [];
    for (const pc of freshPriceCategories) {
      const displayName = pc.formattedPrice
        ? `${pc.name} (${pc.formattedPrice})`
        : `${pc.name} (€${pc.priceEur.toFixed(2)})`;
      const upper = pc.name.toUpperCase();
      if (!seenNames.has(upper)) {
        seenNames.add(upper);
        sections.push({
          code: upper,
          name: displayName,
        });
      }
    }

    // 2. Add sorted bookable block names
    const blockNames = [];
    const sortedBlockNames = bookableBlocks
      .map((b) => String(b?.name || b?.description || "").trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, "it", { numeric: true }));

    for (const name of sortedBlockNames) {
      const upper = name.toUpperCase();
      if (!seenNames.has(upper)) {
        seenNames.add(upper);
        sections.push({
          code: upper,
          name,
        });
        blockNames.push(name);
      }
    }

    // 3. Cache real bookable block names by venue
    const venueName =
      metadata?.eventLocation || tokens.metadata?.eventLocation;
    if (venueName && blockNames.length > 0) {
      cacheVenueSections(venueName, sections, blockNames).catch((err) => {
        console.warn(
          `[fetchTicketOneManifestSections] ⚠️ Failed to cache venue sections: ${err.message}`,
        );
      });
    }

    console.log(
      `[fetchTicketOneManifestSections] ✅ Returning ${sections.length} sections (${blockNames.length} blocks + ${freshPriceCategories.length} categories)`,
    );

    return { success: true, sections };
  } catch (err) {
    console.error(
      `[fetchTicketOneManifestSections] ❌ Error: ${err.message}`,
    );
    const isHarvesterUnavailable = /güvenlik bloğu|HARVESTER_DOWN|soğumada|cooldown|Access Denied/i.test(
      err.message || "",
    );
    return {
      success: false,
      ...(isHarvesterUnavailable ? { status: 503 } : {}),
      sections: [],
      error: `TicketOne manifest sections failed: ${err.message}`,
    };
  }
}
