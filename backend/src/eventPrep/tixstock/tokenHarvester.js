/**
 * TixStock Token Harvester (RUN_MODE=tixstock_token_harvester, `npm run harvester:tixstock`).
 *
 * TixStock resmi kalıcı token verene kadar geçici çözüm (docs/event-prep/backend.md §Token):
 *   1. Ayrı profilli normal bir Chrome penceresinde my.tixstock.com açılır.
 *      Girişi kullanıcı kendisi yapar (şifre / doğrulama koda girilmez).
 *   2. Her 15 sn'de panelin localStorage.authData.token değeri okunur.
 *   3. Değer dosyadakinden farklıysa TixStock API'sinde denenir; geçerliyse
 *      backend/ListingTokens.env'ye yazılır. Backend dosyayı her istekte okuduğu için yeniden başlatma gerekmez.
 *   4. Dosyadaki token 10 dk'da bir denenir; 401 gelirse "tekrar giriş yapın" uyarısı loglanır.
 *
 * Chrome bu süreçten bağımsız açılır (detached): harvester yeniden başlasa da pencere ve oturum kalır,
 * yeni süreç aynı Chrome'a bağlanır. Profil: backend/tixstock-session-chrome (git dışı).
 * Token değeri hiçbir yere loglanmaz. Telegram bildirimi yok.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync, chmodSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer";
import { LISTING_TOKENS_PATH, getTixstockSessionToken } from "./tokenStore.js";
import { tixstockRequest } from "./client.js";

const TAG = "[TIXSTOCK-TOKEN]";
const PANEL_URL = "https://my.tixstock.com/";
const PANEL_HOST = "my.tixstock.com";
const DEBUG_PORT = Number(process.env.TIXSTOCK_HARVESTER_DEBUG_PORT) || 9236;
const PROFILE_DIR = path.join(path.dirname(LISTING_TOKENS_PATH), "tixstock-session-chrome");
const CHROME_PATH =
  process.env.TIXSTOCK_CHROME_PATH ||
  (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "/usr/bin/google-chrome");

const TICK_MS = 15 * 1000;
const REVALIDATE_MS = 10 * 60 * 1000;
const REOPEN_TAB_MS = 2 * 60 * 1000;
const TOKEN_KEY = "TIXSTOCK_SESSION_TOKEN";

let browser = null;
let lastState = "";
let lastValidatedAt = 0;
let lastRejected = ""; // geçersiz bulunan aday (tekrar tekrar denenmesin)
let lastTabOpenAt = 0;
let stopping = false;

/** Aynı durum mesajını her tick'te tekrar yazmamak için */
function report(state, message, level = "log") {
  if (state === lastState) return;
  lastState = state;
  console[level](`${TAG} ${new Date().toLocaleTimeString("tr-TR")} ${message}`);
}

// ── Chrome ─────────────────────────────────────────────────────────────

async function tryConnect() {
  try {
    return await puppeteer.connect({ browserURL: `http://127.0.0.1:${DEBUG_PORT}`, defaultViewport: null });
  } catch {
    return null;
  }
}

function launchChrome() {
  if (!existsSync(CHROME_PATH)) {
    throw new Error(`Chrome bulunamadı: ${CHROME_PATH} (TIXSTOCK_CHROME_PATH ile değiştirilebilir)`);
  }
  const child = spawn(
    CHROME_PATH,
    [
      `--user-data-dir=${PROFILE_DIR}`,
      `--remote-debugging-port=${DEBUG_PORT}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-crash-restore-bubble",
      PANEL_URL,
    ],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
}

async function ensureBrowser() {
  if (browser?.connected) return browser;
  browser = await tryConnect();
  if (!browser) {
    console.log(`${TAG} Chrome açılıyor (profil: ${path.basename(PROFILE_DIR)}, port ${DEBUG_PORT})`);
    launchChrome();
    for (let i = 0; i < 20 && !browser; i++) {
      await new Promise((r) => setTimeout(r, 500));
      browser = await tryConnect();
    }
    if (!browser) throw new Error("Chrome'a bağlanılamadı");
  }
  browser.on("disconnected", () => {
    browser = null;
    if (!stopping) report("chrome-closed", "Chrome kapandı; bir sonraki kontrolde yeniden açılacak", "warn");
  });
  return browser;
}

/** my.tixstock.com sekmesi; yoksa (2 dk'da bir en fazla) yenisini açar */
async function findPanelPage(b) {
  const pages = await b.pages();
  const panel = pages.find((p) => {
    try {
      return new URL(p.url()).host === PANEL_HOST;
    } catch {
      return false;
    }
  });
  if (panel) return panel;
  if (Date.now() - lastTabOpenAt > REOPEN_TAB_MS) {
    lastTabOpenAt = Date.now();
    const page = await b.newPage();
    await page.goto(PANEL_URL, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
    return page;
  }
  return null;
}

async function readPanelToken(page) {
  return page
    .evaluate(() => {
      try {
        return JSON.parse(localStorage.getItem("authData") || "null")?.token || null;
      } catch {
        return null;
      }
    })
    .catch(() => null);
}

// ── Token doğrulama ve dosya ───────────────────────────────────────────

/** @returns {Promise<"ok"|"invalid"|"unknown">} */
async function validate(token) {
  try {
    await tixstockRequest("GET", "inventory/options", { token });
    return "ok";
  } catch (err) {
    return err.code === "TIXSTOCK_TOKEN_INVALID" ? "invalid" : "unknown";
  }
}

/** ListingTokens.env içindeki satırı değiştirir (yorumlar korunur); atomik yazar, izin 600 */
function writeToken(token) {
  let text = existsSync(LISTING_TOKENS_PATH) ? readFileSync(LISTING_TOKENS_PATH, "utf8") : "";
  const line = `${TOKEN_KEY}=${token}`;
  const re = new RegExp(`^${TOKEN_KEY}=.*$`, "m");
  text = re.test(text) ? text.replace(re, line) : `${text}${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`;
  const tmp = `${LISTING_TOKENS_PATH}.tmp-${process.pid}`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, LISTING_TOKENS_PATH);
  chmodSync(LISTING_TOKENS_PATH, 0o600);
}

// ── Döngü ──────────────────────────────────────────────────────────────

async function tick() {
  const b = await ensureBrowser();
  const page = await findPanelPage(b);
  if (!page) {
    report("no-tab", "TixStock sekmesi yok; açılması bekleniyor");
    return;
  }

  const panelToken = await readPanelToken(page);
  const fileToken = getTixstockSessionToken();

  if (!panelToken) {
    report("logged-out", "Chrome penceresinde TixStock'a giriş yapın (token bekleniyor)");
    return;
  }

  if (panelToken !== fileToken) {
    if (panelToken === lastRejected) return;
    const result = await validate(panelToken);
    if (result === "ok") {
      writeToken(panelToken);
      lastValidatedAt = Date.now();
      lastRejected = "";
      lastState = "";
      report("saved", `✅ Yeni token doğrulandı ve ListingTokens.env'ye yazıldı (${panelToken.length} karakter)`);
    } else if (result === "invalid") {
      lastRejected = panelToken;
      report("panel-invalid", "⚠ Paneldeki token TixStock'ta geçersiz; panelden çıkış yapıp tekrar giriş yapın", "warn");
    } else {
      report("unreachable", "TixStock API'sine ulaşılamadı; tekrar denenecek", "warn");
    }
    return;
  }

  if (Date.now() - lastValidatedAt < REVALIDATE_MS) return;
  const result = await validate(fileToken);
  if (result === "ok") {
    lastValidatedAt = Date.now();
    report("valid", "✅ Token geçerli (oturum açık)");
  } else if (result === "invalid") {
    lastValidatedAt = Date.now(); // yeni giriş gelene kadar 10 dk'da bir denenir (panel token'ı değişince hemen)
    report("expired", "⚠ Token süresi dolmuş; Chrome penceresinde TixStock'a tekrar giriş yapın", "warn");
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
  } else {
    lastValidatedAt = Date.now() - REVALIDATE_MS + 60_000; // 1 dk sonra tekrar dene
    report("unreachable", "TixStock API'sine ulaşılamadı; tekrar denenecek", "warn");
  }
}

async function loop() {
  while (!stopping) {
    try {
      await tick();
    } catch (err) {
      report(`error:${err.message}`, `❌ ${err.message}`, "error");
    }
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
}

async function shutdown() {
  stopping = true;
  // Chrome'u kapatmıyoruz: oturum açık kalsın, sonraki çalıştırma aynı pencereye bağlanır
  await browser?.disconnect().catch(() => {});
  process.exit(0);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

console.log(`${TAG} TixStock Token Harvester başladı → ${path.relative(process.cwd(), LISTING_TOKENS_PATH) || LISTING_TOKENS_PATH}`);
loop();
