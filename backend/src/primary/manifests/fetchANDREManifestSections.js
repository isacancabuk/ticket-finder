import { normalizeError } from "../utils/normalizeError.js";
import { paylogicGet } from "../utils/andreTelemetryProvider.js";
import { sortManifestSections } from "../../shared/classifyManifestSection.js";

const PAYLOGIC_API = "https://shopping-api.protected.paylogic.com";

/**
 * Fetches the storefront manifest for a Paylogic event and extracts
 * section code + name pairs.
 *
 * @param {object} opts
 * @param {string} opts.eventId - 32-char hex UUID for the event sale
 * @returns {Promise<{success: boolean, sections?: Array<{code: string, name: string}>, error?: string}>}
 */
export async function fetchANDREManifestSections({ eventId }) {
  try {
    // 1. Retrieve the required JWT token from sales API
    const salesUrl = `${PAYLOGIC_API}/sales/${eventId}`;
    const salesRes = await paylogicGet(salesUrl, { timeout: 10000 });
    const token = salesRes.data?.jwt_token;
    if (!token) {
      return {
        success: false,
        error: "Failed to retrieve JWT token from sales API",
      };
    }

    // 2. Query the storefront using the JWT Bearer token + fresh Akamai telemetry
    const url = `${PAYLOGIC_API}/storefront?sale=${PAYLOGIC_API}/sales/${eventId}`;
    const res = await paylogicGet(url, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      timeout: 10000,
    });
    const data = res.data;

    if (!data || typeof data !== "object" || !data._embedded || !Array.isArray(data._embedded["shop:section"])) {
      return {
        success: false,
        error: "Manifest response missing expected shop:section list",
      };
    }

    // Extract code + name pairs
    const sections = data._embedded["shop:section"]
      .filter((s) => s.code && s.name)
      .map((s) => ({
        code: s.code.toUpperCase(),
        name: s.name,
      }));

    // Sort using semantic classification helper
    const sorted = sortManifestSections(sections);

    return { success: true, sections: sorted };
  } catch (err) {
    const normalized = normalizeError(err);
    return {
      success: false,
      error: `${normalized.category}: ${normalized.message}`,
    };
  }
}
