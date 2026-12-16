import { test } from "node:test";
import assert from "node:assert/strict";
import { assignFirstSeats, findSeatConflicts, nextFreeSeat } from "../../src/eventPrep/firstSeat.js";
import { isFloorCategory } from "../../src/eventPrep/floorDetect.js";
import { validateTemplate } from "../../src/eventPrep/validation.js";
import { normalizeEventDetails, cityFromAddress } from "../../src/eventPrep/tixstock/eventDetails.js";
import { normalizeOptions } from "../../src/eventPrep/tixstock/options.js";
import { localEpochToDateTime } from "../../src/eventPrep/tixstock/search.js";
import { isNearbySameEvent } from "../../src/eventPrep/nearbyEvents.js";
import { sanitizeSvg } from "../../src/eventPrep/maps.js";

const seats = (qs) => assignFirstSeats(qs.map((quantity) => ({ quantity }))).map((r) => r.firstSeat);

test("first seat: kullanıcının blok ve floor dizileri", () => {
  assert.deepEqual(seats([2, 4]), [100, 200]);
  assert.deepEqual(seats([2, 2, 2, 4, 4, 4]), [100, 102, 104, 200, 204, 208]);
  assert.deepEqual(seats([2, 2, 4, 4, 6, 6, 8, 10]), [100, 102, 200, 204, 300, 306, 350, 400]);
});

test("first seat: her adedin kendi başlangıcı, kalan adetler 500'den sonraki ilk boş koltuk", () => {
  assert.deepEqual(seats([3, 5, 6, 8, 10]), [150, 250, 300, 350, 400]);
  assert.deepEqual(seats([7, 9, 1, 12]), [500, 507, 516, 517]);
  // aradan silinen satırın yeri dolar
  assert.equal(nextFreeSeat(2, [{ firstSeat: 100, quantity: 2 }, { firstSeat: 104, quantity: 2 }]), 102);
});

test("first seat: elle girilene dokunmaz, boşlar çakışmadan doldurulur", () => {
  const out = assignFirstSeats([{ quantity: 2, firstSeat: 102 }, { quantity: 2 }, { quantity: 2 }]);
  assert.deepEqual(out.map((r) => r.firstSeat), [102, 100, 104]);
  assert.equal(nextFreeSeat(4, [{ firstSeat: 200, quantity: 4 }]), 204);
  assert.equal(nextFreeSeat(2, [{ firstSeat: 101, quantity: 2 }]), 104);
});

test("first seat: çakışma tespiti", () => {
  assert.deepEqual(findSeatConflicts([{ quantity: 2, firstSeat: 100 }, { quantity: 4, firstSeat: 200 }]), []);
  assert.deepEqual(findSeatConflicts([{ quantity: 4, firstSeat: 200 }, { quantity: 4, firstSeat: 203 }]), [[0, 1]]);
  assert.deepEqual(findSeatConflicts([{ quantity: 2, firstSeat: 100 }, { quantity: 2, firstSeat: 102 }]), []);
});

test("floor tespiti", () => {
  for (const n of ["Innenraum Stehplatz", "Golden Circle", "GA Floor", "Pitch Standing", "Fosso", "Staanplaats", "Pelouse Or"]) {
    assert.equal(isFloorCategory(n), true, n);
  }
  for (const n of ["Unterrang", "Mittelrang", "Oberrang", "VIP", "Gallery", "Ring", "Tribune Noord"]) {
    assert.equal(isFloorCategory(n), false, n);
  }
});

test("events/details dönüşümü: aynı adlı section'lar tekilleşir, ID'ler saklanır", () => {
  const d = normalizeEventDetails({
    id: "e1", name: "Bon Jovi Vienna", date: "2027-06-11", time: "19:00",
    address: "Ernst-Happel-Stadion, Wien, Austria", map_url: "https://x/map.svg",
    performers: [{ name: "Bon Jovi" }],
    event_exchanges: [{ exchange_id: 18, title: "Stubhub (Europe)", requires_row_and_first_seat: 0, requires_delivery_option: 0 }],
    categories: [{ id: 1, name: "Unterrang", sections: [{ id: 10, name: "Unterrang" }, { id: 11, name: "Unterrang " }, { id: 12, name: "Block A" }] }],
  });
  assert.deepEqual(d.categories[0].sections, [{ name: "Unterrang", ids: [10, 11] }, { name: "Block A", ids: [12] }]);
  assert.equal(d.performers[0], "Bon Jovi");
  assert.equal(d.exchanges[0].title, "Stubhub (Europe)");
  assert.equal(cityFromAddress(d.address), "Wien");
  assert.equal(cityFromAddress("Amsterdam, Netherlands"), "");
});

test("inventory/options dönüşümü: panel adları ve alt tipler", () => {
  const o = normalizeOptions({
    ticket_types: [{ id: "eticket", name: "eTicket", children: [{ id: "pdf", name: "PDF E-Ticket" }] }, { id: "mobile", name: "mobile" }],
    restrictions: [{ id: 201, name: "Limited or Obstructed View (printed on ticket)" }],
  });
  assert.deepEqual(o.ticketTypes.map((t) => t.name), ["E-ticket", "External Transfer"]);
  assert.equal(o.ticketTypes[0].subTypes[0].id, "pdf");
  assert.equal(o.restrictions[0].id, 201);
});

test("Algolia yerel tarih + yakın tarih kuralı", () => {
  assert.deepEqual(localEpochToDateTime(Date.UTC(2027, 0, 8, 20, 0) / 1000), { date: "2027-01-08", time: "20:00" });
  const base = { id: "a", name: "André Rieu Amsterdam", date: "2027-01-08", venueName: "Ziggo Dome, Amsterdam, Netherlands" };
  assert.equal(isNearbySameEvent(base, { ...base, id: "b", date: "2027-01-09" }), true);
  assert.equal(isNearbySameEvent(base, { ...base, id: "c", date: "2027-01-20" }), false);
  assert.equal(isNearbySameEvent(base, { ...base, id: "d", name: "Other Artist", date: "2027-01-10" }), false);
  assert.equal(isNearbySameEvent(base, { ...base }), false);
});

test("SVG temizleme: script, olaylar ve dış linkler gider; iç referanslar kalır", () => {
  const dirty = `<svg onload="x()"><script>alert(1)</script><a href="https://evil"><text>A</text></a>
    <use xlink:href="#b"/><rect fill="url(#g)" style="background:url('https://e/x.png')"/><foreignObject><div/></foreignObject>
    <g data-section="unterrang_a" class="block"><path d="M0"/></g></svg>`;
  const s = sanitizeSvg(dirty);
  assert.ok(!/script|onload|https:\/\/evil|foreignObject|https:\/\/e\/x/i.test(s), s);
  assert.ok(s.includes('xlink:href="#b"') && s.includes("url(#g)") && s.includes('data-section="unterrang_a"'));
});

const baseTemplate = () => ({
  id: "t", name: "Ziggo Dome · test", broker: "Cafer", ticketType: "mobile",
  events: [{ id: "e", eventDate: "2027-01-08", dateToShip: "2027-01-06",
    layout: { categories: [{ name: "Ring", sections: [{ name: "101" }, { name: "102" }] }] } }],
  categories: [{ id: "c", tixstockName: "Ring", ourName: "Lower", faceValue: 10000,
    groups: [{ id: "g", name: "Grup-1", sections: ["101"],
      listings: [{ id: "l1", quantity: 2, firstSeat: 100, price: 25000 }, { id: "l2", quantity: 4, firstSeat: 200, price: 24000 }] }] }],
  sections: [{ categoryId: "c", sectionName: "101", groupId: "g" }],
});

test("eksik alan kontrolü: tam şablon geçer", () => {
  assert.deepEqual(validateTemplate(baseTemplate()), { ok: true, issues: [] });
});

test("eksik alan kontrolü: eksikler ve çakışma raporlanır", () => {
  const t = baseTemplate();
  t.ticketType = "eticket";
  t.categories[0].faceValue = null;
  t.categories[0].groups[0].listings[1] = { id: "l2", quantity: 4, firstSeat: 101, price: null };
  t.sections.push({ categoryId: "c", sectionName: "999", groupId: "g" });
  const { ok, issues } = validateTemplate(t);
  assert.equal(ok, false);
  const fields = issues.map((i) => i.field);
  for (const f of ["subTicketType", "category.faceValue", "listing.price", "listing.firstSeat", "section.missingInEvent"]) {
    assert.ok(fields.includes(f), f);
  }
});
