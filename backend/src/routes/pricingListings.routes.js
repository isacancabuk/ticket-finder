import { Router } from "express";
import { requirePricingUser, requirePricingAdmin, canModifyListing } from "../middleware/pricingAuth.js";
import {
  listListings,
  getListing,
  getListingOwner,
  createListing,
  updateListing,
  deleteListing,
  checkNow,
  stopListing,
  resumeListing,
  setTelegramNotify,
  listChecks,
  getHistory,
} from "../pricing/pricingListingService.js";

/* ======================================================================
 * /api/pricing-listings — İlan Fiyatlandırma (header-inputs.md §5.2–§5.6, backend-scheduler.md §12)
 *   Tüm endpoint'ler giriş ister (admin ya da broker). Broker yalnızca kendi ilanını değiştirir;
 *   ilanı başka broker'a yalnızca admin verebilir.
 * ====================================================================== */
const router = Router();

router.use(requirePricingUser);

function handleError(res, err, tag) {
  if (err.status === 400) return res.status(400).json({ error: err.message });
  console.error(`[pricing-listings] ${tag} error:`, err.message);
  return res.status(500).json({ error: "İlan işlemi sırasında beklenmeyen bir hata oluştu" });
}

/** :listingId'nin sahibi kontrolü; sahibi değilse 403, yoksa 404 */
async function requireOwner(req, res, next) {
  try {
    const owner = await getListingOwner(req.params.listingId);
    if (!owner) return res.status(404).json({ error: "İlan bulunamadı" });
    if (!canModifyListing(req.pricingUser, owner)) {
      return res.status(403).json({ error: "Bu ilanı yalnızca ilanın broker'ı ya da admin değiştirebilir" });
    }
    req.listingOwner = owner;
    next();
  } catch (err) {
    handleError(res, err, "owner");
  }
}

// GET /api/pricing-listings?brooker=&eventType=&status=  → kart listesi (status, sonra tarih sıralı)
router.get("/", async (req, res) => {
  try {
    const { brooker, eventType, status } = req.query;
    res.json(await listListings({ brooker, eventType, status }));
  } catch (err) {
    handleError(res, err, "list");
  }
});

// GET /api/pricing-listings/:listingId  → tek kart (modal, düzenleme ön doldurması, önerilen fiyat)
router.get("/:listingId", async (req, res) => {
  try {
    const listing = await getListing(req.params.listingId);
    if (!listing) return res.status(404).json({ error: "İlan bulunamadı" });
    res.json(listing);
  } catch (err) {
    handleError(res, err, "get");
  }
});

// GET /api/pricing-listings/:listingId/checks?site=  → modal'daki kontrol geçmişi (son 30 gün, en yeni önce)
router.get("/:listingId/checks", async (req, res) => {
  try {
    const checks = await listChecks(req.params.listingId, { site: req.query.site || null });
    if (!checks) return res.status(404).json({ error: "İlan bulunamadı" });
    res.json({ checks });
  } catch (err) {
    handleError(res, err, "checks");
  }
});

// GET /api/pricing-listings/:listingId/history  → modal grafikleri (category row × site serileri, bilet başı)
router.get("/:listingId/history", async (req, res) => {
  try {
    const history = await getHistory(req.params.listingId);
    if (!history) return res.status(404).json({ error: "İlan bulunamadı" });
    res.json(history);
  } catch (err) {
    handleError(res, err, "history");
  }
});

// POST /api/pricing-listings  → { success, listingId, count }; broker kendi adına oluşturur
router.post("/", async (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    if (req.pricingUser.role === "broker") body.brooker = req.pricingUser.name;
    const result = await createListing(body);
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    handleError(res, err, "create");
  }
});

// PATCH /api/pricing-listings/:listingId  → { success, listingId, recheck }
router.patch("/:listingId", requireOwner, async (req, res) => {
  try {
    const body = req.body || {};
    if (req.pricingUser.role === "broker" && "brooker" in body && body.brooker !== req.listingOwner.brooker) {
      return res.status(403).json({ error: "İlanı başka broker'a yalnızca admin verebilir" });
    }
    const result = await updateListing(req.params.listingId, body);
    if (!result) return res.status(404).json({ error: "İlan bulunamadı" });
    res.json({ success: true, ...result });
  } catch (err) {
    handleError(res, err, "update");
  }
});

// DELETE /api/pricing-listings/:listingId  → { success }
router.delete("/:listingId", requirePricingAdmin, requireOwner, async (req, res) => {
  try {
    const count = await deleteListing(req.params.listingId);
    if (!count) return res.status(404).json({ error: "İlan bulunamadı" });
    res.json({ success: true });
  } catch (err) {
    handleError(res, err, "delete");
  }
});

/** Aksiyon endpoint'leri (§12 Karar 4) */
function action(fn, tag) {
  return async (req, res) => {
    try {
      const result = await fn(req.params.listingId, req.body || {});
      if (!result) return res.status(404).json({ error: "İlan bulunamadı" });
      res.json({ success: true, ...result });
    } catch (err) {
      handleError(res, err, tag);
    }
  };
}

router.post("/:listingId/check-now", requireOwner, action(checkNow, "check-now"));
router.patch("/:listingId/stop", requirePricingAdmin, requireOwner, action(stopListing, "stop"));
router.patch("/:listingId/resume", requirePricingAdmin, requireOwner, action(resumeListing, "resume"));
router.patch("/:listingId/notify", requireOwner, action(setTelegramNotify, "notify"));

export default router;
