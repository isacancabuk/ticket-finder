import axios from "axios";
import { normalizeError } from "../utils/normalizeError.js";
import { fetchITShop } from "./fetch-it-shop.js";
import { getITCookies } from "../utils/itShopCookieProvider.js";


const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Base32 Decoder
const base32Chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(str) {
  let bits = "";
  for (let i = 0; i < str.length; i++) {
    const char = str[i].toUpperCase();
    const val = base32Chars.indexOf(char);
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, "0");
  }

  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes).toString("utf8");
}

function matchesSection(seatSection, targetSection) {
  if (!targetSection) return true;
  const targets = targetSection.split(/,+/).map((t) => t.trim().toUpperCase()).filter(Boolean);
  return targets.some((target) => 
    seatSection.toUpperCase() === target ||
    seatSection.toUpperCase().startsWith(`${target}-`) ||
    seatSection.toUpperCase().endsWith(`-${target}`)
  );
}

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

function hasConsecutiveSeats(sortedSeats, n) {
  if (sortedSeats.length < n) return false;
  if (n <= 1) return true;
  const step = detectStep(sortedSeats);
  let run = 1;
  for (let i = 1; i < sortedSeats.length; i++) {
    if (sortedSeats[i] === sortedSeats[i - 1] + step) {
      run++;
      if (run >= n) return true;
    } else {
      run = 1;
    }
  }
  return false;
}

export async function fetchIT({ eventId, section, minSeats = 1, maxPrice, eventUrl }) {
  if (/^\d+$/.test(eventId)) {
    return fetchITShop({ eventId, section, minSeats, maxPrice, eventUrl });
  }

  const start = Date.now();

  try {
    // Dinamik cookie — proxy'den (Port 3850)
    let headersIT;
    try {
      const { cookieString, userAgent } = await getITCookies();
      headersIT = {
        "User-Agent": userAgent,
        Accept: "application/json, text/plain, */*",
        Referer: "https://www.ticketmaster.it/",
        Origin: "https://www.ticketmaster.it",
        Cookie: cookieString,
      };
    } catch (cookieErr) {
      console.warn(`[SCRAPER-IT] ⚠️ Cookie alınamadı: ${cookieErr.message}. Fallback UA ile devam ediliyor.`);
      headersIT = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "application/json, text/plain, */*",
        Referer: "https://www.ticketmaster.it/",
        Origin: "https://www.ticketmaster.it",
      };
    }

    // 1. Fetch best-seats (Product prices)
    let channel = "ticketmaster";
    let bestSeatsRes;
    try {
      const bestSeatsUrl = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/best-seats/it-IT/${channel}`;
      console.log(`[SCRAPER-IT] Fetching best-seats with channel "${channel}"...`);
      bestSeatsRes = await axios.get(bestSeatsUrl, { headers: headersIT, timeout: 15000 });
    } catch (err) {
      if (err.response?.status === 404 && channel === "ticketmaster") {
        console.log(`[SCRAPER-IT] Received 404 for best-seats with channel "ticketmaster", retrying with channel "default"...`);
        channel = "default";
        const bestSeatsUrl = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/best-seats/it-IT/${channel}`;
        bestSeatsRes = await axios.get(bestSeatsUrl, { headers: headersIT, timeout: 15000 });
      } else {
        throw err;
      }
    }
    const bestSeats = bestSeatsRes.data;

    if (!bestSeats || !Array.isArray(bestSeats.prices)) {
      throw new Error("best-seats response missing expected prices array");
    }

    // Rate-limiting delay: 3 seconds before next request
    console.log(`[SCRAPER-IT] Delaying 3 seconds before map request...`);
    await delay(3000);

    // 2. Fetch map master seat layout
    const mapUrl = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/map/it-IT/${channel}`;
    console.log(`[SCRAPER-IT] Fetching map with channel "${channel}"...`);
    const mapRes = await axios.get(mapUrl, { headers: headersIT, timeout: 15000 });
    const mapData = mapRes.data;

    if (!mapData || !Array.isArray(mapData.sections)) {
      throw new Error("map response missing expected sections array");
    }

    // Rate-limiting delay: 3 seconds before next request
    console.log(`[SCRAPER-IT] Delaying 3 seconds before status request...`);
    await delay(3000);

    // 3. Fetch live availability status
    const statusUrl = `https://www.ticketmaster.it/biglietti-web/event-schedules/${eventId}/map/status/it-IT/${channel}`;
    console.log(`[SCRAPER-IT] Fetching status with channel "${channel}"...`);
    const statusRes = await axios.get(statusUrl, { headers: headersIT, timeout: 15000 });
    const statusData = statusRes.data;

    if (!statusData || !Array.isArray(statusData.onSale) || !Array.isArray(statusData.resale)) {
      throw new Error("status response missing expected onSale or resale arrays");
    }

    const latencyMs = Date.now() - start;

    // A. Map productIds to pricing details
    const pricingMap = new Map();
    for (const price of bestSeats.prices) {
      pricingMap.set(price.productId, {
        price: Math.round(price.price * 100),
        sellingPrice: Math.round(price.sellingPrice * 100),
        feeAmount: Math.round(price.feeAmount * 100),
        productName: price.productName,
        sectionName: price.sectionName,
        isResale: price.isResale,
        isGA: price.isGA,
      });
    }

    // B. Map seatCodes in mapData to their ticketTypeIds/products
    const seatCodeMap = new Map();
    for (const sec of mapData.sections) {
      for (const group of sec.saleGroups) {
        if (!group.seatCodes) continue;
        for (const seatCode of group.seatCodes) {
          if (!seatCodeMap.has(seatCode)) {
            seatCodeMap.set(seatCode, {
              ticketTypeIds: group.ticketTypeIds || [],
              sectionName: sec.name,
            });
          } else {
            const existing = seatCodeMap.get(seatCode);
            const merged = Array.from(
              new Set([...existing.ticketTypeIds, ...(group.ticketTypeIds || [])])
            );
            existing.ticketTypeIds = merged;
          }
        }
      }
    }

    // C. placesCount is the total number of unique available seats across standard + resale
    const placesCount = statusData.onSale.length + statusData.resale.length;

    // D. Decrypt and filter available seats
    let matchedSeats = [];

    // Process onSale (Standard & VIP)
    for (const seatCode of statusData.onSale) {
      let decoded;
      try {
        decoded = base32Decode(seatCode);
      } catch (err) {
        continue;
      }
      if (!decoded || !decoded.includes(":")) continue;
      const parts = decoded.split(":");
      if (parts.length < 3) continue;
      const [secName, rowStr, seatStr] = parts;

      if (!matchesSection(secName, section)) continue;

      const mapping = seatCodeMap.get(seatCode);
      const products = [];
      if (mapping && mapping.ticketTypeIds) {
        for (const pid of mapping.ticketTypeIds) {
          const priceInfo = pricingMap.get(pid);
          if (priceInfo) products.push(priceInfo);
        }
      }

      matchedSeats.push({
        section: secName.toUpperCase(),
        row: parseInt(rowStr, 10),
        seat: parseInt(seatStr, 10),
        isResale: false,
        products,
      });
    }

    // Process resale
    for (const resaleItem of statusData.resale) {
      const seatCode = resaleItem.seatCode;
      let decoded;
      try {
        decoded = base32Decode(seatCode);
      } catch (err) {
        continue;
      }
      if (!decoded || !decoded.includes(":")) continue;
      const parts = decoded.split(":");
      if (parts.length < 3) continue;
      const [secName, rowStr, seatStr] = parts;

      if (!matchesSection(secName, section)) continue;

      const priceInfo = pricingMap.get(resaleItem.productId);
      const products = priceInfo ? [priceInfo] : [];

      matchedSeats.push({
        section: secName.toUpperCase(),
        row: parseInt(rowStr, 10),
        seat: parseInt(seatStr, 10),
        isResale: true,
        products,
      });
    }

    // Compute cheapestPrice for each seat and filter out seats with no price
    for (const seat of matchedSeats) {
      let seatCheapestPrice = null;
      for (const p of seat.products) {
        if (seatCheapestPrice === null || p.price < seatCheapestPrice) {
          seatCheapestPrice = p.price;
        }
      }
      seat.cheapestPrice = seatCheapestPrice;
    }
    matchedSeats = matchedSeats.filter((seat) => seat.cheapestPrice !== null);

    // Filter matchedSeats to only keep seats that are part of a valid consecutive run in their row if minSeats > 1
    if (minSeats > 1) {
      const groupedByRowOverall = {};
      for (const seat of matchedSeats) {
        // Separate standard and resale to prevent mixing them in the same transaction
        const typeSuffix = seat.isResale ? "resale" : "standard";
        const rowKey = `${seat.section}_${seat.row}_${typeSuffix}`;
        if (!groupedByRowOverall[rowKey]) {
          groupedByRowOverall[rowKey] = [];
        }
        groupedByRowOverall[rowKey].push(seat);
      }

      const consecutiveSeatsSet = new Set();
      for (const key of Object.keys(groupedByRowOverall)) {
        const seatsInRow = groupedByRowOverall[key];
        const seatNumbers = seatsInRow.map((s) => s.seat).sort((a, b) => a - b);

        const validSeatsInConsecRun = new Set();
        for (let i = 0; i <= seatNumbers.length - minSeats; i++) {
          let isConsec = true;
          for (let j = 1; j < minSeats; j++) {
            if (seatNumbers[i + j] !== seatNumbers[i + j - 1] + 1) {
              isConsec = false;
              break;
            }
          }
          if (isConsec) {
            for (let j = 0; j < minSeats; j++) {
              validSeatsInConsecRun.add(seatNumbers[i + j]);
            }
          }
        }

        for (const seatObj of seatsInRow) {
          if (validSeatsInConsecRun.has(seatObj.seat)) {
            consecutiveSeatsSet.add(`${seatObj.section}_${seatObj.row}_${seatObj.seat}_${seatObj.isResale}`);
          }
        }
      }

      matchedSeats = matchedSeats.filter((seatObj) =>
        consecutiveSeatsSet.has(`${seatObj.section}_${seatObj.row}_${seatObj.seat}_${seatObj.isResale}`)
      );
    }

    // E. Find cheapest price and consecutive seats fulfillment
    let isAvailable = false;
    let foundPrice = null;
    let priceExceeded = false;
    const foundSectionsSet = new Set();

    // Group matching seats by section and row to check consecutive constraint if minSeats > 1
    const groupedSeats = {};
    for (const seat of matchedSeats) {
      const isPriceValid = !maxPrice || seat.cheapestPrice <= maxPrice;
      if (isPriceValid) {
        const typeSuffix = seat.isResale ? "resale" : "standard";
        const groupKey = `${seat.section}_${seat.row}_${typeSuffix}`;
        if (!groupedSeats[groupKey]) {
          groupedSeats[groupKey] = [];
        }
        groupedSeats[groupKey].push(seat.seat);
      }
    }

    // Check consecutive constraint
    if (minSeats <= 1) {
      isAvailable = Object.keys(groupedSeats).length > 0;
    } else {
      for (const key of Object.keys(groupedSeats)) {
        const seats = groupedSeats[key].sort((a, b) => a - b);
        if (hasConsecutiveSeats(seats, minSeats)) {
          isAvailable = true;
          break;
        }
      }
    }

    if (isAvailable) {
      // Find valid seats in consecutive runs within budget
      const validSeatsInBudget = [];
      if (minSeats <= 1) {
        for (const seat of matchedSeats) {
          const isPriceValid = !maxPrice || seat.cheapestPrice <= maxPrice;
          if (isPriceValid) {
            validSeatsInBudget.push(seat);
          }
        }
      } else {
        const validKeys = new Set();
        for (const key of Object.keys(groupedSeats)) {
          const seats = groupedSeats[key].sort((a, b) => a - b);
          const validNumbers = new Set();
          for (let i = 0; i <= seats.length - minSeats; i++) {
            let isConsec = true;
            for (let j = 1; j < minSeats; j++) {
              if (seats[i + j] !== seats[i + j - 1] + 1) {
                isConsec = false;
                break;
              }
            }
            if (isConsec) {
              for (let j = 0; j < minSeats; j++) {
                validNumbers.add(seats[i + j]);
              }
            }
          }
          for (const num of validNumbers) {
            validKeys.add(`${key}_${num}`);
          }
        }

        for (const seat of matchedSeats) {
          const typeSuffix = seat.isResale ? "resale" : "standard";
          const key = `${seat.section}_${seat.row}_${typeSuffix}_${seat.seat}`;
          if (validKeys.has(key)) {
            validSeatsInBudget.push(seat);
          }
        }
      }

      // Find cheapest price in budget
      for (const seat of validSeatsInBudget) {
        if (foundPrice === null || seat.cheapestPrice < foundPrice) {
          foundPrice = seat.cheapestPrice;
        }
      }

      // Only add sections that contain the cheapest price
      for (const seat of validSeatsInBudget) {
        if (seat.cheapestPrice === foundPrice) {
          foundSectionsSet.add(seat.section);
        }
      }
    } else if (matchedSeats.length > 0) {
      // Since matchedSeats only contains seats part of a consecutive run if minSeats > 1,
      // any seat in matchedSeats is part of some consecutive run.
      // So price is exceeded!
      priceExceeded = true;

      // Find cheapest price among all matching seats
      for (const seat of matchedSeats) {
        if (foundPrice === null || seat.cheapestPrice < foundPrice) {
          foundPrice = seat.cheapestPrice;
        }
      }

      // Only add sections that contain the cheapest price
      for (const seat of matchedSeats) {
        if (seat.cheapestPrice === foundPrice) {
          foundSectionsSet.add(seat.section);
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
      placesCount,
      eventName: bestSeats.prices[0]?.productDescription || "Ticketmaster IT Event",
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    if (err.response?.status === 404) {
      console.log(`[SCRAPER-IT] Received 404 from Ticketmaster IT API for event ${eventId}. Gracefully treating as no tickets available (Sold Out).`);
      return {
        success: true,
        isAvailable: false,
        foundPrice: null,
        priceExceeded: false,
        foundSection: null,
        placesCount: 0,
        eventName: "Ticketmaster IT Event",
        latencyMs,
      };
    }
    const normalized = normalizeError(err);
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
