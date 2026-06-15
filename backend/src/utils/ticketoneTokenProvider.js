import { connect } from "puppeteer-real-browser";
import { writeFile, readFile } from "fs/promises";
import path from "path";
import { exec } from "child_process";
import { buildSeatMapUrl } from "./ticketoneHelpers.js";

// ── Configuration ─────────────────────────────────────────────────────
const MAX_TOKEN_AGE_MS = 60 * 60 * 1000; // 60 minutes — metadata/categories cache lifetime
const MAX_SIGNATURE_AGE_MS = 8 * 60 * 1000; // 8 minutes — Eventim API signatures expire quickly
const ISOLATED_SESSION_DIR = path.resolve("ticketone-session-puppeteer");
const TOKEN_DIR = path.resolve("ticketone-tokens");

// In-memory cache: { [eventId]: { tokens, _harvestedAt } }
const cachedTokensMap = {};

// Per-event concurrency mutex: Map<eventId, Promise>
const activeHarvestPromises = new Map();

// Per-event cooldown on failure
const lastFailureTimeMap = {};
const HARVEST_COOLDOWN_MS = 10 * 1000;

/**
 * Captures the currently focused app on macOS to restore it after Chrome opens.
 */
function getFrontmostApp() {
  return new Promise((resolve) => {
    exec(
      `osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true'`,
      (err, stdout) => {
        if (err) resolve(null);
        else resolve(stdout.trim() || null);
      }
    );
  });
}

/**
 * Hides Chrome and restores focus to the previously active app on macOS.
 */
function restoreFocusOnMac(previousApp) {
  if (!previousApp) return;
  const script = [
    'tell application "System Events"',
    '  set visible of process "Google Chrome" to false',
    `  set frontmost of process "${previousApp}" to true`,
    "end tell",
  ].join("\n");
  exec(`osascript -e '${script}'`, () => {});
}

/**
 * Resolves the persistent token file path for a specific event.
 */
function getTokenFilePath(eventId) {
  return path.join(TOKEN_DIR, `ticketone-token-${eventId}.json`);
}

/**
 * Loads cached tokens from local JSON file if present.
 * @param {string} eventId
 * @param {boolean} [ignoreExpiry=false] - If true, loads even expired tokens (stale fallback)
 */
async function loadPersistedTokens(eventId, ignoreExpiry = false) {
  const filePath = getTokenFilePath(eventId);
  try {
    const raw = await readFile(filePath, "utf-8");
    const data = JSON.parse(raw);
    if (data && data.tokens && data._harvestedAt) {
      const age = Date.now() - data._harvestedAt;
      if (ignoreExpiry || age < MAX_TOKEN_AGE_MS) {
        cachedTokensMap[eventId] = {
          tokens: data.tokens,
          _harvestedAt: data._harvestedAt,
        };
        const label = ignoreExpiry && age >= MAX_TOKEN_AGE_MS ? "STALE" : "fresh";
        console.log(
          `[ticketoneTokenProvider] 💾 Loaded ${label} persisted tokens for event ${eventId} (age: ${Math.round(age / 60000)} mins)`
        );
        return true;
      }
    }
  } catch {
    // File doesn't exist or is corrupted
  }
  return false;
}

/**
 * Saves resolved tokens to local JSON file.
 */
async function persistTokens(eventId, tokens) {
  const filePath = getTokenFilePath(eventId);
  try {
    const data = { tokens, _harvestedAt: Date.now() };
    await writeFile(filePath, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error(
      `[ticketoneTokenProvider] ⚠️ Failed to persist tokens for event ${eventId}: ${err.message}`
    );
  }
}

/**
 * Parses seatmapOptions from the event page HTML.
 * Returns the signed API parameters and URLs.
 */
function parseSeatmapOptions(html) {
  // Iterate ALL application/configuration script blocks to find seatmapOptions
  const configRegex = /<script\s+type="application\/configuration">\s*([\s\S]*?)\s*<\/script>/gi;
  let match;

  while ((match = configRegex.exec(html)) !== null) {
    let configJson;
    try {
      configJson = JSON.parse(match[1]);
    } catch {
      continue;
    }

    const seatmapOptions = configJson.seatmapOptions;
    if (!seatmapOptions || !seatmapOptions.mappingUrl) continue;

    // Decode unicode escapes in URLs
    const decode = (s) => (s ? s.replace(/\\u0026/g, "&") : null);

    // Extract seatPlanGroup from packageData (required for premium/package events)
    let seatPlanGroup = null;
    const packageData = configJson.packageData;
    if (packageData?.isPackage && packageData.seatPlanGroups?.length > 0) {
      seatPlanGroup = packageData.seatPlanGroups[0].tdlSeatPlanGroup || null;
      if (seatPlanGroup) {
        console.log(
          `[ticketoneTokenProvider] 📦 Package event detected — seatPlanGroup: ${seatPlanGroup}`
        );
      }
    }

    return {
      additionalRequestParams: decode(seatmapOptions.additionalRequestParams),
      mappingUrl: decode(seatmapOptions.mappingUrl),
      availabilityUrl: decode(seatmapOptions.availabilityUrl),
      server: seatmapOptions.server || "https://public-api.eventim.com",
      cId: seatmapOptions.cId,
      cType: seatmapOptions.cType || "web",
      evId: seatmapOptions.evId,
      seatPlanGroup, // null for regular events, number for package events
    };
  }

  return null;
}

/**
 * Parses event metadata from JSON-LD in the HTML.
 */
function parseEventMetadata(html) {
  const result = { eventName: null, eventLocation: null, eventDate: null };

  const ldMatch = html.match(
    /<script\s+type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/i
  );
  if (!ldMatch) return result;

  try {
    const json = JSON.parse(ldMatch[1]);
    const type = json["@type"] || "";
    if (!type.toLowerCase().includes("event")) return result;

    result.eventName = json.name || null;

    if (json.location) {
      const parts = [];
      if (json.location.name) parts.push(json.location.name);
      if (json.location.address?.addressLocality) {
        parts.push(json.location.address.addressLocality);
      }
      result.eventLocation = parts.join(", ") || null;
    }

    if (json.startDate) {
      result.eventDate = json.startDate.split("T")[0];
    }
  } catch {
    // JSON parse failed
  }

  return result;
}

/**
 * Parses price categories with Euro amounts from the application/configuration script.
 */
function parsePriceData(html) {
  // Strategy 1: Parse from application/configuration JSON blocks (full mode)
  const configRegex = /<script\s+type="application\/configuration">\s*([\s\S]*?)\s*<\/script>/gi;
  let match;

  while ((match = configRegex.exec(html)) !== null) {
    let configJson;
    try {
      configJson = JSON.parse(match[1]);
    } catch {
      continue;
    }

    const priceObj = configJson.price;
    if (!priceObj || typeof priceObj !== "object") continue;

    // Verify this is the actual price config (should have priceCategoryId entries)
    const keys = Object.keys(priceObj);
    if (keys.length === 0 || !keys[0].startsWith("p")) continue;

    const categories = [];
    for (const [key, val] of Object.entries(priceObj)) {
      // key is like "p39332818"
      const numericId = parseInt(key.replace("p", ""), 10);
      if (isNaN(numericId)) continue;

      categories.push({
        id: numericId,
        name: val.title || val.priceCategoryId || key,
        priceAsInt: val.defaultPriceAsInt || 0, // in "millicents" (e.g. 49000 = €49.00)
        priceEur: (val.defaultPriceAsInt || 0) / 1000,
        priceCents: Math.round(((val.defaultPriceAsInt || 0) / 1000) * 100), // in eurocents for our system
        formattedPrice: val.defaultFormattedPrice || null,
        available: val.minAmount !== 2147483647, // 2147483647 means sold out
      });
    }

    if (categories.length > 0) return categories;
  }

  // Strategy 2: Parse from HTML elements (fallback for sold-out events)
  // The page renders price category cards with data-qa="price-category"
  // containing category names, prices, and availability text
  const categories = [];
  const seenNames = new Set();

  // Match form elements with data-qa="pc-list-number-{name}" to get category names
  const formRegex = /data-qa="pc-list-number-([^"]+)"/g;
  let formMatch;
  const categoryNames = [];
  while ((formMatch = formRegex.exec(html)) !== null) {
    const name = formMatch[1].trim();
    if (name && !seenNames.has(name.toUpperCase())) {
      seenNames.add(name.toUpperCase());
      categoryNames.push(name);
    }
  }

  if (categoryNames.length === 0) return [];

  // For each category, try to find price and availability in the surrounding HTML
  for (const name of categoryNames) {
    // Find the form block for this category
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const blockRegex = new RegExp(
      `pc-list-number-${escapedName}"[\\s\\S]*?(?=pc-list-number-|$)`,
      "i"
    );
    const blockMatch = blockRegex.exec(html);
    const block = blockMatch ? blockMatch[0] : "";

    // Extract price from data-qa="tickettypeItem-price" 
    let priceEur = 0;
    let formattedPrice = null;
    const priceMatch = block.match(
      /data-qa="tickettypeItem-price"[^>]*>\s*([^<]+)/
    );
    if (priceMatch) {
      formattedPrice = priceMatch[1].trim();
      // Parse "€ 166,75" or "€&nbsp;166,75" or "€166.75"
      const numStr = formattedPrice
        .replace(/&nbsp;/g, " ")
        .replace(/[€\s\u00A0]/g, "")
        .replace(",", ".");
      priceEur = parseFloat(numStr) || 0;
    }

    // Check availability — "Non disponibile" means sold out
    const isUnavailable =
      block.includes("Non disponibile") ||
      block.includes("ticket-type-unavailable");

    categories.push({
      id: categories.length + 1,
      name,
      priceAsInt: Math.round(priceEur * 1000),
      priceEur,
      priceCents: Math.round(priceEur * 100),
      formattedPrice,
      available: !isUnavailable,
    });
  }

  if (categories.length > 0) {
    console.log(
      `[ticketoneTokenProvider] 📋 Parsed ${categories.length} price categories from HTML fallback`
    );
  }

  return categories;
}


/**
 * Launches a browser, navigates to the TicketOne event page,
 * and extracts signed API tokens + event metadata.
 */
async function harvestFromBrowser(eventUrl, eventId) {
  console.log(
    `[ticketoneTokenProvider] 🌐 Launching browser to harvest tokens for event ${eventId}...`
  );
  const start = Date.now();
  const previousApp = await getFrontmostApp();

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    customArgs: [
      `--user-data-dir=${ISOLATED_SESSION_DIR}`,
      "--window-position=-2400,-2400", // Off-screen: prevents macOS focus stealing
    ],
  });

  // Immediately hide Chrome and restore focus to the previous app
  restoreFocusOnMac(previousApp);

  try {
    const userAgent = await page.evaluate(() => navigator.userAgent);
    console.log(
      `[ticketoneTokenProvider] Browser UA: ${userAgent.substring(0, 60)}...`
    );

    // Navigate to the event page
    console.log(`[ticketoneTokenProvider] 🧭 Navigating to: ${eventUrl}`);
    await page.goto(eventUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});

    // Wait for page to fully render (Akamai challenge resolution + JS execution)
    await new Promise((r) => setTimeout(r, 5000));

    // Try to accept cookies automatically
    try {
      console.log(`[ticketoneTokenProvider] 🍪 Trying to click cookie accept button...`);
      const clicked = await page.evaluate(() => {
        // 1. Try OneTrust accept button
        const otBtn = document.querySelector("#onetrust-accept-btn-handler");
        if (otBtn) {
          otBtn.click();
          return "onetrust";
        }
        // 2. Try any button containing accept text
        const buttons = Array.from(document.querySelectorAll("button, a, span"));
        const acceptBtn = buttons.find((el) => {
          const txt = el.textContent || "";
          return (
            txt.includes("Accetta tutti i Cookie") ||
            txt.includes("Accetta tutti i cookie") ||
            txt.includes("Accetta")
          );
        });
        if (acceptBtn) {
          acceptBtn.click();
          return "text-match";
        }
        return null;
      });
      if (clicked) {
        console.log(`[ticketoneTokenProvider] ✅ Clicked cookie consent button (${clicked}).`);
        await new Promise((r) => setTimeout(r, 2000));
      } else {
        console.log(`[ticketoneTokenProvider] ℹ️ Cookie consent button not found (or already accepted).`);
      }
    } catch (err) {
      console.warn(`[ticketoneTokenProvider] ⚠️ Error accepting cookies: ${err.message}`);
    }

    // Try to click "Scelta in pianta" tab automatically
    try {
      console.log(`[ticketoneTokenProvider] 🗺️ Trying to click "Scelta in pianta" tab...`);
      const tabSelector = 'a[data-qa="seatmapTab"]';
      
      // Strategy 1: Standard selector
      let clicked = false;
      try {
        await page.waitForSelector(tabSelector, { timeout: 5000 });
        await page.click(tabSelector);
        clicked = true;
        console.log(`[ticketoneTokenProvider] ✅ Clicked "Scelta in pianta" tab (selector).`);
      } catch {
        // Strategy 2: Click by text — narrow search to tab-like elements only
        try {
          const textClickResult = await Promise.race([
            page.evaluate(() => {
              // Only search in elements that look like tabs/nav items (narrow scope)
              const candidates = document.querySelectorAll(
                '.tabs a, .tab-nav a, [role="tab"], [data-qa*="Tab"], nav a, .event-tabs a'
              );
              for (const el of candidates) {
                if (/scelta\s+in\s+pianta/i.test(el.textContent || "")) {
                  el.click();
                  return "clicked";
                }
              }
              // Fallback: search anchor tags only (much smaller set than all divs)
              const anchors = document.querySelectorAll("a");
              for (const el of anchors) {
                if (/scelta\s+in\s+pianta/i.test(el.textContent || "")) {
                  el.click();
                  return "clicked";
                }
              }
              return "not_found";
            }),
            new Promise((r) => setTimeout(() => r("timeout"), 5000)),
          ]);
          if (textClickResult === "clicked") {
            clicked = true;
            console.log(`[ticketoneTokenProvider] ✅ Clicked "Scelta in pianta" tab (text-match).`);
          }
        } catch { /* ignore */ }
      }

      if (!clicked) {
        console.log(`[ticketoneTokenProvider] ℹ️ "Scelta in pianta" tab not found or already active — will poll for seatmapOptions anyway.`);
      }

      await new Promise((r) => setTimeout(r, 3000));
    } catch (err) {
      console.warn(
        `[ticketoneTokenProvider] ⚠️ Could not automatically click "Scelta in pianta" tab: ${err.message}`
      );
      console.log(
        `[ticketoneTokenProvider] ℹ️ Please click "Scelta in pianta" manually if the browser is open.`
      );
    }

    // Poll for seatmapOptions to appear in the page content
    const maxPollTimeMs = 30 * 1000; // 30s — widget loads via JS, may take time
    const pollIntervalMs = 2000;
    const pollStart = Date.now();
    let html = "";
    let seatmapOptions = null;

    let securityBlockRetries = 0;
    const MAX_SECURITY_RETRIES = 2;

    while (Date.now() - pollStart < maxPollTimeMs) {
      html = await page.content().catch(() => "");

      // Check for block pages
      if (
        html.includes("Access Denied") ||
        html.includes("Error 15") ||
        html.includes("blocked by our security")
      ) {
        securityBlockRetries++;
        if (securityBlockRetries > MAX_SECURITY_RETRIES) {
          console.error(
            `[ticketoneTokenProvider] 🚫 Persistent security block after ${MAX_SECURITY_RETRIES} retries. Giving up.`
          );
          break;
        }
        console.warn(
          `[ticketoneTokenProvider] 🚨 Blocked by security (attempt ${securityBlockRetries}/${MAX_SECURITY_RETRIES}). Clearing cookies and retrying...`
        );
        // Clear all cookies and storage to get a fresh session
        try {
          const client = await page.createCDPSession();
          await client.send("Network.clearBrowserCookies");
          await client.send("Network.clearBrowserCache");
          await client.detach();
        } catch { /* CDP session errors are non-fatal */ }
        await new Promise((r) => setTimeout(r, 2000));
        await page.goto(eventUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});
        await new Promise((r) => setTimeout(r, 5000));
        continue;
      }

      seatmapOptions = parseSeatmapOptions(html);
      if (seatmapOptions && seatmapOptions.mappingUrl) {
        console.log(
          `[ticketoneTokenProvider] ✅ seatmapOptions found! (evId: ${seatmapOptions.evId})`
        );
        break;
      }

      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }

    // ── Lite mode fallback ──────────────────────────────────────
    // If seatmapOptions not found, the event likely has no seat map
    // (sold out or different purchasing flow). Parse what we can.
    if (!seatmapOptions || !seatmapOptions.mappingUrl) {
      // Get the latest page content for parsing
      if (!html) {
        html = await page.content().catch(() => "");
      }

      const metadata = parseEventMetadata(html);
      const priceCategories = parsePriceData(html);

      await browser.close();

      // ── Guard: detect bot blocking vs genuine lite mode ──────
      // If we got NO metadata AND NO categories, the page was blocked by security
      // (Access Denied, Akamai block, etc). Don't cache bad tokens!
      const isBlocked =
        !metadata?.eventName &&
        !metadata?.eventLocation &&
        priceCategories.length === 0;

      if (isBlocked) {
        console.error(
          `[ticketoneTokenProvider] 🚫 Page appears blocked — no metadata or categories found. ` +
            `NOT saving lite mode tokens for event ${eventId}`
        );
        // Clean up the flagged session directory so next harvest starts fresh
        try {
          const { rm } = await import("fs/promises");
          await rm(ISOLATED_SESSION_DIR, { recursive: true, force: true });
          console.log(
            `[ticketoneTokenProvider] 🧹 Deleted flagged session directory: ${ISOLATED_SESSION_DIR}`
          );
        } catch { /* cleanup failure is non-fatal */ }
        throw new Error(
          "Page blocked by security — could not extract any data. Try again later."
        );
      }

      console.warn(
        `[ticketoneTokenProvider] ⚠️ seatmapOptions not found — switching to LITE MODE for event ${eventId}`
      );

      const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
      const availCount = priceCategories.filter((p) => p.available).length;
      console.log(
        `[ticketoneTokenProvider] 🔄 Lite mode tokens for event ${eventId} in ${elapsedSec}s ` +
          `(${priceCategories.length} categories, ${availCount} available)`
      );

      const tokens = {
        seatmapOptions: null,
        seatMapHandlerUrl: null,
        metadata,
        priceCategories,
        userAgent,
        eventUrl,
        liteMode: true,
      };

      // Cache in memory and persist
      cachedTokensMap[eventId] = { tokens, _harvestedAt: Date.now() };
      await persistTokens(eventId, tokens);

      return tokens;
    }

    // Parse event metadata from JSON-LD
    const metadata = parseEventMetadata(html);

    // Parse price categories from configuration
    const priceCategories = parsePriceData(html);
    console.log(
      `[ticketoneTokenProvider] 📊 Found ${priceCategories.length} price categories`
    );

    await browser.close();

    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(
      `[ticketoneTokenProvider] 🎉 Tokens harvested for event ${eventId} in ${elapsedSec}s`
    );

    const tokens = {
      seatmapOptions,
      metadata,
      priceCategories,
      userAgent,
      eventUrl,
    };

    // Cache in memory and persist
    cachedTokensMap[eventId] = { tokens, _harvestedAt: Date.now() };
    await persistTokens(eventId, tokens);

    return tokens;
  } catch (err) {
    try {
      await browser.close();
    } catch {}
    console.error(
      `[ticketoneTokenProvider] ❌ Token harvesting failed for event ${eventId}: ${err.message}`
    );
    throw err;
  }
}

/**
 * Main entry point: resolves valid Eventim tokens from cache or triggers browser harvest.
 *
 * @param {string} eventUrl - Full TicketOne event URL
 * @param {boolean} forceRefresh - If true, bypasses cache
 * @returns {Promise<object>} Token object with seatmapOptions, metadata, priceCategories
 */
export async function getTicketOneTokens(eventUrl, forceRefresh = false) {
  // Extract eventId from URL
  const eventIdMatch = eventUrl.match(/[-/](\d{6,})\/?(?:\?|$|#)/);
  const eventId = eventIdMatch ? eventIdMatch[1] : "unknown";

  // If another harvest for THIS event is in progress, wait for it
  const existingHarvest = activeHarvestPromises.get(eventId);
  if (existingHarvest) {
    console.log(
      `[ticketoneTokenProvider] ⏳ Harvest for event ${eventId} already in progress. Waiting...`
    );
    try {
      return await existingHarvest;
    } catch {
      // If the in-flight harvest fails, fall through to try our own
    }
  }

  // Check memory cache
  const cached = cachedTokensMap[eventId];
  if (!forceRefresh && cached && Date.now() - cached._harvestedAt < MAX_TOKEN_AGE_MS) {
    // Check if API signature has expired (needs re-harvest even if metadata is fresh)
    const signatureAge = Date.now() - cached._harvestedAt;
    if (cached.tokens.seatmapOptions && signatureAge > MAX_SIGNATURE_AGE_MS) {
      console.log(
        `[ticketoneTokenProvider] ⏳ Signature expired for event ${eventId} (${Math.round(signatureAge / 60000)}m). Re-harvesting...`
      );
      // Fall through to harvest — but mark that we have stale metadata
    } else {
      return cached.tokens;
    }
  }

  // Check file cache
  if (!forceRefresh && !cached) {
    const loaded = await loadPersistedTokens(eventId);
    if (loaded && cachedTokensMap[eventId]) {
      const fileCached = cachedTokensMap[eventId];
      const signatureAge = Date.now() - fileCached._harvestedAt;
      if (!fileCached.tokens.seatmapOptions || signatureAge <= MAX_SIGNATURE_AGE_MS) {
        return fileCached.tokens;
      }
      console.log(
        `[ticketoneTokenProvider] ⏳ File-cached signature expired for event ${eventId}. Re-harvesting...`
      );
    }
  }

  // Failure cooldown check
  if (forceRefresh) {
    const lastFailureTime = lastFailureTimeMap[eventId] || 0;
    const timeSinceFailure = Date.now() - lastFailureTime;
    if (timeSinceFailure < HARVEST_COOLDOWN_MS) {
      const remainingSec = Math.round(
        (HARVEST_COOLDOWN_MS - timeSinceFailure) / 1000
      );
      console.warn(
        `[ticketoneTokenProvider] ⚠️ Harvester for event ${eventId} in cooldown (${remainingSec}s remaining).`
      );
      // Return stale tokens if available (memory or file)
      if (cachedTokensMap[eventId]) {
        return cachedTokensMap[eventId].tokens;
      }
      // Last resort: try loading expired file tokens
      const loaded = await loadPersistedTokens(eventId, true);
      if (loaded && cachedTokensMap[eventId]) {
        console.warn(
          `[ticketoneTokenProvider] ⚠️ Using stale file-cached tokens for event ${eventId} (cooldown active).`
        );
        return cachedTokensMap[eventId].tokens;
      }
      throw new Error(
        `TicketOne harvester for event ${eventId} is in failure cooldown and no cached tokens exist.`
      );
    }
  }

  if (forceRefresh) {
    console.log(
      `[ticketoneTokenProvider] ⚠️ Force refresh requested for event ${eventId}`
    );
  } else {
    console.log(
      `[ticketoneTokenProvider] ⏳ Tokens for event ${eventId} expired or missing.`
    );
  }

  // Launch harvest with per-event mutex
  const harvestPromise = (async () => {
    try {
      return await harvestFromBrowser(eventUrl, eventId);
    } catch (err) {
      lastFailureTimeMap[eventId] = Date.now();
      console.error(
        `[ticketoneTokenProvider] ❌ Harvester failed for event ${eventId}. Setting cooldown.`
      );
      throw err;
    } finally {
      activeHarvestPromises.delete(eventId);
    }
  })();

  activeHarvestPromises.set(eventId, harvestPromise);

  try {
    return await harvestPromise;
  } catch (err) {
    // Fallback 1: memory-cached stale tokens
    if (cachedTokensMap[eventId]) {
      console.warn(
        `[ticketoneTokenProvider] ⚠️ Harvester failed, falling back to stale memory-cached tokens for event ${eventId}.`
      );
      return cachedTokensMap[eventId].tokens;
    }
    // Fallback 2: file-cached stale tokens (even if expired)
    const loaded = await loadPersistedTokens(eventId, true);
    if (loaded && cachedTokensMap[eventId]) {
      console.warn(
        `[ticketoneTokenProvider] ⚠️ Harvester failed, falling back to stale file-cached tokens for event ${eventId}.`
      );
      return cachedTokensMap[eventId].tokens;
    }
    throw err;
  }
}
