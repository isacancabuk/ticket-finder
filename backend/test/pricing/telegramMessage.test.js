import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPricingTelegramMessage, brokerMention, formatEuro } from "../../src/pricing/notify/buildPricingTelegramMessage.js";
import { STATUS } from "../../src/pricing/core/constants.js";

// §13 Karar 4'teki örnekler (Pitbull Zürich; fiyatlar grup toplamı, cent)
const EUR = (v) => v * 100;
const listing = {
  eventType: "CONCERT",
  eventFullName: "Pitbull Zürich",
  eventDate: "2026-11-08",
  eventCountry: "CH",
  eventLocation: "Zürich",
  brooker: "Kadir",
  description: "Section 105 x 3",
  viagogoEventUrl: "https://www.stubhub.com/x/event/160624535/",
};

test("formatEuro: binlik ayraçlı tam euro", () => {
  assert.equal(formatEuro(EUR(1900)), "1.900 €");
  assert.equal(formatEuro(null), "–");
});

test("brokerMention: PRICING_TELEGRAM_USERNAMES'ten etiket, yoksa ad", () => {
  assert.equal(brokerMention("Kadir", "Cafer:@cafer, Kadir:kadir_tg"), "@kadir_tg");
  assert.equal(brokerMention("Okan", "Cafer:@cafer"), "Okan");
});

test("§13 FİYAT ARTTIR: listing price, ortalama, normal aralık, önerilen fiyat, Viagogo linki", () => {
  const text = buildPricingTelegramMessage({
    listing,
    row: { category: "Golden Circle" },
    quantity: 4,
    condition: STATUS.PRICE_UP,
    listingPrice: EUR(3000),
    source: { marketReference: EUR(2000), count: 5 },
    site: "viagogo",
    siteUrl: listing.viagogoEventUrl,
  });
  assert.equal(
    text,
    [
      "🔴 FİYAT ARTTIR — Pitbull Zürich",
      "📅 08.11.2026 · 🇨🇭 Zürich · 👤 Kadir",
      "📝 Not: Section 105 x 3",
      "",
      "🎫 Golden Circle · 4'lü",
      "   İlan fiyatımız: 3.000 €",
      "   Viagogo ortalaması: 2.000 € → normal aralık 3.500 € – 4.500 €",
      "   💡 Önerilen fiyat: 4.000 €",
      "🔗 Viagogo: https://www.stubhub.com/x/event/160624535/",
    ].join("\n")
  );
});

test("§13 AZ BİLET VAR: ilan sayısı ve sınır; ilan yoksa ortalama satırı yok", () => {
  const base = { listing, row: { category: "Lower Tier" }, quantity: 2, condition: STATUS.LOW_STOCK, listingPrice: EUR(1900), site: "viagogo" };
  const some = buildPricingTelegramMessage({ ...base, source: { marketReference: EUR(1050), count: 2 } });
  assert.match(some, /Viagogo'da yalnızca 2 ilan var \(sınır 3\)/);
  assert.match(some, /Viagogo ortalaması: 1\.050 € · İlan fiyatımız: 1\.900 €/);
  const none = buildPricingTelegramMessage({ ...base, source: { marketReference: null, count: 0 } });
  assert.match(none, /Viagogo'da ilan yok/);
  assert.doesNotMatch(none, /ortalaması/);
});

test("§13 FIRSAT VAR: fırsat sınırı, tetikleyen site, diğer siteler, tetikleyen sitenin linki", () => {
  const text = buildPricingTelegramMessage({
    listing: { ...listing, gigsbergEventUrl: "https://www.gigsberg.com/x/show-224047" },
    row: { category: "Golden Circle" },
    quantity: 2,
    condition: STATUS.OPPORTUNITY,
    listingPrice: EUR(2000),
    source: { marketReference: EUR(1000), count: 5 },
    targets: { gigsberg: EUR(1900), stubhub: EUR(1600), vivid: EUR(1700), ticombo: null },
    site: "gigsberg",
    siteUrl: "https://www.gigsberg.com/x/show-224047",
  });
  assert.match(text, /^🔵 FIRSAT VAR — Pitbull Zürich/);
  assert.match(text, /Viagogo ortalaması: 1\.000 € → sınır 1\.750 €/);
  assert.match(text, /Gigsberg en ucuz: 1\.900 €/);
  assert.match(text, /\(Vivid 1\.700 €, StubHub 1\.600 €, Ticombo ilan yok\)/);
  assert.match(text, /🔗 Gigsberg: https:\/\/www\.gigsberg\.com\/x\/show-224047$/);
});

test("§13 FIRSAT VAR: tetikleyen sitede ilan yoksa fiyat yerine 'ilan yok'", () => {
  const text = buildPricingTelegramMessage({
    listing,
    row: { category: "Lower Tier" },
    quantity: 4,
    condition: STATUS.OPPORTUNITY,
    listingPrice: EUR(2000),
    source: { marketReference: EUR(1000), count: 5 },
    targets: { vivid: null, stubhub: EUR(1600) },
    site: "vivid",
    siteUrl: "https://www.vividseats.com/x",
  });
  assert.match(text, /Vivid: ilan yok/);
  assert.match(text, /\(StubHub 1\.600 €\)/);
  assert.doesNotMatch(text, /en ucuz/);
});

test("§13 STOK YAPILABİLİR: Primary fiyatı, 2 katı, source ortalaması ve Ticketmaster linki", () => {
  const text = buildPricingTelegramMessage({
    listing,
    row: { category: "Lower Tier" },
    quantity: 2,
    condition: STATUS.STOCKABLE,
    listingPrice: EUR(2000),
    source: { marketReference: EUR(1000), count: 5 },
    primaryPrice: EUR(400),
    site: "ticketmaster",
    siteUrl: "https://www.ticketmaster.ch/x",
  });
  assert.match(text, /^🟢 STOK YAPILABİLİR — Pitbull Zürich/);
  assert.match(text, /Primary fiyatı: 400 € → 2 katı 800 €/);
  assert.match(text, /Viagogo ortalaması: 1\.000 €/);
  assert.match(text, /🔗 Ticketmaster: https:\/\/www\.ticketmaster\.ch\/x$/);
});

test("§13: futbolda source StubHub; not boşsa '—'", () => {
  const text = buildPricingTelegramMessage({
    listing: { ...listing, eventType: "FOOTBALL", description: "" },
    row: { category: "Longside Lower" },
    quantity: 2,
    condition: STATUS.PRICE_DOWN,
    listingPrice: EUR(4000),
    source: { marketReference: EUR(1240), count: 41 },
    site: "stubhub",
  });
  assert.match(text, /^🟣 FİYAT AZALT/);
  assert.match(text, /StubHub ortalaması: 1\.240 €/);
  assert.match(text, /📝 Not: —/);
});

test("§13: kullanıcı adı olmayan broker sayısal id ile etiketlenir (text_mention)", async () => {
  const { brokerMentionEntities } = await import("../../src/pricing/notify/buildPricingTelegramMessage.js");
  const env = "Cafer:@Cfrslnn, Kadir:5092712062";
  assert.equal(brokerMention("Kadir", env), "Kadir");
  assert.equal(brokerMention("Cafer", env), "@Cfrslnn");
  const text = "🔴 FİYAT ARTTIR — Pitbull Zürich\n📅 08.11.2026 · 🇨🇭 Zürich · 👤 Kadir\n📝 Not: —";
  const [e] = brokerMentionEntities(text, "Kadir", env);
  assert.equal(e.type, "text_mention");
  assert.equal(e.user.id, 5092712062);
  assert.equal(text.slice(e.offset, e.offset + e.length), "Kadir");
  assert.deepEqual(brokerMentionEntities(text, "Cafer", env), []);
});

test("PRICING_TELEGRAM_TEST=true (local) iken Not satırı TEST ile başlar", () => {
  const prev = process.env.PRICING_TELEGRAM_TEST;
  process.env.PRICING_TELEGRAM_TEST = "true";
  const base = { row: { category: "Golden Circle" }, quantity: 2, condition: STATUS.LOW_STOCK, listingPrice: 100, source: { marketReference: null, count: 0 } };
  assert.match(buildPricingTelegramMessage({ ...base, listing: { ...listing, description: "" } }), /📝 Not: TEST\n/);
  assert.match(buildPricingTelegramMessage({ ...base, listing }), /📝 Not: TEST — Section 105 x 3/);
  if (prev === undefined) delete process.env.PRICING_TELEGRAM_TEST;
  else process.env.PRICING_TELEGRAM_TEST = prev;
});
