/**
 * Builds a Telegram notification message from a SecondaryQuery result.
 *
 * @param {object} query - SecondaryQuery record from Prisma (after update)
 * @returns {string} Formatted Telegram message
 */

const SITE_LABELS = {
  viagogo:  "Viagogo",
  stubhub:  "StubHub",
  gigsberg: "Gigsberg",
  vivid:    "Vivid",
  ticombo:  "Ticombo",
  tixstock: "TixStock",
};

function fmt(cents, currency = "EUR") {
  if (cents == null) return "–";
  return `${(cents / 100).toFixed(2)} ${currency}`;
}

export function buildSecondaryTelegramMessage(query) {
  const eventName = query.eventName || "Bilinmeyen Etkinlik";
  const section = query.section || "Tümü";
  const minSeats = query.minSeats || 1;
  const orderNo = query.orderNo || "–";

  // Format event date
  let formattedDate = "–";
  if (query.eventDate) {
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

  const lines = [
    `🎟️ İKİNCİL PAZAR — BİLET BULUNDU!`,
    ``,
    `📋 Sipariş: ${orderNo}`,
  ];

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

  lines.push(`💺 Min. Koltuk: ${minSeats}`);

  if (query.salePrice != null) {
    lines.push(`🏷️ Satış Fiyatı: ${fmt(query.salePrice, query.saleCurrency || "EUR")}`);
  }

  if (query.maxPrice != null) {
    lines.push(`⚠️ Max Fiyat: ${fmt(query.maxPrice, "EUR")}`);
  }

  if (query.foundPrice != null) {
    const bestLabel = query.bestSite ? ` (${SITE_LABELS[query.bestSite] || query.bestSite})` : "";
    lines.push(`💰 Bulunan Fiyat: ${fmt(query.foundPrice, "EUR")}${bestLabel}`);
  }

  // Profit/loss
  if (query.salePrice != null && query.foundPrice != null) {
    const pl = query.salePrice - query.foundPrice;
    if (pl > 0) {
      lines.push(`💰 Kâr: ${fmt(pl, query.saleCurrency || "EUR")}`);
    } else if (pl < 0) {
      lines.push(`📉 Zarar: ${fmt(Math.abs(pl), query.saleCurrency || "EUR")}`);
    } else {
      lines.push(`⚖️ Başabaş`);
    }
  }

  // Site price breakdown
  lines.push(``);
  const sitePrices = [
    { key: "viagogoPrice",  label: "Viagogo" },
    { key: "stubhubPrice",  label: "StubHub" },
    { key: "gigsbergPrice", label: "Gigsberg" },
    { key: "vividPrice",    label: "Vivid" },
    { key: "ticomboPrice",  label: "Ticombo" },
    { key: "tixstockPrice", label: "TixStock" },
  ];
  for (const sp of sitePrices) {
    if (query[sp.key] != null) {
      const marker = query.bestSite && sp.key.replace("Price", "") === query.bestSite ? "🏆" : "🔹";
      lines.push(`${marker} ${sp.label}: ${fmt(query[sp.key], "EUR")}`);
    }
  }

  // Best link
  const rawBestLink = query.bestSite === "tixstock" ? query.tixstockEventUrl
    : query.bestSite === "ticombo" ? query.ticomboEventUrl
    : query.bestSite === "vivid" ? query.vividEventUrl
    : query.bestSite === "gigsberg" ? query.gigsbergEventUrl
    : query.bestSite === "stubhub" ? query.stubhubEventUrl
    : query.eventUrl;

  let bestLink = rawBestLink;
  if (rawBestLink && (query.bestSite === "viagogo" || rawBestLink.includes("viagogo") || rawBestLink.includes("stubhub.com"))) {
    const m = rawBestLink.match(/E-(\d+)/i) || rawBestLink.match(/\/event\/(\d+)/i);
    if (m && m[1]) {
      const qParam = minSeats ? `&quantity=${minSeats}` : "";
      bestLink = `https://www.stubhub.com/event/${m[1]}?estimatedFees=true${qParam}`;
    }
  }

  if (bestLink) {
    lines.push(``);
    lines.push(`🔗 Link: ${bestLink}`);
  }

  return lines.join("\n");
}
