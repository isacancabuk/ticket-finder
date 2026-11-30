import { fetchFeverPlanState } from "../utils/feverClient.js";

/**
 * Fetches available ticket sections/categories for a Fever plan.
 * Supports both live events (LEVEL_TICKET_SELECTOR_SESSIONS with fee-inclusive
 * lowest available price per section) and sold-out events (.generic-tabs fallback).
 *
 * @param {object} opts
 * @param {string} opts.eventId - Numeric Fever plan ID
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string, status?: number}>}
 */
export async function fetchFeverManifestSections({ eventId }) {
  try {
    const plan = await fetchFeverPlanState(eventId);
    if (!plan.ok) {
      return {
        success: false,
        status: plan.httpStatus === 404 ? 404 : 502,
        error: plan.errorMessage || "Fever bölümleri alınamadı",
      };
    }

    if (plan.leaves.length > 0) {
      const groups = new Map();
      for (const leaf of plan.leaves) {
        if (!groups.has(leaf.sectionCode)) {
          groups.set(leaf.sectionCode, []);
        }
        groups.get(leaf.sectionCode).push(leaf);
      }

      const sections = [];
      for (const [sectionCode, group] of groups.entries()) {
        const available = group.filter(
          (l) => l.hasAvailableTickets && l.availableTickets > 0 && l.totalPriceCents != null
        );
        const minPrice =
          available.length > 0
            ? Math.min(...available.map((l) => l.totalPriceCents))
            : null;
        const currency = group.find((l) => l.currency)?.currency || plan.priceCurrency || "EUR";
        sections.push({
          code: sectionCode,
          name:
            minPrice != null
              ? `${sectionCode} (${(minPrice / 100).toFixed(2)} ${currency})`
              : `${sectionCode} (Tükendi)`,
        });
      }

      return { success: true, sections };
    }

    if (plan.tabs.length > 0) {
      const sections = plan.tabs.map((t) => ({
        code: t.label,
        name:
          t.alt && t.alt.toLowerCase() !== t.label.toLowerCase()
            ? `${t.alt} (Tükendi)`
            : `${t.label} (Tükendi)`,
      }));
      return { success: true, sections };
    }

    if (plan.isWaitlist) {
      return {
        success: false,
        status: 404,
        error:
          "Bu link Fever Waitlist (bekleme listesi) sayfasıdır; bölüm listesi yok. Bölümü boş bırakıp Tümü olarak takip edebilir veya asıl etkinlik linkini (/m/830101 gibi) kullanabilirsiniz.",
      };
    }

    return { success: true, sections: [] };
  } catch (err) {
    return {
      success: false,
      status: 500,
      error: err?.message || "Fever manifest hatası",
    };
  }
}
