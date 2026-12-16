import { Router } from "express";
import prisma from "../prisma.js";
import { requireAuth } from "../middleware/authMiddleware.js";
import { fetchViagogoEvents } from "../secondary/search/viagogoSearch.js";
import { fetchStubhubEvents } from "../secondary/search/stubhubSearch.js";
import { fetchGigsbergEvents } from "../secondary/search/gigsbergSearch.js";
import { fetchVividEvents } from "../secondary/search/vividSearch.js";
import { fetchTicomboEvents } from "../secondary/search/ticomboSearch.js";
import { fetchTixstockEvents } from "../secondary/search/tixstockSearch.js";
import { fetchViagogoManifestSections } from "../secondary/manifest/fetchViagogoManifestSections.js";
import { fetchStubhubManifestSections } from "../secondary/manifest/fetchStubhubManifestSections.js";
import { fetchGigsbergManifestSections } from "../secondary/manifest/fetchGigsbergManifestSections.js";
import { fetchVividManifestSections } from "../secondary/manifest/fetchVividManifestSections.js";
import { fetchTicomboManifestSections } from "../secondary/manifest/fetchTicomboManifestSections.js";
import { fetchTixstockManifestSections } from "../secondary/manifest/fetchTixstockManifestSections.js";
import { extractTixstockEventId } from "../secondary/fetch/fetchTixstockAvailability.js";
import { runSecondaryQuery } from "../secondary/scheduler/runSecondaryQuery.js";
import {
  geocodeCity,
  fetchViagogoExploreEvents,
} from "../secondary/generalSearch/viagogoGeneralSearch.js";
import { fetchVividExploreEvents } from "../secondary/generalSearch/vividGeneralSearch.js";
import { fetchStubhubExploreEvents } from "../secondary/generalSearch/stubhubGeneralSearch.js";
import { fetchTicomboExploreEvents } from "../secondary/generalSearch/ticomboGeneralSearch.js";
import { fetchTixstockExploreEvents } from "../secondary/generalSearch/tixstockGeneralSearch.js";
import {
  fetchGigsbergCountries,
  fetchGigsbergCities,
  fetchGigsbergExploreEvents,
} from "../secondary/generalSearch/gigsbergGeneralSearch.js";
import { parseExpireDate, isDateExpired } from "../shared/dateUtils.js";
import { sanitizeTicomboEventUrl } from "../secondary/shared/ticomboUrl.js";

const router = Router();

/* ======================================================================
 * Fetcher registry — add new sites here
 * ====================================================================== */
const FETCHERS = {
  viagogo: fetchViagogoEvents,
  stubhub: fetchStubhubEvents,
  gigsberg: fetchGigsbergEvents,
  vivid: fetchVividEvents,
  ticombo: fetchTicomboEvents,
  tixstock: fetchTixstockEvents,
};

/** List of available site keys for the frontend */
const AVAILABLE_SITES = Object.keys(FETCHERS);

/* ======================================================================
 * GET /api/secondary/sites
 *   Returns the list of available secondary ticket sites.
 * ====================================================================== */
router.get("/sites", (_req, res) => {
  res.json({ sites: AVAILABLE_SITES });
});

/* ======================================================================
 * GET /api/secondary/lookup?orderNo=...
 *   Find a query by orderNo and return its details for auto-fill.
 * ====================================================================== */
router.get("/lookup", async (req, res) => {
  const orderNo = (req.query.orderNo || "").trim();

  if (!orderNo) {
    return res.status(400).json({ error: "orderNo is required" });
  }

  try {
    // 1. Try Primary Query first
    const primaryQuery = await prisma.query.findFirst({
      where: { orderNo },
      orderBy: { updatedAt: "desc" },
    });

    if (primaryQuery) {
      return res.json({
        orderNo: primaryQuery.orderNo,
        eventName: primaryQuery.eventName || "",
        minSeats: primaryQuery.minSeats ?? 1,
        saleSite: primaryQuery.saleSite || "",
        salePrice: primaryQuery.salePrice != null ? primaryQuery.salePrice / 100 : null,
        salePriceCurrency: primaryQuery.salePriceCurrency || "EUR",
        section: primaryQuery.section || "",
        description: primaryQuery.description || "",
        maxPrice: primaryQuery.maxPrice != null ? primaryQuery.maxPrice / 100 : null,
        domain: primaryQuery.domain,
        site: primaryQuery.site,
        eventUrl: primaryQuery.eventUrl,
        eventDate: primaryQuery.eventDate || "",
        eventLocation: primaryQuery.eventLocation || "",
        status: primaryQuery.status,
      });
    }

    // 2. Fallback to Secondary Query if no primary query exists for this orderNo
    const secondaryQuery = await prisma.secondaryQuery.findFirst({
      where: { orderNo },
      orderBy: { updatedAt: "desc" },
    });

    if (secondaryQuery) {
      return res.json({
        orderNo: secondaryQuery.orderNo,
        eventName: secondaryQuery.eventName || "",
        minSeats: secondaryQuery.minSeats ?? 1,
        saleSite: secondaryQuery.saleSite || "",
        salePrice: secondaryQuery.salePrice != null ? secondaryQuery.salePrice / 100 : null,
        salePriceCurrency: secondaryQuery.saleCurrency || "EUR",
        saleCurrency: secondaryQuery.saleCurrency || "EUR",
        section: secondaryQuery.section || secondaryQuery.stubhubSection || secondaryQuery.gigsbergSection || secondaryQuery.vividSection || secondaryQuery.ticomboSection || "",
        description: secondaryQuery.description || "",
        maxPrice: secondaryQuery.maxPrice != null ? secondaryQuery.maxPrice / 100 : null,
        eventUrl: secondaryQuery.eventUrl || secondaryQuery.stubhubEventUrl || secondaryQuery.gigsbergEventUrl || secondaryQuery.vividEventUrl || secondaryQuery.ticomboEventUrl || "",
        eventDate: secondaryQuery.eventDate || "",
        eventCountry: secondaryQuery.eventCountry || "",
        status: secondaryQuery.status,
      });
    }

    return res.status(404).json({ error: "No query found for this order number" });
  } catch (err) {
    console.error("[secondary/lookup] Error:", err.message);
    res.status(500).json({ error: "Failed to look up order" });
  }
});

/* ======================================================================
 * GET /api/secondary/prices-by-order?orderNo=...
 *   Returns the latest secondary site prices for a given orderNo.
 *   Used by primary cards to show Viagogo/StubHub/Gigsberg/Vivid/Ticombo prices.
 * ====================================================================== */
router.get("/prices-by-order", async (req, res) => {
  const orderNo = (req.query.orderNo || "").trim();

  if (!orderNo) {
    return res.status(400).json({ error: "orderNo is required" });
  }

  try {
    const sq = await prisma.secondaryQuery.findFirst({
      where: { orderNo, isActive: true },
      orderBy: { updatedAt: "desc" },
      select: {
        viagogoPrice: true,
        viagogoCurrency: true,
        stubhubPrice: true,
        stubhubCurrency: true,
        gigsbergPrice: true,
        gigsbergCurrency: true,
        vividPrice: true,
        vividCurrency: true,
        ticomboPrice: true,
        ticomboCurrency: true,
        bestSite: true,
        foundPrice: true,
      },
    });

    res.json(sq || {
      viagogoPrice: null,
      viagogoCurrency: null,
      stubhubPrice: null,
      stubhubCurrency: null,
      gigsbergPrice: null,
      gigsbergCurrency: null,
      vividPrice: null,
      vividCurrency: null,
      ticomboPrice: null,
      ticomboCurrency: null,
      bestSite: null,
      foundPrice: null,
    });
  } catch (err) {
    console.error("[secondary/prices-by-order] Error:", err.message);
    res.status(500).json({ error: "Failed to fetch prices" });
  }
});

/* ======================================================================
 * GET /api/secondary/search?query=...&page=1&site=viagogo
 *   Delegates to the appropriate site fetcher.
 *   page is 1-indexed (default 1)
 *   site defaults to "viagogo"
 * ====================================================================== */
router.get("/search", async (req, res) => {
  const query = (req.query.query || "").trim();
  const page = Math.max(1, parseInt(req.query.page || "1", 10));
  const site = (req.query.site || "viagogo").toLowerCase();
  const dateFrom = req.query.dateFrom || null;
  const dateTo = req.query.dateTo || null;

  if (!query) {
    return res.status(400).json({ error: "Query parameter is required" });
  }

  const fetcher = FETCHERS[site];
  if (!fetcher) {
    return res
      .status(400)
      .json({ error: `Unknown site: ${site}. Available: ${AVAILABLE_SITES.join(", ")}` });
  }

  try {
    const result = await fetcher(query, page, { dateFrom, dateTo });
    res.json(result);
  } catch (err) {
    console.error(`[secondary/${site}] Error:`, err.message);
    res
      .status(502)
      .json({ error: `Failed to fetch events from ${site}` });
  }
});

/* ======================================================================
 * GET /api/secondary/manifest-sections?eventUrl=...
 *   Fetches event section manifest.
 * ====================================================================== */
router.get("/manifest-sections", async (req, res) => {
  const eventUrl = (req.query.eventUrl || "").trim();
  const eventId = (req.query.eventId || "").trim();
  const mapUrl = (req.query.mapUrl || "").trim();
  const site = (req.query.site || "").toLowerCase().trim();

  if (!eventUrl && !eventId) {
    return res.status(400).json({ error: "eventUrl or eventId parameter is required" });
  }

  try {
    let result;
    if (site === "tixstock" || eventUrl.includes("tixstock") || eventUrl.includes("tx-trade")) {
      result = await fetchTixstockManifestSections({ eventId, eventUrl, mapUrl });
    } else if (site === "viagogo" || eventUrl.includes("viagogo.") || /\/E-\d+(?:[/?#]|$)/.test(eventUrl) || eventUrl.includes("stubhub.com")) {
      result = await fetchViagogoManifestSections({ eventUrl });
    } else if (site === "stubhub" || eventUrl.includes("stubhub.ie") || eventUrl.includes("stubhub.")) {
      result = await fetchStubhubManifestSections({ eventUrl });
    } else if (site === "gigsberg" || eventUrl.includes("gigsberg.")) {
      result = await fetchGigsbergManifestSections({ eventUrl });
    } else if (site === "vivid" || eventUrl.includes("vividseats.")) {
      result = await fetchVividManifestSections({ eventUrl });
    } else if (site === "ticombo" || eventUrl.includes("ticombo.")) {
      result = await fetchTicomboManifestSections({ eventUrl });
    } else if (eventId && !eventUrl) {
      // Fallback: if only eventId is given without URL, assume TixStock
      result = await fetchTixstockManifestSections({ eventId, eventUrl, mapUrl });
    } else {
      result = await fetchViagogoManifestSections({ eventUrl });
    }

    if (!result.success) {
      return res.status(502).json({ error: result.error });
    }

    res.json({ sections: result.sections });
  } catch (err) {
    console.error("[secondary/manifest-sections] Error:", err.message);
    res.status(500).json({ error: "Failed to fetch sections" });
  }
});

/* ======================================================================
 * GET /api/secondary/queries
 *   List all secondary queries.
 * ====================================================================== */
router.get("/queries", async (_req, res) => {
  try {
    const queries = await prisma.secondaryQuery.findMany({
      orderBy: { createdAt: "desc" },
    });
    const sanitized = queries.map((q) => {
      if (q.ticomboEventUrl) {
        q.ticomboEventUrl = sanitizeTicomboEventUrl(q.ticomboEventUrl);
      }
      return q;
    });
    res.json(sanitized);
  } catch (err) {
    console.error("[secondary/queries] Error:", err.message);
    res.status(500).json({ error: "Failed to fetch queries" });
  }
});

/**
 * Determines which site's columns an event URL belongs to.
 *
 * The host decides first; the explicit `site` from the form is used only when the
 * host is ambiguous. Viagogo pages live on stubhub.com, the StubHub site is stubhub.ie.
 * The Viagogo "E-123" check matches a whole path segment, case-sensitive: a
 * case-insensitive match anywhere in the URL caught StubHub slugs like
 * ".../nfl-mexico-city-game-2026-tickets/event/..." ("e-2026") and wrote the StubHub
 * link into the Viagogo columns.
 */
function detectSecondarySite(eventUrl, site) {
  const url = String(eventUrl || "");
  const requested = String(site || "").toLowerCase();

  if (url.includes("tixstock") || url.includes("tx-trade")) return "tixstock";
  if (url.includes("ticombo.")) return "ticombo";
  if (url.includes("vividseats.")) return "vivid";
  if (url.includes("gigsberg.")) return "gigsberg";
  if (url.includes("viagogo.")) return "viagogo";
  if (url.includes("stubhub.ie")) return "stubhub";
  if (url.includes("stubhub.com")) return "viagogo";
  if (/\/E-\d+(?:[/?#]|$)/.test(url)) return "viagogo";
  if (url.includes("stubhub.")) return requested === "viagogo" ? "viagogo" : "stubhub";
  if (SITE_FIELDS_KEYS.includes(requested)) return requested;
  return "viagogo";
}

const SITE_FIELDS_KEYS = ["viagogo", "stubhub", "gigsberg", "vivid", "ticombo", "tixstock"];

/* ======================================================================
 * POST /api/secondary/queries
 *   Create a new secondary query.
 *   Body: { eventUrl, eventName?, eventDate?, orderNo?, section?,
 *           minSeats?, maxPrice?, salePrice?, saleSite?, description? }
 * ====================================================================== */
router.post("/queries", requireAuth, async (req, res) => {
  const {
    eventUrl,
    eventName,
    eventDate,
    eventCountry,
    orderNo,
    section,
    minSeats,
    maxPrice,
    salePrice,
    saleCurrency,
    saleSite,
    description,
  } = req.body;

  if (!eventUrl) {
    return res.status(400).json({ error: "eventUrl is required" });
  }

  // Detect which site this URL belongs to
  const detectedSite = detectSecondarySite(eventUrl, req.body.site);
  const isViagogo = detectedSite === "viagogo";
  const isStubHub = detectedSite === "stubhub";
  const isGigsberg = detectedSite === "gigsberg";
  const isVivid = detectedSite === "vivid";
  const isTicombo = detectedSite === "ticombo";
  const isTixstock = detectedSite === "tixstock";
  const trimmedOrderNo = (orderNo || "").trim();

  // Extract Gigsberg event ID from URL (show-251478 → 251478)
  let gigsbergEventId = null;
  if (isGigsberg) {
    const idMatch = eventUrl.match(/show-(\d+)/);
    gigsbergEventId = idMatch ? parseInt(idMatch[1], 10) : null;
  }

  try {
    // ── If orderNo is provided, check for existing query ──
    if (trimmedOrderNo) {
      const existing = await prisma.secondaryQuery.findFirst({
        where: { orderNo: trimmedOrderNo },
        orderBy: { updatedAt: "desc" },
      });

      if (existing) {
        // Update the existing query with the new site's URL and section, resetting old site state
        const updateData = {
          eventName: eventName || existing.eventName,
          eventDate: eventDate || existing.eventDate,
          eventCountry: eventCountry ? (eventCountry || "").toUpperCase() : existing.eventCountry,
          minSeats: minSeats ? (parseInt(minSeats, 10) || 1) : existing.minSeats,
          maxPrice: maxPrice ? Math.round(parseFloat(maxPrice) * 100) : existing.maxPrice,
          salePrice: salePrice ? Math.round(parseFloat(salePrice) * 100) : existing.salePrice,
          saleCurrency: saleCurrency || existing.saleCurrency || "EUR",
          saleSite: saleSite || existing.saleSite,
          description: description ? description : existing.description,
          isActive: true,
          status: "FINDING",
        };

        if (isTixstock) {
          updateData.tixstockEventUrl = eventUrl;
          updateData.tixstockEventId = extractTixstockEventId(eventUrl);
          updateData.tixstockSection = section || null;
          updateData.tixstockPrice = null;
          updateData.tixstockCurrency = null;
          updateData.tixstockFoundSection = null;
          updateData.tixstockPlacesCount = null;
          updateData.tixstockTotalPlacesCount = null;
          updateData.tixstockError = null;
        } else if (isTicombo) {
          updateData.ticomboEventUrl = sanitizeTicomboEventUrl(eventUrl);
          updateData.ticomboSection = section || null;
          updateData.ticomboPrice = null;
          updateData.ticomboCurrency = null;
          updateData.ticomboFoundSection = null;
          updateData.ticomboPlacesCount = null;
          updateData.ticomboTotalPlacesCount = null;
          updateData.ticomboError = null;
        } else if (isVivid) {
          updateData.vividEventUrl = eventUrl;
          updateData.vividSection = section || null;
          updateData.vividPrice = null;
          updateData.vividCurrency = null;
          updateData.vividFoundSection = null;
          updateData.vividPlacesCount = null;
          updateData.vividTotalPlacesCount = null;
          updateData.vividError = null;
        } else if (isGigsberg) {
          updateData.gigsbergEventUrl = eventUrl;
          updateData.gigsbergSection = section || null;
          if (gigsbergEventId) updateData.gigsbergEventId = gigsbergEventId;
          updateData.gigsbergPrice = null;
          updateData.gigsbergCurrency = null;
          updateData.gigsbergFoundSection = null;
          updateData.gigsbergPlacesCount = null;
          updateData.gigsbergTotalPlacesCount = null;
          updateData.gigsbergError = null;
        } else if (isStubHub) {
          updateData.stubhubEventUrl = eventUrl;
          updateData.stubhubSection = section || null;
          updateData.stubhubPrice = null;
          updateData.stubhubCurrency = null;
          updateData.stubhubFoundSection = null;
          updateData.stubhubPlacesCount = null;
          updateData.stubhubTotalPlacesCount = null;
          updateData.stubhubError = null;
        } else {
          // Viagogo (default)
          updateData.eventUrl = eventUrl;
          updateData.section = section || null;
          updateData.viagogoPrice = null;
          updateData.viagogoCurrency = null;
          updateData.viagogoFoundSection = null;
          updateData.viagogoPlacesCount = null;
          updateData.viagogoTotalPlacesCount = null;
          updateData.viagogoError = null;
        }

        const updated = await prisma.secondaryQuery.update({
          where: { id: existing.id },
          data: updateData,
        });

        const siteKey = isTixstock ? "tixstock" : (isTicombo ? "ticombo" : (isVivid ? "vivid" : (isGigsberg ? "gigsberg" : (isStubHub ? "stubhub" : "viagogo"))));
        console.log(
          `[secondary/queries] Overwrote query ${existing.id.slice(0, 8)} — updated ${siteKey} URL/section for orderNo=${trimmedOrderNo}`
        );

        // Run check asynchronously
        runSecondaryQuery(updated, siteKey).catch((err) =>
          console.error(`[secondary/queries] Auto-run error for ${siteKey}:`, err.message)
        );

        return res.status(200).json(updated);
      }
    }

    // ── No existing query — create new ──
    const createData = {
      eventName: eventName || null,
      eventDate: eventDate || null,
      eventCountry: eventCountry ? eventCountry.toUpperCase() : null,
      orderNo: trimmedOrderNo,
      minSeats: parseInt(minSeats) || 1,
      maxPrice: maxPrice ? Math.round(parseFloat(maxPrice) * 100) : null,
      salePrice: salePrice ? Math.round(parseFloat(salePrice) * 100) : null,
      saleCurrency: saleCurrency || "EUR",
      saleSite: saleSite || null,
      description: description || null,
    };

    if (isTixstock) {
      createData.eventUrl = "";  // Viagogo URL empty
      createData.section = null;
      createData.tixstockEventUrl = eventUrl;
      createData.tixstockEventId = extractTixstockEventId(eventUrl);
      createData.tixstockSection = section || null;
    } else if (isTicombo) {
      createData.eventUrl = "";  // Viagogo URL empty
      createData.section = null;
      createData.ticomboEventUrl = sanitizeTicomboEventUrl(eventUrl);
      createData.ticomboSection = section || null;
    } else if (isVivid) {
      createData.eventUrl = "";  // Viagogo URL empty
      createData.section = null;
      createData.vividEventUrl = eventUrl;
      createData.vividSection = section || null;
    } else if (isGigsberg) {
      createData.eventUrl = "";  // Viagogo URL empty
      createData.section = null;
      createData.gigsbergEventUrl = eventUrl;
      createData.gigsbergSection = section || null;
      if (gigsbergEventId) createData.gigsbergEventId = gigsbergEventId;
    } else if (isStubHub) {
      createData.eventUrl = "";  // Viagogo URL empty
      createData.section = null;
      createData.stubhubEventUrl = eventUrl;
      createData.stubhubSection = section || null;
    } else {
      createData.eventUrl = eventUrl;
      createData.section = section || null;
    }

    const query = await prisma.secondaryQuery.create({ data: createData });

    const siteLabel = isTicombo ? "Ticombo" : (isVivid ? "Vivid" : (isGigsberg ? "Gigsberg" : (isStubHub ? "StubHub" : "Viagogo")));
    console.log(
      `[secondary/queries] Created query ${query.id.slice(0, 8)} (${siteLabel}) for orderNo=${trimmedOrderNo}`
    );

    res.status(201).json(query);
  } catch (err) {
    console.error("[secondary/queries] Create/Update error:", err.message);
    res.status(500).json({ error: "Failed to create/update query" });
  }
});

/* ======================================================================
 * PATCH /api/secondary/queries/:id/stop
 *   Stop a secondary query.
 * ====================================================================== */
router.patch("/queries/:id/stop", requireAuth, async (req, res) => {
  try {
    const query = await prisma.secondaryQuery.update({
      where: { id: req.params.id },
      data: { status: "STOPPED", isActive: false },
    });
    res.json(query);
  } catch (err) {
    console.error("[secondary/queries] Stop error:", err.message);
    res.status(500).json({ error: "Failed to stop query" });
  }
});

/* ======================================================================
 * PATCH /api/secondary/queries/:id/resume
 *   Resume a stopped secondary query.
 * ====================================================================== */
router.patch("/queries/:id/resume", requireAuth, async (req, res) => {
  try {
    const query = await prisma.secondaryQuery.update({
      where: { id: req.params.id },
      data: { status: "FINDING", isActive: true },
    });
    res.json(query);
  } catch (err) {
    console.error("[secondary/queries] Resume error:", err.message);
    res.status(500).json({ error: "Failed to resume query" });
  }
});

/* ======================================================================
 * DELETE /api/secondary/queries/:id
 *   Delete a secondary query and its check results.
 * ====================================================================== */
router.delete("/queries/:id", requireAuth, async (req, res) => {
  try {
    await prisma.secondaryQuery.delete({
      where: { id: req.params.id },
    });
    res.json({ ok: true });
  } catch (err) {
    console.error("[secondary/queries] Delete error:", err.message);
    res.status(500).json({ error: "Failed to delete query" });
  }
});

/* ======================================================================
 * POST /api/secondary/auto-expire & /api/secondary/queries/auto-expire
 *   Stop secondary queries whose event date has passed.
 *   Queries with null, empty, or unparseable eventDate are safely skipped.
 * ====================================================================== */
async function handleSecondaryAutoExpire(_req, res) {
  try {
    const activeQueries = await prisma.secondaryQuery.findMany({
      where: {
        status: { in: ["FINDING", "FOUND", "ERROR"] },
        isActive: true,
      },
      select: {
        id: true,
        eventDate: true,
      },
    });

    const now = new Date();
    const expiredIds = [];

    for (const q of activeQueries) {
      if (!q.eventDate) continue;

      if (isDateExpired(q.eventDate, now)) {
        expiredIds.push(q.id);
      }
    }

    let expiredCount = 0;
    if (expiredIds.length > 0) {
      const result = await prisma.secondaryQuery.updateMany({
        where: { id: { in: expiredIds } },
        data: { status: "STOPPED", isActive: false },
      });
      expiredCount = result.count;

      if (expiredCount > 0) {
        console.log(`[secondary-auto-expire] ${expiredCount} queries stopped (event date passed)`);
      }
    }

    res.json({ expired: expiredCount });
  } catch (err) {
    console.error("[secondary-auto-expire] Error:", err.message);
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
}

router.post("/auto-expire", requireAuth, handleSecondaryAutoExpire);
router.post("/queries/auto-expire", requireAuth, handleSecondaryAutoExpire);
/* ======================================================================
 * PATCH /api/secondary/queries/:id
 *   Update a secondary query fields.
 *   Body: { priority?, section?, minSeats?, maxPrice?, salePrice?,
 *           saleSite?, orderNo?, description? }
 * ====================================================================== */
router.patch("/queries/:id", requireAuth, async (req, res) => {
  const {
    priority, section, minSeats, maxPrice, salePrice, saleCurrency,
    saleSite, orderNo, description, telegramNotify,
    stubhubSection, stubhubEventUrl,
    gigsbergSection, gigsbergEventUrl,
    vividSection, vividEventUrl,
    ticomboSection, ticomboEventUrl,
  } = req.body;

  const updateData = {};

  if (priority !== undefined) {
    const p = parseInt(priority, 10);
    if (!isNaN(p) && p >= 0 && p <= 10) updateData.priority = p;
  }
  if (telegramNotify !== undefined) updateData.telegramNotify = !!telegramNotify;
  if (section !== undefined) updateData.section = section || null;
  if (stubhubSection !== undefined) updateData.stubhubSection = stubhubSection || null;
  if (stubhubEventUrl !== undefined) updateData.stubhubEventUrl = stubhubEventUrl || "";
  if (gigsbergSection !== undefined) updateData.gigsbergSection = gigsbergSection || null;
  if (gigsbergEventUrl !== undefined) updateData.gigsbergEventUrl = gigsbergEventUrl || "";
  if (vividSection !== undefined) updateData.vividSection = vividSection || null;
  if (vividEventUrl !== undefined) updateData.vividEventUrl = vividEventUrl || "";
  if (ticomboSection !== undefined) updateData.ticomboSection = ticomboSection || null;
  if (ticomboEventUrl !== undefined) updateData.ticomboEventUrl = sanitizeTicomboEventUrl(ticomboEventUrl) || "";
  if (minSeats !== undefined) {
    const ms = parseInt(minSeats, 10);
    if (!isNaN(ms) && ms >= 1) updateData.minSeats = ms;
  }
  if (maxPrice !== undefined) {
    updateData.maxPrice = maxPrice ? Math.round(parseFloat(maxPrice) * 100) : null;
  }
  if (salePrice !== undefined) {
    updateData.salePrice = salePrice ? Math.round(parseFloat(salePrice) * 100) : null;
  }
  if (saleCurrency !== undefined) updateData.saleCurrency = saleCurrency || "EUR";
  if (saleSite !== undefined) updateData.saleSite = saleSite || null;
  if (orderNo !== undefined) updateData.orderNo = orderNo || "";
  if (description !== undefined) updateData.description = description || null;

  if (Object.keys(updateData).length === 0) {
    return res.status(400).json({ error: "No valid fields to update" });
  }

  try {
    const query = await prisma.secondaryQuery.update({
      where: { id: req.params.id },
      data: updateData,
    });
    res.json(query);
  } catch (err) {
    console.error("[secondary/queries] Update error:", err.message);
    res.status(500).json({ error: "Failed to update query" });
  }
});

/* ======================================================================
 * PATCH /api/secondary/queries/:id/purchase
 *   Mark a secondary query as purchased.
 * ====================================================================== */
router.patch("/queries/:id/purchase", requireAuth, async (req, res) => {
  try {
    const query = await prisma.secondaryQuery.update({
      where: { id: req.params.id },
      data: { status: "PURCHASED", isActive: false },
    });
    res.json(query);
  } catch (err) {
    console.error("[secondary/queries] Purchase error:", err.message);
    res.status(500).json({ error: "Failed to mark as purchased" });
  }
});

/* ======================================================================
 * GET /api/secondary/queries/:id/logs?filter=significant|found|all&site=...
 *   Fetch check result logs for a secondary query.
 * ====================================================================== */
router.get("/queries/:id/logs", async (req, res) => {
  try {
    const filter = req.query.filter;
    const site = req.query.site || null;

    const where = { queryId: req.params.id };

    if (site) where.site = site;

    if (filter === "significant") {
      where.OR = [
        { status: "FOUND" },
        { status: "ERROR" },
        { priceExceeded: true },
      ];
    } else if (filter === "found") {
      where.status = "FOUND";
    }

    const logs = await prisma.secondaryCheckResult.findMany({
      where,
      orderBy: { checkedAt: "desc" },
      take: 150,
    });
    res.json(logs);
  } catch (err) {
    console.error("[secondary/queries] Logs error:", err.message);
    res.status(500).json({ error: "Failed to fetch logs" });
  }
});

/* ======================================================================
 * GET /api/secondary/queries/:id/trend?range=24h|7d|all&type=total|section&site=...
 *   Aggregated ticket count trends for secondary queries.
 *   type=total  → uses totalPlacesCount
 *   type=section → uses placesCount
 * ====================================================================== */
router.get("/queries/:id/trend", async (req, res) => {
  try {
    const queryId = req.params.id;
    const range = req.query.range || "24h";
    const type = req.query.type || "total";
    const site = req.query.site || null;

    // Choose which column to aggregate
    const column = type === "section" ? "placesCount" : "totalPlacesCount";

    // Build site filter
    const siteFilter = site
      ? `AND "site" = '${site.replace(/'/g, "''")}'`
      : "";

    let data = [];
    if (type === "price") {
      if (range === "24h") {
        data = await prisma.$queryRawUnsafe(`
          SELECT
            DATE_TRUNC('hour', "checkedAt") AS "bucket",
            MIN("foundPrice") AS "price"
          FROM "SecondaryCheckResult"
          WHERE "queryId" = $1
            AND "checkedAt" >= NOW() - INTERVAL '24 hours'
            AND "foundPrice" IS NOT NULL
            AND "foundPrice" > 0
            ${siteFilter}
          GROUP BY DATE_TRUNC('hour', "checkedAt")
          ORDER BY "bucket" ASC;
        `, queryId);
      } else if (range === "7d") {
        data = await prisma.$queryRawUnsafe(`
          SELECT
            DATE_TRUNC('day', "checkedAt") + (FLOOR(EXTRACT(hour FROM "checkedAt") / 6) * 6) * INTERVAL '1 hour' AS "bucket",
            MIN("foundPrice") AS "price"
          FROM "SecondaryCheckResult"
          WHERE "queryId" = $1
            AND "checkedAt" >= NOW() - INTERVAL '7 days'
            AND "foundPrice" IS NOT NULL
            AND "foundPrice" > 0
            ${siteFilter}
          GROUP BY
            DATE_TRUNC('day', "checkedAt") + (FLOOR(EXTRACT(hour FROM "checkedAt") / 6) * 6) * INTERVAL '1 hour'
          ORDER BY "bucket" ASC;
        `, queryId);
      } else {
        data = await prisma.$queryRawUnsafe(`
          SELECT
            DATE_TRUNC('day', "checkedAt") AS "bucket",
            MIN("foundPrice") AS "price"
          FROM "SecondaryCheckResult"
          WHERE "queryId" = $1
            AND "foundPrice" IS NOT NULL
            AND "foundPrice" > 0
            ${siteFilter}
          GROUP BY DATE_TRUNC('day', "checkedAt")
          ORDER BY "bucket" ASC;
        `, queryId);
      }

      const formatted = data.map((row) => ({
        bucket: row.bucket,
        price: row.price !== null ? Number(row.price) / 100 : null,
        count: row.price !== null ? Number(row.price) / 100 : null,
      }));

      return res.json(formatted);
    }

    if (range === "24h") {
      data = await prisma.$queryRawUnsafe(`
        SELECT
          DATE_TRUNC('hour', "checkedAt") AS "bucket",
          MAX("${column}") AS "count"
        FROM "SecondaryCheckResult"
        WHERE "queryId" = $1
          AND "checkedAt" >= NOW() - INTERVAL '24 hours'
          AND "${column}" IS NOT NULL
          ${siteFilter}
        GROUP BY DATE_TRUNC('hour', "checkedAt")
        ORDER BY "bucket" ASC;
      `, queryId);
    } else if (range === "7d") {
      data = await prisma.$queryRawUnsafe(`
        SELECT
          DATE_TRUNC('day', "checkedAt") + (FLOOR(EXTRACT(hour FROM "checkedAt") / 6) * 6) * INTERVAL '1 hour' AS "bucket",
          MAX("${column}") AS "count"
        FROM "SecondaryCheckResult"
        WHERE "queryId" = $1
          AND "checkedAt" >= NOW() - INTERVAL '7 days'
          AND "${column}" IS NOT NULL
          ${siteFilter}
        GROUP BY
          DATE_TRUNC('day', "checkedAt") + (FLOOR(EXTRACT(hour FROM "checkedAt") / 6) * 6) * INTERVAL '1 hour'
        ORDER BY "bucket" ASC;
      `, queryId);
    } else {
      data = await prisma.$queryRawUnsafe(`
        SELECT
          DATE_TRUNC('day', "checkedAt") AS "bucket",
          MAX("${column}") AS "count"
        FROM "SecondaryCheckResult"
        WHERE "queryId" = $1
          AND "${column}" IS NOT NULL
          ${siteFilter}
        GROUP BY DATE_TRUNC('day', "checkedAt")
        ORDER BY "bucket" ASC;
      `, queryId);
    }

    const formatted = data.map((row) => ({
      bucket: row.bucket,
      count: row.count !== null ? Number(row.count) : null,
    }));

    res.json(formatted);
  } catch (err) {
    console.error("[secondary/queries] Trend error:", err.message);
    res.status(500).json({ error: "Failed to fetch trend" });
  }
});

/* ======================================================================
 * GENERAL SEARCH — City Geocoding (Nominatim)
 * GET /api/secondary/general-search/geocode?q=munich
 * ====================================================================== */
router.get("/general-search/geocode", async (req, res) => {
  const q = (req.query.q || "").trim();

  if (!q || q.length < 3) {
    return res.status(400).json({
      error: "Query must be at least 3 characters",
    });
  }

  try {
    const cities = await geocodeCity(q, 5);
    res.json({ cities });
  } catch (err) {
    console.error("[general-search/geocode] Error:", err.message);
    res.status(500).json({ error: "Geocoding failed" });
  }
});

/* ======================================================================
 * GENERAL SEARCH — Viagogo Explore Events
 * GET /api/secondary/general-search/viagogo/explore?lat=48.13&lon=11.58&page=0&from=...&to=...
 * ====================================================================== */
router.get("/general-search/viagogo/explore", async (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lon = parseFloat(req.query.lon);
  const page = parseInt(req.query.page || "0", 10);
  const from = req.query.from ? parseInt(req.query.from, 10) : null;
  const to = req.query.to ? parseInt(req.query.to, 10) : null;

  if (isNaN(lat) || isNaN(lon)) {
    return res.status(400).json({
      error: "lat and lon are required numeric parameters",
    });
  }

  if (page < 0 || page > 2) {
    return res.status(400).json({
      error: "page must be between 0 and 2",
    });
  }

  try {
    const result = await fetchViagogoExploreEvents(lat, lon, page, from, to);
    res.json(result);
  } catch (err) {
    console.error("[general-search/viagogo/explore] Error:", err.message);
    res.status(500).json({ error: "Failed to fetch explore events" });
  }
});

/* ======================================================================
 * GENERAL SEARCH — Vivid Seats Explore Events
 * GET /api/secondary/general-search/vivid/explore?lat=48.14&lon=11.58&page=1&startDate=...&endDate=...
 * ====================================================================== */
router.get("/general-search/vivid/explore", async (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lon = parseFloat(req.query.lon);
  const page = parseInt(req.query.page || "1", 10);
  const startDate = req.query.startDate || null;
  const endDate = req.query.endDate || null;

  if (isNaN(lat) || isNaN(lon)) {
    return res.status(400).json({
      error: "lat and lon are required numeric parameters",
    });
  }

  if (page < 1 || page > 3) {
    return res.status(400).json({
      error: "page must be between 1 and 3",
    });
  }

  try {
    const result = await fetchVividExploreEvents(lat, lon, page, startDate, endDate);
    res.json(result);
  } catch (err) {
    console.error("[general-search/vivid/explore] Error:", err.message);
    res.status(500).json({ error: "Failed to fetch Vivid explore events" });
  }
});

/* ======================================================================
 * GENERAL SEARCH — StubHub Explore Event Groupings
 * GET /api/secondary/general-search/stubhub/explore?lat=48.14&lon=11.58&startIndex=0&eventStartDate=...&eventEndDate=...
 * ====================================================================== */
router.get("/general-search/stubhub/explore", async (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lon = parseFloat(req.query.lon);
  const startIndex = parseInt(req.query.startIndex || "0", 10);
  const eventStartDate = req.query.eventStartDate || null;
  const eventEndDate = req.query.eventEndDate || null;

  if (isNaN(lat) || isNaN(lon)) {
    return res.status(400).json({
      error: "lat and lon are required numeric parameters",
    });
  }

  try {
    const result = await fetchStubhubExploreEvents(
      lat,
      lon,
      startIndex,
      eventStartDate,
      eventEndDate
    );
    res.json(result);
  } catch (err) {
    console.error("[general-search/stubhub/explore] Error:", err.message);
    res.status(500).json({ error: "Failed to fetch StubHub explore events" });
  }
});

/* ======================================================================
 * GENERAL SEARCH — Ticombo Nearby Events
 * GET /api/secondary/general-search/ticombo/explore?lat=48.14&lon=11.58&startDate=...&endDate=...
 * ====================================================================== */
router.get("/general-search/ticombo/explore", async (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lon = parseFloat(req.query.lon);
  const startDate = req.query.startDate || null;
  const endDate = req.query.endDate || null;

  if (isNaN(lat) || isNaN(lon)) {
    return res.status(400).json({
      error: "lat and lon are required numeric parameters",
    });
  }

  try {
    const page = Math.max(0, parseInt(req.query.page, 10) || 0);
    const result = await fetchTicomboExploreEvents(lat, lon, startDate, endDate, page);
    res.json(result);
  } catch (err) {
    console.error("[general-search/ticombo/explore] Error:", err.message);
    res.status(500).json({ error: "Failed to fetch Ticombo nearby events" });
  }
});

/* ======================================================================
 * GENERAL SEARCH — TixStock Explore Events
 * GET /api/secondary/general-search/tixstock/explore?cityName=...&lat=...&lon=...&startDate=...&endDate=...&page=...
 * ====================================================================== */
router.get("/general-search/tixstock/explore", async (req, res) => {
  const cityName = req.query.cityName || req.query.city || null;
  const lat = req.query.lat ? parseFloat(req.query.lat) : null;
  const lon = req.query.lon ? parseFloat(req.query.lon) : null;
  const page = parseInt(req.query.page || "1", 10);
  const startDate = req.query.startDate || req.query.from || null;
  const endDate = req.query.endDate || req.query.to || null;

  try {
    const result = await fetchTixstockExploreEvents({ cityName, lat, lon, page, startDate, endDate });
    res.json(result);
  } catch (err) {
    console.error("[general-search/tixstock/explore] Error:", err.message);
    res.status(500).json({ error: "Failed to fetch TixStock explore events" });
  }
});

/* ──────────────────────────────────────────────────────────
 *  Gigsberg General Search  (Country → City → Events)
 * ────────────────────────────────────────────────────────── */

/**
 * GET /api/secondary/general-search/gigsberg/countries
 * Returns list of all Gigsberg countries (cached 1h)
 */
router.get("/general-search/gigsberg/countries", async (_req, res) => {
  try {
    const countries = await fetchGigsbergCountries();
    res.json({ countries });
  } catch (err) {
    console.error("[general-search/gigsberg/countries] Error:", err.message);
    res.status(500).json({ error: "Failed to fetch Gigsberg countries" });
  }
});

/**
 * GET /api/secondary/general-search/gigsberg/cities?countryId=637
 * Returns list of cities for a country
 */
router.get("/general-search/gigsberg/cities", async (req, res) => {
  try {
    const countryId = parseInt(req.query.countryId, 10);
    if (!countryId) {
      return res.status(400).json({ error: "countryId is required" });
    }
    const cities = await fetchGigsbergCities(countryId);
    res.json({ cities });
  } catch (err) {
    console.error("[general-search/gigsberg/cities] Error:", err.message);
    res.status(500).json({ error: "Failed to fetch Gigsberg cities" });
  }
});

/**
 * GET /api/secondary/general-search/gigsberg/explore?countryId=637&cityId=25064&fromDate=YYYY-MM-DD&toDate=YYYY-MM-DD&page=1
 * Searches events by country/city/date
 */
router.get("/general-search/gigsberg/explore", async (req, res) => {
  try {
    const countryId = parseInt(req.query.countryId, 10);
    if (!countryId) {
      return res.status(400).json({ error: "countryId is required" });
    }
    const cityId = req.query.cityId ? parseInt(req.query.cityId, 10) : null;
    const fromDate = req.query.fromDate || null;
    const toDate = req.query.toDate || null;
    const page = parseInt(req.query.page, 10) || 1;

    const result = await fetchGigsbergExploreEvents(
      countryId,
      cityId,
      fromDate,
      toDate,
      page
    );
    res.json(result);
  } catch (err) {
    console.error("[general-search/gigsberg/explore] Error:", err.message);
    res.status(500).json({ error: "Failed to fetch Gigsberg events" });
  }
});

export default router;
