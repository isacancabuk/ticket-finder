import axios from "axios";
import { getTmCookie } from "./tmCookieStore.js";

const SG_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36";

const CALENDAR_CACHE_ACTIVE_TTL_MS = 2 * 60 * 1000;
const CALENDAR_CACHE_SOLDOUT_TTL_MS = 30 * 1000;
const calendarCache = new Map(); // gameCode -> { expiresAt, value }

const SMART_QUEUE_CACHE_ACTIVE_TTL_MS = 2 * 60 * 1000;
const SMART_QUEUE_CACHE_INACTIVE_TTL_MS = 30 * 1000;
const smartQueueProbeCache = new Map(); // `${gameCode}:${gameId}` -> { expiresAt, isQueue }

/**
 * Ticketmaster SG (Tixcraft / Yii2) HTTP GET helper.
 * Never follows redirects automatically so 302 -> /activity (sold out)
 * and 302 -> queue-it can be classified accurately.
 */
export async function sgGet(
  url,
  { referer = "https://ticketmaster.sg/", xhr = true, timeout = 12000 } = {},
) {
  const cookie = getTmCookie("SG");
  const headers = {
    "User-Agent": SG_USER_AGENT,
    Accept: xhr
      ? "application/json, text/javascript, */*; q=0.01"
      : "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    Referer: referer,
    ...(xhr ? { "X-Requested-With": "XMLHttpRequest" } : {}),
    ...(cookie ? { Cookie: cookie } : {}),
  };

  try {
    const res = await axios.get(url, {
      headers,
      timeout,
      maxRedirects: 0,
      validateStatus: () => true,
    });

    const rawText =
      typeof res.data === "string"
        ? res.data
        : res.data != null
          ? JSON.stringify(res.data)
          : "";

    if (
      res.status === 401 ||
      res.status === 403 ||
      res.headers?.["tm-bl"] === "1" ||
      rawText.includes("Let's Get Your Identity Verified")
    ) {
      return {
        ok: false,
        blocked: true,
        httpStatus: res.status,
        errorMessage:
          "BLOCK: Ticketmaster SG çerezi geçersiz veya engellendi (TM_SG_COOKIE yenilenmeli)",
      };
    }

    if (res.status >= 300 && res.status < 400) {
      const redirectTarget =
        res.headers?.["x-redirect"] || res.headers?.location || "";

      if (/queue-it\.net|queues?\.ticketmaster/i.test(redirectTarget)) {
        return {
          ok: false,
          queueBlocked: true,
          httpStatus: res.status,
          redirectTarget,
          errorMessage:
            "SG_QUEUE: Ticketmaster SG bekleme odasına yönlendirdi",
        };
      }

      if (/\/activity(\/|$)/i.test(redirectTarget)) {
        return {
          ok: false,
          soldOutRedirect: true,
          httpStatus: res.status,
          redirectTarget,
        };
      }

      return {
        ok: false,
        redirected: true,
        httpStatus: res.status,
        redirectTarget,
        errorMessage: `SG_REDIRECT: Beklenmeyen yönlendirme (${res.status} → ${redirectTarget || "bilinmiyor"})`,
      };
    }

    if (res.status !== 200) {
      return {
        ok: false,
        httpStatus: res.status,
        errorMessage: `HTTP_${res.status}: Ticketmaster SG beklenmeyen yanıt döndü`,
      };
    }

    return {
      ok: true,
      status: 200,
      data: res.data,
      rawText,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: err.response?.status ?? null,
      errorMessage: `NETWORK_ERROR: ${err.message}`,
    };
  }
}

/**
 * Extracts a brace-balanced JSON object literal immediately following `marker`.
 */
export function extractBalancedJson(text, marker) {
  if (!text || typeof text !== "string") return null;
  const idx = text.indexOf(marker);
  if (idx === -1) return null;

  const start = text.indexOf("{", idx + marker.length);
  if (start === -1) return null;

  let depth = 0;
  let inStr = false;
  let esc = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) {
        esc = false;
      } else if (ch === "\\") {
        esc = true;
      } else if (ch === '"') {
        inStr = false;
      }
    } else {
      if (ch === '"') {
        inStr = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(text.slice(start, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
  }

  return null;
}

export function extractCalendarEvents(html) {
  return extractBalancedJson(html, "var calendarEvents");
}

export function extractZoneMap(rawText) {
  return extractBalancedJson(rawText, "var zone");
}

/**
 * Parses `/activity/game/{gameCode}` table rows (`data-key="{gameId}"`) to detect
 * sessions explicitly marked as "No tickets available" or "Sold out".
 */
export function extractNoTicketsByGameId(html) {
  const map = {};
  if (!html || typeof html !== "string") return map;

  const rowRe = /<tr\b[^>]*\bdata-key=(?:"(\d+)"|'(\d+)')[^>]*>([\s\S]*?)<\/tr>/gi;
  let match;
  while ((match = rowRe.exec(html)) !== null) {
    const gameId = match[1] || match[2];
    const rowHtml = match[3] || "";
    if (gameId) {
      map[String(gameId)] = /no tickets available|sold out/i.test(rowHtml);
    }
  }
  return map;
}

/**
 * Pure classifier determining whether a `/ticket/area/{slug}/{gameId}` response
 * is an active SmartQueue / Queue-it waiting room instead of an access block.
 */
export function isSmartQueueAreaResponse(res, rawText = "") {
  if (!res) return false;
  if (res.status >= 300 && res.status < 400) {
    const redirectTarget = String(
      res.headers?.["x-redirect"] || res.headers?.location || "",
    );
    return /queue-it\.net|queues?\.ticketmaster/i.test(redirectTarget);
  }
  if (res.status === 200) {
    const varyHeader = String(res.headers?.vary || "");
    const text = String(rawText || "");
    return (
      /sq-proxy-to-host/i.test(varyHeader) ||
      text.includes("queue.ticketmaster.sg") ||
      text.includes('"queueConfig"') ||
      /To shop for tickets please join the queue/i.test(text)
    );
  }
  return false;
}

/**
 * Probes `/ticket/area/{gameCode}/{gameId}` (without redirects, 2m/30s cache) to
 * check whether Ticketmaster SG SmartQueue Reverse Proxy is gating the session.
 */
export async function detectSGSmartQueue(
  gameCode,
  gameId,
  { forceRefresh = false } = {},
) {
  if (!gameCode || !gameId) return false;

  const key = `${gameCode}:${gameId}`;
  const now = Date.now();
  const cached = smartQueueProbeCache.get(key);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    return cached.isQueue;
  }

  const cookie = getTmCookie("SG");
  const url = `https://ticketmaster.sg/ticket/area/${encodeURIComponent(gameCode)}/${encodeURIComponent(gameId)}`;

  try {
    const res = await axios.get(url, {
      headers: {
        "User-Agent": SG_USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        Referer: `https://ticketmaster.sg/activity/detail/${encodeURIComponent(gameCode)}`,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      timeout: 12000,
      maxRedirects: 0,
      validateStatus: () => true,
    });

    const rawText =
      typeof res.data === "string"
        ? res.data
        : res.data != null
          ? JSON.stringify(res.data)
          : "";
    const isQueue = isSmartQueueAreaResponse(res, rawText);

    smartQueueProbeCache.set(key, {
      expiresAt:
        now +
        (isQueue ? SMART_QUEUE_CACHE_ACTIVE_TTL_MS : SMART_QUEUE_CACHE_INACTIVE_TTL_MS),
      isQueue,
    });

    return isQueue;
  } catch {
    return false;
  }
}

/**
 * Parses SGD price strings such as "$238.00" or "S$1,238.50" into integer cents.
 */
export function parseSgdPriceCents(priceStr) {
  if (priceStr == null) return null;
  if (typeof priceStr === "number" && Number.isFinite(priceStr)) {
    return Math.round(priceStr * 100);
  }
  const cleaned = String(priceStr).replace(/[^0-9.]/g, "");
  if (!cleaned) return null;
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100);
}

/**
 * Fetches `/activity/game/{gameCode}` and extracts `calendarEvents` (sessions, dates, venue).
 */
export async function fetchSGCalendarEvents(
  gameCode,
  { forceRefresh = false } = {},
) {
  if (!gameCode) {
    return {
      ok: false,
      events: [],
      title: null,
      venueName: null,
      errorMessage: "SG gameCode eksik",
    };
  }

  const now = Date.now();
  const cached = calendarCache.get(gameCode);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    return cached.value;
  }

  const url = `https://ticketmaster.sg/activity/game/${encodeURIComponent(gameCode)}`;
  const res = await sgGet(url, {
    referer: `https://ticketmaster.sg/activity/detail/${encodeURIComponent(gameCode)}`,
    xhr: false,
  });

  if (!res.ok) {
    return {
      ok: false,
      events: [],
      title: null,
      venueName: null,
      blocked: Boolean(res.blocked),
      queueBlocked: Boolean(res.queueBlocked),
      httpStatus: res.httpStatus ?? null,
      errorMessage: res.errorMessage || "Etkinlik tarihleri alınamadı",
    };
  }

  const cal = extractCalendarEvents(res.rawText);
  const noTicketsByGameId = extractNoTicketsByGameId(res.rawText);
  const events = Array.isArray(cal?.events) ? cal.events : [];
  const title =
    events[0]?.title ||
    (Array.isArray(cal?.eventNames) ? cal.eventNames[0] : null) ||
    null;
  const venueName =
    events[0]?.fieldName ||
    (cal?.eventVenues ? Object.values(cal.eventVenues).flat()[0] : null) ||
    null;

  const allSoldOut =
    events.length > 0 &&
    events.every((ev) => String(ev.class || "").toLowerCase().includes("soldout"));

  const value = {
    ok: true,
    events,
    noTicketsByGameId,
    title,
    venueName,
    blocked: false,
    queueBlocked: false,
    httpStatus: 200,
  };

  calendarCache.set(gameCode, {
    expiresAt:
      now +
      (allSoldOut ? CALENDAR_CACHE_SOLDOUT_TTL_MS : CALENDAR_CACHE_ACTIVE_TTL_MS),
    value,
  });

  return value;
}
