import prisma from "../../prisma.js";
import {
  formatPriceByCurrency,
  DOMAIN_CURRENCY,
} from "../utils/currencyConfig.js";

/**
 * Builds a Telegram notification message from a completed query result.
 * Automatically enriches with secondary market prices if a matching
 * SecondaryQuery exists for the query's orderNo.
 *
 * @param {object} query - Completed query object from runQuery()
 * @returns {Promise<string>} Formatted Telegram message
 */

export async function buildTelegramMessage(query) {
  const eventName = query.eventName || "Bilinmeyen Etkinlik";
  const section = query.section || "Tümü";
  const minSeats = query.minSeats || 1;
  const domain = query.domain || "Unknown";
  const eventUrl = query.eventUrl || "Link yok";
  const orderNo = query.orderNo || "–";

  // Format event date
  let formattedDate = "–";
  if (query.seanceDate) {
    formattedDate = query.seanceDate;
  } else if (query.eventDate) {
    try {
      const dateStr =
        query.eventDate instanceof Date
          ? query.eventDate.toISOString()
          : query.eventDate;
      if (typeof dateStr === "string" && dateStr.includes("-")) {
        const datePart = dateStr.split("T")[0];
        const [year, month, day] = datePart.split("-");
        if (year && month && day) {
          formattedDate = `${day}.${month}.${year}`;
        }
      }
    } catch (e) {
      // fallback to –
    }
  }

  // Use EUR normalized prices from backend enrichment
  let priceStr = "–";
  if (query.foundPriceInEUR === -1 || query.foundPrice === -1) {
    priceStr = "Fiyat bilgisi yok";
  } else if (query.foundPriceInEUR != null) {
    priceStr = formatPriceByCurrency(query.foundPriceInEUR, "EUR");
    if (minSeats > 1) {
      const singlePrice = query.foundPriceInEUR / minSeats;
      priceStr += ` (${formatPriceByCurrency(singlePrice, "EUR")} / bilet)`;
    }
    // Add original price in native currency for comparison
    if (query.foundPrice != null) {
      const originalCurrency = query.priceCurrency || DOMAIN_CURRENCY[domain] || "EUR";
      priceStr += ` (Original: ${formatPriceByCurrency(query.foundPrice, originalCurrency)})`;
    }
  }
  const salePriceStr =
    query.salePriceInEUR != null
      ? formatPriceByCurrency(query.salePriceInEUR, "EUR")
      : "–";

  let lines = [`🎟️ BİLET BULUNDU!`, ``, `📋 Sipariş: ${orderNo}`];

  if (query.saleSite) {
    lines.push(`🏪 Satış Sitesi: ${query.saleSite}`);
  }

  if (query.description) {
    lines.push(`📝 Not: ${query.description}`);
  }

  lines.push(
    `🎤 Etkinlik: ${eventName}`,
    `📅 Tarih: ${formattedDate}`,
    `📍 Aranan Bölüm: ${section}`,
  );

  if (query.foundSection) {
    lines.push(`✅ Bulunan Bölüm: ${query.foundSection}`);
  }

  if (query.placesCount != null && query.placesCount > 0) {
    lines.push(`🎫 Salondaki Toplam Bilet Sayısı: ${query.placesCount}`);
  }

  lines.push(
    `💺 Min. Koltuk: ${minSeats}`,
    `🏷️ Satış Fiyatı: ${salePriceStr} (EUR)`,
    `💰 Bulunan Fiyat: ${priceStr} (EUR)`,
  );

  // Profit/loss calculation in EUR (backend already normalized)
  if (query.profitLoss != null) {
    if (query.profitLoss > 0) {
      lines.push(`💰 Kâr: ${formatPriceByCurrency(query.profitLoss, "EUR")}`);
    } else if (query.profitLoss < 0) {
      lines.push(
        `📉 Zarar: ${formatPriceByCurrency(Math.abs(query.profitLoss), "EUR")}`,
      );
    } else {
      lines.push(`⚖️ Başabaş`);
    }
  }

  // Fetch matching secondary market prices from DB by orderNo
  let secQuery = null;
  const cleanOrderNo = (orderNo || "").trim();
  if (cleanOrderNo && cleanOrderNo !== "–") {
    try {
      secQuery = await prisma.secondaryQuery.findFirst({
        where: { orderNo: cleanOrderNo },
        orderBy: { updatedAt: "desc" },
        select: {
          viagogoPrice: true,
          stubhubPrice: true,
          gigsbergPrice: true,
          vividPrice: true,
          ticomboPrice: true,
          tixstockPrice: true,
          bestSite: true,
        },
      });
    } catch {
      // Non-critical: fail gracefully
    }
  }

  const secondarySites = [
    { key: "viagogoPrice",  label: "Viagogo" },
    { key: "stubhubPrice",  label: "StubHub" },
    { key: "gigsbergPrice", label: "Gigsberg" },
    { key: "vividPrice",    label: "Vivid" },
    { key: "ticomboPrice",  label: "Ticombo" },
    { key: "tixstockPrice", label: "TixStock" },
  ];

  let hasSecPrices = false;
  if (secQuery) {
    for (const s of secondarySites) {
      if (secQuery[s.key] != null) {
        if (!hasSecPrices) {
          lines.push(``);
          lines.push(`🔄 İkincil Pazar Fiyatları:`);
          hasSecPrices = true;
        }
        const marker = secQuery.bestSite && s.key.replace("Price", "") === secQuery.bestSite ? "🏆" : "🔹";
        lines.push(`${marker} ${s.label}: ${formatPriceByCurrency(secQuery[s.key], "EUR")}`);
      }
    }
  }

  // Fallback to manual gogoPrice / tixPrice if no dynamic secondary prices found
  if (!hasSecPrices && (query.gogoPrice != null || query.tixPrice != null)) {
    lines.push(``);
    if (query.gogoPrice != null) {
      lines.push(`🟣 GOGO Fiyatı: ${formatPriceByCurrency(query.gogoPrice, "EUR")}`);
    }
    if (query.tixPrice != null) {
      lines.push(`🟣 Tix Fiyatı: ${formatPriceByCurrency(query.tixPrice, "EUR")}`);
    }
  }

  lines.push(``);
  lines.push(`🌍 Domain: ${domain}`);
  lines.push(`🔗 Link: ${eventUrl}`);

  return lines.join("\n");
}
