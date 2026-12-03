function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tokenize(str) {
  return String(str || "")
    .toUpperCase()
    .split(/[^0-9A-Z]+/)
    .filter(Boolean);
}

function containsTokenRun(haystack, needle) {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let i = 0; i <= haystack.length - needle.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

export function matchesSection(blockOrCategoryName, targetSection) {
  if (!targetSection) return true;
  if (!blockOrCategoryName) return false;

  const normalizedBlock = blockOrCategoryName.toUpperCase().trim();
  const targets = targetSection
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  return targets.some((t) => {
    if (normalizedBlock === t) return true;

    if (normalizedBlock.length >= 3 && t.length >= 3) {
      const blockRegex = new RegExp(`\\b${escapeRegex(normalizedBlock)}\\b`);
      const targetRegex = new RegExp(`\\b${escapeRegex(t)}\\b`);
      if (blockRegex.test(t) || targetRegex.test(normalizedBlock)) return true;
    }

    const blockTokens = tokenize(normalizedBlock);
    const targetTokens = tokenize(t);
    if (blockTokens.length > 0 && targetTokens.length > 0) {
      if (blockTokens.join("") === targetTokens.join("")) return true;

      const [shorter, longer] =
        blockTokens.length <= targetTokens.length ? [blockTokens, targetTokens] : [targetTokens, blockTokens];
      const compact = shorter.join("");
      const specificEnough = /\d/.test(compact) ? compact.length >= 2 : compact.length >= 3;
      if (specificEnough && containsTokenRun(longer, shorter)) return true;
    }

    return false;
  });
}

export function evaluateLiteMode({ categories = [], section, minSeats = 1, maxPrice, eventName, startTime }) {
  let isAvailable = false;
  let foundPrice = null;
  let priceExceeded = false;
  const foundSectionsSet = new Set();

  const matchingCategories = section
    ? categories.filter((pc) => matchesSection(pc.name, section))
    : categories;

  const allowsQuantity = (pc) => !pc.maxAmount || (minSeats || 1) <= pc.maxAmount;
  const priceKnown = (pc) => pc.priceCents > 0;

  const sellable = matchingCategories.filter((pc) => pc.available && allowsQuantity(pc));

  const availableInBudget = sellable.filter(
    (pc) => (priceKnown(pc) ? !maxPrice || pc.priceCents <= maxPrice : !maxPrice)
  );
  const availableOverBudget = sellable.filter(
    (pc) => priceKnown(pc) && maxPrice && pc.priceCents > maxPrice
  );

  if (availableInBudget.length > 0) {
    isAvailable = true;
    const priced = availableInBudget.filter(priceKnown);
    if (priced.length > 0) {
      let cheapest = priced[0];
      for (const pc of priced) {
        if (pc.priceCents < cheapest.priceCents) cheapest = pc;
      }
      foundPrice = cheapest.priceCents;
      for (const pc of priced) {
        if (pc.priceCents === foundPrice) foundSectionsSet.add(pc.name);
      }
    } else {
      for (const pc of availableInBudget) foundSectionsSet.add(pc.name);
    }
  } else if (availableOverBudget.length > 0) {
    priceExceeded = true;
    let cheapest = availableOverBudget[0];
    for (const pc of availableOverBudget) {
      if (pc.priceCents < cheapest.priceCents) cheapest = pc;
    }
    foundPrice = cheapest.priceCents;
    for (const pc of availableOverBudget) {
      if (pc.priceCents === foundPrice) foundSectionsSet.add(pc.name);
    }
  }

  const latencyMs = Date.now() - startTime;
  const foundSection =
    foundSectionsSet.size > 0 ? Array.from(foundSectionsSet).join(", ") : null;
  const anyCategoryAvailable = categories.some((pc) => pc.available);

  console.log(
    `[SCRAPER-TICKETONE] 📋 Lite result: available=${isAvailable}, price=${foundPrice}, exceeded=${priceExceeded}, ` +
      `section="${foundSection}", availCategories=${matchingCategories.filter((c) => c.available).length}/${categories.length}, latency=${latencyMs}ms`
  );

  return {
    success: true,
    isAvailable,
    foundPrice,
    priceExceeded,
    foundSection,
    placesCount: anyCategoryAvailable ? null : 0,
    eventName,
    latencyMs,
    liteMode: true,
  };
}

function resolveEventimUrl(url, server) {
  if (!url) return null;
  return url.startsWith("http") ? url : `${server}${url}`;
}

function appendSeatPlanGroup(url, seatPlanGroup) {
  if (!url || !seatPlanGroup) return url;
  if (/[?&]seatPlanGroup=/.test(url)) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}seatPlanGroup=${encodeURIComponent(seatPlanGroup)}`;
}

export function buildEventimV7Urls(opts) {
  const server = opts.server || "https://public-api.eventim.com";
  const cType = opts.cType || "web";
  const cId = opts.cId;
  const evId = opts.evId;

  const mappingUrl = appendSeatPlanGroup(
    resolveEventimUrl(opts.mappingUrl, server),
    opts.seatPlanGroup,
  );
  const availabilityUrl = appendSeatPlanGroup(
    resolveEventimUrl(opts.availabilityUrl, server),
    opts.seatPlanGroup,
  );

  let seatmapUrl;
  if (mappingUrl && mappingUrl.includes("/seatmap/api/public/mapping/")) {
    const rawSeatmap = mappingUrl.replace(
      "/seatmap/api/public/mapping/",
      "/seatmap/api/public/seatmap/",
    );
    if (/[?&]generateTiles=/.test(rawSeatmap)) {
      seatmapUrl = rawSeatmap;
    } else {
      const qIdx = rawSeatmap.indexOf("?");
      seatmapUrl =
        qIdx !== -1
          ? `${rawSeatmap.slice(0, qIdx + 1)}generateTiles=false&${rawSeatmap.slice(qIdx + 1)}`
          : `${rawSeatmap}?generateTiles=false`;
    }
  } else {
    const base = `${server}/seatmap/api/public/seatmap/${cType}-${cId}-${evId}?generateTiles=false${opts.additionalRequestParams || ""}&a_holds=1&a_rowRules=1`;
    seatmapUrl = appendSeatPlanGroup(base, opts.seatPlanGroup);
  }

  return { seatmapUrl, mappingUrl, availabilityUrl };
}

/**
 * Builds the Eventim v7 per-block detail URL (`/seatmap/api/public/seatmap/{key}/block/{blockId}?...`)
 * that exposes `seatInfos[].entrance` (sub-block names like "Circle Block 1".."Circle Block 11").
 */
export function buildEventimV7BlockUrl(seatmapUrl, blockId) {
  if (!seatmapUrl || blockId == null) return null;
  const qIdx = seatmapUrl.indexOf("?");
  const base = qIdx !== -1 ? seatmapUrl.slice(0, qIdx) : seatmapUrl;
  const rawQs = qIdx !== -1 ? seatmapUrl.slice(qIdx + 1) : "";
  const cleanedQs = rawQs
    .split("&")
    .filter((p) => p && !/^generateTiles=/i.test(p))
    .join("&");
  return `${base}/block/${blockId}${cleanedQs ? `?${cleanedQs}` : ""}`;
}

export function EVENTIM_V7_HEADERS(userAgent, origin, referer) {
  return {
    "User-Agent": userAgent,
    Accept: "application/json",
    "x-version": "7.0.1",
    Origin: origin,
    Referer: referer,
  };
}

export function buildSeatMapUrl(opts, areaId = 0) {
  return (
    `${opts.server}/seatmap/api/SeatMapHandler` +
    `?smcVersion=v6.1&version=v6.2.11` +
    `&cType=${opts.cType}&cId=${opts.cId}` +
    `&evId=${opts.evId}` +
    `&a_holds=1&a_rowRules=1` +
    opts.additionalRequestParams +
    (opts.seatPlanGroup ? `&seatPlanGroup=${opts.seatPlanGroup}` : "") +
    `&fun=json&areaId=${areaId}`
  );
}
