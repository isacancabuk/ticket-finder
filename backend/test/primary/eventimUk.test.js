import test from "node:test";
import assert from "node:assert/strict";

import { parseTicketmasterUrl } from "../../src/primary/utils/parseTicketmasterUrl.js";
import {
  parsePriceString,
  parseEventimDateToIso,
  parseEventimMetadata,
  parseEventimSeatmapOptions,
  parseEventimPriceData,
} from "../../src/primary/utils/eventimTokenProvider.js";
import {
  isSeeTicketsUrl,
  getEventimPortalInfo,
  parseSeeTicketsHtml,
  evaluateSeeTickets,
  buildSeeTicketsManifestSections,
  extractSeeTicketsGroupName,
} from "../../src/primary/utils/seeticketsParser.js";
import {
  buildEventimV7BlockUrl,
  matchesSection,
} from "../../src/primary/utils/ticketoneHelpers.js";
import {
  evaluateBlockV7,
  evaluateResaleOffers,
} from "../../src/primary/fetchers/fetch-eventim.js";
import { mergeVenueBlockNames } from "../../src/primary/utils/venueSectionCache.js";

test("parseTicketmasterUrl parses all Eventim DE, Eventim UK, and SeeTickets UK URLs", () => {
  const bleacher = parseTicketmasterUrl(
    "https://www.eventim.co.uk/event/bleachers-eventim-apollo-21537283/",
  );
  assert.equal(bleacher.site, "EVENTIM");
  assert.equal(bleacher.domain, "UK");
  assert.equal(bleacher.eventId, "21537283");

  const catseye = parseTicketmasterUrl(
    "https://www.eventim.co.uk/event/catseye-katseye-exp-hmv-empire-22436600/?affiliate=FSM",
  );
  assert.equal(catseye.site, "EVENTIM");
  assert.equal(catseye.domain, "UK");
  assert.equal(catseye.eventId, "22436600");

  const foo = parseTicketmasterUrl(
    "https://www.eventim.co.uk/event/uk-foo-fighters-gloucester-guildhall-21536245/?affiliate=FSM",
  );
  assert.equal(foo.site, "EVENTIM");
  assert.equal(foo.domain, "UK");
  assert.equal(foo.eventId, "21536245");

  const sienna = parseTicketmasterUrl(
    "https://www.eventim.co.uk/noapp/event/sienna-spiro-eventim-apollo-21780843/?affiliate=533&utm_source=533",
  );
  assert.equal(sienna.site, "EVENTIM");
  assert.equal(sienna.domain, "UK");
  assert.equal(sienna.eventId, "21780843");

  const sclub = parseTicketmasterUrl(
    "https://tickets.eventim.co.uk/event/s-club/ovo-hydro/3747373?aff=id1eventim&src=eventimuk&afsource=EUK",
  );
  assert.equal(sclub.site, "EVENTIM");
  assert.equal(sclub.domain, "UK");
  assert.equal(sclub.eventId, "3747373");
  assert.equal(sclub.eventSlug, "s-club");

  const sam = parseTicketmasterUrl(
    "https://www.seetickets.com/event/sam-fender-proper-massive-stadium-tour-27/cardiff-principality-stadium/3743552?afsource=EUK",
  );
  assert.equal(sam.site, "EVENTIM");
  assert.equal(sam.domain, "UK");
  assert.equal(sam.eventId, "3743552");

  const de = parseTicketmasterUrl(
    "https://www.eventim.de/event/andre-rieu-tour-2027-uber-arena-berlin-21471874/",
  );
  assert.equal(de.site, "EVENTIM");
  assert.equal(de.domain, "DE");
  assert.equal(de.eventId, "21471874");

  assert.throws(
    () => parseTicketmasterUrl("https://www.eventim.co.uk/artist/sam-fender/"),
    /Eventim UK/,
  );
});

test("Portal detection resolves DE, UK CTS, and SeeTickets correctly", () => {
  assert.equal(isSeeTicketsUrl("https://tickets.eventim.co.uk/event/s-club/ovo-hydro/3747373"), true);
  assert.equal(isSeeTicketsUrl("https://www.seetickets.com/event/sam-fender/cardiff/3743552"), true);
  assert.equal(isSeeTicketsUrl("https://www.eventim.co.uk/event/bleachers-21537283/"), false);

  assert.deepEqual(
    getEventimPortalInfo("https://www.eventim.co.uk/event/bleachers-21537283/"),
    {
      portal: "UK",
      domain: "UK",
      engine: "cts",
      platformId: 5,
      origin: "https://www.eventim.co.uk",
      currency: "GBP",
      symbol: "£",
    },
  );
  assert.deepEqual(
    getEventimPortalInfo("https://tickets.eventim.co.uk/event/s-club/ovo-hydro/3747373"),
    {
      portal: "SEETICKETS",
      domain: "UK",
      engine: "seetickets",
      platformId: null,
      origin: "https://tickets.eventim.co.uk",
      currency: "GBP",
      symbol: "£",
    },
  );
  assert.deepEqual(
    getEventimPortalInfo("https://www.eventim.de/event/andre-rieu-21471874/"),
    {
      portal: "DE",
      domain: "DE",
      engine: "cts",
      platformId: 1,
      origin: "https://www.eventim.de",
      currency: "EUR",
      symbol: "€",
    },
  );
});

test("parsePriceString supports both UK GBP and DE EUR formats", () => {
  assert.equal(parsePriceString("£ 53.60"), 53.6);
  assert.equal(parsePriceString("£1,250.50"), 1250.5);
  assert.equal(parsePriceString("£86.10"), 86.1);
  assert.equal(parsePriceString("53,60 €"), 53.6);
  assert.equal(parsePriceString("1.234,56 €"), 1234.56);
});

test("parseEventimDateToIso & parseEventimMetadata handle UK dates & affiliate omissions", () => {
  assert.equal(parseEventimDateToIso("03/12/2026"), "2026-12-03");
  assert.equal(parseEventimDateToIso("29.01.2027"), "2027-01-29");
  assert.equal(parseEventimDateToIso("2027-01-10T11:00:00Z"), "2027-01-10");

  const ukHtml = `
    <html>
      <head>
        <title>eventim.co.uk</title>
        <meta property="og:title" content="CATSEYE (KATSEYE EXP) @ hmv Empire | COVENTRY - Sun., 10/01/2027" />
      </head>
      <body>
        <div class="fastbooking-item" data-qa="fastBookingItem-1">
          <div class="pc-list-category"><span>Standing</span></div>
          <span data-qa="fastBookingItem-1-price">£ 24.50</span>
          <span data-qa="fastBookingRadio-1"></span>
        </div>
      </body>
    </html>
  `;
  const meta = parseEventimMetadata(ukHtml, {
    eventName: "CATSEYE (KATSEYE EXP)",
    eventLocation: "hmv Empire, COVENTRY",
    eventDate: "2027-01-10T11:00:00Z",
  });
  assert.deepEqual(meta, {
    eventName: "CATSEYE (KATSEYE EXP)",
    eventLocation: "hmv Empire, COVENTRY",
    eventDate: "2027-01-10",
  });

  const cats = parseEventimPriceData(ukHtml);
  assert.equal(cats.length, 1);
  assert.equal(cats[0].priceCents, 2450);
  assert.equal(cats[0].available, true);
});

test("parseEventimSeatmapOptions falls back to resalewidget seatmapConfiguration.apiOptions", () => {
  const siennaHtml = `
    <section data-c="resalewidget">
      <script type="application/configuration">
        {
          "eventId": "21780843",
          "platformId": 5,
          "seatmapConfiguration": {
            "apiOptions": {
              "baseUrl": "https://public-api.eventim.com",
              "id": "web-5-21780843",
              "params": {
                "a_systemId": 1,
                "timestamp": "1796211000",
                "signature": "abc123"
              }
            }
          }
        }
      </script>
    </section>
  `;
  const opts = parseEventimSeatmapOptions(siennaHtml);
  assert.ok(opts);
  assert.equal(opts.fromResaleWidget, true);
  assert.equal(opts.server, "https://public-api.eventim.com");
  assert.equal(opts.cId, 5);
  assert.equal(opts.evId, "21780843");
  assert.match(opts.mappingUrl, /^\/seatmap\/api\/public\/mapping\/web-5-21780843\?/);
  assert.match(opts.mappingUrl, /a_systemId=1/);
});

const SAM_FENDER_FIXTURE_HTML = `
<html>
<head>
  <title>Sam Fender - Proper Massive Stadium Tour '27 Tickets | Cardiff Principality Stadium, Cardiff | Thursday 10 June 2027 at 17:00</title>
  <meta property="og:title" content="Sam Fender - Proper Massive Stadium Tour '27" />
  <script type="application/ld&#x2B;json">{"@type":"MusicEvent","offers":[{"name":"STANDING","availability":"InStock"}]}</script>
</head>
<body>
  <input id="EventId" name="EventId" value="DF-3743552" />
  <input id="Event_Name" name="Event.Name" value="Sam Fender - Proper Massive Stadium Tour '27" />
  <input id="Event_Starts" name="Event.Starts" value="10/06/2027 17:00:00" />

  <div class="v2-price-row" data-pricetype="2" data-currency-code="GBP" data-priceGlobalId="DF-3743552_2">
    <div class="v2-price-row__price"><h4>STANDING</h4></div>
    <div class="v2-price-row__price-label">£97.00 <em class="fees">Face value (£86.00)</em></div>
    <p class="v2-price-status">Currently unavailable</p>
  </div>

  <div class="v2-price-row" data-pricetype="5" data-currency-code="GBP" data-priceGlobalId="DF-3743552_5">
    <div class="v2-price-row__price"><h4>SEATS</h4></div>
    <div class="v2-price-row__price-label">£64.00 <em class="fees">Face value (£56.00)</em></div>
    <p class="v2-price-status">Sold out</p>
  </div>

  <div class="v2-price-row" data-pricetype="4" data-currency-code="GBP" data-priceGlobalId="DF-3743552_4">
    <div class="v2-price-row__price"><h4>SEATS</h4></div>
    <div class="v2-price-row__price-label">£86.00 <em class="fees">Face value (£76.00)</em></div>
    <select class="qty-sel" data-ticket-price="86.00" data-max-quantity="6" data-max-sell="6" data-item-type="Admission">
      <option value="0">0</option><option value="6">6</option>
    </select>
    <select class="sel-blocks" blockpricetype="4">
      <option value="">Best Available</option>
      <option value="U14@35">U14 - East Stand - Upper Tier </option>
      <option value="U23@35">U23 - South Stand - Upper Tier </option>
    </select>
  </div>

  <div class="v2-price-row" data-pricetype="3" data-currency-code="GBP" data-priceGlobalId="DF-3743552_3">
    <div class="v2-price-row__price"><h4>SEATS</h4></div>
    <div class="v2-price-row__price-label">£108.00 <em class="fees">Face value (£96.00)</em></div>
    <select class="qty-sel" data-ticket-price="108.00" data-max-quantity="6" data-max-sell="6" data-item-type="Admission">
      <option value="0">0</option><option value="6">6</option>
    </select>
    <select class="sel-blocks" blockpricetype="3">
      <option value="">Best Available</option>
      <option value="M28@20">M28 - West Stand - Middle Tier</option>
      <option value="M25@25">M25 - West Stand - Middle Tier</option>
    </select>
  </div>

  <script>
    var priceSeatBlockData = [
      {
        "GlobalId": "DF-3743552_4",
        "SeatingBlocks": [
          { "seatingBlockId": 5722107, "PriceType": 4, "SinglesOnly": false, "Remaining": 344, "BlockAndBestId": "U14@35", "BlockIdentifier": "U14", "Label": "U14 - East Stand - Upper Tier", "Availability": [1,2,4,6,10,13] },
          { "seatingBlockId": 5722092, "PriceType": 4, "SinglesOnly": false, "Remaining": 344, "BlockAndBestId": "U23@35", "BlockIdentifier": "U23", "Label": "U23 - South Stand - Upper Tier", "Availability": [1,2,3,4,5,6,8,10] }
        ]
      },
      {
        "GlobalId": "DF-3743552_3",
        "SeatingBlocks": [
          { "seatingBlockId": 5722104, "PriceType": 3, "SinglesOnly": false, "Remaining": 191, "BlockAndBestId": "M28@20", "BlockIdentifier": "M28", "Label": "M28 - West Stand - Middle Tier", "Availability": [3] },
          { "seatingBlockId": 5722076, "PriceType": 3, "SinglesOnly": true, "Remaining": 191, "BlockAndBestId": "M25@25", "BlockIdentifier": "M25", "Label": "M25 - West Stand - Middle Tier", "Availability": [1,3] }
        ]
      }
    ];
  </script>
</body>
</html>
`;

test("SeeTickets HTML parser, evaluator, and manifest builder comply with contract", () => {
  const parsed = parseSeeTicketsHtml(SAM_FENDER_FIXTURE_HTML);

  assert.equal(parsed.metadata.eventName, "Sam Fender - Proper Massive Stadium Tour '27");
  assert.equal(parsed.metadata.eventLocation, "Cardiff Principality Stadium, Cardiff");
  assert.equal(parsed.metadata.eventDate, "2027-06-10");
  // Remaining MUST be summed ONCE per active GlobalId: 344 + 191 = 535 (never multiplied per block!)
  assert.equal(parsed.placesCount, 535);
  assert.equal(parsed.rows.length, 4);

  // Sold-out STANDING row ignored despite fake ld+json InStock
  const standingRes = evaluateSeeTickets(parsed, { section: "STANDING", minSeats: 1 });
  assert.equal(standingRes.isAvailable, false);
  assert.equal(standingRes.priceExceeded, false);
  assert.equal(standingRes.foundPrice, null);
  assert.equal(standingRes.placesCount, 535);

  // Consecutive & prevent-single check:
  // U14 has Availability [1,2,4,6,10,13]: minSeats=3 passes via 6/10/13 (leaving >=2), minSeats=4 passes directly
  const u14Min3 = evaluateSeeTickets(parsed, { section: "U14", minSeats: 3 });
  assert.equal(u14Min3.isAvailable, true);
  assert.equal(u14Min3.foundPrice, 8600);

  // If a block only had [1,2,4], minSeats=3 MUST fail (taking 3 from 4 leaves 1 single seat)
  const preventSingleParsed = parseSeeTicketsHtml(
    SAM_FENDER_FIXTURE_HTML.replace("[1,2,4,6,10,13]", "[1,2,4]"),
  );
  const u14PreventSingle = evaluateSeeTickets(preventSingleParsed, { section: "U14", minSeats: 3 });
  assert.equal(u14PreventSingle.isAvailable, false);
  assert.equal(u14PreventSingle.priceExceeded, false);

  const u14Min4 = evaluateSeeTickets(parsed, { section: "U14", minSeats: 4 });
  assert.equal(u14Min4.isAvailable, true);
  assert.equal(u14Min4.foundPrice, 8600);

  // M28 has Availability [3]: passes minSeats=3, fails minSeats=2 (leaves 1) & minSeats=4
  const m28Min3 = evaluateSeeTickets(parsed, { section: "M28", minSeats: 3 });
  assert.equal(m28Min3.isAvailable, true);
  assert.equal(m28Min3.foundPrice, 10800);

  const m28Min2 = evaluateSeeTickets(parsed, { section: "M28", minSeats: 2 });
  assert.equal(m28Min2.isAvailable, false);

  // SinglesOnly=true (M25) rejects minSeats=2, accepts minSeats=1
  const m25Min2 = evaluateSeeTickets(parsed, { section: "M25", minSeats: 2 });
  assert.equal(m25Min2.isAvailable, false);
  const m25Min1 = evaluateSeeTickets(parsed, { section: "M25", minSeats: 1 });
  assert.equal(m25Min1.isAvailable, true);
  assert.equal(m25Min1.foundPrice, 10800);

  // Strict maxPrice & priceExceeded check
  const overBudget = evaluateSeeTickets(parsed, {
    section: "South Stand - Upper Tier",
    minSeats: 2,
    maxPrice: 7000,
  });
  assert.equal(overBudget.isAvailable, false);
  assert.equal(overBudget.priceExceeded, true);
  assert.equal(overBudget.foundPrice, 8600);

  // Manifest: deduplicated categories + stand/tier groups + individual blocks
  assert.equal(extractSeeTicketsGroupName("055 - Block 055 - Retractable Seats"), "Retractable Seats");
  assert.equal(extractSeeTicketsGroupName("U14 - East Stand - Upper Tier"), "East Stand - Upper Tier");

  const { sections, liveBlockNames } = buildSeeTicketsManifestSections(parsed);
  const codes = sections.map((s) => s.code);
  assert.ok(codes.includes("STANDING"));
  assert.ok(codes.includes("SEATS"));
  assert.ok(codes.includes("EAST STAND - UPPER TIER"));
  assert.ok(codes.includes("U14"));
  assert.ok(codes.includes("M28"));
  assert.equal(liveBlockNames.length, 4);

  const seatsRow = sections.find((s) => s.code === "SEATS");
  assert.match(seatsRow.name, /✅ SEATS \(£64\.00 - £108\.00\)/);

  // Venue cache fallback when sold out
  const soldOutParsed = {
    metadata: parsed.metadata,
    rows: [{ title: "SEATS", priceCents: 6400, available: false, blocks: [] }],
    placesCount: 0,
  };
  const { sections: cachedSections } = buildSeeTicketsManifestSections(soldOutParsed, {
    rawVenueName: "Cardiff Principality Stadium",
    blockNames: ["U14 - East Stand - Upper Tier", "M28 - West Stand - Middle Tier"],
  });
  assert.ok(cachedSections.some((s) => s.code === "__VENUE_HEADER__"));
  assert.ok(cachedSections.some((s) => s.code === "U14" && s.name === "U14 - East Stand - Upper Tier"));
});

test("Eventim v7 sub-block entrances split macro-blocks, consecutive runs, and resale filtering", () => {
  const blockUrl = buildEventimV7BlockUrl(
    "https://public-api.eventim.com/seatmap/api/public/seatmap/web-5-21537283?generateTiles=false&a_systemId=1&timestamp=123",
    302,
  );
  assert.equal(
    blockUrl,
    "https://public-api.eventim.com/seatmap/api/public/seatmap/web-5-21537283/block/302?a_systemId=1&timestamp=123",
  );

  // Boundary-safe sub-block matching (Block 1 must NOT match Block 10 or Block 11)
  assert.equal(matchesSection("Circle Block 1", "CIRCLE BLOCK 1"), true);
  assert.equal(matchesSection("Circle Block 1", "BLOCK 1"), true);
  assert.equal(matchesSection("Circle Block 10", "CIRCLE BLOCK 1"), false);
  assert.equal(matchesSection("Circle Block 10", "BLOCK 1"), false);
  assert.equal(matchesSection("Circle Block 11", "CIRCLE BLOCK 1"), false);
  assert.equal(matchesSection("Circle Block 4", "Block 4"), true);

  // Macro-block with seats 1001, 1002 (Circle Block 3) and 1003, 1004 (Circle Block 4)
  // Notice 1002 & 1003 are adjacent coordinates in the same row array,
  // but belong to DIFFERENT sub-blocks so must NOT form a 2-seat consecutive run!
  const macroBlock = {
    id: 302,
    name: "Circle",
    rows: [
      {
        id: 1,
        seats: [[[1001, 0, 0], [1, 10, 0], [1, 10, 0], [1, 10, 0]]],
      },
    ],
    generalAdmissions: [],
  };
  const seatPcMap = new Map([
    [1001, 41981933],
    [1002, 41981933],
    [1003, 41981933],
    [1004, 41981933],
  ]);
  // Seats 1002 (Block 3) & 1003 (Block 4) available -> maxRun MUST be 1 for each, NOT 2!
  const boundaryAvail = new Map([
    [1001, 0],
    [1002, 1],
    [1003, 1],
    [1004, 0],
  ]);
  const seatToEntrance = new Map([
    [1001, "Circle Block 3"],
    [1002, "Circle Block 3"],
    [1003, "Circle Block 4"],
    [1004, "Circle Block 4"],
  ]);

  const splitStats = evaluateBlockV7(
    macroBlock,
    seatPcMap,
    new Map(),
    boundaryAvail,
    new Map(),
    seatToEntrance,
  );
  assert.equal(splitStats.get("41981933::Circle Block 3").maxRun, 1);
  assert.equal(splitStats.get("41981933::Circle Block 4").maxRun, 1);

  // Seats 1003 & 1004 both in Circle Block 4 -> maxRun MUST be 2 only for Circle Block 4
  const sameSubAvail = new Map([
    [1001, 0],
    [1002, 0],
    [1003, 1],
    [1004, 1],
  ]);
  const pairStats = evaluateBlockV7(
    macroBlock,
    seatPcMap,
    new Map(),
    sameSubAvail,
    new Map(),
    seatToEntrance,
  );
  assert.equal(pairStats.has("41981933::Circle Block 3"), false);
  assert.equal(pairStats.get("41981933::Circle Block 4").maxRun, 2);

  // Resale offer matching via ticketEntrances ("Circle Block 3")
  const offers = [
    {
      numberOfTickets: 2,
      buyerPayableAmountOffer: 120.0,
      seatIds: [1001, 1002],
      ticketAreas: "Circle",
      ticketEntrances: "Circle Block 3",
      ticketRows: "Z",
      ticketSeats: "49, 50",
      tdlPriceLevelName: "Circle Seated",
    },
    {
      numberOfTickets: 2,
      buyerPayableAmountOffer: 110.0,
      seatIds: [1003, 1004],
      ticketAreas: "Circle",
      ticketEntrances: "Circle Block 6",
      ticketRows: "T",
      ticketSeats: "4, 5",
      tdlPriceLevelName: "Circle Seated",
    },
  ];
  const block3Resale = evaluateResaleOffers(offers, {
    section: "CIRCLE BLOCK 3",
    effectiveMinSeats: 2,
    seatSegmentInfo: null,
    gaIdToBlockName: null,
  });
  assert.equal(block3Resale.hits.length, 1);
  assert.equal(block3Resale.hits[0].label, "Circle Block 3 (Resale)");
  assert.equal(block3Resale.hits[0].priceCents, 6000);
  assert.equal(block3Resale.totalResaleTickets, 4);
});

test("mergeVenueBlockNames cumulatively merges blocks across venue events without duplicates", () => {
  const merged = mergeVenueBlockNames(
    ["401 - Upper Tier - Limited View", "402 - Upper Tier", "101 - Lower Tier"],
    ["402 - Upper Tier", "406 - Upper Tier", "102 - Lower Tier", "  "],
  );
  assert.deepEqual(merged, [
    "101 - Lower Tier",
    "102 - Lower Tier",
    "401 - Upper Tier - Limited View",
    "402 - Upper Tier",
    "406 - Upper Tier",
  ]);
});

test("buildSeeTicketsManifestSections surfaces extra cached venue blocks alongside partial live blocks", () => {
  const partialLiveParsed = {
    metadata: { eventName: "Maisie Peters", eventLocation: "The O2 Arena, London", venueName: "The O2 Arena" },
    rows: [
      {
        title: "SEATS",
        priceCents: 5534,
        available: true,
        maxQuantity: 4,
        blocks: [
          { blockIdentifier: "402", label: "402 - Upper Tier", singlesOnly: false, availability: [1, 3] },
        ],
      },
    ],
    placesCount: 29,
  };

  const { sections, liveBlockNames } = buildSeeTicketsManifestSections(partialLiveParsed, {
    rawVenueName: "The O2 Arena",
    blockNames: ["101 - Lower Tier", "402 - Upper Tier", "408 - Upper Tier"],
  });

  assert.deepEqual(liveBlockNames, ["402 - Upper Tier"]);
  // Live block 402 emitted once under __BLOCKS_HEADER__, NOT duplicated under __VENUE_HEADER__
  assert.equal(sections.filter((s) => s.code === "402").length, 1);
  assert.ok(sections.some((s) => s.code === "__VENUE_HEADER__"));
  assert.ok(sections.some((s) => s.code === "101" && s.name === "101 - Lower Tier"));
  assert.ok(sections.some((s) => s.code === "408" && s.name === "408 - Upper Tier"));
});
