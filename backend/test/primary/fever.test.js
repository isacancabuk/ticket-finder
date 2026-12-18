import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { fetchFeverPlanState } from "../../src/primary/utils/feverClient.js";
import { fetchFever } from "../../src/primary/fetchers/fetch-fever.js";
import { fetchFeverManifestSections } from "../../src/primary/manifests/fetchFeverManifestSections.js";
import {
  _setFeverKnownSectionsFile,
  getKnownFeverSections,
} from "../../src/primary/utils/feverKnownSections.js";

// YE - Live in Abu Dhabi (feverup.com/m/830101, 2026-12-18 canlı yapının sadeleştirilmişi):
// Phase 3 > Category 4 / Category 2 > Section (session). Limited View session'ları açıklamadaki sekmelerde yok.
const session = (id, label, price, avail = 6) => ({
  value: {
    id,
    label,
    price,
    surcharge_per_ticket: 95,
    currency: "AED",
    has_available_tickets: avail > 0,
    available_tickets: avail,
    min_num_tickets: 1,
    max_num_tickets: 6,
    ticket_selector_step_quantity: 1,
    seat_selection_mode: "interactive",
    starts_at_iso: "2027-01-02T20:00:00+04:00",
  },
});
const category = (label, sessions) => ({
  default_label: label,
  value: { label_without_format: label },
  level: { type: "session", items: sessions },
});
const phase = (label, categories) => ({
  default_label: label,
  value: { label_without_format: label },
  level: { type: "default", items: categories },
});

const description =
  '<input id="tab1" data-session_id="1,2"><label for="tab1">Golden Circle</label>' +
  '<input id="tab2" data-session_id="613698158,613698160"><label for="tab2">Category 4</label>' +
  '<input id="tab3" data-session_id="613698125"><label for="tab3">Category 2</label>' +
  '<img alt="Golden Circle (Standing)"><img alt="Category 4"><img alt="Category 2">';

function feverPage(levelItems) {
  const state = {
    "immersive-plan-detail:830101:__base__": {
      id: 830101,
      name: "YE - Live in Abu Dhabi",
      description,
      cityCountryIsoCode: "AE",
      firstActiveSessionDate: "2027-01-02T20:00:00+04:00",
    },
    'LEVEL_TICKET_SELECTOR_SESSIONS.{"planId":830101}': { level: { type: "default", items: levelItems } },
  };
  return `<html><script id="serverapp-state" type="application/json">${JSON.stringify(state)}</script></html>`;
}

const ON_SALE = [
  phase("Phase 3", [
    category("Category 4", [
      session(661696125, "Section 11 - Limited View", 695),
      session(613698158, "Section 11", 795),
    ]),
    category("Category 2", [session(613698125, "Section 10", 1295)]),
  ]),
];

function useFeverPage(t, getHtml) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.match(String(url), /feverup\.com\/m\/830101$/);
    return new Response(getHtml(), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = original;
  });
}

function useTempCache(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fever-known-"));
  const file = path.join(dir, "fever-known-sections.json");
  _setFeverKnownSectionsFile(file);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return file;
}

test("Fever: fiyat fazı bölüm kodundan çıkar, eski kod legacy olarak kalır", async (t) => {
  useTempCache(t);
  useFeverPage(t, () => feverPage(ON_SALE));
  const plan = await fetchFeverPlanState("830101");
  const limited = plan.leaves.find((l) => l.sessionId === "661696125");
  assert.equal(limited.sectionCode, "Category 4");
  assert.equal(limited.legacySectionCode, "Phase 3 - Category 4");
  assert.equal(limited.tabLabel, null);
});

test("Fever: kategori sorgusu sekmede olmayan Limited View session'ını da bulur; eski faz kodu eşleşir", async (t) => {
  useTempCache(t);
  useFeverPage(t, () => feverPage(ON_SALE));
  for (const section of ["Category 4", "Phase 3 - Category 4"]) {
    const r = await fetchFever({ eventId: "830101", section, minSeats: 2 });
    assert.equal(r.isAvailable, true, section);
    assert.equal(r.foundPrice, (695 + 95) * 100, section);
    assert.equal(r.foundSection, "Category 4", section);
  }
});

test("Fever manifest: satıştakiler + sekmeler + önbellekteki tükenen kategoriler", async (t) => {
  const file = useTempCache(t);
  let html = feverPage(ON_SALE);
  useFeverPage(t, () => html);

  const first = await fetchFeverManifestSections({ eventId: "830101" });
  assert.deepEqual(first.sections, [
    { code: "Category 4", name: "Category 4 (790.00 AED)" },
    { code: "Category 2", name: "Category 2 (1390.00 AED)" },
    { code: "Golden Circle", name: "Golden Circle (Standing) (Tükendi)" },
  ]);

  // Category 2 tükendi ve sayfadan da sekmeden de düştü → önbellekten gelir
  html = feverPage([phase("Phase 4", [category("Category 4", [session(613698158, "Section 11", 895)])])])
    .replace('<input id="tab3" data-session_id="613698125"><label for="tab3">Category 2</label>', "")
    .replace('<img alt="Category 2">', "");
  const second = await fetchFeverManifestSections({ eventId: "830101" });
  assert.deepEqual(second.sections.map((s) => s.name), [
    "Category 4 (990.00 AED)",
    "Golden Circle (Standing) (Tükendi)",
    "Category 2 (Tükendi)",
  ]);

  const known = getKnownFeverSections("830101");
  assert.equal(known.find((s) => s.code === "Category 2").lastPriceCents, 139000);
  assert.ok(fs.existsSync(file));
});

test("Fever önbelleği: değişiklik yoksa dosyaya tekrar yazmaz", async (t) => {
  const file = useTempCache(t);
  useFeverPage(t, () => feverPage(ON_SALE));
  await fetchFeverPlanState("830101");
  const mtime = fs.statSync(file).mtimeMs;
  await new Promise((r) => setTimeout(r, 20));
  await fetchFeverPlanState("830101");
  assert.equal(fs.statSync(file).mtimeMs, mtime);
});
