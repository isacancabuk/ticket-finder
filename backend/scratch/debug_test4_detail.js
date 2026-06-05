import { fetchTicketOne } from "../src/fetchers/fetch-ticketone.js";
import fs from "fs";
import path from "path";
import axios from "axios";

async function main() {
  const tokenFile = path.resolve("ticketone-tokens/ticketone-token-20140535.json");
  const tokens = JSON.parse(fs.readFileSync(tokenFile, "utf-8")).tokens;
  
  const activeHeaders = {
    "User-Agent": tokens.userAgent,
    Accept: "application/json, text/plain, */*",
    Referer: tokens.eventUrl,
    Origin: "https://www.ticketone.it",
  };
  
  const mappingUrl = tokens.seatmapOptions.mappingUrl;
  const availabilityUrl = tokens.seatmapOptions.availabilityUrl;
  
  const [mappingRes, availRes] = await Promise.all([
    axios.get(mappingUrl, { headers: activeHeaders }),
    axios.get(availabilityUrl, { headers: activeHeaders }),
  ]);
  
  const mappingData = mappingRes.data;
  const availData = availRes.data;
  
  const apiPriceCategories = mappingData.priceCategories || [];
  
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
  
  const decodedSeats = decodeDeltaSeats(mappingData.seats);
  const availabilityMap = decodeAvailability(availData.seats);
  
  const pcAvailSeats = {};
  const pcTotalSeats = {};
  
  const idToPcIndex = new Map();
  for (let i = 0; i < apiPriceCategories.length; i++) {
    const pc = apiPriceCategories[i];
    const rawId = pc.id || pc[0];
    idToPcIndex.set(String(rawId), i);
    const strId = String(rawId);
    if (strId.startsWith("p")) {
      idToPcIndex.set(strId.substring(1), i);
    } else {
      idToPcIndex.set("p" + strId, i);
    }
  }

  let cumulativeCategory = 0;
  for (const seat of decodedSeats) {
    cumulativeCategory += seat.field2;
    const pcIndex = idToPcIndex.get(String(cumulativeCategory));
    if (pcIndex !== undefined) {
      if (!pcTotalSeats[pcIndex]) pcTotalSeats[pcIndex] = 0;
      pcTotalSeats[pcIndex]++;
      const status = availabilityMap.get(seat.seatId);
      if (status === 0) {
        if (!pcAvailSeats[pcIndex]) pcAvailSeats[pcIndex] = [];
        pcAvailSeats[pcIndex].push(seat.seatId);
      }
    }
  }

  const ticketoneMd = JSON.parse(fs.readFileSync("/Users/isacancabuk/ticketmasteruk/ticketone.md", "utf-8"));
  const blocks = ticketoneMd.blocks;
  
  const blockPcMap = {};
  for (const block of blocks) {
    if (!block.name || !block.graphics?.[0]?.pcBlock) continue;
    blockPcMap[block.name] = new Set();
    for (const [pcIndex] of block.graphics[0].pcBlock) {
      blockPcMap[block.name].add(pcIndex);
    }
  }
  
  console.log("blockPcMap for PLATEA:", blockPcMap["PLATEA"]);
  
  let targetPcIndices = new Set();
  const section = "PLATEA";
  for (const block of blocks) {
    if (block.name.toUpperCase().includes(section)) {
      console.log(`Matched block: ${block.name}`);
      const pcs = blockPcMap[block.name];
      if (pcs) {
        for (const pc of pcs) targetPcIndices.add(pc);
      }
    }
  }
  
  console.log("Target PC indices:", Array.from(targetPcIndices));
  
  for (const pcIndex of targetPcIndices) {
    const pcEntry = apiPriceCategories[pcIndex];
    const rawId = pcEntry.id || pcEntry[0];
    let pcId = String(rawId);
    if (!pcId.startsWith("p")) pcId = "p" + pcId;
    
    const priceInfo = tokens.priceCategories.find(p => `p${p.id}` === pcId || String(p.id) === String(rawId));
    console.log(`PC index ${pcIndex} (${pcEntry.name}): priceCents = ${priceInfo?.priceCents}, availCount = ${pcAvailSeats[pcIndex]?.length}`);
  }
}

main().catch(console.error);
