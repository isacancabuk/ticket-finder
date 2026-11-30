/**
 * Sistem sağlığı watchdog'u — API sürecinde (RUN_MODE=api) çalışır, TELEGRAM_HEALTH_CHAT_ID
 * tanımlıysa başlar.
 *
 *  1. Her dakika heartbeat dosyalarını, süreçleri, harvester /health'lerini, DB'yi ve tüneli kontrol eder.
 *  2. Gruptaki sabitlenmiş (pinned) durum mesajını sessizce düzenler.
 *  3. Bir bileşen ❌ olunca (2 kontrol üst üste) bildirimli uyarı yollar; düzelince (2 kontrol üst üste)
 *     o uyarı mesajını siler.
 *  4. İzleme uzun süre kesildiyse (elektrik/internet) yeniden başlarken bunu gruba yazar.
 *
 * Durum (mesaj id'leri, açık uyarılar) `.health/watchdog-state.json`'da tutulur; API yeniden
 * başlasa da aynı mesaj düzenlenir ve aynı sorun için ikinci uyarı gitmez.
 */
import fs from "fs";
import os from "os";
import path from "path";
import axios from "axios";
import { HEALTH_DIR } from "./heartbeat.js";
import { getMonitoredGroups } from "./components.js";
import {
  DEFAULT_RULES,
  evaluateComponent,
  evaluateSites,
  formatTime,
  formatDuration,
  renderDownAlert,
  renderResolvedAlert,
  renderStatusMessage,
} from "./healthRules.js";
import {
  checkDatabase,
  checkTunnel,
  fetchHarvesterHealth,
  isPidAlive,
  readHeartbeat,
} from "./healthProbes.js";
import { callTelegram, getHealthTelegramConfig } from "./telegramHealthClient.js";

const STATE_FILE = path.join(HEALTH_DIR, "watchdog-state.json");
const TAG = "[health-watchdog]";

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

function getConfig(env = process.env) {
  return {
    intervalMs: num(env.HEALTH_CHECK_INTERVAL_SEC, 60) * 1000,
    startupGraceMs: num(env.HEALTH_STARTUP_GRACE_MIN, 3) * 60000,
    outageNoticeMs: num(env.HEALTH_OUTAGE_NOTICE_MIN, 5) * 60000,
    confirmChecks: num(env.HEALTH_CONFIRM_CHECKS, 2),
    // Süreç kapalı / hiç yok: güncelleme için kapatıp açarken uyarı gitmesin
    processAlertMs: num(env.HEALTH_PROCESS_ALERT_MIN, 10) * 60000,
    checkTunnel: env.HEALTH_CHECK_TUNNEL !== "false",
    dryRun: env.HEALTH_TELEGRAM_DRY_RUN === "true",
    pingUrl: /^https:\/\//.test(env.HEALTHCHECK_PING_URL || "") ? env.HEALTHCHECK_PING_URL : null,
    rules: {
      ...DEFAULT_RULES,
      downAfterMin: num(env.HEALTH_DOWN_AFTER_MIN, DEFAULT_RULES.downAfterMin),
      warnEscalateMin: num(env.HEALTH_WARN_ESCALATE_MIN, DEFAULT_RULES.warnEscalateMin),
    },
  };
}

// ── Anlık görüntü ───────────────────────────────────────────────────

/**
 * Tüm bileşenleri değerlendirir.
 * @param {number} now
 * @param {Record<string, {warnSince?: number|null}>} prev önceki kontrolün bileşen hafızası (eskalasyon için)
 */
export async function buildSnapshot(now = Date.now(), prev = {}, config = getConfig()) {
  const { rules } = config;
  const flat = [];

  const system = [{ key: "sys:api", label: "API", status: "ok", reason: null }];
  const db = await checkDatabase();
  system.push({ key: "sys:db", label: "DB", ...db });
  if (config.checkTunnel) system.push({ key: "sys:tunnel", label: "Tunnel", ...(await checkTunnel()) });
  for (const s of system) flat.push({ ...s, groupLabel: "Sistem" });

  const groups = [];
  for (const g of getMonitoredGroups()) {
    const perComp = await Promise.all(
      g.components.map(async (comp) => {
        const hb = readHeartbeat(comp.mode);
        const pidAlive = hb ? isPidAlive(hb.pid) : null;
        const health = comp.healthPort && hb && pidAlive && !hb.exitedAt ? await fetchHarvesterHealth(comp.healthPort) : null;
        let { status, reason, kind = null, since = null } = evaluateComponent(comp, hb, { pidAlive, health }, now, rules);

        // ⚠️ uzun sürerse ❌'e yükselt (süre metne eklenmez; "since" ile bir kez gösterilir)
        let warnSince = null;
        if (status === "warn") {
          warnSince = prev[comp.mode]?.warnSince ?? now;
          since = since ?? warnSince;
          if (now - warnSince > rules.warnEscalateMin * 60000) {
            status = "down";
            kind = "escalated";
          }
        }
        const compItem = { key: comp.mode, label: comp.label, status, reason, kind, since, warnSince };
        // Süreç içindeki tek bir site bozulduysa (ör. NON-UK › Fever) ayrıca göster
        const siteItems = evaluateSites(comp, hb, status, now, rules).map((x) => ({ ...x, kind: "site", warnSince: null }));
        return [compItem, ...siteItems];
      }),
    );
    const items = perComp.flat();
    groups.push({ label: g.label, items });
    for (const i of items) flat.push({ ...i, groupLabel: g.label });
  }

  return { now, system, groups, flat };
}

// ── Kalıcı durum ────────────────────────────────────────────────────

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return null;
  }
}

function saveState(state) {
  try {
    fs.mkdirSync(HEALTH_DIR, { recursive: true });
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, STATE_FILE);
  } catch (err) {
    console.warn(`${TAG} Durum dosyası yazılamadı: ${err.message}`);
  }
}

// ── Watchdog ────────────────────────────────────────────────────────

export function startHealthWatchdog() {
  const { token, chatId: configuredChatId } = getHealthTelegramConfig();
  if (!configuredChatId) return;
  if (!token) {
    console.warn(`${TAG} TELEGRAM_HEALTH_CHAT_ID var ama bot token'ı yok — watchdog başlatılmadı`);
    return;
  }
  const config = getConfig();
  const startedAt = Date.now();

  const loaded = loadState();
  // Grup supergroup'a dönüştüyse state.chatId yeni id'dir; .env'deki (eski) id ile eşleştirmek için
  // configuredChatId ayrıca saklanır. Aksi halde yeniden başlatmada durum çöpe gider ve eski
  // durum/uyarı mesajları grupta sahipsiz kalır.
  const sameChat =
    loaded &&
    (String(loaded.configuredChatId ?? loaded.chatId) === String(configuredChatId) ||
      String(loaded.chatId) === String(configuredChatId));
  const state = {
    chatId: configuredChatId,
    statusMessageId: null,
    lastCheckAt: null,
    comps: {},
    alerts: [],
    ...(sameChat ? loaded : {}),
  };
  state.configuredChatId = configuredChatId;
  if (loaded && !sameChat) {
    console.warn(`${TAG} Durum dosyası başka bir gruba ait (chat=${loaded.chatId}) — sıfırdan başlanıyor`);
  }
  if (String(state.chatId) !== String(configuredChatId)) {
    console.warn(
      `${TAG} ⚠️ Grup supergroup'a dönüşmüş, yeni chat id kullanılıyor: ${state.chatId} — .env'de TELEGRAM_HEALTH_CHAT_ID'yi güncelleyin.`,
    );
  }
  state.lastHealthyAt ??= state.lastCheckAt ?? null;
  // İlk kurulumda temizlik başlangıcı yok: ilk gönderilen mesaj başlangıç olur (eski mesajlara dokunulmaz)
  state.lastOwnMessageId ??= null;

  console.log(
    `${TAG} Başladı — her ${config.intervalMs / 1000} sn kontrol, chat=${configuredChatId}` +
      (config.dryRun ? " (DRY RUN: Telegram'a gönderilmez)" : ""),
  );

  async function tg(method, params) {
    if (config.dryRun) {
      console.log(`${TAG} [dry-run] ${method}: ${String(params.text || "").split("\n")[0]}`);
      return method === "sendMessage" ? { message_id: -1 } : true;
    }
    try {
      return await callTelegram(token, method, { chat_id: state.chatId, ...params });
    } catch (err) {
      if (err.migrateTo) {
        console.warn(
          `${TAG} ⚠️ Grup supergroup'a dönüşmüş. Yeni chat id: ${err.migrateTo} — .env'de TELEGRAM_HEALTH_CHAT_ID'yi güncelleyin.`,
        );
        state.chatId = String(err.migrateTo);
        return callTelegram(token, method, { chat_id: state.chatId, ...params });
      }
      throw err;
    }
  }

  // Mesajın gerçekten gittiğini söyleyen hatalar; bunlar dışındaki (ağ, 429, 5xx) hatalarda
  // aynı mesaj korunur ve bir sonraki turda tekrar düzenlenir — yeni mesaj açılmaz.
  const MESSAGE_GONE_RE = /message to edit not found|message can't be edited|MESSAGE_ID_INVALID|message not found/i;
  const botId = String(token).split(":")[0];

  /** Durum dosyası yoksa (silinmiş/taşınmış) gruptaki sabit mesaj botunsa onu sahiplen. */
  async function adoptPinnedMessage() {
    if (config.dryRun) return;
    try {
      const chat = await tg("getChat", {});
      const pinned = chat?.pinned_message;
      if (pinned && String(pinned.from?.id) === botId && /Sistem Durumu/.test(pinned.text || "")) {
        state.statusMessageId = pinned.message_id;
        console.log(`${TAG} Gruptaki sabit durum mesajı devralındı (id=${pinned.message_id})`);
      }
    } catch (err) {
      console.warn(`${TAG} Sabit mesaj okunamadı: ${err.message}`);
    }
  }

  async function removeOldStatusMessage(messageId) {
    if (!messageId || config.dryRun) return;
    try {
      await tg("deleteMessage", { message_id: messageId });
      return;
    } catch {
      /* 48 sa'ten eski olabilir → en azından sabitlemeyi kaldır */
    }
    try {
      await tg("unpinChatMessage", { message_id: messageId });
    } catch (err) {
      console.warn(`${TAG} Eski durum mesajı (id=${messageId}) kaldırılamadı: ${err.message}`);
    }
  }

  async function upsertStatusMessage(text) {
    const chatBefore = state.chatId;
    if (state.statusMessageId) {
      try {
        await tg("editMessageText", {
          message_id: state.statusMessageId,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        });
        return true;
      } catch (err) {
        if (/message is not modified/i.test(err.message)) return true;
        if (!MESSAGE_GONE_RE.test(err.message) && state.chatId === chatBefore) {
          console.warn(`${TAG} Durum mesajı bu tur düzenlenemedi (${err.message}) — sonraki turda tekrar denenecek`);
          return false;
        }
        console.warn(`${TAG} Durum mesajı artık düzenlenemiyor (${err.message}) — yenisi gönderilecek`);
      }
    }
    const oldId = state.chatId === chatBefore ? state.statusMessageId : null;
    state.statusMessageId = null;
    let msg;
    try {
      msg = await tg("sendMessage", { text, parse_mode: "HTML", disable_notification: true, disable_web_page_preview: true });
    } catch (err) {
      console.warn(`${TAG} Durum mesajı gönderilemedi (${err.message})`);
      state.statusMessageId = oldId;
      return false;
    }
    state.statusMessageId = msg.message_id;
    saveState(state);
    try {
      await tg("pinChatMessage", { message_id: msg.message_id, disable_notification: true });
    } catch (err) {
      console.warn(`${TAG} Mesaj sabitlenemedi (${err.message}) — botu admin yapıp "mesaj sabitleme" izni verin`);
    }
    await removeOldStatusMessage(oldId);
    await noteOwnMessage(msg.message_id);
    return true;
  }

  // ── Kesinti bildirimi temizliği ─────────────────────────────────
  // healthchecks.io'nun "sistem erişilemiyor" mesajı webhook ile BU botun token'ıyla gönderilir; id'sini
  // bilmeyiz. Telegram'da mesaj id'leri sıralıdır: watchdog'un bildiği son mesajı ile yeni gönderdiği
  // mesaj arasındaki id'lerden bu bota ait olup watchdog'un göndermediği mesajlar kesinti bildirimidir → silinir.
  // Sahiplik testi: editMessageReplyMarkup yalnızca botun kendi mesajında "not modified" döner;
  // başkasının mesajında "can't be edited" döner ve dokunulmaz.
  const SWEEP_MAX = 150;

  async function isOwnMessage(messageId) {
    try {
      await tg("editMessageReplyMarkup", { message_id: messageId, reply_markup: { inline_keyboard: [] } });
      return true;
    } catch (err) {
      return /message is not modified/i.test(err.message);
    }
  }

  async function sweepForeignBotMessages(fromId, toId) {
    const known = new Set([state.statusMessageId, ...state.alerts.map((a) => a.messageId)]);
    for (let id = Math.max(fromId, toId - SWEEP_MAX); id <= toId; id++) {
      if (known.has(id) || !(await isOwnMessage(id))) continue;
      try {
        await tg("deleteMessage", { message_id: id });
        console.log(`${TAG} 🧹 Kesinti bildirimi silindi (id=${id})`);
      } catch (err) {
        console.warn(`${TAG} Kesinti bildirimi (id=${id}) silinemedi: ${err.message}`);
      }
    }
  }

  /** Watchdog'un gönderdiği her mesajdan sonra çağrılır. */
  async function noteOwnMessage(messageId) {
    if (config.dryRun || !messageId) return;
    const last = state.lastOwnMessageId;
    state.lastOwnMessageId = Math.max(last || 0, messageId);
    if (last && messageId > last + 1) await sweepForeignBotMessages(last + 1, messageId - 1);
  }

  /**
   * Telegram + healthchecks yeniden ulaşılabilir olduğunda, kesinti yeterince uzunsa "geri geldi"
   * mesajı gönderir (kalıcı). Bu mesaj yeni bir id ürettiği için noteOwnMessage, aradaki
   * healthchecks "erişilemiyor" mesajını da temizler.
   */
  async function handleRecovery(now) {
    const prev = state.lastHealthyAt;
    if (!prev) return;
    const gap = now - prev;
    if (gap < config.outageNoticeMs) return;

    const bootAt = now - os.uptime() * 1000;
    let cause;
    let checkGrids = true;
    if (bootAt > prev) cause = "Mac mini yeniden başladı — büyük olasılıkla <b>elektrik kesintisi</b>.";
    else if (startedAt > prev) cause = "API kapalı kalmış (elle durdurulmuş ya da çökmüş olabilir).";
    else {
      cause = "İnternet bağlantısı kesilmiş; sistem bu sürede çalışmaya devam etti.";
      checkGrids = false;
    }
    const text =
      `✅ <b>Sistem geri geldi</b>\n` +
      `Kesinti: ${formatTime(prev)} – ${formatTime(now)} (${formatDuration(gap)})\n` +
      cause +
      (checkGrids ? `\nGrid'ler açık mı kontrol edin.` : "");
    try {
      const msg = await tg("sendMessage", { text, parse_mode: "HTML" });
      console.log(`${TAG} ✅ Sistem geri geldi mesajı gönderildi (${formatDuration(gap)} kesinti)`);
      await noteOwnMessage(msg?.message_id);
    } catch (err) {
      console.warn(`${TAG} "Geri geldi" mesajı gönderilemedi: ${err.message}`);
    }
  }

  async function processAlerts(snapshot) {
    const inGrace = snapshot.now - startedAt < config.startupGraceMs;
    const alertedKeys = new Set(state.alerts.flatMap((a) => a.keys));

    // Sayaçlar
    for (const item of snapshot.flat) {
      const c = (state.comps[item.key] ||= { downCount: 0, okCount: 0 });
      if (item.status === "down") {
        c.downCount += 1;
        c.okCount = 0;
        c.downSince ??= snapshot.now;
      } else {
        c.okCount += 1;
        c.downCount = 0;
        c.downSince = null;
      }
      c.warnSince = item.warnSince ?? null;
    }

    // Yeni ❌'ler → tek mesajda bildir
    if (!inGrace) {
      const alertDelay = (i) => (i.kind === "exited" || i.kind === "missing" ? config.processAlertMs : 0);
      const newlyDown = snapshot.flat.filter((i) => {
        if (i.status !== "down" || alertedKeys.has(i.key)) return false;
        const c = state.comps[i.key];
        return c.downCount >= config.confirmChecks && snapshot.now - c.downSince >= alertDelay(i);
      });
      if (newlyDown.length) {
        const items = newlyDown.map((i) => ({
          key: i.key,
          groupLabel: i.groupLabel,
          label: i.label,
          reason: i.reason,
          since: i.since,
        }));
        try {
          const msg = await tg("sendMessage", { text: renderDownAlert(items, snapshot.now), parse_mode: "HTML" });
          state.alerts.push({ messageId: msg.message_id, keys: items.map((i) => i.key), items, sentAt: snapshot.now });
          await noteOwnMessage(msg.message_id);
          console.warn(`${TAG} 🚨 Uyarı gönderildi: ${items.map((i) => `${i.groupLabel}/${i.label}`).join(", ")}`);
        } catch (err) {
          console.error(`${TAG} Uyarı gönderilemedi: ${err.message}`);
        }
      }
    }

    // Tüm bileşenleri düzelen uyarıları kaldır. İzlemeden çıkarılan bileşen (HEALTH_IGNORE) düzelmiş sayılır.
    const present = new Set(snapshot.flat.map((i) => i.key));
    const recovered = (key) => !present.has(key) || (state.comps[key]?.okCount ?? 0) >= config.confirmChecks;
    const remaining = [];
    for (const alert of state.alerts) {
      if (!alert.keys.every(recovered)) {
        remaining.push(alert);
        continue;
      }
      try {
        await tg("deleteMessage", { message_id: alert.messageId });
        console.log(`${TAG} ✅ Düzeldi, uyarı silindi: ${alert.items.map((i) => i.label).join(", ")}`);
      } catch (err) {
        // 48 saatten eski mesajlar silinemez → üzerine "düzeldi" yaz
        try {
          await tg("editMessageText", {
            message_id: alert.messageId,
            text: renderResolvedAlert(alert.items, snapshot.now),
            parse_mode: "HTML",
          });
        } catch (editErr) {
          console.warn(`${TAG} Uyarı mesajı kaldırılamadı: ${err.message} / ${editErr.message}`);
        }
      }
    }
    state.alerts = remaining;
  }

  // healthchecks.io: watchdog her tur "yaşıyorum" der. Ping kesilirse (elektrik/internet gitti,
  // API kapandı, watchdog takıldı) healthchecks.io webhook'u bu botla gruba "erişilemiyor" yazar.
  async function pingExternalMonitor() {
    if (!config.pingUrl || config.dryRun) return true;
    try {
      await axios.get(config.pingUrl, { timeout: 10000 });
      return true;
    } catch (err) {
      console.warn(`${TAG} healthchecks ping atılamadı: ${err.message}`);
      return false;
    }
  }

  let stopped = false;
  async function loop() {
    if (stopped) return;
    try {
      const snapshot = await buildSnapshot(Date.now(), state.comps, config);
      const telegramOk = await upsertStatusMessage(renderStatusMessage(snapshot));
      const pingOk = await pingExternalMonitor();
      if (telegramOk && pingOk) {
        await handleRecovery(snapshot.now);
        state.lastHealthyAt = snapshot.now;
      }
      await processAlerts(snapshot);
      state.lastCheckAt = snapshot.now;
      saveState(state);
    } catch (err) {
      console.error(`${TAG} Kontrol hatası: ${err.message}`);
    } finally {
      setTimeout(loop, config.intervalMs).unref();
    }
  }

  (async () => {
    if (!state.statusMessageId) await adoptPinnedMessage();
  })().finally(() => {
    setTimeout(loop, 15 * 1000).unref();
  });

  return () => {
    stopped = true;
  };
}
