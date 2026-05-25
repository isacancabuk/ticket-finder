import express from "express";
import prisma from "../prisma.js";
import { parseTicketmasterUrl } from "../utils/parseTicketmasterUrl.js";
import { fetchEventMetadata } from "../utils/fetchEventMetadata.js";
import { runQuery } from "../services/runQuery.js";
import { fetchBEManifestSections } from "../manifests/fetchBEManifestSections.js";
import { fetchCHManifestSections } from "../manifests/fetchCHManifestSections.js";
import { fetchDEManifestSections } from "../manifests/fetchDEManifestSections.js";
import { fetchESManifestSections } from "../manifests/fetchESManifestSections.js";
import { fetchFIFAManifestSections } from "../manifests/fetchFIFAManifestSections.js";
import { fetchMXManifestSections } from "../manifests/fetchMXManifestSections.js";
import { fetchNLManifestSections } from "../manifests/fetchNLManifestSections.js";
import { fetchPLManifestSections } from "../manifests/fetchPLManifestSections.js";
import { fetchSEManifestSections } from "../manifests/fetchSEManifestSections.js";
import { fetchUKManifestSections } from "../manifests/fetchUKManifestSections.js";
import { fetchFRManifestSections } from "../manifests/fetchFRManifestSections.js";
import { getFrHeaders } from "../utils/frCookieHelper.js";
import { SUPPORTED_SALE_CURRENCIES } from "../utils/currencyConfig.js";
import {
  normalizePricesToEUR,
  calculateProfitLoss,
} from "../utils/enrichQueryResponse.js";

const router = express.Router();

// ── Manifest sections helper ────
router.get("/manifest-sections", async (req, res) => {
  try {
    const { url } = req.query;

    if (!url) {
      return res
        .status(400)
        .json({ error: "Gerekli sorgu parametresi eksik: url" });
    }

    let parsed;
    try {
      parsed = parseTicketmasterUrl(url);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    if (
      !["DE", "ES", "UK", "NL", "PL", "BE", "SE", "CH", "MX", "FR", "FIFA"].includes(
        parsed.domain,
      )
    ) {
      return res.status(400).json({
        error: `Manifest bölümleri yardımcısı yalnızca DE, ES, UK, NL, PL, BE, SE, CH, MX, FR ve FIFA etki alanları için desteklenir, alınan: ${parsed.domain}`,
      });
    }

    let result;
    if (parsed.domain === "DE") {
      result = await fetchDEManifestSections({
        eventId: parsed.eventId,
        domain: "de",
      });
    } else if (parsed.domain === "ES") {
      result = await fetchESManifestSections({
        eventId: parsed.eventId,
        domain: "es",
      });
    } else if (parsed.domain === "UK") {
      result = await fetchUKManifestSections({
        eventId: parsed.eventId,
      });
    } else if (parsed.domain === "NL") {
      result = await fetchNLManifestSections({
        eventId: parsed.eventId,
        domain: "nl",
      });
    } else if (parsed.domain === "PL") {
      result = await fetchPLManifestSections({
        eventId: parsed.eventId,
        domain: "pl",
      });
    } else if (parsed.domain === "BE") {
      result = await fetchBEManifestSections({
        eventId: parsed.eventId,
        domain: "be",
      });
    } else if (parsed.domain === "SE") {
      result = await fetchSEManifestSections({
        eventId: parsed.eventId,
        domain: "se",
      });
    } else if (parsed.domain === "CH") {
      result = await fetchCHManifestSections({
        eventId: parsed.eventId,
        domain: "ch",
      });
    } else if (parsed.domain === "MX") {
      result = await fetchMXManifestSections({
        eventId: parsed.eventId,
      });
    } else if (parsed.domain === "FR") {
      result = await fetchFRManifestSections({
        eventId: parsed.eventId,
        seanceId: req.query.seanceId,
        eventUrl: url,
      });
    } else if (parsed.domain === "FIFA") {
      result = await fetchFIFAManifestSections({
        eventId: parsed.eventId,
        variant: parsed.variant || "resale",
      });
    }

    if (!result.success) {
      return res.status(502).json({ error: result.error });
    }

    res.json({ sections: result.sections });
  } catch (err) {
    console.error("[manifest-sections] Unexpected error:", err.message);
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

// ── Séance list helper for Ticketmaster FR ────
router.get("/seances", async (req, res) => {
  try {
    const { url } = req.query;

    if (!url) {
      return res
        .status(400)
        .json({ error: "Gerekli sorgu parametresi eksik: url" });
    }

    let parsed;
    try {
      parsed = parseTicketmasterUrl(url);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    if (parsed.domain !== "FR") {
      return res.json({ seances: [] });
    }

    const eventId = parsed.eventId.toString();
    const partnerId = "78768";
    const dynamicHeaders = await getFrHeaders();
    const headersFR = {
      "User-Agent": dynamicHeaders.userAgent,
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
      Referer: "https://www.ticketmaster.fr/",
      Cookie: dynamicHeaders.cookieString,
    };

    const seancesUrl = parsed.isPack
      ? `https://www.ticketmaster.fr/api/grille-tarifaire/pack/idpack/${eventId}/${partnerId}?codLang=FR&codCoMod=WEB`
      : `https://www.ticketmaster.fr/api/grille-tarifaire/manifestation/idmanif/${eventId}/${partnerId}?codLang=FR&codCoMod=WEB&onlyFirstAvailableByDay=false&tokenRecaptchaGoogle=`;
    
    const axios = (await import("axios")).default;
    const response = await axios.get(seancesUrl, { headers: headersFR, timeout: 30000 });
    
    const isHtml = typeof response.data === "string" && response.data.trim().startsWith("<");
    if (isHtml || (response.status === 200 && !Array.isArray(response.data) && !parsed.isPack)) {
      const errorMsg = (typeof response.data === "string" && response.data.includes("queue-it"))
        ? "Ticketmaster FR kuyruk (Queue-it) korumasına takıldı. Lütfen backend/.env dosyasındaki TM_FR_COOKIE çerezini yenileyin."
        : "Ticketmaster FR bot korumasına takıldı veya çerez süresi doldu. Lütfen backend/.env dosyasındaki TM_FR_COOKIE çerezini yenileyin.";
      
      console.warn(`[seances] Request got blocked/redirected to queue page (isHtml=${isHtml})`);
      return res.status(502).json({ error: errorMsg });
    }
    
    let rawSeances = [];
    if (response.status === 200) {
      if (parsed.isPack) {
        rawSeances = response.data?.seances || [];
      } else if (Array.isArray(response.data)) {
        rawSeances = response.data;
      }
    }

    if (response.status === 200 && rawSeances.length > 0) {
      const seances = rawSeances.map(s => ({
        idseanc: s.idseanc,
        dateSeance: s.dateSeance,
        hasPlacesDispo: s.hasPlacesDispo,
        llgseanc: s.llgseanc,
      }));
      return res.json({ seances });
    }
    
    return res.status(502).json({ error: "Failed to fetch seances from Ticketmaster FR" });
  } catch (err) {
    console.error("[seances] Unexpected error:", err.message);
    
    const resData = err.response?.data;
    const isHtml = typeof resData === "string" && resData.trim().startsWith("<");
    if (isHtml || err.response?.status === 403 || err.response?.status === 502) {
      const containsQueueIt = typeof resData === "string" && resData.includes("queue-it");
      const errorMsg = containsQueueIt
        ? "Ticketmaster FR kuyruk (Queue-it) korumasına takıldı. Lütfen backend/.env dosyasındaki TM_FR_COOKIE çerezini yenileyin."
        : "Ticketmaster FR bot korumasına takıldı veya çerez süresi doldu. Lütfen backend/.env dosyasındaki TM_FR_COOKIE çerezini yenileyin.";
      return res.status(502).json({ error: errorMsg });
    }
    
    res.status(500).json({ error: `Dahili sunucu hatası: ${err.message}` });
  }
});

// ── Get all queries (with DB data + enriched data) ────
router.get("/", async (req, res) => {
  const queries = await prisma.query.findMany({
    orderBy: { createdAt: "desc" },
  });

  // Enrich queries with normalized prices and profit/loss
  const enriched = await Promise.all(
    queries.map(async (q) => {
      const { salePriceInEUR, foundPriceInEUR } = await normalizePricesToEUR(q);
      const { profitLoss, profitLossCurrency } = calculateProfitLoss(
        salePriceInEUR,
        foundPriceInEUR,
      );

      return {
        ...q,
        salePriceInEUR,
        foundPriceInEUR,
        profitLoss,
        profitLossCurrency,
      };
    }),
  );

  res.json(enriched);
});

// ── Create a new query (with inputs + parsing + metadata) ────
router.post("/", async (req, res) => {
  try {
    const {
      url,
      section,
      minSeats,
      maxPrice,
      salePrice,
      salePriceCurrency,
      gogoPrice,
      tixPrice,
      orderNo,
      saleSite,
      description,
      seanceId,
      seanceDate,
      priority,
    } = req.body;

    if (!url || !orderNo) {
      return res
        .status(400)
        .json({ error: "Gerekli alanlar eksik: url, orderNo" });
    }

    // Section: trim to null if empty (broad availability mode)
    const sectionValue = section?.trim() || null;

    // Validate minSeats if provided
    const seats = minSeats ? parseInt(minSeats, 10) : 1;
    if (isNaN(seats) || seats < 1) {
      return res.status(400).json({
        error: "Minimum koltuk sayısı pozitif bir tam sayı olmalıdır",
      });
    }

    // Validate maxPrice (input is in EUR, stored as cents, null = no limit)
    let maxPriceCents = null;
    if (maxPrice) {
      const price = parseInt(maxPrice, 10);
      if (isNaN(price) || price < 1) {
        return res.status(400).json({
          error:
            "Maksimum fiyat pozitif bir tam sayı olmalıdır (EUR cinsinden, örn. 200)",
        });
      }
      maxPriceCents = price * 100;
    }

    // Validate salePrice (optional, stored as cents)
    let salePriceCents = null;
    if (salePrice) {
      const price = parseInt(salePrice, 10);
      if (isNaN(price) || price < 1) {
        return res
          .status(400)
          .json({ error: "Satış fiyatı pozitif bir tam sayı olmalıdır" });
      }
      salePriceCents = price * 100;
    }

    // Validate gogoPrice (optional, stored as cents)
    let gogoPriceCents = null;
    if (gogoPrice) {
      const price = parseInt(gogoPrice, 10);
      if (isNaN(price) || price < 1) {
        return res
          .status(400)
          .json({ error: "GOGO fiyatı pozitif bir tam sayı olmalıdır" });
      }
      gogoPriceCents = price * 100;
    }

    // Validate tixPrice (optional, stored as cents)
    let tixPriceCents = null;
    if (tixPrice) {
      const price = parseInt(tixPrice, 10);
      if (isNaN(price) || price < 1) {
        return res
          .status(400)
          .json({ error: "Tix fiyatı pozitif bir tam sayı olmalıdır" });
      }
      tixPriceCents = price * 100;
    }

    // Validate salePriceCurrency (default EUR)
    const saleCurrency = salePriceCurrency?.toUpperCase() || "EUR";
    if (!SUPPORTED_SALE_CURRENCIES.includes(saleCurrency)) {
      return res.status(400).json({
        error: `Satış fiyatı para birimi şunlardan biri olmalıdır: ${SUPPORTED_SALE_CURRENCIES.join(", ")}`,
      });
    }

    // Validate priority (0-10, default 5)
    let priorityValue = 5;
    if (priority !== undefined && priority !== null && priority !== "") {
      const parsedPriority = parseInt(priority, 10);
      if (isNaN(parsedPriority) || parsedPriority < 0 || parsedPriority > 10) {
        return res.status(400).json({
          error: "Öncelik 0 ile 10 arasında bir tam sayı olmalıdır",
        });
      }
      priorityValue = parsedPriority;
    }

    // Parse the Ticketmaster URL
    let parsed;
    try {
      parsed = parseTicketmasterUrl(url);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const { site, domain, eventId, eventSlug, eventName, eventUrl } = parsed;

    // Fetch event metadata (skip for FIFA — requires special cookies, scheduler will populate later)
    let metadata = { eventLocation: null, eventDate: null };
    if (domain !== "FIFA") {
      metadata = await fetchEventMetadata(eventUrl);
    }

    // Pre-warm FR cache to fetch and cache Séance ID & Price Categories immediately
    if (domain === "FR") {
      fetchFRManifestSections({ eventId, seanceId, eventUrl }).catch((err) => {
        console.warn(`[POST /] FR Cache pre-warming failed for eventId ${eventId}:`, err.message);
      });
    }

    try {
      const query = await prisma.query.create({
        data: {
          domain,
          site,
          eventId,
          eventSlug,
          eventName,
          eventUrl,
          seanceId: seanceId?.toString() || null,
          seanceDate: seanceDate?.toString() || null,
          section: sectionValue,
          minSeats: seats,
          maxPrice: maxPriceCents,
          salePrice: salePriceCents,
          salePriceCurrency: saleCurrency,
          gogoPrice: gogoPriceCents,
          tixPrice: tixPriceCents,
          orderNo,
          saleSite: saleSite?.trim() || null,
          description: description?.trim() || null,
          eventLocation: metadata.eventLocation,
          eventDate: metadata.eventDate,
          priority: priorityValue,
        },
      });

      res.status(201).json(query);
    } catch (err) {
      console.error("[POST /] prisma.query.create error:", err);
      res.status(500).json({ error: `Database error: ${err.message}` });
    }
  } catch (outerErr) {
    console.error("[POST /] outer error:", outerErr);
    res.status(500).json({ error: `Server error: ${outerErr.message}` });
  }
});

// ── Manuel run a query (trigger) ────
router.post("/:id/run", async (req, res) => {
  try {
    const updatedQuery = await runQuery(req.params.id);
    res.json(updatedQuery);
  } catch (err) {
    if (err.message === "QUERY_NOT_FOUND") {
      return res.status(404).json({ error: "Sorgu bulunamadı" });
    }

    if (err.message === "QUERY_STOPPED") {
      return res.status(400).json({ error: "Sorgu durdurulmuş" });
    }

    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

// Stop a query
router.patch("/:id/stop", async (req, res) => {
  try {
    const query = await prisma.query.update({
      where: { id: req.params.id },
      data: { status: "STOPPED" },
    });
    res.json(query);
  } catch (err) {
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Sorgu bulunamadı" });
    }
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

// Resume a query
router.patch("/:id/resume", async (req, res) => {
  try {
    const query = await prisma.query.update({
      where: { id: req.params.id },
      data: { status: "FINDING", lastErrorMessage: null },
    });
    res.json(query);
  } catch (err) {
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Sorgu bulunamadı" });
    }
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

// Purchase a query
router.patch("/:id/purchase", async (req, res) => {
  try {
    const currentQuery = await prisma.query.findUnique({
      where: { id: req.params.id },
    });

    if (!currentQuery) {
      return res.status(404).json({ error: "Sorgu bulunamadı" });
    }

    const updateData = { status: "PURCHASED" };

    // Eğer bilet satın alınırken sistem koltukları kilitlediği için scraper "FINDING" durumuna
    // düştüyse ve foundPrice kaybolduysa, kâr hesaplayabilmek için son başarılı logdan fiyatı kurtaralım
    if (currentQuery.foundPrice == null) {
      const lastFoundLog = await prisma.checkResult.findFirst({
        where: {
          queryId: req.params.id,
          OR: [
            { status: "FOUND" },
            { priceExceeded: true, foundPrice: { not: null } },
          ],
        },
        orderBy: { checkedAt: "desc" },
      });

      if (lastFoundLog) {
        updateData.foundPrice = lastFoundLog.foundPrice;
        if (lastFoundLog.foundSection) {
          updateData.foundSection = lastFoundLog.foundSection;
        }
      }
    }

    const query = await prisma.query.update({
      where: { id: req.params.id },
      data: updateData,
    });
    res.json(query);
  } catch (err) {
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Sorgu bulunamadı" });
    }
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

// Edit a query
router.patch("/:id", async (req, res) => {
  try {
    const {
      section,
      minSeats,
      maxPrice,
      salePrice,
      salePriceCurrency,
      gogoPrice,
      tixPrice,
      orderNo,
      saleSite,
      description,
      seanceId,
      seanceDate,
      priority,
    } = req.body;

    const updateData = {};

    // ── Validate section ────
    // Trim whitespace, allow null for broad availability
    if (section !== undefined) {
      updateData.section = section?.trim() || null;
    }

    // ── Validate orderNo ────
    // Must not be empty or whitespace-only if provided
    if (orderNo !== undefined) {
      if (orderNo !== null && typeof orderNo === "string") {
        const trimmedOrderNo = orderNo.trim();
        if (!trimmedOrderNo) {
          return res.status(400).json({ error: "Sipariş numarası boş olamaz" });
        }
        updateData.orderNo = trimmedOrderNo;
      } else {
        updateData.orderNo = orderNo;
      }
    }

    // ── Validate minSeats ────
    // Must be >= 1 if provided, set to null if cleared
    if (minSeats !== undefined) {
      if (minSeats === null || minSeats === "") {
        updateData.minSeats = null;
      } else {
        const parsedMin = parseInt(minSeats, 10);
        if (isNaN(parsedMin) || parsedMin < 1) {
          return res.status(400).json({
            error: "Minimum koltuk sayısı 1'den büyük veya eşit olmalıdır",
          });
        }
        updateData.minSeats = parsedMin;
      }
    }

    // ── Validate maxPrice ────
    // Must be >= 1 if provided (in EUR), set to null if cleared
    if (maxPrice !== undefined) {
      if (maxPrice === null || maxPrice === "") {
        updateData.maxPrice = null;
      } else {
        const parsedMax = parseInt(maxPrice, 10);
        if (isNaN(parsedMax) || parsedMax < 1) {
          return res.status(400).json({
            error: "Fiyat 1'den büyük veya eşit olmalıdır",
          });
        }
        updateData.maxPrice = parsedMax * 100;
      }
    }

    // ── Validate salePrice ────
    // Must be >= 1 if provided (in EUR, stored as cents), set to null if cleared
    if (salePrice !== undefined) {
      if (salePrice === null || salePrice === "") {
        updateData.salePrice = null;
      } else {
        const parsedSale = parseInt(salePrice, 10);
        if (isNaN(parsedSale) || parsedSale < 1) {
          return res.status(400).json({
            error: "Fiyat 1'den büyük veya eşit olmalıdır",
          });
        }
        updateData.salePrice = parsedSale * 100;
      }
    }

    // ── Validate gogoPrice ────
    if (gogoPrice !== undefined) {
      if (gogoPrice === null || gogoPrice === "") {
        updateData.gogoPrice = null;
      } else {
        const parsedGogo = parseInt(gogoPrice, 10);
        if (isNaN(parsedGogo) || parsedGogo < 1) {
          return res.status(400).json({
            error: "GOGO Fiyatı 1'den büyük veya eşit olmalıdır",
          });
        }
        updateData.gogoPrice = parsedGogo * 100;
      }
    }

    // ── Validate tixPrice ────
    if (tixPrice !== undefined) {
      if (tixPrice === null || tixPrice === "") {
        updateData.tixPrice = null;
      } else {
        const parsedTix = parseInt(tixPrice, 10);
        if (isNaN(parsedTix) || parsedTix < 1) {
          return res.status(400).json({
            error: "Tix Fiyatı 1'den büyük veya eşit olmalıdır",
          });
        }
        updateData.tixPrice = parsedTix * 100;
      }
    }

    // ── Accept salePriceCurrency as-is (no validation needed) ────
    if (salePriceCurrency !== undefined) {
      updateData.salePriceCurrency = salePriceCurrency?.toUpperCase() || "EUR";
    }

    // ── Accept saleSite (optional resale platform, nullable) ────
    if (saleSite !== undefined) {
      updateData.saleSite = saleSite?.trim() || null;
    }

    // ── Accept description (free-text, nullable) ────
    if (description !== undefined) {
      updateData.description = description?.trim() || null;
    }

    if (seanceId !== undefined) {
      updateData.seanceId = seanceId?.toString() || null;
    }

    if (seanceDate !== undefined) {
      updateData.seanceDate = seanceDate?.toString() || null;
    }

    // ── Validate priority ────
    if (priority !== undefined) {
      if (priority === null || priority === "") {
        updateData.priority = 5; // reset to default
      } else {
        const parsedPriority = parseInt(priority, 10);
        if (isNaN(parsedPriority) || parsedPriority < 0 || parsedPriority > 10) {
          return res.status(400).json({
            error: "Öncelik 0 ile 10 arasında bir tam sayı olmalıdır",
          });
        }
        updateData.priority = parsedPriority;
      }
    }

    // ── Update database ────
    const query = await prisma.query.update({
      where: { id: req.params.id },
      data: updateData,
    });

    res.json(query);
  } catch (err) {
    // Handle query not found
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Sorgu bulunamadı" });
    }

    // Log unexpected errors
    console.error("[PATCH /:id] Unexpected error:", err.message);

    // Return 500 for database or other unexpected errors
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

// Delete a query (cascades to CheckResults via schema)
router.delete("/:id", async (req, res) => {
  try {
    await prisma.query.delete({
      where: { id: req.params.id },
    });
    res.json({ success: true });
  } catch (err) {
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Sorgu bulunamadı" });
    }
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

// Get logs (CheckResults) for a query
router.get("/:id/logs", async (req, res) => {
  try {
    const filter = req.query.filter;

    const where = { queryId: req.params.id };
    if (filter === "significant") {
      where.OR = [
        { status: "FOUND" },
        { status: "ERROR" },
        { priceExceeded: true },
      ];
    } else if (filter === "found") {
      where.status = "FOUND";
    }

    const logs = await prisma.checkResult.findMany({
      where,
      orderBy: { checkedAt: "desc" },
      take: 150,
    });
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

// Get aggregated seating availability trends for a query
router.get("/:id/trend", async (req, res) => {
  try {
    const queryId = req.params.id;
    const range = req.query.range || "24h";

    let data = [];
    if (range === "24h") {
      data = await prisma.$queryRaw`
        SELECT 
          DATE_TRUNC('hour', "checkedAt") AS "bucket",
          MAX("placesCount") AS "count"
        FROM "CheckResult"
        WHERE "queryId" = ${queryId}
          AND "checkedAt" >= NOW() - INTERVAL '24 hours'
          AND "placesCount" IS NOT NULL
        GROUP BY DATE_TRUNC('hour', "checkedAt")
        ORDER BY "bucket" ASC;
      `;
    } else if (range === "7d") {
      data = await prisma.$queryRaw`
        SELECT 
          DATE_TRUNC('day', "checkedAt") + (FLOOR(EXTRACT(hour FROM "checkedAt") / 6) * 6) * INTERVAL '1 hour' AS "bucket",
          MAX("placesCount") AS "count"
        FROM "CheckResult"
        WHERE "queryId" = ${queryId}
          AND "checkedAt" >= NOW() - INTERVAL '7 days'
          AND "placesCount" IS NOT NULL
        GROUP BY 
          DATE_TRUNC('day', "checkedAt") + (FLOOR(EXTRACT(hour FROM "checkedAt") / 6) * 6) * INTERVAL '1 hour'
        ORDER BY "bucket" ASC;
      `;
    } else {
      // "all" - group by day
      data = await prisma.$queryRaw`
        SELECT 
          DATE_TRUNC('day', "checkedAt") AS "bucket",
          MAX("placesCount") AS "count"
        FROM "CheckResult"
        WHERE "queryId" = ${queryId}
          AND "placesCount" IS NOT NULL
        GROUP BY DATE_TRUNC('day', "checkedAt")
        ORDER BY "bucket" ASC;
      `;
    }

    // Map database results to safe JSON values
    const formatted = data.map((row) => ({
      bucket: row.bucket,
      count: row.count !== null ? Number(row.count) : null,
    }));

    res.json(formatted);
  } catch (err) {
    console.error("[query.routes] Failed to load trend metrics:", err.message);
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

export default router;
