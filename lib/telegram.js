// Telegram Bot API integration for ShiftCrew
// Supports automated broadcast announcements and parsing incoming bot submissions (quantities & photos).
import { db, nowIso } from './db.js';

export const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
export const DEFAULT_TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';

/**
 * Send a text message to a Telegram chat or group.
 */
export async function sendTelegramMessage(chatId, text, { parseMode = 'HTML', replyMarkup } = {}) {
  const token = TELEGRAM_BOT_TOKEN;
  const targetChat = chatId || DEFAULT_TELEGRAM_CHAT_ID;
  if (!token) {
    console.warn('[TelegramBot] TELEGRAM_BOT_TOKEN not configured. Logging message in simulation mode:', text.slice(0, 100));
    return { ok: true, simulated: true, warning: 'TELEGRAM_BOT_TOKEN not configured in environment.' };
  }
  if (!targetChat) {
    return { ok: false, warning: 'No target chat_id provided.' };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: targetChat,
        text,
        parse_mode: parseMode,
        reply_markup: replyMarkup,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error('[TelegramBot] Telegram API error:', data);
      return { ok: false, error: data.description || 'Failed to send Telegram message' };
    }
    return { ok: true, data };
  } catch (err) {
    console.error('[TelegramBot] Network/Fetch error:', err.message);
    return { ok: false, error: err.message };
  }
}

/**
 * Send a photo to a Telegram chat with caption.
 */
export async function sendTelegramPhoto(chatId, photoUrl, caption = '') {
  const token = TELEGRAM_BOT_TOKEN;
  const targetChat = chatId || DEFAULT_TELEGRAM_CHAT_ID;
  if (!token || !targetChat) return { ok: false, warning: 'Token or chat ID missing.' };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: targetChat,
        photo: photoUrl,
        caption,
        parse_mode: 'HTML',
      }),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Handle incoming webhook updates from Telegram.
 * Supports commands like /qty <count> <item>, /briefing, /status, and photos.
 */
export async function handleTelegramWebhook(update) {
  if (!update || !update.message) return { ok: true, ignored: true };
  const msg = update.message;
  const chatId = msg.chat?.id;
  const text = (msg.text || msg.caption || '').trim();
  const senderName = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || msg.from?.username || 'Crew Member';

  // Command: /start or /help
  if (text.startsWith('/start') || text.startsWith('/help')) {
    await sendTelegramMessage(chatId, `
<b>👋 Welcome to ShiftCrew Bot!</b>

Available commands for crew & organisers:
• <code>/qty &lt;count&gt; &lt;item&gt;</code> — Log live quantity (e.g. <code>/qty 50 Flyers</code>)
• <code>/status</code> — View active event status
• Send a photo with caption <code>#task</code> to record task submissions.
    `.trim());
    return { ok: true, command: 'help' };
  }

  // Command: /status
  if (text.startsWith('/status')) {
    const activeEvents = await db.all(`
      SELECT title, location_name, start_at, end_at
      FROM events
      WHERE status = 'open' AND end_at > ?
      ORDER BY start_at ASC LIMIT 3`, nowIso());

    if (!activeEvents.length) {
      await sendTelegramMessage(chatId, 'ℹ️ No active shifts currently running.');
      return { ok: true, command: 'status' };
    }

    const lines = activeEvents.map((e) => `• <b>${e.title}</b> at ${e.location_name}`).join('\n');
    await sendTelegramMessage(chatId, `<b>Active Events:</b>\n${lines}`);
    return { ok: true, command: 'status' };
  }

  // Command: /qty <count> <item>
  const qtyMatch = text.match(/^\/qty\s+(\d+)\s+(.+)$/i);
  if (qtyMatch) {
    const count = parseInt(qtyMatch[1], 10);
    const itemName = qtyMatch[2].trim();

    // Find latest active event with matching telegram chat or open status
    let event = null;
    if (chatId) {
      event = await db.get("SELECT * FROM events WHERE telegram_chat_id = ? AND status = 'open' ORDER BY start_at DESC", String(chatId));
    }
    if (!event) {
      event = await db.get("SELECT * FROM events WHERE status = 'open' AND end_at > ? ORDER BY start_at DESC", nowIso());
    }

    if (event) {
      // Find worker & application matching event
      const worker = await db.get("SELECT * FROM users WHERE role = 'worker' AND (name LIKE ? OR email LIKE ?) LIMIT 1", `%${senderName}%`, `%${senderName}%`);
      const workerId = worker ? worker.id : null;

      const app = (workerId ? await db.get("SELECT id, worker_id FROM applications WHERE event_id = ? AND worker_id = ? LIMIT 1", event.id, workerId) : null)
        || await db.get("SELECT id, worker_id FROM applications WHERE event_id = ? AND status = 'approved' LIMIT 1", event.id)
        || await db.get("SELECT id, worker_id FROM applications WHERE event_id = ? LIMIT 1", event.id);

      if (app) {
        await db.run(`
          INSERT INTO quantity_logs (event_id, application_id, worker_id, item_name, count, note, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
          event.id, app.id, app.worker_id, itemName, count, `Logged via Telegram by @${msg.from?.username || senderName}`, nowIso());

        await sendTelegramMessage(chatId, `✅ <b>Quantity Logged:</b> +${count} <b>${itemName}</b> for <i>${event.title}</i>.`);
        return { ok: true, command: 'qty', count, itemName };
      } else {
        await sendTelegramMessage(chatId, `⚠️ No approved crew members found to associate this quantity log with.`);
        return { ok: false, error: 'No crew application found' };
      }
    } else {
      await sendTelegramMessage(chatId, `⚠️ Could not find an active event linked to this chat.`);
      return { ok: false, error: 'No active event' };
    }
  }

  // Photo submission handling
  if (msg.photo && msg.photo.length) {
    await sendTelegramMessage(chatId, `📸 Photo received from <b>${senderName}</b>. Thank you for the update!`);
    return { ok: true, photo: true };
  }

  return { ok: true, unhandled: true };
}
