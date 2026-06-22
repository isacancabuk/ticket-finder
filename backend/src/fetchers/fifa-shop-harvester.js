import { connect } from "puppeteer-real-browser";
import { writeFile, readFile, rename } from "fs/promises";

// ── Configuration ─────────────────────────────────────────────────────
const COOKIE_CHECK_INTERVAL_MS = 15 * 1000;    // Check readiness every 15s
const KEEP_ALIVE_BASE_MS = 150 * 1000;          // Keep-alive base interval: 2.5min
const KEEP_ALIVE_JITTER_MS = 60 * 1000;         // Keep-alive jitter: up to +60s (so 2.5–3.5min)
const MAX_CONSECUTIVE_403 = 3;                  // After this many 403s, navigate back to target

// Shop target page — the main shop content page
const SHOP_TARGET_URL =
  "https://fwc26-shop-usd.tickets.fifa.com/secured/content";

// ── Readiness Check ───────────────────────────────────────────────────
// Cookie gates for shop — similar to resale but without the Resale-specific auth check.
function checkCookieReadiness(cookies) {
  const map = {};
  for (const c of cookies) map[c.name] = c.value;

  const results = {};

  // 1. datadome — anti-bot token
  results.datadome = map.datadome
    ? { ok: true, detail: "present" }
    : { ok: false, detail: "MISSING" };

  // 2. Core session — STX_SESSION or PKP_ID
  const sessionName = map.STX_SESSION ? "STX_SESSION" : map.PKP_ID ? "PKP_ID" : null;
  results.session = sessionName
    ? { ok: true, detail: sessionName }
    : { ok: false, detail: "MISSING (need STX_SESSION or PKP_ID)" };

  // 3. CACHE_PKP_TOKEN — auth/session token
  results.CACHE_PKP_TOKEN = map.CACHE_PKP_TOKEN
    ? { ok: true, detail: `present (${map.CACHE_PKP_TOKEN.substring(0, 20)}…)` }
    : { ok: false, detail: "MISSING" };

  // 4. AcpAT-* — any variant of the auth token (shop doesn't require *-Resale)
  const authCookie = cookies.find(
    (c) => c.name.startsWith("AcpAT"),
  );
  results.shopAuth = authCookie
    ? { ok: true, detail: authCookie.name }
    : { ok: false, detail: "MISSING (no AcpAT-* cookie found)" };

  const issues = Object.entries(results)
    .filter(([, v]) => !v.ok)
    .map(([k, v]) => `${k}: ${v.detail}`);

  return { ready: issues.length === 0, issues, results, map };
}

// ── Page State Validation ─────────────────────────────────────────────
// Confirms the browser page actually shows shop content, not a
// login screen, waiting room, or DataDome challenge.
async function validatePageState(page) {
  try {
    const url = page.url();
    if (!url.includes("fwc26-shop")) {
      return { valid: false, reason: `Page is NOT on shop domain (current: ${url})` };
    }

    const check = await page.evaluate(() => {
      const text = document.body?.innerText || "";
      if (text.includes("Please enable JS") || text.includes("Checking your browser")) {
        return { type: "challenge" };
      }
      const html = document.body?.innerHTML || "";
      const hasContent =
        html.includes("product_") ||
        html.includes("selection") ||
        html.includes("event_date") ||
        html.includes("secured/content");
      return { type: hasContent ? "shop_content" : "unknown" };
    });

    if (check.type === "challenge") {
      return { valid: false, reason: "DataDome JS challenge detected — solve it manually" };
    }
    if (check.type === "unknown") {
      return { valid: false, reason: "Page does not contain shop/product content yet" };
    }
    return { valid: true, reason: "Page shows shop content ✓" };
  } catch (e) {
    return { valid: false, reason: `Validation error: ${e.message}` };
  }
}

// ── Atomic Cookie File Write ──────────────────────────────────────────
async function atomicWriteCookies(cookieData) {
  const tmpPath = "fifa-shop-cookies.json.tmp";
  const finalPath = "fifa-shop-cookies.json";
  const json = JSON.stringify(cookieData, null, 2);
  await writeFile(tmpPath, json, "utf-8");
  await rename(tmpPath, finalPath);
}

// ── Cookie Harvesting Loop ────────────────────────────────────────────
async function startHarvesting(page) {
  let initialCaptured = false;

  return new Promise((resolveInitial) => {
    const interval = setInterval(async () => {
      const now = new Date().toLocaleTimeString();

      try {
        const cookies = await page.cookies();
        const { ready, issues, results } = checkCookieReadiness(cookies);

        // ── Not ready yet — log what's missing ──
        if (!ready) {
          console.log(`[${now}] ⏳ SHOP session not ready yet:`);
          for (const issue of issues) {
            console.log(`         ❌ ${issue}`);
          }
          const okItems = Object.entries(results)
            .filter(([, v]) => v.ok)
            .map(([k, v]) => `${k}=${v.detail}`);
          if (okItems.length > 0) {
            console.log(`         ✅ Present: ${okItems.join(", ")}`);
          }
          return;
        }

        // ── All cookie checks passed — now validate page state ──
        const pageValidation = await validatePageState(page);
        if (!pageValidation.valid) {
          console.log(`[${now}] ⏳ Cookies ready but page state invalid:`);
          console.log(`         ❌ ${pageValidation.reason}`);
          return;
        }

        // ── Everything passed — write cookies atomically ──
        const cookieMap = {};
        for (const c of cookies) cookieMap[c.name] = c.value;
        cookieMap["_harvestedAt"] = Date.now();

        // Read existing file (preserve structure)
        let allCookies = {};
        try {
          const existing = await readFile("fifa-shop-cookies.json", "utf-8");
          allCookies = JSON.parse(existing);
        } catch {
          // File doesn't exist yet — start fresh
        }

        // Write under "shop" key — shop-only harvester
        allCookies["shop"] = cookieMap;

        // Atomic write: tmp file + rename
        await atomicWriteCookies(allCookies);

        if (!initialCaptured) {
          console.log(`\n[${now}] ${"═".repeat(60)}`);
          console.log(`[${now}] ✅ SHOP COOKIES CAPTURED SUCCESSFULLY`);
          console.log(`[${now}] ${"═".repeat(60)}`);
          console.log(`[${now}]   📋 Cookie count: ${Object.keys(cookieMap).length - 1}`);
          console.log(`[${now}]   🔑 Session: ${results.session.detail}`);
          console.log(`[${now}]   🛡️ CACHE_PKP_TOKEN: present`);
          console.log(`[${now}]   🔐 Shop auth: ${results.shopAuth.detail}`);
          console.log(`[${now}]   📄 Page: ${pageValidation.reason}`);
          console.log(`[${now}] ${"═".repeat(60)}\n`);
          initialCaptured = true;
          resolveInitial(true);
        } else {
          console.log(`[${now}] 🔄 SHOP cookies refreshed (${Object.keys(cookieMap).length - 1} cookies)`);
        }
      } catch (e) {
        if (e.message.includes("Session closed") || e.message.includes("Target closed")) {
          clearInterval(interval);
          if (!initialCaptured) resolveInitial(false);
        } else {
          console.error(`[${now}] ❌ Cookie read error: ${e.message}`);
        }
      }
    }, COOKIE_CHECK_INTERVAL_MS);
  });
}

// ── Keep-Alive with 403 Recovery ──────────────────────────────────────
function startKeepAlive(page) {
  let consecutive403 = 0;

  function scheduleNext() {
    const jitter = Math.random() * KEEP_ALIVE_JITTER_MS;
    const intervalMs = KEEP_ALIVE_BASE_MS + jitter;
    return setTimeout(async () => {
      const now = new Date().toLocaleTimeString();
      try {
        const result = await page.evaluate(async (targetUrl) => {
          try {
            const res = await fetch(targetUrl, {
              method: "GET",
              credentials: "include",
              redirect: "manual",
            });
            return { ok: true, status: res.status, type: res.type };
          } catch (e) {
            return { ok: false, error: e.message };
          }
        }, SHOP_TARGET_URL);

        if (!result.ok) {
          consecutive403++;
          console.log(
            `[${now}] ⚠️ Keep-alive fetch error: ${result.error} (${consecutive403}/${MAX_CONSECUTIVE_403} before recovery)`,
          );

          if (consecutive403 >= MAX_CONSECUTIVE_403) {
            console.log(
              `[${now}] 🔄 Recovery (fetch error): refreshing page…`,
            );
            consecutive403 = 0;
            try {
              await page.reload({
                waitUntil: "domcontentloaded",
                timeout: 30000,
              });
              console.log(`[${now}] ✓ Page refreshed — readiness checks will re-evaluate`);
            } catch (navErr) {
              console.error(`[${now}] ❌ Page refresh failed: ${navErr.message}`);
            }
          }
          scheduleNext();
          return;
        }

        if (result.status === 403 || result.status === 0) {
          consecutive403++;
          const reason = result.status === 0
            ? `HTTP 0 (opaque redirect, type=${result.type})`
            : `403`;
          console.log(
            `[${now}] ⚠️ Keep-alive got ${reason} (${consecutive403}/${MAX_CONSECUTIVE_403} before recovery)`,
          );

          if (consecutive403 >= MAX_CONSECUTIVE_403) {
            console.log(
              `[${now}] 🔄 Recovery: refreshing page…`,
            );
            consecutive403 = 0;
            try {
              await page.reload({
                waitUntil: "domcontentloaded",
                timeout: 30000,
              });
              console.log(`[${now}] ✓ Page refreshed — readiness checks will re-evaluate`);
            } catch (navErr) {
              console.error(`[${now}] ❌ Page refresh failed: ${navErr.message}`);
            }
          }
        } else {
          if (consecutive403 > 0) {
            console.log(`[${now}] 💓 Keep-alive OK (HTTP ${result.status}) — error counter reset`);
          } else {
            console.log(`[${now}] 💓 Keep-alive OK (HTTP ${result.status})`);
          }
          consecutive403 = 0;
        }
      } catch (e) {
        if (e.message.includes("Session closed") || e.message.includes("Target closed")) {
          console.log(`[${now}] ⚠️ Browser tab closed`);
          return;
        } else {
          console.error(`[${now}] ❌ Keep-alive error: ${e.message}`);
        }
      }
      scheduleNext();
    }, intervalMs);
  }

  scheduleNext();
}

// ── Main Entry Point ──────────────────────────────────────────────────
async function main() {
  console.log(`\n${"═".repeat(70)}`);
  console.log("🛒  FIFA SHOP Cookie Harvester (SHOP-ONLY)");
  console.log(`${"═".repeat(70)}`);
  console.log(`Target: ${SHOP_TARGET_URL}`);
  console.log(`Mode:   SHOP-ONLY (separate from resale harvester)`);
  console.log(`Cookie file: fifa-shop-cookies.json`);
  console.log(`${"═".repeat(70)}\n`);

  console.log("Readiness gates before cookies are saved:");
  console.log("  1. datadome cookie must exist");
  console.log("  2. STX_SESSION or PKP_ID must exist");
  console.log("  3. CACHE_PKP_TOKEN must exist");
  console.log("  4. AcpAT-* auth token must exist (any variant)");
  console.log("  5. Page must show shop content (not challenge/login)");
  console.log(`\nKeep-alive: GET every ${KEEP_ALIVE_BASE_MS / 1000}–${(KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 1000}s (randomized)`);
  console.log(`Recovery: navigate to target after ${MAX_CONSECUTIVE_403} consecutive 403s\n`);

  console.log("─── LÜTFEN GİRİŞ YAPIN / BOT DOĞRULAMASINI GEÇİN / İSTEDİĞİNİZ SAYFAYA GİDİN ───");
  console.log("─── Harvester oturum hazır olana kadar cookie kaydetmeyecek ───\n");

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
  });

  try {
    console.log(`Navigating to shop page…\n`);

    await page.goto(SHOP_TARGET_URL, { waitUntil: "domcontentloaded", timeout: 60000 });

    // Wait for initial cookie capture before starting keep-alive
    const success = await startHarvesting(page);

    if (success) {
      startKeepAlive(page);

      console.log(`${"═".repeat(70)}`);
      console.log("✅ Initial capture complete. Harvester will continue running.");
      console.log("   Cookies are refreshed every 15 seconds (when readiness passes).");
      console.log(`   Keep-alive ping every ${KEEP_ALIVE_BASE_MS / 60000}–${(KEEP_ALIVE_BASE_MS + KEEP_ALIVE_JITTER_MS) / 60000} minutes (randomized).`);
      console.log(`   Auto-recovery after ${MAX_CONSECUTIVE_403} consecutive keep-alive 403s.`);
      console.log("   Cookie writes are atomic (tmp+rename).");
      console.log("   Keep this browser open. Close it when done.");
      console.log(`${"═".repeat(70)}\n`);
    } else {
      console.error("❌ Cookie harvesting failed (browser was closed before capture).");
      process.exit(1);
    }
  } catch (e) {
    console.error(`❌ Fatal error: ${e.message}`);
    process.exit(1);
  }
}

main().catch(console.error);
