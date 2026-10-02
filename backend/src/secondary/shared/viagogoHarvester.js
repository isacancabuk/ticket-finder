import { connect } from "puppeteer-real-browser";
import { exec } from "child_process";
import fs from "fs";
import path from "path";
import { applyHarvestedViagogoSession } from "./viagogoCookieStore.js";

/* ======================================================================
 * On-demand Viagogo (stubhub.com) Cookie Harvester
 *
 * Tarayıcı sürekli açık durmaz. Availability isteği bloklandığında
 * (DataDome / AWS WAF) Chrome açılır ve manuel akış taklit edilir:
 *   1. Event sayfası açılır, "How many tickets?" modalında Continue'ya basılır
 *   2. Sağ üstteki quantity dropdown'ı değiştirilir → site POST /event/... API isteği atar
 *   3. Bu istek 200 dönünce cookie'ler + tarayıcının gerçek User-Agent'ı store'a yazılır
 * API isteğinin başarılı olması cookie'lerin gerçekten çalıştığının kanıtıdır.
 * ====================================================================== */

const EVENT_ID = "161041699";
const TARGET_URL =
  `https://www.stubhub.com/olivia-rodrigo-barcelona-tickets-5-2-2027/event/${EVENT_ID}/?backUrl=%2Folivia-rodrigo-tickets%2Fperformer%2F101864867`;
const ISOLATED_SESSION_DIR = path.resolve("viagogo-session-puppeteer");

const PAGE_READY_TIMEOUT_MS = 90 * 1000;    // Event sayfasının açılması (veya doğrulama ekranından dönmesi) için bekleme
const API_FLOW_TIMEOUT_MS = 2 * 60 * 1000;  // Quantity değişimi → 200 API cevabı için toplam süre (doğrulama ekranı dahil)
const API_WAIT_PER_ATTEMPT_MS = 30 * 1000;  // Her quantity değişiminden sonra API cevabı için bekleme
const QUANTITY_ATTEMPTS = 3;
const CAPTCHA_TIMEOUT_MS = 3 * 60 * 1000;   // Captcha çıkarsa manuel çözüm için bekleme
const POLL_INTERVAL_MS = 1000;

const MIN_SUCCESS_INTERVAL_MS = 2 * 60 * 1000; // Başarılı harvest sonrası tekrar harvest için min. süre
const FAILURE_COOLDOWN_MS = 5 * 60 * 1000;     // Başarısız harvest sonrası bekleme

let activeHarvestPromise = null;
let lastSuccessAt = 0;
let lastFailureAt = 0;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function clearCrashState(sessionDir) {
  try {
    const prefPath = path.join(sessionDir, "Default", "Preferences");
    if (fs.existsSync(prefPath)) {
      const data = JSON.parse(fs.readFileSync(prefPath, "utf-8"));
      if (data.profile) {
        data.profile.exit_type = "Normal";
        data.profile.exited_cleanly = true;
      }
      fs.writeFileSync(prefPath, JSON.stringify(data));
    }
  } catch {}
}

function getFrontmostApp() {
  return new Promise((resolve) => {
    exec(
      `osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true'`,
      (err, stdout) => resolve(err ? null : stdout.trim() || null)
    );
  });
}

/**
 * Odağı önceki uygulamaya geri ver. Chrome'u GİZLEME: gizlenen/küçülen pencerede
 * sayfa throttle ediliyor ve harvester pencere açılana kadar takılıyor.
 */
function restoreFocusOnMac(previousApp) {
  if (!previousApp) return;
  exec(
    `osascript -e 'tell application "System Events" to set frontmost of process "${previousApp}" to true'`,
    () => {}
  );
}

async function getStubhubCookies(page) {
  let cookies = [];
  try {
    const client = await page.target().createCDPSession();
    const res = await client.send("Network.getAllCookies");
    cookies = res.cookies || [];
  } catch {
    cookies = await page.cookies().catch(() => []);
  }
  return cookies.filter((c) => (c.domain || "").replace(/^\./, "").endsWith("stubhub.com"));
}

/** Chrome penceresini ekrana getir (captcha'yı manuel çözebilmek için) */
async function bringWindowOnScreen(page) {
  try {
    const client = await page.target().createCDPSession();
    const { windowId } = await client.send("Browser.getWindowForTarget");
    await client.send("Browser.setWindowBounds", {
      windowId,
      bounds: { left: 100, top: 100, width: 1280, height: 900, windowState: "normal" },
    });
  } catch (err) {
    console.warn(`[viagogo-harvester] Pencere ekrana getirilemedi: ${err.message}`);
  }
}

/** DataDome captcha sayfada mı */
async function hasCaptcha(page) {
  return page
    .evaluate(
      () =>
        !!document.querySelector(
          'iframe[src*="captcha-delivery.com"], iframe[src*="geo.captcha"], #captcha-container'
        )
    )
    .catch(() => false);
}

/**
 * Event sayfası açılana kadar bekle. Captcha çıkarsa pencereyi ekrana getirip
 * manuel çözüm için CAPTCHA_TIMEOUT_MS kadar bekler.
 * Not: index-data script'i hydration sonrası DOM'dan kaldırılıyor, sinyal olarak başlık da kullanılır.
 */
async function waitForEventPage(page) {
  let deadline = Date.now() + PAGE_READY_TIMEOUT_MS;
  let captchaNotified = false;

  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);

    if (await hasCaptcha(page)) {
      if (!captchaNotified) {
        captchaNotified = true;
        deadline = Date.now() + CAPTCHA_TIMEOUT_MS;
        console.warn(`[viagogo-harvester] 🧩 DataDome captcha çıktı — Chrome penceresi ekrana getiriliyor, ${CAPTCHA_TIMEOUT_MS / 60000} dk bekleniyor`);
        await bringWindowOnScreen(page);
      }
      continue;
    }

    const ready = await page
      .evaluate(
        () =>
          location.hostname.endsWith("stubhub.com") &&
          (!!document.getElementById("index-data") || /\| StubHub$/i.test(document.title))
      )
      .catch(() => false);
    if (ready) return;
  }

  throw new Error(
    captchaNotified ? "Captcha süresinde çözülmedi" : "Event sayfası zaman aşımında açılmadı"
  );
}

/**
 * Görünür ve metni regex'e uyan ilk elemana gerçek mouse ile tıkla.
 * @returns {Promise<string|null>} Tıklanan elemanın metni, bulunamazsa null
 */
async function clickByText(page, selector, pattern) {
  const target = await page
    .evaluate(
      (sel, src, flags) => {
        const re = new RegExp(src, flags);
        for (const el of document.querySelectorAll(sel)) {
          const text = (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ");
          if (!re.test(text)) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          return { text, x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
        return null;
      },
      selector,
      pattern.source,
      pattern.flags
    )
    .catch(() => null);

  if (!target) return null;
  await page.mouse.move(target.x + (Math.random() * 6 - 3), target.y + (Math.random() * 6 - 3), {
    steps: 8 + Math.floor(Math.random() * 8),
  });
  await sleep(120 + Math.random() * 200);
  await page.mouse.click(target.x, target.y);
  return target.text;
}

/** "How many tickets?" modalı çıktıysa Continue'ya bas */
async function dismissQuantityModal(page) {
  for (let i = 0; i < 5; i++) {
    const clicked = await clickByText(page, "button", /^Continue$/i);
    if (clicked) {
      console.log("[viagogo-harvester]    ✓ Quantity modalı geçildi (Continue)");
      await sleep(1500 + Math.random() * 1000);
      return;
    }
    await sleep(1000);
  }
  console.log("[viagogo-harvester]    ℹ Quantity modalı çıkmadı, devam ediliyor");
}

/**
 * Sitenin POST /event/{id} API cevaplarını dinle. Doğrulama ekranına gidip dönülse bile
 * 200 cevabı hangi anda gelirse yakalanır.
 */
function watchListingApi(page) {
  const state = { lastStatus: null, okAt: 0 };
  page.on("response", (res) => {
    try {
      if (res.request().method() === "POST" && res.url().includes(`/event/${EVENT_ID}`)) {
        state.lastStatus = res.status();
        if (res.status() === 200) state.okAt = Date.now();
      }
    } catch {}
  });
  return state;
}

/** Sağ üstteki quantity dropdown'ını farklı bir değere çek */
async function changeQuantity(page) {
  const current = await clickByText(page, "[role='combobox'], button", /^\d+ tickets?$/i);
  if (!current) {
    console.log("[viagogo-harvester]    ⚠ Quantity dropdown'ı bulunamadı");
    return false;
  }
  await sleep(700 + Math.random() * 500);

  const nextLabel = parseInt(current, 10) === 1 ? /^2 tickets$/i : /^1 ticket$/i;
  const picked = await clickByText(page, "[role='option'], [role='menuitem'], li, div", nextLabel);
  if (!picked) {
    console.log("[viagogo-harvester]    ⚠ Quantity seçeneği bulunamadı");
    await page.keyboard.press("Escape").catch(() => {});
    return false;
  }
  console.log(`[viagogo-harvester]    ✓ Quantity değiştirildi: ${current} → ${picked}`);
  return true;
}

/**
 * Quantity değiştirip sitenin API isteğinin 200 dönmesini bekle.
 * Quantity değişimi bazen doğrulama ekranına gidip geri dönüyor; bu durumda sayfanın
 * dönmesi beklenir ve gerekirse quantity tekrar değiştirilir.
 */
async function triggerListingApiRequest(page, apiState) {
  const deadline = Date.now() + API_FLOW_TIMEOUT_MS;
  let attempts = 0;

  while (Date.now() < deadline && !apiState.okAt && attempts < QUANTITY_ATTEMPTS) {
    attempts++;
    await waitForEventPage(page);
    await dismissQuantityModal(page);
    if (apiState.okAt) break;

    if (!(await changeQuantity(page))) {
      await sleep(2000);
      continue;
    }

    let verificationLogged = false;
    const attemptDeadline = Math.min(deadline, Date.now() + API_WAIT_PER_ATTEMPT_MS);
    while (Date.now() < attemptDeadline && !apiState.okAt) {
      await sleep(POLL_INTERVAL_MS);
      if (!verificationLogged && !page.url().includes(`/event/${EVENT_ID}`)) {
        verificationLogged = true;
        console.log("[viagogo-harvester]    ⏳ Doğrulama ekranına gidildi, geri dönmesi bekleniyor...");
      }
    }

    if (!apiState.okAt) {
      console.log(
        `[viagogo-harvester]    ⚠ ${attempts}. denemede 200 API cevabı gelmedi` +
          (apiState.lastStatus ? ` (son status ${apiState.lastStatus})` : "")
      );
    }
  }

  if (!apiState.okAt) {
    throw new Error(
      apiState.lastStatus
        ? `Site API isteği 200 dönmedi (son status ${apiState.lastStatus})`
        : "Quantity değişimi sonrası site API isteği gelmedi"
    );
  }
  console.log("[viagogo-harvester]    ✓ Site API isteği 200 döndü");
}

async function harvestFromBrowser() {
  const start = Date.now();
  console.log(`[viagogo-harvester] 🌐 Chrome açılıyor, cookie toplanacak: ${TARGET_URL}`);

  clearCrashState(ISOLATED_SESSION_DIR);
  const previousApp = await getFrontmostApp();

  const { browser, page } = await connect({
    headless: false,
    turnstile: true,
    args: [
      "--test-type",
      "--hide-crash-restore-bubble",
      "--disable-session-crashed-bubble",
      `--user-data-dir=${ISOLATED_SESSION_DIR}`,
      "--window-position=-2400,-2400",
      "--window-size=1440,900",
      // Pencere arka planda / ekran dışındayken sayfanın yavaşlatılmasını engelle
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  });

  restoreFocusOnMac(previousApp);

  try {
    const identity = await page.evaluate(() => {
      const uad = navigator.userAgentData;
      return {
        userAgent: navigator.userAgent,
        secChUa: uad ? uad.brands.map((b) => `"${b.brand}";v="${b.version}"`).join(", ") : null,
        secChUaPlatform: uad ? `"${uad.platform}"` : null,
      };
    });

    const apiState = watchListingApi(page);

    await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 45000 }).catch((err) => {
      console.warn(`[viagogo-harvester] goto uyarısı: ${err.message}`);
    });

    await waitForEventPage(page);
    await sleep(1500 + Math.random() * 1000);

    await triggerListingApiRequest(page, apiState);
    await sleep(1000);

    const cookies = await getStubhubCookies(page);
    const names = new Set(cookies.map((c) => c.name));
    if (!names.has("datadome")) {
      throw new Error("datadome cookie'si bulunamadı");
    }

    await browser.close().catch(() => {});

    applyHarvestedViagogoSession({ cookies, ...identity });

    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    console.log(
      `[viagogo-harvester] 🎉 ${cookies.length} cookie toplandı (${elapsed}s) — datadome ✅ aws-waf-token ${names.has("aws-waf-token") ? "✅" : "—"}`
    );
    console.log(`[viagogo-harvester]    User-Agent: ${identity.userAgent}`);
    return true;
  } catch (err) {
    await browser.close().catch(() => {});
    throw err;
  }
}

/**
 * Bloklanan bir istekten sonra çağrılır. Gerekirse Chrome açıp cookie toplar.
 * Aynı anda tek harvest çalışır; diğer çağıranlar aynı sonucu bekler.
 *
 * @param {string} reason - Log için tetikleyen sebep
 * @param {object} [opts]
 * @param {boolean} [opts.force] - Cooldown / min interval kontrollerini atla (manuel çalıştırma)
 * @returns {Promise<boolean>} Yeni cookie'ler alındıysa true
 */
export async function refreshViagogoCookies(reason = "", { force = false } = {}) {
  if (activeHarvestPromise) {
    console.log("[viagogo-harvester] ⏳ Harvest zaten çalışıyor, sonucu bekleniyor...");
    return activeHarvestPromise;
  }

  if (!force) {
    const sinceSuccess = Date.now() - lastSuccessAt;
    if (sinceSuccess < MIN_SUCCESS_INTERVAL_MS) {
      console.warn(
        `[viagogo-harvester] ⚠ ${Math.round(sinceSuccess / 1000)}s önce cookie toplandı ama istek yine bloklandı — tekrar harvest yapılmıyor`
      );
      return false;
    }
    const sinceFailure = Date.now() - lastFailureAt;
    if (sinceFailure < FAILURE_COOLDOWN_MS) {
      console.warn(
        `[viagogo-harvester] ⚠ Son harvest başarısızdı, cooldown'da (${Math.round((FAILURE_COOLDOWN_MS - sinceFailure) / 1000)}s kaldı)`
      );
      return false;
    }
  }

  console.log(`[viagogo-harvester] 🔁 Cookie yenileme tetiklendi${reason ? `: ${reason}` : ""}`);

  activeHarvestPromise = (async () => {
    try {
      await harvestFromBrowser();
      lastSuccessAt = Date.now();
      return true;
    } catch (err) {
      lastFailureAt = Date.now();
      console.error(
        `[viagogo-harvester] ❌ Harvest başarısız: ${err.message} — ${FAILURE_COOLDOWN_MS / 60000} dk sonra tekrar denenecek`
      );
      return false;
    } finally {
      activeHarvestPromise = null;
    }
  })();

  return activeHarvestPromise;
}
