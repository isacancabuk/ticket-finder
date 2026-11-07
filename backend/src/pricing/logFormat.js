import { PRIMARY_SITE, QUANTITIES } from "./core/constants.js";
import { formatEuro } from "./notify/buildPricingTelegramMessage.js";
import { perTicket } from "./core/priceCalc.js";

/* ======================================================================
 * Terminal log bloğu (backend-scheduler.md §15 Karar 1)
 * ====================================================================== */

const pad = (s, n) => String(s).padEnd(n);
const qtyLabel = (q) => (q === 2 ? "2'li" : "4'lü");

/**
 * @param {object} p
 * @param {string} p.site
 * @param {"source"|"target"} p.role
 * @param {object} p.listing
 * @param {Array} p.rows - Bu sitede takip edilen category row'ları
 * @param {object} p.raw - Adaptör sonucu (requestCount, eventTotalListings, note)
 * @param {object} p.summary - summarizeRows sonucu
 * @param {number} p.ms
 * @param {string[]} [p.extraLines] - Bildirim / status satırları
 * @returns {string[]}
 */
export function formatSiteBlock({ site, role, listing, rows, raw, summary, ms, extraLines = [] }) {
  const unit = site === PRIMARY_SITE ? "koltuk" : "ilan";
  const shortId = String(listing.listingId || "").slice(0, 8);
  const lines = [`═══ [pricing:${site}] ${listing.eventFullName} (${shortId}) · ${rows.length} category${role === "source" ? " · source" : ""} ═══`];

  for (const row of rows) {
    const s = summary[row.id];
    if (!s) continue;
    const parts = QUANTITIES.map((q) => {
      const k = q === 2 ? "Dual" : "Quad";
      const price = perTicket(s[`price${k}`], q);
      const count = s[`count${k}`] ?? 0;
      const pool = s.detail[q].pool;
      const value = price == null ? "Aranıyor" : role === "source" ? `ort. ${formatEuro(price)}` : formatEuro(price);
      const counts = role === "source" && pool ? `${pool.length}/${count} ${unit}` : `${count} ${unit}`;
      return `${qtyLabel(q)} ${pad(value, 13)} (${counts})`;
    });
    lines.push(`    ${pad(row.category, 22)} ${parts.join("  ")}`);
  }
  lines.push(`    etkinlik toplamı=${raw.eventTotalListings ?? "–"} ${unit} | ${raw.requestCount} request | ${ms}ms`);
  if (raw.note) lines.push(`    ⚠️ ${raw.note}`);
  lines.push(...extraLines.map((l) => `    ${l}`));
  lines.push(`═══ [/${shortId}] ═══`);
  return lines;
}

export function formatErrorLine({ site, listing, message, consecutiveErrors, nextCheckAt }) {
  const shortId = String(listing.listingId || "").slice(0, 8);
  const next = nextCheckAt ? `tekrar ${Math.round((nextCheckAt.getTime() - Date.now()) / 60000)} dk sonra` : "";
  return `❌ HATA [pricing:${site}] ${listing.eventFullName} (${shortId}): ${message} | ${consecutiveErrors}. hata${next ? `, ${next}` : ""}`;
}

export function formatTime(date) {
  return date.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}
