#!/usr/bin/env node
/**
 * Verifies Primary Ticketmaster cookies loaded via backend/src/loadEnv.js
 * against live availability/quickpicks and manifest endpoints.
 *
 * Usage:
 *   node .agents/skills/refresh-primary-cookies/scripts/verify-cookies.mjs \
 *     --events DE=95871536,ES=1441158375,NL=100580615,PL=325258569,BE=1526392094,SE=1852040169,CH=1727051108,UK=360065667A811BF7,MX=14006549B9C6C87F
 */
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../../..");
const BACKEND_DIR = path.join(REPO_ROOT, "backend");

await import(pathToFileURL(path.join(BACKEND_DIR, "src/loadEnv.js")).href);
const { default: axios } = await import(
  pathToFileURL(path.join(BACKEND_DIR, "node_modules/axios/index.js")).href
);

const DEFAULT_EVENTS = {
  DE: "488042471",
  ES: "1441158375",
  NL: "1280221009",
  PL: "712885958",
  BE: "1526392094",
  SE: "2084373550",
  CH: "1727051108",
  AT: "1808951782",
  DK: "1439148528",
  CZ: "1569048042",
  AE: "1752811338",
  FI: "1285662456",
  UK: "360065667A811BF7",
  AU: "250065036F1C0E53",
  MX: "14006549B9C6C87F",
};

function parseEventsArg(argv) {
  const idx = argv.indexOf("--events");
  if (idx === -1 || !argv[idx + 1]) {
    return { ...DEFAULT_EVENTS };
  }
  const map = {};
  for (const pair of argv[idx + 1].split(",")) {
    const [k, v] = pair.split("=").map((s) => s.trim());
    if (k && v) map[k.toUpperCase()] = v;
  }
  return map;
}

const DOMAIN_SPECS = {
  DE: { type: "eu", region: "DE", tld: "de" },
  ES: { type: "eu", region: "ES", tld: "es", ticketSelectionFallback: true },
  NL: { type: "eu", region: "NL", tld: "nl" },
  PL: { type: "eu", region: "PL", tld: "pl" },
  BE: { type: "eu", region: "BE", tld: "be", ticketSelectionFallback: true },
  SE: { type: "eu", region: "SE", tld: "se" },
  CH: { type: "eu", region: "CH", tld: "ch", ticketSelectionFallback: true },
  AT: { type: "eu", region: "AT", tld: "at" },
  DK: { type: "eu", region: "DK", tld: "dk" },
  CZ: { type: "eu", region: "CZ", tld: "cz" },
  AE: { type: "eu", region: "AE", tld: "ae" },
  FI: { type: "eu", region: "FI", tld: "fi" },
  UK: { type: "qp", host: "www.ticketmaster.co.uk", pub: "pubapi.ticketmaster.co.uk" },
  AU: { type: "qp", host: "www.ticketmaster.com.au", pub: "pubapi.ticketmaster.com" },
  MX: { type: "qp", host: "www.ticketmaster.com.mx", pub: "pubapi.ticketmaster.com.mx" },
};

const events = parseEventsArg(process.argv.slice(2));
let allOk = true;

for (const [domain, spec] of Object.entries(DOMAIN_SPECS)) {
  const eventId = events[domain];
  if (!eventId) continue;

  const key = `TM_${domain}_COOKIE`;
  const cookie = process.env[key] || "";
  const hasBid = cookie.includes("BID=");
  const hasSid = cookie.includes("SID=");
  const hasTmpt = cookie.includes("tmpt=");

  if (spec.type === "eu") {
    const headers = {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      Accept: "application/json, text/plain, */*",
      Referer: `https://www.ticketmaster.${spec.tld}/`,
      Origin: `https://www.ticketmaster.${spec.tld}`,
      Cookie: cookie,
    };

    const [av, mn] = await Promise.all([
      axios.get(
        `https://availability.ticketmaster.${spec.tld}/api/v2/TM_${spec.region}/availability/${eventId}?subChannelId=1`,
        { headers, timeout: 10000, validateStatus: () => true }
      ),
      axios.get(
        `https://availability.ticketmaster.${spec.tld}/api/v2/TM_${spec.region}/manifest/${eventId}`,
        { headers, timeout: 10000, validateStatus: () => true }
      ),
    ]);

    let availStatus = av.status;
    let availInfo = `groups=${av.data?.groups?.length ?? "none"}`;
    let availOk = av.status === 200 && Array.isArray(av.data?.groups);

    if (!availOk && spec.ticketSelectionFallback) {
      const ts = await axios.get(
        `https://availability.ticketmaster.${spec.tld}/api/ticketselection/${eventId}?subChannelId=1`,
        { headers, timeout: 10000, validateStatus: () => true }
      );
      if (ts.status === 200 && Array.isArray(ts.data?.ticketTypes)) {
        availStatus = ts.status;
        availInfo = `ticketTypes=${ts.data.ticketTypes.length}`;
        availOk = true;
      }
    }

    const ok = availOk && mn.status === 200 && Boolean(cookie);
    if (!ok) allOk = false;
    console.log(
      `${key}: ok=${ok} len=${cookie.length} BID=${hasBid} SID=${hasSid} tmpt=${hasTmpt} avail=${availStatus}(${availInfo}) manifest=${mn.status}`
    );
  } else {
    const headers = {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      Accept: "application/json, text/plain, */*",
      Referer: `https://${spec.host}/`,
      Origin: `https://${spec.host}`,
      Cookie: cookie,
    };

    const [qp, mn] = await Promise.all([
      axios.get(
        `https://${spec.host}/api/quickpicks/${eventId}/list?sort=best&offset=0&qty=1&defaultToOne=true&promoted=primary&primary=true&resale=true`,
        { headers, timeout: 10000, validateStatus: () => true }
      ),
      axios.get(`https://${spec.pub}/sdk/static/manifest/v1/${eventId}`, {
        headers,
        timeout: 10000,
        validateStatus: () => true,
      }),
    ]);

    const ok = qp.status === 200 && typeof qp.data?.total === "number" && mn.status === 200 && Boolean(cookie);
    if (!ok) allOk = false;
    console.log(
      `${key}: ok=${ok} len=${cookie.length} BID=${hasBid} SID=${hasSid} tmpt=${hasTmpt} quickpicks=${qp.status}(total=${qp.data?.total ?? "none"}) manifest=${mn.status}`
    );
  }
}

console.log(`ALL_OK=${allOk}`);
if (!allOk) process.exit(1);
