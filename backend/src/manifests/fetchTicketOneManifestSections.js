import axios from "axios";
import { getTicketOneTokens } from "../utils/ticketoneTokenProvider.js";
import { buildSeatMapUrl } from "../utils/ticketoneHelpers.js";
import {
  cacheVenueSections,
  getCachedVenueSections,
} from "../utils/venueSectionCache.js";

/**
 * Fetches manifest sections (block names + price categories) for a TicketOne event.
 * Used by the /manifest-sections endpoint so the user can select sections in the UI.
 *
 * Strategy:
 * 1. Harvest tokens (or use cached)
 * 2. If FULL mode (seatmapOptions available):
 *    a. Call SeatMapHandler(areaId=0) to get block names
 *    b. Return price categories + block names
 *    c. Cache sections by venue name for future reuse
 * 3. If LITE mode (seatmapOptions null — sold-out event):
 *    a. Return price categories with availability indicators
 *    b. Look up cached venue sections from another event at the same venue
 *    c. Append cached venue sections if found
 *
 * @param {{ eventId: string, eventUrl: string }} params
 * @returns {Promise<{ success: boolean, sections: string[], error?: string }>}
 */
export async function fetchTicketOneManifestSections({ eventId, eventUrl }) {
  try {
    let tokens = await getTicketOneTokens(eventUrl);
    const { seatmapOptions, priceCategories, userAgent, metadata } = tokens;

    // Helper: build lite mode result (used from initial check AND error fallbacks)
    async function buildLiteModeResult(tkns) {
      const cats = tkns.priceCategories || [];
      const meta = tkns.metadata || metadata;
      const sections = [];
      const seenNames = new Set();

      // 1. Add price categories with availability indicators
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

      // 2. Try to find cached venue sections from another event at the same venue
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
            `[fetchTicketOneManifestSections] 📍 Added ${cached.blockNames.length} cached venue sections from "${cached.rawVenueName}"`
          );
        } else {
          console.log(
            `[fetchTicketOneManifestSections] ℹ️ No cached venue data for "${venueName}". ` +
              `Add another event at this venue to populate the cache.`
          );
        }
      }

      console.log(
        `[fetchTicketOneManifestSections] ✅ Lite mode: returning ${sections.length} sections`
      );
      return { success: true, sections };
    }

    // ── LITE MODE ─────────────────────────────────────────────────
    if (tokens.liteMode || !seatmapOptions) {
      console.log(
        `[fetchTicketOneManifestSections] 🔄 Lite mode for event ${eventId} — using page-level data`
      );
      return buildLiteModeResult(tokens);
    }

    // ── FULL MODE ─────────────────────────────────────────────────
    const apiHeaders = {
      "User-Agent": userAgent,
      Accept: "application/json, text/plain, */*",
      Referer: eventUrl,
      Origin: "https://www.ticketone.it",
    };

    // Fetch SeatMapHandler for block names
    let blocks = [];

    try {
      const seatMapUrl = buildSeatMapUrl(seatmapOptions);
      const res = await axios.get(seatMapUrl, {
        headers: apiHeaders,
        timeout: 15000,
      });
      blocks = res.data?.blocks || [];
    } catch (err) {
      if (err.response?.status === 403) {
        console.warn(
          `[fetchTicketOneManifestSections] SeatMapHandler 403 — refreshing tokens...`
        );
        tokens = await getTicketOneTokens(eventUrl, true);

        // If refreshed tokens are lite mode, switch to lite mode path
        if (tokens.liteMode || !tokens.seatmapOptions) {
          console.log(
            `[fetchTicketOneManifestSections] 🔄 Refreshed tokens are lite mode — switching to lite path`
          );
          return buildLiteModeResult(tokens);
        }

        try {
          const retryUrl = buildSeatMapUrl(tokens.seatmapOptions);
          const retryRes = await axios.get(retryUrl, {
            headers: {
              ...apiHeaders,
              "User-Agent": tokens.userAgent,
            },
            timeout: 15000,
          });
          blocks = retryRes.data?.blocks || [];
        } catch (retryErr) {
          // Any retry failure (400, 403, network) → lite mode
          console.warn(
            `[fetchTicketOneManifestSections] SeatMapHandler retry failed (${retryErr.response?.status || retryErr.message}) — falling back to lite mode`
          );
          return buildLiteModeResult(tokens);
        }
      } else if (err.response?.status === 400) {
        // TDL connection error — use categories + venue cache
        console.warn(
          `[fetchTicketOneManifestSections] SeatMapHandler 400 (TDL error) — falling back to categories + venue cache`
        );
        return buildLiteModeResult(tokens);
      } else {
        console.error(
          `[fetchTicketOneManifestSections] SeatMapHandler error: ${err.message}`
        );
        // Fall through with empty blocks
      }
    }

    // ── Build section list ──────────────────────────────────────────
    const sections = [];
    const seenNames = new Set();

    // 1. Add price categories (with price info)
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

    // 2. Add block names (grouped by type or area)
    const blockNames = [];
    if (blocks.length > 0) {
      // Sort blocks by name for nice display
      const sortedBlockNames = blocks
        .map((b) => b.name)
        .filter((n) => n && n.trim())
        .sort((a, b) => a.localeCompare(b, "it", { numeric: true }));

      for (const name of sortedBlockNames) {
        const upper = name.toUpperCase();
        if (!seenNames.has(upper)) {
          seenNames.add(upper);
          sections.push({
            code: upper,
            name: name,
          });
          blockNames.push(name);
        }
      }
    }

    // 3. Cache venue sections for future reuse by other events at the same venue
    const venueName =
      metadata?.eventLocation ||
      tokens.metadata?.eventLocation;
    if (venueName && blockNames.length > 0) {
      // Cache the block names (not price categories — those are event-specific)
      cacheVenueSections(venueName, sections, blockNames).catch((err) => {
        console.warn(
          `[fetchTicketOneManifestSections] ⚠️ Failed to cache venue sections: ${err.message}`
        );
      });
    }

    console.log(
      `[fetchTicketOneManifestSections] ✅ Returning ${sections.length} sections ` +
        `(${blocks.length} blocks + ${freshPriceCategories.length} categories)`
    );

    return { success: true, sections };
  } catch (err) {
    console.error(
      `[fetchTicketOneManifestSections] ❌ Error: ${err.message}`
    );
    return {
      success: false,
      sections: [],
      error: `TicketOne manifest sections failed: ${err.message}`,
    };
  }
}
