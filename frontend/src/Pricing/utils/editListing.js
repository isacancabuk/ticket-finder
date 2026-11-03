import { apiFetch } from "../../api";
import { PLATFORM_META, PLATFORM_ORDER, initialPlatformState, platformSearchKey } from "./platformMatching";
import { SOURCE_PLATFORM, targetPlatforms, step4Key, buildStep4Output } from "./step4";
import { parseEuroToCents } from "./listingPayload";

/* ======================================================================
 * İlan Düzenleme (spec: header-inputs.md §3) — kayıtlı ilanı sihirbaz state'ine
 * çevirir ve PATCH gövdesini üretir. Modal doğrudan Adım 4 / Aşama 2'den açılır;
 * Adım 1–3 (tür, etkinlik, platform linkleri) kayıttan gelir ve düzenlenmez.
 * ====================================================================== */

/** 18050 → "180,50"; 18000 → "180" (Adım 5 kutucuklarında kullanıcı metni olarak) */
export function centsToEuroText(cents) {
  if (!Number.isFinite(cents)) return "";
  const euros = Math.floor(cents / 100);
  const rest = cents % 100;
  return rest ? `${euros},${String(rest).padStart(2, "0")}` : String(euros);
}

/** DB'de ", " ile birleştirilmiş section listesi → kod dizisi */
const splitSections = (text) =>
  text
    ? text
        .split(", ")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

/** GET /api/pricing-listings/:listingId kartı → sihirbaz state parçası (reducer LOAD_LISTING) */
export function buildEditState(listing) {
  const eventType = listing.eventType;
  const source = SOURCE_PLATFORM[eventType];

  const event = {
    eventName: listing.eventName || "",
    eventFullName: listing.eventFullName || "",
    eventDate: listing.eventDate || "",
    eventLocation: listing.eventLocation || "",
    eventCountry: listing.eventCountry || "",
    eventFootballLeague: listing.eventFootballLeague || null,
    eventFootballSeason: listing.eventFootballSeason || null,
    viagogoEventUrl: eventType === "CONCERT" ? listing.viagogoEventUrl : null,
    viagogoEventId: eventType === "CONCERT" ? listing.viagogoEventId : null,
    stubhubEventUrl: eventType === "FOOTBALL" ? listing.stubhubEventUrl : null,
    stubhubEventId: eventType === "FOOTBALL" ? listing.stubhubEventId : null,
    display: {},
  };

  // Adım 3: kayıtlı URL'si olan hedef platformlar dahil, diğerleri ("-") dışarıda
  const platforms = {};
  PLATFORM_ORDER[eventType].forEach((p) => {
    const url = listing[PLATFORM_META[p].urlField] || "";
    platforms[p] = {
      ...initialPlatformState(),
      status: url ? "found" : "notfound",
      url,
      enabled: Boolean(url),
      manual: true,
      seanceId: p === "ticketmaster" ? listing.primarySeanceId || null : null,
      seanceStatus: "ready",
      mapUrl: p === "tixstock" ? listing.tixstockMapUrl || null : null,
    };
  });

  const partial = { eventType, event, platforms };
  const platformsKey = platformSearchKey(partial);
  const withPlatforms = { ...partial, platformsKey };
  const targets = targetPlatforms(withPlatforms);
  const allPlatforms = [source, ...targets];

  // Adım 4: kategori satırları "kaynakta seçilmiş ve onaylanmış" gibi yüklenir
  const categories = listing.categories.map((row) => ({
    id: row.id,
    sourceName: row[`${source}OriginalCategory`] || row.category,
    name: row.category,
    included: true,
    sections: splitSections(row[`${source}Sections`]),
    targets: Object.fromEntries(
      targets.map((p) => [
        p,
        {
          originalCategory: row[`${p}OriginalCategory`] || null,
          sections: splitSections(row[`${p}Sections`]),
          // Otomatik eşleştirme kayıtlı eşleşmenin üzerine yazmasın
          touched: true,
          saved: true,
        },
      ])
    ),
  }));

  return {
    ...withPlatforms,
    editing: {
      listingId: listing.listingId,
      rowIds: listing.categories.map((r) => r.id),
    },
    step4: {
      key: step4Key(withPlatforms),
      stage: 2,
      initialized: true,
      pendingLoad: true, // manifestler Adım 4 bileşeni açılınca çekilir
      manifests: Object.fromEntries(allPlatforms.map((p) => [p, { status: "loading", tree: null, error: null }])),
      categories,
      activeCategoryId: categories[0]?.id || null,
      activeReviewCategoryId: categories[0]?.id || null,
      reviewIndex: 0,
      // Düzenlemede tüm siteleri yeniden gezmek zorunlu değil (§3.1.2 Hızlı Devam)
      visited: targets,
    },
    step5: {
      description: listing.description || "",
      prices: Object.fromEntries(
        listing.categories.map((r) => [
          r.id,
          { dual: centsToEuroText(r.listingPriceDual), quad: centsToEuroText(r.listingPriceQuad) },
        ])
      ),
      // Önerilen fiyat (backend-scheduler.md §10 Karar 9): source site ortalaması × 2, aralık × 1,75 – × 2,25
      suggestions: Object.fromEntries(
        listing.categories.map((r) => [
          r.id,
          {
            dual: r.suggestedDual != null ? { suggested: r.suggestedDual, range: r.suggestedRangeDual } : null,
            quad: r.suggestedQuad != null ? { suggested: r.suggestedQuad, range: r.suggestedRangeQuad } : null,
          },
        ])
      ),
    },
    step6: { brooker: listing.brooker || null, submitting: false, error: null },
  };
}

/** GET /api/pricing-listings/:listingId → LOAD_LISTING için sihirbaz state'i */
export async function loadListingForEdit(listingId) {
  const res = await apiFetch(`/pricing-listings/${encodeURIComponent(listingId)}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return buildEditState(body);
}

/** §3.1.5 — PATCH /api/pricing-listings/:listingId gövdesi */
export function buildUpdatePayload(state) {
  const rowIds = new Set(state.editing.rowIds);
  const categories = buildStep4Output(state).map(({ id, ...row }) => ({
    ...(rowIds.has(id) ? { id } : {}), // id yoksa backend yeni satır açar
    ...row,
    listingPriceDual: parseEuroToCents(state.step5.prices[id]?.dual),
    listingPriceQuad: parseEuroToCents(state.step5.prices[id]?.quad),
  }));

  return {
    description: state.step5.description.trim() || null,
    brooker: state.step6.brooker,
    categories,
  };
}
