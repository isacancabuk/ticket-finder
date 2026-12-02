import { parseAndreUrl } from "./andreShortLink.js";

/**
 * Parses a Ticketmaster event URL and extracts domain, eventId, eventSlug, and eventName.
 *
 * @param {string} url - Full Ticketmaster event URL
 * @returns {{ site: "TICKETMASTER", domain: "DE"|"UK"|"ES"|"NL"|"PL", eventId: string, eventSlug: string|null, eventName: string|null, eventUrl: string }}
 * @throws {Error} If the URL is invalid, unsupported, or missing a numeric event ID
 */

export function parseTicketmasterUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid URL format");
  }

  // Normalize hostname: strip "www."
  const hostname = parsed.hostname.replace(/^www\./, "");
  let isPack = false;

  // ── Fever (feverup.com) URL handling ─────────────────────────
  // Patterns:
  //   https://feverup.com/m/830101
  //   https://feverup.com/m/830101?session_ids=613698116,...
  if (hostname === "feverup.com" || hostname.endsWith(".feverup.com")) {
    const segments = parsed.pathname.split("/").filter(Boolean);
    const mIdx = segments.indexOf("m");
    const eventId = mIdx !== -1 && mIdx + 1 < segments.length ? segments[mIdx + 1] : null;
    if (!eventId || !/^\d+$/.test(eventId)) {
      throw new Error(
        `Invalid Fever URL: expected /m/{numericPlanId}, got pathname "${parsed.pathname}"`,
      );
    }

    return {
      site: "FEVER",
      domain: "FEVER",
      eventId,
      eventSlug: null,
      eventName: "Fever Event",
      eventUrl: `https://feverup.com/m/${eventId}`,
    };
  }

  // ── Eventim DE & Eventim UK URL handling ─────────────────────
  // Patterns:
  //   eventim.de/event/{slug}-{numericEventId}/
  //   eventim.de/noapp/event/{slug}-{numericEventId}/?affiliate=...
  //   eventim.co.uk/event/{slug}-{numericEventId}/
  //   eventim.co.uk/noapp/event/{slug}-{numericEventId}/?affiliate=...
  //   tickets.eventim.co.uk/event/{artist}/{venue}/{numericEventId}
  //   seetickets.com/event/{artist}/{venue}/{numericEventId}
  if (
    hostname === "tickets.eventim.co.uk" ||
    hostname === "seetickets.com" ||
    hostname.endsWith(".seetickets.com")
  ) {
    const segments = parsed.pathname.split("/").filter(Boolean);
    const eventIdx = segments.indexOf("event");
    let eventId = null;
    let eventSlug = null;

    if (eventIdx !== -1) {
      const afterEvent = segments.slice(eventIdx + 1);
      for (let i = afterEvent.length - 1; i >= 0; i--) {
        if (/^\d{5,}$/.test(afterEvent[i])) {
          eventId = afterEvent[i];
          break;
        }
      }
      if (afterEvent.length > 0 && !/^\d+$/.test(afterEvent[0])) {
        eventSlug = afterEvent[0];
      }
    }

    if (!eventId || !/^\d+$/.test(eventId)) {
      throw new Error(
        "Invalid SeeTickets / Eventim UK Event ID: expected /event/{artist}/{venue}/{numericId} URL",
      );
    }

    let eventName = null;
    if (eventSlug) {
      eventName = decodeURIComponent(eventSlug)
        .replace(/-/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim();
    }

    return {
      site: "EVENTIM",
      domain: "UK",
      eventId,
      eventSlug,
      eventName: eventName || "Eventim UK Event",
      eventUrl: url,
    };
  }

  const isEventimDe = hostname === "eventim.de" || hostname.endsWith(".eventim.de");
  const isEventimUk = hostname === "eventim.co.uk" || hostname.endsWith(".eventim.co.uk");
  if (isEventimDe || isEventimUk) {
    const segments = parsed.pathname.split("/").filter(Boolean);
    const eventIdx = segments.indexOf("event");
    let eventId = null;
    let eventSlug = null;

    if (eventIdx !== -1 && eventIdx + 1 < segments.length) {
      const slugPart = segments[eventIdx + 1];
      const idMatch = slugPart.match(/[-_](\d{6,})$/);
      if (idMatch) {
        eventId = idMatch[1];
        eventSlug = slugPart.replace(/[-_]\d{6,}$/, "");
      } else if (/^\d{6,}$/.test(slugPart)) {
        eventId = slugPart;
      }
    }

    if (!eventId) {
      const lastSeg = segments[segments.length - 1] || "";
      const fallbackMatch = lastSeg.match(/(\d{6,})/);
      if (fallbackMatch) {
        eventId = fallbackMatch[1];
        eventSlug = lastSeg.replace(/[-_]?\d{6,}$/, "") || null;
      }
    }

    if (!eventId || !/^\d+$/.test(eventId)) {
      throw new Error(
        `Invalid Eventim ${isEventimUk ? "UK" : "DE"} Event ID: could not extract numeric ID from URL`,
      );
    }

    let eventName = null;
    if (eventSlug) {
      eventName = decodeURIComponent(eventSlug)
        .replace(/-/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim();
    }

    return {
      site: "EVENTIM",
      domain: isEventimUk ? "UK" : "DE",
      eventId,
      eventSlug,
      eventName: eventName || (isEventimUk ? "Eventim UK Event" : "Eventim Event"),
      eventUrl: url,
    };
  }

  // ── TicketOne URL handling ───────────────────────────────────
  // Pattern: ticketone.it/event/{slug}-{numericEventId}/
  if (hostname.includes("ticketone.it")) {
    const segments = parsed.pathname.split("/").filter(Boolean);
    // Find the "event" segment index
    const eventIdx = segments.indexOf("event");
    let eventId = null;
    let eventSlug = null;

    if (eventIdx !== -1 && eventIdx + 1 < segments.length) {
      const slugPart = segments[eventIdx + 1];
      // eventId is the last numeric chunk after the final dash
      const idMatch = slugPart.match(/[-_](\d{6,})$/);
      if (idMatch) {
        eventId = idMatch[1];
        eventSlug = slugPart.replace(/[-_]\d{6,}$/, "");
      } else if (/^\d+$/.test(slugPart)) {
        eventId = slugPart;
      }
    }

    // Fallback: try last segment
    if (!eventId) {
      const lastSeg = segments[segments.length - 1] || "";
      const fallbackMatch = lastSeg.match(/(\d{6,})/);
      if (fallbackMatch) {
        eventId = fallbackMatch[1];
      }
    }

    if (!eventId || !/^\d+$/.test(eventId)) {
      throw new Error(
        `Invalid TicketOne Event ID: could not extract numeric ID from URL`
      );
    }

    // Derive eventName from slug
    let eventName = null;
    if (eventSlug) {
      eventName = eventSlug
        .replace(/-/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim();
    }

    return {
      site: "TICKETONE",
      domain: "IT",
      eventId,
      eventSlug,
      eventName: eventName || "TicketOne Event",
      eventUrl: url,
    };
  }

  // ── Andre Rieu URL handling ────────────────────────────────
  // Kabul edilen biçimler:
  //   https://officialtickets.andrerieu.com/<32 hex>/tickets      → eventId = satış id'si
  //   https://tix.andrerieu.com/Vrijthof_08-07-2027               → eventId = "tix:<kod>"
  //   https://www.andrerieu.com/en/tour/<etkinlik-slug>           → eventId = "tour:<dil>/<slug>"
  // Son ikisinde satış id'si her çalışmada çözülür (andreShortLink.js): sold out / waiting list /
  // henüz satışta olmayan etkinlikler eklenebilir, satış açılınca sorgu yeni satışı takip eder.
  if (hostname.includes("andrerieu.com")) {
    const andre = parseAndreUrl(url);
    if (!andre) {
      const segments = parsed.pathname.split("/").filter(Boolean);
      throw new Error(
        `Invalid Andre Rieu link: ${segments[0] || "(boş)"} — officialtickets.andrerieu.com/<id>, tix.andrerieu.com/<kod> veya andrerieu.com/<dil>/tour/<etkinlik> bekleniyor`,
      );
    }
    return {
      site: "ANDRE",
      domain: "ANDRE",
      eventId: andre.eventId,
      eventSlug: null,
      eventName: andre.label ? `Andre Rieu – ${andre.label}` : "Andre Rieu Event", // Will be enriched from metadata fetch
      eventUrl: url,
    };
  }

  // ── Stade de France URL handling ──────────────────────────
  // Pattern: billets.stadefrance.com/selection/event/date?productId=10229913747730
  if (hostname.includes("stadefrance.com")) {
    const productId = parsed.searchParams.get("productId");
    if (!productId || !/^\d+$/.test(productId)) {
      throw new Error(
        `Stade de France URL must contain a numeric productId query parameter, got: "${productId}"`,
      );
    }
    return {
      site: "STDEFRANCE",
      domain: "STDEFRANCE",
      eventId: productId,
      eventSlug: null,
      eventName: "Stade de France Event",
      eventUrl: url,
    };
  }


  // ── Funcode URL handling ──────────────────────────────────
  if (hostname.includes("funcode.hu")) {
    const segments = parsed.pathname.split("/").filter(Boolean);
    const eventIdx = segments.indexOf("events");
    let eventId = null;
    if (eventIdx !== -1 && eventIdx + 1 < segments.length) {
      eventId = segments[eventIdx + 1];
    } else {
      eventId = segments.find(s => /^\d+$/.test(s));
    }

    if (!eventId || !/^\d+$/.test(eventId)) {
      throw new Error(`Invalid Funcode Event ID: could not extract numeric ID from URL`);
    }

    return {
      site: "FUNCODE",
      domain: "HU",
      eventId,
      eventSlug: null,
      eventName: "Funcode Event",
      eventUrl: url,
    };
  }

  // ── Fansale URL handling ──────────────────────────────────
  if (hostname.includes("fansale.it")) {
    const segments = parsed.pathname.split("/").filter(Boolean);
    const eventId = segments[segments.length - 1];
    if (!eventId || !/^\d+$/.test(eventId)) {
      throw new Error(`Invalid Fansale Event ID: could not extract numeric ID from URL`);
    }

    let eventSlug = null;
    if (segments.length >= 3) {
      eventSlug = segments[segments.length - 3];
    } else if (segments.length >= 2) {
      eventSlug = segments[segments.length - 2];
    }

    let eventName = null;
    if (eventSlug) {
      eventName = eventSlug
        .replace(/-/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim();
    }

    return {
      site: "FANSALE",
      domain: "IT",
      eventId,
      eventSlug,
      eventName: eventName || "Fansale Event",
      eventUrl: url,
    };
  }

  // ── FIFA URL handling ──────────────────────────────────────
  // Pattern: fwc26-{shop|resale}-{currency}.tickets.fifa.com/secure/selection/event/seat/performance/{perfId}/lang/en
  const fifaMatch = hostname.match(
    /^fwc26-(shop|resale)-(\w+)\.tickets\.fifa\.com$/,
  );
  if (fifaMatch) {
    const variant = fifaMatch[1]; // "shop" or "resale"
    const currency = fifaMatch[2].toUpperCase(); // e.g. "USD", "EUR"
    const segments = parsed.pathname.split("/").filter(Boolean);

    // Find perfId: it's the segment after "performance"
    const perfIdx = segments.indexOf("performance");
    let eventId = null;
    if (perfIdx !== -1 && perfIdx + 1 < segments.length) {
      eventId = segments[perfIdx + 1];
    }

    // Also check for product-based URLs: /secure/selection/event/date/product/{productId}/lang/en
    if (!eventId) {
      const prodIdx = segments.indexOf("product");
      if (prodIdx !== -1 && prodIdx + 1 < segments.length) {
        eventId = segments[prodIdx + 1];
      }
    }

    if (!eventId || !/^\d+$/.test(eventId)) {
      throw new Error(
        `FIFA URL must contain a numeric performance or product ID, got: "${eventId}"`,
      );
    }

    return {
      site: "FIFA",
      domain: variant === "shop" ? "FIFA_SHOP" : "FIFA",
      eventId,
      eventSlug: null,
      eventName: null,
      eventUrl: url,
      currency, // extra field for FIFA
      variant, // "shop" or "resale"
    };
  }

  // ── Ticketmaster URL handling ──────────────────────────────
  const domainMap = {
    "ticketmaster.de": "DE",
    "ticketmaster.co.uk": "UK",
    "ticketmaster.es": "ES",
    "ticketmaster.nl": "NL",
    "ticketmaster.pl": "PL",
    "ticketmaster.be": "BE",
    "ticketmaster.se": "SE",
    "ticketmaster.ch": "CH",
    "ticketmaster.at": "AT",
    "ticketmaster.dk": "DK",
    "ticketmaster.cz": "CZ",
    "ticketmaster.ae": "AE",
    "ticketmaster.fi": "FI",
    "ticketmaster.com.mx": "MX",
    "ticketmaster.com.au": "AU",
    "ticketmaster.fr": "FR",
    "ticketmaster.sg": "SG",
    "ticketmaster.it": "IT",
    "shop.ticketmaster.it": "IT",
  };

  const domain = domainMap[hostname];
  if (!domain) {
    throw new Error(
      `Unsupported domain: ${hostname}. Supported: Ticketmaster (${Object.keys(domainMap).join(", ")}), FIFA (fwc26-shop-*.tickets.fifa.com)`,
    );
  }

  // Extract path segments (filter out empty strings from leading/trailing slashes)
  const segments = parsed.pathname.split("/").filter(Boolean);

  if (segments.length === 0) {
    throw new Error("URL path has no segments — cannot extract event ID");
  }

  let eventId = null;
  let eventSlug = null;
  let seanceId = null;

  if (domain === "SG") {
    // Supported SG URLs:
    //   /activity/detail/{slug}
    //   /activity/game/{slug}
    //   /ticket/area/{slug}/{gameId}
    //   /ticket/ticket/{slug}/{gameId}/{areaNo}/{token}
    const activityIdx = segments.indexOf("activity");
    const ticketIdx = segments.indexOf("ticket");

    if (
      activityIdx !== -1 &&
      (segments[activityIdx + 1] === "detail" || segments[activityIdx + 1] === "game") &&
      segments[activityIdx + 2]
    ) {
      eventId = decodeURIComponent(segments[activityIdx + 2]);
      eventSlug = eventId;
    } else if (
      ticketIdx !== -1 &&
      (segments[ticketIdx + 1] === "area" || segments[ticketIdx + 1] === "ticket") &&
      segments[ticketIdx + 2]
    ) {
      eventId = decodeURIComponent(segments[ticketIdx + 2]);
      eventSlug = eventId;
      if (segments[ticketIdx + 3] && /^\d+$/.test(segments[ticketIdx + 3])) {
        seanceId = segments[ticketIdx + 3];
      }
    } else {
      throw new Error(
        `Invalid Ticketmaster SG URL: expected /activity/detail/{slug} or /ticket/area/{slug}/{gameId}`
      );
    }

    if (!/^[A-Za-z0-9_-]+$/.test(eventId)) {
      throw new Error(`Invalid SG Event ID: "${eventId}"`);
    }
  } else if (domain === "FR") {
    const idmanifIdx = segments.indexOf("idmanif");
    const idpackIdx = segments.indexOf("idpack");
    if (idmanifIdx !== -1 && idmanifIdx + 1 < segments.length) {
      eventId = segments[idmanifIdx + 1];
      if (idmanifIdx > 0) {
        eventSlug = decodeURIComponent(segments[idmanifIdx - 1]);
      }
    } else if (idpackIdx !== -1 && idpackIdx + 1 < segments.length) {
      eventId = segments[idpackIdx + 1];
      isPack = true;
      if (idpackIdx > 0) {
        eventSlug = decodeURIComponent(segments[idpackIdx - 1]);
      }
    } else {
      eventId = segments[segments.length - 1];
      if (segments.length >= 2) {
        const potentialSlug = segments[segments.length - 2];
        if (potentialSlug === "idpack" || potentialSlug === "idmanif") {
          if (potentialSlug === "idpack") isPack = true;
          if (segments.length >= 3) {
            eventSlug = decodeURIComponent(segments[segments.length - 3]);
          }
        } else {
          eventSlug = decodeURIComponent(potentialSlug);
        }
      }
    }

    if (!/^\d+$/.test(eventId)) {
      throw new Error(`FR Event ID (idmanif/idpack) must be numeric, got: "${eventId}"`);
    }
  } else if (domain === "IT") {
    if (hostname === "shop.ticketmaster.it") {
      const lastSegment = segments[segments.length - 1] || "";
      const shopMatch = lastSegment.match(/[-_](\d+)\.html$/);
      if (!shopMatch) {
        throw new Error(`Invalid Ticketmaster IT Shop URL: could not extract product ID from "${lastSegment}"`);
      }
      eventId = shopMatch[1];
      eventSlug = lastSegment.replace(/[-_]\d+\.html$/, "");
    } else {
      const eventIdx = segments.indexOf("event");
      if (eventIdx !== -1 && eventIdx + 1 < segments.length) {
        eventId = segments[eventIdx + 1];
        if (eventIdx > 0) {
          eventSlug = decodeURIComponent(segments[eventIdx - 1]);
        }
      } else {
        if (segments[segments.length - 1] === "ticketmaster" && segments.length >= 2) {
          eventId = segments[segments.length - 2];
          if (segments.length >= 4 && segments[segments.length - 3] === "event") {
            eventSlug = decodeURIComponent(segments[segments.length - 4]);
          } else if (segments.length >= 3) {
            eventSlug = decodeURIComponent(segments[segments.length - 3]);
          }
        } else {
          eventId = segments[segments.length - 1];
          if (segments.length >= 2) {
            eventSlug = decodeURIComponent(segments[segments.length - 2]);
          }
        }
      }
    }

    if (!/^[A-Za-z0-9]+$/.test(eventId)) {
      throw new Error(`IT Event ID must be alphanumeric, got: "${eventId}"`);
    }
  } else {
    eventId = segments[segments.length - 1];
    // Quickpicks platformu (UK, MX, AU): hex/alfanümerik ID, URL "/<slug>/event/<ID>"
    const isQuickpicksDomain = domain === "UK" || domain === "MX" || domain === "AU";
    if (isQuickpicksDomain) {
      if (!/^[A-Za-z0-9]+$/.test(eventId)) {
        throw new Error(
          `${domain} Event ID must be alphanumeric, got: "${eventId}"`,
        );
      }
    } else {
      if (!/^\d+$/.test(eventId)) {
        throw new Error(`Event ID must be numeric, got: "${eventId}"`);
      }
    }

    if (isQuickpicksDomain && segments.length >= 3) {
      eventSlug = decodeURIComponent(segments[segments.length - 3]);
    } else if (segments.length >= 2) {
      eventSlug = decodeURIComponent(segments[segments.length - 2]);
    }
  }

  // Derive eventName from slug
  let eventName = null;
  if (eventSlug) {
    eventName = eventSlug
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .replace(/\s+(tickets|entradas)\s*$/i, "")
      .trim();
  }

  // Since all supported domains are Ticketmaster
  const site = "TICKETMASTER";

  return {
    site,
    domain,
    eventId,
    eventSlug,
    eventName,
    eventUrl: url,
    isPack: !!isPack,
    ...(seanceId ? { seanceId } : {}),
  };
}
