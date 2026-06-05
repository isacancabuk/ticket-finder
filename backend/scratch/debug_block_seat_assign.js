import { getTicketOneTokens } from "../src/utils/ticketoneTokenProvider.js";
import axios from "axios";

const EVENT_URL = "https://www.ticketone.it/event/eros-ramazzotti-una-storia-importante-world-tour-stadio-olimpico-20140535/";

function decodeDeltaSeats(seatArray) {
  const decoded = [];
  let cumulativeId = 0;
  for (const entry of seatArray) {
    cumulativeId += entry[0];
    decoded.push({
      seatId: cumulativeId,
      field1: entry[1],
      field2: entry[2],
      pcs: entry[3] || [],
    });
  }
  return decoded;
}

function decodeAvailability(availArray) {
  const statusMap = new Map();
  let cumulativeId = 0;
  for (const entry of availArray) {
    cumulativeId += entry[0];
    statusMap.set(cumulativeId, entry[1]);
  }
  return statusMap;
}

async function main() {
  const tokens = await getTicketOneTokens(EVENT_URL);
  const { seatmapOptions, priceCategories, userAgent } = tokens;

  const apiHeaders = {
    "User-Agent": userAgent,
    Accept: "application/json, text/plain, */*",
    Referer: EVENT_URL,
    Origin: "https://www.ticketone.it",
  };

  // Fetch overview + mapping + availability
  const overviewUrl =
    `${seatmapOptions.server}/seatmap/api/SeatMapHandler` +
    `?smcVersion=v6.1&version=v6.2.11` +
    `&cType=${seatmapOptions.cType}&cId=${seatmapOptions.cId}` +
    `&evId=${seatmapOptions.evId}` +
    `&a_holds=1&a_rowRules=1` +
    seatmapOptions.additionalRequestParams +
    `&fun=json&areaId=0`;
  const resolveUrl = (url, server) =>
    url.startsWith("http") ? url : `${server}${url}`;
  const mappingUrl = resolveUrl(seatmapOptions.mappingUrl, seatmapOptions.server);
  const availabilityUrl = resolveUrl(seatmapOptions.availabilityUrl, seatmapOptions.server);

  const [overviewRes, mappingRes, availRes] = await Promise.all([
    axios.get(overviewUrl, { headers: apiHeaders, timeout: 15000 }),
    axios.get(mappingUrl, { headers: apiHeaders, timeout: 15000 }),
    axios.get(availabilityUrl, { headers: apiHeaders, timeout: 15000 }),
  ]);

  const blocks = overviewRes.data?.blocks || [];
  const mappingData = mappingRes.data;
  const availData = availRes.data;

  const apiPriceCategories = mappingData.priceCategories || [];
  const decodedSeats = decodeDeltaSeats(mappingData.seats);
  const availabilityMap = decodeAvailability(availData.seats);

  // Map categoryId → pcIndex
  const idToPcIndex = new Map();
  for (let i = 0; i < apiPriceCategories.length; i++) {
    const pc = apiPriceCategories[i];
    if (!pc) continue;
    const rawId = pc.id || pc[0];
    if (rawId !== undefined) {
      idToPcIndex.set(String(rawId), i);
      const strId = String(rawId);
      if (strId.startsWith("p")) idToPcIndex.set(strId.substring(1), i);
      else idToPcIndex.set("p" + strId, i);
    }
  }

  // Assign each seat its pcIndex
  let cumulativeCategory = 0;
  for (const seat of decodedSeats) {
    cumulativeCategory += seat.field2;
    seat.pcIndex = idToPcIndex.get(String(cumulativeCategory));
  }

  // Now let's see if we can match seats to blocks using pcBlock counts.
  // Each block has pcBlock: [[pcIndex, pcSubIndex, count, unknown], ...]
  // Theory: the pcSubIndex or the order might correspond to which seats belong to which block.
  // Let's try: for pcIndex=1, all seats in the mapping with pcIndex=1 should be
  // distributed across blocks that use pcIndex=1, in order.

  // Find all blocks using pcIndex=1
  const pc1Blocks = blocks
    .filter(b => b.graphics?.[0]?.pcBlock?.some(pb => pb[0] === 1))
    .map(b => ({
      name: b.name,
      pcBlock: b.graphics[0].pcBlock.filter(pb => pb[0] === 1),
      count: b.graphics[0].pcBlock.filter(pb => pb[0] === 1).reduce((sum, pb) => sum + pb[2], 0),
    }));
  
  console.log("=== Blocks using pcIndex=1 ===");
  let totalPc1Seats = 0;
  for (const b of pc1Blocks) {
    console.log(`  ${b.name}: count=${b.count} pcBlock=${JSON.stringify(b.pcBlock)}`);
    totalPc1Seats += b.count;
  }
  console.log(`Total seats across pcIndex=1 blocks: ${totalPc1Seats}`);

  // Count seats in mapping with pcIndex=1
  const mappingPc1Seats = decodedSeats.filter(s => s.pcIndex === 1);
  console.log(`Mapping API seats with pcIndex=1: ${mappingPc1Seats.length}`);

  // Sort blocks by pcSubIndex to see ordering
  console.log("\n=== pcSubIndex ordering for pcIndex=1 ===");
  const pc1BlocksSorted = blocks
    .filter(b => b.graphics?.[0]?.pcBlock?.some(pb => pb[0] === 1))
    .map(b => {
      const pb = b.graphics[0].pcBlock.find(p => p[0] === 1);
      return { name: b.name, pcSubIndex: pb[1], count: pb[2], unknown: pb[3] };
    })
    .sort((a, b) => a.pcSubIndex - b.pcSubIndex);
  
  for (const b of pc1BlocksSorted) {
    console.log(`  pcSubIndex=${b.pcSubIndex}: ${b.name} (${b.count} seats, unknown=${b.unknown})`);
  }

  // Try the theory: seats in pcIndex=1 are ordered in the mapping,
  // and we can split them by cumulative count from pcSubIndex order.
  console.log("\n=== Testing block assignment via cumulative seat counts ===");
  const pc1SeatIds = mappingPc1Seats.map(s => s.seatId).sort((a, b) => a - b);
  
  let offset = 0;
  for (const b of pc1BlocksSorted) {
    const blockSeatIds = pc1SeatIds.slice(offset, offset + b.count);
    const availableInBlock = blockSeatIds.filter(id => availabilityMap.get(id) === 0);
    
    // Check consecutive
    const sorted = availableInBlock.sort((a, b) => a - b);
    let maxRun = 0, run = 1;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] === sorted[i-1] + 1) { run++; } else { maxRun = Math.max(maxRun, run); run = 1; }
    }
    maxRun = Math.max(maxRun, run);
    
    console.log(`  ${b.name}: seats[${offset}..${offset + b.count - 1}], seatId range=[${blockSeatIds[0]}..${blockSeatIds[blockSeatIds.length - 1]}], available=${availableInBlock.length}, maxConsecutiveRun=${maxRun}`);
    offset += b.count;
  }
}

main().catch(console.error);
