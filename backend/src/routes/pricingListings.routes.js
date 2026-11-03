import { Router } from "express";
import { requirePricingUser, canModifyListing } from "../middleware/pricingAuth.js";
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
router.delete("/:listingId", requireOwner, async (req, res) => {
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
router.patch("/:listingId/stop", requireOwner, action(stopListing, "stop"));
router.patch("/:listingId/resume", requireOwner, action(resumeListing, "resume"));
router.patch("/:listingId/notify", requireOwner, action((id, body) => setTelegramNotify(id, body.telegramNotify), "notify"));

export default router;
