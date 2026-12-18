/**
 * Etkinlik Hazırlık yardımcıları. First seat ve eksik alan kuralları backend'deki ile aynı
 * (backend/src/eventPrep/firstSeat.js, validation.js); ekranda anlık göstermek için burada da var.
 */

export { BROKERS } from "../Pricing/utils/listingPayload";

/** Yeni grupta açılan ilan satırları (floor: backend templateService.FLOOR_LISTING_QUANTITIES ile aynı) */
export const defaultQuantities = (isFloor) => (isFloor ? [2, 2, 4, 4, 6, 6, 8, 10] : [2, 4]);

// ── Para ───────────────────────────────────────────────────────────────

/** "180", "180,50", "1.250,00" → cent; boş → null; geçersiz → NaN */
export function euroToCents(text) {
  const s = String(text ?? "").trim();
  if (!s) return null;
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
}

/** cent → "180" / "180,50" (input için) */
export function centsToEuroInput(cents) {
  if (cents === null || cents === undefined) return "";
  const v = cents / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(".", ",");
}

/** Türkçe adet eki: 2 → "2'li", 4 → "4'lü", 6 → "6'lı", 10 → "10'lu" */
export function qtyLabel(q) {
  const n = Number(q);
  if (!Number.isInteger(n) || n <= 0) return "?";
  const ones = ["", "li", "li", "lü", "lü", "li", "lı", "li", "li", "lu"];
  const tens = ["", "lu", "li", "lu", "lı", "li", "lı", "li", "li", "lı"];
  const suffix = n % 100 === 0 ? (n % 1000 === 0 ? "li" : "lü") : n % 10 ? ones[n % 10] : tens[(n / 10) % 10];
  return `${n}'${suffix}`;
}

// ── Tarih ──────────────────────────────────────────────────────────────

const MONTHS = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
const DAYS = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"];

/** "2027-01-08" → "8 Oca 2027, Cum" */
export function formatDate(iso, { weekday = true } = {}) {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const base = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return weekday ? `${base}, ${DAYS[d.getUTCDay()]}` : base;
}

export function formatDateTime(isoTs) {
  if (!isoTs) return "—";
  const d = new Date(isoTs);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ── First seat ─────────────────────────────────────────────────────────

const overlaps = (a, b) =>
  a.firstSeat <= b.firstSeat + b.quantity - 1 && b.firstSeat <= a.firstSeat + a.quantity - 1;

const BASE_SEATS = { 2: 100, 3: 150, 4: 200, 5: 250, 6: 300, 8: 350, 10: 400 };
const OTHER_BASE_SEAT = 500;

/** Adedin başlangıcından adet kadar ilerleyerek çakışmayan ilk koltuk */
function nextFreeSeat(quantity, taken) {
  const rows = taken.filter((t) => Number.isInteger(t.firstSeat) && t.quantity > 0);
  const base = BASE_SEATS[quantity];
  const step = base ? quantity : 1;
  for (let seat = base ?? OTHER_BASE_SEAT; seat < 100000; seat += step) {
    if (!rows.some((t) => overlaps({ firstSeat: seat, quantity }, t))) return seat;
  }
  return null;
}

/** Çakışan satırların index kümesi */
export function seatConflicts(rows) {
  const bad = new Set();
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i];
      const b = rows[j];
      if (Number.isInteger(a.firstSeat) && Number.isInteger(b.firstSeat) && a.quantity > 0 && b.quantity > 0 && overlaps(a, b)) {
        bad.add(i);
        bad.add(j);
      }
    }
  }
  return bad;
}

// ── Düzenleme durumu (draft) ───────────────────────────────────────────

let uid = 0;
export const newKey = () => `k${Date.now().toString(36)}${(uid++).toString(36)}`;

/** Backend şablonu → ekrandaki düzenlenebilir hal */
export function toDraft(t) {
  return {
    name: t.name || "",
    broker: t.broker || "",
    artist: t.artist || "",
    city: t.city || "",
    venueName: t.venueName || "",
    ticketType: t.ticketType || "",
    subTicketType: t.subTicketType || "",
    inHand: Boolean(t.inHand),
    events: t.events.map((e) => ({ id: e.id, dateToShip: e.dateToShip })),
    categories: t.categories.map((c) => ({
      id: c.id,
      tixstockName: c.tixstockName,
      ourName: c.ourName || "",
      faceValue: centsToEuroInput(c.faceValue),
      isFloor: c.isFloor,
      groups: c.groups.map((g) => ({
        key: newKey(),
        name: g.name,
        restrictionIds: g.restrictionIds || [],
        sections: g.sections,
        listings: g.listings.map((l) => ({
          key: newKey(),
          quantity: String(l.quantity),
          firstSeat: String(l.firstSeat),
          price: centsToEuroInput(l.price),
        })),
      })),
      excluded: t.excludedSections.filter((s) => s.categoryId === c.id).map((s) => s.sectionName),
    })),
  };
}

const int = (v) => {
  const n = Number(String(v ?? "").trim());
  return String(v ?? "").trim() !== "" && Number.isInteger(n) ? n : null;
};

/** Ekrandaki hal → PUT /templates/:id gövdesi */
export function toPayload(d) {
  return {
    name: d.name,
    broker: d.broker,
    artist: d.artist,
    city: d.city,
    venueName: d.venueName,
    ticketType: d.ticketType || null,
    subTicketType: d.ticketType === "eticket" ? d.subTicketType || null : null,
    inHand: d.inHand,
    events: d.events,
    categories: d.categories.map((c) => ({
      id: c.id,
      ourName: c.ourName,
      faceValue: euroToCents(c.faceValue),
      isFloor: c.isFloor,
      groups: c.groups.map((g) => ({
        name: g.name,
        restrictionIds: g.restrictionIds,
        sections: g.sections,
        listings: g.listings.map((l) => ({
          quantity: int(l.quantity),
          firstSeat: int(l.firstSeat),
          price: euroToCents(l.price),
        })),
      })),
    })),
    excludedSections: d.categories.flatMap((c) => c.excluded.map((sectionName) => ({ categoryId: c.id, sectionName }))),
  };
}

/** Kategorinin section listesi (şablonun bütün tarihlerinin birleşimi, sırası korunur) */
export function sectionsOfCategory(template, categoryName) {
  const out = [];
  for (const e of template.events) {
    const cat = e.layout?.categories?.find((c) => c.name === categoryName);
    for (const s of cat?.sections || []) if (!out.includes(s.name)) out.push(s.name);
  }
  return out;
}

// ── Eksik alan listesi ─────────────────────────────────────────────────

/**
 * @returns {{ id: string, anchor: string, field: string, message: string }[]}
 *   anchor = DOM id (tıklayınca gidilir), field = kırmızı gösterilecek alanın anahtarı
 */
export function findIssues(d, template) {
  const out = [];
  const add = (anchor, field, message) => out.push({ id: `${field}:${out.length}`, anchor, field, message });
  const blank = (v) => !String(v ?? "").trim();

  if (blank(d.name)) add("ep-general", "name", "Düzen adı girilmedi");
  if (blank(d.broker)) add("ep-general", "broker", "Broker seçilmedi");
  if (blank(d.ticketType)) add("ep-general", "ticketType", "Ticket type seçilmedi");
  else if (d.ticketType === "eticket" && blank(d.subTicketType)) add("ep-general", "subTicketType", "E-ticket türü seçilmedi");

  for (const e of d.events) {
    const ev = template.events.find((x) => x.id === e.id);
    const when = formatDate(ev?.eventDate, { weekday: false });
    if (blank(e.dateToShip)) add("ep-dates", `ship:${e.id}`, `${when}: Date to ship girilmedi`);
    else if (ev && e.dateToShip > ev.eventDate) add("ep-dates", `ship:${e.id}`, `${when}: Date to ship etkinlikten sonra`);
  }

  const hasLayout = template.events.some((e) => e.layout?.categories?.length);
  let groupCount = 0;
  for (const c of d.categories) {
    if (!c.groups.length) continue;
    groupCount += c.groups.length;
    const label = c.ourName || c.tixstockName;
    if (blank(c.ourName)) add(`ep-cat-${c.id}`, `cat:${c.id}:ourName`, `${c.tixstockName}: kategori adı girilmedi`);
    if (!(euroToCents(c.faceValue) > 0)) add(`ep-cat-${c.id}`, `cat:${c.id}:faceValue`, `${label}: face value girilmedi`);
    for (const g of c.groups) {
      const gl = `${label} · ${g.name || "adsız grup"}`;
      if (blank(g.name)) add(`ep-group-${g.key}`, `group:${g.key}:name`, `${label}: grup adı girilmedi`);
      if (!g.sections.length) add(`ep-group-${g.key}`, `group:${g.key}:sections`, `${gl}: blok seçilmedi`);
      const known = sectionsOfCategory(template, c.tixstockName);
      for (const n of g.sections) {
        if (hasLayout && !known.includes(n)) add(`ep-group-${g.key}`, `group:${g.key}:sections`, `${gl}: ${n} TixStock'ta yok, gruptan çıkarın`);
      }
      if (!g.listings.length) add(`ep-group-${g.key}`, `group:${g.key}:listings`, `${gl}: ilan satırı yok`);
      const rows = g.listings.map((l) => ({ quantity: int(l.quantity), firstSeat: int(l.firstSeat) }));
      const clash = seatConflicts(rows);
      g.listings.forEach((l, i) => {
        const q = int(l.quantity);
        if (!(q > 0)) add(`ep-group-${g.key}`, `listing:${l.key}:quantity`, `${gl}: adet girilmedi`);
        if (rows[i].firstSeat === null) add(`ep-group-${g.key}`, `listing:${l.key}:seat`, `${gl}: first seat girilmedi`);
        else if (clash.has(i)) add(`ep-group-${g.key}`, `listing:${l.key}:seat`, `${gl}: ${qtyLabel(q)} satırın koltukları çakışıyor`);
        if (!(euroToCents(l.price) > 0)) add(`ep-group-${g.key}`, `listing:${l.key}:price`, `${gl}: ${qtyLabel(q)} fiyat girilmedi`);
      });
    }
  }
  if (!groupCount) add("ep-categories", "groups", "Hiç fiyat grubu oluşturulmadı");
  return out;
}

/** Kaydı engelleyen durumlar (backend bunları reddeder); null = kaydedilebilir */
export function saveBlocker(d) {
  if (!String(d.name).trim()) return "Düzen adı boş olamaz";
  if (!String(d.broker).trim()) return "Broker seçilmeli";
  for (const c of d.categories) {
    if (Number.isNaN(euroToCents(c.faceValue))) return `${c.ourName || c.tixstockName}: face value sayı olmalı`;
    for (const g of c.groups) {
      for (const l of g.listings) {
        if (!(int(l.quantity) > 0)) return `${g.name || "Adsız grup"}: ilan adedi girilmeli`;
        if (Number.isNaN(euroToCents(l.price))) return `${g.name || "Adsız grup"}: fiyat sayı olmalı`;
        if (String(l.firstSeat ?? "").trim() && int(l.firstSeat) === null) return `${g.name || "Adsız grup"}: first seat tam sayı olmalı`;
      }
    }
  }
  return null;
}

/** Verilen adet için gruptaki ilk boş koltuk (exceptKey: hesaba katılmayacak satır) */
export function freeSeatIn(listings, quantity, exceptKey) {
  const taken = listings
    .filter((l) => l.key !== exceptKey)
    .map((l) => ({ quantity: int(l.quantity) || 0, firstSeat: int(l.firstSeat) }));
  return String(nextFreeSeat(quantity, taken) ?? "");
}

/** Yeni ilan satırı: first seat otomatik, fiyat boş */
export const newListingRow = (listings, quantity) => ({
  key: newKey(),
  quantity: String(quantity),
  firstSeat: freeSeatIn(listings, quantity),
  price: "",
});

export function newGroup(isFloor) {
  const listings = [];
  for (const q of defaultQuantities(isFloor)) listings.push(newListingRow(listings, q));
  return { key: newKey(), name: "", restrictionIds: [], sections: [], listings };
}
