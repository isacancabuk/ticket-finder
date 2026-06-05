import { getITShopCredentials } from "../src/utils/itShopCookieProvider.js";
import axios from "axios";
import fs from "fs";

async function debug() {
  const maroonUrl = "https://shop.ticketmaster.it/tickets/maroon-5-i-days-milano-coca-cola-2026-25-june-2026-ippodromo-snai-san-siro-milano-15431.html";
  console.log("Forcing fresh cookie harvest directly on the Maroon 5 page...");
  const creds = await getITShopCredentials("PARTNER2", maroonUrl, true); // Force fresh cookies
  const headers = {
    "User-Agent": creds.userAgent,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    Cookie: creds.cookieString,
  };

  try {
    const res = await axios.get(maroonUrl, { headers });
    console.log("Status:", res.status);
    console.log("HTML length:", res.data.length);
    console.log("HTML Head (first 1000 chars):", res.data.slice(0, 1000));
    fs.writeFileSync("scratch/dump_maroon.html", res.data);
    console.log("Dumped HTML to scratch/dump_maroon.html");
  } catch (err) {
    console.error("Error:", err.message);
    if (err.response) {
      console.error("Response status:", err.response.status);
      console.error("Response head:", err.response.data.slice(0, 500));
    }
  }
}

debug();
