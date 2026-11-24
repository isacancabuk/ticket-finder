/**
 * Sağlık kuralları ve mesaj metinleri — saf fonksiyonlar (I/O yok), test edilebilir.
 *
 * Durumlar: "ok" ✅ · "warn" ⚠️ (sabit mesajda görünür, bildirim yok) · "down" ❌ (bildirim gider)
 */

export const DEFAULT_RULES = {
  staleMs: 90 * 1000, // heartbeat bu kadar eskiyse süreç donmuş/kapalı
  downAfterMin: 20, // scheduler bu kadar dk başarılı kontrol yapamazsa ❌
  errorStreakWarn: 3, // üst üste bu kadar hatalı tick → ⚠️
  tickStuckMin: 10, // tek tick bu kadar dk sürerse ⚠️
  warnEscalateMin: 20, // ⚠️ bu kadar dk kesintisiz sürerse ❌
};

export const STATUS_ICON = { ok: "✅", warn: "⚠️", down: "❌" };
const SEVERITY = { ok: 0, warn: 1, down: 2 };

export function worstStatus(statuses) {
  return statuses.reduce((w, s) => (SEVERITY[s] > SEVERITY[w] ? s : w), "ok");
}

export function formatDuration(ms) {
  const totalMin = Math.floor(Math.max(0, ms) / 60000);
  if (totalMin < 1) return `${Math.max(1, Math.round(ms / 1000))} sn`;
  if (totalMin < 60) return `${totalMin} dk`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h < 48) return m ? `${h} sa ${m} dk` : `${h} sa`;
  return `${Math.floor(h / 24)} gün`;
}

export function formatClock(ts, timeZone = process.env.HEALTH_TZ || undefined) {
  return new Date(ts).toLocaleString("tr-TR", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function shorten(text, max = 160) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * Harvester /health yanıtını yorumlar.
 * @param {{ reachable: boolean, data?: any, error?: string } | null} health
 * @returns {{ status: "ok" | "warn", reason: string | null }}
 */
export function interpretHarvesterHealth(health) {
  if (!health) return { status: "ok", reason: null };
  if (!health.reachable) {
    return { status: "warn", reason: `proxy portu yanıt vermiyor (${shorten(health.error, 60) || "bağlantı yok"})` };
  }
  const d = health.data || {};
  if (d.status === "starting") return { status: "warn", reason: "tarayıcı başlatılıyor / hazır değil" };
  if (d.status === "global_cooldown") return { status: "warn", reason: "global blok aktif (soğuma bekleniyor)" };
  if (d.status === "blocked") {
    return { status: "warn", reason: `site blokladı${d.blockedForSec ? ` (${d.blockedForSec} sn kaldı)` : ""}` };
  }
  if (d.browserAlive === false || d.status === "degraded") return { status: "warn", reason: "tarayıcı kapalı ya da sayfa hazır değil" };
  if (d.status === "error") return { status: "warn", reason: `health hatası: ${shorten(d.error, 80)}` };
  if (d.ready === false) return { status: "warn", reason: "oturum hazır değil" };
  return { status: "ok", reason: null };
}

/**
 * Tek bileşeni değerlendirir (eskalasyon hariç — o watchdog'da, zaman hafızasıyla yapılır).
 *
 * @param {object} comp  components.js girdisi
 * @param {object|null} hb heartbeat dosyası içeriği
 * @param {{ pidAlive: boolean|null, health?: object|null }} probe
 * @param {number} now
 * @param {object} [rules]
 * @returns {{ status: "ok"|"warn"|"down", reason: string|null }}
 */
export function evaluateComponent(comp, hb, probe, now, rules = DEFAULT_RULES) {
  if (!hb) return { status: "down", reason: "hiç çalışmadı (heartbeat yok — terminal açık mı?)" };

  if (hb.exitedAt || probe?.pidAlive === false) {
    const since = hb.exitedAt || hb.lastBeatAt;
    const code = hb.exitCode != null && hb.exitCode !== 0 ? `, çıkış kodu ${hb.exitCode}` : "";
    return { status: "down", reason: `süreç kapalı (kapanış: ${formatClock(since)}${code})` };
  }

  const beatAge = now - hb.lastBeatAt;
  if (beatAge > rules.staleMs) {
    return { status: "down", reason: `${formatDuration(beatAge)} süredir sinyal yok (süreç donmuş olabilir)` };
  }

  const harvesterHealth = comp.healthPort ? interpretHarvesterHealth(probe?.health) : { status: "ok", reason: null };

  if (comp.harvester) return harvesterHealth;

  // ── Scheduler kuralları ──
  const downAfterMs = (comp.downAfterMin ?? rules.downAfterMin) * 60000;
  const okRef = hb.lastOkAt ?? hb.startedAt;
  const sinceOk = now - okRef;
  if (sinceOk > downAfterMs) {
    let why;
    if (hb.blockedSince && (!hb.lastErrorAt || hb.blockedSince > hb.lastErrorAt)) why = `blok: ${shorten(hb.blockedReason)}`;
    else if (hb.lastError) why = `son hata: ${shorten(hb.lastError)}`;
    else if (hb.tickRunningSince) why = `tick ${formatDuration(now - hb.tickRunningSince)} süredir bitmedi`;
    else why = "tick çalışmıyor";
    const head = hb.lastOkAt ? `${formatDuration(sinceOk)} süredir başarılı kontrol yok` : `başladığından beri (${formatDuration(sinceOk)}) başarılı kontrol yok`;
    return { status: "down", reason: `${head} — ${why}` };
  }

  if (hb.tickRunningSince && now - hb.tickRunningSince > rules.tickStuckMin * 60000) {
    return { status: "warn", reason: `tick ${formatDuration(now - hb.tickRunningSince)} süredir sürüyor (takılmış olabilir)` };
  }
  if (hb.consecutiveErrors >= rules.errorStreakWarn) {
    return { status: "warn", reason: `${hb.consecutiveErrors} hata üst üste — son: ${shorten(hb.lastError)}` };
  }
  if (hb.blockedSince) {
    return { status: "warn", reason: `${shorten(hb.blockedReason)} (${formatDuration(now - hb.blockedSince)})` };
  }
  return harvesterHealth;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * @param {{ system: Array<{label,status,reason}>, groups: Array<{label, items: Array<{label,status,reason}>}>, now: number }} snapshot
 * @returns {string} Telegram HTML
 */
export function renderStatusMessage({ system, groups, now }) {
  const lines = [`<b>🖥 Sistem Durumu</b>`, `🕒 Son kontrol: ${formatClock(now)}`, ""];
  const all = [{ label: "Sistem", items: system }, ...groups];
  for (const g of all) {
    const groupStatus = worstStatus(g.items.map((i) => i.status));
    const parts = g.items.map((i) => `${escapeHtml(i.label)} ${STATUS_ICON[i.status]}`).join(" · ");
    lines.push(`${STATUS_ICON[groupStatus]} <b>${escapeHtml(g.label)}</b>: ${parts}`);
    for (const i of g.items) {
      if (i.status !== "ok" && i.reason) lines.push(`   └ ${escapeHtml(i.label)}: ${escapeHtml(i.reason)}`);
    }
  }
  const overall = worstStatus(all.flatMap((g) => g.items.map((i) => i.status)));
  lines.push("");
  lines.push(overall === "ok" ? "Her şey yolunda." : overall === "warn" ? "Uyarılar var, takipte." : "Müdahale gerekiyor.");
  return lines.join("\n");
}

/** Yeni ❌ olan bileşenler için bildirim metni. items: [{ groupLabel, label, reason }] */
export function renderDownAlert(items) {
  const lines = [`🚨 <b>Sistem sorunu</b>`];
  for (const i of items) {
    lines.push(`❌ <b>${escapeHtml(i.groupLabel)}</b> · ${escapeHtml(i.label)} — ${escapeHtml(i.reason || "kapalı")}`);
  }
  return lines.join("\n");
}

/** Silinemeyen (48 sa'ten eski) uyarı mesajının yerine yazılacak metin. */
export function renderResolvedAlert(items, now) {
  const names = items.map((i) => `${i.groupLabel} · ${i.label}`).join(", ");
  return `✅ <b>Düzeldi</b> (${formatClock(now)}): ${escapeHtml(names)}`;
}
