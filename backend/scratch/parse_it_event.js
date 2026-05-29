import fs from "fs";
import path from "path";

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

function parseFileToJson(filePath) {
  const content = fs.readFileSync(filePath, "utf8");
  // Find first brace
  const firstBrace = content.indexOf("{");
  if (firstBrace === -1) return null;
  return JSON.parse(content.slice(firstBrace));
}

function main() {
  const bestSeatsFile = "/Users/isacancabuk/ticketmasteruk/bestseats.md";
  const mapFile = "/Users/isacancabuk/ticketmasteruk/map.md";
  const statusFile = "/Users/isacancabuk/ticketmasteruk/status.md";

  console.log("Loading files...");
  const bestSeats = parseFileToJson(bestSeatsFile);
  const mapData = parseFileToJson(mapFile);
  const statusData = parseFileToJson(statusFile);

  if (!bestSeats || !mapData || !statusData) {
    console.error("Failed to parse one or more files.");
    return;
  }

  // 1. Map productIds to pricing details
  const pricingMap = new Map();
  for (const price of bestSeats.prices) {
    pricingMap.set(price.productId, {
      price: price.price,
      sellingPrice: price.sellingPrice,
      feeAmount: price.feeAmount,
      productName: price.productName,
      productDescription: price.productDescription,
      sectionName: price.sectionName,
      isResale: price.isResale,
      isGA: price.isGA,
      extraPrice: price.extraPrice || 0
    });
  }

  // 2. Map seatCodes in mapData to their ticketTypeIds/categories
  const seatCodeMap = new Map();
  for (const sec of mapData.sections) {
    for (const group of sec.saleGroups) {
      if (!group.seatCodes) continue;
      for (const seatCode of group.seatCodes) {
        if (!seatCodeMap.has(seatCode)) {
          seatCodeMap.set(seatCode, {
            ticketTypeIds: group.ticketTypeIds || [],
            sectionName: sec.name
          });
        } else {
          // Merge ticketTypeIds if seatCode appears in multiple saleGroups
          const existing = seatCodeMap.get(seatCode);
          const merged = Array.from(new Set([...existing.ticketTypeIds, ...(group.ticketTypeIds || [])]));
          existing.ticketTypeIds = merged;
        }
      }
    }
  }

  console.log(`Mapped ${pricingMap.size} price products.`);
  console.log(`Mapped ${seatCodeMap.size} distinct seat codes from full map.`);

  // 3. Process available standard seats in statusData.onSale
  const availableSeats = [];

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
    const [secName, row, seat] = parts;

    // Look up mapped ticketTypeIds/products
    const mapping = seatCodeMap.get(seatCode);
    const products = [];
    if (mapping && mapping.ticketTypeIds) {
      for (const pid of mapping.ticketTypeIds) {
        const priceInfo = pricingMap.get(pid);
        if (priceInfo) {
          products.push(priceInfo);
        }
      }
    }

    availableSeats.push({
      seatCode,
      section: secName,
      row: parseInt(row, 10),
      seat: parseInt(seat, 10),
      isResale: false,
      products
    });
  }

  // 4. Process available resale seats in statusData.resale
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
    const [secName, row, seat] = parts;

    const priceInfo = pricingMap.get(resaleItem.productId);
    const products = priceInfo ? [priceInfo] : [];

    availableSeats.push({
      seatCode,
      section: secName,
      row: parseInt(row, 10),
      seat: parseInt(seat, 10),
      isResale: true,
      products
    });
  }

  console.log(`Total available seats parsed: ${availableSeats.length}`);

  // 5. Filter for B16 section and print them beautifully!
  const b16Seats = availableSeats.filter(s => s.section === "B16");
  
  // Sort by row (ascending) and seat (ascending)
  b16Seats.sort((a, b) => {
    if (a.row !== b.row) return a.row - b.row;
    return a.seat - b.seat;
  });

  console.log(`\n======================================================`);
  console.log(`AVAILABLE SEATS IN SECTION B16 (${b16Seats.length} seats found):`);
  console.log(`======================================================`);

  for (const seat of b16Seats) {
    const resaleLabel = seat.isResale ? "[RESALE]" : "[STANDARD]";
    console.log(`Row: ${String(seat.row).padStart(2)} | Seat: ${String(seat.seat).padStart(2)} | Type: ${resaleLabel}`);
    
    if (seat.products.length === 0) {
      console.log(`  -> Price: Info not available`);
    } else {
      for (const p of seat.products) {
        const packageLabel = p.extraPrice > 0 ? " (VIP Package)" : "";
        console.log(`  -> Price: ${p.price.toFixed(2)} € | Name: ${p.productName}${packageLabel} [Section Category: ${p.sectionName}]`);
      }
    }
    console.log(`------------------------------------------------------`);
  }
}

main();
