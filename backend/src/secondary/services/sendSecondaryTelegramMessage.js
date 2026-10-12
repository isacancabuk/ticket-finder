import axios from "axios";

/**
 * Sends a notification message to the Secondary Telegram chat.
 * Uses TELEGRAM_SECONDARY_CHAT_ID (separate group from primary).
 *
 * @param {string} text - Message text to send
 * @returns {Promise<void>}
 */
export async function sendSecondaryTelegramMessage(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_SECONDARY_CHAT_ID;

  if (!token || !chatId) {
    console.warn("[sendSecondaryTelegramMessage] Telegram config missing (TELEGRAM_BOT_TOKEN or TELEGRAM_SECONDARY_CHAT_ID), skipping notification");
    return;
  }

  const url = `https://api.telegram.org/bot${token}/sendMessage`;

  try {
    await axios.post(url, {
      chat_id: chatId,
      text: text,
    });
  } catch (err) {
    // Telegram hata açıklamasını da yaz (ör. "Bad Request: chat not found")
    const description = err.response?.data?.description;
    console.error(
      "[sendSecondaryTelegramMessage] Network error sending to Telegram:",
      err.message + (description ? ` — ${description}` : "")
    );
  }
}
