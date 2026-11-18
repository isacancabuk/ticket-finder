import "../src/loadEnv.js";
import fs from "fs";
import path from "path";
import { syncBuiltinESMExports } from "module";
import { fileURLToPath } from "url";

// Cookie / session dosyalarına yazma kapalı (fetcher modülleri yüklenmeden önce); --save için gerçek yazma saklanır
const writeFile = fs.writeFileSync.bind(fs);
fs.writeFileSync = () => {};
fs.renameSync = () => {};
syncBuiltinESMExports();

const { default: prisma } = await import("../src/prisma.js");
const { SITE_ADAPTERS, siteApplies } = await import("../src/pricing/sites/index.js");
const { summarizeRows, sleep } = await import("../src/pricing/sites/common.js");
const { ALL_SITES, PRIMARY_SITE, QUANTITIES, listingSourceSite, referenceRangeOf } = await import("../src/pricing/core/constants.js");
const { evaluateRow, aggregateListing, newAlertConditions } = await import("../src/pricing/core/decision.js");

/* ======================================================================
 * Listing pricing dry-run (backend-scheduler.md §16 Karar 3, adım 3)
 *
 * Veritabanına YAZMAZ, Telegram'a GÖNDERMEZ, cookie / session dosyalarına yazmaz. Gerçek sitelere istek atar; eşleştirme, fiyat ve decision'ı
 * çalıştırıp §15'teki log bloğu biçiminde yazar.
 *
 *   node scripts/pricingDryRun.js --listing <listingId veya baş harfleri> [--site <site>] [--save]
 *   node scripts/pricingDryRun.js --file <listing.json> [--site <site>] [--save]
 *
 * --file: { listing: {...ortak alanlar}, rows: [{ id, category, <site>OriginalCategory, <site>Sections, listingPriceDual, listingPriceQuad }] }
 * --save: adaptör sonuçlarını docs/listing-pricing/raw-responses/dry-run/ altına yazar.
 * ====================================================================== */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAVE_DIR = path.resolve(__dirname, "../../docs/listing-pricing/raw-responses/dry-run");
const SITE_GAP_MS = 2000;

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? null : args[i + 1] ?? true;
};

const eur = (cents) => (cents == null ? "Aranıyor" : `${Math.round(cents / 100).toLocaleString("tr-TR")} €`);
const pad = (s, n) => String(s).padEnd(n);

async function loadListing() {
  if (arg("file")) {
    const data = JSON.parse(fs.readFileSync(arg("file"), "utf8"));
    return { listing: data.listing, rows: data.rows.map((r, i) => ({ ...data.listing, ...r, id: r.id || `row${i}` })) };
  }
  const key = arg("listing");
  if (!key) throw new Error("--listing ya da --file gerekli");
  const rows = await prisma.pricingListing.findMany({ where: { listingId: { startsWith: key } }, orderBy: { createdAt: "asc" } });
  if (!rows.length) throw new Error(`Listing bulunamadı: ${key}`);
  const listingId = rows[0].listingId;
  const own = rows.filter((r) => r.listingId === listingId);
  return { listing: own[0], rows: own };
}

function printBlock(site, role, listing, rows, raw, summary, ms) {
  const unit = site === PRIMARY_SITE ? "koltuk" : "ilan";
  console.log(`\n═══ [pricing:${site}] ${listing.eventFullName} (${String(listing.listingId || "").slice(0, 8)}) · ${rows.length} category${role === "source" ? " · SOURCE" : ""} ═══`);
  for (const row of rows) {
    const s = summary[row.id];
    const parts = QUANTITIES.map((q) => {
      const key = q === 2 ? "Dual" : "Quad";
      const d = s.detail[q];
      const price = s[`price${key}`];
      const extra = role === "source" && d.pool ? ` ort. ${d.pool.length}/${s[`count${key}`]} ${unit}` : ` ${s[`count${key}`] ?? "–"} ${unit}`;
      return `${q}'${q === 2 ? "li" : "lü"} ${pad(eur(price), 9)} (${extra.trim()}; s${d.sectionCount}/c${d.categoryCount})`;
    });
    console.log(`    ${pad(row.category, 22)} ${parts.join("  ")}`);
  }
  console.log(`    etkinlik toplamı=${raw.eventTotalListings ?? "–"} ${unit} | ${raw.requestCount} request | ${ms}ms`);
  if (raw.note) console.log(`    ⚠️ ${raw.note}`);
  console.log(`═══ [/${site}] ═══`);
}

async function main() {
  const { listing, rows } = await loadListing();
  const onlySite = arg("site");
  const sourceSite = listingSourceSite(listing);
  const sites = ALL_SITES.filter((s) => siteApplies(listing, s) && (!onlySite || s === onlySite));
  if (!sites.length) throw new Error("Bu listing için çalıştırılacak site yok");

  console.log(`Listing: ${listing.eventFullName} | ${listing.eventType} | ${listing.eventDate} | source=${sourceSite} | siteler: ${sites.join(", ")}`);

  const summaries = {};
  const saved = {};
  for (const [i, site] of sites.entries()) {
    if (i > 0) await sleep(SITE_GAP_MS);
    const role = site === sourceSite ? "source" : "target";
    const started = Date.now();
    try {
      const raw = await SITE_ADAPTERS[site].fetchListingPrices({ listing, rows, role });
      const summary = summarizeRows(raw, role);
      summaries[site] = summary;
      saved[site] = { role, raw, summary };
      printBlock(site, role, listing, rows, raw, summary, Date.now() - started);
    } catch (err) {
      saved[site] = { role, error: err.message };
      console.log(`\n❌ HATA [pricing:${site}] ${listing.eventFullName}: ${err.message}`);
    }
  }

  // Decision (§10) — dry-run'da önceki koşul yok; tüm koşullar "yeni" sayılır
  if (!onlySite || onlySite === sourceSite) {
    console.log(`\n── Decision (source=${sourceSite}) ──`);
    const decisionRows = [];
    rows.forEach((row, order) => {
      for (const q of QUANTITIES) {
        const key = q === 2 ? "Dual" : "Quad";
        const src = summaries[sourceSite]?.[row.id];
        const source = src ? { marketReference: src[`price${key}`], count: src[`count${key}`] ?? 0 } : null;
        const targets = {};
        for (const site of Object.keys(summaries)) {
          if (site === sourceSite || site === PRIMARY_SITE) continue;
          targets[site] = summaries[site][row.id]?.[`price${key}`] ?? null;
        }
        const listingPrice = row[`listingPrice${key}`];
        const r = evaluateRow({ listingPrice: listingPrice * q, source, targets, sourceSite, range: referenceRangeOf(row, q) });
        decisionRows.push({ rowId: row.id, order, quantity: q, ...r });
        const alerts = newAlertConditions([], r.conditions);
        console.log(
          `    ${pad(row.category, 22)} ${q}'${q === 2 ? "li" : "lü"}  L=${pad(eur(listingPrice), 9)} M=${pad(eur(source?.marketReference), 9)} N=${source?.count ?? "–"}  → ${pad(r.status, 11)} ${r.decisionSite ? `(${r.decisionSite})` : ""}${alerts.length ? `  📩 ${alerts.join(", ")}` : ""}`
        );
      }
    });
    const card = aggregateListing(decisionRows);
    const focus = card.decision ? rows.find((r) => r.id === card.decision.rowId)?.category : null;
    console.log(`    ▶ kart: ${card.status}${focus ? ` | vurgu: ${focus} ${card.decision.quantity}'${card.decision.quantity === 2 ? "li" : "lü"} · ${card.decision.site}` : ""}${card.badges.length ? ` | rozet: ${card.badges.join(", ")}` : ""}`);
  }

  if (arg("save")) {
    fs.mkdirSync(SAVE_DIR, { recursive: true });
    const file = path.join(SAVE_DIR, `${String(listing.listingId || "file").slice(0, 8)}_${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFile(file, JSON.stringify(saved, null, 1));
    console.log(`\n💾 ${file}`);
  }
}

main()
  .catch((err) => {
    console.error(`\n${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
