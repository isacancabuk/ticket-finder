import axios from "axios";

/**
 * Listing pricing Telegram grubuna mesaj gönderir (backend-scheduler.md §13).
 * Bot Secondary ile aynı (TELEGRAM_BOT_TOKEN), grup TELEGRAM_PRICING_CHAT_ID.
 * Chat id boşsa gönderilmez; çağıran log'a yazar.
 *
 * @param {string} text
 * @param {object} [opts]
 * @param {Array} [opts.entities] - Ör. kullanıcı adı olmayan broker için text_mention
 * @returns {Promise<{sent: boolean, reason?: string}>}
 */
export async function sendPricingTelegramMessage(text, { entities = [] } = {}) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_PRICING_CHAT_ID;
  if (!token || !chatId) return { sent: false, reason: "TELEGRAM_PRICING_CHAT_ID tanımlı değil" };

  try {
    await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
      chat_id: chatId,
      text,
      ...(entities.length ? { entities } : {}),
      disable_web_page_preview: true,
    });
    return { sent: true };
  } catch (err) {
    // Telegram hata açıklamasını da yaz (ör. "Bad Request: chat not found"); tekrar denenmez (§13 Karar 6)
    const description = err.response?.data?.description;
    return { sent: false, reason: err.message + (description ? ` — ${description}` : "") };
  }
}
