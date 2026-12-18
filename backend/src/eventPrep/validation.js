/**
 * Eksik alan listesi (docs/event-prep/README.md §5.1.3d). Taslak eksik kaydedilebilir;
 * bu kontrol ekrandaki "Şu alanları doldurmadınız" listesi ve Add to My Listings öncesi içindir.
 *
 * Her madde: { level: "error" | "warning", field, targetId, message }
 *   field   → frontend'in hangi alana gideceği (ör. "category.faceValue")
 *   targetId→ ilgili kaydın id'si (şablon, tarih, kategori, grup, ilan satırı)
 */
import { findSeatConflicts } from "./firstSeat.js";

/** Türkçe adet eki: 2 → "2'li", 4 → "4'lü", 6 → "6'lı", 10 → "10'lu" */
function qtyLabel(q) {
  const n = Number(q);
  if (!Number.isInteger(n) || n <= 0) return "?";
  const ones = ["", "li", "li", "lü", "lü", "li", "lı", "li", "li", "lu"];
  const tens = ["", "lu", "li", "lu", "lı", "li", "lı", "li", "li", "lı"];
  const suffix = n % 100 === 0 ? (n % 1000 === 0 ? "li" : "lü") : n % 10 ? ones[n % 10] : tens[(n / 10) % 10];
  return `${n}'${suffix}`;
}

const blank = (v) => v === null || v === undefined || String(v).trim() === "";

/** @param {object} t getTemplate() çıktısı (events, categories → groups → listings, sections) */
export function validateTemplate(t) {
  const issues = [];
  const add = (level, field, targetId, message) => issues.push({ level, field, targetId, message });

  if (blank(t.name)) add("error", "name", t.id, "Düzen adı girilmedi");
  if (blank(t.broker)) add("error", "broker", t.id, "Broker seçilmedi");
  if (blank(t.ticketType)) add("error", "ticketType", t.id, "Ticket type seçilmedi");
  else if (t.ticketType === "eticket" && blank(t.subTicketType)) {
    add("error", "subTicketType", t.id, "E-ticket türü (PDF / Mobile QR) seçilmedi");
  }

  const events = t.events || [];
  if (!events.length) add("error", "events", t.id, "TixStock etkinliği seçilmedi");
  for (const e of events) {
    if (blank(e.dateToShip)) add("error", "event.dateToShip", e.id, `${e.eventDate} için Date to ship girilmedi`);
    else if (e.eventDate && e.dateToShip > e.eventDate) {
      add("error", "event.dateToShip", e.id, `${e.eventDate} için Date to ship etkinlik tarihinden sonra`);
    }
  }

  let groupCount = 0;
  for (const c of t.categories || []) {
    const groups = c.groups || [];
    if (!groups.length) continue; // grup yoksa kategori kullanılmıyor
    groupCount += groups.length;
    const label = c.ourName || c.tixstockName;
    if (blank(c.ourName)) add("error", "category.ourName", c.id, `${c.tixstockName}: bizim kategori adı girilmedi`);
    if (!(c.faceValue > 0)) add("error", "category.faceValue", c.id, `${label}: face value girilmedi`);

    for (const g of groups) {
      const gl = `${label} / ${g.name || "adsız grup"}`;
      if (blank(g.name)) add("error", "group.name", g.id, `${label}: grup adı girilmedi`);
      if (!(g.sections || []).length) add("error", "group.sections", g.id, `${gl}: section seçilmedi`);
      const rows = g.listings || [];
      if (!rows.length) add("error", "group.listings", g.id, `${gl}: ilan satırı yok`);
      for (const r of rows) {
        if (!(r.price > 0)) add("error", "listing.price", r.id, `${gl}: ${qtyLabel(r.quantity)} fiyat girilmedi`);
      }
      for (const [i, j] of findSeatConflicts(rows)) {
        add("error", "listing.firstSeat", rows[j].id,
          `${gl}: ${qtyLabel(rows[i].quantity)} (${rows[i].firstSeat}) ve ${qtyLabel(rows[j].quantity)} (${rows[j].firstSeat}) koltukları çakışıyor`);
      }
    }
  }
  if (!groupCount) add("error", "groups", t.id, "Hiç fiyat grubu oluşturulmadı");

  // Gruptaki blok hiçbir tarihte yoksa (TixStock'tan kalktı) gönderilemez
  const alive = new Set(events.flatMap((e) => (e.layout?.categories || []).flatMap((c) => c.sections.map((s) => `${c.name}\u0000${s.name}`))));
  if (alive.size) {
    const catOf = new Map((t.categories || []).map((c) => [c.id, c]));
    for (const s of (t.sections || []).filter((x) => x.groupId)) {
      const c = catOf.get(s.categoryId);
      if (c && !alive.has(`${c.tixstockName}\u0000${s.sectionName}`)) {
        add("error", "section.gone", s.groupId, `${c.ourName || c.tixstockName}: ${s.sectionName} TixStock'ta yok, gruptan çıkarın`);
      }
    }
  }

  // Gruplu section'lar şablonun her tarihinde var mı? (yakın tarihlerde liste farklı olabilir)
  const catName = new Map((t.categories || []).map((c) => [c.id, c.tixstockName]));
  const grouped = (t.sections || []).filter((s) => s.groupId);
  for (const e of events) {
    const keys = new Set((e.layout?.categories || []).flatMap((c) => c.sections.map((s) => `${c.name}\u0000${s.name}`)));
    if (!keys.size) continue;
    const missing = grouped
      .filter((s) => !keys.has(`${catName.get(s.categoryId)}\u0000${s.sectionName}`))
      .map((s) => s.sectionName);
    if (missing.length) {
      add("warning", "section.missingInEvent", e.id,
        `${e.eventDate} etkinliğinde olmayan section'lar: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? "…" : ""}`);
    }
  }

  return { ok: !issues.some((i) => i.level === "error"), issues };
}
