import express from "express";
import { requireAuth } from "../middleware/authMiddleware.js";
import prisma from "../prisma.js";
import { parseTicketmasterUrl } from "../primary/utils/parseTicketmasterUrl.js";
import { fetchEventMetadata } from "../primary/utils/fetchEventMetadata.js";
import { runQuery } from "../primary/services/runQuery.js";
import { fetchBEManifestSections } from "../primary/manifests/fetchBEManifestSections.js";
import { fetchCHManifestSections } from "../primary/manifests/fetchCHManifestSections.js";
import { fetchDEManifestSections } from "../primary/manifests/fetchDEManifestSections.js";
import { fetchESManifestSections } from "../primary/manifests/fetchESManifestSections.js";
import { fetchFIFAManifestSections } from "../primary/manifests/fetchFIFAManifestSections.js";
import { fetchMXManifestSections } from "../primary/manifests/fetchMXManifestSections.js";
import { fetchNLManifestSections } from "../primary/manifests/fetchNLManifestSections.js";
import { fetchPLManifestSections } from "../primary/manifests/fetchPLManifestSections.js";
import { fetchSEManifestSections } from "../primary/manifests/fetchSEManifestSections.js";
import { fetchUKManifestSections } from "../primary/manifests/fetchUKManifestSections.js";
import { fetchFRManifestSections } from "../primary/manifests/fetchFRManifestSections.js";
import { fetchITManifestSections } from "../primary/manifests/fetchITManifestSections.js";
import { fetchTicketOneManifestSections } from "../primary/manifests/fetchTicketOneManifestSections.js";
import { fetchANDREManifestSections } from "../primary/manifests/fetchANDREManifestSections.js";
import { fetchHUManifestSections } from "../primary/manifests/fetchHUManifestSections.js";
import { fetchFansaleManifestSections } from "../primary/manifests/fetchFansaleManifestSections.js";
import { fetchStDefranceManifestSections } from "../primary/manifests/fetchStDefranceManifestSections.js";
import { getFrHeaders } from "../primary/utils/frCookieHelper.js";
import { SUPPORTED_SALE_CURRENCIES } from "../primary/utils/currencyConfig.js";
import {
  normalizePricesToEUR,
  calculateProfitLoss,
} from "../primary/utils/enrichQueryResponse.js";

const router = express.Router();

function sanitizeQuery(q) {
  if (!q) return q;
  if (q.eventLocation && q.eventLocation.includes("||")) {
    return {
      ...q,
      eventLocation: q.eventLocation.split("||")[0]
    };
  }
  return q;
}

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
      !["DE", "ES", "UK", "NL", "PL", "BE", "SE", "CH", "MX", "FR", "FIFA", "FIFA_SHOP", "IT", "ANDRE", "HU", "STDEFRANCE"].includes(
        parsed.domain,
      ) && parsed.site !== "TICKETONE"
    ) {
      return res.status(400).json({
        error: `Manifest bölümleri yardımcısı yalnızca DE, ES, UK, NL, PL, BE, SE, CH, MX, FR, FIFA, FIFA_SHOP, IT, TICKETONE, ANDRE, HU ve STDEFRANCE etki alanları için desteklenir, alınan: ${parsed.domain}`,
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
    } else if (parsed.domain === "FIFA" || parsed.domain === "FIFA_SHOP") {
      result = await fetchFIFAManifestSections({
        eventId: parsed.eventId,
        variant: parsed.variant || "resale",
      });
    } else if (parsed.domain === "IT" && parsed.site === "FANSALE") {
      result = await fetchFansaleManifestSections({
        eventId: parsed.eventId,
        eventUrl: url,
      });
    } else if (parsed.domain === "IT" && parsed.site === "TICKETONE") {
      result = await fetchTicketOneManifestSections({
        eventId: parsed.eventId,
        eventUrl: url,
      });
    } else if (parsed.domain === "IT") {
      result = await fetchITManifestSections({
        eventId: parsed.eventId,
        eventUrl: url,
      });
    } else if (parsed.domain === "ANDRE") {
      result = await fetchANDREManifestSections({
        eventId: parsed.eventId,
      });
    } else if (parsed.domain === "HU") {
      result = await fetchHUManifestSections({
        eventId: parsed.eventId,
      });
    } else if (parsed.domain === "STDEFRANCE") {
      result = await fetchStDefranceManifestSections();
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

    // Use new liste-seance endpoint for standard manifestations (grille-tarifaire was deprecated → 404)
    const seancesUrl = parsed.isPack
      ? `https://www.ticketmaster.fr/api/grille-tarifaire/pack/idpack/${eventId}/${partnerId}?codLang=FR&codCoMod=WEB`
      : `https://www.ticketmaster.fr/api/liste-seance/manifestation/idmanif/${eventId}/idtier/${partnerId}?codLang=FR&codmodco=WEB`;
    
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
      // Normalize field names: new API uses idSeance/available/labels, old used idseanc/hasPlacesDispo/llgseanc
      const seances = rawSeances.map(s => ({
        idseanc: s.idSeance ?? s.idseanc,
        dateSeance: s.dateSeance,
        hasPlacesDispo: s.available ?? s.hasPlacesDispo,
        llgseanc: s.labels?.[0] ?? s.llgseanc,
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

      // Inject viagogoPrice from matching SecondaryQuery (by orderNo)
      let gogoPrice = q.gogoPrice;
      let secondaryPrices = null;
      if (q.orderNo) {
        try {
          const sec = await prisma.secondaryQuery.findFirst({
            where: { orderNo: q.orderNo, isActive: true },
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
            },
          });
          if (sec) {
            if (gogoPrice == null && sec.viagogoPrice != null) {
              gogoPrice = sec.viagogoPrice;
            }
            secondaryPrices = {
              viagogoPrice: sec.viagogoPrice,
              stubhubPrice: sec.stubhubPrice,
              gigsbergPrice: sec.gigsbergPrice,
              vividPrice: sec.vividPrice,
              ticomboPrice: sec.ticomboPrice,
              bestSite: sec.bestSite,
            };
          }
        } catch { /* ignore */ }
      }

      return {
        ...q,
        gogoPrice,
        secondaryPrices,
        salePriceInEUR,
        foundPriceInEUR,
        profitLoss,
        profitLossCurrency,
      };
    }),
  );

  res.json(enriched.map(sanitizeQuery));
});

// ── Create a new query (with inputs + parsing + metadata) ── 🔒 Protected ────
router.post("/", requireAuth, async (req, res) => {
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
    if (domain !== "FIFA" && domain !== "FIFA_SHOP" && domain !== "STDEFRANCE") {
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
          eventName: metadata.eventName || eventName,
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

      res.status(201).json(sanitizeQuery(query));
    } catch (err) {
      console.error("[POST /] prisma.query.create error:", err);
      res.status(500).json({ error: `Database error: ${err.message}` });
    }
  } catch (outerErr) {
    console.error("[POST /] outer error:", outerErr);
    res.status(500).json({ error: `Server error: ${outerErr.message}` });
  }
});

// ── Manuel run a query (trigger) ── 🔒 Protected ────
router.post("/:id/run", requireAuth, async (req, res) => {
  try {
    const updatedQuery = await runQuery(req.params.id);
    res.json(sanitizeQuery(updatedQuery));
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

// Stop a query — 🔒 Protected
router.patch("/:id/stop", requireAuth, async (req, res) => {
  try {
    const query = await prisma.query.update({
      where: { id: req.params.id },
      data: { status: "STOPPED" },
    });
    res.json(sanitizeQuery(query));
  } catch (err) {
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Sorgu bulunamadı" });
    }
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

// Resume a query — 🔒 Protected
router.patch("/:id/resume", requireAuth, async (req, res) => {
  try {
    const query = await prisma.query.update({
      where: { id: req.params.id },
      data: { status: "FINDING", lastErrorMessage: null },
    });
    res.json(sanitizeQuery(query));
  } catch (err) {
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Sorgu bulunamadı" });
    }
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

// Purchase a query — 🔒 Protected
router.patch("/:id/purchase", requireAuth, async (req, res) => {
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
    res.json(sanitizeQuery(query));
  } catch (err) {
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Sorgu bulunamadı" });
    }
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

// Edit a query — 🔒 Protected
router.patch("/:id", requireAuth, async (req, res) => {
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
      telegramNotify,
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

    // ── Accept telegramNotify (boolean toggle) ────
    if (telegramNotify !== undefined) {
      updateData.telegramNotify = !!telegramNotify;
    }

    // ── Update database ────
    const query = await prisma.query.update({
      where: { id: req.params.id },
      data: updateData,
    });

    res.json(sanitizeQuery(query));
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

// Delete a query (cascades to CheckResults via schema) — 🔒 Protected
router.delete("/:id", requireAuth, async (req, res) => {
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

// Get aggregated seating availability or price trends for a query
router.get("/:id/trend", async (req, res) => {
  try {
    const queryId = req.params.id;
    const range = req.query.range || "24h";
    const type = req.query.type || "places"; // "places" or "price"

    let data = [];
    if (type === "price") {
      if (range === "24h") {
        data = await prisma.$queryRaw`
          SELECT 
            DATE_TRUNC('hour', "checkedAt") AS "bucket",
            MIN("foundPrice") AS "price"
          FROM "CheckResult"
          WHERE "queryId" = ${queryId}
            AND "checkedAt" >= NOW() - INTERVAL '24 hours'
            AND "foundPrice" IS NOT NULL
            AND "foundPrice" > 0
          GROUP BY DATE_TRUNC('hour', "checkedAt")
          ORDER BY "bucket" ASC;
        `;
      } else if (range === "7d") {
        data = await prisma.$queryRaw`
          SELECT 
            DATE_TRUNC('day', "checkedAt") + (FLOOR(EXTRACT(hour FROM "checkedAt") / 6) * 6) * INTERVAL '1 hour' AS "bucket",
            MIN("foundPrice") AS "price"
          FROM "CheckResult"
          WHERE "queryId" = ${queryId}
            AND "checkedAt" >= NOW() - INTERVAL '7 days'
            AND "foundPrice" IS NOT NULL
            AND "foundPrice" > 0
          GROUP BY 
            DATE_TRUNC('day', "checkedAt") + (FLOOR(EXTRACT(hour FROM "checkedAt") / 6) * 6) * INTERVAL '1 hour'
          ORDER BY "bucket" ASC;
        `;
      } else {
        // "all" - group by day
        data = await prisma.$queryRaw`
          SELECT 
            DATE_TRUNC('day', "checkedAt") AS "bucket",
            MIN("foundPrice") AS "price"
          FROM "CheckResult"
          WHERE "queryId" = ${queryId}
            AND "foundPrice" IS NOT NULL
            AND "foundPrice" > 0
          GROUP BY DATE_TRUNC('day', "checkedAt")
          ORDER BY "bucket" ASC;
        `;
      }

      const formatted = data.map((row) => ({
        bucket: row.bucket,
        price: row.price !== null ? Number(row.price) / 100 : null,
        count: row.price !== null ? Number(row.price) / 100 : null,
      }));

      return res.json(formatted);
    }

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

// ── Auto-expire: stop queries whose event/seance date has passed ────

/**
 * Parses various date string formats into a Date object.
 * Supports:
 *   - ISO: "2026-06-11" or "2026-06-11T18:00:00"
 *   - Dot: "12.06.2026" or "12.06.2026 - 18:00"
 *   - FR séance: "Mer. 10 juin 2026 - 20h00", "Jeu. 12 juin 2026 - 21h00"
 *
 * Returns null if parsing fails or input is empty.
 */
const FR_MONTHS = {
  janvier: 0, février: 1, mars: 2, avril: 3, mai: 4, juin: 5,
  juillet: 6, août: 7, septembre: 8, octobre: 9, novembre: 10, décembre: 11,
  // Accented variants / common alternatives
  fevrier: 1, aout: 7, decembre: 11,
  // Turkish month names (seanceDate is stored in tr-TR locale)
  ocak: 0, şubat: 1, mart: 2, nisan: 3, mayıs: 4, haziran: 5,
  temmuz: 6, ağustos: 7, eylül: 8, ekim: 9, kasım: 10, aralık: 11,
};

function parseExpireDate(dateStr) {
  if (!dateStr || typeof dateStr !== "string") return null;
  const str = dateStr.trim();
  if (!str) return null;

  // 1) ISO: "2026-06-11" or "2026-06-11T18:00:00"
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    return new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
  }

  // 2) Dot format: "12.06.2026" or "12.06.2026 - 18:00"
  const dotMatch = str.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (dotMatch) {
    const [, day, month, year] = dotMatch;
    return new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
  }

  // 3) FR séance: "Mer. 10 juin 2026 - 20h00" or "10 juin 2026"
  //    Pattern: optional day-name + DD monthName YYYY (+ optional time)
  const frMatch = str.match(/(\d{1,2})\s+([a-züéûôşığçö\u0131]+)\s+(\d{4})/i);
  if (frMatch) {
    const [, dayStr, monthName, yearStr] = frMatch;
    const monthIdx = FR_MONTHS[monthName.toLowerCase()];
    if (monthIdx !== undefined) {
      return new Date(parseInt(yearStr), monthIdx, parseInt(dayStr));
    }
  }

  // 4) Generic fallback — try native Date constructor
  const fallback = new Date(str);
  if (!isNaN(fallback.getTime())) {
    return fallback;
  }

  return null;
}

router.post("/auto-expire", requireAuth, async (req, res) => {
  try {
    // Fetch all active queries that could be expired
    const activeQueries = await prisma.query.findMany({
      where: {
        status: { in: ["FINDING", "FOUND", "ERROR"] },
      },
      select: {
        id: true,
        eventDate: true,
        seanceDate: true,
      },
    });

    const now = new Date();
    // We consider an event "expired" if its date is strictly before today (start of day)
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const expiredIds = [];

    for (const q of activeQueries) {
      // Priority: seanceDate first, then eventDate
      const dateStr = q.seanceDate || q.eventDate;

      // Skip queries with no date at all — they should not be affected
      if (!dateStr) continue;

      const parsed = parseExpireDate(dateStr);
      if (!parsed) continue; // unparseable date — skip safely

      // Event is expired if its date is before today's start (00:00)
      if (parsed < todayStart) {
        expiredIds.push(q.id);
      }
    }

    // Bulk update all expired queries to STOPPED
    let expiredCount = 0;
    if (expiredIds.length > 0) {
      const result = await prisma.query.updateMany({
        where: { id: { in: expiredIds } },
        data: { status: "STOPPED" },
      });
      expiredCount = result.count;

      if (expiredCount > 0) {
        console.log(`[auto-expire] ${expiredCount} query stopped (event date passed)`);
      }
    }

    res.json({ expired: expiredCount });
  } catch (err) {
    console.error("[auto-expire] Error:", err.message);
    res.status(500).json({ error: "Dahili sunucu hatası" });
  }
});

export default router;
