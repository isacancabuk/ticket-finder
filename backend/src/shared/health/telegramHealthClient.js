/**
 * Sağlık grubu için küçük Telegram Bot API istemcisi.
 * Token: TELEGRAM_HEALTH_BOT_TOKEN (yoksa TELEGRAM_BOT_TOKEN). Chat: TELEGRAM_HEALTH_CHAT_ID.
 * Bilet bildirim gruplarına hiçbir şey göndermez.
 */
import axios from "axios";

export class TelegramError extends Error {
  constructor(description, { code = null, migrateTo = null } = {}) {
    super(description);
    this.code = code;
    this.migrateTo = migrateTo;
  }
}

export function getHealthTelegramConfig(env = process.env) {
  return {
    token: env.TELEGRAM_HEALTH_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || null,
    chatId: env.TELEGRAM_HEALTH_CHAT_ID || null,
  };
}

export async function callTelegram(token, method, params) {
  try {
    // HEALTH_TELEGRAM_API_BASE yalnızca yerel testte sahte sunucu için
    const base = process.env.HEALTH_TELEGRAM_API_BASE || "https://api.telegram.org";
    const res = await axios.post(`${base}/bot${token}/${method}`, params, { timeout: 15000 });
    return res.data?.result;
  } catch (err) {
    const data = err.response?.data;
    throw new TelegramError(data?.description || err.message, {
      code: data?.error_code ?? null,
      migrateTo: data?.parameters?.migrate_to_chat_id ?? null,
    });
  }
}
