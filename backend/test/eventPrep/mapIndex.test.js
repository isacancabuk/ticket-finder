import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  slug, sectionKey, sectionTail, extractShapeIds, buildMapIndex, scopeSvgStyles, prepareInlineSvg,
} from "../../src/eventPrep/mapIndex.js";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "maps");
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(DIR, `${name}.json`), "utf8"));
const kinds = (idx) => idx.shapes.reduce((o, s) => ({ ...o, [s.kind]: (o[s.kind] || 0) + 1 }), {});
const shape = (idx, id) => idx.shapes.find((s) => s.id === id);

test("slug / sectionKey / sectionTail", () => {
  assert.equal(slug("Lower Tier"), "lower-tier");
  assert.equal(slug("Innenraum Stehplatz"), "innenraum-stehplatz");
  assert.equal(sectionKey("Lower Tier", "Lower Tier 110"), "110");
  assert.equal(sectionKey("Lower Tier", "110"), "110");
  assert.equal(sectionKey("Level 1", "Section 101"), "101");
  assert.equal(sectionTail("Mittelrang B2 – A"), "a");
});

test("extractShapeIds: Ziggo Dome SVG'sinden 36 şekil", () => {
  const ids = extractShapeIds(fs.readFileSync(path.join(DIR, "ziggo-dome.svg"), "utf8"));
  assert.equal(ids.length, 36);
  assert.deepEqual(ids.slice(0, 2), ["stage_stage", "floor_a"]);
});

test("Ziggo Dome: bire bir, genel adlar şekilsiz", () => {
  const f = fixture("ziggo-dome");
  const idx = buildMapIndex(f.shapes, f.categories);
  assert.deepEqual(kinds(idx), { none: 1, exact: 35 });
  assert.deepEqual(shape(idx, "floor_a"), { id: "floor_a", category: "Floor", kind: "exact", sections: ["Floor A"] });
  assert.equal(shape(idx, "stage_stage").kind, "none");
  assert.deepEqual(idx.noShape.flatMap((c) => c.sections).sort(), ["Lower Tier", "Upper Tier"]);
});

test("Tarihlere göre farklı adlar (110 / Lower Tier 110) aynı şekle düşer", () => {
  const f = fixture("ziggo-dome");
  const cats = f.categories.map((c) => (c.name === "Lower Tier" ? { ...c, sections: [...c.sections, "Lower Tier 110"] } : c));
  const s = shape(buildMapIndex(f.shapes, cats), "lower-tier_110");
  assert.equal(s.kind, "exact");
  assert.deepEqual(s.sections.sort(), ["110", "Lower Tier 110"]);
});

test("MECC, Sphere, Emirates: kesin eşleşme", () => {
  for (const [name, exact] of [["mecc", 34], ["sphere", 62], ["emirates", 151]]) {
    const f = fixture(name);
    const k = kinds(buildMapIndex(f.shapes, f.categories));
    assert.equal(k.exact, exact, name);
    assert.equal(k.candidates, undefined, name);
  }
});

test("Celtic Park: 'Section 101' ↔ level-1_101; gri alanlar tıklanamaz", () => {
  const f = fixture("celtic-park");
  const idx = buildMapIndex(f.shapes, f.categories);
  assert.equal(kinds(idx).exact, 82);
  assert.equal(shape(idx, "level-1_110").sections[0], "Section 110");
  assert.equal(shape(idx, "gray-fields_north-stand").kind, "none");
});

test("Ernst-Happel: harf şekilleri aday listesi verir", () => {
  const f = fixture("ernst-happel");
  const idx = buildMapIndex(f.shapes, f.categories);
  const a = shape(idx, "mittelrang_a");
  assert.equal(a.kind, "candidates");
  assert.ok(a.sections.length > 1);
  assert.ok(a.sections.every((n) => sectionTail(n) === "a" || sectionKey("Mittelrang", n) === "a"));
  // adaylar "haritada var" sayılmaz → listeden de seçilebilir
  assert.ok(idx.noShape.find((c) => c.category === "Mittelrang").sections.includes(a.sections[0]));
});

test("scopeSvgStyles: kurallar .ep-map altına alınır", () => {
  const out = scopeSvgStyles("<svg><style>.st0 { fill: none; }\n.st1, .st2{font-size:10px}</style></svg>");
  assert.match(out, /\.ep-map \.st0 \{/);
  assert.match(out, /\.ep-map \.st1, \.ep-map \.st2 \{/);
  assert.equal(prepareInlineSvg('<?xml version="1.0"?>\n<svg></svg>'), "<svg></svg>");
});
