/**
 * Stade de France — SecuTix Availability API Test
 * 
 * Bu script, Stade de France bilet sitesinin SecuTix seatmap/availability
 * API endpoint'inin çalışıp çalışmadığını test eder.
 * 
 * FIFA Shop'ta çalışan aynı API pattern'ini Stade de France domain'inde dener:
 *   GET /tnwr/v1/secure/seatmap/availability?perfId=...&productId=...
 * 
 * TEST AŞAMALARI:
 *   1. Puppeteer ile sayfaya gidip DataDome + session cookie'lerini topla
 *   2. Browser-native fetch ile API'yi test et (en güvenilir yol)
 *   3. got-scraping ile API'yi test et (sunucu taraflı)
 *   4. Alternatif endpoint'leri dene (404 kontrolü)
 *   5. Sayfadan HTML parse bilgilerini çıkar (fallback analiz)
 * 
 * ÇALIŞTIRMA:
 *   node stdefrance-api-test.js
 * 
 * NOT: Script browser açar, DataDome challenge çıkarsa kullanıcı manuel çözer.
 */

import { connect } from "puppeteer-real-browser";
import { gotScraping } from "got-scraping";
import { writeFile } from "fs/promises";
import { createInterface } from "readline";

// ═══════════════════════════════════════════════════════════════
// Configuration
// ═══════════════════════════════════════════════════════════════
const STDEFRANCE_BASE = "https://billets.stadefrance.com";
const TICKET_PAGE_URL = `${STDEFRANCE_BASE}/selection/event/date?productId=10229913747730`;

// HTML'den çıkarılan değerler (stdefrance.html dosyasından)
const PRODUCT_ID = "10229913747730";
const PERFORMANCE_ID = "10229913760961";

// SecuTix config (HTML'deki SecuTixConfig'den)
const INSTIT_CODE = "SESDF";
const SALES_CHANNEL = "Int1";

// Metadata keys to exclude from Cookie header
const COOKIE_METADATA_KEYS = new Set(["_harvestedAt", "_readinessChecks"]);

// ═══════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════

function ts() {
  return new Date().toISOString().replace("T", " ").substring(0, 19);
}

async function askUser(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function buildCookieString(cookieMap) {
  return Object.entries(cookieMap)
    .filter(([k]) => !COOKIE_METADATA_KEYS.has(k) && !k.startsWith("_"))
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function buildHeaders(cookieString) {
  return {
    Cookie: cookieString,
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    "Accept-Encoding": "gzip, deflate, br",
    "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,tr;q=0.7",
    Referer: TICKET_PAGE_URL,
    Origin: STDEFRANCE_BASE,
    "Sec-Ch-Ua":
      '"Chromium";v="148", "Google Chrome";v="148", "Not/A)Brand";v="99"',
    "Sec-Ch-Ua-Mobile": "?0",
    "Sec-Ch-Ua-Platform": '"macOS"',
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
  };
}

// ═══════════════════════════════════════════════════════════════
// Test Endpoints
// ═══════════════════════════════════════════════════════════════

/**
 * Test edilecek endpoint'ler — ana hedef + olası alternatifler
 */
function getTestEndpoints() {
  return [
    {
      name: "seatmap/availability (withPriceRange=true)",
      url:
        `${STDEFRANCE_BASE}/tnwr/v1/secure/seatmap/availability` +
        `?perfId=${PERFORMANCE_ID}&productId=${PRODUCT_ID}` +
        `&isSeasonTicketMode=false&advantageId=&withPriceRange=true` +
        `&ppid=&reservationIdx=&crossSellId=&baseOperationIdsString=`,
    },
    {
      name: "seatmap/availability (withPriceRange=false)",
      url:
        `${STDEFRANCE_BASE}/tnwr/v1/secure/seatmap/availability` +
        `?perfId=${PERFORMANCE_ID}&productId=${PRODUCT_ID}` +
        `&isSeasonTicketMode=false&advantageId=&withPriceRange=false`,
    },
    {
      name: "seatmap/availability (no secure prefix)",
      url:
        `${STDEFRANCE_BASE}/tnwr/v1/seatmap/availability` +
        `?perfId=${PERFORMANCE_ID}&productId=${PRODUCT_ID}` +
        `&isSeasonTicketMode=false&withPriceRange=true`,
    },
    {
      name: "X-Secutix-Host header ekli",
      url:
        `${STDEFRANCE_BASE}/tnwr/v1/secure/seatmap/availability` +
        `?perfId=${PERFORMANCE_ID}&productId=${PRODUCT_ID}` +
        `&isSeasonTicketMode=false&advantageId=&withPriceRange=true`,
      extraHeaders: {
        "X-Secutix-Host": "billets.stadefrance.com",
      },
    },
  ];
}

// ═══════════════════════════════════════════════════════════════
// Test Results Collector
// ═══════════════════════════════════════════════════════════════

class TestResults {
  constructor() {
    this.startTime = Date.now();
    this.entries = [];
  }

  add(testName, result) {
    const entry = {
      timestamp: ts(),
      testName,
      ...result,
    };
    this.entries.push(entry);

    const emoji =
      result.status === 200
        ? "✅"
        : result.status === 403
          ? "🔒"
          : result.status === 404
            ? "❌"
            : "⚠️";
    console.log(
      `\n${emoji} [${testName}] HTTP ${result.status} (${result.latencyMs}ms)`,
    );
    if (result.bodyPreview) {
      console.log(`   Body preview: ${result.bodyPreview.substring(0, 200)}`);
    }
    if (result.error) {
      console.log(`   Error: ${result.error}`);
    }
    if (result.jsonKeys) {
      console.log(`   JSON top-level keys: ${result.jsonKeys.join(", ")}`);
    }
    if (result.categories) {
      console.log(`   Categories found: ${result.categories.length}`);
      for (const cat of result.categories) {
        console.log(
          `     - "${cat.name}" (id=${cat.id}): ${cat.totalAvailability} tickets across ${cat.blockCount} blocks`,
        );
      }
    }
  }

  toJSON() {
    return {
      testDate: new Date().toISOString(),
      totalDurationMs: Date.now() - this.startTime,
      entries: this.entries,
    };
  }
}

// ═══════════════════════════════════════════════════════════════
// Test Functions
// ═══════════════════════════════════════════════════════════════

/**
 * Test 1: Browser-native fetch (page.evaluate)
 * En güvenilir yol — browser kendi cookie'lerini kullanır
 */
async function testBrowserFetch(page, endpoint) {
  const start = Date.now();
  try {
    const result = await page.evaluate(
      async (fetchUrl, extraHeaders) => {
        try {
          const headers = {
            Accept: "application/json, text/plain, */*",
            "Sec-Fetch-Dest": "empty",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Site": "same-origin",
            ...(extraHeaders || {}),
          };
          const res = await fetch(fetchUrl, {
            method: "GET",
            credentials: "include",
            headers,
          });
          const text = await res.text();

          let jsonKeys = null;
          let parsedData = null;
          try {
            parsedData = JSON.parse(text);
            jsonKeys = Object.keys(parsedData);
          } catch {}

          return {
            status: res.status,
            bodyLength: text.length,
            bodyPreview: text.substring(0, 500),
            jsonKeys,
            parsedData,
            contentType: res.headers.get("content-type"),
          };
        } catch (e) {
          return { status: -1, error: e.message };
        }
      },
      endpoint.url,
      endpoint.extraHeaders || null,
    );

    const output = {
      method: "browser-fetch",
      status: result.status,
      latencyMs: Date.now() - start,
      bodyLength: result.bodyLength,
      bodyPreview: result.bodyPreview,
      contentType: result.contentType,
      jsonKeys: result.jsonKeys,
    };

    // Parse priceRangeCategories if present
    if (result.parsedData?.priceRangeCategories) {
      output.categories = result.parsedData.priceRangeCategories.map((cat) => {
        const areaBlocks = cat.areaBlocksAvailability || {};
        let totalAvailability = 0;
        for (const blockId of Object.keys(areaBlocks)) {
          if (typeof areaBlocks[blockId]?.availability === "number") {
            totalAvailability += areaBlocks[blockId].availability;
          }
        }
        return {
          id: cat.id,
          name: cat.name?.en || cat.name?.fr || JSON.stringify(cat.name),
          blockCount: cat.blocks?.length || 0,
          totalAvailability,
          minPrice: cat.minPrice,
          maxPrice: cat.maxPrice,
        };
      });

      output.totalAvailableTickets = output.categories.reduce(
        (sum, c) => sum + c.totalAvailability,
        0,
      );
    }

    return output;
  } catch (err) {
    return {
      method: "browser-fetch",
      status: -1,
      latencyMs: Date.now() - start,
      error: err.message,
    };
  }
}

/**
 * Test 2: got-scraping (server-side)
 */
async function testGotScraping(cookieMap, endpoint) {
  const cookieString = buildCookieString(cookieMap);
  const start = Date.now();

  try {
    const headers = {
      ...buildHeaders(cookieString),
      ...(endpoint.extraHeaders || {}),
    };

    const response = await gotScraping({
      url: endpoint.url,
      headers,
      headerGeneratorOptions: {
        browsers: [{ name: "chrome", minVersion: 148, maxVersion: 148 }],
        operatingSystems: ["macos"],
      },
      timeout: { request: 15000 },
    });

    const output = {
      method: "got-scraping",
      status: response.statusCode,
      latencyMs: Date.now() - start,
      bodyLength: response.body?.length || 0,
      bodyPreview: response.body?.substring(0, 500),
    };

    // Try JSON parse
    try {
      const data = JSON.parse(response.body);
      output.jsonKeys = Object.keys(data);

      if (data.priceRangeCategories) {
        output.categories = data.priceRangeCategories.map((cat) => {
          const areaBlocks = cat.areaBlocksAvailability || {};
          let totalAvailability = 0;
          for (const blockId of Object.keys(areaBlocks)) {
            if (typeof areaBlocks[blockId]?.availability === "number") {
              totalAvailability += areaBlocks[blockId].availability;
            }
          }
          return {
            id: cat.id,
            name: cat.name?.en || cat.name?.fr || JSON.stringify(cat.name),
            blockCount: cat.blocks?.length || 0,
            totalAvailability,
            minPrice: cat.minPrice,
            maxPrice: cat.maxPrice,
          };
        });

        output.totalAvailableTickets = output.categories.reduce(
          (sum, c) => sum + c.totalAvailability,
          0,
        );
      }
    } catch {}

    return output;
  } catch (err) {
    return {
      method: "got-scraping",
      status: -1,
      latencyMs: Date.now() - start,
      error: err.message,
    };
  }
}

/**
 * Test 3: HTML sayfasından parse edilen bilgiler (Yaklaşım 1 fallback analizi)
 */
async function testHtmlParse(page) {
  const start = Date.now();
  try {
    const data = await page.evaluate(() => {
      const result = {
        productId: document.querySelector("#productId")?.value || null,
        performanceId:
          document.querySelector("#performanceId")?.value || null,
        csrf: document.querySelector('input[name="_csrf"]')?.value || null,
        categories: [],
        jsonLd: null,
      };

      // JSON-LD parse
      const ldScript = document.querySelector(
        'script[type="application/ld+json"]',
      );
      if (ldScript) {
        try {
          result.jsonLd = JSON.parse(ldScript.textContent);
        } catch {}
      }

      // Parse each seat category row
      const rows = document.querySelectorAll("tr[class*='v2-seatcat_']");
      rows.forEach((row) => {
        const classMatch = row.className.match(/v2-seatcat_(\d+)/);
        if (!classMatch) return;

        const seatCatId = classMatch[1];
        const categoryName =
          row.querySelector(".category")?.textContent?.trim() || "";
        const priceSpan = row.querySelector(".unit_price .amount");
        const priceAmount = priceSpan
          ? parseInt(priceSpan.getAttribute("data-amount") || "0")
          : 0;

        // Parse preferred areas dropdown
        const select = row
          .closest("tbody")
          ?.querySelector(`select[id*="${seatCatId}"]`);
        const options = [];
        if (select) {
          select.querySelectorAll("option").forEach((opt) => {
            if (opt.value) {
              options.push({
                value: opt.value,
                text: opt.textContent.trim(),
                level: opt.className.includes("level_1")
                  ? 1
                  : opt.className.includes("level_2")
                    ? 2
                    : 0,
              });
            }
          });
        }

        // Quantity options
        const qtySelect = document.querySelector(
          `select[id*=".quantity"][name*="seatCategory"]`,
        );
        const quantityMax = 8; // From HTML: 0-8 options

        result.categories.push({
          seatCategoryId: seatCatId,
          name: categoryName,
          priceMillicents: priceAmount,
          priceEUR: (priceAmount / 1000).toFixed(2),
          availableBlocks: options.filter((o) => o.level === 2).length,
          availableTribunes: options.filter((o) => o.level === 1).length,
          blocks: options,
          quantityMax,
        });
      });

      return result;
    });

    return {
      method: "html-parse",
      status: 200,
      latencyMs: Date.now() - start,
      ...data,
    };
  } catch (err) {
    return {
      method: "html-parse",
      status: -1,
      latencyMs: Date.now() - start,
      error: err.message,
    };
  }
}

// ═══════════════════════════════════════════════════════════════
// Main Test Runner
// ═══════════════════════════════════════════════════════════════

async function main() {
  const results = new TestResults();

  console.log(`\n${"═".repeat(70)}`);
  console.log(`🏟️  Stade de France — SecuTix Availability API Test`);
  console.log(`${"═".repeat(70)}`);
  console.log(`Target:       ${TICKET_PAGE_URL}`);
  console.log(`ProductId:    ${PRODUCT_ID}`);
  console.log(`PerfId:       ${PERFORMANCE_ID}`);
  console.log(`InstitCode:   ${INSTIT_CODE}`);
  console.log(`${"═".repeat(70)}\n`);

  // ── Phase 1: Launch browser and navigate ──
  console.log("🚀 Phase 1: Launching browser...");
  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
  });

  console.log(`📡 Navigating to ${TICKET_PAGE_URL}`);
  await page.goto(TICKET_PAGE_URL, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });

  // ── Wait for user to handle any DataDome challenge ──
  console.log(`\n${"═".repeat(70)}`);
  console.log("⏳ MANUAL ACTION REQUIRED:");
  console.log(
    "   1. DataDome CAPTCHA çıkarsa browser'da çöz",
  );
  console.log(
    "   2. Bilet seçim sayfasının tamamen yüklendiğinden emin ol",
  );
  console.log(
    "   3. Kategorileri (Gold, Category 1, vb.) gördüğünde ENTER'a bas",
  );
  console.log(`${"═".repeat(70)}`);
  await askUser(
    "\nSayfa yüklendiğinde ENTER'a bas... ",
  );

  // ── Phase 2: Collect cookies ──
  console.log("\n🍪 Phase 2: Cookie'ler toplanıyor...");
  const cookies = await page.cookies();
  const cookieMap = {};
  for (const c of cookies) {
    cookieMap[c.name] = c.value;
  }

  console.log(`   Toplam cookie sayısı: ${cookies.length}`);
  console.log(`   Cookie isimleri: ${Object.keys(cookieMap).join(", ")}`);
  console.log(`   datadome: ${cookieMap.datadome ? "✅ MEVCUT" : "❌ YOK"}`);
  console.log(
    `   STX_SESSION: ${cookieMap.STX_SESSION ? "✅ MEVCUT" : "❌ YOK"}`,
  );
  console.log(`   PKP_ID: ${cookieMap.PKP_ID ? "✅ MEVCUT" : "❌ YOK"}`);
  console.log(
    `   CACHE_PKP_TOKEN: ${cookieMap.CACHE_PKP_TOKEN ? "✅ MEVCUT" : "❌ YOK"}`,
  );

  const hasAcpAT = Object.keys(cookieMap).some((k) => k.startsWith("AcpAT"));
  console.log(`   AcpAT-*: ${hasAcpAT ? "✅ MEVCUT" : "❌ YOK"}`);

  results.add("cookie-collection", {
    status: 200,
    latencyMs: 0,
    cookieCount: cookies.length,
    cookieNames: Object.keys(cookieMap),
    hasDatadome: !!cookieMap.datadome,
    hasSTXSession: !!cookieMap.STX_SESSION,
    hasPKPID: !!cookieMap.PKP_ID,
    hasCachePKPToken: !!cookieMap.CACHE_PKP_TOKEN,
    hasAcpAT,
  });

  // ── Phase 3: HTML Parse Test ──
  console.log("\n📄 Phase 3: HTML Sayfasından Veri Parse Ediliyor...");
  const htmlResult = await testHtmlParse(page);
  results.add("html-parse", htmlResult);

  if (htmlResult.categories) {
    console.log(`\n   Bulunan Kategoriler:`);
    for (const cat of htmlResult.categories) {
      console.log(
        `     ${cat.name}: ${cat.priceEUR} EUR, ${cat.availableBlocks} blok müsait (${cat.availableTribunes} tribün)`,
      );
    }
  }
  if (htmlResult.jsonLd) {
    console.log(`\n   JSON-LD Event Data:`);
    console.log(`     Name: ${htmlResult.jsonLd.name}`);
    console.log(`     Date: ${htmlResult.jsonLd.startDate}`);
    console.log(`     Location: ${htmlResult.jsonLd.location?.name}`);
    console.log(`     Availability: ${htmlResult.jsonLd.offers?.availability}`);
    console.log(
      `     Price Range: ${htmlResult.jsonLd.offers?.lowPrice} - ${htmlResult.jsonLd.offers?.highPrice}`,
    );
  }

  // ── Phase 4: Browser Fetch API Tests ──
  console.log(
    `\n🌐 Phase 4: Browser-native fetch ile API endpoint'leri test ediliyor...`,
  );
  const endpoints = getTestEndpoints();

  for (const endpoint of endpoints) {
    console.log(`\n   Testing: ${endpoint.name}`);
    const fetchResult = await testBrowserFetch(page, endpoint);
    results.add(`browser-fetch: ${endpoint.name}`, fetchResult);

    // Small delay between tests
    await new Promise((r) => setTimeout(r, 2000));
  }

  // ── Phase 5: got-scraping API Tests ──
  console.log(
    `\n🔧 Phase 5: got-scraping ile API endpoint'leri test ediliyor...`,
  );

  for (const endpoint of endpoints) {
    console.log(`\n   Testing: ${endpoint.name}`);
    const gotResult = await testGotScraping(cookieMap, endpoint);
    results.add(`got-scraping: ${endpoint.name}`, gotResult);

    // Small delay between tests
    await new Promise((r) => setTimeout(r, 2000));
  }

  // ── Phase 6: Summary ──
  console.log(`\n${"═".repeat(70)}`);
  console.log("📊 TEST SUMMARY");
  console.log(`${"═".repeat(70)}`);

  let anyApiWorked = false;
  for (const entry of results.entries) {
    if (entry.testName.includes("fetch") || entry.testName.includes("got-scraping")) {
      const symbol =
        entry.status === 200
          ? "✅"
          : entry.status === 403
            ? "🔒"
            : entry.status === 404
              ? "❌"
              : "⚠️";
      console.log(
        `  ${symbol} ${entry.testName}: HTTP ${entry.status} (${entry.latencyMs}ms)`,
      );
      if (entry.status === 200 && entry.totalAvailableTickets != null) {
        console.log(
          `     → 🎟️ Toplam müsait bilet: ${entry.totalAvailableTickets}`,
        );
        anyApiWorked = true;
      }
      if (entry.status === 200 && entry.jsonKeys) {
        console.log(`     → JSON keys: ${entry.jsonKeys.join(", ")}`);
      }
    }
  }

  console.log(`\n${"─".repeat(70)}`);
  if (anyApiWorked) {
    console.log(
      "🎉 SONUÇ: Availability API çalışıyor! Yaklaşım 2 uygulanabilir.",
    );
    console.log(
      "   Blok bazlı bilet sayıları ve kategori bilgileri API'den alınabilir.",
    );
  } else {
    console.log(
      "📄 SONUÇ: Availability API bu domain'de çalışmıyor veya erişilemiyor.",
    );
    console.log("   Yaklaşım 1 (HTML scraping) ile devam edilmeli.");
  }
  console.log(`${"═".repeat(70)}\n`);

  // ── Save results ──
  const resultsPath = `stdefrance-api-test-results-${Date.now()}.json`;
  await writeFile(resultsPath, JSON.stringify(results.toJSON(), null, 2));
  console.log(`📁 Sonuçlar kaydedildi: ${resultsPath}`);

  console.log("\nBrowser açık bırakıldı. Ctrl+C ile çıkabilirsin.\n");
}

main().catch(console.error);
