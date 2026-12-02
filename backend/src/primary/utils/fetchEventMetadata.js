import axios from "axios";
import { parseTicketmasterUrl } from "./parseTicketmasterUrl.js";
import { frHttp } from "./frProxyClient.js";
import { gotScraping } from "got-scraping";
import { getFansaleMetadata, setFansaleMetadata } from "./fansaleCache.js";
import { fansaleSnapshot } from "./fansaleService.js";
import { paylogicGet } from "./andreTelemetryProvider.js";
import { parseAndreUrl, isAndreIndirectId, resolveAndreSale } from "./andreShortLink.js";
import { getTmCookie } from "./tmCookieStore.js";
import { fetchSGCalendarEvents } from "./sgClient.js";
import { fetchFeverPlanState } from "./feverClient.js";


/**
 * Fetches the event page HTML and extracts structured metadata from LD+JSON.
 *
 * Called only during query creation — never by the scheduler.
 * Failure is non-fatal: returns nulls so query creation still succeeds.
 *
 * @param {string} eventUrl - Full Ticketmaster event URL
 * @returns {Promise<{ eventLocation: string|null, eventDate: string|null }>}
 */

export async function fetchEventMetadata(eventUrl, seanceId = null) {
  const empty = { eventLocation: null, eventDate: null };

  if (!eventUrl) return empty;

  // ── Fever (feverup.com) metadata fetching ────────────────
  if (eventUrl.includes("feverup.com")) {
    try {
      const parsed = parseTicketmasterUrl(eventUrl);
      const plan = await fetchFeverPlanState(parsed.eventId);
      if (plan.ok) {
        return {
          eventLocation: plan.eventLocation || null,
          eventDate: plan.eventDate || null,
          eventName: plan.eventName || null,
          priceCurrency: plan.priceCurrency || null,
        };
      }
    } catch (err) {
      console.warn(`[fetchEventMetadata] Failed to fetch Fever metadata: ${err.message}`);
    }
    return empty;
  }

  // ── Ticketmaster Singapore (SG) metadata fetching ──────────
  if (eventUrl.includes("ticketmaster.sg")) {
    try {
      const parsed = parseTicketmasterUrl(eventUrl);
      const targetSeanceId = seanceId ? String(seanceId) : (parsed.seanceId ? String(parsed.seanceId) : null);
      const cal = await fetchSGCalendarEvents(parsed.eventId);

      if (cal.ok && Array.isArray(cal.events) && cal.events.length > 0) {
        const matched =
          (targetSeanceId && cal.events.find((e) => String(e.id) === targetSeanceId)) ||
          cal.events.find((e) => !String(e.class || "").toLowerCase().includes("soldout")) ||
          cal.events[0];

        const venue = matched?.fieldName || cal.venueName || null;
        const eventLocation = venue ? `${venue} - Singapore` : "Singapore";
        const eventDate = matched?.clientDate
          ? String(matched.clientDate).split(" ")[0]
          : null;
        const eventName = matched?.title || cal.title || parsed.eventName || null;

        return { eventLocation, eventDate, eventName };
      }
    } catch (err) {
      console.warn(`[fetchEventMetadata] Failed to fetch SG metadata: ${err.message}`);
    }
    return empty;
  }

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
          // Tarayıcının sahibi Fansale scheduler process'idir (bkz. fansaleService.js)
          const snapshot = await fansaleSnapshot(eventId, eventUrl);
          const metadata = snapshot?.blocked ? null : snapshot?.metadata || null;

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

  // ── Eventim (DE / UK / SeeTickets) metadata fetching ───────
  if (
    eventUrl.includes("eventim.de") ||
    eventUrl.includes("eventim.co.uk") ||
    eventUrl.includes("seetickets.com")
  ) {
    try {
      const { getEventimTokens } = await import("./eventimTokenProvider.js");
      const tokens = await getEventimTokens(eventUrl);
      const metadata = tokens.metadata || {};
      return {
        eventLocation: metadata.eventLocation || null,
        eventDate: metadata.eventDate || null,
        eventName: metadata.eventName || null,
      };
    } catch (err) {
      console.warn(
        `[fetchEventMetadata] Failed to fetch Eventim metadata: ${err.message}`
      );
      return empty;
    }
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
      // Kısa link / etkinlik sayfası ise o anki satışı çöz (waiting-list satışı da etkinlik adını/tarihini verir)
      const andre = parseAndreUrl(eventUrl);
      let eventId = andre && !isAndreIndirectId(andre.eventId) ? andre.eventId : null;
      if (andre && isAndreIndirectId(andre.eventId)) {
        eventId = (await resolveAndreSale(andre.eventId)).saleId;
      }
      if (eventId) {
        // 1. Fetch JWT token from sales API
        const salesUrl = `https://shopping-api.protected.paylogic.com/sales/${eventId}`;
        const salesRes = await paylogicGet(salesUrl, { timeout: 10000 });
        const token = salesRes.data?.jwt_token;

        if (token) {
          // 2. Fetch storefront using the JWT Bearer token + fresh Akamai telemetry
          const metadataUrl = `https://shopping-api.protected.paylogic.com/storefront?sale=https://shopping-api.protected.paylogic.com/sales/${eventId}`;
          const res = await paylogicGet(metadataUrl, {
            timeout: 10000,
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });

          if (res.status === 200 && res.data) {
            const event = res.data._embedded?.["shop:event"];
            if (event) {
              const title =
                event.title?.en ||
                event.title?.nl ||
                Object.values(event.title || {}).find(Boolean) ||
                "Andre Rieu Event";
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
      const tmDeCookie = getTmCookie("DE");
      if (tmDeCookie) {
         headers["Cookie"] = tmDeCookie;
         headers["Referer"] = "https://www.ticketmaster.de/";
         headers["Origin"] = "https://www.ticketmaster.de";
      }
    } else if (eventUrl.includes("ticketmaster.es")) {
      const tmEsCookie = getTmCookie("ES");
      if (tmEsCookie) {
         headers["Cookie"] = tmEsCookie;
         headers["Referer"] = "https://www.ticketmaster.es/";
         headers["Origin"] = "https://www.ticketmaster.es";
      }
    } else if (eventUrl.includes("ticketmaster.nl")) {
      const tmNlCookie = getTmCookie("NL");
      if (tmNlCookie) {
         headers["Cookie"] = tmNlCookie;
         headers["Referer"] = "https://www.ticketmaster.nl/";
         headers["Origin"] = "https://www.ticketmaster.nl";
      }
    } else if (eventUrl.includes("ticketmaster.pl")) {
      const tmPlCookie = getTmCookie("PL");
      if (tmPlCookie) {
         headers["Cookie"] = tmPlCookie;
         headers["Referer"] = "https://www.ticketmaster.pl/";
         headers["Origin"] = "https://www.ticketmaster.pl";
      }
    } else if (eventUrl.includes("ticketmaster.be")) {
      const tmBeCookie = getTmCookie("BE");
      if (tmBeCookie) {
         headers["Cookie"] = tmBeCookie;
         headers["Referer"] = "https://www.ticketmaster.be/";
         headers["Origin"] = "https://www.ticketmaster.be";
      }
    } else if (eventUrl.includes("ticketmaster.se")) {
      const tmSeCookie = getTmCookie("SE");
      if (tmSeCookie) {
         headers["Cookie"] = tmSeCookie;
         headers["Referer"] = "https://www.ticketmaster.se/";
         headers["Origin"] = "https://www.ticketmaster.se";
      }
    } else if (eventUrl.includes("ticketmaster.ch")) {
      const tmChCookie = getTmCookie("CH");
      if (tmChCookie) {
         headers["Cookie"] = tmChCookie;
         headers["Referer"] = "https://www.ticketmaster.ch/";
         headers["Origin"] = "https://www.ticketmaster.ch";
      }
    } else if (eventUrl.includes("ticketmaster.at")) {
      const tmAtCookie = getTmCookie("AT");
      if (tmAtCookie) {
         headers["Cookie"] = tmAtCookie;
         headers["Referer"] = "https://www.ticketmaster.at/";
         headers["Origin"] = "https://www.ticketmaster.at";
      }
    } else if (eventUrl.includes("ticketmaster.dk")) {
      const tmDkCookie = getTmCookie("DK");
      if (tmDkCookie) {
         headers["Cookie"] = tmDkCookie;
         headers["Referer"] = "https://www.ticketmaster.dk/";
         headers["Origin"] = "https://www.ticketmaster.dk";
      }
    } else if (eventUrl.includes("ticketmaster.cz")) {
      const tmCzCookie = getTmCookie("CZ");
      if (tmCzCookie) {
         headers["Cookie"] = tmCzCookie;
         headers["Referer"] = "https://www.ticketmaster.cz/";
         headers["Origin"] = "https://www.ticketmaster.cz";
      }
    } else if (eventUrl.includes("ticketmaster.ae")) {
      const tmAeCookie = getTmCookie("AE");
      if (tmAeCookie) {
         headers["Cookie"] = tmAeCookie;
         headers["Referer"] = "https://www.ticketmaster.ae/";
         headers["Origin"] = "https://www.ticketmaster.ae";
      }
    } else if (eventUrl.includes("ticketmaster.fi")) {
      const tmFiCookie = getTmCookie("FI");
      if (tmFiCookie) {
         headers["Cookie"] = tmFiCookie;
         headers["Referer"] = "https://www.ticketmaster.fi/";
         headers["Origin"] = "https://www.ticketmaster.fi";
      }
    } else if (eventUrl.includes("ticketmaster.com.mx")) {
      const tmMxCookie = getTmCookie("MX");
      if (tmMxCookie) {
         headers["Cookie"] = tmMxCookie;
         headers["Referer"] = "https://www.ticketmaster.com.mx/";
         headers["Origin"] = "https://www.ticketmaster.com.mx";
      }
    } else if (eventUrl.includes("ticketmaster.com.au")) {
      const tmAuCookie = getTmCookie("AU");
      if (tmAuCookie) {
         headers["Cookie"] = tmAuCookie;
         headers["Referer"] = "https://www.ticketmaster.com.au/";
         headers["Origin"] = "https://www.ticketmaster.com.au";
      }
    } else if (eventUrl.includes("ticketmaster.co.uk")) {
      const tmUkCookie = getTmCookie("UK");
      if (tmUkCookie) {
         headers["Cookie"] = tmUkCookie;
         headers["Referer"] = "https://www.ticketmaster.co.uk/";
         headers["Origin"] = "https://www.ticketmaster.co.uk";
      }
    } else if (eventUrl.includes("ticketmaster.it")) {
      const tmItCookie = getTmCookie("IT");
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
        const metadataUrl = `https://www.ticketmaster.fr/api/manifestations/idmanif/${eventId}?responseGroup=ManifestationDetailDto&idTiers=78768&codlang=FR&userCountry=FR&codCoMod=WEB`;
        // FR Harvester proxy'si üzerinden (bkz. frProxyClient.js)
        const apiRes = await frHttp.get(metadataUrl, { eventUrl });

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

