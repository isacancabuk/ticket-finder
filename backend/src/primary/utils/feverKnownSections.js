import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

/**
 * Fever etkinlikleri için görülen bölüm (kategori) önbelleği.
 *
 * Fever SSR sayfası yalnız o an satışta olan kategorileri verir; tükenen ya da henüz açılmayan
 * kategoriler listeden düşer. Fetcher ve manifest her okumada gördüklerini buraya ekler, manifest
 * de listeyi bu önbellekle birleştirir. Dosya runtime'da yazılır, git'te takip edilmez.
 *
 * Yapı: { byPlan: { [planId]: { eventName, updatedAt, sections: { [kodKüçükHarf]: { code, label, lastPriceCents, currency, firstSeenAt } } } } }
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(__dirname, "../../..");
let storeFile = path.join(BACKEND_DIR, "fever-known-sections.json");

let store = { byPlan: {} };
let loadedMtimeMs = -1;

function reloadIfChanged() {
  try {
    const { mtimeMs } = fs.statSync(storeFile);
    if (mtimeMs === loadedMtimeMs) return;
    const parsed = JSON.parse(fs.readFileSync(storeFile, "utf-8"));
    if (parsed && typeof parsed === "object") {
      store = { byPlan: parsed.byPlan && typeof parsed.byPlan === "object" ? parsed.byPlan : {} };
    }
    loadedMtimeMs = mtimeMs;
  } catch (err) {
    if (err.code === "ENOENT") {
      store = { byPlan: {} };
      loadedMtimeMs = -1;
    }
  }
}

function persistStore() {
  const tmp = `${storeFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf-8");
  fs.renameSync(tmp, storeFile);
  loadedMtimeMs = fs.statSync(storeFile).mtimeMs;
}

/** Yönlendirilen planlar (861137 → 830101) aynı kaydı paylaşır. */
export function feverPlanKey(plan) {
  return String(plan?.redirectedToPlanId || plan?.planId || "").trim();
}

/**
 * Plan okumasında görülen kategorileri önbelleğe ekler. Yalnız yeni kod geldiğinde ya da
 * satıştaki en düşük fiyat değiştiğinde dosyaya yazar. Hata fırlatmaz.
 *
 * @param {object} plan - fetchFeverPlanState() sonucu (ok: true)
 */
export function rememberFeverSections(plan) {
  try {
    if (!plan?.ok) return;
    const key = feverPlanKey(plan);
    if (!key) return;

    reloadIfChanged();
    const entry = store.byPlan[key] || { eventName: null, updatedAt: null, sections: {} };
    const now = new Date().toISOString();
    let changed = !store.byPlan[key];

    const upsert = (code, { label = null, priceCents = null, currency = null } = {}) => {
      const clean = String(code || "").trim();
      if (!clean) return;
      const k = clean.toLowerCase();
      const prev = entry.sections[k];
      if (!prev) {
        entry.sections[k] = { code: clean, label, lastPriceCents: priceCents, currency, firstSeenAt: now };
        changed = true;
        return;
      }
      if (label && !prev.label) {
        prev.label = label;
        changed = true;
      }
      if (priceCents != null && (prev.lastPriceCents !== priceCents || prev.currency !== currency)) {
        prev.lastPriceCents = priceCents;
        prev.currency = currency;
        changed = true;
      }
    };

    const groups = new Map();
    for (const leaf of plan.leaves || []) {
      if (!groups.has(leaf.sectionCode)) groups.set(leaf.sectionCode, []);
      groups.get(leaf.sectionCode).push(leaf);
    }
    for (const [code, group] of groups.entries()) {
      const prices = group
        .filter((l) => l.hasAvailableTickets && l.availableTickets > 0 && l.totalPriceCents != null)
        .map((l) => l.totalPriceCents);
      const currency = group.find((l) => l.currency)?.currency || plan.priceCurrency || null;
      upsert(code, { priceCents: prices.length > 0 ? Math.min(...prices) : null, currency });
    }
    for (const tab of plan.tabs || []) {
      const label = tab.alt && tab.alt.toLowerCase() !== String(tab.label).toLowerCase() ? tab.alt : null;
      upsert(tab.label, { label });
    }

    if (plan.eventName && entry.eventName !== plan.eventName) {
      entry.eventName = plan.eventName;
      changed = true;
    }
    if (!changed) return;

    entry.updatedAt = now;
    store.byPlan[key] = entry;
    persistStore();
  } catch (err) {
    console.warn(`[FEVER-SECTIONS] ⚠️ önbellek yazılamadı: ${err.message}`);
  }
}

/**
 * @param {string} planKey - feverPlanKey(plan)
 * @returns {Array<{code: string, label: string|null, lastPriceCents: number|null, currency: string|null}>}
 */
export function getKnownFeverSections(planKey) {
  reloadIfChanged();
  const entry = store.byPlan[String(planKey || "").trim()];
  return entry ? Object.values(entry.sections) : [];
}

/** Testler için: önbellek dosyasını değiştirir ve bellekteki kopyayı sıfırlar. */
export function _setFeverKnownSectionsFile(filePath) {
  storeFile = filePath;
  store = { byPlan: {} };
  loadedMtimeMs = -1;
}
