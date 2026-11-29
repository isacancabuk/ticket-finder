import { startQueueProxyHarvester } from "./queueProxyHarvester.js";

// Ticketmaster FR Harvester — ortak çekirdek: queueProxyHarvester.js
// Scheduler/API tarafı: src/primary/utils/frProxyClient.js
startQueueProxyHarvester({
  title: "TICKETMASTER FR Harvester",
  tag: "FR-HARVESTER",
  port: Number(process.env.FR_PROXY_PORT) || 3852,
  sessionDir: "fr-session-puppeteer",
  wwwHost: "www.ticketmaster.fr",
  queueHost: "queues.ticketmaster.fr",
  warmPath: "/fr",
  warmEventUrls: [
    "https://www.ticketmaster.fr/fr/manifestation/muse-billet/idmanif/664145",
    "https://www.ticketmaster.fr/fr/manifestation/blink-182-billet/idmanif/661968",
    "https://www.ticketmaster.fr/fr/manifestation/olivia-rodrigo-billet/idmanif/658509",
  ],
  apiPath: "/api/",
  tmptMaxAgeMin: Number(process.env.FR_TMPT_MAX_AGE_MIN) || 300,
  minGapMs: Number(process.env.FR_PROXY_MIN_GAP_MS) || 8000,
  gapJitterMs: Number(process.env.FR_PROXY_GAP_JITTER_MS) || 2000,
  maxGapMs: Number(process.env.FR_PROXY_MAX_GAP_MS) || 25000,
  // Blok geldiğinde aynı isteği art arda tekrar vurmak yerine hemen soğumaya bırak
  // (env ile açıkça verilmedikçe istek içi retry kapalı)
  blockRetryDelaysMs: process.env.FR_PROXY_BLOCK_RETRY_MS
    ? process.env.FR_PROXY_BLOCK_RETRY_MS.split(",").map((v) => Number(v.trim())).filter((n) => n > 0)
    : [],
  globalCooldownBaseMs: Number(process.env.FR_GLOBAL_COOLDOWN_BASE_MS) || 3 * 60 * 1000,
  globalCooldownMaxMs: Number(process.env.FR_GLOBAL_COOLDOWN_MAX_MS) || 15 * 60 * 1000,
  // Sıraya girme butonu ("Rejoindre la file d'attente") ve sıra hata ekranındaki yeniden
  // sıraya girme butonu ("Obtenir une nouvelle place dans la file" — queues…/error?er=…)
  joinRegex: /^(rejoindre|obtenir une nouvelle place|join the queue|join queue|get a new place)/i,
  eventKeyFromUrl(eventUrl) {
    const seg = new URL(eventUrl).pathname.split("/").filter(Boolean);
    for (const k of ["idmanif", "idpack"]) {
      const i = seg.indexOf(k);
      if (i !== -1 && seg[i + 1]) return `${k}:${seg[i + 1]}`;
    }
    return null;
  },
});
