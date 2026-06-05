import { connect } from "puppeteer-real-browser";
import { writeFile } from "fs/promises";
import path from "path";

async function probe() {
  console.log("Launching test browser...");
  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
  });

  try {
    const targetUrl = "https://shop.ticketmaster.it/partner-02/the-weeknd-after-hours-til-dawn-tour_spm_14543.html";
    console.log(`Navigating to ${targetUrl}...`);
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45000 });

    console.log("Waiting 10 seconds to let page settle...");
    await new Promise((r) => setTimeout(r, 10000));

    const pageTitle = await page.title();
    const pageUrl = page.url();
    const pageText = await page.evaluate(() => document.body ? document.body.innerText : "");
    const cookies = await page.cookies();

    console.log(`Page Title: ${pageTitle}`);
    console.log(`Page URL: ${pageUrl}`);
    console.log(`Cookies count: ${cookies.length}`);
    console.log("Cookies list:", cookies.map(c => `${c.name}=${c.value}`).join("; "));
    
    // Save screenshot
    const screenshotPath = path.resolve("scratch/probe_it_shop_screenshot.png");
    await page.screenshot({ path: screenshotPath });
    console.log(`Screenshot saved to ${screenshotPath}`);

    await browser.close();
  } catch (err) {
    console.error("Probe failed:", err);
    try {
      await browser.close();
    } catch {}
  }
}

probe();
