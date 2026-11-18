/* ======================================================================
 * Referans aralığı / seçilebilir kaynak senaryo testi (docs/listing-pricing/source-site.md §8)
 *
 * Sentetik fiyat kayıtları yazar ve decision'ı yeniden hesaplar; sitelere istek atmaz.
 * Lokal ortamda Telegram gönderilmez (PRICING_TELEGRAM_TEST=true → yalnızca log).
 *
 *   node --env-file=.env scripts/seedRangeScenario.js <listingId> phase1   # eski aralıkla geçmiş (−10 gün … −1 gün)
 *   node --env-file=.env scripts/seedRangeScenario.js <listingId> phase2   # güncel aralıkla son gün (−1 gün … şimdi, saatlik)
 *   node --env-file=.env scripts/seedRangeScenario.js <listingId> report   # satır durumları
 *
 * Senaryo (bilet başı €): kaynak ortalaması M = 100 her yerde; hedefler kategori başına sabit.
 * ====================================================================== */
import prisma from "../src/prisma.js";
import { recomputeListingDecision } from "../src/pricing/recomputeListingDecision.js";
import { buildPricingTelegramMessage } from "../src/pricing/notify/buildPricingTelegramMessage.js";
import { referenceRangeOf, listingSourceSite } from "../src/pricing/core/constants.js";

const [listingId, phase = "report"] = process.argv.slice(2);
if (!listingId) throw new Error("listingId gerekli");

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const STEP = 6 * HOUR;
const SITES = ["gigsberg", "viagogo", "stubhub", "vivid", "ticombo", "tixstock"];

/** Kategori → site → [2'li €, 4'lü €] (son değer); kaynak gigsberg = M */
const PRICES = {
  "Category 1": { gigsberg: [100, 100], viagogo: [140, 140], stubhub: [130, 130], vivid: [120, 120], ticombo: [110, 110], tixstock: [105, 105] },
  "Category 2": { gigsberg: [100, 100], viagogo: [140, 140], stubhub: [130, 130], vivid: [120, 120], ticombo: [110, 110], tixstock: [105, 105] },
  "Category 3": { gigsberg: [100, 100], viagogo: [160, 160], stubhub: [130, 130], vivid: [120, 120], ticombo: [110, 110], tixstock: [105, 105] },
};
/** Kaynak (Gigsberg) ilan sayısı [2'li, 4'lü]; Category 1 4'lü = 2 → AZ BİLET VAR */
const COUNTS = { "Category 1": [8, 2], "Category 2": [8, 8], "Category 3": [8, 8] };

/** Geçmişte hafif dalga; son kayıtta tam senaryo değeri */
const wave = (base, t, end, site) => (t >= end ? base : Math.round(base * (1 + 0.05 * Math.sin(t / (9 * HOUR) + site.length))));

async function writeSnapshots(rows, from, to, rangeOverride, step = STEP) {
  const data = [];
  for (let t = from; t <= to; t += step) {
    for (const row of rows) {
      for (const site of SITES) {
        const [p2, p4] = PRICES[row.category][site];
        const [c2, c4] = site === "gigsberg" ? COUNTS[row.category] : [12, 12];
        const r2 = rangeOverride ?? referenceRangeOf(row, 2);
        const r4 = rangeOverride ?? referenceRangeOf(row, 4);
        data.push({
          pricingListingId: row.id,
          listingId,
          site,
          checkedAt: new Date(t),
          isSource: site === "gigsberg",
          priceDual: wave(p2, t, to, site) * 100 * 2,
          priceQuad: wave(p4, t, to, site) * 100 * 4,
          listingCountDual: c2,
          listingCountQuad: c4,
          eventTotalListings: 300,
          listingPriceDual: row.listingPriceDual,
          listingPriceQuad: row.listingPriceQuad,
          referenceLowDual: r2.low,
          referenceHighDual: r2.high,
          referenceLowQuad: r4.low,
          referenceHighQuad: r4.high,
        });
      }
    }
  }
  await prisma.pricingPriceSnapshot.createMany({ data });
  // Gerçek kontrol gitmesin: sonraki kontrol etkinlik sonrasına
  await prisma.pricingSiteState.updateMany({
    where: { listingId },
    data: { lastCheckedAt: new Date(to), lastSuccessAt: new Date(to), lastError: null, consecutiveErrors: 0, nextCheckAt: new Date("2026-12-31T00:00:00Z") },
  });
  return data.length;
}

async function report() {
  const rows = await prisma.pricingListing.findMany({ where: { listingId }, orderBy: { category: "asc" } });
  const first = rows[0];
  console.log(`Kart: status=${first.status} kaynak=${listingSourceSite(first)} vurgu=${first.decisionRowId ? rows.find((r) => r.id === first.decisionRowId)?.category : "-"} ${first.decisionQuantity ?? ""} ${first.decisionSite ?? ""}`);
  for (const r of rows) {
    for (const [k, q] of [["Dual", 2], ["Quad", 4]]) {
      const rg = referenceRangeOf(r, q);
      console.log(
        `  ${r.category} ${q === 2 ? "2'li" : "4'lü"} | ilan ${r[`listingPrice${k}`] / 100} € | aralık %${rg.low}–${rg.high} | status=${r[`status${k}`]} koşullar=[${(r[`conditions${k}`] || []).join(", ")}] site=${r[`decisionSite${k}`] ?? "-"}`
      );
    }
  }
}

if (phase === "phase1") {
  const rows = await prisma.pricingListing.findMany({ where: { listingId }, orderBy: { category: "asc" } });
  const now = Date.now();
  const n = await writeSnapshots(rows, now - 10 * DAY, now - 1 * DAY, { low: 75, high: 125 });
  console.log(`phase1: ${n} kayıt (−10 gün … −1 gün, aralık 75–125)`);
  await recomputeListingDecision(listingId);
  await report();
} else if (phase === "phase2") {
  const rows = await prisma.pricingListing.findMany({ where: { listingId }, orderBy: { category: "asc" } });
  const now = Date.now();
  // Etkinliğe 10 günden az kaldığında beklenen kontrol aralığı 1 sa (grafik daha seyrek kaydı boşluk sayar)
  await prisma.pricingPriceSnapshot.deleteMany({ where: { listingId, checkedAt: { gt: new Date(now - 1 * DAY) } } });
  const n = await writeSnapshots(rows, now - 1 * DAY + HOUR, now, null, HOUR);
  console.log(`phase2: ${n} kayıt (−23 sa … şimdi, saatlik, satırların güncel aralığı)`);
  await recomputeListingDecision(listingId);
  await report();
} else if (phase === "message") {
  // Category 3 2'li FIRSAT VAR mesaj metni (gönderilmez, yalnızca yazdırılır)
  const rows = await prisma.pricingListing.findMany({ where: { listingId }, orderBy: { category: "asc" } });
  const row = rows.find((r) => r.category === "Category 3");
  const text = buildPricingTelegramMessage({
    listing: row,
    row,
    quantity: 2,
    condition: "OPPORTUNITY",
    listingPrice: row.listingPriceDual,
    source: { marketReference: 10000, count: 8 },
    targets: { viagogo: 16000, stubhub: 13000, vivid: 12000, ticombo: 11000, tixstock: 10500 },
    range: referenceRangeOf(row, 2),
    site: "viagogo",
    siteUrl: row.viagogoEventUrl,
  });
  console.log(text);
} else {
  await report();
}
process.exit(0);
