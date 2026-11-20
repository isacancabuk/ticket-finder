import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { getPriceContext } from "../../src/primary/services/priceMapFetcher.js";

// Event sayfası isteklerini sayan sahte axios adapter'ı
let pageFetches = 0;
let nextPage = () => ({ status: 200, data: "" });
axios.defaults.adapter = async (config) => {
  pageFetches++;
  const { status, data, throwError } = nextPage(config);
  if (throwError) throw Object.assign(new Error(throwError), { config });
  return { status, statusText: "", headers: {}, config, data };
};

const page = (ticketSelectionData, ticketTypes) =>
  `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: {
      pageProps: {
        initialReduxState: {
          ...(ticketTypes ? { ticketSelection: { ticketTypes } } : {}),
          api: { queries: { 'ticketSelection({"eventId":"1"})': { status: "fulfilled", data: ticketSelectionData } } },
        },
      },
    },
  })}</script></html>`;

const closedPage = page({ hasEnabledTicketTypes: false });
const openPage = page({ hasEnabledTicketTypes: true }, [
  { id: 41, prices: [{ id: 5, faceValue: "100", serviceFeeChargesValue: "10" }] },
]);

function withClock(t, start = Date.now()) {
  let now = start;
  t.mock.method(Date, "now", () => now);
  return (ms) => { now += ms; };
}

test("satış kapalı sayfa 20 dk boyunca yeniden çekilmez, sonra tekrar çekilir", async (t) => {
  const advance = withClock(t);
  nextPage = () => ({ status: 200, data: closedPage });
  const before = pageFetches;

  const first = await getPriceContext("closed-1", "es", "");
  assert.deepEqual(first, { priceMap: null, salesClosed: true });
  for (let i = 0; i < 50; i++) await getPriceContext("closed-1", "es", "");
  assert.equal(pageFetches - before, 1, "50 tick boyunca tek sayfa isteği");

  advance(20 * 60 * 1000 + 1);
  nextPage = () => ({ status: 200, data: openPage });
  const reopened = await getPriceContext("closed-1", "es", "");
  assert.equal(pageFetches - before, 2);
  assert.equal(reopened.salesClosed, false);
  assert.deepEqual(reopened.priceMap, { 41: { 5: 11000 } });
});

test("fiyat haritası bulunursa süresiz önbellekte kalır", async (t) => {
  const advance = withClock(t);
  nextPage = () => ({ status: 200, data: openPage });
  const before = pageFetches;
  await getPriceContext("open-1", "de", "");
  advance(24 * 60 * 60 * 1000);
  const again = await getPriceContext("open-1", "de", "");
  assert.equal(pageFetches - before, 1);
  assert.deepEqual(again.priceMap, { 41: { 5: 11000 } });
});

test("sayfa okunamazsa (403 / kuyruk) 5 dk bekler, satış durumu bilinmiyor döner", async (t) => {
  const advance = withClock(t);
  nextPage = () => ({ throwError: "Request failed with status code 403" });
  const before = pageFetches;

  const r = await getPriceContext("blocked-1", "nl", "");
  assert.deepEqual(r, { priceMap: null, salesClosed: false });
  await getPriceContext("blocked-1", "nl", "");
  assert.equal(pageFetches - before, 1);

  advance(5 * 60 * 1000 + 1);
  nextPage = () => ({ status: 200, data: "<html>queue page</html>" });
  const q = await getPriceContext("blocked-1", "nl", "");
  assert.deepEqual(q, { priceMap: null, salesClosed: false });
  assert.equal(pageFetches - before, 2);
});
