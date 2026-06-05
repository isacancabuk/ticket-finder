import axios from "axios";
import { getTicketOneTokens } from "../utils/ticketoneTokenProvider.js";

/**
 * Fetches manifest sections (block names + price categories) for a TicketOne event.
 * Used by the /manifest-sections endpoint so the user can select sections in the UI.
 *
 * Strategy:
 * 1. Harvest tokens (or use cached)
 * 2. Call SeatMapHandler(areaId=0) to get block names
 * 3. Also return price categories from the HTML parse
 * 4. Combine both into a deduplicated section list
 * 5. If SeatMapHandler 403 → force refresh tokens and retry
 *
 * @param {{ eventId: string, eventUrl: string }} params
 * @returns {Promise<{ success: boolean, sections: string[], error?: string }>}
 */
export async function fetchTicketOneManifestSections({ eventId, eventUrl }) {
  try {
    let tokens = await getTicketOneTokens(eventUrl);
    const { seatmapOptions, priceCategories, userAgent } = tokens;

    const apiHeaders = {
      "User-Agent": userAgent,
      Accept: "application/json, text/plain, */*",
      Referer: eventUrl,
      Origin: "https://www.ticketone.it",
    };

    // ── Fetch SeatMapHandler for block names ────────────────────────
    let blocks = [];

    const buildSeatMapUrl = (opts) =>
      `${opts.server}/seatmap/api/SeatMapHandler` +
      `?smcVersion=v6.1&version=v6.2.11` +
      `&cType=${opts.cType}&cId=${opts.cId}` +
      `&evId=${opts.evId}` +
      `&a_holds=1&a_rowRules=1` +
      opts.additionalRequestParams +
      `&fun=json&areaId=0`;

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
        const retryUrl = buildSeatMapUrl(tokens.seatmapOptions);
        try {
          const retryRes = await axios.get(retryUrl, {
            headers: {
              ...apiHeaders,
              "User-Agent": tokens.userAgent,
            },
            timeout: 15000,
          });
          blocks = retryRes.data?.blocks || [];
        } catch (retryErr) {
          console.error(
            `[fetchTicketOneManifestSections] SeatMapHandler retry failed: ${retryErr.message}`
          );
        }
      } else {
        console.error(
          `[fetchTicketOneManifestSections] SeatMapHandler error: ${err.message}`
        );
      }
    }

    // ── Build section list ──────────────────────────────────────────
    const sections = [];
    const seenNames = new Set();

    // 1. Add price categories (with price info)
    const freshPriceCategories = tokens.priceCategories || priceCategories || [];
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
    if (blocks.length > 0) {
      // Sort blocks by name for nice display
      const blockNames = blocks
        .map((b) => b.name)
        .filter((n) => n && n.trim())
        .sort((a, b) => a.localeCompare(b, "it", { numeric: true }));

      for (const name of blockNames) {
        const upper = name.toUpperCase();
        if (!seenNames.has(upper)) {
          seenNames.add(upper);
          sections.push({
            code: upper,
            name: name,
          });
        }
      }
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
