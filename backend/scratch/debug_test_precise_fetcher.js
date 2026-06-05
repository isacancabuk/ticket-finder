import axios from "axios";
import { getTicketOneTokens } from "../src/utils/ticketoneTokenProvider.js";
import { normalizeError } from "../src/utils/normalizeError.js";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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

function decodeAreaRows(r) {
  const decoded = [];
  for (const row of r) {
    const rowId = row.i;
    for (const gEl of row.g || []) {
      let cumulativeId = 0;
      let cumulativeX = 0;
      let cumulativeY = 0;
      for (const s of gEl.s || []) {
        cumulativeId += s[0];
        cumulativeX += s[1];
        cumulativeY += s[2];
        decoded.push({
          seatId: cumulativeId,
          rowId,
          x: cumulativeX,
          y: cumulativeY,
        });
      }
    }
  }
  return decoded;
}

function matchesSection(blockOrCategoryName, targetSection) {
  if (!targetSection) return true;
  if (!blockOrCategoryName) return false;

  const targets = targetSection
    .split(/,+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
  const name = blockOrCategoryName.toUpperCase();

  return targets.some((target) => {
    if (name === target) return true;
    if (name.includes(target)) return true;
    if (name.startsWith(`${target} `) || name.endsWith(` ${target}`)) return true;
    if (name.startsWith(`${target}-`) || name.endsWith(`-${target}`)) return true;
    return false;
  });
}

function hasConsecutiveSeats(sortedIds, minSeats) {
  if (sortedIds.length < minSeats) return false;
  if (minSeats <= 1) return sortedIds.length >= 1;

  let run = 1;
  for (let i = 1; i < sortedIds.length; i++) {
    if (sortedIds[i] === sortedIds[i - 1] + 1) {
      run++;
      if (run >= minSeats) return true;
    } else {
      run = 1;
    }
  }
  return false;
}

function checkPreciseBlockSeats(blockSeats, availabilityMap, minSeats) {
  if (blockSeats.length < minSeats) return false;
  if (minSeats <= 1) {
    return blockSeats.some((s) => availabilityMap.get(s.seatId) === 1);
  }

  // Group by block name and rounded y coordinate (rounded to nearest 10) to represent actual physical rows
  const rowSeats = {};
  for (const s of blockSeats) {
    const status = availabilityMap.get(s.seatId);
    if (status === 1) {
      const roundedY = Math.round(s.y / 10) * 10;
      const rowKey = `${s.blockName}_${roundedY}`;
      if (!rowSeats[rowKey]) {
        rowSeats[rowKey] = [];
      }
      rowSeats[rowKey].push(s);
    }
  }

  // Check consecutive in each physical row group
  for (const rowKey of Object.keys(rowSeats)) {
    const seatsInRow = rowSeats[rowKey].sort((a, b) => a.x - b.x);
    let run = 1;
    for (let i = 1; i < seatsInRow.length; i++) {
      if (seatsInRow[i].seatId === seatsInRow[i - 1].seatId + 1) {
        run++;
        if (run >= minSeats) return true;
      } else {
        run = 1;
      }
    }
  }

  return false;
}

export async function fetchTicketOnePrecise({
  eventId,
  section,
  minSeats = 1,
  maxPrice,
  eventUrl,
}) {
  const start = Date.now();

  try {
    const tokens = await getTicketOneTokens(eventUrl);
    const { seatmapOptions, metadata, priceCategories, userAgent } = tokens;

    const eventName = metadata?.eventName || "TicketOne Event";
    const apiHeaders = {
      "User-Agent": userAgent,
      Accept: "application/json, text/plain, */*",
      Referer: eventUrl,
      Origin: "https://www.ticketone.it",
    };

    // 1. Fetch overview
    const seatMapUrl =
      `${seatmapOptions.server}/seatmap/api/SeatMapHandler` +
      `?smcVersion=v6.1&version=v6.2.11` +
      `&cType=${seatmapOptions.cType}&cId=${seatmapOptions.cId}` +
      `&evId=${seatmapOptions.evId}` +
      `&a_holds=1&a_rowRules=1` +
      seatmapOptions.additionalRequestParams +
      `&fun=json&areaId=0`;

    const seatMapRes = await axios.get(seatMapUrl, { headers: apiHeaders, timeout: 15000 });
    const blocks = seatMapRes.data?.blocks || [];

    // 2. Fetch Mapping + Availability
    const resolveUrl = (url, server) =>
      url.startsWith("http") ? url : `${server}${url}`;
    const mappingUrl = resolveUrl(seatmapOptions.mappingUrl, seatmapOptions.server);
    const availabilityUrl = resolveUrl(seatmapOptions.availabilityUrl, seatmapOptions.server);

    const [mappingRes, availRes] = await Promise.all([
      axios.get(mappingUrl, { headers: apiHeaders, timeout: 15000 }),
      axios.get(availabilityUrl, { headers: apiHeaders, timeout: 15000 }),
    ]);

    const mappingData = mappingRes.data;
    const availData = availRes.data;

    const apiPriceCategories = mappingData.priceCategories || [];
    const decodedSeats = decodeDeltaSeats(mappingData.seats);
    const availabilityMap = decodeAvailability(availData.seats);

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

    const seatPcMap = new Map();
    const pcAvailSeats = {};
    const pcTotalSeats = {};
    let totalEventAvailableCount = 0;

    let cumulativeCategory = 0;
    for (const seat of decodedSeats) {
      cumulativeCategory += seat.field2;
      const pcIndex = idToPcIndex.get(String(cumulativeCategory));
      if (pcIndex !== undefined) {
        seatPcMap.set(seat.seatId, pcIndex);
        if (!pcTotalSeats[pcIndex]) pcTotalSeats[pcIndex] = 0;
        pcTotalSeats[pcIndex]++;

        const status = availabilityMap.get(seat.seatId);
        if (status === 1) {
          totalEventAvailableCount++;
          if (!pcAvailSeats[pcIndex]) pcAvailSeats[pcIndex] = [];
          pcAvailSeats[pcIndex].push(seat.seatId);
        }
      }
    }

    const seatmapPcs = seatMapRes.data?.pcs || [];
    const rootPcIndexToId = new Map();
    for (let i = 0; i < seatmapPcs.length; i++) {
      const pc = seatmapPcs[i];
      const id = pc?.[0] || pc?.id;
      if (id !== undefined) {
        rootPcIndexToId.set(i, String(id).startsWith("p") ? String(id) : "p" + id);
      }
    }

    const blockPcMap = {};
    const blockCapacity = {};
    for (const block of blocks) {
      if (!block.name || !block.graphics?.[0]?.pcBlock) continue;
      blockPcMap[block.name] = new Set();
      let cap = 0;
      for (const [pcIndex, , count] of block.graphics[0].pcBlock) {
        const catId = rootPcIndexToId.get(pcIndex);
        if (catId) {
          blockPcMap[block.name].add(catId);
        }
        cap += count;
      }
      blockCapacity[block.name] = cap;
    }

    let isAvailable = false;
    let foundPrice = null;
    let priceExceeded = false;
    let foundSectionsSet = new Set();
    let sectionAvailableCount = 0;

    let targetPcIndices = new Set();
    let matchedBlockNames = [];
    let matchedBlockAreaIds = [];

    if (section && blocks.length > 0) {
      for (const block of blocks) {
        if (matchesSection(block.name, section)) {
          matchedBlockNames.push(block.name);
          if (block.areaId) {
            matchedBlockAreaIds.push({ name: block.name, areaId: block.areaId });
          }
          const catIds = blockPcMap[block.name];
          if (catIds) {
            for (const catId of catIds) {
              const mIdx = idToPcIndex.get(catId);
              if (mIdx !== undefined) targetPcIndices.add(mIdx);
            }
          }
        }
      }
    }

    if (targetPcIndices.size === 0 && section) {
      for (let i = 0; i < apiPriceCategories.length; i++) {
        const pcName = apiPriceCategories[i]?.name || "";
        if (matchesSection(pcName, section)) targetPcIndices.add(i);
      }
    }

    if (targetPcIndices.size === 0 && !section) {
      for (let i = 0; i < apiPriceCategories.length; i++) targetPcIndices.add(i);
    }

    if (targetPcIndices.size === 0) {
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        foundSection: null,
        placesCount: 0,
        eventName,
        latencyMs: Date.now() - start,
      };
    }

    const blockPcSeats = {};
    if (matchedBlockNames.length > 0) {
      for (const bName of matchedBlockNames) {
        const block = blocks.find((b) => b.name === bName);
        if (!block?.graphics?.[0]?.pcBlock) continue;
        for (const [pcIdx, , count] of block.graphics[0].pcBlock) {
          const catId = rootPcIndexToId.get(pcIdx);
          if (catId) {
            const mIdx = idToPcIndex.get(catId);
            if (mIdx !== undefined) {
              blockPcSeats[mIdx] = (blockPcSeats[mIdx] || 0) + count;
            }
          }
        }
      }
    }

    let preciseBlockSeatsByPc = {};
    let usePreciseCheck = false;

    if (matchedBlockAreaIds.length > 0) {
      try {
        console.log(`[fetch-ticketone] 🌐 Fetching area details for: ${matchedBlockAreaIds.map(b => b.name).join(", ")}`);
        const areaPromises = matchedBlockAreaIds.map((b) => {
          const areaUrl =
            `${seatmapOptions.server}/seatmap/api/SeatMapHandler` +
            `?smcVersion=v6.1&version=v6.2.11` +
            `&cType=${seatmapOptions.cType}&cId=${seatmapOptions.cId}` +
            `&evId=${seatmapOptions.evId}` +
            `&a_holds=1&a_rowRules=1` +
            seatmapOptions.additionalRequestParams +
            `&fun=json&areaId=${b.areaId}`;
          return axios.get(areaUrl, { headers: apiHeaders, timeout: 15000 })
            .then(res => ({ blockName: b.name, data: res.data }));
        });

        const areaResponses = await Promise.all(areaPromises);
        let allSucceeded = true;
        const tempPreciseSeats = {};

        for (const res of areaResponses) {
          const blockObj = res.data?.blocks?.[0];
          if (blockObj && blockObj.r) {
            const decodedArea = decodeAreaRows(blockObj.r);
            for (const s of decodedArea) {
              const pcIdx = seatPcMap.get(s.seatId);
              if (pcIdx !== undefined) {
                if (!tempPreciseSeats[pcIdx]) tempPreciseSeats[pcIdx] = [];
                tempPreciseSeats[pcIdx].push({
                  seatId: s.seatId,
                  rowId: s.rowId,
                  blockName: res.blockName,
                  x: s.x,
                  y: s.y,
                });
              }
            }
          } else {
            console.log(`[fetch-ticketone] Precise check skipped for '${res.blockName}': no 'r' rows data`);
            allSucceeded = false;
            break;
          }
        }

        if (allSucceeded) {
          preciseBlockSeatsByPc = tempPreciseSeats;
          usePreciseCheck = true;
          console.log("[fetch-ticketone] ✅ Precise row check active!");
        }
      } catch (err) {
        console.warn(`[fetch-ticketone] Precise check failed to load: ${err.message}`);
      }
    }

    const pcResults = [];

    for (const pcIndex of targetPcIndices) {
      const pcEntry = apiPriceCategories[pcIndex];
      if (!pcEntry) continue;

      const rawId = pcEntry.id;
      const pcId = "p" + rawId;
      const pcName = pcEntry.name;

      const priceInfo = priceCategories.find(
        (p) => `p${p.id}` === pcId || String(p.id) === String(rawId)
      );
      const priceCents = priceInfo?.priceCents || 0;

      const availSeats = pcAvailSeats[pcIndex] || [];
      sectionAvailableCount += availSeats.length;

      let meetsMinSeats;

      if (usePreciseCheck) {
        const blockSeats = preciseBlockSeatsByPc[pcIndex] || [];
        meetsMinSeats = checkPreciseBlockSeats(blockSeats, availabilityMap, minSeats);
      } else {
        const blockCap = blockPcSeats[pcIndex];
        if (blockCap !== undefined) {
          if (blockCap < minSeats) {
            meetsMinSeats = false;
          } else if (availSeats.length <= blockCap) {
            const sortedSeats = [...availSeats].sort((a, b) => a - b);
            meetsMinSeats = minSeats <= 1 ? sortedSeats.length >= 1 : hasConsecutiveSeats(sortedSeats, minSeats);
          } else if (availSeats.length <= blockCap * 2) {
            const sortedSeats = [...availSeats].sort((a, b) => a - b);
            meetsMinSeats = minSeats <= 1 ? sortedSeats.length >= 1 : hasConsecutiveSeats(sortedSeats, minSeats);
          } else {
            meetsMinSeats = false;
          }
        } else {
          const sortedSeats = [...availSeats].sort((a, b) => a - b);
          meetsMinSeats = minSeats <= 1 ? sortedSeats.length >= 1 : hasConsecutiveSeats(sortedSeats, minSeats);
        }
      }

      pcResults.push({
        pcIndex,
        pcName,
        pcId,
        priceCents,
        availCount: availSeats.length,
        hasMinSeats: meetsMinSeats,
      });
    }

    const underBudget = pcResults.filter(
      (r) =>
        r.hasMinSeats &&
        r.availCount > 0 &&
        (!maxPrice || r.priceCents <= maxPrice)
    );
    const overBudget = pcResults.filter(
      (r) =>
        r.hasMinSeats &&
        r.availCount > 0 &&
        maxPrice &&
        r.priceCents > maxPrice
    );

    if (underBudget.length > 0) {
      isAvailable = true;
      let cheapest = underBudget[0];
      for (const r of underBudget) {
        if (r.priceCents < cheapest.priceCents) cheapest = r;
      }
      foundPrice = cheapest.priceCents;
      for (const r of underBudget) {
        if (r.priceCents === foundPrice) {
          if (matchedBlockNames.length > 0) {
            matchedBlockNames.forEach((b) => foundSectionsSet.add(b));
          } else {
            foundSectionsSet.add(r.pcName);
          }
        }
      }
    } else if (overBudget.length > 0) {
      priceExceeded = true;
      let cheapest = overBudget[0];
      for (const r of overBudget) {
        if (r.priceCents < cheapest.priceCents) cheapest = r;
      }
      foundPrice = cheapest.priceCents;
      for (const r of overBudget) {
        if (r.priceCents === foundPrice) {
          if (matchedBlockNames.length > 0) {
            matchedBlockNames.forEach((b) => foundSectionsSet.add(b));
          } else {
            foundSectionsSet.add(r.pcName);
          }
        }
      }
    }

    let foundSection = null;
    if (foundSectionsSet.size > 0) {
      foundSection = Array.from(foundSectionsSet).join(", ");
    }

    return {
      success: true,
      isAvailable,
      foundPrice,
      priceExceeded,
      foundSection,
      placesCount: totalEventAvailableCount,
      eventName,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    console.error("fetchTicketOnePrecise error:", err);
    throw err;
  }
}

async function test() {
  console.log("=== Testing fetchTicketOnePrecise on 49AD, minSeats=2, maxPrice=30€ ===");
  const r1 = await fetchTicketOnePrecise({
    eventId: "20140535",
    section: "49AD",
    minSeats: 2,
    maxPrice: 3000,
    eventUrl: EVENT_URL
  });
  console.log("Result (expected priceExceeded=true, price=4900):", JSON.stringify(r1, null, 2));

  console.log("\n=== Testing fetchTicketOnePrecise on 47AS,48AS, minSeats=2, maxPrice=30€ ===");
  const r2 = await fetchTicketOnePrecise({
    eventId: "20140535",
    section: "47AS,48AS",
    minSeats: 2,
    maxPrice: 3000,
    eventUrl: EVENT_URL
  });
  console.log("Result (expected priceExceeded=true, price=4900):", JSON.stringify(r2, null, 2));
}

test().catch(console.error);
