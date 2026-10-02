import { buildPlatformOutput, extractPlatformId, PLATFORM_META } from "./platformMatching";
import { buildStep4Output } from "./step4";

/* ======================================================================
 * Adım 5–6 — fiyat dönüşümü ve POST /api/pricing-listings payload'ı (§5.4)
 * ====================================================================== */

export const BROKERS = ["Cafer", "Kadir", "Okan", "Gizem"];

/** "180", "180.5", "180,50", "1.250,00" → EUR cent (tam sayı); geçersizse null */
export function parseEuroToCents(text) {
  let t = String(text ?? "").trim().replace(/\s|€/g, "");
  if (!t) return null;
  // "1.250,50" (TR/DE) → "1250.50"; "1,250.50" (EN) → "1250.50"
  if (t.includes(",") && t.includes(".")) {
    t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  } else if (/^\d{1,3}([.,]\d{3})+$/.test(t)) {
    // "1.250" / "1,250" → bin ayracı
    t = t.replace(/[.,]/g, "");
  } else {
    t = t.replace(",", ".");
  }
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents > 0 ? cents : null;
}

/** Adım 4'te onaylanan kategoriler (Adım 5'te fiyatlandırılır) */
export function pricedCategories(state) {
  return state.step4 ? buildStep4Output(state) : [];
}

export function isStep5Complete(state) {
  const rows = pricedCategories(state);
  if (!rows.length) return false;
  return rows.every((r) => {
    const p = state.step5.prices[r.id];
    return p && parseEuroToCents(p.dual) && parseEuroToCents(p.quad);
  });
}

/** Tüm sihirbaz adımlarından POST /api/pricing-listings gövdesi */
export function buildListingPayload(state) {
  const { masterEvent, primarySite, secondarySites } = buildPlatformOutput(state);
  const { event, platforms } = state;

  const viagogoEventUrl = secondarySites.viagogoEventUrl;
  const stubhubEventUrl = secondarySites.stubhubEventUrl;

  const urls = {
    primaryEventUrl: primarySite.primaryEventUrl,
    primarySeanceId: primarySite.primarySeanceId,
    ...secondarySites,
    viagogoEventId: event.viagogoEventId || extractPlatformId("viagogo", viagogoEventUrl),
    stubhubEventId: event.stubhubEventId || extractPlatformId("stubhub", stubhubEventUrl),
    tixstockMapUrl: secondarySites[PLATFORM_META.tixstock.urlField] ? platforms.tixstock?.mapUrl || null : null,
  };

  const categories = pricedCategories(state).map(({ id, ...row }) => ({
    ...row,
    listingPriceDual: parseEuroToCents(state.step5.prices[id]?.dual),
    listingPriceQuad: parseEuroToCents(state.step5.prices[id]?.quad),
  }));

  return {
    masterEvent,
    urls,
    description: state.step5.description.trim() || null,
    brooker: state.step6.brooker,
    categories,
  };
}
