import test from "node:test";
import assert from "node:assert/strict";

import {
  extractNoTicketsByGameId,
  isSmartQueueAreaResponse,
} from "../../src/primary/utils/sgClient.js";
import { fetchSG } from "../../src/primary/fetchers/fetch-sg.js";

const BTS_GAME_HTML = `
  <table>
    <tr><th>Event Date &amp; Time</th><th>Event Name</th><th>Venue</th><th>Status</th></tr>
    <tr id="26sg_bts-908289b4" class="text-center" data-key="3442">
      <td>17 Dec 2026 (Thu.) 07:00 pm</td>
      <td>BTS WORLD TOUR &#039;ARIRANG&#039; IN SINGAPORE</td>
      <td>National Stadium</td>
      <td><a class="btn btn-primary" href="https://ticketmaster.sg/ticket/area/26sg_bts/3442">Find tickets</a><div>No tickets available</div></td>
    </tr>
    <tr id="26sg_bts-75031ec2" class="text-center" data-key="3443">
      <td>19 Dec 2026 (Sat.) 07:00 pm</td>
      <td>BTS WORLD TOUR &#039;ARIRANG&#039; IN SINGAPORE</td>
      <td>National Stadium</td>
      <td><a class="btn btn-primary" href="https://ticketmaster.sg/ticket/area/26sg_bts/3443">Find tickets</a><div>No tickets available</div></td>
    </tr>
    <tr id="27sg_maroon5-8a69cfed" class="text-center" data-key="3772">
      <td>12 Feb 2027 (Fri.) 08:00 pm</td>
      <td>Maroon 5 Asia 2027 in Singapore</td>
      <td>National Stadium</td>
      <td><a class="btn btn-primary" href="https://ticketmaster.sg/ticket/area/27sg_maroon5/3772">Find tickets</a></td>
    </tr>
  </table>
`;

test("extractNoTicketsByGameId identifies sessions marked No tickets available / Sold out", () => {
  const map = extractNoTicketsByGameId(BTS_GAME_HTML);
  assert.deepEqual(map, {
    "3442": true,
    "3443": true,
    "3772": false,
  });
});

test("isSmartQueueAreaResponse distinguishes SmartQueue reverse-proxy & redirects from genuine 403 blocks", () => {
  // SmartQueue Next.js proxy with sq-proxy-to-host and queueConfig
  assert.equal(
    isSmartQueueAreaResponse(
      { status: 200, headers: { vary: "sq-proxy-to-host, Accept-Encoding" } },
      "<html><body></body></html>",
    ),
    true,
  );
  assert.equal(
    isSmartQueueAreaResponse(
      { status: 200, headers: {} },
      '<script id="__NEXT_DATA__">{"props":{"pageProps":{"queueConfig":{"queueStart":"2026-12-01"}}}}</script>',
    ),
    true,
  );
  // Queue-it / Ticketmaster queue redirects (both queue. and queues.)
  assert.equal(
    isSmartQueueAreaResponse(
      { status: 302, headers: { location: "https://queue.ticketmaster.sg/..." } },
      "",
    ),
    true,
  );
  assert.equal(
    isSmartQueueAreaResponse(
      { status: 302, headers: { location: "https://queues.ticketmaster.com/..." } },
      "",
    ),
    true,
  );
  // Genuine 403 block or normal non-queue page
  assert.equal(
    isSmartQueueAreaResponse(
      { status: 403, headers: { "tm-bl": "1" } },
      '{"response":"dynamic_block"}',
    ),
    false,
  );
  assert.equal(
    isSmartQueueAreaResponse(
      { status: 200, headers: { vary: "Accept-Encoding" } },
      "<html><body>Normal area page</body></html>",
    ),
    false,
  );
});

test("fetchSG treats SmartQueue 403 dynamic_block as non-error FINDING and shares state across siblings", async () => {
  let mapCalls = 0;
  let queueCalls = 0;
  const calData = {
    ok: true,
    title: "BTS WORLD TOUR 'ARIRANG' IN SINGAPORE",
    venueName: "National Stadium",
    events: [{ id: "3442", title: "BTS WORLD TOUR 'ARIRANG' IN SINGAPORE", fieldName: "National Stadium" }],
    noTicketsByGameId: { "3442": true },
  };

  const deps = {
    fetchSGCalendarEvents: async () => calData,
    sgGet: async () => {
      mapCalls++;
      return {
        ok: false,
        blocked: true,
        httpStatus: 403,
        errorMessage: "BLOCK: Ticketmaster SG çerezi geçersiz veya engellendi (TM_SG_COOKIE yenilenmeli)",
      };
    },
    detectSGSmartQueue: async () => {
      queueCalls++;
      return true;
    },
  };

  const first = await fetchSG({
    eventId: "26sg_bts",
    seanceId: "3442",
    section: "645",
    minSeats: 1,
    _deps: deps,
  });

  assert.equal(first.success, true);
  assert.equal(first.isAvailable, false);
  assert.equal(first.priceExceeded, false);
  assert.equal(first.placesCount, 0);
  assert.equal(first._sgQueueActive, true);
  assert.ok(first._sharedPayload?.queueActive);
  assert.equal(mapCalls, 1);
  assert.equal(queueCalls, 1);

  // Sibling query sharing _sharedData makes 0 extra HTTP/probe calls and matches state
  const sibling = await fetchSG({
    eventId: "26sg_bts",
    seanceId: "3442",
    section: "113",
    minSeats: 2,
    _sharedData: first._sharedPayload,
    _deps: deps,
  });

  assert.equal(sibling.success, true);
  assert.equal(sibling.isAvailable, false);
  assert.equal(sibling.placesCount, 0);
  assert.equal(sibling._sgQueueActive, true);
  assert.equal(mapCalls, 1);
  assert.equal(queueCalls, 1);
});

test("fetchSG preserves BLOCK error when not in SmartQueue and shares blocked state with siblings", async () => {
  const deps = {
    fetchSGCalendarEvents: async () => ({
      ok: true,
      title: "Some Event",
      venueName: "National Stadium",
      events: [{ id: "3442", title: "Some Event", fieldName: "National Stadium" }],
      noTicketsByGameId: { "3442": false },
    }),
    sgGet: async () => ({
      ok: false,
      blocked: true,
      httpStatus: 403,
      errorMessage: "BLOCK: Ticketmaster SG çerezi geçersiz veya engellendi (TM_SG_COOKIE yenilenmeli)",
    }),
    detectSGSmartQueue: async () => false,
  };

  const first = await fetchSG({
    eventId: "26sg_bts",
    seanceId: "3442",
    section: "645",
    minSeats: 1,
    _deps: deps,
  });

  assert.equal(first.success, false);
  assert.equal(first.errorCategory, "BLOCK");
  assert.ok(first._sharedPayload?.blockedError);

  const sibling = await fetchSG({
    eventId: "26sg_bts",
    seanceId: "3442",
    section: "113",
    minSeats: 2,
    _sharedData: first._sharedPayload,
    _deps: deps,
  });

  assert.equal(sibling.success, false);
  assert.equal(sibling.errorCategory, "BLOCK");
  assert.equal(sibling.errorMessage, first.errorMessage);
});
