import axios from "axios";
import { parseTicketmasterUrl } from "./parseTicketmasterUrl.js";
import { gotScraping } from "got-scraping";
import { getFansaleMetadata, setFansaleMetadata } from "./fansaleCache.js";
import { getFansaleBrowserPage } from "./fansaleBrowserProvider.js";


/**
 * Fetches the event page HTML and extracts structured metadata from LD+JSON.
 *
 * Called only during query creation — never by the scheduler.
 * Failure is non-fatal: returns nulls so query creation still succeeds.
 *
 * @param {string} eventUrl - Full Ticketmaster event URL
 * @returns {Promise<{ eventLocation: string|null, eventDate: string|null }>}
 */

export async function fetchEventMetadata(eventUrl) {
  const empty = { eventLocation: null, eventDate: null };

  if (!eventUrl) return empty;

  // ── Fansale metadata fetching (browser-based, real Chrome profile) ────
  if (eventUrl.includes("fansale.it")) {
    try {
      let eventId = null;
      try {
        const parsed = parseTicketmasterUrl(eventUrl);
        eventId = parsed.eventId;
      } catch {
        const segments = new URL(eventUrl).pathname.split("/").filter(Boolean);
        eventId = segments[segments.length - 1];
      }

      if (eventId) {
        const cached = getFansaleMetadata(eventId);
        if (cached) {
          console.log(`[fetchEventMetadata] 🎯 Found cached Fansale metadata for eventId ${eventId}`);
          return cached;
        }

        // Use browser to navigate to event page and extract dataLayer metadata
        console.log(`[fetchEventMetadata] Metadata cache miss for eventId ${eventId}. Fetching via browser...`);
        try {
          const page = await getFansaleBrowserPage();
          await page.goto(eventUrl, { waitUntil: "networkidle2", timeout: 30000 });
          await new Promise((r) => setTimeout(r, 3000));

          const metadata = await page.evaluate(() => {
            const dl = window.dataLayer || [];
            const meta = dl.find((item) => item.event === "pageMeta" || item.event_venue_name);
            if (meta) {
              const venue = meta.event_venue_name || null;
              const city = meta.event_city_name || null;
              const location = venue && city ? `${venue} - ${city}` : (venue || city || null);
              return {
                eventName: meta.event_name || null,
                eventLocation: location,
                eventDate: meta.event_date || null,
              };
            }
            return null;
          });

          if (metadata) {
            setFansaleMetadata(eventId, metadata);
            console.log(`[fetchEventMetadata] ✅ Extracted Fansale metadata via browser:`, metadata);
            return metadata;
          }
        } catch (fetchErr) {
          console.warn(`[fetchEventMetadata] Browser metadata fetch failed: ${fetchErr.message}`);
        }

        // Fallback: extract basic metadata from URL slug
        try {
          const parsed = parseTicketmasterUrl(eventUrl);
          if (parsed.eventName) {
            const metadata = {
              eventName: parsed.eventName,
              eventLocation: null,
              eventDate: null,
            };
            setFansaleMetadata(eventId, metadata);
            return metadata;
          }
        } catch {}
      }
    } catch (err) {
      console.warn(`[fetchEventMetadata] Failed to fetch Fansale metadata: ${err.message}`);
    }
    return empty;
  }

  // ── TicketOne (Eventim IT) metadata fetching ───────────────
  if (eventUrl.includes("ticketone.it")) {
    try {
      const { getTicketOneTokens } = await import("./ticketoneTokenProvider.js");
      const tokens = await getTicketOneTokens(eventUrl);
      const metadata = tokens.metadata || {};
      return {
        eventLocation: metadata.eventLocation || null,
        eventDate: metadata.eventDate || null,
        eventName: metadata.eventName || null,
      };
    } catch (err) {
      console.warn(
        `[fetchEventMetadata] Failed to fetch TicketOne metadata: ${err.message}`
      );
      return empty;
    }
  }

  // ── Andre Rieu (Paylogic) metadata fetching ───────────────
  if (eventUrl.includes("andrerieu.com")) {
    try {
      const match = eventUrl.match(/andrerieu.com\/([a-f0-9]{32})/i);
      const eventId = match ? match[1] : null;
      if (eventId) {
        // 1. Fetch JWT token from sales API
        const salesUrl = `https://shopping-api.protected.paylogic.com/sales/${eventId}`;
        const salesRes = await axios.get(salesUrl, {
          timeout: 10000,
          headers: {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
            Accept: "application/json, text/plain, */*",
          },
        });
        const token = salesRes.data?.jwt_token;

        if (token) {
          // 2. Fetch storefront using the JWT Bearer token
          const metadataUrl = `https://shopping-api.protected.paylogic.com/storefront?sale=https://shopping-api.protected.paylogic.com/sales/${eventId}`;
          const res = await axios.get(metadataUrl, {
            timeout: 10000,
            headers: {
              "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
              Accept: "application/json, text/plain, */*",
              Authorization: `Bearer ${token}`,
            },
          });

          if (res.status === 200 && res.data) {
            const event = res.data._embedded?.["shop:event"];
            if (event) {
              const title = event.title?.en || event.title?.nl || "Andre Rieu Event";
              const locationName = event.location?.name || "";
              const city = event.location?.city || "";
              const country = event.location?.country || "";
              const locationParts = [locationName, city, country].filter(Boolean);
              const eventLocation = locationParts.join(" - ") || null;

              let eventDate = null;
              if (event.event_start) {
                eventDate = event.event_start.split("T")[0];
              }

              return { eventLocation, eventDate, eventName: title };
            }
          }
        }
      }
    } catch (err) {
      console.warn(`[fetchEventMetadata] Failed to fetch Andre Rieu metadata: ${err.message}`);
    }
  }
  // ── Funcode (Hungary) metadata fetching ───────────────────
  if (eventUrl.includes("funcode.hu")) {
    try {
      const hungaryCookie = process.env.HUNGARY_COOKIE || "";
      const res = await gotScraping({
        url: eventUrl,
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
          Referer: "https://ln.funcode.hu/",
          Cookie: hungaryCookie,
        },
        timeout: { request: 15000 },
      });

      const html = typeof res.body === "string" ? res.body : "";
      const match = html.match(/data-page="([^"]+)"/);
      if (match) {
        const unescaped = match[1]
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&#039;/g, "'")
          .replace(/&#x27;/g, "'");

        const parsed = JSON.parse(unescaped);
        const props = parsed.props || {};
        const eventName = props.event?.name || null;
        const eventDate = props.event?.start_date || props.event?.start_datetime?.split(" ")[0] || null;
        
        const venueName = props.venue?.name || "";
        const venueCity = props.venue?.city?.name || props.venue?.city || "";
        const eventLocation = [venueName, venueCity].filter(Boolean).join(" - ") || null;

        return { eventLocation, eventDate, eventName };
      }
    } catch (err) {
      console.warn(`[fetchEventMetadata] Failed to fetch Funcode metadata: ${err.message}`);
    }
    return empty;
  }

  try {
    const headers = {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      Accept: "text/html,application/xhtml+xml",
    };

    if (eventUrl.includes("ticketmaster.de")) {
      const tmDeCookie = process.env.TM_DE_COOKIE || "";
      if (tmDeCookie) {
         headers["Cookie"] = tmDeCookie;
         headers["Referer"] = "https://www.ticketmaster.de/";
         headers["Origin"] = "https://www.ticketmaster.de";
      }
    } else if (eventUrl.includes("ticketmaster.es")) {
      const tmEsCookie = process.env.TM_ES_COOKIE || "";
      if (tmEsCookie) {
         headers["Cookie"] = tmEsCookie;
         headers["Referer"] = "https://www.ticketmaster.es/";
         headers["Origin"] = "https://www.ticketmaster.es";
      }
    } else if (eventUrl.includes("ticketmaster.nl")) {
      const tmNlCookie = process.env.TM_NL_COOKIE || "";
      if (tmNlCookie) {
         headers["Cookie"] = tmNlCookie;
         headers["Referer"] = "https://www.ticketmaster.nl/";
         headers["Origin"] = "https://www.ticketmaster.nl";
      }
    } else if (eventUrl.includes("ticketmaster.pl")) {
      const tmPlCookie = process.env.TM_PL_COOKIE || "";
      if (tmPlCookie) {
         headers["Cookie"] = tmPlCookie;
         headers["Referer"] = "https://www.ticketmaster.pl/";
         headers["Origin"] = "https://www.ticketmaster.pl";
      }
    } else if (eventUrl.includes("ticketmaster.be")) {
      const tmBeCookie = process.env.TM_BE_COOKIE || "";
      if (tmBeCookie) {
         headers["Cookie"] = tmBeCookie;
         headers["Referer"] = "https://www.ticketmaster.be/";
         headers["Origin"] = "https://www.ticketmaster.be";
      }
    } else if (eventUrl.includes("ticketmaster.se")) {
      const tmSeCookie = process.env.TM_SE_COOKIE || "";
      if (tmSeCookie) {
         headers["Cookie"] = tmSeCookie;
         headers["Referer"] = "https://www.ticketmaster.se/";
         headers["Origin"] = "https://www.ticketmaster.se";
      }
    } else if (eventUrl.includes("ticketmaster.ch")) {
      const tmChCookie = process.env.TM_CH_COOKIE || "";
      if (tmChCookie) {
         headers["Cookie"] = tmChCookie;
         headers["Referer"] = "https://www.ticketmaster.ch/";
         headers["Origin"] = "https://www.ticketmaster.ch";
      }
    } else if (eventUrl.includes("ticketmaster.com.mx")) {
      const tmMxCookie = process.env.TM_MX_COOKIE || "";
      if (tmMxCookie) {
         headers["Cookie"] = tmMxCookie;
         headers["Referer"] = "https://www.ticketmaster.com.mx/";
         headers["Origin"] = "https://www.ticketmaster.com.mx";
      }
    } else if (eventUrl.includes("ticketmaster.co.uk")) {
      const tmUkCookie = process.env.TM_UK_COOKIE || "";
      if (tmUkCookie) {
         headers["Cookie"] = tmUkCookie;
         headers["Referer"] = "https://www.ticketmaster.co.uk/";
         headers["Origin"] = "https://www.ticketmaster.co.uk";
      }
    } else if (eventUrl.includes("ticketmaster.fr")) {
      const tmFrCookie = process.env.TM_FR_COOKIE || "";
      if (tmFrCookie) {
         headers["Cookie"] = tmFrCookie;
         headers["Referer"] = "https://www.ticketmaster.fr/";
         headers["Origin"] = "https://www.ticketmaster.fr";
      }
    } else if (eventUrl.includes("ticketmaster.it")) {
      const tmItCookie = process.env.TM_IT_COOKIE || "";
      if (tmItCookie) {
         headers["Cookie"] = tmItCookie;
         headers["Referer"] = "https://www.ticketmaster.it/";
         headers["Origin"] = "https://www.ticketmaster.it";
      }
    }

    if (eventUrl.includes("ticketmaster.fr")) {
      // Special handling for FR: fetch metadata via API rather than page HTML
      let eventId = null;
      try {
        const parsed = parseTicketmasterUrl(eventUrl);
        eventId = parsed.eventId;
      } catch {
        const match = eventUrl.match(/\/idmanif\/(\d+)/) || eventUrl.match(/\/idmanif=(\d+)/);
        if (match) {
          eventId = match[1];
        }
      }

      if (eventId && /^\d+$/.test(eventId)) {
        headers["Accept"] = "application/json, text/plain, */*";
        const metadataUrl = `https://www.ticketmaster.fr/api/manifestations/idmanif/${eventId}?responseGroup=ManifestationDetailDto&idTiers=78768&codlang=FR&userCountry=FR&codCoMod=WEB`;
        const apiRes = await axios.get(metadataUrl, {
          timeout: 5000,
          headers,
        });

        if (apiRes.status === 200 && apiRes.data) {
          const locationName = apiRes.data.location || null;
          const ville = apiRes.data.ville || null;
          const eventLocation = locationName && ville ? `${locationName} - ${ville}` : (locationName || ville || null);

          let eventDate = null;
          if (apiRes.data.startDate) {
            eventDate = apiRes.data.startDate.split("T")[0];
          }

          return { eventLocation, eventDate };
        }
      }
      return empty;
    }

    const res = await axios.get(eventUrl, {
      timeout: 5000,
      headers,
      // We only need the HTML text, don't parse as JSON
      responseType: "text",
    });

    const html = typeof res.data === "string" ? res.data : "";

    // Extract all LD+JSON script blocks
    const ldJsonRegex =
      /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;

    let match;
    while ((match = ldJsonRegex.exec(html)) !== null) {
      try {
        const json = JSON.parse(match[1]);

        // Look for an object whose @type contains "Event"
        // Covers MusicEvent, SportsEvent, Event, etc.
        const type = json["@type"] || "";
        if (!type.toLowerCase().includes("event")) continue;

        // Extract location — prefer addressLocality, fallback to location.name
        let eventLocation = null;
        if (json.location) {
          const addr = json.location.address;
          if (addr?.addressLocality) {
            eventLocation = addr.addressLocality;
          } else if (json.location.name) {
            eventLocation = json.location.name;
          }
        }

        // Extract date — take only the date portion of startDate
        let eventDate = null;
        if (json.startDate) {
          // "2026-06-11T18:00:00" → "2026-06-11"
          eventDate = json.startDate.split("T")[0];
        }

        // Extract pageExperience if present in next.js state/html to handle staticMap check
        let pageExperience = "ismAvailable";
        const peMatch = html.match(/"pageExperience"\s*:\s*"([^"]+)"/);
        if (peMatch) {
          pageExperience = peMatch[1];
        }

        const finalLocation = eventLocation ? `${eventLocation}||${pageExperience}` : `||${pageExperience}`;
        return { eventLocation: finalLocation, eventDate };
      } catch {
        // JSON parse failed for this block — try next one
        continue;
      }
    }

    // No matching LD+JSON found
    return empty;
  } catch (err) {
    // Only log if it's a structural error or 5xx, ignore 401/403 anti-bot walls
    const status = err.response?.status;
    if (status !== 401 && status !== 403) {
      console.warn(
        `[fetchEventMetadata] Failed to fetch metadata from ${eventUrl}: ${err.message}`
      );
    }
    return empty;
  }
}

