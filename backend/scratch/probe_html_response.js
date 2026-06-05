// Diagnostic probe: dump raw HTML response from IT Shop HTML event pages
import { getITShopCredentials } from "../src/utils/itShopCookieProvider.js";
import axios from "axios";
import { writeFile } from "fs/promises";

const TEST_URLS = [
  // Maroon 5 (PARTNER0 - /tickets/ page)
  "https://shop.ticketmaster.it/tickets/maroon-5-i-days-milano-coca-cola-2026-25-june-2026-ippodromo-snai-san-siro-milano-16092.html",
  // Bad Bunny (PARTNER2 - /tickets/ page)  
  "https://shop.ticketmaster.it/tickets/bad-bunny-debi-tirar-mas-fotos-world-tour-18-july-2026-ippodromo-snai-la-maura-milano-16245.html",
];

async function probe() {
  for (const url of TEST_URLS) {
    console.log(`\n${"=".repeat(80)}`);
    console.log(`Probing: ${url}`);
    console.log(`${"=".repeat(80)}\n`);

    // Detect cdApplication
    let cdApplication = "PARTNER2";
    if (url.includes("/partner/")) cdApplication = "PARTNER0";

    try {
      const creds = await getITShopCredentials(cdApplication, url);
      console.log(`[Probe] Cookie length: ${creds.cookieString.length}`);
      console.log(`[Probe] User-Agent: ${creds.userAgent.substring(0, 60)}...`);

      const headers = {
        "User-Agent": creds.userAgent,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
        "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
        Referer: url,
        Origin: "https://shop.ticketmaster.it",
        Cookie: creds.cookieString,
      };

      const res = await axios.get(url, { headers, timeout: 15000 });
      const html = res.data;

      console.log(`[Probe] HTTP Status: ${res.status}`);
      console.log(`[Probe] HTML Length: ${html.length}`);
      console.log(`[Probe] Content-Type: ${res.headers["content-type"]}`);

      // Check for block patterns
      const isIncapsula = html.includes("Incapsula") && html.includes("incident_id");
      const isError15 = html.includes("Error 15") || html.includes("Access Denied");
      console.log(`[Probe] Incapsula block: ${isIncapsula}`);
      console.log(`[Probe] Error 15 block: ${isError15}`);

      // Extract <title>
      const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
      console.log(`[Probe] Page title: ${titleMatch ? titleMatch[1].trim().substring(0, 100) : "NONE"}`);

      // Check for our parsing targets
      const trCount = (html.match(/<tr class="tr-1-2">/g) || []).length;
      console.log(`[Probe] <tr class="tr-1-2"> count: ${trCount}`);

      const h3Count = (html.match(/<h3 class="text_h4">/g) || []).length;
      console.log(`[Probe] <h3 class="text_h4"> count: ${h3Count}`);

      // Check for alternative table structures
      const trAnyCount = (html.match(/<tr[^>]*class="[^"]*tr[^"]*"[^>]*>/g) || []).length;
      console.log(`[Probe] <tr class="...tr..."> (any): ${trAnyCount}`);

      // Dump first 3000 chars of HTML body for manual inspection
      const bodyMatch = html.match(/<body[^>]*>([\s\S]*)/i);
      const bodySnippet = bodyMatch ? bodyMatch[1].substring(0, 5000) : html.substring(0, 5000);
      
      // Save full HTML for offline analysis
      const filename = `probe_html_dump_${url.match(/(\d+)\.html/)?.[1] || "unknown"}.html`;
      await writeFile(`scratch/${filename}`, html, "utf-8");
      console.log(`[Probe] Full HTML saved to: scratch/${filename}`);

      // Print first part of body to find the actual ticket structure
      console.log(`\n--- BODY SNIPPET (first 3000 chars) ---`);
      console.log(bodySnippet.substring(0, 3000));
      console.log(`--- END SNIPPET ---\n`);

    } catch (err) {
      console.error(`[Probe] FAILED: ${err.message}`);
      if (err.response) {
        console.error(`[Probe] HTTP Status: ${err.response.status}`);
        const body = typeof err.response.data === "string" ? err.response.data.substring(0, 1000) : JSON.stringify(err.response.data).substring(0, 1000);
        console.error(`[Probe] Response body: ${body}`);
      }
    }
  }
  
  process.exit(0);
}

probe();
