import { Router } from "express";
import { requireAuth } from "../middleware/authMiddleware.js";
import {
  listListings,
  getListing,
  createListing,
  updateListing,
  deleteListing,
} from "../pricing/pricingListingService.js";

/* ======================================================================
 * /api/pricing-listings — İlan Fiyatlandırma CRUD (header-inputs.md §5.2–§5.6)
 *   Okuma açık; değiştiren işlemler diğer sayfalardaki gibi yönetici girişi ister.
 * ====================================================================== */
const router = Router();

function handleError(res, err, tag) {
  if (err.status === 400) return res.status(400).json({ error: err.message });
  console.error(`[pricing-listings] ${tag} error:`, err.message);
  return res.status(500).json({ error: "İlan işlemi sırasında beklenmeyen bir hata oluştu" });
}

// GET /api/pricing-listings?brooker=&eventType=&status=  → kart listesi (kategoriler gruplanmış)
router.get("/", async (req, res) => {
  try {
    const { brooker, eventType, status } = req.query;
    res.json(await listListings({ brooker, eventType, status }));
  } catch (err) {
    handleError(res, err, "list");
  }
});

// GET /api/pricing-listings/:listingId  → tek kart (düzenleme ön doldurması)
router.get("/:listingId", async (req, res) => {
  try {
    const listing = await getListing(req.params.listingId);
    if (!listing) return res.status(404).json({ error: "İlan bulunamadı" });
    res.json(listing);
  } catch (err) {
    handleError(res, err, "get");
  }
});

// POST /api/pricing-listings  → { success, listingId, count }
router.post("/", requireAuth, async (req, res) => {
  try {
    const result = await createListing(req.body || {});
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    handleError(res, err, "create");
  }
});

// PATCH /api/pricing-listings/:listingId  → { success, listingId }
router.patch("/:listingId", requireAuth, async (req, res) => {
  try {
    const result = await updateListing(req.params.listingId, req.body || {});
    if (!result) return res.status(404).json({ error: "İlan bulunamadı" });
    res.json({ success: true, ...result });
  } catch (err) {
    handleError(res, err, "update");
  }
});

// DELETE /api/pricing-listings/:listingId  → { success }
router.delete("/:listingId", requireAuth, async (req, res) => {
  try {
    const count = await deleteListing(req.params.listingId);
    if (!count) return res.status(404).json({ error: "İlan bulunamadı" });
    res.json({ success: true });
  } catch (err) {
    handleError(res, err, "delete");
  }
});

export default router;
