import { apiFetch } from "../../api";
import { PLATFORM_META, DEFAULT_SOURCE, initialPlatformState, platformSearchKey, platformOrder } from "./platformMatching";
import { targetPlatforms, step4Key, buildStep4Output } from "./step4";
import { parseEuroToCents, referencePayload, DEFAULT_REFERENCE_RANGE } from "./listingPayload";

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

/** Kaynağın link / id alanları (kayıttan); Adım 4 manifesti ve PATCH bunlarla çalışır */
function sourceEventFields(listing, source) {
  const { urlField, idField } = PLATFORM_META[source];
  const out = { [urlField]: listing[urlField] || null };
  if (idField) out[idField] = listing[idField] || null;
  if (source === "ticketmaster") out.primarySeanceId = listing.primarySeanceId || null;
  if (source === "tixstock") out.tixstockMapUrl = listing.tixstockMapUrl || null;
  return out;
}

/**
 * Kayıttaki referans aralıkları → Adım 5 state'i: en sık kullanılan aralık "genel", farklı hücreler kendine özel.
 * (source-site.md §6)
 */
function rangesFromListing(categories) {
  const text = (low, high) => ({ low: String(low ?? DEFAULT_REFERENCE_RANGE.low), high: String(high ?? DEFAULT_REFERENCE_RANGE.high) });
  const cells = categories.flatMap((r) => [
    { id: r.id, field: "dual", range: text(r.referenceLowDual, r.referenceHighDual) },
    { id: r.id, field: "quad", range: text(r.referenceLowQuad, r.referenceHighQuad) },
  ]);
  const counts = new Map();
  for (const c of cells) {
    const k = `${c.range.low}-${c.range.high}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const [topKey] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] || [];
  const globalRange = cells.find((c) => `${c.range.low}-${c.range.high}` === topKey)?.range || DEFAULT_REFERENCE_RANGE;
  const ranges = {};
  for (const c of cells) {
    if (c.range.low === globalRange.low && c.range.high === globalRange.high) continue;
    (ranges[c.id] ||= {})[c.field] = c.range;
  }
  return { globalRange, ranges };
}

/** GET /api/pricing-listings/:listingId kartı → sihirbaz state parçası (reducer LOAD_LISTING) */
export function buildEditState(listing) {
  const eventType = listing.eventType;
  const source = listing.sourceSite || DEFAULT_SOURCE[eventType];

  const event = {
    eventName: listing.eventName || "",
    eventFullName: listing.eventFullName || "",
    eventDate: listing.eventDate || "",
    eventLocation: listing.eventLocation || "",
    eventCountry: listing.eventCountry || "",
    eventFootballLeague: listing.eventFootballLeague || null,
    eventFootballSeason: listing.eventFootballSeason || null,
    ...sourceEventFields(listing, source),
    display: {},
  };

  // Adım 3: kayıtlı URL'si olan hedef platformlar dahil, diğerleri ("-") dışarıda
  const platforms = {};
  platformOrder({ eventType, sourceSite: source }).forEach((p) => {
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

  const partial = { eventType, sourceSite: source, event, platforms };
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
      ...rangesFromListing(listing.categories),
      description: listing.description || "",
      prices: Object.fromEntries(
        listing.categories.map((r) => [
          r.id,
          { dual: centsToEuroText(r.listingPriceDual), quad: centsToEuroText(r.listingPriceQuad) },
        ])
      ),
      // Önerilen fiyat için kaynak ortalaması (each, cent); öneri Adım 5'te referans aralığının ortasından hesaplanır
      suggestions: Object.fromEntries(
        listing.categories.map((r) => [r.id, { dual: r.marketReferenceDual ?? null, quad: r.marketReferenceQuad ?? null }])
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
    ...referencePayload(state.step5, id),
  }));

  return {
    description: state.step5.description.trim() || null,
    brooker: state.step6.brooker,
    categories,
  };
}
