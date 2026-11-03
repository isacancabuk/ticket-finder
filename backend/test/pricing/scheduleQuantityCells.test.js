import { test } from "node:test";
import assert from "node:assert/strict";
import {
  daysToEvent,
  isEventExpired,
  checkIntervalMs,
  nextCheckAfterSuccess,
  nextCheckAfterError,
  initialSpreadCheckAt,
} from "../../src/pricing/core/schedule.js";
import { tixstockCanBuyExactly, vividCanBuy, seatsInAdjacentRuns } from "../../src/pricing/core/quantity.js";
import { cellState } from "../../src/pricing/core/cells.js";

const HOUR = 3600 * 1000;
const MIN = 60 * 1000;
const now = new Date(2026, 10, 2, 12, 0, 0); // 2026-11-02 12:00 yerel

test("§7 Karar 1: check interval tablosu", () => {
  const at = (days) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return checkIntervalMs(iso, now) / HOUR;
  };
  assert.equal(at(200), 24);
  assert.equal(at(180), 24);
  assert.equal(at(179), 12);
  assert.equal(at(90), 12);
  assert.equal(at(89), 6);
  assert.equal(at(30), 6);
  assert.equal(at(29), 3);
  assert.equal(at(10), 3);
  assert.equal(at(9), 1);
  assert.equal(at(0), 1);
});

test("§7 Karar 2: başarılı check sonrası interval + 10–20 dk jitter", () => {
  const event = "2026-11-08"; // 6 gün → 1 saat
  assert.equal(nextCheckAfterSuccess(event, now, () => 0).getTime() - now.getTime(), HOUR + 10 * MIN);
  const max = nextCheckAfterSuccess(event, now, () => 0.9999).getTime() - now.getTime();
  assert.ok(max < HOUR + 20 * MIN && max > HOUR + 19 * MIN);
});

test("§7 Karar 7: retry 15 dk'dan başlayıp 2 katına çıkar, normal interval'i geçmez", () => {
  const far = "2027-12-01"; // 24 saat interval
  const delays = [1, 2, 3, 4, 10].map((n) => (nextCheckAfterError(far, n, now).getTime() - now.getTime()) / MIN);
  assert.deepEqual(delays, [15, 30, 60, 120, 24 * 60]);
  const near = "2026-11-05"; // 1 saat interval
  assert.equal((nextCheckAfterError(near, 4, now).getTime() - now.getTime()) / MIN, 60);
});

test("§11 Karar 4: etkinlik günü aktif, ertesi gün sona erer", () => {
  assert.equal(isEventExpired("2026-11-02", now), false);
  assert.equal(isEventExpired("2026-11-01", now), true);
  assert.equal(isEventExpired("2026-11-03", now), false);
  assert.equal(daysToEvent("2026-11-02", now), 0);
  assert.equal(daysToEvent("2026-11-01", now), -1);
});

test("§16 Karar 5: ilk açılışta check'ler ilk 1 saate yayılır", () => {
  assert.equal(initialSpreadCheckAt(now, () => 0).getTime(), now.getTime());
  assert.ok(initialSpreadCheckAt(now, () => 0.9999).getTime() - now.getTime() < HOUR);
});

test("§6.1 TixStock: market listing ancak TAM 2 / 4 bilet alınabiliyorsa sayılır", () => {
  assert.equal(tixstockCanBuyExactly({ available: 5, splitType: "No Preferences" }, 2), true);
  assert.equal(tixstockCanBuyExactly({ available: 1, splitType: "No Preferences" }, 2), false);
  // "All Together": tümü alınmak zorunda → 4'lük market listing 2'li sayılmaz (Secondary "en az N" mantığında sayılıyordu)
  assert.equal(tixstockCanBuyExactly({ available: 4, splitType: "All Together" }, 2), false);
  assert.equal(tixstockCanBuyExactly({ available: 4, splitType: "All Together" }, 4), true);
  // "Avoid Leaving One Ticket": 3 biletten 2 alınırsa 1 kalır
  assert.equal(tixstockCanBuyExactly({ available: 3, splitType: "Avoid Leaving One Ticket" }, 2), false);
  assert.equal(tixstockCanBuyExactly({ available: 4, splitType: "Avoid Leaving One Ticket" }, 2), true);
  // "Sell In Multiples"
  assert.equal(tixstockCanBuyExactly({ available: 6, splitType: "Sell In Multiples", splitQuantity: 3 }, 2), false);
  assert.equal(tixstockCanBuyExactly({ available: 6, splitType: "Sell In Multiples", splitQuantity: 2 }, 4), true);
  // display_quantity sınırı
  assert.equal(tixstockCanBuyExactly({ available: 10, display: 2, splitType: "No Preferences" }, 4), false);
});

test("§6.1 Vivid: `m` listesinde 2 / 4 varsa sayılır", () => {
  assert.equal(vividCanBuy("1,2,3", 2), true);
  assert.equal(vividCanBuy("1,3", 2), false);
  assert.equal(vividCanBuy("4", 4), true);
  assert.equal(vividCanBuy(null, 2), false);
});

test("§14 Karar 6 / 8: yan yana koltuk sayısı (adım duyarlı)", () => {
  assert.equal(seatsInAdjacentRuns([1, 2, 3, 7, 9, 10], 2), 5);
  assert.equal(seatsInAdjacentRuns([1, 2, 3, 7, 9, 10], 4), 0);
  assert.equal(seatsInAdjacentRuns(["14", "15", "16", "17"], 4), 4);
  // step = 2 numaralama (46, 48, 50, 52)
  assert.equal(seatsInAdjacentRuns([46, 48, 50, 52, 60], 4), 4);
  assert.equal(seatsInAdjacentRuns([5], 2), 0);
});

test("§12 Karar 2: hücre durumları", () => {
  const ok = { lastError: null };
  assert.deepEqual(cellState({ linked: false, tracked: true, siteState: ok, snapshot: null }), { state: "none" });
  assert.deepEqual(cellState({ linked: true, tracked: false, siteState: ok, snapshot: null }), { state: "none" });
  assert.deepEqual(cellState({ linked: true, tracked: true, siteState: null, snapshot: null }), { state: "none" });
  assert.deepEqual(cellState({ linked: true, tracked: true, siteState: ok, snapshot: null }), { state: "searching" });
  assert.deepEqual(
    cellState({ linked: true, tracked: true, siteState: { lastError: "HTTP 403" }, snapshot: { priceDual: 1, priceQuad: 2 } }),
    { state: "error" }
  );
  assert.deepEqual(
    cellState({ linked: true, tracked: true, siteState: ok, snapshot: { priceDual: 150000, priceQuad: null }, isSource: true }),
    { state: "price", dual: 150000, quad: null, isSource: true }
  );
});

test("§5 Karar 3 (2026-11-02): Ticombo fee'siz fiyat = sellingEur / (1 + commissionRate / 100)", async () => {
  const { feeFreePerTicket } = await import("../../src/pricing/sites/ticombo.js");
  assert.equal(Math.round(feeFreePerTicket({ originalEur: 48, sellingEur: 262.65, commissionRate: 30 }) * 100), 20204);
  assert.equal(feeFreePerTicket({ originalEur: 99 }), 99);
});
