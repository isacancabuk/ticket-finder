import { Router } from "express";
import { requirePricingUser } from "../middleware/pricingAuth.js";
import { searchTixstockEvents } from "../eventPrep/tixstock/search.js";
import { fetchEventDetails } from "../eventPrep/tixstock/eventDetails.js";
import { getListingOptions } from "../eventPrep/tixstock/options.js";
import { findNearbyEvents } from "../eventPrep/nearbyEvents.js";
import { getMap } from "../eventPrep/maps.js";
import {
  listTemplates,
  getTemplate,
  createTemplate,
  saveTemplate,
  addTemplateEvent,
  removeTemplateEvent,
  copyTemplate,
  archiveTemplate,
  getTemplateValidation,
  getTemplateMap,
  listUnsoldSections,
} from "../eventPrep/templateService.js";
import { checkTemplate, applyTemplateChanges, useCandidateMap } from "../eventPrep/templateChanges.js";

/* ======================================================================
 * /api/event-prep — Etkinlik Hazırlık (docs/event-prep/backend.md)
 *   Giriş gerekir (admin ya da broker); yetki ayrımı yok.
 * ====================================================================== */
const router = Router();
router.use(requirePricingUser);

/** async handler + ortak hata cevabı (status'lu hatalar kullanıcıya, diğerleri 500) */
const handle = (tag, fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err.code === "P2002") return res.status(400).json({ error: "Aynı kayıt iki kez girilmiş (section / tarih)" });
    console.error(`[event-prep] ${tag} error:`, err.message);
    return res.status(500).json({ error: "Etkinlik hazırlık işlemi sırasında beklenmeyen bir hata oluştu" });
  }
};

// ── TixStock ───────────────────────────────────────────────────────────

router.get("/tixstock/search", handle("search", async (req) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 2) return { events: [] };
  return { events: await searchTixstockEvents(q) };
}));

router.get("/tixstock/options", handle("options", () => getListingOptions()));

/** Şablon oluşturmadan önce önizleme: detay + yakın tarih önerileri */
router.get("/tixstock/events/:eventId", handle("event-preview", async (req) => {
  const d = (await fetchEventDetails([req.params.eventId])).get(req.params.eventId);
  const nearby = await findNearbyEvents({ id: d.tixstockEventId, name: d.name, date: d.date, venueName: d.address })
    .catch((err) => {
      console.warn("[event-prep] yakın tarih araması başarısız:", err.message);
      return [];
    });
  return {
    event: {
      tixstockEventId: d.tixstockEventId, name: d.name, date: d.date, time: d.time, address: d.address,
      country: d.country, mapUrl: d.mapUrl, performers: d.performers, exchanges: d.exchanges,
      categories: d.categories.map((c) => ({ name: c.name, sectionCount: c.sections.length })),
    },
    nearby,
  };
}));

// ── Şablonlar ──────────────────────────────────────────────────────────

router.get("/templates", handle("list", (req) =>
  listTemplates({ status: req.query.status, broker: req.query.broker }).then((templates) => ({ templates }))));

router.post("/templates", handle("create", async (req, res) => {
  const t = await createTemplate(req.body || {});
  res.status(201).json(t);
}));

router.get("/templates/:id", handle("get", (req) => getTemplate(req.params.id)));
router.put("/templates/:id", handle("save", (req) => saveTemplate(req.params.id, req.body || {})));
/** Haritadan seçim: gömülecek SVG + şekil → section eşlemesi */
router.get("/templates/:id/map", handle("template-map", (req) =>
  getTemplateMap(req.params.id, { candidate: req.query.candidate === "1" })));
/** TixStock'taki son hali oku (şablon açılınca); şablonun kendisine dokunmaz */
router.post("/templates/:id/check-tixstock", handle("check", async (req) => {
  await checkTemplate(req.params.id);
  return getTemplate(req.params.id);
}));
/** "Değişiklikleri al" */
router.post("/templates/:id/apply-tixstock", handle("apply", (req) => applyTemplateChanges(req.params.id)));
/** Yeni (TixStock'taki) haritaya geç; eski harita kullanılmıyorsa silinir */
router.post("/templates/:id/use-candidate-map", handle("use-map", (req) => useCandidateMap(req.params.id)));
router.get("/templates/:id/validation", handle("validation", (req) => getTemplateValidation(req.params.id)));

router.post("/templates/:id/events", handle("add-event", (req) =>
  addTemplateEvent(req.params.id, String(req.body?.tixstockEventId || "").trim())));
router.delete("/templates/:id/events/:eventId", handle("remove-event", (req) =>
  removeTemplateEvent(req.params.id, req.params.eventId)));

router.post("/templates/:id/copy", handle("copy", async (req, res) => {
  const out = await copyTemplate(req.params.id, req.body || {});
  res.status(201).json(out);
}));
router.post("/templates/:id/archive", handle("archive", (req) => archiveTemplate(req.params.id)));

/** Bir mekanda satılmayacak işaretlenen section'lar (bilgi) */
router.get("/venues/unsold-sections", handle("unsold", (req) =>
  listUnsoldSections(String(req.query.venueName || "")).then((sections) => ({ sections }))));

// ── Harita ─────────────────────────────────────────────────────────────

router.get("/maps/:id", handle("map", async (req, res) => {
  const map = await getMap(req.params.id);
  if (!map) return res.status(404).json({ error: "Harita bulunamadı" });
  res.set({
    "Content-Type": map.mime,
    "Cache-Control": "private, max-age=31536000, immutable",
    ETag: `"${map.sha256}"`,
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    "X-Content-Type-Options": "nosniff",
  });
  res.send(Buffer.from(map.content));
}));

export default router;
