import { matchesSection } from "./ticketoneHelpers.js";

/**
 * Returns true if the URL targets See Tickets UK v2 (`tickets.eventim.co.uk` or `seetickets.com`).
 * @param {string} url
 * @returns {boolean}
 */
export function isSeeTicketsUrl(url) {
  if (!url) return false;
  try {
    const hostname = new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
    return (
      hostname === "tickets.eventim.co.uk" ||
      hostname === "seetickets.com" ||
      hostname.endsWith(".seetickets.com")
    );
  } catch {
    const lower = String(url).toLowerCase();
    return lower.includes("tickets.eventim.co.uk") || lower.includes("seetickets.com");
  }
}

/**
 * Resolves Eventim portal metadata (DE, UK CTS, or See Tickets UK) from an event URL.
 * @param {string} url
 * @returns {{ portal: "DE"|"UK"|"SEETICKETS", domain: "DE"|"UK", engine: "cts"|"seetickets", platformId: number|null, origin: string, currency: "EUR"|"GBP", symbol: "€"|"£" }}
 */
export function getEventimPortalInfo(url) {
  if (isSeeTicketsUrl(url)) {
    let origin = "https://www.seetickets.com";
    try {
      origin = new URL(url).origin;
    } catch {}
    return {
      portal: "SEETICKETS",
      domain: "UK",
      engine: "seetickets",
      platformId: null,
      origin,
      currency: "GBP",
      symbol: "£",
    };
  }

  let isUk = false;
  try {
    const hostname = new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
    isUk = hostname === "eventim.co.uk" || hostname.endsWith(".eventim.co.uk");
  } catch {
    isUk = String(url || "").toLowerCase().includes("eventim.co.uk");
  }

  if (isUk) {
    return {
      portal: "UK",
      domain: "UK",
      engine: "cts",
      platformId: 5,
      origin: "https://www.eventim.co.uk",
      currency: "GBP",
      symbol: "£",
    };
  }

  return {
    portal: "DE",
    domain: "DE",
    engine: "cts",
    platformId: 1,
    origin: "https://www.eventim.de",
    currency: "EUR",
    symbol: "€",
  };
}

function decodeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&#x2B;/gi, "+")
    .replace(/&pound;/gi, "£")
    .replace(/&euro;/gi, "€")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(str) {
  return decodeHtml(String(str || "").replace(/<[^>]+>/g, " "));
}

/**
 * Extracts a balanced JS/JSON array literal starting immediately at `startPos` (at '[').
 */
export function extractBalancedArrayAt(text, startBracket) {
  if (!text || startBracket < 0 || text[startBracket] !== "[") return null;

  let depth = 0;
  let inString = false;
  let quoteChar = null;
  let escaped = false;

  for (let i = startBracket; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inString) {
      if (ch === "\\") {
        escaped = true;
      } else if (ch === quoteChar) {
        inString = false;
        quoteChar = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = true;
      quoteChar = ch;
    } else if (ch === "[") {
      depth++;
    } else if (ch === "]") {
      depth--;
      if (depth === 0) {
        return text.slice(startBracket, i + 1);
      }
    }
  }
  return null;
}

/**
 * Extracts a balanced JS/JSON array literal immediately following a marker such as
 * `var priceSeatBlockData =`.
 */
export function extractBalancedArrayAfter(text, marker) {
  if (!text || !marker) return null;
  const idx = text.indexOf(marker);
  if (idx === -1) return null;
  const startBracket = text.indexOf("[", idx + marker.length);
  return extractBalancedArrayAt(text, startBracket);
}

function parsePriceSeatBlockDataFromSource(sourceText) {
  if (!sourceText) return null;
  const assignRe = /(?:var|let|const)?\s*priceSeatBlockData\s*=\s*(?=\[)/gi;
  let match;
  let sawMarker = false;

  while ((match = assignRe.exec(sourceText)) !== null) {
    sawMarker = true;
    const startBracket = match.index + match[0].length;
    const raw = extractBalancedArrayAt(sourceText, startBracket);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      try {
        const sanitized = raw.replace(/,\s*([}\]])/g, "$1");
        const parsed = JSON.parse(sanitized);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // continue to next match
      }
    }
  }

  if (sawMarker) {
    console.warn("[seeticketsParser] priceSeatBlockData marker found but failed to JSON.parse");
  }
  return null;
}

function parsePriceSeatBlockDataFromHtml(html, domData = null) {
  if (domData?.priceSeatBlockScript) {
    const fromScript = parsePriceSeatBlockDataFromSource(domData.priceSeatBlockScript);
    if (Array.isArray(fromScript)) return fromScript;
  }
  return parsePriceSeatBlockDataFromSource(html);
}

const MONTH_MAP = {
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12",
};

function parseSeeTicketsDateToIso(str) {
  if (!str) return null;
  const s = String(str).trim();
  const iso = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];

  // Event_Starts: "10/06/2027 17:00:00" (UK DD/MM/YYYY)
  const uk = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (uk) {
    return `${uk[3]}-${uk[2].padStart(2, "0")}-${uk[1].padStart(2, "0")}`;
  }

  // English text date: "10 June 2027"
  const textMatch = s.match(
    /\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})\b/i,
  );
  if (textMatch) {
    const mm = MONTH_MAP[textMatch[2].toLowerCase()];
    if (mm) return `${textMatch[3]}-${mm}-${textMatch[1].padStart(2, "0")}`;
  }

  return null;
}

function getAttr(tagHtml, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = String(tagHtml || "").match(re);
  return m ? decodeHtml(m[1] ?? m[2] ?? "") : null;
}

/**
 * Extracts stand/tier/area group name from a See Tickets block label.
 * Examples:
 *  - "U14 - East Stand - Upper Tier"         -> "East Stand - Upper Tier"
 *  - "055 - Block 055 - Retractable Seats"   -> "Retractable Seats"
 *  - "006 - Block 006 - Floor Seats"         -> "Floor Seats"
 *  - "Floor Seats - Block 004"               -> "Floor Seats"
 */
export function extractSeeTicketsGroupName(label) {
  if (!label) return null;
  const parts = String(label)
    .split(/\s+-\s+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length >= 3) {
    if (/^block\b/i.test(parts[1])) {
      return parts.slice(2).join(" - ") || null;
    }
    return parts.slice(1).join(" - ") || null;
  }
  if (parts.length === 2) {
    if (/^block\b/i.test(parts[1])) return parts[0];
    return parts[1];
  }
  return null;
}

function isNonTicketRow(title, qtySelectTag = "") {
  const itemType = getAttr(qtySelectTag, "data-item-type");
  if (itemType && !/^admission$/i.test(itemType)) {
    return true;
  }
  if (/charity\s*donation|^donation\b|refund\s*protection|booking\s*protect/i.test(title || "")) {
    return true;
  }
  return false;
}

function normalizeBlockEntry(raw, fallbackIdentifier = null) {
  const label = decodeHtml(raw?.Label || raw?.label || raw?.Description || raw?.description || "");
  const rawIdent =
    raw?.BlockIdentifier ||
    raw?.blockIdentifier ||
    (raw?.BlockAndBestId ? String(raw.BlockAndBestId).split("@")[0] : null) ||
    fallbackIdentifier ||
    (label ? label.split(/\s+-\s+/)[0].trim() : null);

  const blockIdentifier = rawIdent ? String(rawIdent).trim() : null;
  const availability = Array.isArray(raw?.Availability || raw?.availability)
    ? (raw.Availability || raw.availability)
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n) && n > 0)
    : [];
  const remaining =
    raw?.Remaining != null && Number.isFinite(Number(raw.Remaining))
      ? Number(raw.Remaining)
      : raw?.remaining != null && Number.isFinite(Number(raw.remaining))
        ? Number(raw.remaining)
        : null;

  return {
    seatingBlockId: raw?.seatingBlockId ?? raw?.SeatingBlockId ?? null,
    blockIdentifier,
    label: label || blockIdentifier || "Block",
    singlesOnly: Boolean(raw?.SinglesOnly ?? raw?.singlesOnly),
    remaining,
    availability,
  };
}

function parsePriceRowsFromHtml(html) {
  const rows = [];
  const rowMarkerRe = /<div\b([^>]*\bclass="[^"]*\bv2-price-row\b[^"]*"[^>]*)>/gi;
  const matches = [];
  let m;
  while ((m = rowMarkerRe.exec(html || "")) !== null) {
    matches.push({ index: m.index, attrs: m[1] });
  }

  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index;
    const end = i + 1 < matches.length ? matches[i + 1].index : (html || "").length;
    // Also stop if we cross out of the price group container significantly
    const chunk = (html || "").slice(start, Math.min(end, start + 30000));
    const openAttrs = matches[i].attrs;

    const priceType = getAttr(openAttrs, "data-pricetype");
    const globalId = getAttr(openAttrs, "data-priceGlobalId") || getAttr(openAttrs, "data-priceglobalid");

    const titleMatch = chunk.match(/<h4\b[^>]*>([\s\S]*?)<\/h4>/i);
    const title = titleMatch ? stripTags(titleMatch[1]) : null;
    if (!title) continue;

    // Extract qty-sel tag & options
    const qtyTagMatch = chunk.match(/<select\b([^>]*\bqty-sel\b[^>]*)>([\s\S]*?)<\/select>/i);
    const qtyAttrs = qtyTagMatch ? qtyTagMatch[1] : "";
    const qtyBody = qtyTagMatch ? qtyTagMatch[2] : "";

    if (isNonTicketRow(title, qtyAttrs)) continue;

    // Booking-fee inclusive price: prefer data-ticket-price on select.qty-sel
    let priceCents = null;
    const dataTicketPrice = getAttr(qtyAttrs, "data-ticket-price");
    if (dataTicketPrice) {
      const parsedVal = parseFloat(String(dataTicketPrice).replace(/,/g, ""));
      if (Number.isFinite(parsedVal) && parsedVal > 0) {
        priceCents = Math.round(parsedVal * 100);
      }
    }

    if (priceCents == null) {
      const priceLabelMatch = chunk.match(
        /class="[^"]*v2-price-row__price-label[^"]*"[^>]*>([\s\S]*?)<\/[^>]+>/i,
      );
      const rawPriceArea = priceLabelMatch ? priceLabelMatch[1] : chunk;
      // Strip <em class="fees">Face value (...)</em> first so we always read the displayed booking-fee-inclusive price
      const beforeFees = rawPriceArea.replace(/<em\b[^>]*>[\s\S]*?<\/em>/gi, " ");
      const gbpMatch = beforeFees.match(/£\s*([\d,]+(?:\.\d{1,2})?)/);
      if (gbpMatch) {
        const val = parseFloat(gbpMatch[1].replace(/,/g, ""));
        if (Number.isFinite(val) && val > 0) priceCents = Math.round(val * 100);
      }
    }

    const statusMatch = chunk.match(/<p\b[^>]*\bv2-price-status\b[^>]*>([\s\S]*?)<\/p>/i);
    const statusText = statusMatch ? stripTags(statusMatch[1]) : null;

    let maxQuantity = 0;
    const maxAttr = getAttr(qtyAttrs, "data-max-quantity") || getAttr(qtyAttrs, "data-max-sell");
    if (maxAttr != null && /^\d+$/.test(maxAttr)) {
      maxQuantity = parseInt(maxAttr, 10);
    } else if (qtyBody) {
      const optRegex = /<option\b[^>]*value=["']?(\d+)["']?/gi;
      let optM;
      while ((optM = optRegex.exec(qtyBody)) !== null) {
        const n = parseInt(optM[1], 10);
        if (n > maxQuantity) maxQuantity = n;
      }
    }

    const isExplicitlyUnavailable =
      Boolean(statusText) &&
      /sold\s*out|unavailable|off\s*sale|not\s*available/i.test(statusText);
    const available = Boolean(qtyTagMatch) && maxQuantity > 0 && !isExplicitlyUnavailable;

    // Block selector options
    const domBlocks = [];
    const selBlocksMatch = chunk.match(/<select\b([^>]*\bsel-blocks\b[^>]*)>([\s\S]*?)<\/select>/i);
    if (selBlocksMatch) {
      const optRegex = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
      let om;
      while ((om = optRegex.exec(selBlocksMatch[2])) !== null) {
        const val = getAttr(om[1], "value") || "";
        const label = stripTags(om[2]);
        if (!val || /^best\s*available$/i.test(label)) continue;
        const ident = val.split("@")[0].trim() || null;
        domBlocks.push(normalizeBlockEntry({ Label: label, BlockIdentifier: ident }, ident));
      }
    }

    rows.push({
      priceType: priceType != null ? String(priceType) : null,
      globalId: globalId ? String(globalId) : null,
      title,
      priceCents,
      available,
      statusText: statusText || null,
      maxQuantity,
      domBlocks,
    });
  }

  return rows;
}

/**
 * Parses a See Tickets UK v2 page (both `tickets.eventim.co.uk` and `www.seetickets.com`).
 * Combines raw SSR HTML + optional DOM evaluation (`window.priceSeatBlockData`, `dataLayer`, rows).
 */
export function parseSeeTicketsHtml(html, domData = null) {
  const safeHtml = String(html || "");

  // 1. Metadata (avoid application/ld+json for stock; use inputs, title, og:title, and dataLayer)
  const inputNameMatch = safeHtml.match(
    /<input\b[^>]*\bid=(?:"Event_Name"|'Event_Name')[^>]*\bvalue=(?:"([^"]*)"|'([^']*)')/i,
  );
  const ogTitleMatch = safeHtml.match(
    /<meta\b[^>]*\bproperty=(?:"og:title"|'og:title')[^>]*\bcontent=(?:"([^"]*)"|'([^']*)')/i,
  );
  const titleMatch = safeHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch ? decodeHtml(titleMatch[1]) : "";
  const titleParts = titleText.split(/\s*\|\s*/);

  let eventName =
    (domData?.eventName ? decodeHtml(domData.eventName) : null) ||
    (inputNameMatch ? decodeHtml(inputNameMatch[1] ?? inputNameMatch[2] ?? "") : null) ||
    (ogTitleMatch ? decodeHtml(ogTitleMatch[1] ?? ogTitleMatch[2] ?? "") : null) ||
    (titleParts[0] ? titleParts[0].replace(/\s+Tickets$/i, "").trim() : null);

  if (eventName) {
    eventName = eventName.replace(/\s+Tickets$/i, "").trim();
  }

  const inputStartsMatch = safeHtml.match(
    /<input\b[^>]*\bid=(?:"Event_Starts"|'Event_Starts')[^>]*\bvalue=(?:"([^"]*)"|'([^']*)')/i,
  );
  const eventDate =
    parseSeeTicketsDateToIso(domData?.eventDate) ||
    parseSeeTicketsDateToIso(inputStartsMatch?.[1] ?? inputStartsMatch?.[2]) ||
    parseSeeTicketsDateToIso(titleParts[2] || titleText) ||
    null;

  let eventLocation = null;
  let venueName = null;
  if (domData?.venue) {
    venueName = decodeHtml(domData.venue);
    eventLocation = domData.town ? `${venueName}, ${decodeHtml(domData.town)}` : venueName;
  } else if (domData?.eventLocation) {
    eventLocation = decodeHtml(domData.eventLocation);
    venueName = eventLocation.split(",")[0].trim() || null;
  } else if (titleParts[1]) {
    eventLocation = titleParts[1].trim();
    venueName = eventLocation.split(",")[0].trim() || null;
  }

  // 2. Parse inline priceSeatBlockData
  const rawSeatBlockData =
    Array.isArray(domData?.priceSeatBlockData) && domData.priceSeatBlockData.length > 0
      ? domData.priceSeatBlockData
      : parsePriceSeatBlockDataFromHtml(safeHtml, domData) || [];

  const blocksByGlobalId = new Map();
  const blocksByPriceType = new Map();

  for (const group of rawSeatBlockData) {
    const gid = group?.GlobalId || group?.globalId || null;
    const rawBlocks = Array.isArray(group?.SeatingBlocks || group?.seatingBlocks)
      ? group.SeatingBlocks || group.seatingBlocks
      : [];
    const normalized = rawBlocks.map((b) => normalizeBlockEntry(b));
    if (gid) blocksByGlobalId.set(String(gid), normalized);
    for (const rawB of rawBlocks) {
      if (rawB?.PriceType != null) {
        const pt = String(rawB.PriceType);
        if (!blocksByPriceType.has(pt)) blocksByPriceType.set(pt, []);
        blocksByPriceType.get(pt).push(normalizeBlockEntry(rawB));
      }
    }
  }

  // 3. Parse v2-price-row elements (HTML first, enrich/fallback with DOM-extracted rows)
  const htmlRows = parsePriceRowsFromHtml(safeHtml);
  const domRows = Array.isArray(domData?.rows) ? domData.rows : [];
  const sourceRows = htmlRows.length > 0 ? htmlRows : domRows;

  const domRowByKey = new Map();
  for (const r of domRows) {
    const k = r.globalId || (r.priceType != null ? `pt:${r.priceType}` : null);
    if (k) domRowByKey.set(String(k), r);
  }

  const rows = [];
  for (const row of sourceRows) {
    if (!row || !row.title || isNonTicketRow(row.title)) continue;
    const key = row.globalId || (row.priceType != null ? `pt:${row.priceType}` : null);
    const domOverlay = key ? domRowByKey.get(String(key)) : null;

    const mergedBlocks = [];
    const seenBlockKeys = new Set();
    const pushBlock = (b) => {
      const normalized = b.availability ? b : normalizeBlockEntry(b);
      const bk = (normalized.blockIdentifier || normalized.label || "").toUpperCase();
      if (!bk || seenBlockKeys.has(bk)) {
        // Merge richer metadata (like Availability / Remaining) if existing entry lacked it
        const existing = mergedBlocks.find(
          (x) => (x.blockIdentifier || x.label || "").toUpperCase() === bk,
        );
        if (existing) {
          if (existing.availability.length === 0 && normalized.availability.length > 0) {
            existing.availability = normalized.availability;
          }
          if (existing.remaining == null && normalized.remaining != null) {
            existing.remaining = normalized.remaining;
          }
          if (!existing.singlesOnly && normalized.singlesOnly) {
            existing.singlesOnly = true;
          }
        }
        return;
      }
      seenBlockKeys.add(bk);
      mergedBlocks.push(normalized);
    };

    const dataBlocks =
      (row.globalId && blocksByGlobalId.get(String(row.globalId))) ||
      (row.priceType != null && blocksByPriceType.get(String(row.priceType))) ||
      [];
    for (const b of dataBlocks) pushBlock(b);
    for (const b of row.domBlocks || row.blocks || []) pushBlock(b);
    for (const b of domOverlay?.blocks || domOverlay?.domBlocks || []) pushBlock(b);

    const priceCents =
      row.priceCents != null
        ? row.priceCents
        : domOverlay?.priceCents != null
          ? domOverlay.priceCents
          : null;
    const maxQuantity =
      row.maxQuantity > 0
        ? row.maxQuantity
        : domOverlay?.maxQuantity > 0
          ? domOverlay.maxQuantity
          : 0;
    const available = Boolean(row.available || (htmlRows.length === 0 && domOverlay?.available));

    rows.push({
      priceType: row.priceType != null ? String(row.priceType) : null,
      globalId: row.globalId ? String(row.globalId) : null,
      title: decodeHtml(row.title),
      priceCents,
      available,
      statusText: row.statusText || domOverlay?.statusText || null,
      maxQuantity,
      blocks: mergedBlocks,
    });
  }

  // 4. Filter-independent placesCount:
  // Take Remaining ONCE per active GlobalId (Remaining is repeated on every block of that GlobalId!)
  let totalRemaining = 0;
  let hasRemainingData = false;
  const countedGroupKeys = new Set();

  for (const row of rows) {
    if (!row.available) continue;
    const groupKey = row.globalId || (row.priceType != null ? `pt:${row.priceType}` : row.title);
    if (countedGroupKeys.has(groupKey)) continue;

    let maxRemainingForRow = null;
    for (const b of row.blocks) {
      if (b.remaining != null && b.remaining > 0) {
        if (maxRemainingForRow == null || b.remaining > maxRemainingForRow) {
          maxRemainingForRow = b.remaining;
        }
      }
    }

    if (maxRemainingForRow != null) {
      countedGroupKeys.add(groupKey);
      totalRemaining += maxRemainingForRow;
      hasRemainingData = true;
    }
  }

  const anyAvailable = rows.some((r) => r.available);
  const placesCount = hasRemainingData ? totalRemaining : anyAvailable ? null : 0;

  return {
    metadata: {
      eventName: eventName || null,
      eventLocation: eventLocation || null,
      eventDate: eventDate || null,
      venueName: venueName || null,
    },
    rows,
    placesCount,
  };
}

function blockSatisfiesMinSeats(block, minSeats) {
  if (minSeats <= 1) {
    if (Array.isArray(block.availability) && block.availability.length > 0) {
      return block.availability.some((n) => n >= 1);
    }
    return true;
  }
  if (block.singlesOnly) return false;
  if (Array.isArray(block.availability) && block.availability.length > 0) {
    // Allow exact run length (0 left) OR runs leaving >= 2 seats (prevent-single safe)
    return block.availability.some((n) => n === minSeats || n >= minSeats + 2);
  }
  return true;
}

/**
 * Evaluates parsed See Tickets UK data against section, minSeats, and maxPrice.
 * Implements `docs/primary/FETCHER_CONTRACT.md` strictly.
 */
export function evaluateSeeTickets(
  parsed,
  { section = null, minSeats = 1, maxPrice = null, eventName = null, startTime = Date.now() } = {},
) {
  const effectiveMinSeats = Math.max(1, Number(minSeats) || 1);
  const rows = parsed?.rows || [];
  const hits = [];

  for (const row of rows) {
    if (!row.available) continue;
    if (row.maxQuantity > 0 && effectiveMinSeats > row.maxQuantity) continue;

    if (Array.isArray(row.blocks) && row.blocks.length > 0) {
      for (const block of row.blocks) {
        if (!blockSatisfiesMinSeats(block, effectiveMinSeats)) continue;

        const groupName = extractSeeTicketsGroupName(block.label);
        const matches =
          !section ||
          matchesSection(block.label, section) ||
          (block.blockIdentifier && matchesSection(block.blockIdentifier, section)) ||
          matchesSection(row.title, section) ||
          (groupName && matchesSection(groupName, section));

        if (!matches) continue;

        hits.push({
          label: block.label || row.title,
          priceCents: row.priceCents ?? null,
        });
      }
    } else {
      // Unmapped GA / Standing row without block selector
      if (!section || matchesSection(row.title, section)) {
        hits.push({
          label: row.title,
          priceCents: row.priceCents ?? null,
        });
      }
    }
  }

  const underBudget = hits.filter((h) =>
    h.priceCents != null ? !maxPrice || h.priceCents <= maxPrice : !maxPrice,
  );
  const overBudget = hits.filter(
    (h) => maxPrice && h.priceCents != null && h.priceCents > maxPrice,
  );

  let isAvailable = false;
  let foundPrice = null;
  let priceExceeded = false;
  let foundSection = null;

  if (underBudget.length > 0) {
    isAvailable = true;
    const priced = underBudget.filter((h) => h.priceCents != null);
    if (priced.length > 0) {
      let cheapest = priced[0];
      for (const h of priced) {
        if (h.priceCents < cheapest.priceCents) cheapest = h;
      }
      foundPrice = cheapest.priceCents;
      foundSection = [
        ...new Set(priced.filter((h) => h.priceCents === foundPrice).map((h) => h.label)),
      ]
        .slice(0, 10)
        .join(", ");
    } else {
      foundSection = [...new Set(underBudget.map((h) => h.label))].slice(0, 10).join(", ");
    }
  } else if (overBudget.length > 0) {
    priceExceeded = true;
    let cheapest = overBudget[0];
    for (const h of overBudget) {
      if (h.priceCents < cheapest.priceCents) cheapest = h;
    }
    foundPrice = cheapest.priceCents;
    foundSection = [
      ...new Set(overBudget.filter((h) => h.priceCents === foundPrice).map((h) => h.label)),
    ]
      .slice(0, 10)
      .join(", ");
  }

  return {
    success: true,
    isAvailable,
    foundPrice,
    priceExceeded,
    foundSection,
    placesCount: parsed?.placesCount ?? null,
    eventName: parsed?.metadata?.eventName || eventName || "Eventim UK Event",
    latencyMs: Date.now() - startTime,
  };
}

function formatGbpRange(minCents, maxCents) {
  if (minCents == null) return "";
  const minStr = `£${(minCents / 100).toFixed(2)}`;
  if (maxCents != null && maxCents !== minCents) {
    return `${minStr} - £${(maxCents / 100).toFixed(2)}`;
  }
  return minStr;
}

function computeSeeTicketsBlockCode(blockIdentifier, label) {
  const cleanLabel = String(label || "").trim();
  const rawIdent = blockIdentifier
    ? String(blockIdentifier).trim()
    : cleanLabel.split(/\s+-\s+/)[0].trim();
  const upperIdent = rawIdent.toUpperCase();
  const idSpecific =
    upperIdent && ((/\d/.test(upperIdent) && upperIdent.length >= 2) || upperIdent.length >= 3);
  return idSpecific ? upperIdent : cleanLabel.toUpperCase();
}

/**
 * Builds high-coverage manifest sections for See Tickets UK v2:
 *  1) Deduplicated price categories (with availability status & price range)
 *  2) Stand / Tier / Area groups extracted from block labels
 *  3) Individual blocks naturally sorted (plus live block list for venue cache)
 *  4) Additional cached venue blocks (both when sold out AND alongside partial live blocks)
 */
export function buildSeeTicketsManifestSections(parsed, venueCached = null) {
  const rows = parsed?.rows || [];
  const sections = [];
  const seenCodes = new Set();
  const seenLabels = new Set();

  // 1. Deduplicated price categories
  const categoryMap = new Map();
  for (const row of rows) {
    const key = row.title.toUpperCase();
    let entry = categoryMap.get(key);
    if (!entry) {
      entry = {
        title: row.title,
        available: false,
        minPrice: null,
        maxPrice: null,
      };
      categoryMap.set(key, entry);
    }
    if (row.available) entry.available = true;
    if (row.priceCents != null && row.priceCents > 0) {
      if (entry.minPrice == null || row.priceCents < entry.minPrice) entry.minPrice = row.priceCents;
      if (entry.maxPrice == null || row.priceCents > entry.maxPrice) entry.maxPrice = row.priceCents;
    }
  }

  for (const cat of categoryMap.values()) {
    const code = cat.title.toUpperCase();
    if (seenCodes.has(code)) continue;
    seenCodes.add(code);
    const icon = cat.available ? "✅" : "❌";
    const priceText = formatGbpRange(cat.minPrice, cat.maxPrice);
    sections.push({
      code,
      name: priceText ? `${icon} ${cat.title} (${priceText})` : `${icon} ${cat.title}`,
    });
  }

  // 2 & 3. Stand/tier groups & individual blocks
  const groupStats = new Map(); // groupNameUpper -> { name, minPrice, maxPrice }
  const blockEntries = [];

  for (const row of rows) {
    for (const block of row.blocks || []) {
      const groupName = extractSeeTicketsGroupName(block.label);
      if (groupName) {
        const gKey = groupName.toUpperCase();
        let g = groupStats.get(gKey);
        if (!g) {
          g = { name: groupName, minPrice: null, maxPrice: null };
          groupStats.set(gKey, g);
        }
        if (row.priceCents != null && row.priceCents > 0) {
          if (g.minPrice == null || row.priceCents < g.minPrice) g.minPrice = row.priceCents;
          if (g.maxPrice == null || row.priceCents > g.maxPrice) g.maxPrice = row.priceCents;
        }
      }

      blockEntries.push({
        block,
        priceCents: row.priceCents,
      });
    }
  }

  if (groupStats.size > 0) {
    sections.push({
      code: "__GROUPS_HEADER__",
      name: "── 🏟️ Tribün / Alanlar ──",
      isHeader: true,
    });
    const sortedGroups = Array.from(groupStats.values()).sort((a, b) =>
      a.name.localeCompare(b.name, "en", { numeric: true }),
    );
    for (const g of sortedGroups) {
      const code = g.name.toUpperCase();
      if (seenCodes.has(code)) continue;
      seenCodes.add(code);
      const priceText = formatGbpRange(g.minPrice, g.maxPrice);
      sections.push({
        code,
        name: priceText ? `${g.name} (${priceText})` : g.name,
      });
    }
  }

  const liveBlockNames = [];
  if (blockEntries.length > 0) {
    sections.push({
      code: "__BLOCKS_HEADER__",
      name: "── 🗺️ Bloklar ──",
      isHeader: true,
    });

    blockEntries.sort((a, b) =>
      a.block.label.localeCompare(b.block.label, "en", { numeric: true }),
    );

    for (const { block, priceCents } of blockEntries) {
      const code = computeSeeTicketsBlockCode(block.blockIdentifier, block.label);
      if (!code || seenCodes.has(code)) continue;
      seenCodes.add(code);
      seenLabels.add(block.label.toUpperCase().trim());

      const priceStr = priceCents != null ? `£${(priceCents / 100).toFixed(2)}` : null;
      const singlesTag = block.singlesOnly ? " · tekli" : "";
      const name = priceStr ? `${block.label} (${priceStr}${singlesTag})` : block.label;

      sections.push({ code, name });
      liveBlockNames.push(block.label);
    }
  }

  // Always surface additional known blocks from cumulative venue cache (even alongside partial live blocks)
  if (venueCached?.blockNames?.length > 0) {
    const extraCached = [];
    for (const rawName of venueCached.blockNames) {
      const blockName = String(rawName || "").trim();
      if (!blockName) continue;
      const code = computeSeeTicketsBlockCode(null, blockName);
      const labelUpper = blockName.toUpperCase();
      if (!code || seenCodes.has(code) || seenLabels.has(labelUpper)) continue;
      seenCodes.add(code);
      seenLabels.add(labelUpper);
      extraCached.push({ code, name: blockName });
    }

    if (extraCached.length > 0) {
      extraCached.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
      sections.push({
        code: "__VENUE_HEADER__",
        name: `── 📍 Mekan Bölümleri (${venueCached.rawVenueName}) ──`,
        isHeader: true,
      });
      sections.push(...extraCached);
    }
  }

  return { sections, liveBlockNames };
}
