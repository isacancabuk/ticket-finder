// Diagnostic: test hCaptcha checkbox detection and clicking on the Imperva challenge page
import { connect } from "puppeteer-real-browser";
import { writeFile } from "fs/promises";
import path from "path";

const ISOLATED_SESSION_DIR = path.resolve("shop-it-session-puppeteer");
const targetUrl = "https://shop.ticketmaster.it/partner/bruno-mars-the-romantic-tour_spm_15471.html";

async function probe() {
  console.log("Launching browser...");
  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    customArgs: [`--user-data-dir=${ISOLATED_SESSION_DIR}`]
  });

  try {
    console.log("Navigating to:", targetUrl);
    await page.goto(targetUrl, { waitUntil: "load", timeout: 45000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 5000));

    const pageTitle = await page.title().catch(() => "");
    const pageContent = await page.content().catch(() => "");
    console.log(`\nPage title: "${pageTitle}"`);
    console.log(`Page content length: ${pageContent.length}`);

    // Check for challenge indicators
    console.log("\n--- Challenge Detection ---");
    console.log(`Title has "Additional security check": ${pageTitle.includes("Additional security check")}`);
    console.log(`Content has "Additional security check": ${pageContent.includes("Additional security check")}`);
    console.log(`Content has "I am human": ${pageContent.includes("I am human")}`);
    console.log(`Content has src="https://hcaptcha.com: ${pageContent.includes('src="https://hcaptcha.com')}`);
    console.log(`Content has "hcaptcha.com": ${pageContent.includes("hcaptcha.com")}`);
    console.log(`Content has "captcha": ${pageContent.includes("captcha")}`);
    console.log(`Content has "data-hcaptcha-widget-id": ${pageContent.includes("data-hcaptcha-widget-id")}`);

    // Search for ALL iframes
    console.log("\n--- All Iframes ---");
    const iframes = await page.$$("iframe");
    console.log(`Total iframe count: ${iframes.length}`);
    for (let i = 0; i < iframes.length; i++) {
      const src = await iframes[i].evaluate(el => el.src).catch(() => "N/A");
      const title = await iframes[i].evaluate(el => el.title).catch(() => "N/A");
      const id = await iframes[i].evaluate(el => el.id).catch(() => "N/A");
      const box = await iframes[i].boundingBox().catch(() => null);
      console.log(`  iframe[${i}]: src="${src}", title="${title}", id="${id}", box=${JSON.stringify(box)}`);
    }

    // Try our specific selectors
    console.log("\n--- hCaptcha Iframe Selector Results ---");
    const sel1 = await page.$("iframe[src*='hcaptcha.com']");
    console.log(`iframe[src*='hcaptcha.com']: ${sel1 ? "FOUND" : "NOT FOUND"}`);
    const sel2 = await page.$("iframe[title*='hCaptcha']");
    console.log(`iframe[title*='hCaptcha']: ${sel2 ? "FOUND" : "NOT FOUND"}`);
    const sel3 = await page.$("iframe[src*='captcha']");
    console.log(`iframe[src*='captcha']: ${sel3 ? "FOUND" : "NOT FOUND"}`);
    
    // Try additional selectors for the checkbox
    const sel4 = await page.$("iframe[data-hcaptcha-widget-id]");
    console.log(`iframe[data-hcaptcha-widget-id]: ${sel4 ? "FOUND" : "NOT FOUND"}`);
    const sel5 = await page.$("#checkbox");
    console.log(`#checkbox: ${sel5 ? "FOUND" : "NOT FOUND"}`);
    
    // Check for any element with "hcaptcha" in any attribute
    const hcaptchaElements = await page.$$eval("*", els => {
      const results = [];
      for (const el of els) {
        for (const attr of el.attributes) {
          if (attr.value && attr.value.toLowerCase().includes("hcaptcha")) {
            results.push({ tag: el.tagName, attr: attr.name, value: attr.value.substring(0, 100) });
          }
        }
      }
      return results;
    }).catch(() => []);
    console.log(`\nElements with 'hcaptcha' in attributes: ${hcaptchaElements.length}`);
    for (const el of hcaptchaElements) {
      console.log(`  <${el.tag} ${el.attr}="${el.value}">`);
    }

    // Check all frames (not just main page)
    console.log("\n--- Frame URLs ---");
    const frames = page.frames();
    console.log(`Total frame count: ${frames.length}`);
    for (let i = 0; i < frames.length; i++) {
      console.log(`  frame[${i}]: url="${frames[i].url()}"`);
      
      // Check inside each frame for checkbox elements
      if (frames[i].url().includes("hcaptcha") || frames[i].url().includes("captcha") || frames[i].url().includes("newassets")) {
        console.log(`    → Checking for checkbox elements inside frame[${i}]...`);
        const checkboxSelectors = ["#checkbox", "#anchor", ".check", "[role='checkbox']", "div.check", "span.check", ".anchor"];
        for (const sel of checkboxSelectors) {
          const elem = await frames[i].$(sel).catch(() => null);
          if (elem) {
            const box = await elem.boundingBox().catch(() => null);
            console.log(`    → ${sel}: FOUND, box=${JSON.stringify(box)}`);
          }
        }
      }
    }

    // Take screenshot
    await page.screenshot({ path: "scratch/probe_challenge_page.png", fullPage: true });
    console.log("\nScreenshot saved to scratch/probe_challenge_page.png");

    // Save HTML for analysis
    await writeFile("scratch/probe_challenge_html.html", pageContent, "utf-8");
    console.log("Full HTML saved to scratch/probe_challenge_html.html");

  } catch (err) {
    console.error("Error:", err.message);
  } finally {
    await browser.close().catch(() => {});
    process.exit(0);
  }
}

probe();
