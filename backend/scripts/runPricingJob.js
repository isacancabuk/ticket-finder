import "../src/loadEnv.js";
import fs from "fs";
import { syncBuiltinESMExports } from "module";

/* ======================================================================
 * Tek bir pricing işini elle çalıştırır (backend-scheduler.md §17 Faz 5 testi)
 *
 * Gerçek runPricingQuery: veritabanına YAZAR (snapshot, check kaydı, iş satırı, decision).
 * Cookie / session dosyalarına yazmaz (test sırasında cookie'lere dokunulmaz).
 * Telegram: TELEGRAM_PRICING_CHAT_ID boşsa bildirimler yalnızca log'a yazılır.
 *
 *   node scripts/runPricingJob.js --listing <listingId veya baş harfleri> [--site <site>]
 *   --site verilmezse listing'in tüm iş satırları sırayla çalışır.
 * ====================================================================== */

fs.writeFileSync = () => {};
fs.renameSync = () => {};
syncBuiltinESMExports();

const { default: prisma } = await import("../src/prisma.js");
const { runPricingQuery } = await import("../src/pricing/runPricingQuery.js");

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? null : args[i + 1] ?? true;
};

try {
  const key = arg("listing");
  if (!key) throw new Error("--listing gerekli");
  const row = await prisma.pricingListing.findFirst({ where: { listingId: { startsWith: key } } });
  if (!row) throw new Error(`Listing bulunamadı: ${key}`);

  const states = await prisma.pricingSiteState.findMany({ where: { listingId: row.listingId }, orderBy: { site: "asc" } });
  const sites = arg("site") ? [arg("site")] : states.map((s) => s.site);
  for (const [i, site] of sites.entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, 2000));
    console.log(`\n▷ runPricingQuery(${row.listingId.slice(0, 8)}, ${site})`);
    const r = await runPricingQuery(row.listingId, site);
    console.log(`  → ${JSON.stringify(r)}`);
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
