import { test } from "node:test";
import assert from "node:assert/strict";
import { diffEvent, summarizeChanges } from "../../src/eventPrep/templateDiff.js";
import { multiBlockKeys, buildMapIndex, prepareInlineSvg } from "../../src/eventPrep/mapIndex.js";
import { validateTemplate } from "../../src/eventPrep/validation.js";

const layout = (cats, exchanges = [{ id: 23, title: "Preferred Partners" }]) => ({
  categories: Object.entries(cats).map(([name, secs], i) => ({ id: i, name, sections: secs.map((n) => ({ name: n, ids: [1] })) })),
  exchanges,
});
const ev = { id: "e1", eventName: "Bruno Mars Frankfurt", eventDate: "2027-07-31", eventTime: "19:00",
  layout: layout({ Logen: ["Logen"], Unterrang: ["Unterrang 2A", "Unterrang 4C"] }) };
const remote = { name: "Bruno Mars Frankfurt", date: "2027-07-31", time: "19:00", mapUrl: "x",
  layout: layout({ "Golden Circle": ["Golden Circle 1", "Golden Circle 2"], Logen: ["Logen"], Unterrang: ["Unterrang 2A"] },
    [{ id: 23, title: "Preferred Partners" }, { id: 18, title: "Stubhub (Europe)" }]) };

test("değişiklik: yeni kategori, kalkan blok, yeni exchange", () => {
  const d = diffEvent(ev, remote);
  assert.deepEqual(d.addedCategories, [{ category: "Golden Circle", sections: ["Golden Circle 1", "Golden Circle 2"] }]);
  assert.deepEqual(d.removedSections, [{ category: "Unterrang", sections: ["Unterrang 4C"] }]);
  assert.deepEqual(d.addedExchanges, [{ id: 18, title: "Stubhub (Europe)" }]);
  assert.equal(d.date, undefined);
});

test("değişiklik yoksa ya da kontrol edilmediyse null; etkinlik kalktıysa gone", () => {
  assert.equal(diffEvent(ev, null), null);
  assert.equal(diffEvent(ev, { ...remote, layout: ev.layout }), null);
  assert.deepEqual(diffEvent(ev, { gone: true }), { gone: true });
  assert.deepEqual(diffEvent(ev, { ...remote, layout: ev.layout, time: "20:00" }).time, { from: "19:00", to: "20:00" });
});

test("özet: gruptaki kalkan blok listelenir, satılmayacak listelenmez", () => {
  const t = {
    events: [{ ...ev, remote }],
    categories: [{ id: "c1", tixstockName: "Unterrang", groups: [{ id: "g1", name: "Lower 4" }] }],
    sections: [
      { categoryId: "c1", sectionName: "Unterrang 4C", groupId: "g1" },
      { categoryId: "c1", sectionName: "Unterrang 2A", groupId: "g1" },
    ],
  };
  const s = summarizeChanges(t);
  assert.equal(s.hasChanges, true);
  assert.deepEqual(s.removedGrouped, [{ category: "Unterrang", group: "Lower 4", section: "Unterrang 4C" }]);
});

test("doğrulama: hiçbir tarihte olmayan gruptaki blok hata verir", () => {
  const t = {
    id: "t", name: "x", broker: "b", ticketType: "mobile",
    events: [{ ...ev, dateToShip: "2027-07-29", layout: remote.layout }],
    categories: [{ id: "c1", tixstockName: "Unterrang", ourName: "Lower", faceValue: 100,
      groups: [{ id: "g1", name: "Lower 4", sections: ["Unterrang 4C"], listings: [{ id: "l", quantity: 2, firstSeat: 100, price: 500 }] }] }],
    sections: [{ categoryId: "c1", sectionName: "Unterrang 4C", groupId: "g1" }],
  };
  assert.ok(validateTemplate(t).issues.some((i) => i.field === "section.gone" && i.level === "error"));
});

test("harita: çok bloklu şekil, tire ve kelime sırası", () => {
  assert.deepEqual(multiBlockKeys("13-hi-15-ml"), ["13h", "13i", "15m", "15l"]);
  assert.deepEqual(multiBlockKeys("29-ml-hi-27"), ["29m", "29l", "27h", "27i"]);
  assert.deepEqual(multiBlockKeys("a"), []);
  const idx = buildMapIndex(
    ["unterrang_2-a", "oberrang_13-hi-15-ml", "innenraum-stehplatz_innenraum-stehplatz", "field_stage"],
    [
      { name: "Unterrang", sections: ["Unterrang 2A"] },
      { name: "Oberrang", sections: ["Oberrang 13H", "Oberrang 13I", "Oberrang 15L", "Oberrang 15M", "Oberrang 13G"] },
      { name: "Stehplatz Innenraum", sections: ["Stehplatz Innenraum"] },
    ],
  );
  const by = Object.fromEntries(idx.shapes.map((s) => [s.id, s]));
  assert.deepEqual([by["unterrang_2-a"].kind, by["unterrang_2-a"].sections], ["exact", ["Unterrang 2A"]]);
  assert.equal(by["oberrang_13-hi-15-ml"].kind, "candidates");
  assert.deepEqual(by["oberrang_13-hi-15-ml"].sections, ["Oberrang 13H", "Oberrang 13I", "Oberrang 15L", "Oberrang 15M"]);
  assert.equal(by["innenraum-stehplatz_innenraum-stehplatz"].kind, "exact");
  assert.equal(by.field_stage.kind, "none");
});

test("harita: haritanın kendi .block stili atılır, diğer kurallar kapsama alınır", () => {
  const out = prepareInlineSvg('<svg><style>.svg-stadium .block:not([fill]){fill:none}.svg-stadium .block:not([stroke-width]){stroke-width:14px}.st0{fill:red}</style></svg>');
  assert.equal(out, "<svg><style>.ep-map .st0 {fill:red}</style></svg>");
});
