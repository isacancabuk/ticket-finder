import { connect } from "puppeteer-real-browser";
import path from "path";

const ISOLATED_SESSION_DIR = path.resolve("shop-it-session-puppeteer");

async function main() {
  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    customArgs: [
      `--user-data-dir=${ISOLATED_SESSION_DIR}`
    ]
  });

  try {
    const targetUrl = "https://shop.ticketmaster.it/partner/bruno-mars-the-romantic-tour_spm_15471.html";
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
    await new Promise(r => setTimeout(r, 2000));

    const pageInfo = await page.evaluate(() => {
      // Find all global variables that contain lists or maps
      const keys = Object.keys(window).filter(k => k.includes("Map") || k.includes("List") || k.includes("Info") || k.includes("Data"));
      
      return {
        keys,
        ticketMap: window.ticketMap ? Object.keys(window.ticketMap) : null,
        productItemInfoList: window.productItemInfoList ? window.productItemInfoList.length : null,
        venueSchemaViewList: window.venueSchemaViewList ? window.venueSchemaViewList.length : null,
      };
    });

    console.log("Window Keys:", pageInfo.keys);
    console.log("ticketMap Keys:", pageInfo.ticketMap);
    console.log("productItemInfoList Length:", pageInfo.productItemInfoList);

    // Let's print any script content that has ticketMap or productItemInfoList
    const scriptTexts = await page.evaluate(() => {
      return Array.from(document.querySelectorAll("script"))
        .map(s => s.innerHTML)
        .filter(t => t.includes("ticketMap") || t.includes("productItemInfoList") || t.includes("PriceSection") || t.includes("qtAvail"))
        .map(t => t.substring(0, 1000));
    });

    console.log(`\nFound ${scriptTexts.length} matching scripts:`);
    scriptTexts.forEach((t, idx) => {
      console.log(`\n--- Script ${idx} ---`);
      console.log(t);
    });

    await browser.close();
  } catch (err) {
    console.error(err);
    try { await browser.close(); } catch {}
  }
}

main();
