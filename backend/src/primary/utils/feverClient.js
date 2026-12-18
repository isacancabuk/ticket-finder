/**
 * Fever (feverup.com) HTTP client & Angular SSR state parser.
 * Fetches https://feverup.com/m/{planId} directly without Chrome/cookies,
 * extracts plan metadata, .generic-tabs fallback categories, and live
 * LEVEL_TICKET_SELECTOR_SESSIONS availability/pricing.
 */

import { rememberFeverSections } from "./feverKnownSections.js";

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const FULL_MONTH_MAP = {
  january: "01", jan: "01",
  february: "02", feb: "02",
  march: "03", mar: "03",
  april: "04", apr: "04",
  may: "05",
  june: "06", jun: "06",
  july: "07", jul: "07",
  august: "08", aug: "08",
  september: "09", sep: "09", sept: "09",
  october: "10", oct: "10",
  november: "11", nov: "11",
  december: "12", dec: "12",
};

const COUNTRY_TO_CURRENCY = {
  AE: "AED",
  GB: "GBP",
  UK: "GBP",
  US: "USD",
  CH: "CHF",
  PL: "PLN",
  SE: "SEK",
  DK: "DKK",
  CZ: "CZK",
  HU: "HUF",
  AU: "AUD",
  MX: "MXN",
  SG: "SGD",
  CA: "CAD",
  DE: "EUR",
  ES: "EUR",
  FR: "EUR",
  IT: "EUR",
  NL: "EUR",
  BE: "EUR",
  AT: "EUR",
  FI: "EUR",
  PT: "EUR",
  IE: "EUR",
  GR: "EUR",
};

const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

function formatShortDate(dateIso) {
  if (!dateIso || typeof dateIso !== "string") return null;
  const m = dateIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const monthIdx = parseInt(m[2], 10) - 1;
  const day = parseInt(m[3], 10);
  if (monthIdx < 0 || monthIdx > 11 || !day) return null;
  return `${day} ${SHORT_MONTHS[monthIdx]}`;
}

function titleCaseSlug(slug) {
  if (!slug || typeof slug !== "string") return "";
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

function parseSsrState(html) {
  const serverAppMatch = html.match(/<script[^>]*id="serverapp-state"[^>]*>([\s\S]*?)<\/script>/i);
  if (serverAppMatch?.[1]) {
    try {
      return JSON.parse(serverAppMatch[1]);
    } catch {
      // fall through to ng-state
    }
  }

  const ngStateMatch = html.match(/<script[^>]*id="ng-state"[^>]*>([\s\S]*?)<\/script>/i);
  if (ngStateMatch?.[1]) {
    try {
      const unescaped = ngStateMatch[1]
        .replace(/&q;/g, '"')
        .replace(/&a;/g, "&")
        .replace(/&l;/g, "<")
        .replace(/&g;/g, ">")
        .replace(/&s;/g, "'");
      return JSON.parse(unescaped);
    } catch {
      return null;
    }
  }

  return null;
}

function parseGenericTabs(descriptionHtml) {
  if (!descriptionHtml || typeof descriptionHtml !== "string") {
    return { tabs: [], sessionIdToTab: new Map() };
  }

  const inputs = [];
  const inputRegex = /<input[^>]*data-session_id="([^"]+)"[^>]*>/gi;
  let match;
  while ((match = inputRegex.exec(descriptionHtml)) !== null) {
    const tag = match[0];
    const idMatch = tag.match(/\bid="([^"]+)"/i);
    const id = idMatch ? idMatch[1] : `tab${inputs.length + 1}`;
    const sessionIds = match[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    inputs.push({ id, sessionIds });
  }

  if (inputs.length === 0) {
    return { tabs: [], sessionIdToTab: new Map() };
  }

  const labelMap = new Map();
  const labelRegex = /<label[^>]*for="(tab\d+)"[^>]*>([\s\S]*?)<\/label>/gi;
  while ((match = labelRegex.exec(descriptionHtml)) !== null) {
    const cleanLabel = match[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (cleanLabel) {
      labelMap.set(match[1], cleanLabel);
    }
  }

  const imgAlts = [];
  const imgRegex = /<img[^>]*alt="([^"]+)"[^>]*>/gi;
  while ((match = imgRegex.exec(descriptionHtml)) !== null) {
    const alt = match[1].trim();
    if (alt) imgAlts.push(alt);
  }

  const tabs = [];
  const sessionIdToTab = new Map();

  for (let i = 0; i < inputs.length; i++) {
    const { id, sessionIds } = inputs[i];
    const label = labelMap.get(id) || (imgAlts.length === inputs.length ? imgAlts[i] : id);
    const alt = imgAlts.length === inputs.length ? imgAlts[i] : null;
    tabs.push({ id, label, alt, sessionIds });
    for (const sid of sessionIds) {
      if (!sessionIdToTab.has(sid)) {
        sessionIdToTab.set(sid, label);
      }
    }
  }

  return { tabs, sessionIdToTab };
}

function isPlaceholderYear(iso) {
  if (!iso || typeof iso !== "string") return false;
  const m = iso.match(/^(\d{4})-/);
  return m ? parseInt(m[1], 10) >= 2045 : false;
}

function isWaitlistSession(session) {
  if (!session || typeof session !== "object") return false;
  const price = session.price != null ? Number(session.price) : null;
  if (price !== 0) return false;
  const label = String(session.label || "");
  const attendText = String(session.attend_text || session.attendText || "");
  const startsIso = String(session.starts_at_iso || session.startsAtIso || "");
  return (
    /waitlist/i.test(label) ||
    /waitlist/i.test(attendText) ||
    isPlaceholderYear(startsIso)
  );
}

function parseDateFromDescription(descriptionHtml) {
  if (!descriptionHtml || typeof descriptionHtml !== "string") return null;
  const text = descriptionHtml
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ");

  // "Date: Saturday, 2 January 2027" or "Date: 2 January 2027"
  const dmyMatch = text.match(/Date:\s*(?:[A-Za-z]+,\s*)?(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/i);
  if (dmyMatch) {
    const month = FULL_MONTH_MAP[dmyMatch[2].toLowerCase()];
    if (month) {
      return `${dmyMatch[3]}-${month}-${dmyMatch[1].padStart(2, "0")}`;
    }
  }

  // "Date: Saturday, January 2, 2027" or "Date: January 2, 2027"
  const mdyMatch = text.match(/Date:\s*(?:[A-Za-z]+,\s*)?([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/i);
  if (mdyMatch) {
    const month = FULL_MONTH_MAP[mdyMatch[1].toLowerCase()];
    if (month) {
      return `${mdyMatch[3]}-${month}-${mdyMatch[2].padStart(2, "0")}`;
    }
  }

  return null;
}

// Fiyat dalgası etiketleri ("Phase 3", "Wave 2", "Early Bird"): satış ilerledikçe değişir, bölüm kodu olamaz
const PRICE_WAVE_LABEL_RE = /^(wave|tier|release|phase|batch|round)\s*\d+$|^early\s*bird$/i;

function deriveCategoryFromTier(tierLabel) {
  if (!tierLabel) return "General";
  if (tierLabel.includes("|")) {
    const parts = tierLabel
      .split("|")
      .map((p) => p.trim())
      .filter(Boolean)
      .filter((p) => !PRICE_WAVE_LABEL_RE.test(p));
    if (parts.length > 0) {
      return parts.join(" - ");
    }
  }
  return tierLabel;
}

/**
 * Fetches and parses the Fever plan SSR page for metadata, tabs, and live ticket levels.
 *
 * @param {string|number} planId - Numeric Fever plan ID
 * @returns {Promise<object>}
 */
export async function fetchFeverPlanState(planId) {
  const cleanId = String(planId).trim();
  const url = `https://feverup.com/m/${cleanId}`;

  let res;
  let html;
  try {
    res = await fetch(url, {
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        errorCategory: res.status === 403 || res.status === 429 ? "BLOCK" : "HTTP_ERROR",
        errorMessage: `Fever HTTP ${res.status}`,
      };
    }
    html = await res.text();
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      errorCategory: err?.name === "TimeoutError" || err?.name === "AbortError" ? "TIMEOUT" : "NETWORK_ERROR",
      errorMessage: err?.message || "Fever fetch failed",
    };
  }

  const state = parseSsrState(html);
  if (!state || typeof state !== "object") {
    return {
      ok: false,
      httpStatus: res.status,
      errorCategory: "PARSING_ERROR",
      errorMessage: "Fever SSR state bulunamadı",
    };
  }

  const keys = Object.keys(state);
  const planKey =
    keys.find((k) => k.startsWith("immersive-plan-detail:")) ||
    keys.find((k) => k.startsWith("PlanService.getPlanDetail."));
  const ltsKey = keys.find((k) => k.includes("LEVEL_TICKET_SELECTOR_SESSIONS"));

  const planDetail = planKey ? state[planKey] : null;
  const ltsData = ltsKey ? state[ltsKey] : null;

  const ssrPlanId =
    planDetail?.id != null
      ? String(planDetail.id)
      : res.url?.match(/\/m\/(\d+)/)?.[1] || null;
  const redirectedToPlanId = ssrPlanId && ssrPlanId !== cleanId ? ssrPlanId : null;
  const redirectedFromOriginal = Boolean(redirectedToPlanId);

  let { tabs, sessionIdToTab } = parseGenericTabs(planDetail?.description || "");

  const leaves = [];
  function walk(node, ctx = { dateIso: null, categoryPath: [] }) {
    const level = node?.level || node;
    if (!level || !Array.isArray(level.items)) return;

    const levelType = level.type;
    for (const item of level.items) {
      if (item?.value && item.value.id != null && !item.level) {
        const v = item.value;
        if (isWaitlistSession(v)) continue;
        const sessionId = String(v.id);
        const leafDateIso =
          ctx.dateIso ||
          (typeof v.starts_at_iso === "string" && /^\d{4}-\d{2}-\d{2}/.test(v.starts_at_iso)
            ? v.starts_at_iso.slice(0, 10)
            : null);
        const dateShort = formatShortDate(leafDateIso);
        const tabLabel = sessionIdToTab.get(sessionId) || null;
        const tierLabel = (v.label || "").trim();
        // "Phase 3 > Category 4" ağacında faz seviyesi atlanır; kod faz değişse de "Category 4" kalır
        const stablePath = ctx.categoryPath.filter((p) => !PRICE_WAVE_LABEL_RE.test(p));
        const categoryName =
          stablePath.length > 0
            ? stablePath.join(" - ")
            : tabLabel || deriveCategoryFromTier(tierLabel);
        // Faz dahil eski ad: bu düzeltmeden önce kaydedilmiş sorgular eşleşmeye devam etsin
        const legacyCategoryName =
          ctx.categoryPath.length > stablePath.length ? ctx.categoryPath.join(" - ") : null;

        const basePrice = v.price != null ? Number(v.price) : null;
        const surchargePerTicket =
          v.surcharge_per_ticket != null ? Number(v.surcharge_per_ticket) : 0;
        const totalPriceCents =
          basePrice != null && Number.isFinite(basePrice)
            ? Math.round(
                (basePrice + (Number.isFinite(surchargePerTicket) ? surchargePerTicket : 0)) * 100
              )
            : null;

        const sharedPools = (
          v.shared_availability_rule?.item_types_sharing_availability_all_of || []
        )
          .filter((x) => x && x.type && x.max != null)
          .map((x) => ({ type: String(x.type), max: Number(x.max) }));

        leaves.push({
          sessionId,
          dateIso: leafDateIso,
          dateShort,
          tabLabel,
          categoryName,
          legacyCategoryName,
          tierLabel,
          currency: (v.currency || "").toUpperCase() || null,
          basePrice,
          surchargePerTicket,
          totalPriceCents,
          hasAvailableTickets: Boolean(v.has_available_tickets),
          availableTickets: Number(v.available_tickets || 0),
          minNumTickets: Number(v.min_num_tickets || 1),
          maxNumTickets: Number(v.max_num_tickets || 20),
          stepQuantity: Number(v.ticket_selector_step_quantity || 1),
          seatSelectionMode: v.seat_selection_mode || "none",
          sharedPools,
        });
        continue;
      }

      if (item?.level) {
        if (levelType === "date") {
          const itemDate =
            item.default_label && /^\d{4}-\d{2}-\d{2}/.test(item.default_label)
              ? item.default_label.slice(0, 10)
              : typeof item.value?.from === "string" && /^\d{4}-\d{2}-\d{2}/.test(item.value.from)
                ? item.value.from.slice(0, 10)
                : ctx.dateIso;
          walk(item.level, { dateIso: itemDate, categoryPath: ctx.categoryPath });
        } else if (levelType === "time") {
          walk(item.level, ctx);
        } else {
          const label =
            item.value?.label_without_format ||
            item.default_label ||
            item.label ||
            item.name ||
            "";
          const nextPath = label ? [...ctx.categoryPath, String(label).trim()] : ctx.categoryPath;
          walk(item.level, { dateIso: ctx.dateIso, categoryPath: nextPath });
        }
      }
    }
  }

  if (ltsData?.level) {
    walk(ltsData.level);
  }

  const distinctDates = [...new Set(leaves.map((l) => l.dateIso).filter(Boolean))].sort();
  const isMultiDate = distinctDates.length > 1;

  for (const leaf of leaves) {
    const withDate = (name) => (isMultiDate && leaf.dateShort ? `${leaf.dateShort} - ${name}` : name);
    leaf.sectionCode = withDate(leaf.categoryName);
    leaf.legacySectionCode = leaf.legacyCategoryName ? withDate(leaf.legacyCategoryName) : null;
  }

  // Filter-independent total remaining capacity across active leaves
  const availLeaves = leaves.filter((l) => l.hasAvailableTickets && l.availableTickets > 0);
  let placesCount = 0;
  if (availLeaves.length > 0) {
    const stgMap = new Map();
    const tsMap = new Map();
    for (const leaf of availLeaves) {
      for (const pool of leaf.sharedPools) {
        if (pool.type.startsWith("stg_ts-") && Number.isFinite(pool.max)) {
          stgMap.set(pool.type, pool.max);
        } else if (pool.type.startsWith("ts-") && Number.isFinite(pool.max)) {
          tsMap.set(pool.type, pool.max);
        }
      }
    }
    if (stgMap.size > 0) {
      for (const max of stgMap.values()) placesCount += max;
    } else if (tsMap.size > 0) {
      for (const max of tsMap.values()) placesCount += max;
    } else {
      for (const leaf of availLeaves) placesCount += leaf.availableTickets;
    }
  }

  const isWaitlist = Boolean(
    leaves.length === 0 &&
      (isWaitlistSession(planDetail?.defaultSession) ||
        (planDetail?.priceInfo?.type === "free" &&
          /waitlist/i.test(planDetail?.description || "")))
  );

  let origApi = null;
  if (redirectedFromOriginal && (tabs.length === 0 || isWaitlist)) {
    try {
      const apiRes = await fetch(`https://feverup.com/api/4.1/plans/${cleanId}/`, {
        headers: {
          "User-Agent": BROWSER_HEADERS["User-Agent"],
          "Accept-Language": BROWSER_HEADERS["Accept-Language"],
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(10000),
      });
      if (apiRes.ok) {
        origApi = await apiRes.json();
        const { tabs: origTabs, sessionIdToTab: origMap } = parseGenericTabs(
          origApi?.description || ""
        );
        if (origTabs.length > 0) {
          tabs = origTabs;
          for (const [sid, lbl] of origMap.entries()) {
            if (!sessionIdToTab.has(sid)) {
              sessionIdToTab.set(sid, lbl);
            }
          }
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  const eventName = origApi?.name || planDetail?.name || null;
  const venue = planDetail?.defaultPlace?.name?.trim() || "";
  const city = titleCaseSlug(planDetail?.citySlug || "");
  let eventLocation = null;
  if (venue && city) {
    eventLocation = venue.toLowerCase().includes(city.toLowerCase()) ? venue : `${venue} - ${city}`;
  } else if (venue || city) {
    eventLocation = venue || city;
  }

  const firstActiveCandidate =
    typeof planDetail?.firstActiveSessionDate === "string" &&
    !isPlaceholderYear(planDetail.firstActiveSessionDate)
      ? planDetail.firstActiveSessionDate.slice(0, 10)
      : null;
  const distinctDateCandidate =
    distinctDates.find((d) => !isPlaceholderYear(d)) || null;
  const firstSessionCandidate =
    typeof planDetail?.firstSessionDate === "string" &&
    !isPlaceholderYear(planDetail.firstSessionDate)
      ? planDetail.firstSessionDate.slice(0, 10)
      : null;

  const eventDate =
    firstActiveCandidate ||
    distinctDateCandidate ||
    firstSessionCandidate ||
    parseDateFromDescription(planDetail?.description || "") ||
    parseDateFromDescription(origApi?.description || "") ||
    null;

  const leafCurrency = leaves.find((l) => l.currency)?.currency || null;
  const planPriceCur = (planDetail?.priceInfo?.currency || "").toUpperCase();
  const countryCode = (planDetail?.cityCountryIsoCode || "").toUpperCase();
  const priceCurrency =
    leafCurrency ||
    (/^[A-Z]{3}$/.test(planPriceCur) ? planPriceCur : null) ||
    COUNTRY_TO_CURRENCY[countryCode] ||
    "EUR";

  const plan = {
    ok: true,
    planId: cleanId,
    redirectedToPlanId,
    isWaitlist,
    eventName,
    eventLocation,
    eventDate,
    priceCurrency,
    placesCount,
    isMultiDate,
    distinctDates,
    leaves,
    tabs,
  };
  rememberFeverSections(plan);
  return plan;
}
