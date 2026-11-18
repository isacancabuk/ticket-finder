import express from "express";
import { createPaylogicTelemetrySession } from "../utils/andreTelemetryProvider.js";

const PROXY_PORT = Number(process.env.ANDRE_PROXY_PORT) || 3854;
const KEEP_ALIVE_INTERVAL_MS = 15 * 60 * 1000;

const session = createPaylogicTelemetrySession({ logTag: "ANDRE-HARVESTER" });
const app = express();

app.get("/health", (_req, res) => {
  res.json({ ok: true, port: PROXY_PORT, ...session.getStatus() });
});

app.get("/api/telemetry", async (req, res) => {
  try {
    const forceRefresh = req.query.force === "1" || req.query.force === "true";
    const refreshAfterTs = req.query.after ? Number(req.query.after) : 0;
    const creds = await session.getTelemetry({ forceRefresh, refreshAfterTs });
    res.json({ success: true, ...creds });
  } catch (err) {
    console.error(`[ANDRE-HARVESTER] ❌ Telemetri hatası: ${err.message}`);
    res.status(500).json({ success: false, error: err.message });
  }
});

const server = app.listen(PROXY_PORT, "127.0.0.1", async () => {
  console.log(`[ANDRE-HARVESTER] 🎻 Paylogic Telemetri Proxy başlatıldı: http://127.0.0.1:${PROXY_PORT}`);
  try {
    await session.getTelemetry();
  } catch (err) {
    console.error(`[ANDRE-HARVESTER] ⚠️ İlk ısınma hatası: ${err.message}`);
  }
});

const keepAliveTimer = setInterval(() => {
  session.getTelemetry().catch((err) => {
    console.warn(`[ANDRE-HARVESTER] ⚠️ Keep-alive hatası: ${err.message}`);
  });
}, KEEP_ALIVE_INTERVAL_MS);
keepAliveTimer.unref?.();

async function shutdown() {
  clearInterval(keepAliveTimer);
  server.close();
  await session.close();
  process.exit(0);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
