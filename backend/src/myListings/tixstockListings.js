/**
 * TixStock'taki ilanlarımızı okuma (docs/my-listings/README.md §4.1). Sadece okur.
 * POST inventory/event/<id>/lists: sayfa başına en fazla 50 ilan.
 */
import { crc32 } from "zlib";
import { tixstockRequest, TixstockError } from "../eventPrep/tixstock/client.js";

const PER_PAGE = 50;

/** Panelde görünen "Listing ID". Sadece gösterim için: 32 bit olduğundan tekil olması garanti değil. */
export const panelListingId = (tixstockListingId) => String(crc32(tixstockListingId));

/** "450.00" → 45000; boş → null */
const toCents = (v) => (v === null || v === undefined || v === "" ? null : Math.round(Number(v) * 100));

/** layout → kategori ve section ID'lerinden ada */
function layoutNames(layout) {
  const categories = new Map();
  const sections = new Map();
  for (const c of layout.categories || []) {
    categories.set(String(c.id), c.name);
    for (const s of c.sections || []) for (const id of s.ids || []) sections.set(String(id), s.name);
  }
  return { categories, sections };
}

/**
 * TixStock ilanı → MyListing alanları (eventId hariç).
 * @param {object} raw
 * @param {{ categories: object[] }} layout
 */
export function normalizeListing(raw, layout) {
  const names = layoutNames(layout);
  const sectionId = raw.section ? String(raw.section) : null;
  return {
    tixstockListingId: raw.id,
    card: raw.card || null,
    status: raw.status === "yes" ? "ACTIVE" : "UNPUBLISHED",
    tixstockCategoryId: String(raw.category),
    tixstockSectionId: sectionId,
    categoryName: names.categories.get(String(raw.category)) ?? null,
    sectionName: names.sections.get(sectionId) ?? (raw.section_text || null),
    row: raw.row || null,
    firstSeat: raw.first_seat || null,
    quantityAvailable: Number(raw.quantity_available),
    quantitySold: Number(raw.quantity_sold) || 0,
    splitType: raw.split_type || null,
    price: toCents(raw.sell_price),
    currency: raw.sell_price_currency,
    faceValue: toCents(raw.face_value),
    faceValueCurrency: raw.face_value_currency || null,
    ticketType: raw.ticket_type || null,
    subTicketType: raw.sub_ticket_type || null,
    inHand: raw.in_hand === "yes",
    dateToShip: raw.date_to_ship || null,
    restrictionIds: (raw.restrictions || []).map(Number),
    exchangeIds: [...new Set(raw.exchanges || [])],
  };
}

/**
 * Etkinlikteki bütün takım ilanları (ham). Okuma sırasında liste değişip eksik kalırsa hata verir:
 * eksik liste, ilan silinmiş gibi yorumlanmamalı.
 */
export async function fetchEventListings(tixstockEventId, request = tixstockRequest) {
  const byId = new Map();
  let lastPage = 1;
  let total = 0;
  for (let page = 1; page <= lastPage; page++) {
    const json = await request("POST", `inventory/event/${encodeURIComponent(tixstockEventId)}/lists`, {
      body: { page, per_page: PER_PAGE },
    });
    for (const l of json.data) byId.set(l.id, l);
    lastPage = json.meta.last_page;
    total = json.meta.total;
  }
  if (byId.size !== total) {
    throw new TixstockError("TixStock ilan listesi okunurken değişti, tekrar deneyin", { code: "TIXSTOCK_LIST_CHANGED" });
  }
  return [...byId.values()];
}
