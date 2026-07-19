import "dotenv/config";
import express from "express";
import cors from "cors";

import queryRoutes from "./routes/query.routes.js";
import authRoutes from "./routes/auth.routes.js";
import { startScheduler } from "./scheduler/startScheduler.js";
import { initFansaleSession } from "./utils/fansaleBrowserProvider.js";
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
} from "./services/getNextQueryToRun.js";

const app = express();

const corsOptions = {
  origin: ["http://localhost:5173", "https://ticket-finder-alpha.vercel.app"],
  methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "ngrok-skip-browser-warning",
    "Bypass-Tunnel-Reminder",
    "x-admin-token",
  ],
};

app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));

app.use(express.json());

app.use("/api/auth", authRoutes);
app.use("/api/queries", queryRoutes);

const PORT = process.env.PORT || 4000;
const HOST = "0.0.0.0";
const mode = process.env.RUN_MODE || "all";

if (mode === "all" || mode === "uk_api") {
  app.listen(PORT, HOST, () => {
    console.log(`Backend API running on port ${PORT} (host: ${HOST})`);
  });
}

console.log(`Starting schedulers for mode: ${mode}`);

if (mode === "all" || mode === "uk_api") {
  startScheduler("uk", getNextUKQueryToRun, 30 * 1000);
}
if (mode === "all" || mode === "non_uk") {
  startScheduler("non-uk", getNextNonUKQueryToRun, 5 * 1000);
}
if (mode === "all" || mode === "de") {
  startScheduler("de", getNextDEQueryToRun, 5.5 * 1000);
}
if (mode === "all" || mode === "es") {
  startScheduler("es", getNextESQueryToRun, 5 * 1000);
}
if (mode === "all" || mode === "nl") {
  startScheduler("nl", getNextNLQueryToRun, 5 * 1000);
}
if (mode === "all" || mode === "mx") {
  startScheduler("mx", getNextMXQueryToRun, 30 * 1000);
}
if (mode === "all" || mode === "fifa") {
  startScheduler("fifa", getNextFIFAQueryToRun, 60 * 1000, 30 * 1000);
}
if (mode === "all" || mode === "fr") {
  startScheduler("fr", getNextFRQueryToRun, 15 * 1000);
}
if (mode === "fansale") {
  await initFansaleSession();
  startScheduler("fansale", getNextFansaleQueryToRun, 60 * 1000, 30 * 1000);
}
if (mode === "all") {
  startScheduler("fansale", getNextFansaleQueryToRun, 60 * 1000, 30 * 1000);
}
if (mode === "all" || mode === "fifa_shop") {
  startScheduler("fifa-shop", getNextFIFAShopQueryToRun, 60 * 1000, 30 * 1000);
}
if (mode === "fifa_cookie") {
  console.log("FIFA Cookie Harvester (Puppeteer) çalıştırılıyor...");
  import("./fetchers/test-puppeteer.js").catch(console.error);
}
if (mode === "fr_cookie") {
  console.log("Ticketmaster FR Cookie Harvester (Puppeteer) çalıştırılıyor...");
  import("./fetchers/fr-harvester.js").catch(console.error);
}

if (mode === "fifa_shop_cookie") {
  console.log("FIFA Shop Cookie Harvester (Puppeteer) çalıştırılıyor...");
  import("./fetchers/fifa-shop-harvester.js").catch(console.error);
}
if (mode === "all" || mode === "stdefrance") {
  startScheduler("stdefrance", getNextStDefranceQueryToRun, 60 * 1000, 30 * 1000);
}
if (mode === "stdefrance_cookie") {
  console.log("Stade de France Cookie Harvester (Puppeteer) çalıştırılıyor...");
  import("./fetchers/stdefrance-harvester.js").catch(console.error);
}
if (mode === "all" || mode === "italy") {
  startScheduler("italy", getNextITQueryToRun, 60 * 1000, 30 * 1000);
}
if (mode === "ticketone_harvester") {
  console.log("TicketOne Harvester (Port 3849) çalıştırılıyor...");
  import("./fetchers/ticketone-harvester.js").catch(console.error);
}
if (mode === "shop_it_harvester") {
  console.log("TM IT Shop Harvester (Port 3850) çalıştırılıyor...");
  import("./fetchers/shop-it-harvester.js").catch(console.error);
}
