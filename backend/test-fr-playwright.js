import { chromium } from "playwright-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";

chromium.use(StealthPlugin());

const TM_FR_COOKIE = process.env.TM_FR_COOKIE || "";

if (!TM_FR_COOKIE) {
  console.error("ERROR: TM_FR_COOKIE is not set in .env!");
  process.exit(1);
}

// Parse cookie string into Playwright format
const playwrightCookies = TM_FR_COOKIE.split(";")
  .map(pair => {
    const trimmed = pair.trim();
    if (!trimmed) return null;
    const index = trimmed.indexOf("=");
    if (index === -1) return null;
    const name = trimmed.slice(0, index);
    const value = trimmed.slice(index + 1);
    return {
      name,
      value,
      domain: ".ticketmaster.fr",
      path: "/",
    };
  })
  .filter(Boolean);

async function run() {
  console.log("Launching browser...");
  // Launch headless browser to not disturb the user
  const browser = await chromium.launch({
    headless: true,
  });

  const context = await browser.newContext({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  });

  // Inject cookies
  await context.addCookies(playwrightCookies);

  const page = await context.newPage();

  // Monitor network requests and responses
  page.on("request", request => {
    const url = request.url();
    if (url.includes("/api/") || url.includes("seance") || url.includes("plan") || url.includes("tarif")) {
      console.log(`[REQ] ${request.method()} ${url}`);
      const payload = request.postData();
      if (payload) {
        console.log(`      Payload: ${payload}`);
      }
    }
  });

  page.on("response", async response => {
    const url = response.url();
    if (url.includes("/api/") || url.includes("seance") || url.includes("plan") || url.includes("tarif")) {
      console.log(`[RES] ${response.status()} ${url}`);
      try {
        const text = await response.text();
        console.log(`      Snippet: ${text.slice(0, 300)}`);
      } catch (e) {
        console.log(`      Snippet: (Failed to read response body: ${e.message})`);
      }
    }
  });

  const targetUrl = "https://www.ticketmaster.fr/fr/manifestation/tayc-billet/idmanif/659191";
  console.log(`Navigating to event page: ${targetUrl}`);

  try {
    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 30000 });
    console.log("Navigation complete. Waiting a few seconds for lazy-loaded assets...");
    await page.waitForTimeout(5000);
  } catch (err) {
    console.error("Navigation failed:", err.message);
  } finally {
    console.log("Closing browser...");
    await browser.close();
  }
}

run().catch(console.error);
