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

/** "13:26" */
export function formatTime(ts, timeZone = process.env.HEALTH_TZ || undefined) {
  return new Date(ts).toLocaleTimeString("tr-TR", { timeZone, hour: "2-digit", minute: "2-digit" });
}

// Saatin okunuşunun son kelimesine göre bulunma eki: 13:26 → "yirmi altı" → 'da, 13:23 → "üç" → 'te
const LOC_SUFFIX = {
  0: "da", 1: "de", 2: "de", 3: "te", 4: "te", 5: "te", 6: "da", 7: "de", 8: "de", 9: "da",
  10: "da", 20: "de", 30: "da", 40: "ta", 50: "de",
};
function locativeSuffix(n) {
  return LOC_SUFFIX[n % 10 || n] ?? "de";
}

/** "13:26'da" */
export function atTime(ts, timeZone) {
  const t = formatTime(ts, timeZone);
  const [h, m] = t.split(":").map(Number);
  return `${t}'${locativeSuffix(m === 0 ? h : m)}`;
}

/**
 * Hata metinlerindeki göreli saniye/dakikaları o anki saate göre gerçek saate çevirir:
 *  "900s sonra tekrar denenecek" → "13:26'da tekrar denenecek"
 *  "(900s)" → "(bitiş 13:26)" · "70s kaldı" → "bitiş 13:26"
 */
export function humanizeRelativeTimes(text, now, timeZone) {
  if (!text) return text;
  const at = (sec) => now + Number(sec) * 1000;
  return String(text)
    .replace(/(\d+)\s?(?:s|sn|saniye)\s+sonra/gi, (_, n) => atTime(at(n), timeZone))
    .replace(/(\d+)\s?(?:dk|dakika)\s+sonra/gi, (_, n) => atTime(at(n * 60), timeZone))
    .replace(/(\d+)\s?(?:s|sn)\s+kaldı/gi, (_, n) => `bitiş ${formatTime(at(n), timeZone)}`)
    .replace(/\((\d+)\s?(?:s|sn)\)/g, (_, n) => `(bitiş ${formatTime(at(n), timeZone)})`);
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
export function interpretHarvesterHealth(health, now = Date.now()) {
  if (!health) return { status: "ok", reason: null };
  if (!health.reachable) {
    return { status: "warn", reason: `proxy portu yanıt vermiyor (${shorten(health.error, 60) || "bağlantı yok"})` };
  }
  const d = health.data || {};
  if (d.status === "starting") return { status: "warn", reason: "tarayıcı başlatılıyor / hazır değil" };
  if (d.status === "global_cooldown") {
    const until = d.globalBlock?.untilIso ? Date.parse(d.globalBlock.untilIso) : null;
    return { status: "warn", reason: `global blok aktif${until ? ` (bitiş ${formatTime(until)})` : " (soğuma bekleniyor)"}` };
  }
  if (d.status === "blocked") {
    return { status: "warn", reason: `site blokladı${d.blockedForSec ? ` (bitiş ${formatTime(now + d.blockedForSec * 1000)})` : ""}` };
  }
  if (d.globalBlock?.active) {
    const until = d.globalBlock.untilIso
      ? Date.parse(d.globalBlock.untilIso)
      : d.globalBlock.retryInSec
        ? now + d.globalBlock.retryInSec * 1000
        : null;
    return { status: "warn", reason: `global blok aktif${until ? ` (bitiş ${formatTime(until)})` : ""}` };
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
 * @returns {{ status: "ok"|"warn"|"down", reason: string|null, kind?: string, since?: number }}
 *   kind: "missing" | "exited" → süreç hiç yok/kapandı (güncelleme sırasında normal; uyarı gecikmeli gider)
 *   since: durumun başladığı an — mesajda "(X süredir)" olarak bir kez gösterilir
 */
export function evaluateComponent(comp, hb, probe, now, rules = DEFAULT_RULES) {
  if (!hb) return { status: "down", kind: "missing", reason: "hiç çalışmadı (heartbeat yok — terminal açık mı?)" };

  if (hb.exitedAt || probe?.pidAlive === false) {
    const since = hb.exitedAt || hb.lastBeatAt;
    // 130 = Ctrl+C (SIGINT). Diğer kodlar yalnızca bilgi amaçlı.
    const how = hb.exitCode === 130 ? ", Ctrl+C" : hb.exitCode ? `, çıkış kodu ${hb.exitCode}` : "";
    return { status: "down", kind: "exited", since, reason: `süreç kapalı (kapanış ${formatTime(since)}${how})` };
  }

  const beatAge = now - hb.lastBeatAt;
  if (beatAge > rules.staleMs) {
    return { status: "down", kind: "stale", since: hb.lastBeatAt, reason: "sinyal yok (süreç donmuş olabilir)" };
  }

  const harvesterHealth = comp.healthPort ? interpretHarvesterHealth(probe?.health, now) : { status: "ok", reason: null };

  if (comp.harvester) return harvesterHealth;

  // ── Scheduler kuralları ──
  const downAfterMs = (comp.downAfterMin ?? rules.downAfterMin) * 60000;
  const okRef = hb.lastOkAt ?? hb.startedAt;
  const sinceOk = now - okRef;
  if (sinceOk > downAfterMs) {
    let why;
    if (hb.blockedSince && (!hb.lastErrorAt || hb.blockedSince > hb.lastErrorAt)) why = `blok: ${shorten(hb.blockedReason)}`;
    else if (hb.lastError) why = `son hata: ${shorten(hb.lastError)}`;
    else if (hb.tickRunningSince) why = `tick bitmiyor (başlangıç ${formatTime(hb.tickRunningSince)})`;
    else why = "tick çalışmıyor";
    const head = hb.lastOkAt ? `son başarılı kontrol ${formatTime(hb.lastOkAt)}` : "başladığından beri başarılı kontrol yok";
    return { status: "down", kind: "noSuccess", since: okRef, reason: `${head} — ${why}` };
  }

  if (hb.tickRunningSince && now - hb.tickRunningSince > rules.tickStuckMin * 60000) {
    return { status: "warn", since: hb.tickRunningSince, reason: "tick bitmiyor (takılmış olabilir)" };
  }
  if (hb.consecutiveErrors >= rules.errorStreakWarn) {
    return { status: "warn", reason: `${hb.consecutiveErrors} hata üst üste — son: ${shorten(hb.lastError)}` };
  }
  if (hb.blockedSince) {
    return { status: "warn", since: hb.blockedSince, reason: shorten(hb.blockedReason) };
  }
  return harvesterHealth;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Neden + (varsa) tek bir "(X süredir)" */
function describe(item, now) {
  const dur = item.since && now - item.since >= 60000 ? ` (${formatDuration(now - item.since)} süredir)` : "";
  return `${item.reason || "kapalı"}${dur}`;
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
    const bad = g.items.filter((i) => i.status !== "ok");
    // Sorun yoksa sadece "OK"; varsa yalnızca düşen bileşenler ve nedenleri
    const summary = bad.length ? bad.map((i) => `${escapeHtml(i.label)} ${STATUS_ICON[i.status]}`).join(" · ") : "OK";
    lines.push(`${STATUS_ICON[groupStatus]} <b>${escapeHtml(g.label)}</b>: ${summary}`);
    for (const i of bad) {
      if (i.reason) lines.push(`   └ ${escapeHtml(i.label)}: ${escapeHtml(describe(i, now))}`);
    }
  }
  const overall = worstStatus(all.flatMap((g) => g.items.map((i) => i.status)));
  lines.push("");
  lines.push(overall === "ok" ? "Her şey yolunda." : overall === "warn" ? "Uyarılar var, takipte." : "Müdahale gerekiyor.");
  return lines.join("\n");
}

/** Yeni ❌ olan bileşenler için bildirim metni. items: [{ groupLabel, label, reason }] */
export function renderDownAlert(items, now = Date.now()) {
  const lines = [`🚨 <b>Sistem sorunu</b>`];
  for (const i of items) {
    lines.push(`❌ <b>${escapeHtml(i.groupLabel)}</b> · ${escapeHtml(i.label)} — ${escapeHtml(describe(i, now))}`);
  }
  return lines.join("\n");
}

/** Silinemeyen (48 sa'ten eski) uyarı mesajının yerine yazılacak metin. */
export function renderResolvedAlert(items, now) {
  const names = items.map((i) => `${i.groupLabel} · ${i.label}`).join(", ");
  return `✅ <b>Düzeldi</b> (${formatClock(now)}): ${escapeHtml(names)}`;
}

/**
 * Süreç içindeki sitelerin (heartbeat.sites) durumu. Süreç zaten ❌ ise boş döner (aynı sorun iki kez yazılmasın).
 * Yalnızca hâlâ denenen (son hatası yakın zamanda olan) ve art arda hata veren siteler raporlanır.
 *
 * @returns {Array<{ key: string, label: string, status: "warn"|"down", reason: string, since: number }>}
 */
export function evaluateSites(comp, hb, compStatus, now, rules = DEFAULT_RULES) {
  if (!hb?.sites || compStatus === "down") return [];
  const downAfterMs = (comp.downAfterMin ?? rules.downAfterMin) * 60000;
  const recentMs = Math.max(30 * 60000, downAfterMs);
  const out = [];
  for (const [key, s] of Object.entries(hb.sites)) {
    if (!s.consecutiveErrors || !s.lastErrorAt || now - s.lastErrorAt > recentMs) continue;
    if (s.consecutiveErrors < rules.errorStreakWarn) continue;
    const since = s.firstErrorAt ?? s.lastErrorAt;
    const head = s.lastOkAt ? `son başarılı kontrol ${formatTime(s.lastOkAt)}` : "başarılı kontrol yok";
    out.push({
      key: `${comp.mode}:${key}`,
      label: `${comp.label} › ${s.label || key}`,
      status: now - since > downAfterMs ? "down" : "warn",
      reason: `${head} — ${s.consecutiveErrors} hata üst üste, son: ${shorten(s.lastError)}`,
      since,
    });
  }
  return out;
}
