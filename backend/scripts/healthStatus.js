/**
 * Sistem sağlığını terminale yazar — Telegram'a hiçbir şey göndermez.
 *   node scripts/healthStatus.js
 */
import "../src/loadEnv.js";
import { buildSnapshot } from "../src/shared/health/healthWatchdog.js";
import { renderStatusMessage } from "../src/shared/health/healthRules.js";

const snapshot = await buildSnapshot(Date.now());
const text = renderStatusMessage(snapshot)
  .replace(/<\/?b>/g, "")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&amp;/g, "&");
console.log(text);
process.exit(0);
