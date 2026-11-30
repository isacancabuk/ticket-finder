import { parseTicketmasterUrl } from "../utils/parseTicketmasterUrl.js";
import { fetchBEManifestSections } from "./fetchBEManifestSections.js";
import { fetchCHManifestSections } from "./fetchCHManifestSections.js";
import { fetchATManifestSections } from "./fetchATManifestSections.js";
import { fetchDKManifestSections } from "./fetchDKManifestSections.js";
import { fetchCZManifestSections } from "./fetchCZManifestSections.js";
import { fetchAEManifestSections } from "./fetchAEManifestSections.js";
import { fetchFIManifestSections } from "./fetchFIManifestSections.js";
import { fetchDEManifestSections } from "./fetchDEManifestSections.js";
import { fetchESManifestSections } from "./fetchESManifestSections.js";
import { fetchFIFAManifestSections } from "./fetchFIFAManifestSections.js";
import { fetchMXManifestSections } from "./fetchMXManifestSections.js";
import { fetchAUManifestSections } from "./fetchAUManifestSections.js";
import { fetchNLManifestSections } from "./fetchNLManifestSections.js";
import { fetchPLManifestSections } from "./fetchPLManifestSections.js";
import { fetchSEManifestSections } from "./fetchSEManifestSections.js";
import { fetchUKManifestSections } from "./fetchUKManifestSections.js";
import { fetchFRManifestSections } from "./fetchFRManifestSections.js";
import { fetchSGManifestSections } from "./fetchSGManifestSections.js";
import { fetchITManifestSections } from "./fetchITManifestSections.js";
import { fetchTicketOneManifestSections } from "./fetchTicketOneManifestSections.js";
import { fetchEventimManifestSections } from "./fetchEventimManifestSections.js";
import { fetchANDREManifestSections } from "./fetchANDREManifestSections.js";
import { fetchHUManifestSections } from "./fetchHUManifestSections.js";
import { fetchFansaleManifestSections } from "./fetchFansaleManifestSections.js";
import { fetchStDefranceManifestSections } from "./fetchStDefranceManifestSections.js";
import { fetchFeverManifestSections } from "./fetchFeverManifestSections.js";

const SUPPORTED_DOMAINS = [
  "DE", "ES", "UK", "NL", "PL", "BE", "SE", "CH", "AT", "DK", "CZ", "AE", "FI", "SG", "MX", "AU", "FR",
  "FIFA", "FIFA_SHOP", "IT", "ANDRE", "HU", "STDEFRANCE", "FEVER",
];

/**
 * Primary event URL → domain-specific manifest service.
 * Shared by GET /api/queries/manifest-sections and the listing-pricing wizard.
 *
 * @param {object} opts
 * @param {string} opts.url - Primary event URL (Ticketmaster, FIFA, TicketOne, ...)
 * @param {string} [opts.seanceId] - Ticketmaster FR séance id
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string, status?: number}>}
 *   `status` is set for client errors (400) so routes can map it directly.
 */
export async function fetchPrimaryManifestSections({ url, seanceId = null }) {
  let parsed;
  try {
    parsed = parseTicketmasterUrl(url);
  } catch (err) {
    return { success: false, status: 400, error: err.message };
  }

  if (!SUPPORTED_DOMAINS.includes(parsed.domain) && parsed.site !== "TICKETONE" && parsed.site !== "EVENTIM") {
    return {
      success: false,
      status: 400,
      error: `Manifest bölümleri yardımcısı yalnızca DE, ES, UK, NL, PL, BE, SE, CH, AT, DK, CZ, AE, FI, SG, MX, AU, FR, FIFA, FIFA_SHOP, IT, TICKETONE, ANDRE, HU, STDEFRANCE ve FEVER etki alanları için desteklenir, alınan: ${parsed.domain}`,
    };
  }

  const { domain, site, eventId } = parsed;

  if (domain === "FEVER" || site === "FEVER") return fetchFeverManifestSections({ eventId, eventUrl: url });

  if (site === "EVENTIM") return fetchEventimManifestSections({ eventId, eventUrl: url });
  if (domain === "DE") return fetchDEManifestSections({ eventId, domain: "de" });
  if (domain === "ES") return fetchESManifestSections({ eventId, domain: "es" });
  if (domain === "UK") return fetchUKManifestSections({ eventId });
  if (domain === "NL") return fetchNLManifestSections({ eventId, domain: "nl" });
  if (domain === "PL") return fetchPLManifestSections({ eventId, domain: "pl" });
  if (domain === "BE") return fetchBEManifestSections({ eventId, domain: "be" });
  if (domain === "SE") return fetchSEManifestSections({ eventId, domain: "se" });
  if (domain === "CH") return fetchCHManifestSections({ eventId, domain: "ch" });
  if (domain === "AT") return fetchATManifestSections({ eventId, domain: "at" });
  if (domain === "DK") return fetchDKManifestSections({ eventId, domain: "dk" });
  if (domain === "CZ") return fetchCZManifestSections({ eventId, domain: "cz" });
  if (domain === "AE") return fetchAEManifestSections({ eventId, domain: "ae" });
  if (domain === "FI") return fetchFIManifestSections({ eventId, domain: "fi" });
  if (domain === "MX") return fetchMXManifestSections({ eventId });
  if (domain === "AU") return fetchAUManifestSections({ eventId });
  if (domain === "FR") return fetchFRManifestSections({ eventId, seanceId, eventUrl: url });
  if (domain === "SG") {
    return fetchSGManifestSections({
      eventId,
      seanceId: seanceId || parsed.seanceId || null,
      eventUrl: url,
    });
  }
  if (domain === "FIFA" || domain === "FIFA_SHOP") {
    return fetchFIFAManifestSections({ eventId, variant: parsed.variant || "resale" });
  }
  if (domain === "IT" && site === "FANSALE") return fetchFansaleManifestSections({ eventId, eventUrl: url });
  if (domain === "IT" && site === "TICKETONE") return fetchTicketOneManifestSections({ eventId, eventUrl: url });
  if (domain === "IT") return fetchITManifestSections({ eventId, eventUrl: url });
  if (domain === "ANDRE") return fetchANDREManifestSections({ eventId });
  if (domain === "HU") return fetchHUManifestSections({ eventId });
  if (domain === "STDEFRANCE") return fetchStDefranceManifestSections({ eventId });

  return { success: false, status: 400, error: `Desteklenmeyen domain: ${domain}` };
}
