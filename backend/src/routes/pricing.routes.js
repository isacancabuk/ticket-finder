import { Router } from "express";
import { fetchViagogoManifestSections } from "../secondary/manifest/fetchViagogoManifestSections.js";
import { fetchStubhubManifestSections } from "../secondary/manifest/fetchStubhubManifestSections.js";
import { fetchGigsbergManifestSections } from "../secondary/manifest/fetchGigsbergManifestSections.js";
import { fetchVividManifestSections } from "../secondary/manifest/fetchVividManifestSections.js";
import { fetchTicomboManifestSections } from "../secondary/manifest/fetchTicomboManifestSections.js";
import { fetchTixstockManifestSections } from "../secondary/manifest/fetchTixstockManifestSections.js";
import { fetchPrimaryManifestSections } from "../primary/manifests/fetchPrimaryManifestSections.js";
import { buildManifestTree } from "../pricing/buildManifestTree.js";

const router = Router();

/** Wizard platform key → manifest service (same services as the Secondary / Primary pickers) */
const MANIFEST_FETCHERS = {
  viagogo: ({ eventUrl }) => fetchViagogoManifestSections({ eventUrl }),
  stubhub: ({ eventUrl }) => fetchStubhubManifestSections({ eventUrl }),
  gigsberg: ({ eventUrl }) => fetchGigsbergManifestSections({ eventUrl }),
  vivid: ({ eventUrl }) => fetchVividManifestSections({ eventUrl }),
  ticombo: ({ eventUrl }) => fetchTicomboManifestSections({ eventUrl }),
  tixstock: ({ eventUrl, mapUrl }) => fetchTixstockManifestSections({ eventUrl, mapUrl }),
  ticketmaster: ({ eventUrl, seanceId }) => fetchPrimaryManifestSections({ url: eventUrl, seanceId }),
};

/* ======================================================================
 * GET /api/pricing/manifest?platform=...&eventUrl=...[&seanceId=...][&mapUrl=...]
 *   Category → section tree of one platform for the listing wizard (Step 4).
 *   Response: { platform, categories: [{ name, code, sections: [{ code, name }] }], loose: [...] }
 * ====================================================================== */
router.get("/manifest", async (req, res) => {
  const platform = String(req.query.platform || "").toLowerCase().trim();
  const eventUrl = String(req.query.eventUrl || "").trim();
  const seanceId = req.query.seanceId ? String(req.query.seanceId) : null;
  const mapUrl = req.query.mapUrl ? String(req.query.mapUrl) : undefined;

  const fetcher = MANIFEST_FETCHERS[platform];
  if (!fetcher) {
    return res.status(400).json({ error: `Bilinmeyen platform: ${platform || "(boş)"}` });
  }
  if (!eventUrl) {
    return res.status(400).json({ error: "eventUrl parametresi zorunludur" });
  }

  try {
    const result = await fetcher({ eventUrl, seanceId, mapUrl });
    if (!result?.success) {
      return res.status(result?.status || 502).json({ error: result?.error || "Manifest alınamadı" });
    }

    const tree = buildManifestTree(result.sections);
    res.json({ platform, ...tree });
  } catch (err) {
    console.error(`[pricing/manifest] ${platform} error:`, err.message);
    res.status(500).json({ error: "Manifest alınırken beklenmeyen bir hata oluştu" });
  }
});

export default router;
