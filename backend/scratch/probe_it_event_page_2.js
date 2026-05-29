import "dotenv/config";
import axios from "axios";

const TM_IT_COOKIE = process.env.TM_IT_COOKIE || "";

const headersIT = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
  "Accept-Language": "it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7",
  Cookie: TM_IT_COOKIE,
};

async function test() {
  const url = "https://www.ticketmaster.it/biglietti/the-strokes-reality-awaits-casalecchio-di-reno-17-10-2026/event/fhypypo0vh9s";
  try {
    const res = await axios.get(url, { headers: headersIT });
    const html = res.data;
    
    // Write html to scratch file
    const fs = await import("fs");
    fs.writeFileSync("scratch/strokes.html", html);
    console.log("Wrote HTML to scratch/strokes.html");

    // Print all div ids/classes and h1/h2 tags
    const h1s = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/gi);
    console.log("H1 tags:", h1s);

    const h2s = html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/gi);
    console.log("H2 tags:", h2s);

    // Look for links to tickets/checkout/buy
    const hrefs = html.match(/href=\"([^\"]+)\"/g);
    const itHrefs = hrefs ? hrefs.filter(h => h.includes("ticketmaster.it") || h.includes("/event/") || h.includes("/biglietti/")) : [];
    console.log("Ticketmaster URLs found on page:", itHrefs.slice(0, 20));

    // Look for any ld+json
    const scriptRegex = /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    while ((match = scriptRegex.exec(html)) !== null) {
      console.log("\nFound LD+JSON script block:");
      console.log(match[1].trim());
    }

  } catch (err) {
    console.error(err.message);
  }
}

test().catch(console.error);
