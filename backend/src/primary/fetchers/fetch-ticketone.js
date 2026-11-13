import axios from "axios";
import { getTicketOneTokens } from "../utils/ticketoneTokenProvider.js";
import { normalizeError } from "../utils/normalizeError.js";
import {
  matchesSection,
  evaluateLiteMode,
  buildSeatMapUrl,
} from "../utils/ticketoneHelpers.js";

import { memoRequest } from "../utils/shortCache.js";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Aynı etkinliğin sorguları (grup) SeatMapHandler / mapping / availability yanıtlarını 30 sn
// paylaşır. İmzalı URL anahtar olduğu için token yenilenince cache kendiliğinden ayrışır.
async function cachedGet(url, config) {
  const { value } = await memoRequest(`t1:${url}`, () => axios.get(url, config));
  return value;
}

// ── Helpers ───────────────────────────────────────────────────────────

/**
 * Decodes delta-encoded seat data from the Eventim mapping/availability API.
 * Each array like [delta, field1, field2, [pcArray]] uses cumulative delta for seatId.
 */
function decodeDeltaSeats(seatArray) {
  const decoded = [];
  let cumulativeId = 0;
  for (const entry of seatArray) {
    cumulativeId += entry[0]; // delta
    decoded.push({
      seatId: cumulativeId,
      field1: entry[1],
      field2: entry[2],
      pcs: entry[3] || [],
    });
  }
  return decoded;
}

/**
 * Decodes delta-encoded availability data.
 * Returns a Map<seatId, statusCode>.
 * Status 0 = available, 1 = sold, 2 = held
 */
function decodeAvailability(availArray) {
  const statusMap = new Map();
  let cumulativeId = 0;
  for (const entry of availArray) {
    cumulativeId += entry[0];
    statusMap.set(cumulativeId, entry[1]); // entry[1] is status
  }
  return statusMap;
}

/**
 * Detects the dominant step (gap) between adjacent seats.
 */
function detectStep(sortedSeats) {
  if (sortedSeats.length < 2) return 1;
  let count1 = 0, count2 = 0;
  for (let i = 1; i < sortedSeats.length; i++) {
    const gap = sortedSeats[i] - sortedSeats[i - 1];
    if (gap === 1) count1++;
    else if (gap === 2) count2++;
  }
  return count2 > count1 ? 2 : 1;
}

/**
 * Checks consecutive available seats given sorted seat IDs.
 * Step-aware: auto-detects step=1 or step=2 numbering patterns.
 */
function hasConsecutiveSeats(sortedSeatIds, minSeats) {
  if (sortedSeatIds.length < minSeats) return false;
  if (minSeats <= 1) return sortedSeatIds.length >= 1;
  const step = detectStep(sortedSeatIds);
  let run = 1;
  for (let i = 1; i < sortedSeatIds.length; i++) {
    if (sortedSeatIds[i] === sortedSeatIds[i - 1] + step) {
      run++;
      if (run >= minSeats) return true;
    } else {
      run = 1;
    }
  }
  return false;
}

function decodeAreaRows(r) {
  const decoded = [];
  for (const row of r) {
    const rowId = row.i; // row label or row index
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

/**
 * Checks for consecutive available seats within the same physical rows of matched blocks.
 */
function checkPreciseBlockSeats(blockSeats, availabilityMap, minSeats) {
  if (blockSeats.length < minSeats) return false;
  if (minSeats <= 1) {
    return blockSeats.some((s) => availabilityMap.get(s.seatId) === 1);
  }

  // Group available seats by block and rounded y-coordinate to ensure physical row adjacency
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

// ── Main Fetcher ──────────────────────────────────────────────────────

/**
 * Fetches TicketOne (Eventim IT) availability for a given event.
 *
 * @param {object} params
 * @param {string} params.eventId - Numeric event ID
 * @param {string|null} params.section - Comma-separated section/block names to filter
 * @param {number} params.minSeats - Minimum consecutive seats required (default: 1)
 * @param {number|null} params.maxPrice - Maximum price in eurocents (null = no limit)
 * @param {string} params.eventUrl - Full TicketOne event URL
 * @returns {Promise<object>} Standardized availability result
 */
export async function fetchTicketOne({
  eventId,
  section,
  minSeats = 1,
  maxPrice,
  eventUrl,
}) {
  const start = Date.now();

  try {
    // ── Phase 1: Get tokens ─────────────────────────────────────────
    let tokens;
    try {
      tokens = await getTicketOneTokens(eventUrl);
    } catch (err) {
      throw new Error(`TOKEN_HARVEST_FAILED: ${err.message}`);
    }

    const { seatmapOptions, metadata, priceCategories, userAgent } = tokens;
    const eventName = metadata?.eventName || "TicketOne Event";

    // ── LITE MODE: Page-level availability (no Eventim API) ─────────
    if (tokens.liteMode || !seatmapOptions) {
      console.log(
        `[SCRAPER-TICKETONE] 🔄 Lite mode for event ${eventId} — using page-level data`
      );
      return evaluateLiteMode({
        categories: priceCategories || [],
        section,
        minSeats,
        maxPrice,
        eventName,
        startTime: start,
      });
    }

    // ── FULL MODE: Eventim API ──────────────────────────────────────
    const apiHeaders = {
      "User-Agent": userAgent,
      Accept: "application/json, text/plain, */*",
      Referer: eventUrl,
      Origin: "https://www.ticketone.it",
    };

    // ── Phase 2: Fetch SeatMapHandler for block names ───────────────
    let blocks = [];
    let seatMapFailed = false;
    let seatMapRawData = null;

    try {
      const seatMapUrl = buildSeatMapUrl(seatmapOptions);
      const seatMapRes = await cachedGet(seatMapUrl, {
        headers: apiHeaders,
        timeout: 15000,
      });
      seatMapRawData = seatMapRes.data;
      blocks = seatMapRawData?.blocks || [];
      console.log(
        `[SCRAPER-TICKETONE] 🗺️  SeatMapHandler returned ${blocks.length} blocks`
      );
    } catch (err) {
      if (err.response?.status === 403) {
        // Token signature expired — force refresh and retry
        console.warn(
          `[SCRAPER-TICKETONE] 🛡️ SeatMapHandler returned 403 — tokens expired. Forcing refresh...`
        );
        try {
          tokens = await getTicketOneTokens(eventUrl, true);

          // If refreshed tokens are lite mode, use lite mode path
          if (tokens.liteMode || !tokens.seatmapOptions) {
            console.log(
              `[SCRAPER-TICKETONE] 🔄 Refreshed tokens are lite mode — using page-level data`
            );
            return evaluateLiteMode({
              categories: tokens.priceCategories || [],
              section,
              minSeats,
              maxPrice,
              eventName: tokens.metadata?.eventName || eventName,
              startTime: start,
            });
          }

          const retryUrl = buildSeatMapUrl(tokens.seatmapOptions);
          const retryRes = await axios.get(retryUrl, {
            headers: { ...apiHeaders, "User-Agent": tokens.userAgent },
            timeout: 15000,
          });
          seatMapRawData = retryRes.data;
          blocks = seatMapRawData?.blocks || [];
          console.log(
            `[SCRAPER-TICKETONE] ✅ SeatMapHandler retry succeeded — ${blocks.length} blocks`
          );
        } catch (retryErr) {
          // Any retry failure (400, 403, network) → fall back to lite mode
          console.warn(
            `[SCRAPER-TICKETONE] 🛡️ SeatMapHandler retry also failed (${retryErr.response?.status || retryErr.message}) — falling back to categories`
          );
          return evaluateLiteMode({
            categories: tokens.priceCategories || [],
            section,
            minSeats,
            maxPrice,
            eventName: tokens.metadata?.eventName || eventName,
            startTime: start,
          });
        }
      } else if (err.response?.status === 400) {
        // TDL connection error — SeatMapHandler doesn't work for this event
        console.warn(
          `[SCRAPER-TICKETONE] 🛡️ SeatMapHandler returned 400 (TDL error) — using category-level data`
        );
        return evaluateLiteMode({
          categories: tokens.priceCategories || [],
          section,
          minSeats,
          maxPrice,
          eventName,
          startTime: start,
        });
      } else {
        console.error(
          `[SCRAPER-TICKETONE] ❌ SeatMapHandler error: ${err.message}`
        );
        seatMapFailed = true;
      }
    }

    // Use the freshest token set for remaining API calls
    const activeTokens = tokens;
    const activeSeatmapOptions = activeTokens.seatmapOptions;
    const activeHeaders = {
      "User-Agent": activeTokens.userAgent,
      Accept: "application/json, text/plain, */*",
      Referer: eventUrl,
      Origin: "https://www.ticketone.it",
    };
    const activePriceCategories = activeTokens.priceCategories;

    // ── Guard: If SeatMapHandler failed, fall back to lite mode ──────
    if (seatMapFailed) {
      console.warn(
        `[SCRAPER-TICKETONE] 🛡️ SeatMapHandler failed — skipping Mapping/Availability APIs, using category-level data`
      );
      return evaluateLiteMode({
        categories: activePriceCategories || [],
        section,
        minSeats,
        maxPrice,
        eventName,
        startTime: start,
      });
    }

    // ── Phase 3: Fetch Mapping + Availability ───────────────────────
    // Mapping: seatId → priceCategory index
    // Note: mappingUrl and availabilityUrl may already be absolute URLs
    const resolveUrl = (url, server) =>
      url.startsWith("http") ? url : `${server}${url}`;
    const mappingUrl = resolveUrl(activeSeatmapOptions.mappingUrl, activeSeatmapOptions.server);
    const availabilityUrl = resolveUrl(activeSeatmapOptions.availabilityUrl, activeSeatmapOptions.server);

    let mappingRes, availRes;
    try {
      [mappingRes, availRes] = await Promise.all([
        cachedGet(mappingUrl, { headers: activeHeaders, timeout: 15000 }),
        cachedGet(availabilityUrl, { headers: activeHeaders, timeout: 15000 }),
      ]);
    } catch (apiErr) {
      console.warn(
        `[SCRAPER-TICKETONE] 🛡️ Mapping/Availability API failed (${apiErr.response?.status || apiErr.message}) — falling back to lite mode`
      );
      return evaluateLiteMode({
        categories: activePriceCategories || [],
        section,
        minSeats,
        maxPrice,
        eventName,
        startTime: start,
      });
    }

    const mappingData = mappingRes.data;
    const availData = availRes.data;

    if (!mappingData?.seats || !availData?.seats) {
      throw new Error("Mapping or Availability API returned invalid structure");
    }

    // Build price category lookup from mapping API
    const apiPriceCategories = mappingData.priceCategories || [];
    // apiPriceCategories format: [["p39332819","Curva Sud...","#ff5555","#fff"], ...]

    // Decode all seats and availability
    const decodedSeats = decodeDeltaSeats(mappingData.seats);
    const availabilityMap = decodeAvailability(availData.seats);

    console.log(
      `[SCRAPER-TICKETONE] 📊 Decoded ${decodedSeats.length} seats, ${availabilityMap.size} availability entries`
    );

    // ── Phase 4: Build seat inventory per PC ────────────────────────
    // Group available seats by price category
    const pcAvailSeats = {}; // pcIndex → [seatId, ...]
    const pcTotalSeats = {}; // pcIndex → count
    let totalEventAvailableCount = 0; // ALL available seats across the entire event
    
    // Map categoryId to pcIndex for quick lookup in mappingData.priceCategories
    const idToPcIndex = new Map();
    for (let i = 0; i < apiPriceCategories.length; i++) {
      const pc = apiPriceCategories[i];
      if (!pc) continue;
      const rawId = pc.id || pc[0];
      if (rawId !== undefined) {
        idToPcIndex.set(String(rawId), i);
        const strId = String(rawId);
        if (strId.startsWith("p")) {
          idToPcIndex.set(strId.substring(1), i);
        } else {
          idToPcIndex.set("p" + strId, i);
        }
      }
    }

    // A map from seatId to mapping pcIndex
    const seatPcMap = new Map();

    let cumulativeCategory = 0;
    for (const seat of decodedSeats) {
      // Decode cumulative category ID using delta field2
      cumulativeCategory += seat.field2;

      const pcIndex = idToPcIndex.get(String(cumulativeCategory));
      if (pcIndex !== undefined) {
        seatPcMap.set(seat.seatId, pcIndex);

        if (!pcTotalSeats[pcIndex]) pcTotalSeats[pcIndex] = 0;
        pcTotalSeats[pcIndex]++;

        const status = availabilityMap.get(seat.seatId);
        if (status === 1) {
          // Available
          totalEventAvailableCount++;
          if (!pcAvailSeats[pcIndex]) pcAvailSeats[pcIndex] = [];
          pcAvailSeats[pcIndex].push(seat.seatId);
        }
      }
    }

    // Root pcs index mapping to Category ID string
    const seatmapPcs = seatMapRawData?.pcs || [];
    const rootPcIndexToId = new Map();
    for (let i = 0; i < seatmapPcs.length; i++) {
      const pc = seatmapPcs[i];
      const id = pc?.[0] || pc?.id;
      if (id !== undefined) {
        rootPcIndexToId.set(i, String(id).startsWith("p") ? String(id) : "p" + id);
      }
    }

    // Build block → PC mapping from SeatMapHandler data using category ID string
    const blockPcMap = {}; // blockName → Set of category ID strings
    const blockCapacity = {}; // blockName → total seat count from pcBlock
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

    // ── Phase 5: Evaluate section + price + minSeats criteria ───────
    let isAvailable = false;
    let foundPrice = null;
    let priceExceeded = false;
    let foundSectionsSet = new Set();
    let sectionAvailableCount = 0;

    // Determine which PC indices to evaluate based on section filter
    let targetPcIndices = new Set();
    let matchedBlockNames = [];
    let matchedBlockAreaIds = [];

    if (section && blocks.length > 0) {
      // Try to match section against block names first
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
              if (mIdx !== undefined) {
                targetPcIndices.add(mIdx);
              }
            }
          }
        }
      }
    }

    if (targetPcIndices.size === 0 && section) {
      // Fallback: try matching against PC category names
      for (let i = 0; i < apiPriceCategories.length; i++) {
        const pcName = apiPriceCategories[i]?.name || apiPriceCategories[i]?.[1] || "";
        if (matchesSection(pcName, section)) {
          targetPcIndices.add(i);
        }
      }
    }

    if (targetPcIndices.size === 0 && !section) {
      // No section filter → consider all PCs
      for (let i = 0; i < apiPriceCategories.length; i++) {
        targetPcIndices.add(i);
      }
    }

    if (targetPcIndices.size === 0) {
      // Section specified but no match found
      console.log(
        `[SCRAPER-TICKETONE] Section "${section}" not found among ${blocks.length} blocks or ${apiPriceCategories.length} categories.`
      );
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

    // When section filter matches specific blocks, compute per-PC block capacity sums.
    // blockPcSeats: pcIndex → total matched-block seats in that PC
    const blockPcSeats = {}; // pcIndex → sum of matched block counts for that PC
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
      console.log(
        `[SCRAPER-TICKETONE] 🔍 Block-level seat caps per PC: ${JSON.stringify(blockPcSeats)} ` +
          `(matched blocks: ${matchedBlockNames.join(", ")})`
      );
    }

    // Try to fetch precise area-level seat maps for matched blocks
    let preciseBlockSeatsByPc = {}; // pcIndex → Array<{ seatId, rowId, blockName }>
    let usePreciseCheck = false;

    if (matchedBlockAreaIds.length > 0) {
      try {
        console.log(`[SCRAPER-TICKETONE] 🌐 Fetching area details for matched blocks: ${matchedBlockAreaIds.map(b => b.name).join(", ")}`);
        const areaPromises = matchedBlockAreaIds.map((b) => {
          const areaUrl = buildSeatMapUrl(activeSeatmapOptions, b.areaId);
          return cachedGet(areaUrl, { headers: activeHeaders, timeout: 15000 })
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
                if (!tempPreciseSeats[pcIdx]) {
                  tempPreciseSeats[pcIdx] = [];
                }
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
            console.log(`[SCRAPER-TICKETONE] ⚠️ Precise check skipped: block '${res.blockName}' has no row ('r') data (e.g. standing/GA block)`);
            allSucceeded = false;
            break;
          }
        }

        if (allSucceeded) {
          preciseBlockSeatsByPc = tempPreciseSeats;
          usePreciseCheck = true;
          console.log(`[SCRAPER-TICKETONE] ✅ Precise check active using exact seat-to-row layout for matched blocks`);
        }
      } catch (err) {
        console.warn(`[SCRAPER-TICKETONE] ⚠️ Failed to fetch precise area details: ${err.message}. Falling back to approximate checks.`);
      }
    }

    // Evaluate each target PC
    const pcResults = []; // { pcIndex, name, priceCents, availCount, hasMinSeats }

    for (const pcIndex of targetPcIndices) {
      const pcEntry = apiPriceCategories[pcIndex];
      if (!pcEntry) continue;

      const rawId = pcEntry.id || pcEntry[0];
      let pcId = String(rawId);
      if (!pcId.startsWith("p")) {
        pcId = "p" + pcId;
      }
      const pcName = pcEntry.name || pcEntry[1] || `Category ${pcIndex}`;

      // Find price from harvested price categories
      const priceInfo = activePriceCategories.find(
        (p) => `p${p.id}` === pcId || String(p.id) === String(rawId)
      );
      // Fiyatı bulunamayan kategori 0 € sayılmaz (null = bilinmiyor)
      const priceCents = priceInfo?.priceCents > 0 ? priceInfo.priceCents : null;

      // Available seats in this PC (global across all blocks in this PC)
      const availSeats = pcAvailSeats[pcIndex] || [];
      sectionAvailableCount += availSeats.length;

      let meetsMinSeats;

      if (usePreciseCheck) {
        // Use precise seat mapping check (checking consecutive seats within same rows/blocks)
        const blockSeats = preciseBlockSeatsByPc[pcIndex] || [];
        meetsMinSeats = checkPreciseBlockSeats(blockSeats, availabilityMap, minSeats);
      } else {
        // Fallback: Check consecutive seats with block-level capacity awareness when filtering by block.
        const blockCap = blockPcSeats[pcIndex]; // undefined if not block-filtered

        if (blockCap !== undefined) {
          // Block-level filtering active
          if (blockCap < minSeats) {
            // Block doesn't even have enough total seats for minSeats
            meetsMinSeats = false;
          } else if (availSeats.length <= blockCap) {
            // PC available <= block capacity → all available seats could be in this block.
            const sortedSeats = [...availSeats].sort((a, b) => a - b);
            meetsMinSeats =
              minSeats <= 1
                ? sortedSeats.length >= 1
                : hasConsecutiveSeats(sortedSeats, minSeats);
          } else if (availSeats.length <= blockCap * 2) {
            // PC available is roughly in the same ballpark as block capacity.
            const sortedSeats = [...availSeats].sort((a, b) => a - b);
            meetsMinSeats =
              minSeats <= 1
                ? sortedSeats.length >= 1
                : hasConsecutiveSeats(sortedSeats, minSeats);
          } else {
            // PC available >> block capacity (more than 2×).
            meetsMinSeats = false;
          }
        } else {
          // No block-level filtering — use full consecutive check
          const sortedSeats = [...availSeats].sort((a, b) => a - b);
          meetsMinSeats =
            minSeats <= 1
              ? sortedSeats.length >= 1
              : hasConsecutiveSeats(sortedSeats, minSeats);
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

    // Separate results: under budget vs over budget
    const underBudget = pcResults.filter(
      (r) =>
        r.hasMinSeats &&
        r.availCount > 0 &&
        (r.priceCents != null ? !maxPrice || r.priceCents <= maxPrice : !maxPrice)
    );
    const overBudget = pcResults.filter(
      (r) =>
        r.hasMinSeats &&
        r.availCount > 0 &&
        maxPrice &&
        r.priceCents != null &&
        r.priceCents > maxPrice
    );

    if (underBudget.length > 0) {
      isAvailable = true;
      // Find cheapest (fiyatı bilinenler arasında; hiçbiri bilinmiyorsa fiyatsız bildirilir)
      const pricedUnder = underBudget.filter((r) => r.priceCents != null);
      let cheapest = pricedUnder[0] || underBudget[0];
      for (const r of pricedUnder) {
        if (r.priceCents < cheapest.priceCents) cheapest = r;
      }
      foundPrice = cheapest.priceCents;

      // Collect matching section names
      for (const r of underBudget) {
        if (r.priceCents === foundPrice) {
          // If we matched blocks, show block names; otherwise show PC names
          if (matchedBlockNames.length > 0) {
            matchedBlockNames.forEach((b) => foundSectionsSet.add(b));
          } else {
            foundSectionsSet.add(r.pcName);
          }
        }
      }
    } else if (overBudget.length > 0) {
      priceExceeded = true;
      // Find cheapest over budget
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

    const latencyMs = Date.now() - start;

    let foundSection = null;
    if (foundSectionsSet.size > 0) {
      foundSection = Array.from(foundSectionsSet).join(", ");
    }

    console.log(
      `[SCRAPER-TICKETONE] 📋 Result: available=${isAvailable}, price=${foundPrice}, exceeded=${priceExceeded}, ` +
        `section="${foundSection}", sectionSeats=${sectionAvailableCount}, totalEvent=${totalEventAvailableCount}, latency=${latencyMs}ms`
    );

    return {
      success: true,
      isAvailable,
      foundPrice,
      priceExceeded,
      foundSection,
      placesCount: totalEventAvailableCount,
      eventName,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const normalized = normalizeError(err);
    console.error(
      `[SCRAPER-TICKETONE] ❌ Error: ${normalized.category}: ${normalized.message}`
    );
    return {
      success: false,
      errorMessage: `${normalized.category}: ${normalized.message}`,
      errorCategory: normalized.category,
      httpStatus: normalized.httpStatus,
      responseBody: normalized.responseBody,
      retryable: normalized.retryable,
      latencyMs,
    };
  }
}
