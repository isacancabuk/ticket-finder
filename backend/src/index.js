import "./loadEnv.js";
import express from "express";
import cors from "cors";

import queryRoutes from "./routes/query.routes.js";
import crmRoutes from "./routes/crm.routes.js";
import authRoutes from "./routes/auth.routes.js";
import secondaryRoutes from "./routes/secondary.routes.js";
import pricingRoutes from "./routes/pricing.routes.js";
import pricingListingsRoutes from "./routes/pricingListings.routes.js";
import eventPrepRoutes from "./routes/eventPrep.routes.js";
import myListingsRoutes from "./routes/myListings.routes.js";
import { startTemplateChangeWatcher } from "./eventPrep/templateChanges.js";
import { startScheduler } from "./primary/scheduler/startScheduler.js";
import { startSecondaryScheduler } from "./secondary/scheduler/startSecondaryScheduler.js";
import { startFansaleOwner } from "./primary/utils/fansaleService.js";
import { startLogMaintenance } from "./shared/logMaintenanceService.js";
import { startHeartbeat } from "./shared/health/heartbeat.js";
import { startHealthWatchdog } from "./shared/health/healthWatchdog.js";
import {
  getNextUKQueryToRun,
  getNextNonUKQueryToRun,
  getNextDEQueryToRun,
  getNextESQueryToRun,
  getNextNLQueryToRun,
  getNextMXQueryToRun,
  getNextFIFAQueryToRun,
  getNextFRQueryToRun,
  getNextFansaleQueryToRun,
  getNextFIFAShopQueryToRun,
  getNextStDefranceQueryToRun,
  getNextITQueryToRun,
  getNextEventimQueryToRun,
} from "./primary/services/getNextQueryToRun.js";

const app = express();

const corsOptions = {
  origin: ["http://localhost:5173", "https://ticket-finder-alpha.vercel.app"],
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "ngrok-skip-browser-warning",
    "Bypass-Tunnel-Reminder",
    "x-admin-token",
  ],
};

app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));

app.use("/api/crm", crmRoutes);
app.use(express.json());

app.use("/api/auth", authRoutes);
app.use("/api/queries", queryRoutes);
app.use("/api/secondary", secondaryRoutes);
app.use("/api/pricing", pricingRoutes);
app.use("/api/pricing-listings", pricingListingsRoutes);
app.use("/api/event-prep", eventPrepRoutes);
app.use("/api/my-listings", myListingsRoutes);

const PORT = process.env.PORT || 4000;
const HOST = "0.0.0.0";
const mode = process.env.RUN_MODE || "all";

if (mode === "all" || mode === "api") {
  app
    .listen(PORT, HOST, () => {
      console.log(`Backend API running on port ${PORT} (host: ${HOST})`);
    })
    .on("error", (err) => {
      if (err.code === "EADDRINUSE") {
        console.error(
          `❌ Port ${PORT} kullanımda — muhtemelen öksüz kalmış eski bir API süreci. ` +
            `Kontrol: lsof -nP -iTCP:${PORT} -sTCP:LISTEN`
        );
        process.exit(1);
      }
      throw err;
    });

  // Start periodic log maintenance (downsampling & cleanup) — every 6 hours
  startLogMaintenance();

  // Etkinlik Hazırlık: şablonların TixStock'ta değişip değişmediği (saatte bir)
  startTemplateChangeWatcher();

  // Sistem sağlığı → Telegram sağlık grubu (yalnızca TELEGRAM_HEALTH_CHAT_ID tanımlıysa)
  if (mode === "api") startHealthWatchdog();
}

// Her sürekli çalışan süreç (scheduler/harvester) .health/<mode>.json heartbeat'i yazar.
// "all" tek süreçte her şeyi çalıştırır (canlıda kullanılmıyor); tek seferlik modlar izlenmez.
if (!["all", "api", "tm_cookie", "viagogo_cookie"].includes(mode)) {
  startHeartbeat(mode, { kind: /_cookie$|_harvester$/.test(mode) ? "harvester" : "scheduler" });
}

if (mode !== "api") {
  console.log(`Starting schedulers for mode: ${mode}`);
}

// Başlatan süreç (nodemon) ölürse bu süreç öksüz kalıp çalışmaya devam eder; terminal kapanmış
// gibi görünür. Bunu terminale yaz ki fark edilsin.
if (process.ppid !== 1) {
  const orphanCheck = setInterval(() => {
    if (process.ppid === 1) {
      clearInterval(orphanCheck);
      console.warn(
        `⚠ [${mode}] Başlatan süreç (nodemon) kapandı, bu süreç öksüz çalışıyor (pid ${process.pid}) — ` +
          new Date().toLocaleString("tr-TR")
      );
    }
  }, 30 * 1000);
  orphanCheck.unref();
}

if (mode === "all" || mode === "uk") {
  startScheduler("uk", getNextUKQueryToRun, 30 * 1000);
}
if (mode === "all" || mode === "non_uk") {
  startScheduler("non-uk", getNextNonUKQueryToRun, 6 * 1000);
}
if (mode === "all" || mode === "de") {
  startScheduler("de", getNextDEQueryToRun, 6 * 1000);
}
if (mode === "all" || mode === "es") {
  startScheduler("es", getNextESQueryToRun, 6 * 1000);
}
if (mode === "all" || mode === "nl") {
  startScheduler("nl", getNextNLQueryToRun, 6 * 1000);
}
if (mode === "all" || mode === "mx") {
  startScheduler("mx", getNextMXQueryToRun, 30 * 1000);
}
if (mode === "tm_cookie") {
  console.log("Primary TM Cookie Harvester (tek seferlik toplu yenileme) çalıştırılıyor...");
  const { refreshPrimaryTmCookies } = await import("./primary/utils/tmCookieHarvester.js");
  const ok = await refreshPrimaryTmCookies({ reason: "manuel çalıştırma", lane: "tm_cookie", force: true });
  process.exit(ok ? 0 : 1);
}
if (mode === "all" || mode === "fifa") {
  startScheduler("fifa", getNextFIFAQueryToRun, 60 * 1000, 30 * 1000);
}
if (mode === "all" || mode === "fr") {
  startScheduler(
    "fr",
    getNextFRQueryToRun,
    Number(process.env.FR_SCHEDULER_TICK_MS) || 25 * 1000,
    Number(process.env.FR_SCHEDULER_JITTER_MS) || 10 * 1000,
  );
}
// Fansale: bu process tarayıcının sahibi olur ve API process'i için proxy açar (port 3853).
// Onay beklenmez (ENTER yok); challenge çıkarsa pencere öne gelir.
if (mode === "fansale") {
  startFansaleOwner({ visible: true, prelaunch: true });
  startScheduler("fansale", getNextFansaleQueryToRun, 60 * 1000, 30 * 1000);
}
if (mode === "all") {
  startFansaleOwner({ visible: false, prelaunch: false });
  startScheduler("fansale", getNextFansaleQueryToRun, 60 * 1000, 30 * 1000);
}
if (mode === "all" || mode === "fifa_shop") {
  startScheduler("fifa-shop", getNextFIFAShopQueryToRun, 60 * 1000, 30 * 1000);
}
if (mode === "fifa_cookie") {
  console.log("FIFA Cookie Harvester (Puppeteer) çalıştırılıyor...");
  import("./primary/fetchers/test-puppeteer.js").catch(console.error);
}
if (mode === "fr_cookie") {
  console.log("Ticketmaster FR Cookie Harvester (Puppeteer) çalıştırılıyor...");
  import("./primary/fetchers/fr-harvester.js").catch(console.error);
}

if (mode === "fifa_shop_cookie") {
  console.log("FIFA Shop Cookie Harvester (Puppeteer) çalıştırılıyor...");
  import("./primary/fetchers/fifa-shop-harvester.js").catch(console.error);
}
if (mode === "all" || mode === "stdefrance") {
  startScheduler("stdefrance", getNextStDefranceQueryToRun, 60 * 1000, 30 * 1000);
}
if (mode === "stdefrance_cookie") {
  console.log("Stade de France Cookie Harvester (Puppeteer) çalıştırılıyor...");
  import("./primary/fetchers/stdefrance-harvester.js").catch(console.error);
}
if (mode === "all" || mode === "italy") {
  startScheduler("italy", getNextITQueryToRun, 20 * 1000, 10 * 1000);
}
if (mode === "ticketone_harvester") {
  console.log("TicketOne Harvester (Port 3849) çalıştırılıyor...");
  import("./primary/fetchers/ticketone-harvester.js").catch(console.error);
}
if (mode === "shop_it_harvester") {
  console.log("TM IT Shop Harvester (Port 3850) çalıştırılıyor...");
  import("./primary/fetchers/shop-it-harvester.js").catch(console.error);
}
if (mode === "andre_harvester") {
  console.log("Andre Rieu (Paylogic) Telemetry Harvester (Port 3854) çalıştırılıyor...");
  import("./primary/fetchers/andre-harvester.js").catch(console.error);
}
if (mode === "all" || mode === "eventim") {
  startScheduler("eventim", getNextEventimQueryToRun, 20 * 1000, 10 * 1000);
}
if (mode === "eventim_harvester") {
  console.log("Eventim DE Harvester (Port 3855) çalıştırılıyor...");
  import("./primary/fetchers/eventim-harvester.js").catch(console.error);
}
if (mode === "tixstock_token_harvester") {
  console.log("TixStock Token Harvester (Etkinlik Hazırlık) çalıştırılıyor...");
  import("./eventPrep/tixstock/tokenHarvester.js").catch(console.error);
}
if (mode === "viagogo_cookie") {
  console.log("Viagogo Cookie Harvester (tek seferlik) çalıştırılıyor...");
  const { refreshViagogoCookies } = await import("./secondary/shared/viagogoHarvester.js");
  const ok = await refreshViagogoCookies("manuel çalıştırma", { force: true });
  process.exit(ok ? 0 : 1);
}
if (mode === "all"|| mode === "viagogo") {
  startSecondaryScheduler("viagogo", 15 * 1000);
}
if (mode === "all"|| mode === "stubhub") {
  startSecondaryScheduler("stubhub", 15 * 1000);
}
if (mode === "all"|| mode === "gigsberg") {
  startSecondaryScheduler("gigsberg", 15 * 1000);
}
if (mode === "all"|| mode === "vivid") {
  startSecondaryScheduler("vivid", 15 * 1000);
}
if (mode === "all"|| mode === "ticombo") {
  startSecondaryScheduler("ticombo", 15 * 1000);
}
if (mode === "all"|| mode === "tixstock") {
  startSecondaryScheduler("tixstock", 15 * 1000);
}