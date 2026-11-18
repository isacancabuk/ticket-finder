import { useReducer } from "react";
import { isPlatformStepComplete, isFrenchTicketmaster, DEFAULT_SOURCE } from "./utils/platformMatching";
import { isStep4Complete } from "./utils/step4";
import { isStep5Complete, DEFAULT_REFERENCE_RANGE } from "./utils/listingPayload";

/* ======================================================================
 * Listing Wizard state — tek reducer, adımlar arası gezinmede veri kaybolmaz.
 * Spec: docs/listing-pricing/header-inputs.md §2
 * ====================================================================== */

export const WIZARD_STEPS = [
  { id: 1, label: "Etkinlik Tipi" },
  { id: 2, label: "Etkinlik" },
  { id: 3, label: "Platformlar" },
  { id: 4, label: "Kategoriler" },
  { id: 5, label: "Fiyatlar" },
  { id: 6, label: "Broker" },
];


const INITIAL_SEARCH = {
  query: "",
  dateFrom: "",
  dateTo: "",
  results: [],
  title: null,
  total: 0,
  page: 1,
  totalPages: 0,
  hasSearched: false,
};

function createInitialState(mode = "create") {
  return {
    mode,
    step: 1,
    maxReachedStep: 1,
    eventType: null, // "CONCERT" | "FOOTBALL" | "OTHER"
    // Kaynak site (source-site.md §5): konser → viagogo, futbol → stubhub, "Diğer"de seçilir. Adım 2 bu sitede arar.
    sourceSite: null,
    search: INITIAL_SEARCH,
    // Adım 2'de seçilen ve onay kartında düzenlenen master etkinlik
    event: null,
    // Adım 3: platform → { status, candidates, url, enabled, ... } (bkz. utils/platformMatching.js)
    platforms: {},
    // Platform aramasının hangi etkinlik/tarih için yapıldığı; değişirse Adım 3 yeniden arar
    platformsKey: null,
    // Adım 4: kategori & section (bkz. utils/step4.js)
    step4: null,
    // Adım 5: kart açıklaması + kategori id → { dual, quad } (EUR, kullanıcının yazdığı metin)
    // Referans aralığı: genel aralık + kategori id → { dual, quad: { low, high } } (yüzde metni; source-site.md §6)
    step5: { description: "", prices: {}, globalRange: DEFAULT_REFERENCE_RANGE, ranges: {} },
    // Adım 6: sorumlu broker ve kayıt durumu
    step6: { brooker: null, submitting: false, error: null },
    // Düzenleme modu: { listingId, rowIds } — ilan seçilene kadar null
    editing: null,
  };
}

/** Düzenleme modunda Adım 1–3 kayıttan gelir; sihirbaz Adım 4'ten başlar (§3.1.2) */
export const EDIT_FIRST_STEP = 4;

function goTo(state, step) {
  return { ...state, step, maxReachedStep: Math.max(state.maxReachedStep, step) };
}

function reducer(state, action) {
  switch (action.type) {
    case "RESET":
      return createInitialState(action.mode);

    case "LOAD_LISTING":
      // step: karttaki "İlan Fiyatı Düzenle" doğrudan Fiyatlar adımını açar
      return {
        ...createInitialState("edit"),
        ...action.state,
        step: Math.max(action.step || EDIT_FIRST_STEP, EDIT_FIRST_STEP),
        maxReachedStep: WIZARD_STEPS.length,
      };

    case "GO_TO_STEP":
      if (action.step > state.maxReachedStep) return state;
      if (state.editing && action.step < EDIT_FIRST_STEP) return state;
      return { ...state, step: action.step };

    case "NEXT":
      return goTo(state, Math.min(state.step + 1, WIZARD_STEPS.length));

    case "BACK":
      return { ...state, step: Math.max(state.step - 1, state.editing ? EDIT_FIRST_STEP : 1) };

    case "SELECT_EVENT_TYPE": {
      // "Diğer": kart genişler, kaynak site seçilince Adım 2'ye geçilir
      if (action.eventType === "OTHER") {
        if (state.eventType === "OTHER") return state;
        return { ...state, eventType: "OTHER", sourceSite: null, search: INITIAL_SEARCH, event: null, platforms: {}, platformsKey: null, maxReachedStep: 1 };
      }
      // Tip değişirse arama sağlayıcısı da değişir → Adım 2 ve sonrası geçersiz
      if (state.eventType === action.eventType) return goTo(state, 2);
      return {
        ...state,
        eventType: action.eventType,
        sourceSite: DEFAULT_SOURCE[action.eventType],
        search: INITIAL_SEARCH,
        event: null,
        platforms: {},
        platformsKey: null,
        step: 2,
        maxReachedStep: 2,
      };
    }

    case "SELECT_SOURCE_SITE": {
      // Kaynak değişirse Adım 2 araması o sitede yapılır → sonraki adımlar geçersiz
      if (state.sourceSite === action.sourceSite) return goTo(state, 2);
      return {
        ...state,
        sourceSite: action.sourceSite,
        search: INITIAL_SEARCH,
        event: null,
        platforms: {},
        platformsKey: null,
        step: 2,
        maxReachedStep: 2,
      };
    }

    case "UPDATE_SEARCH":
      return { ...state, search: { ...state.search, ...action.patch } };

    case "SELECT_EVENT":
      // Yeni etkinlik seçimi sonraki adımların verisini geçersiz kılar
      return { ...state, event: action.event, platforms: {}, platformsKey: null, maxReachedStep: 2 };

    case "UPDATE_EVENT":
      return { ...state, event: { ...state.event, ...action.patch } };

    case "CLEAR_EVENT":
      return { ...state, event: null, platforms: {}, platformsKey: null, maxReachedStep: 2 };

    case "PLATFORMS_RESET":
      // Adım 3 aramasını başlatır; sonraki adımlar geçersiz olur
      return { ...state, platforms: action.platforms, platformsKey: action.key, maxReachedStep: 3 };

    case "PLATFORM_UPDATE": {
      // Eski bir aramadan geç gelen yanıtları yok say
      if (action.key !== state.platformsKey || !state.platforms[action.platform]) return state;
      const prev = state.platforms[action.platform];
      const patch = typeof action.patch === "function" ? action.patch(prev) : action.patch;
      return { ...state, platforms: { ...state.platforms, [action.platform]: { ...prev, ...patch } } };
    }

    case "UPDATE_STEP5":
      return { ...state, step5: { ...state.step5, ...action.patch } };

    case "SET_PRICE": {
      const prev = state.step5.prices[action.categoryId] || { dual: "", quad: "" };
      return {
        ...state,
        step5: { ...state.step5, prices: { ...state.step5.prices, [action.categoryId]: { ...prev, [action.field]: action.value } } },
      };
    }

    case "SET_GLOBAL_RANGE": {
      // Genel aralık değişince tüm kategoriler ve 2'li / 4'lü birlikte değişir (kategoriye özel girişler ezilir)
      const globalRange = { ...state.step5.globalRange, [action.field]: action.value };
      return { ...state, step5: { ...state.step5, globalRange, ranges: {} } };
    }

    case "SET_RANGE": {
      const { categoryId, qty, field, value } = action;
      const byCat = state.step5.ranges[categoryId] || {};
      const current = byCat[qty] || state.step5.globalRange;
      return {
        ...state,
        step5: {
          ...state.step5,
          ranges: { ...state.step5.ranges, [categoryId]: { ...byCat, [qty]: { ...current, [field]: value } } },
        },
      };
    }

    case "UPDATE_STEP6":
      return { ...state, step6: { ...state.step6, ...action.patch } };

    case "STEP4_RESET":
      return { ...state, step4: action.step4, maxReachedStep: 4 };

    case "STEP4_UPDATE":
      // Eski bir manifest isteğinden geç gelen yanıtları yok say
      if (!state.step4 || action.key !== state.step4.key) return state;
      return { ...state, step4: action.updater(state.step4) };

    default:
      return state;
  }
}

export function useWizardState(mode = "create") {
  return useReducer(reducer, mode, createInitialState);
}

/** Kullanıcı bir şey girdi mi? (kapatırken onay sormak için) */
export function isWizardDirty(state) {
  return Boolean(state.editing || state.eventType || state.search.query || state.event);
}

/** Adım geçerli mi? (İleri butonunun aktifliği) */
export function canProceed(state) {
  switch (state.step) {
    case 1:
      return Boolean(state.eventType && state.sourceSite);
    case 2:
      return Boolean(
        state.event &&
          state.event.eventFullName.trim() &&
          /^\d{4}-\d{2}-\d{2}$/.test(state.event.eventDate) &&
          // Kaynak Ticketmaster FR ise seans seçilmeli
          !(state.sourceSite === "ticketmaster" && isFrenchTicketmaster(state.event.primaryEventUrl) && !state.event.primarySeanceId)
      );
    case 3:
      return isPlatformStepComplete(state);
    case 4:
      return isStep4Complete(state);
    case 5:
      return isStep5Complete(state);
    case 6:
      return Boolean(state.step6.brooker) && !state.step6.submitting;
    default:
      return false;
  }
}
