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
  apiPath: "/api/",
  minGapMs: Number(process.env.FR_PROXY_MIN_GAP_MS) || 2500,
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
