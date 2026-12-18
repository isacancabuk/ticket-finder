import { Router } from "express";
import { requirePricingUser } from "../middleware/pricingAuth.js";
import { importEvents, listEvents, getEventListings } from "../myListings/myListingsService.js";

/* ======================================================================
 * /api/my-listings — My Listings (docs/my-listings/README.md)
 *   Giriş gerekir (admin ya da broker); yetki ayrımı yok.
 * ====================================================================== */
const router = Router();
router.use(requirePricingUser);

const handle = (tag, fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, code: err.code });
    console.error(`[my-listings] ${tag} error:`, err.message);
    return res.status(500).json({ error: "My Listings işlemi sırasında beklenmeyen bir hata oluştu" });
  }
};

router.get("/events", handle("events", async () => ({ events: await listEvents() })));
router.get("/events/:id", handle("event", (req) => getEventListings(req.params.id)));

/** Seçilen TixStock tarihlerindeki yayında olan ilanları içeri alır (TixStock'ta sadece okuma) */
router.post("/import", handle("import", async (req) => ({ events: await importEvents(req.body?.tixstockEventIds) })));

export default router;
