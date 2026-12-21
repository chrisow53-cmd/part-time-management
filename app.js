// The whole web app (API + static files). Used by server.js locally and api/index.js on Vercel.
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, IS_CREW, DEFAULT_TERMS, DEFAULT_DEDUCTIONS, nowIso, hashPassword, verifyPassword } from './lib/db.js';
import { RANKS, rankLevel, workerStats, allWorkerStats } from './lib/rank.js';
import { saveFile, sendStoredFile } from './lib/storage.js';
import { sendRulesAgreementEmail, sendWelcomeEmail, sendApplicationApprovedEmail, sendPasswordResetEmail } from './lib/email.js';
import { sendTelegramMessage, handleTelegramWebhook, TELEGRAM_BOT_TOKEN, DEFAULT_TELEGRAM_CHAT_ID } from './lib/telegram.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** Anyone registering as an organiser must enter this code. Change it via the ORGANISER_CODE env var. */
export const ORGANISER_CODE = process.env.ORGANISER_CODE || 'ORGANISER2026';
const CURRENCY = process.env.CURRENCY || 'RM';
const CHECKIN_OPENS_MIN = 60; // check-in opens this many minutes before the shift starts
const SESSION_DAYS = 30;
export const RATING_UNLOCK_THRESHOLD = Math.max(5, Math.min(10, Number(process.env.RATING_UNLOCK_THRESHOLD) || 5));

async function getRatingSettings() {
  const rows = await db.all("SELECT key, value FROM app_settings WHERE key IN ('show_worker_ratings', 'show_worker_feedback', 'rating_unlock_threshold')");
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const threshold = Number(map.rating_unlock_threshold);
  return {
    show_worker_ratings: map.show_worker_ratings !== undefined ? map.show_worker_ratings === '1' : true,
    show_worker_feedback: map.show_worker_feedback !== undefined ? map.show_worker_feedback === '1' : false,
    rating_unlock_threshold: Number.isFinite(threshold) && threshold >= 1 ? threshold : RATING_UNLOCK_THRESHOLD,
  };
}

const app = express();
app.set('trust proxy', 1);

// On Vercel every /api and /files request is rewritten to one function with ?__path=<original path>.
app.use((req, _res, next) => {
  const u = new URL(req.url, 'http://x');
  const original = u.searchParams.get('__path');
  if (original) {
    u.searchParams.delete('__path');
    const qs = u.searchParams.toString();
    req.url = original + (qs ? `?${qs}` : '');
  }
  next();
});

// Vercel caps request bodies at 4.5 MB, so uploads are kept under that.
app.use(express.json({ limit: '4.4mb' }));

const FRIDAY_ALLOWED_ORIGINS = (process.env.FRIDAY_ALLOWED_ORIGINS || 'http://localhost:5173,https://localhost:5173')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  const allowAll = FRIDAY_ALLOWED_ORIGINS.includes('*');
  if (origin && (allowAll || FRIDAY_ALLOWED_ORIGINS.includes(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else if (allowAll && !origin) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Friday-User-Email, X-Friday-Role-Id');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, filePath) {
    if (filePath.endsWith('.js') || filePath.endsWith('.css') || filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=300');
    }
  },
}));

// ---------- helpers ----------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message);
};

/** Wrap an async handler: whatever it returns is sent as JSON; thrown errors go to the error handler. */
const route = (fn) => async (req, res, next) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined) res.json(out);
  } catch (err) {
    next(err);
  }
};

const text = (v, max = 500) => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));
const int = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : NaN);

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const fmtDistance = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);

const MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const RESUME_TYPES = ['application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];

/** Save a base64 data URL and return its /files/ path. */
async function saveDataUrl(userId, dataUrl, allowed, maxBytes) {
  const m = /^data:([\w/.+-]+);base64,(.+)$/s.exec(String(dataUrl || ''));
  if (!m) fail(400, 'File could not be read. Please try again.');
  const [, mime, b64] = m;
  if (!allowed.includes(mime)) fail(400, 'That file type is not supported.');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > maxBytes) fail(400, `File is too large (max ${Math.round(maxBytes / 1024 / 1024)} MB).`);
  return saveFile(userId, buf, MIME_EXT[mime], mime);
}

async function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await db.run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', token, userId, expires.toISOString());
  res.cookie('sid', token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_DAYS * 864e5 });
}

const splitTags = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => s.trim()).filter(Boolean);
const PROFILE_REQUIRED = ['phone', 'city', 'avatar', 'ic_front', 'ic_back', 'body_front', 'body_back', 'resume'];
const profileComplete = (p) => !!p && PROFILE_REQUIRED.every((k) => Boolean(p[k]));

const getProfile = async (userId) => (await db.get('SELECT * FROM profiles WHERE user_id = ?', userId)) || null;

const approvedCount = async (eventId) =>
  Number((await db.get("SELECT COUNT(*) AS n FROM applications WHERE event_id = ? AND status = 'approved'", eventId)).n);

function shiftEarnings(event, app) {
  if (!app.checkin_at || !app.checkout_at) return null;
  // Paid time is clamped to the scheduled shift: arriving early or leaving late is not extra pay.
  const from = Math.max(new Date(app.checkin_at), new Date(event.start_at));
  const to = Math.min(new Date(app.checkout_at), new Date(event.end_at));
  const hours = Math.max(0, (to - from) / 36e5);
  const gross = event.pay_unit === 'hour' ? Math.round(hours * event.pay * 100) / 100 : event.pay;
  const deduction = Math.min(app.deduction || 0, gross);
  return { hours: Math.round(hours * 100) / 100, gross, deduction, amount: Math.round((gross - deduction) * 100) / 100 };
}

function shiftHours(e) {
  return Math.max(0, (new Date(e.end_at) - new Date(e.start_at)) / 36e5);
}

function expectedPay(e) {
  return e.pay_unit === 'hour'
    ? Math.round(Number(e.pay) * shiftHours(e) * 100) / 100
    : Number(e.pay);
}

function parseBatchSchedules(event) {
  const count = Math.max(1, Math.min(10, Number(event?.batches) || 1));
  let parsed = [];
  try {
    parsed = Array.isArray(event?.batch_schedules)
      ? event.batch_schedules
      : JSON.parse(event?.batch_schedules || '[]');
  } catch { parsed = []; }
  if (Array.isArray(parsed) && parsed.length) {
    return parsed.slice(0, count).map((b, i) => ({
      batch: Number(b.batch) || i + 1,
      label: text(b.label, 60) || `Batch ${i + 1}`,
      roles: text(b.roles, 200) || '',
      start_at: b.start_at || event.start_at,
      end_at: b.end_at || event.end_at,
      slots: Math.max(1, int(b.slots) || Math.ceil((event.slots || 1) / count)),
    }));
  }
  if (count > 1) {
    const perBatch = Math.max(1, Math.ceil((event.slots || count) / count));
    return Array.from({ length: count }, (_, i) => ({
      batch: i + 1,
      label: `Batch ${i + 1}`,
      roles: '',
      start_at: event.start_at,
      end_at: event.end_at,
      slots: perBatch,
    }));
  }
  return [{
    batch: 1,
    label: 'Batch 1',
    roles: '',
    start_at: event.start_at,
    end_at: event.end_at,
    slots: event.slots || 1,
  }];
}

function resolveBatchTiming(row) {
  const bNum = Number(row.batch_number) || 1;
  const schedules = parseBatchSchedules(row);
  const found = schedules.find((b) => b.batch === bNum) || schedules[0];
  return {
    ...row,
    batch_number: bNum,
    batch_label: found?.label || `Batch ${bNum}`,
    start_at: found?.start_at || row.start_at,
    end_at: found?.end_at || row.end_at,
  };
}

async function findApprovedOverlap(workerId, startAt, endAt, excludeAppId = null) {
  const targetStart = new Date(startAt).getTime();
  const targetEnd = new Date(endAt).getTime();
  const rows = await db.all(`
    SELECT a.id, a.event_id, a.batch_number, e.title, e.start_at, e.end_at, e.batches, e.batch_schedules
    FROM applications a
    JOIN events e ON e.id = a.event_id
    WHERE a.worker_id = ? AND a.status = 'approved'`, workerId);
  return rows
    .filter((r) => excludeAppId == null || r.id !== excludeAppId)
    .map((r) => resolveBatchTiming(r))
    .find((r) => {
      const rs = new Date(r.start_at).getTime();
      const re = new Date(r.end_at).getTime();
      return !(re <= targetStart || rs >= targetEnd);
    });
}

// ---------- auth ----------

function timingSafeSecretMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

app.use(async (req, _res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const apiSecret = process.env.CARCHCREW_API_SECRET || process.env.FRIDAY_API_SECRET;
    if (apiSecret && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (timingSafeSecretMatch(token, apiSecret)) {
        const rawRoleId = req.get('x-friday-role-id');
        const roleId = Number(rawRoleId);
        if (!rawRoleId || !Number.isInteger(roleId) || roleId < 1 || roleId > 3) {
          return next(new HttpError(403, 'You do not have access to this.'));
        }
        const fridayEmail = text(req.get('x-friday-user-email'), 200).toLowerCase();
        let user = fridayEmail
          ? await db.get('SELECT id, email, role, name, name_locked, can_organise FROM users WHERE lower(email) = ?', fridayEmail)
          : null;
        if (!user) {
          user = await db.get("SELECT id, email, role, name, name_locked, can_organise FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1");
        }
        if (!user) {
          user = await db.get('SELECT id, email, role, name, name_locked, can_organise FROM users ORDER BY id ASC LIMIT 1');
        }
        if (!user) {
          return next(new HttpError(500, 'No admin user found in database.'));
        }
        req.user = { ...user, role: 'admin' };
        req.fridayRoleId = roleId;
        return next();
      }
    }

    const sid = parseCookies(req.headers.cookie).sid;
    if (sid) {
      req.user = (await db.get(`
        SELECT u.id, u.email, u.role, u.name, u.name_locked, u.can_organise FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token = ? AND s.expires_at > ?`, sid, nowIso())) || null;
      req.sid = sid;
    }
    next();
  } catch (err) {
    next(err);
  }
});

const need = (role) => (req, _res, next) => {
  if (!req.user) return next(new HttpError(401, 'Please log in.'));
  if (role && req.user.role !== role) return next(new HttpError(403, 'You do not have access to this.'));
  next();
};

const needPayoutAdmin = (req, _res, next) => {
  if (req.fridayRoleId !== undefined && req.fridayRoleId > 2) {
    return next(new HttpError(403, 'Administrator access required for payouts.'));
  }
  next();
};

app.post('/api/auth/register', route(async (req, res) => {
  const name = text(req.body.name, 100);
  const email = text(req.body.email, 200).toLowerCase();
  const password = String(req.body.password || '');
  const role = req.body.role;
  if (!name) fail(400, 'Please enter your name.');
  if (!/^\S+@\S+\.\S+$/.test(email)) fail(400, 'Please enter a valid email.');
  if (password.length < 6) fail(400, 'Password must be at least 6 characters.');
  if (!['admin', 'worker'].includes(role)) fail(400, 'Choose whether you are an organiser or a part-timer.');
  if (role === 'admin' && text(req.body.organiserCode) !== ORGANISER_CODE) fail(403, 'That organiser code is not correct.');
  if (await db.get('SELECT 1 FROM users WHERE email = ?', email)) fail(409, 'An account with this email already exists.');

  const { lastInsertRowid } = await db.run(
    'INSERT INTO users (email, password, role, name, can_organise, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    email, hashPassword(password), role, name, role === 'admin' ? 1 : 0, nowIso());
  await startSession(req, res, lastInsertRowid);
  const appUrl = `${req.protocol}://${req.get('host')}`;
  await sendWelcomeEmail({ to: email, name, role, appUrl }).catch(() => {});
  return { ok: true };
}));

app.post('/api/auth/login', route(async (req, res) => {
  const email = text(req.body.email, 200).toLowerCase();
  const user = await db.get('SELECT * FROM users WHERE email = ?', email);
  if (!user || !verifyPassword(String(req.body.password || ''), user.password)) fail(401, 'Wrong email or password.');
  await startSession(req, res, user.id);
  return { ok: true };
}));

app.post('/api/auth/forgot', route(async (req) => {
  const email = text(req.body.email, 200).toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) fail(400, 'Please enter a valid email address.');
  const user = await db.get('SELECT id, name, email FROM users WHERE email = ?', email);
  if (!user) return { ok: true, sent: true, message: 'If that email is registered, a 6-digit reset code has been sent.' };
  const code = String(crypto.randomInt(100000, 999999));
  const expiresAt = Date.now() + 15 * 60 * 1000;
  await db.run(
    "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    `pw_reset:${user.id}`,
    JSON.stringify({ code, expiresAt })
  );
  const mailRes = await sendPasswordResetEmail({ to: user.email, name: user.name, code }).catch(() => ({ ok: false }));
  const emailConfigured = !!(process.env.RESEND_API_KEY || (process.env.SMTP_HOST && process.env.SMTP_USER));
  return {
    ok: true,
    sent: emailConfigured && mailRes.ok,
    message: emailConfigured
      ? 'A 6-digit reset code has been sent to your email.'
      : 'Email sending is not enabled on this server yet. Please ask your organiser/admin to help reset your password.',
  };
}));

app.post('/api/auth/reset', route(async (req, res) => {
  const email = text(req.body.email, 200).toLowerCase();
  const code = text(req.body.code, 12).replace(/\s+/g, '');
  const newPassword = String(req.body.password || '');
  if (!/^\S+@\S+\.\S+$/.test(email)) fail(400, 'Please enter a valid email address.');
  if (!/^\d{6}$/.test(code)) fail(400, 'Enter the 6-digit reset code.');
  if (newPassword.length < 6) fail(400, 'New password must be at least 6 characters.');
  const user = await db.get('SELECT id FROM users WHERE email = ?', email);
  if (!user) fail(400, 'Invalid or expired reset code.');
  const row = await db.get('SELECT value FROM app_settings WHERE key = ?', `pw_reset:${user.id}`);
  let saved = null;
  try { saved = row ? JSON.parse(row.value) : null; } catch { saved = null; }
  if (!saved || saved.code !== code || Date.now() > Number(saved.expiresAt)) {
    fail(400, 'Invalid or expired reset code. Please request a new one.');
  }
  await db.batch([
    ['UPDATE users SET password = ? WHERE id = ?', hashPassword(newPassword), user.id],
    ['DELETE FROM app_settings WHERE key = ?', `pw_reset:${user.id}`],
  ]);
  await startSession(req, res, user.id);
  return { ok: true };
}));

app.post('/api/auth/logout', route(async (req, res) => {
  if (req.sid) await db.run('DELETE FROM sessions WHERE token = ?', req.sid);
  res.clearCookie('sid');
  return { ok: true };
}));

async function buildMePayload(user) {
  const meta = { currency: CURRENCY, ranks: RANKS, checkinOpensMin: CHECKIN_OPENS_MIN, defaultTerms: DEFAULT_TERMS,
    defaultDeductions: DEFAULT_DEDUCTIONS, payMethods: PAY_METHODS, banks: BANKS, bankDigitRules: BANK_DIGIT_RULES };
  if (!user) return { user: null, meta };
  const out = { user, meta };
  if (user.role === 'worker') {
    const opensThresholdIso = new Date(Date.now() + CHECKIN_OPENS_MIN * 6e4).toISOString();
    const nowMs = Date.now();
    const nowIsoStr = nowIso();
    const [prof, stats, cfg, liveCandidates] = await Promise.all([
      getProfile(user.id),
      workerStats(user.id),
      getRatingSettings(),
      db.all(`
        SELECT a.id, a.event_id, a.checkin_at, a.batch_number, e.title, e.start_at, e.end_at, e.batches, e.batch_schedules
        FROM applications a
        JOIN events e ON e.id = a.event_id
        WHERE a.worker_id = ?
          AND a.status = 'approved'
          AND a.checkout_at IS NULL
        ORDER BY (a.checkin_at IS NOT NULL) DESC, e.start_at ASC
      `, user.id),
    ]);
    out.profile = prof;
    out.profileComplete = profileComplete(prof);
    out.stats = stats;
    const completed = out.stats.completed || 0;
    const disabled = !cfg.show_worker_ratings;
    const locked = disabled || completed < cfg.rating_unlock_threshold;
    out.stats.ratingsDisabled = disabled;
    out.stats.ratings_disabled = disabled;
    out.stats.ratingLocked = locked;
    out.stats.rating_locked = locked;
    out.stats.showFeedback = cfg.show_worker_feedback && !locked;
    out.stats.ratingProgress = { completed, required: cfg.rating_unlock_threshold };
    out.stats.rating_progress = out.stats.ratingProgress;
    if (locked) {
      out.stats.avgStars = null;
      out.stats.avgScore10 = null;
    }
    const resolvedLive = liveCandidates
      .map((r) => resolveBatchTiming(r))
      .find((r) => nowMs <= checkoutCutoffMs(r.end_at)
        && (r.checkin_at || (r.start_at <= opensThresholdIso && r.end_at >= nowIsoStr)));
    out.liveShift = resolvedLive
      ? { id: resolvedLive.id, event_id: resolvedLive.event_id, checkin_at: resolvedLive.checkin_at, title: resolvedLive.title, start_at: resolvedLive.start_at, end_at: resolvedLive.end_at }
      : null;
  }
  return out;
}

// Organiser accounts can switch into part-timer view and back.
// Part-timer accounts can never reach organiser view.
app.post('/api/auth/role', need(), route(async (req) => {
  const role = req.body.role;
  if (!['admin', 'worker'].includes(role)) fail(400, 'Unknown role.');
  if (!req.user.can_organise) fail(403, 'Only organiser accounts can switch views.');
  await db.run('UPDATE users SET role = ? WHERE id = ?', role, req.user.id);
  req.user.role = role;
  return { ok: true, me: await buildMePayload(req.user) };
}));

app.get('/api/me', route(async (req) => buildMePayload(req.user)));

// ---------- private files (photos, resumes) ----------

app.get('/files/:uid/:name', need(), route(async (req, res) => {
  const { uid, name } = req.params;
  if (!/^\d+$/.test(uid) || !/^[\w-]+\.\w+$/.test(name)) fail(404, 'Not found.');
  if (req.user.role !== 'admin' && Number(uid) !== req.user.id) fail(403, 'Not allowed.');
  if (!(await sendStoredFile(res, uid, name))) fail(404, 'Not found.');
}));

// ---------- part-timer: profile ----------

app.put('/api/profile', need('worker'), route(async (req) => {
  const b = req.body;
  const current = (await getProfile(req.user.id)) || {};
  const isAlreadyComplete = profileComplete(current);

  // Allow changing Full Name ONCE; after that it is permanently locked to IC identity.
  if (b.name && b.name.trim() !== req.user.name.trim()) {
    if (req.user.name_locked) {
      fail(400, 'Full name can only be changed once and is now locked to your IC identity.');
    }
    const newName = text(b.name, 100);
    if (!newName) fail(400, 'Enter a valid full name.');
    await db.run('UPDATE users SET name = ?, name_locked = 1 WHERE id = ?', newName, req.user.id);
    req.user.name = newName;
    req.user.name_locked = 1;
  }

  // Allow editing Email if requested
  if (b.email && b.email.trim().toLowerCase() !== req.user.email.toLowerCase()) {
    const newEmail = b.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) fail(400, 'Enter a valid email address.');
    const existEmail = await db.get('SELECT id FROM users WHERE email = ? AND id != ?', newEmail, req.user.id);
    if (existEmail) fail(400, 'That email is already registered to another account.');
    await db.run('UPDATE users SET email = ? WHERE id = ?', newEmail, req.user.id);
    req.user.email = newEmail;
  }

  // Read payment details: strictly locked to 'Bank transfer' and req.user.name
  const pay = readPayDetails(b, req.user);

  const idType = b.id_type === 'passport' ? 'passport' : (b.id_type === 'ic' ? 'ic' : (current.id_type || 'ic'));
  let p;
  if (isAlreadyComplete) {
    // Allow updating editable profile fields (phone, city, DOB, gender, height, languages, photos, and bank details)
    // while keeping registered IC full name locked once name_locked is set.
    p = {
      ...current,
      phone: text(b.phone, 40) || current.phone,
      city: b.city !== undefined ? (text(b.city, 100) || current.city) : current.city,
      birth_date: b.birth_date !== undefined ? (text(b.birth_date, 10) || null) : current.birth_date,
      id_type: idType,
      ic_number: b.ic_number !== undefined ? validateIdNumber(b.ic_number, idType) : (current.ic_number || null),
      gender: b.gender !== undefined ? (text(b.gender, 20) || null) : current.gender,
      height_cm: b.height_cm !== undefined ? (b.height_cm ? int(b.height_cm) || null : null) : current.height_cm,
      languages: b.languages !== undefined ? text(b.languages, 200) : current.languages,
      ...pay,
      updated_at: nowIso(),
    };
    if (!p.phone) fail(400, 'Please enter your phone number.');
    if (!p.city) fail(400, 'Please enter the city/area you live in.');
    if (b.avatar) p.avatar = await saveDataUrl(req.user.id, b.avatar, IMAGE_TYPES, 4 * 1024 * 1024);
    if (b.ic_front) p.ic_front = await saveDataUrl(req.user.id, b.ic_front, IMAGE_TYPES, 4 * 1024 * 1024);
    if (b.ic_back) p.ic_back = await saveDataUrl(req.user.id, b.ic_back, IMAGE_TYPES, 4 * 1024 * 1024);
    if (b.body_front) p.body_front = await saveDataUrl(req.user.id, b.body_front, IMAGE_TYPES, 4 * 1024 * 1024);
    if (b.body_back) p.body_back = await saveDataUrl(req.user.id, b.body_back, IMAGE_TYPES, 4 * 1024 * 1024);
  } else {
    // Initial onboarding submission
    p = {
      phone: text(b.phone, 40),
      birth_date: text(b.birth_date, 10) || null,
      id_type: idType,
      ic_number: validateIdNumber(b.ic_number, idType),
      gender: text(b.gender, 20) || null,
      height_cm: b.height_cm ? int(b.height_cm) || null : null,
      city: text(b.city, 100),
      languages: text(b.languages, 200),
      experience: text(b.experience, 3000),
      skills: text(b.skills, 500),
      about: text(b.about, 1500),
      avatar: current.avatar || null,
      ic_front: current.ic_front || null,
      ic_back: current.ic_back || null,
      body_front: current.body_front || null,
      body_back: current.body_back || null,
      past_photos: current.past_photos || '[]',
      gear_certs: current.gear_certs || '[]',
      certificates: current.certificates || '[]',
      resume: current.resume || null,
      resume_name: current.resume_name || null,
      ...pay,
    };

    if (!p.phone) fail(400, 'Please enter your phone number.');
    if (!p.city) fail(400, 'Please enter the city/area you live in.');

    // KYC Photo Uploads
    if (b.avatar) p.avatar = await saveDataUrl(req.user.id, b.avatar, IMAGE_TYPES, 4 * 1024 * 1024);
    if (!p.avatar) fail(400, 'Please upload a clear Profile Photo of your face.');

    if (b.ic_front) p.ic_front = await saveDataUrl(req.user.id, b.ic_front, IMAGE_TYPES, 4 * 1024 * 1024);
    if (!p.ic_front) fail(400, 'Please upload your IC Front photo for identity verification.');

    if (b.ic_back) p.ic_back = await saveDataUrl(req.user.id, b.ic_back, IMAGE_TYPES, 4 * 1024 * 1024);
    if (!p.ic_back) fail(400, 'Please upload your IC Back photo for identity verification.');

    if (b.body_front) p.body_front = await saveDataUrl(req.user.id, b.body_front, IMAGE_TYPES, 4 * 1024 * 1024);
    if (!p.body_front) fail(400, 'Please upload your Full-Body (Front) photo for uniform fitting.');

    if (b.body_back) p.body_back = await saveDataUrl(req.user.id, b.body_back, IMAGE_TYPES, 4 * 1024 * 1024);
    if (!p.body_back) fail(400, 'Please upload your Full-Body (Back) photo for uniform fitting.');

    if (b.gear_certs) {
      p.gear_certs = Array.isArray(b.gear_certs) ? JSON.stringify(b.gear_certs)
        : typeof b.gear_certs === 'string' ? b.gear_certs : '[]';
    }

    if (b.certificates) {
      if (Array.isArray(b.certificates)) {
        const savedCerts = [];
        for (const c of b.certificates) {
          if (!c || !c.name) continue;
          let photo = c.cert_photo || c.file || null;
          if (typeof photo === 'string' && photo.startsWith('data:')) {
            photo = await saveDataUrl(req.user.id, photo, [...IMAGE_TYPES, 'application/pdf'], 4 * 1024 * 1024);
          }
          savedCerts.push({
            name: text(c.name, 120),
            ability: text(c.ability, 300) || '',
            cert_photo: photo,
            updated_at: nowIso(),
          });
        }
        p.certificates = JSON.stringify(savedCerts);
      } else if (typeof b.certificates === 'string') {
        p.certificates = b.certificates;
      }
    }

    if (b.past_photos) {
      if (Array.isArray(b.past_photos)) {
        const savedPast = [];
        for (const ph of b.past_photos.slice(0, 5)) {
          if (typeof ph === 'string' && ph.startsWith('data:')) {
            savedPast.push(await saveDataUrl(req.user.id, ph, IMAGE_TYPES, 4 * 1024 * 1024));
          } else if (typeof ph === 'string' && ph) {
            savedPast.push(ph);
          }
        }
        p.past_photos = JSON.stringify(savedPast);
      } else if (typeof b.past_photos === 'string') {
        p.past_photos = b.past_photos;
      }
    }

    if (b.resume?.dataUrl) {
      p.resume = await saveDataUrl(req.user.id, b.resume.dataUrl, RESUME_TYPES, 3 * 1024 * 1024);
      p.resume_name = text(b.resume.name, 200) || 'resume';
    }
    if (b.removeResume) p.resume = p.resume_name = null;
    if (!p.resume) fail(400, 'Please upload your Resume / CV (required).');
  }

  await db.run(`
    INSERT INTO profiles (user_id, phone, birth_date, id_type, ic_number, gender, height_cm, city, languages, experience, skills, about,
                          avatar, ic_front, ic_back, body_front, body_back, past_photos, gear_certs, certificates,
                          resume, resume_name, pay_method, bank_name, bank_account_name, bank_account_no, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id) DO UPDATE SET
      phone = excluded.phone, birth_date = excluded.birth_date, id_type = excluded.id_type, ic_number = excluded.ic_number, gender = excluded.gender,
      height_cm = excluded.height_cm, city = excluded.city, languages = excluded.languages,
      experience = excluded.experience, skills = excluded.skills, about = excluded.about,
      avatar = excluded.avatar, ic_front = excluded.ic_front, ic_back = excluded.ic_back,
      body_front = excluded.body_front, body_back = excluded.body_back,
      past_photos = excluded.past_photos, gear_certs = excluded.gear_certs, certificates = excluded.certificates,
      resume = excluded.resume, resume_name = excluded.resume_name,
      pay_method = excluded.pay_method, bank_name = excluded.bank_name,
      bank_account_name = excluded.bank_account_name, bank_account_no = excluded.bank_account_no,
      updated_at = excluded.updated_at`,
    req.user.id, p.phone, p.birth_date, p.id_type, p.ic_number, p.gender, p.height_cm, p.city, p.languages, p.experience, p.skills,
    p.about, p.avatar, p.ic_front, p.ic_back, p.body_front, p.body_back, p.past_photos, p.gear_certs, p.certificates,
    p.resume, p.resume_name, p.pay_method, p.bank_name, p.bank_account_name, p.bank_account_no, nowIso());

  return { ok: true, profile: await getProfile(req.user.id) };
}));

// ---------- payment details ----------

const PAY_METHODS = ['Bank transfer'];
const BANKS = ['Maybank', 'CIMB Bank', 'Public Bank', 'RHB Bank', 'Hong Leong Bank', 'AmBank', 'Bank Islam',
  'Bank Rakyat', 'BSN', 'Alliance Bank', 'Affin Bank', 'OCBC Bank', 'UOB', 'HSBC', 'Standard Chartered',
  'Agrobank', 'Bank Muamalat', 'GXBank', 'Other'];
const BANK_DIGIT_RULES = {
  Maybank: { lengths: [12], label: '12 digits' },
  'CIMB Bank': { lengths: [10, 14], label: '10 or 14 digits' },
  'Public Bank': { lengths: [10], label: '10 digits' },
  'RHB Bank': { lengths: [14], label: '14 digits' },
  'Hong Leong Bank': { lengths: [11], label: '11 digits' },
  AmBank: { lengths: [13], label: '13 digits' },
  'Bank Islam': { lengths: [14], label: '14 digits' },
  'Bank Rakyat': { lengths: [12], label: '12 digits' },
  BSN: { lengths: [16], label: '16 digits' },
  'Alliance Bank': { lengths: [15], label: '15 digits' },
  'Affin Bank': { lengths: [12], label: '12 digits' },
  'OCBC Bank': { lengths: [10, 12], label: '10 or 12 digits' },
  UOB: { min: 9, max: 12, label: '9–12 digits' },
  HSBC: { lengths: [12], label: '12 digits' },
  'Standard Chartered': { lengths: [10, 12], label: '10 or 12 digits' },
  Agrobank: { lengths: [16], label: '16 digits' },
  'Bank Muamalat': { lengths: [14], label: '14 digits' },
  GXBank: { min: 10, max: 16, label: '10–16 digits' },
  Other: { min: 8, max: 18, label: '8–18 digits' },
};
const PAY_FIELDS = ['pay_method', 'bank_name', 'bank_account_name', 'bank_account_no'];

function validateIdNumber(raw, idType = 'ic') {
  const s = text(raw, 24);
  if (!s) return null;
  if (idType === 'passport') {
    const clean = s.replace(/\s+/g, '').toUpperCase();
    if (!/^[A-Z0-9]{6,15}$/.test(clean) || !/\d/.test(clean)) {
      fail(400, 'Passport number must be 6–15 letters and numbers (no spaces or symbols, e.g. A12345678).');
    }
    return clean;
  }
  return validateMalaysianIC(s);
}

function validateMalaysianIC(raw) {
  const s = text(raw, 20);
  if (!s) return null;
  const digits = s.replace(/[\s-]/g, '');
  if (!/^\d{12}$/.test(digits)) {
    fail(400, 'Malaysian IC number must be exactly 12 digits (numbers only, e.g. 990512-14-5678).');
  }
  const yy = Number(digits.slice(0, 2));
  const mm = Number(digits.slice(2, 4));
  const dd = Number(digits.slice(4, 6));
  const pb = digits.slice(6, 8);
  const curYY = new Date().getFullYear() % 100;
  const yyyy = yy <= curYY ? 2000 + yy : 1900 + yy;
  const dt = new Date(yyyy, mm - 1, dd);
  if (mm < 1 || mm > 12 || dd < 1 || dt.getFullYear() !== yyyy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd) {
    fail(400, 'Invalid birth date in Malaysian IC number (first 6 digits must be YYMMDD).');
  }
  if (pb === '00') {
    fail(400, 'Invalid state/birthplace code in Malaysian IC number.');
  }
  return `${digits.slice(0, 6)}-${pb}-${digits.slice(8)}`;
}

/**
 * Strict payment details:
 * Supports Bank transfer only, while strictly locking the account holder name
 * to the user's registered IC full name (req.user.name).
 */
function readPayDetails(b, user) {
  const userName = (user && user.name ? user.name.trim() : null) || null;
  const bankName = text(b.bank_name || b.bank, 60) || null;
  const rawAcct = text(b.bank_account_no || b.accountNumber, 40);
  const acctDigits = rawAcct.replace(/[\s-]/g, '') || null;

  if (!bankName && !acctDigits) {
    return { pay_method: null, bank_name: null, bank_account_name: null, bank_account_no: null };
  }

  if (!bankName) fail(400, 'Choose your bank.');
  if (!acctDigits) fail(400, 'Enter your bank account number.');
  if (!/^\d+$/.test(acctDigits)) fail(400, 'Bank account number must contain numbers only (no letters or symbols).');

  const rule = BANK_DIGIT_RULES[bankName] || BANK_DIGIT_RULES.Other;
  if (rule.lengths && !rule.lengths.includes(acctDigits.length)) {
    fail(400, `${bankName} account numbers must be ${rule.label} (you entered ${acctDigits.length}).`);
  }
  if (rule.min && (acctDigits.length < rule.min || acctDigits.length > rule.max)) {
    fail(400, `${bankName} account numbers must be ${rule.label} (you entered ${acctDigits.length}).`);
  }

  return {
    pay_method: 'Bank transfer',
    bank_name: bankName,
    bank_account_name: userName || 'Registered User',
    bank_account_no: acctDigits,
  };
}

/** Organisers only see payment details for people they are paying (approved on their event). */
const withoutPayDetails = (p) => (p ? Object.fromEntries(Object.entries(p).filter(([k]) => !PAY_FIELDS.includes(k))) : p);

// ---------- part-timer: jobs ----------

app.get('/api/events', need('worker'), route(async (req) => {
  const [rows, myApps] = await Promise.all([
    db.all(`
      SELECT e.*, u.name AS organiser
      FROM events e
      JOIN users u ON u.id = e.admin_id
      WHERE e.end_at > ? AND (
        e.status = 'open'
        OR EXISTS (SELECT 1 FROM applications a WHERE a.event_id = e.id AND a.worker_id = ?)
      )
      ORDER BY COALESCE(e.is_urgent, 0) DESC, e.urgent_reposted_at DESC, e.start_at ASC`, nowIso(), req.user.id),
    db.all(`
      SELECT id, event_id, status, chosen_roles, batch_number, withdrawal_requested, replacement_status
      FROM applications
      WHERE worker_id = ? AND status != 'cancelled'`, req.user.id),
  ]);

  const batchAgg = rows.length
    ? await db.all(`
      SELECT event_id, COALESCE(batch_number, 1) AS batch_number,
        SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved_count,
        SUM(CASE WHEN status = 'waitlisted' THEN 1 ELSE 0 END) AS waitlist_count
      FROM applications
      WHERE event_id IN (${rows.map(() => '?').join(',')})
      GROUP BY event_id, COALESCE(batch_number, 1)`, ...rows.map((r) => r.id))
    : [];

  const listings = [];
  for (const e of rows) {
    const eventAgg = batchAgg.filter((x) => x.event_id === e.id);
    e.approved_count = eventAgg.reduce((s, x) => s + Number(x.approved_count || 0), 0);
    e.waitlist_count = eventAgg.reduce((s, x) => s + Number(x.waitlist_count || 0), 0);
    const batchSchedules = parseBatchSchedules(e);
    const batchCounts = {};
    for (const b of batchSchedules) {
      const agg = eventAgg.find((x) => Number(x.batch_number) === b.batch);
      batchCounts[b.batch] = {
        approved_count: Number(agg?.approved_count || 0),
        waitlist_count: Number(agg?.waitlist_count || 0),
        slots: b.slots,
      };
    }
    const eventApps = myApps.filter((a) => a.event_id === e.id);
    const firstApp = eventApps[0] || null;
    const baseEvent = {
      ...e,
      my_app_id: firstApp?.id || null,
      my_status: firstApp?.status || null,
      my_roles: firstApp?.chosen_roles || null,
      my_batch: firstApp?.batch_number || null,
      withdrawal_requested: firstApp?.withdrawal_requested || 0,
      replacement_status: firstApp?.replacement_status || null,
      my_applications: eventApps,
      batch_schedules: batchSchedules,
      batch_counts: batchCounts,
      my_batch: e.my_batch || 1,
    };

    const roles = splitTags(e.skills);
    const useBatchSystem = (e.batches || 1) > 1;
    // Follow the batches system when batches > 1 (one consolidated card with batch/role picker inside);
    // only split by role when it's a single-batch multi-role event.
    if (!useBatchSystem && roles.length > 1) {
      for (const r of roles) {
        const isMyRole = e.my_roles && e.my_roles.toLowerCase().includes(r.toLowerCase());
        listings.push({
          ...baseEvent,
          listing_id: `${e.id}_${encodeURIComponent(r.toLowerCase())}`,
          role: r,
          role_title: `${e.title} — ${r}`,
          is_multi_role: true,
          my_status: isMyRole ? e.my_status : (e.my_roles ? null : e.my_status),
        });
      }
    } else {
      listings.push({
        ...baseEvent,
        listing_id: String(e.id),
        role: roles[0] || 'General Crew',
        role_title: e.title,
        is_multi_role: false,
      });
    }
  }
  return { events: listings };
}));

app.post('/api/events/:id/apply', need('worker'), route(async (req) => {
  const event = await db.get('SELECT * FROM events WHERE id = ?', req.params.id);
  if (!event) fail(404, 'Event not found.');

  const prof = await getProfile(req.user.id);
  if (!profileComplete(prof)) {
    fail(400, 'Complete your profile and upload your required ID and photos before applying.');
  }

  // Check Frozen Mode
  if (prof.is_frozen) {
    fail(403, 'Your account is currently in Frozen Mode due to a late shift cancellation (<24h). Please contact organiser/support to request an account review.');
  }

  // Check Re-application Cooldown
  if (prof.cooldown_until && new Date(prof.cooldown_until) > new Date()) {
    fail(403, `You are in a temporary re-application cooldown until ${new Date(prof.cooldown_until).toLocaleString('en-GB')}.`);
  }

  if (event.status !== 'open') fail(400, 'This event is no longer taking applications.');

  const batchSchedules = parseBatchSchedules(event);
  const requestedBatch = int(req.body.batch_number) || 1;
  const chosenBatch = batchSchedules.find((b) => b.batch === requestedBatch);
  if (!chosenBatch) fail(400, 'Please select a valid batch.');

  const batchStart = chosenBatch.start_at || event.start_at;
  const batchEnd = chosenBatch.end_at || event.end_at;
  const batchSlots = chosenBatch.slots || event.slots;

  if (new Date(batchStart) <= new Date()) fail(400, `${chosenBatch.label} has already started.`);

  // Prevent holding two confirmed shifts (across other events) that overlap in date and time
  const bStartMs = new Date(batchStart).getTime();
  const bEndMs = new Date(batchEnd).getTime();
  const overlap = await findApprovedOverlap(req.user.id, batchStart, batchEnd);
  if (overlap) {
    fail(400, `Schedule Conflict: You already have an approved shift ("${overlap.title}") scheduled during this time (${new Date(overlap.start_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} – ${new Date(overlap.end_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}). You cannot hold overlapping shifts.`);
  }

  const stats = await workerStats(req.user.id);
  if (stats.rank.level < rankLevel(event.min_rank)) {
    const required = RANKS.find((r) => r.key === event.min_rank);
    fail(403, `This event needs rank ${required.name} or above. You are ${stats.rank.name}.`);
  }

  const eventApps = await db.all('SELECT * FROM applications WHERE event_id = ? AND worker_id = ?', event.id, req.user.id);
  const activeApps = eventApps.filter((a) => a.status !== 'cancelled');
  if (activeApps.some((a) => Number(a.batch_number || 1) === chosenBatch.batch)) {
    fail(409, `You have already applied to ${chosenBatch.label}.`);
  }
  const sameEventConflict = activeApps.map((a) => resolveBatchTiming({ ...event, batch_number: a.batch_number })).find((r) => {
    const rs = new Date(r.start_at).getTime();
    const re = new Date(r.end_at).getTime();
    return !(re <= bStartMs || rs >= bEndMs);
  });
  if (sameEventConflict) {
    fail(400, `Schedule Conflict: ${sameEventConflict.batch_label} overlaps in time with ${chosenBatch.label}. You cannot apply for both.`);
  }
  const existing = eventApps.find((a) => a.status === 'cancelled' && Number(a.batch_number || 1) === chosenBatch.batch) || null;
  const note = text(req.body.note, 500);

  // Pick roles (from chosen batch's roles if defined, otherwise from event skills) and languages
  const rolePool = chosenBatch.roles || event.skills;
  const roles = pickFrom(rolePool, req.body.roles);
  const languages = pickFrom(event.languages, req.body.languages);
  if (rolePool && !roles) fail(400, 'Pick at least one role you want to do.');
  if (event.languages && !languages) fail(400, 'Tick the languages you can speak.');
  if (req.body.acceptTerms !== true) fail(400, 'Please read and agree to all rules, penalties and non-prorated expected payout terms.');

  // Support Waitlist when slots in the chosen batch are full
  const batchApprovedRow = await db.get(
    "SELECT COUNT(*) AS n FROM applications WHERE event_id = ? AND COALESCE(batch_number, 1) = ? AND status = 'approved'",
    event.id, chosenBatch.batch
  );
  const currentApproved = Number(batchApprovedRow?.n || 0);
  const isFull = currentApproved >= batchSlots;
  const targetStatus = isFull ? 'waitlisted' : 'pending';

  if (existing) {
    await db.run(`
      UPDATE applications SET
        status = ?, note = ?, batch_number = ?, chosen_roles = ?, chosen_languages = ?,
        terms_accepted_at = ?, withdrawal_requested = 0, replacement_status = NULL,
        updated_at = ? WHERE id = ?`,
      targetStatus, note, chosenBatch.batch, roles || null, languages || null, nowIso(), nowIso(), existing.id);
  } else {
    await db.run(`
      INSERT INTO applications (event_id, worker_id, status, note, batch_number, chosen_roles, chosen_languages,
                                terms_accepted_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      event.id, req.user.id, targetStatus, note, chosenBatch.batch, roles || null, languages || null, nowIso(), nowIso(), nowIso());
  }

  // Parse deduction rules and send confirmation email receipt
  let deductionRules = [];
  try { deductionRules = JSON.parse(event.deduction_rules || '[]'); } catch { deductionRules = DEFAULT_DEDUCTIONS; }
  if (!deductionRules.length) deductionRules = DEFAULT_DEDUCTIONS;

  sendRulesAgreementEmail({
    to: req.user.email,
    workerName: req.user.name,
    event,
    role: roles || 'General Crew',
    deductionRules,
    agreedAt: nowIso(),
  }).catch((err) => console.error('[EmailService] Background send error:', err));

  return {
    ok: true,
    status: targetStatus,
    waitlisted: isFull,
    message: isFull
      ? 'Event slots are currently full. You have been placed on the priority waitlist!'
      : 'Application submitted successfully! A copy of the rules and penalties has been sent to your email.',
  };
}));

async function ownApplication(req) {
  const app = await db.get(`
    SELECT a.*, e.title, e.lat, e.lng, e.radius_m, e.start_at, e.end_at, e.batches, e.batch_schedules, e.slots,
           e.location_name, e.pay, e.pay_unit
    FROM applications a JOIN events e ON e.id = a.event_id WHERE a.id = ? AND a.worker_id = ?`, req.params.id, req.user.id);
  if (!app) fail(404, 'Shift not found.');
  return resolveBatchTiming(app);
}

app.post('/api/applications/:id/cancel', need('worker'), route(async (req) => {
  const app = await ownApplication(req);
  if (app.checkin_at) fail(400, 'You have already checked in to this shift.');
  if (!['pending', 'approved', 'waitlisted'].includes(app.status)) fail(400, 'This application cannot be cancelled.');

  // For pending or waitlisted applications, allow simple cancellation with no penalty
  if (app.status === 'pending' || app.status === 'waitlisted') {
    await db.run("UPDATE applications SET status = 'cancelled', updated_at = ? WHERE id = ?", nowIso(), app.id);
    return { ok: true, status: 'cancelled', message: 'Application withdrawn.' };
  }

  // Approved shift withdrawal rules
  const event = await db.get('SELECT * FROM events WHERE id = ?', app.event_id);
  const hoursUntilShift = (new Date(event.start_at).getTime() - Date.now()) / 36e5;

  if (hoursUntilShift < 24) {
    // < 24 hours: Block direct cancellation, require formal withdrawal request, apply penalty & freeze account
    const reason = text(req.body.reason, 500) || 'Late withdrawal (<24h notice)';
    await db.run(`
      UPDATE applications SET
        withdrawal_requested = 1,
        withdrawal_reason = ?,
        withdrawal_requested_at = ?,
        updated_at = ?
      WHERE id = ?`,
      reason, nowIso(), nowIso(), app.id);

    // Apply ranking penalty and freeze account
    await db.run(`
      UPDATE profiles SET
        is_frozen = 1,
        withdrawal_penalty_count = withdrawal_penalty_count + 1,
        updated_at = ?
      WHERE user_id = ?`,
      nowIso(), req.user.id);

    return {
      ok: true,
      status: 'withdrawal_requested',
      frozen: true,
      message: 'Late withdrawal request (<24h) submitted. Your account has been placed into Frozen Mode and a reliability penalty has been recorded.',
    };
  }

  if (hoursUntilShift > 48) {
    // > 48 hours: Allow direct withdrawal, apply 24h temporary re-application cooldown timer
    await db.run("UPDATE applications SET status = 'cancelled', updated_at = ? WHERE id = ?", nowIso(), app.id);
    const cooldownUntil = new Date(Date.now() + 24 * 36e5).toISOString();
    await db.run('UPDATE profiles SET cooldown_until = ?, updated_at = ? WHERE user_id = ?', cooldownUntil, nowIso(), req.user.id);
    return {
      ok: true,
      status: 'cancelled',
      cooldownUntil,
      message: 'Application withdrawn. A 24-hour re-application cooldown timer has been placed on your account.',
    };
  }

  // Between 24 and 48 hours: Allow withdrawal with 48h cooldown timer
  await db.run("UPDATE applications SET status = 'cancelled', updated_at = ? WHERE id = ?", nowIso(), app.id);
  const cooldownUntil = new Date(Date.now() + 48 * 36e5).toISOString();
  await db.run('UPDATE profiles SET cooldown_until = ?, updated_at = ? WHERE user_id = ?', cooldownUntil, nowIso(), req.user.id);
  return {
    ok: true,
    status: 'cancelled',
    cooldownUntil,
    message: 'Application withdrawn within 48h. A 48-hour re-application cooldown timer has been placed on your account.',
  };
}));

// Find Replacement / Substitute Flow
app.post('/api/applications/:id/substitute', need('worker'), route(async (req) => {
  const app = await ownApplication(req);
  if (app.status !== 'approved') fail(400, 'Only confirmed/approved crew can nominate a replacement.');
  if (app.checkin_at) fail(400, 'Shift has already checked in.');

  const emailOrName = text(req.body.candidate, 120);
  if (!emailOrName) fail(400, 'Enter the replacement crew member’s email or name.');

  const candidate = await db.get(`
    SELECT u.id, u.name, u.email, p.is_frozen
    FROM users u
    LEFT JOIN profiles p ON p.user_id = u.id
    WHERE (u.email = ? COLLATE NOCASE OR u.name = ?) AND u.role = 'worker'`,
    emailOrName, emailOrName);

  if (!candidate) fail(404, 'Crew member not found. Please ensure they are registered on CarchCrew.');
  if (candidate.id === req.user.id) fail(400, 'You cannot nominate yourself as a replacement.');
  if (candidate.is_frozen) fail(400, `${candidate.name}’s account is currently in Frozen Mode.`);

  // Check if candidate has overlapping shift using exact batch timing
  const event = await db.get('SELECT * FROM events WHERE id = ?', app.event_id);
  const targetTiming = resolveBatchTiming({ ...event, batch_number: app.batch_number });
  const overlap = await findApprovedOverlap(candidate.id, targetTiming.start_at, targetTiming.end_at, app.id);
  if (overlap) fail(400, `${candidate.name} already has an approved shift ("${overlap.title}") scheduled at this time.`);

  const note = text(req.body.note, 500);
  await db.run(`
    UPDATE applications SET
      replacement_worker_id = ?,
      replacement_status = 'pending',
      replacement_note = ?,
      updated_at = ?
    WHERE id = ?`,
    candidate.id, note, nowIso(), app.id);

  return {
    ok: true,
    candidateName: candidate.name,
    message: `Nominated ${candidate.name} as your replacement. Waiting for organiser approval.`,
  };
}));

app.get('/api/my/shifts', need('worker'), route(async (req) => {
  const rows = await db.all(`
    SELECT a.*, e.title, e.description, e.category, e.batches, e.batch_schedules, e.slots,
           e.call_time_min, e.outfit_head_to_toe, e.required_certs,
           e.venue_type, e.pic_name, e.pic_phone, e.rundown, e.checklists, e.quantity_targets,
           e.location_name, e.lat, e.lng, e.radius_m, e.start_at, e.end_at,
           e.pay, e.pay_unit, e.dress_code, e.payment_days, e.terms, e.skills, e.languages, e.deduction_rules,
           e.whatsapp_group_link, e.telegram_chat_id, e.briefing_required, e.briefing_at, e.briefing_note,
           u.name AS organiser,
           org_p.phone AS organiser_phone,
           sub_u.name AS replacement_worker_name,
           r.stars, r.score_10, r.strengths, r.punctuality, r.attitude, r.performance, r.comment AS rating_comment
    FROM applications a
    JOIN events e ON e.id = a.event_id
    JOIN users u ON u.id = e.admin_id
    LEFT JOIN profiles org_p ON org_p.user_id = e.admin_id
    LEFT JOIN users sub_u ON sub_u.id = a.replacement_worker_id
    LEFT JOIN ratings r ON r.application_id = a.id
    WHERE a.worker_id = ?
    ORDER BY e.start_at DESC`, req.user.id);

  // Photo tasks, submissions, quantity logs, and rating settings in parallel.
  const eventIds = [...new Set(rows.filter((r) => r.status === 'approved').map((r) => r.event_id))];
  const appIds = rows.map((r) => r.id);
  const [tasks, subs, qLogs, cfg] = await Promise.all([
    eventIds.length
      ? db.all(`SELECT * FROM event_tasks WHERE event_id IN (${eventIds.map(() => '?').join(',')})
                ORDER BY COALESCE(due_min, 100000), position, id`, ...eventIds)
      : [],
    db.all('SELECT * FROM task_submissions WHERE worker_id = ?', req.user.id),
    appIds.length
      ? db.all(`SELECT * FROM quantity_logs WHERE application_id IN (${appIds.map(() => '?').join(',')}) ORDER BY created_at DESC`, ...appIds)
      : [],
    getRatingSettings(),
  ]);
  const withTasks = (r) => (r.status !== 'approved' ? [] : tasks.filter((t) => t.event_id === r.event_id)
    .map((t) => ({ ...t, submission: subs.find((s) => s.task_id === t.id && s.application_id === r.id) || null })));
  const withQty = (appId) => qLogs.filter((q) => q.application_id === appId);
  const completedJobsCount = rows.filter((r) => r.status === 'approved' && r.checkout_at).length;
  const ratingsDisabled = !cfg.show_worker_ratings;
  const ratingsUnlocked = !ratingsDisabled && completedJobsCount >= cfg.rating_unlock_threshold;
  const showFeedback = ratingsUnlocked && cfg.show_worker_feedback;

  const mappedShifts = rows.map((rawRow) => {
    const r = resolveBatchTiming(rawRow);
    const logs = withQty(r.id);
    const myQtys = {};
    for (const l of logs) {
      myQtys[l.item_name] = (myQtys[l.item_name] || 0) + Number(l.count);
    }
    return {
      ...r,
      pic_name: r.pic_name || r.organiser,
      pic_phone: r.pic_phone || r.organiser_phone || '+60 12-345 6789',
      earnings: shiftEarnings(r, r),
      tasks: withTasks(r),
      quantity_logs: logs,
      my_quantities: myQtys,
      stars: ratingsUnlocked ? r.stars : null,
      score_10: ratingsUnlocked ? r.score_10 : null,
      rating_comment: showFeedback ? r.rating_comment : null,
      strengths: ratingsUnlocked ? r.strengths : null,
      rating_locked: !ratingsUnlocked,
      ratings_disabled: ratingsDisabled,
      rating_progress: { completed: completedJobsCount, required: cfg.rating_unlock_threshold },
    };
  });
  let pendingPayout = 0;
  let receivedPayout = 0;
  for (const s of mappedShifts) {
    if (s.status !== 'approved') continue;
    const amt = s.earnings?.amount || 0;
    if (amt > 0) {
      if (s.paid_at) receivedPayout += amt;
      else pendingPayout += amt;
    }
  }
  pendingPayout = Math.round(pendingPayout * 100) / 100;
  receivedPayout = Math.round(receivedPayout * 100) / 100;

  return {
    shifts: mappedShifts,
    summary: {
      pendingPayout,
      receivedPayout,
      currency: CURRENCY,
    },
    feedback: ratingsUnlocked
      ? await db.all(`
          SELECT r.id, r.stars, r.score_10, r.strengths, ${showFeedback ? 'r.comment' : 'NULL AS comment'}, r.created_at, e.title
          FROM ratings r JOIN applications a ON a.id = r.application_id
          JOIN events e ON e.id = a.event_id WHERE r.worker_id = ? ORDER BY r.created_at DESC LIMIT 20`, req.user.id)
      : [],
    ratingLock: {
      disabled: ratingsDisabled,
      locked: !ratingsUnlocked,
      completed: completedJobsCount,
      required: cfg.rating_unlock_threshold,
    },
  };
}));

app.get('/api/my/earnings', need('worker'), route(async (req) => {
  const rows = await db.all(`
    SELECT a.*, e.pay, e.pay_unit, e.start_at, e.end_at
    FROM applications a
    JOIN events e ON e.id = a.event_id
    WHERE a.worker_id = ? AND a.status = 'approved'`, req.user.id);
  let pendingPayout = 0;
  let receivedPayout = 0;
  for (const r of rows) {
    const earn = shiftEarnings(r, r);
    const amt = earn?.amount || 0;
    if (amt > 0) {
      if (r.paid_at) receivedPayout += amt;
      else pendingPayout += amt;
    }
  }
  return {
    pendingPayout: Math.round(pendingPayout * 100) / 100,
    receivedPayout: Math.round(receivedPayout * 100) / 100,
    currency: CURRENCY,
  };
}));

function readFix(body) {
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  const accuracy = Number(body.accuracy) || 0;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    fail(400, 'We could not read your location. Turn on location and try again.');
  }
  if (!body.photo) fail(400, 'Please take a photo as proof.');
  return { lat, lng, accuracy };
}

app.post('/api/applications/:id/briefing', need('worker'), route(async (req) => {
  const app = await ownApplication(req);
  if (app.status !== 'approved') fail(400, 'You are not approved for this shift.');
  if (app.briefing_checked_in_at) return { ok: true, briefing_checked_in_at: app.briefing_checked_in_at, message: 'Already checked in for briefing.' };
  const at = nowIso();
  await db.run('UPDATE applications SET briefing_checked_in_at = ?, updated_at = ? WHERE id = ?', at, at, app.id);
  return { ok: true, briefing_checked_in_at: at, message: 'Briefing attendance recorded.' };
}));

app.post('/api/admin/applications/:id/kick-briefing', need('admin'), route(async (req) => {
  const { app, event } = await appForAdmin(req);
  if (app.checkin_at) fail(400, 'Crew member has already checked in on site.');
  await db.run(`
    UPDATE applications SET
      status = 'cancelled',
      withdrawal_reason = 'Removed by organiser for failing to attend mandatory briefing',
      updated_at = ?
    WHERE id = ?`, nowIso(), app.id);
  return { ok: true, message: `Removed crew member from shift for missing briefing.` };
}));

app.post('/api/applications/:id/checklist', need('worker'), route(async (req) => {
  const app = await ownApplication(req);
  if (app.status !== 'approved') fail(400, 'You are not approved for this shift.');
  if (req.body.checklist_items !== undefined) {
    if (!app.checkin_at) fail(400, 'Please check in first before completing shift tasks.');
    if (app.checkout_at) fail(400, 'Shift checklist is locked after check-out.');
  }
  const preChecklist = req.body.pre_checklist !== undefined ? JSON.stringify(req.body.pre_checklist) : app.pre_checklist;
  const checklistItems = req.body.checklist_items !== undefined ? JSON.stringify(req.body.checklist_items) : app.checklist_items;
  await db.run('UPDATE applications SET pre_checklist = ?, checklist_items = ?, updated_at = ? WHERE id = ?', preChecklist, checklistItems, nowIso(), app.id);
  return { ok: true };
}));

app.post('/api/applications/:id/quantity', need('worker'), route(async (req) => {
  const app = await ownApplication(req);
  if (app.status !== 'approved') fail(400, 'You are not approved for this shift.');
  if (!app.checkin_at) fail(400, 'Please check in first before logging live quantities.');
  if (app.checkout_at) fail(400, 'Quantity reporting is locked after check-out.');
  const itemName = text(req.body.item_name, 100);
  const count = int(req.body.count);
  const note = text(req.body.note, 300) || null;
  if (!itemName) fail(400, 'Specify the item or metric being reported.');
  if (!Number.isInteger(count)) fail(400, 'Enter a valid count number.');
  const { lastInsertRowid } = await db.run(
    'INSERT INTO quantity_logs (event_id, application_id, worker_id, item_name, count, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    app.event_id, app.id, req.user.id, itemName, count, note, nowIso()
  );
  return { ok: true, id: lastInsertRowid, item_name: itemName, count, note, created_at: nowIso() };
}));

app.get('/api/applications/:id/quantities', need('worker'), route(async (req) => {
  const app = await ownApplication(req);
  const logs = await db.all('SELECT * FROM quantity_logs WHERE application_id = ? ORDER BY created_at DESC', app.id);
  const totals = {};
  for (const l of logs) {
    totals[l.item_name] = (totals[l.item_name] || 0) + (l.count || 0);
  }
  return { logs, totals };
}));

app.delete('/api/applications/:id/quantities/:logId', need('worker'), route(async (req) => {
  const app = await ownApplication(req);
  if (app.checkout_at) fail(400, 'Quantity reporting is locked after check-out.');
  const r = await db.run('DELETE FROM quantity_logs WHERE id = ? AND application_id = ? AND worker_id = ?', req.params.logId, app.id, req.user.id);
  if (!r.changes) fail(404, 'Log entry not found.');
  return { ok: true };
}));

app.get('/api/admin/events/:id/quantities', need('admin'), route(async (req) => {
  const event = await ownEvent(req);
  const logs = await db.all(`
    SELECT q.*, u.name AS worker_name
    FROM quantity_logs q
    JOIN users u ON u.id = q.worker_id
    WHERE q.event_id = ?
    ORDER BY q.created_at DESC`, event.id);
  const totals = {};
  const byWorker = {};
  for (const l of logs) {
    totals[l.item_name] = (totals[l.item_name] || 0) + (l.count || 0);
    byWorker[l.worker_name] = byWorker[l.worker_name] || {};
    byWorker[l.worker_name][l.item_name] = (byWorker[l.worker_name][l.item_name] || 0) + (l.count || 0);
  }
  return { logs, totals, byWorker };
}));

app.post('/api/applications/:id/checkin', need('worker'), route(async (req) => {
  const app = await ownApplication(req);
  if (app.status !== 'approved') fail(400, 'You are not approved for this shift.');
  if (app.checkin_at) fail(400, 'You have already checked in.');
  const now = Date.now();
  const opens = new Date(app.start_at).getTime() - CHECKIN_OPENS_MIN * 6e4;
  if (now < opens) fail(400, `Check-in opens ${CHECKIN_OPENS_MIN} minutes before the shift starts.`);
  if (now > new Date(app.end_at).getTime()) fail(400, 'This shift has already ended.');

  const fix = readFix(req.body);
  const dist = distanceMeters(fix.lat, fix.lng, app.lat, app.lng);
  const allowed = app.radius_m + Math.min(fix.accuracy, 100); // forgive some GPS drift
  if (dist > allowed) {
    fail(400, `You are ${fmtDistance(dist)} from ${app.location_name}. Get within ${app.radius_m} m to check in.`);
  }
  const photo = await saveDataUrl(req.user.id, req.body.photo, IMAGE_TYPES, 3 * 1024 * 1024);
  await db.run(`UPDATE applications SET checkin_at = ?, checkin_lat = ?, checkin_lng = ?, checkin_accuracy = ?,
                checkin_distance = ?, checkin_photo = ?, updated_at = ? WHERE id = ?`,
  nowIso(), fix.lat, fix.lng, fix.accuracy, dist, photo, nowIso(), app.id);
  return { ok: true, distance: dist };
}));

function checkoutCutoffMs(endIso) {
  const ymd = new Date(endIso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
  return new Date(`${ymd}T23:59:59.999+08:00`).getTime();
}

app.post('/api/applications/:id/checkout', need('worker'), route(async (req) => {
  const app = await ownApplication(req);
  if (!app.checkin_at) fail(400, 'You need to check in first.');
  if (app.checkout_at) fail(400, 'You have already checked out.');
  if (Date.now() > checkoutCutoffMs(app.end_at)) {
    fail(400, 'Self check-out closed at 11:59 pm on the event day. Please ask the organiser to update your check-out.');
  }
  const fix = readFix(req.body);
  const dist = distanceMeters(fix.lat, fix.lng, app.lat, app.lng);
  const outside = dist > app.radius_m + Math.min(fix.accuracy, 100) ? 1 : 0;
  const isEarly = Date.now() < new Date(app.end_at).getTime();
  const earlyReason = isEarly ? (text(req.body.reason, 300) || 'Checked out before scheduled shift end') : null;
  const photo = await saveDataUrl(req.user.id, req.body.photo, IMAGE_TYPES, 3 * 1024 * 1024);
  await db.run(`UPDATE applications SET checkout_at = ?, checkout_lat = ?, checkout_lng = ?, checkout_accuracy = ?,
                checkout_distance = ?, checkout_photo = ?, checkout_outside = ?, early_checkout_reason = ?, updated_at = ? WHERE id = ?`,
  nowIso(), fix.lat, fix.lng, fix.accuracy, dist, photo, outside, earlyReason, nowIso(), app.id);
  return { ok: true, distance: dist, outside: !!outside, early: isEarly };
}));

// Send the photo for one of the event's tasks. Sending again replaces the earlier photo.
app.post('/api/applications/:id/tasks/:taskId', need('worker'), route(async (req) => {
  const app = await ownApplication(req);
  if (app.status !== 'approved') fail(400, 'You are not approved for this shift.');
  if (!app.checkin_at) fail(400, 'Check in first, then do your tasks.');
  if (app.checkout_at) fail(400, 'You have already checked out of this shift.');
  const task = await db.get('SELECT * FROM event_tasks WHERE id = ? AND event_id = ?', req.params.taskId, app.event_id);
  if (!task) fail(404, 'Task not found.');
  let photo = '';
  if (task.task_type === 'drive') {
    photo = '';
  } else if (task.task_type === 'check') {
    if (req.body.undone) {
      await db.run('DELETE FROM task_submissions WHERE task_id = ? AND application_id = ?', task.id, app.id);
      return { ok: true, undone: true };
    }
    if (req.body.photo) {
      photo = await saveDataUrl(req.user.id, req.body.photo, IMAGE_TYPES, 3 * 1024 * 1024);
    }
  } else {
    if (!req.body.photo) fail(400, 'Please take a photo.');
    photo = await saveDataUrl(req.user.id, req.body.photo, IMAGE_TYPES, 3 * 1024 * 1024);
  }
  const hasFix = req.body.lat != null && req.body.lng != null
    && Number.isFinite(Number(req.body.lat)) && Number.isFinite(Number(req.body.lng));
  const lat = hasFix ? Number(req.body.lat) : null;
  const lng = hasFix ? Number(req.body.lng) : null;
  const markers = req.body.markers ? (typeof req.body.markers === 'string' ? req.body.markers : JSON.stringify(req.body.markers)) : null;
  await db.run(`
    INSERT INTO task_submissions (task_id, application_id, worker_id, photo, note, lat, lng, distance, highlight_markers, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (task_id, application_id) DO UPDATE SET photo = excluded.photo, note = excluded.note,
      lat = excluded.lat, lng = excluded.lng, distance = excluded.distance, highlight_markers = excluded.highlight_markers, created_at = excluded.created_at`,
  task.id, app.id, req.user.id, photo, text(req.body.note, 300) || null,
  lat, lng, hasFix ? distanceMeters(lat, lng, app.lat, app.lng) : null, markers, nowIso());
  return { ok: true };
}));

// ---------- event group chat (organiser + approved crew) ----------

async function chatEvent(req) {
  const event = await db.get('SELECT id, title, admin_id, start_at, end_at, location_name FROM events WHERE id = ?', req.params.id);
  if (!event) fail(404, 'Event not found.');
  if (req.user.role !== 'admin' && event.admin_id !== req.user.id) {
    const member = await db.get("SELECT 1 FROM applications WHERE event_id = ? AND worker_id = ? AND status = 'approved'",
      event.id, req.user.id);
    if (!member) fail(403, 'Only the organiser and approved crew can see this group.');
  }
  return event;
}

app.get('/api/events/:id/chat', need(), route(async (req) => {
  const event = await chatEvent(req);
  const after = int(req.query.after) || 0;
  const messages = (await db.all(`
    SELECT m.id, m.user_id, m.body, m.photo, m.created_at, u.name
    FROM messages m JOIN users u ON u.id = m.user_id
    WHERE m.event_id = ? AND m.id > ? ORDER BY m.id DESC LIMIT 200`, event.id, after)).reverse()
    // Chat pictures are served through the chat (members only), not the owner-only /files link.
    .map((m) => ({ ...m, photo: m.photo ? `/api/events/${event.id}/chat/photos/${m.id}` : null }));
  const out = { messages, me: req.user.id, organiserId: event.admin_id };
  if (!after) {
    out.event = event;
    const organiser = await db.get('SELECT id, name FROM users WHERE id = ?', event.admin_id);
    const crew = await db.all(`
      SELECT u.id, u.name, a.chosen_roles FROM applications a JOIN users u ON u.id = a.worker_id
      WHERE a.event_id = ? AND a.status = 'approved' ORDER BY u.name`, event.id);
    out.members = [{ ...organiser, organiser: true }, ...crew];
  }
  return out;
}));

app.post('/api/events/:id/chat', need(), route(async (req) => {
  const event = await chatEvent(req);
  const body = text(req.body.body, 1000);
  if (!body && !req.body.photo) fail(400, 'Type a message or add a photo first.');
  const photo = req.body.photo ? await saveDataUrl(req.user.id, req.body.photo, IMAGE_TYPES, 3 * 1024 * 1024) : null;
  const { lastInsertRowid } = await db.run('INSERT INTO messages (event_id, user_id, body, photo, created_at) VALUES (?, ?, ?, ?, ?)',
    event.id, req.user.id, body, photo, nowIso());
  return { ok: true, id: lastInsertRowid };
}));

// A picture posted in the chat: visible to the event's organiser and approved crew only.
app.get('/api/events/:id/chat/photos/:msgId', need(), route(async (req, res) => {
  const event = await chatEvent(req);
  const msg = await db.get('SELECT user_id, photo FROM messages WHERE id = ? AND event_id = ?', req.params.msgId, event.id);
  const m = msg?.photo?.match(/^\/files\/(\d+)\/([\w-]+\.\w+)$/);
  if (!m || !(await sendStoredFile(res, m[1], m[2]))) fail(404, 'Photo not found.');
}));

// ---------- organiser: events ----------

/** Accept an array or comma-separated string; return a tidy "A, B, C" string. */
/** Keep only the picks that are in the event's own list (matched case-insensitively), in the event's wording. */
function pickFrom(allowed, picks) {
  const options = String(allowed || '').split(',').map((s) => s.trim()).filter(Boolean);
  const wanted = new Set((Array.isArray(picks) ? picks : []).map((s) => String(s).trim().toLowerCase()));
  return options.filter((o) => wanted.has(o.toLowerCase())).join(', ');
}

function tags(v) {
  const list = (Array.isArray(v) ? v : String(v || '').split(','))
    .map((s) => String(s).trim().slice(0, 40)).filter(Boolean);
  return [...new Set(list)].slice(0, 20).join(', ');
}

/** Organiser's deduction list for an event: up to 12 rules of {label, amount, per_min?}. Stored as JSON. */
function readDeductionRules(v) {
  if (v === undefined || v === null || v === '') return null; // null = use the defaults
  let list = v;
  if (typeof v === 'string') { try { list = JSON.parse(v); } catch { fail(400, 'Deduction rules are not valid.'); } }
  if (!Array.isArray(list)) fail(400, 'Deduction rules are not valid.');
  const rules = list.slice(0, 12).map((r) => ({
    label: text(r?.label, 60),
    amount: Math.round(Number(r?.amount) * 100) / 100,
    ...(r?.per_min ? { per_min: int(r.per_min) } : {}),
  })).filter((r) => r.label);
  for (const r of rules) {
    if (!(r.amount >= 0 && r.amount <= 10000)) fail(400, `Enter an amount for “${r.label}”.`);
    if (r.per_min !== undefined && !(r.per_min >= 1 && r.per_min <= 240)) fail(400, 'Late deductions must be per 1 to 240 minutes.');
  }
  return JSON.stringify(rules);
}

function readEvent(b) {
  const e = {
    title: text(b.title, 150),
    description: text(b.description, 4000),
    category: ['Mascot', 'Flyering', 'Event', 'Promote'].includes(b.category) ? b.category : (text(b.category, 40) || 'Event'),
    batches: Math.max(1, Math.min(10, int(b.batches) || 1)),
    call_time_min: b.call_time_min !== undefined && b.call_time_min !== null ? int(b.call_time_min) : 30,
    outfit_head_to_toe: text(b.outfit_head_to_toe, 1000) || null,
    required_certs: text(b.required_certs, 500) || null,
    venue_type: ['outdoor', 'indoor', 'mall', 'convention', 'custom'].includes(b.venue_type) ? b.venue_type : 'outdoor',
    pic_name: text(b.pic_name, 100) || null,
    pic_phone: text(b.pic_phone, 40) || null,
    rundown: typeof b.rundown === 'object' ? JSON.stringify(b.rundown) : (text(b.rundown, 4000) || null),
    checklists: typeof b.checklists === 'object' ? JSON.stringify(b.checklists) : (text(b.checklists, 4000) || null),
    quantity_targets: typeof b.quantity_targets === 'object' ? JSON.stringify(b.quantity_targets) : (text(b.quantity_targets, 4000) || null),
    whatsapp_group_link: text(b.whatsapp_group_link, 300) || null,
    telegram_chat_id: text(b.telegram_chat_id, 100) || null,
    briefing_required: b.briefing_required === false || b.briefing_required === 0 || b.briefing_required === '0' ? 0 : 1,
    briefing_at: b.briefing_at ? (isNaN(new Date(b.briefing_at)) ? null : new Date(b.briefing_at).toISOString()) : null,
    briefing_note: text(b.briefing_note, 300) || null,
    location_name: text(b.location_name, 300),
    lat: Number(b.lat),
    lng: Number(b.lng),
    radius_m: int(b.radius_m),
    start_at: new Date(b.start_at),
    end_at: new Date(b.end_at),
    pay: Number(b.pay),
    pay_unit: b.pay_unit,
    dress_code: text(b.dress_code, 1000),
    slots: int(b.slots),
    min_rank: b.min_rank || 'rookie',
    status: b.status === 'closed' ? 'closed' : 'open',
    skills: tags(b.skills),
    languages: tags(b.languages),
    payment_days: b.payment_days === '' || b.payment_days == null ? 14 : int(b.payment_days),
    terms: text(b.terms, 4000),
    deduction_rules: readDeductionRules(b.deduction_rules),
  };
  if (!e.title) fail(400, 'Give the event a title.');
  if (!e.location_name) fail(400, 'Enter the location name or address.');
  if (!Number.isFinite(e.lat) || !Number.isFinite(e.lng)) fail(400, 'Pin the location on the map.');
  if (!(e.radius_m >= 20 && e.radius_m <= 5000)) fail(400, 'Check-in radius must be between 20 m and 5 km.');
  if (isNaN(e.start_at) || isNaN(e.end_at)) fail(400, 'Set a start and end time.');
  if (e.end_at <= e.start_at) fail(400, 'End time must be after start time.');
  if (!(e.pay >= 0)) fail(400, 'Enter the pay.');
  if (!['hour', 'day', 'shift'].includes(e.pay_unit)) fail(400, 'Choose how pay is counted.');
  if (!(e.slots >= 1 && e.slots <= 1000)) fail(400, 'Slots must be between 1 and 1000.');
  if (!RANKS.some((r) => r.key === e.min_rank)) fail(400, 'Unknown rank.');
  if (!(e.payment_days >= 0 && e.payment_days <= 120)) fail(400, 'Payment days must be between 0 and 120.');
  e.start_at = e.start_at.toISOString();
  e.end_at = e.end_at.toISOString();

  // Optional per-batch schedules when batches > 1
  let batchList = [];
  if (e.batches > 1 && b.batch_schedules) {
    let rawBatches = b.batch_schedules;
    if (typeof rawBatches === 'string') {
      try { rawBatches = JSON.parse(rawBatches); } catch { fail(400, 'Batch schedules format is invalid.'); }
    }
    if (Array.isArray(rawBatches) && rawBatches.length) {
      batchList = rawBatches.slice(0, e.batches).map((item, idx) => {
        const bs = new Date(item.start_at);
        const be = new Date(item.end_at);
        const bSlots = int(item.slots);
        if (isNaN(bs) || isNaN(be)) fail(400, `Set a valid start and end time for Batch ${idx + 1}.`);
        if (be <= bs) fail(400, `Batch ${idx + 1} end time must be after its start time.`);
        if (!(bSlots >= 1 && bSlots <= 1000)) fail(400, `Slots for Batch ${idx + 1} must be between 1 and 1000.`);
        return {
          batch: idx + 1,
          label: text(item.label, 60) || `Batch ${idx + 1}`,
          roles: tags(item.roles) || '',
          start_at: bs.toISOString(),
          end_at: be.toISOString(),
          slots: bSlots,
        };
      });
      if (batchList.length === e.batches) {
        const minStart = Math.min(...batchList.map((x) => new Date(x.start_at).getTime()));
        const maxEnd = Math.max(...batchList.map((x) => new Date(x.end_at).getTime()));
        e.start_at = new Date(minStart).toISOString();
        e.end_at = new Date(maxEnd).toISOString();
        e.slots = batchList.reduce((sum, x) => sum + x.slots, 0);
      }
    }
  }
  e.batch_schedules = JSON.stringify(batchList);
  return e;
}

async function ownEvent(req, id = req.params.id) {
  const event = await db.get('SELECT * FROM events WHERE id = ?', id);
  if (!event) fail(404, 'Event not found.');
  return event;
}

app.get('/api/admin/events', need('admin'), route(async () => {
  const [events, counts] = await Promise.all([
    db.all('SELECT * FROM events ORDER BY start_at DESC'),
    db.all(`
      SELECT event_id,
        SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved_count,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
        SUM(CASE WHEN status = 'waitlisted' THEN 1 ELSE 0 END) AS waitlist_count,
        SUM(CASE WHEN checkin_at IS NOT NULL THEN 1 ELSE 0 END) AS checked_in_count
      FROM applications
      GROUP BY event_id`),
  ]);
  const byEvent = new Map(counts.map((c) => [c.event_id, c]));
  return {
    events: events.map((e) => {
      const c = byEvent.get(e.id);
      return {
        ...e,
        approved_count: Number(c?.approved_count || 0),
        pending_count: Number(c?.pending_count || 0),
        waitlist_count: Number(c?.waitlist_count || 0),
        checked_in_count: Number(c?.checked_in_count || 0),
      };
    }),
  };
}));

app.post('/api/admin/events', need('admin'), route(async (req) => {
  const e = readEvent(req.body);
  const { lastInsertRowid } = await db.run(`
    INSERT INTO events (admin_id, title, description, category, batches, batch_schedules, call_time_min, outfit_head_to_toe, required_certs,
                        venue_type, pic_name, pic_phone, rundown, checklists, quantity_targets, whatsapp_group_link, telegram_chat_id,
                        briefing_required, briefing_at, briefing_note,
                        location_name, lat, lng, radius_m, start_at, end_at,
                        pay, pay_unit, dress_code, slots, min_rank, status, skills, languages, payment_days, terms,
                        deduction_rules, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  req.user.id, e.title, e.description, e.category, e.batches, e.batch_schedules, e.call_time_min, e.outfit_head_to_toe, e.required_certs,
  e.venue_type, e.pic_name, e.pic_phone, e.rundown, e.checklists, e.quantity_targets, e.whatsapp_group_link, e.telegram_chat_id,
  e.briefing_required, e.briefing_at, e.briefing_note,
  e.location_name, e.lat, e.lng, e.radius_m, e.start_at, e.end_at,
  e.pay, e.pay_unit, e.dress_code, e.slots, e.min_rank, e.status, e.skills, e.languages, e.payment_days, e.terms,
  e.deduction_rules ?? JSON.stringify(DEFAULT_DEDUCTIONS), nowIso());
  return { ok: true, id: lastInsertRowid };
}));

app.put('/api/admin/events/:id', need('admin'), route(async (req) => {
  await ownEvent(req);
  const e = readEvent(req.body);
  await db.run(`
    UPDATE events SET title = ?, description = ?, category = ?, batches = ?, batch_schedules = ?, call_time_min = ?, outfit_head_to_toe = ?, required_certs = ?,
      venue_type = ?, pic_name = ?, pic_phone = ?, rundown = ?, checklists = ?, quantity_targets = ?,
      whatsapp_group_link = ?, telegram_chat_id = ?, briefing_required = ?, briefing_at = ?, briefing_note = ?,
      location_name = ?, lat = ?, lng = ?, radius_m = ?, start_at = ?,
      end_at = ?, pay = ?, pay_unit = ?, dress_code = ?, slots = ?, min_rank = ?, status = ?,
      skills = ?, languages = ?, payment_days = ?, terms = ?, deduction_rules = COALESCE(?, deduction_rules) WHERE id = ?`,
  e.title, e.description, e.category, e.batches, e.batch_schedules, e.call_time_min, e.outfit_head_to_toe, e.required_certs,
  e.venue_type, e.pic_name, e.pic_phone, e.rundown, e.checklists, e.quantity_targets,
  e.whatsapp_group_link, e.telegram_chat_id, e.briefing_required, e.briefing_at, e.briefing_note,
  e.location_name, e.lat, e.lng, e.radius_m, e.start_at, e.end_at, e.pay, e.pay_unit,
  e.dress_code, e.slots, e.min_rank, e.status, e.skills, e.languages, e.payment_days, e.terms, e.deduction_rules, req.params.id);
  return { ok: true };
}));

app.post('/api/admin/events/:id/urgent', need('admin'), route(async (req) => {
  const event = await ownEvent(req);
  const nextUrgent = req.body.urgent !== undefined ? (req.body.urgent ? 1 : 0) : (event.is_urgent ? 0 : 1);
  const repostedAt = nextUrgent ? nowIso() : null;
  // When triggering Urgent Repost, automatically reopen applications so it immediately appears at the top of Find Jobs
  const nextStatus = nextUrgent ? 'open' : event.status;
  await db.run(
    'UPDATE events SET is_urgent = ?, urgent_reposted_at = ?, status = ? WHERE id = ?',
    nextUrgent, repostedAt, nextStatus, event.id
  );
  return {
    ok: true,
    is_urgent: !!nextUrgent,
    status: nextStatus,
    message: nextUrgent
      ? 'Marked as Urgent. Event reopened and pinned to the top of Find Jobs.'
      : 'Urgent status removed.',
  };
}));

app.delete('/api/admin/events/:id', need('admin'), route(async (req) => {
  const event = await ownEvent(req);
  // Delete children explicitly (the hosted database may not enforce ON DELETE CASCADE).
  await db.batch([
    ['DELETE FROM ratings WHERE application_id IN (SELECT id FROM applications WHERE event_id = ?)', event.id],
    ['DELETE FROM task_submissions WHERE task_id IN (SELECT id FROM event_tasks WHERE event_id = ?)', event.id],
    ['DELETE FROM event_tasks WHERE event_id = ?', event.id],
    ['DELETE FROM messages WHERE event_id = ?', event.id],
    ['DELETE FROM applications WHERE event_id = ?', event.id],
    ['DELETE FROM events WHERE id = ?', event.id],
  ]);
  return { ok: true };
}));

app.get('/api/admin/events/:id', need('admin'), route(async (req) => {
  const event = await ownEvent(req);
  const [stats, apps, qtyLogs, tasks, submissions, msgCountRow] = await Promise.all([
    allWorkerStats(),
    db.all(`
      SELECT a.*, u.name, u.email, p.phone, p.avatar, p.city, p.languages, p.skills, p.experience,
             p.pay_method, p.bank_name, p.bank_account_name, p.bank_account_no,
             p.gear_certs, p.certificates, p.ic_front, p.ic_back, p.body_front, p.body_back, p.past_photos, p.resume, p.resume_name,
             r.stars, r.score_10, r.strengths, r.internal_positive_notes, r.internal_negative_notes,
             r.punctuality, r.attitude, r.performance, r.comment AS rating_comment
      FROM applications a
      JOIN users u ON u.id = a.worker_id
      LEFT JOIN profiles p ON p.user_id = a.worker_id
      LEFT JOIN ratings r ON r.application_id = a.id
      WHERE a.event_id = ? ORDER BY a.created_at`, event.id),
    db.all(`
      SELECT q.*, u.name AS worker_name FROM quantity_logs q
      JOIN users u ON u.id = q.worker_id WHERE q.event_id = ? ORDER BY q.created_at DESC`, event.id),
    eventTasks(event.id),
    db.all(`SELECT s.* FROM task_submissions s JOIN event_tasks t ON t.id = s.task_id WHERE t.event_id = ?`, event.id),
    db.get('SELECT COUNT(*) AS n FROM messages WHERE event_id = ?', event.id),
  ]);
  const qtyTotals = {};
  const byWorker = {};
  for (const l of qtyLogs) {
    qtyTotals[l.item_name] = (qtyTotals[l.item_name] || 0) + (l.count || 0);
    byWorker[l.worker_name] = byWorker[l.worker_name] || {};
    byWorker[l.worker_name][l.item_name] = (byWorker[l.worker_name][l.item_name] || 0) + (l.count || 0);
  }

  return {
    event,
    applications: apps.map((a) => {
      const earnings = shiftEarnings(event, a);
      const gross = earnings ? earnings.gross : expectedPay(event);
      const deduction = a.deduction || 0;
      const bonus = a.bonus_amount || 0;
      const finalPayout = Math.max(0, Math.round((gross - deduction + bonus) * 100) / 100);
      return {
        ...(a.status === 'approved' ? a : withoutPayDetails(a)),
        stats: stats.get(a.worker_id),
        earnings,
        final_payout_amount: finalPayout,
      };
    }),
    quantities: { logs: qtyLogs, totals: qtyTotals, byWorker },
    tasks,
    submissions,
    messageCount: msgCountRow?.n || 0,
  };
}));

// ---------- organiser: photo tasks ----------

function eventTasks(eventId) {
  return db.all('SELECT * FROM event_tasks WHERE event_id = ? ORDER BY COALESCE(due_min, 100000), position, id', eventId);
}

function readTask(b) {
  const taskType = ['drive', 'check'].includes(b.task_type) ? b.task_type : 'photo';
  const driveUrl = taskType === 'drive' ? text(b.drive_url, 500) : null;
  const repeatMin = b.repeat_min === '' || b.repeat_min === null || b.repeat_min === undefined ? null : int(b.repeat_min);
  const dueMin = repeatMin !== null ? null : (b.due_min === '' || b.due_min === null || b.due_min === undefined ? null : int(b.due_min));
  const t = {
    title: text(b.title, 120),
    instructions: text(b.instructions, 1000) || null,
    due_min: dueMin,
    repeat_min: repeatMin,
    task_type: taskType,
    drive_url: driveUrl,
  };
  if (!t.title) fail(400, 'Give the task a name.');
  if (t.task_type === 'drive' && (!t.drive_url || !/^https?:\/\//i.test(t.drive_url))) {
    fail(400, 'Enter a valid Google Drive URL starting with https:// or http://.');
  }
  if (t.due_min !== null && !(t.due_min >= 0 && t.due_min <= 1440)) fail(400, 'Due time must be 0 to 1440 minutes after the start.');
  if (t.repeat_min !== null && !(t.repeat_min >= 5 && t.repeat_min <= 720)) fail(400, 'Recurring interval must be between 5 and 720 minutes.');
  return t;
}

async function ownTask(req) {
  const task = await db.get('SELECT * FROM event_tasks WHERE id = ?', req.params.id);
  if (!task) fail(404, 'Task not found.');
  await ownEvent(req, task.event_id);
  return task;
}

app.post('/api/admin/events/:id/tasks', need('admin'), route(async (req) => {
  const event = await ownEvent(req);
  const t = readTask(req.body);
  const { n } = await db.get('SELECT COUNT(*) AS n FROM event_tasks WHERE event_id = ?', event.id);
  if (n >= 20) fail(400, 'An event can have up to 20 tasks.');
  const { lastInsertRowid } = await db.run(
    'INSERT INTO event_tasks (event_id, title, instructions, due_min, repeat_min, task_type, drive_url, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    event.id, t.title, t.instructions, t.due_min, t.repeat_min, t.task_type, t.drive_url, n, nowIso());
  return { ok: true, id: lastInsertRowid };
}));

app.put('/api/admin/tasks/:id', need('admin'), route(async (req) => {
  const task = await ownTask(req);
  const t = readTask(req.body);
  await db.run(
    'UPDATE event_tasks SET title = ?, instructions = ?, due_min = ?, repeat_min = ?, task_type = ?, drive_url = ? WHERE id = ?',
    t.title, t.instructions, t.due_min, t.repeat_min, t.task_type, t.drive_url, task.id
  );
  return { ok: true };
}));

app.delete('/api/admin/tasks/:id', need('admin'), route(async (req) => {
  const task = await ownTask(req);
  await db.batch([
    ['DELETE FROM task_submissions WHERE task_id = ?', task.id],
    ['DELETE FROM event_tasks WHERE id = ?', task.id],
  ]);
  return { ok: true };
}));

async function appForAdmin(req) {
  const app = await db.get('SELECT * FROM applications WHERE id = ?', req.params.id);
  if (!app) fail(404, 'Application not found.');
  const event = await ownEvent(req, app.event_id);
  return { app, event };
}

app.post('/api/admin/applications/:id/status', need('admin'), route(async (req) => {
  const { app, event } = await appForAdmin(req);
  const status = req.body.status;
  if (!['approved', 'rejected', 'pending', 'waitlisted'].includes(status)) fail(400, 'Unknown status.');
  if (app.status === 'cancelled') fail(400, 'The part-timer cancelled this application.');
  if (app.checkin_at && status !== 'approved') fail(400, 'This person has already checked in.');

  if (status === 'approved' && app.status !== 'approved') {
    if ((await approvedCount(event.id)) >= event.slots) {
      fail(400, `All ${event.slots} slots are filled. Raise the slot count to approve more.`);
    }
    // Prevent schedule conflict using each application's exact batch timing
    const targetTiming = resolveBatchTiming({ ...event, batch_number: app.batch_number });
    const overlap = await findApprovedOverlap(app.worker_id, targetTiming.start_at, targetTiming.end_at, app.id);
    if (overlap) {
      fail(400, `Schedule Conflict: This crew member already has an approved shift ("${overlap.title}") scheduled at this time.`);
    }
  }

  await db.run('UPDATE applications SET status = ?, updated_at = ? WHERE id = ?', status, nowIso(), app.id);
  if (status === 'approved' && app.status !== 'approved') {
    const worker = await db.get('SELECT name, email FROM users WHERE id = ?', app.worker_id);
    if (worker?.email) {
      const targetTiming = resolveBatchTiming({ ...event, batch_number: app.batch_number });
      const appUrl = `${req.protocol}://${req.get('host')}`;
      await sendApplicationApprovedEmail({
        to: worker.email,
        workerName: worker.name,
        event: { ...event, start_at: targetTiming.start_at, end_at: targetTiming.end_at },
        batchLabel: Number(event.batches || 1) > 1 ? targetTiming.batch_label : '',
        role: app.chosen_roles || event.skills || 'General Crew',
        appUrl,
      }).catch(() => {});
    }
  }
  return { ok: true };
}));

// Organiser approves substitute worker nominated by original crew
app.post('/api/admin/applications/:id/replacement/approve', need('admin'), route(async (req) => {
  const { app, event } = await appForAdmin(req);
  if (!app.replacement_worker_id || app.replacement_status !== 'pending') {
    fail(400, 'No pending replacement request on this application.');
  }
  const substitute = await db.get('SELECT * FROM users WHERE id = ?', app.replacement_worker_id);
  if (!substitute) fail(404, 'Replacement worker not found.');

  await db.batch([
    // Cancel original worker's application with replacement approved flag
    [`UPDATE applications SET status = 'cancelled', replacement_status = 'approved', updated_at = ? WHERE id = ?`, nowIso(), app.id],
    // Create or approve substitute application
    [`INSERT INTO applications (event_id, worker_id, status, chosen_roles, note, terms_accepted_at, created_at, updated_at)
      VALUES (?, ?, 'approved', ?, 'Approved substitute transfer', ?, ?, ?)
      ON CONFLICT (event_id, worker_id) DO UPDATE SET status = 'approved', updated_at = excluded.updated_at`,
      event.id, substitute.id, app.chosen_roles, nowIso(), nowIso(), nowIso()],
  ]);

  return { ok: true, message: `Replacement approved. ${substitute.name} is now confirmed for this shift.` };
}));

// Organiser declines substitute worker
app.post('/api/admin/applications/:id/replacement/reject', need('admin'), route(async (req) => {
  const { app } = await appForAdmin(req);
  if (!app.replacement_worker_id || app.replacement_status !== 'pending') {
    fail(400, 'No pending replacement request on this application.');
  }
  await db.run("UPDATE applications SET replacement_status = 'rejected', updated_at = ? WHERE id = ?", nowIso(), app.id);
  return { ok: true, message: 'Replacement request declined.' };
}));

// Organiser unfreezes a worker's account
app.post('/api/admin/users/:id/unfreeze', need('admin'), route(async (req) => {
  const user = await db.get("SELECT * FROM users WHERE id = ? AND role = 'worker'", req.params.id);
  if (!user) fail(404, 'Part-timer not found.');
  await db.run("UPDATE profiles SET is_frozen = 0, cooldown_until = NULL, updated_at = ? WHERE user_id = ?", nowIso(), user.id);
  return { ok: true, message: `Account for ${user.name} has been unfrozen.` };
}));

// Deduct pay for breaking the event rules (late, wrong attire, poor work...). Amount 0 removes it.
// Send items: [{label, amount}] (picked from the event's deduction list, or custom). An empty list removes it.
app.post('/api/admin/applications/:id/deduct', need('admin'), needPayoutAdmin, route(async (req) => {
  const { app } = await appForAdmin(req);
  if (app.status !== 'approved') fail(400, 'You can only deduct from approved crew.');
  if (app.paid_at) fail(400, 'This person is already marked as paid. Undo that first to change the deduction.');
  let items = Array.isArray(req.body.items) ? req.body.items
    : Number(req.body.amount) > 0 ? [{ label: req.body.reason, amount: req.body.amount }] : [];
  items = items.slice(0, 20).map((i) => ({ label: text(i?.label, 100), amount: Math.round(Number(i?.amount) * 100) / 100 }))
    .filter((i) => i.amount > 0);
  for (const i of items) {
    if (!(i.amount <= 100000)) fail(400, 'Enter a valid amount.');
    if (!i.label) fail(400, 'Give a reason so the part-timer knows why.');
  }
  const total = Math.round(items.reduce((n, i) => n + i.amount, 0) * 100) / 100;
  await db.run('UPDATE applications SET deduction = ?, deduction_reason = ?, deduction_items = ?, updated_at = ? WHERE id = ?',
    total, items.length ? items.map((i) => i.label).join(', ').slice(0, 300) : null,
    items.length ? JSON.stringify(items) : null, nowIso(), app.id);
  return { ok: true };
}));

// Adjust pay: deduction (negative), bonus (positive), notes, and calculation breakdown
app.post('/api/admin/applications/:id/adjust', need('admin'), needPayoutAdmin, route(async (req) => {
  const { app, event } = await appForAdmin(req);
  if (app.status !== 'approved') fail(400, 'You can only adjust pay for approved crew.');
  if (app.paid_at) fail(400, 'This person is already marked as paid. Undo payment first to adjust pay.');

  const deduction = Math.max(0, Number(req.body.deduction) || 0);
  const bonus = Math.max(0, Number(req.body.bonus_amount) || 0);
  const note = text(req.body.adjustment_note || req.body.reason, 500) || null;
  let items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length && deduction > 0) items = [{ label: note || 'Deduction', amount: deduction }];

  const earnings = shiftEarnings(event, app);
  const gross = earnings ? earnings.gross : expectedPay(event);
  const finalPayout = Math.max(0, Math.round((gross - deduction + bonus) * 100) / 100);

  await db.run(`
    UPDATE applications
    SET deduction = ?, bonus_amount = ?, deduction_reason = ?, adjustment_note = ?,
        deduction_items = ?, final_payout_amount = ?, updated_at = ?
    WHERE id = ?`,
    deduction, bonus, note, note, JSON.stringify(items), finalPayout, nowIso(), app.id);

  return { ok: true, deduction, bonus_amount: bonus, final_payout_amount: finalPayout, message: 'Pay adjustment saved.' };
}));

// Record that the organiser has paid this person (with custom payment date support).
app.post('/api/admin/applications/:id/paid', need('admin'), needPayoutAdmin, route(async (req) => {
  const { app } = await appForAdmin(req);
  if (app.status !== 'approved') fail(400, 'Only approved crew can be marked as paid.');
  const paid = Boolean(req.body.paid);
  const paidAt = paid ? (req.body.paid_at ? new Date(req.body.paid_at).toISOString() : nowIso()) : null;
  await db.run('UPDATE applications SET paid_at = ?, updated_at = ? WHERE id = ?', paidAt, nowIso(), app.id);
  return { ok: true, paid_at: paidAt };
}));

// Bulk mark multiple approved crew applications as paid (with custom payment date support).
app.post('/api/admin/applications/bulk-paid', need('admin'), needPayoutAdmin, route(async (req) => {
  const rawIds = Array.isArray(req.body.ids) ? req.body.ids : [];
  const ids = [...new Set(rawIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) fail(400, 'Select at least one shift to mark as paid.');
  const paidAt = req.body.paid_at ? new Date(req.body.paid_at).toISOString() : nowIso();
  const placeholders = ids.map(() => '?').join(',');
  const owned = await db.all(`
    SELECT a.id
    FROM applications a
    WHERE a.id IN (${placeholders}) AND a.status = 'approved'
  `, ...ids);
  const ownedIds = owned.map((r) => r.id);
  if (!ownedIds.length) fail(404, 'No matching approved shifts found.');
  const ownedPh = ownedIds.map(() => '?').join(',');
  await db.run(
    `UPDATE applications SET paid_at = ?, updated_at = ? WHERE id IN (${ownedPh})`,
    paidAt, nowIso(), ...ownedIds
  );
  return { ok: true, updatedCount: ownedIds.length, paid_at: paidAt };
}));

// Organiser manual override for Check-In, Check-Out, and Briefing when crew have phone/GPS issues.
app.post('/api/admin/applications/:id/override-attendance', need('admin'), route(async (req) => {
  const { app } = await appForAdmin(req);
  if (app.status !== 'approved') fail(400, 'Only approved crew can have attendance updated.');

  const b = req.body || {};
  let checkinAt = app.checkin_at;
  let checkinDist = app.checkin_distance;
  if (b.checkin_at !== undefined) {
    if (b.checkin_at) {
      const d = new Date(b.checkin_at);
      if (Number.isNaN(d.getTime())) fail(400, 'Invalid check-in time.');
      checkinAt = d.toISOString();
      if (checkinDist == null) checkinDist = 0;
    } else {
      checkinAt = null;
      checkinDist = null;
    }
  }

  let checkoutAt = app.checkout_at;
  let checkoutDist = app.checkout_distance;
  let checkoutOut = app.checkout_outside;
  if (b.checkout_at !== undefined) {
    if (b.checkout_at) {
      const d = new Date(b.checkout_at);
      if (Number.isNaN(d.getTime())) fail(400, 'Invalid check-out time.');
      checkoutAt = d.toISOString();
      if (checkoutDist == null) checkoutDist = 0;
      checkoutOut = 0;
    } else {
      checkoutAt = null;
      checkoutDist = null;
      checkoutOut = 0;
    }
  }

  let briefedAt = app.briefing_checked_in_at;
  if (b.briefed === true && !briefedAt) briefedAt = checkinAt || nowIso();
  else if (b.briefed === false) briefedAt = null;

  await db.run(
    `UPDATE applications
     SET checkin_at = ?, checkin_distance = ?, checkout_at = ?, checkout_distance = ?, checkout_outside = ?,
         briefing_checked_in_at = ?, updated_at = ?
     WHERE id = ?`,
    checkinAt, checkinDist, checkoutAt, checkoutDist, checkoutOut, briefedAt, nowIso(), app.id
  );
  return { ok: true, checkin_at: checkinAt, checkout_at: checkoutAt, briefing_checked_in_at: briefedAt };
}));

app.post('/api/admin/applications/:id/rate', need('admin'), route(async (req) => {
  const { app, event } = await appForAdmin(req);
  if (app.status !== 'approved') fail(400, 'You can only rate approved crew.');
  if (!app.checkout_at && new Date(event.end_at) > new Date()) {
    fail(400, 'You can rate once they check out or the event ends.');
  }

  const score10 = req.body.score_10 != null && req.body.score_10 !== '' ? Number(req.body.score_10) : null;
  if (score10 != null && (score10 < 1 || score10 > 10)) {
    fail(400, 'Rating score must be between 1.0 and 10.0.');
  }

  // Non-retroactive: Backward compatibility with 1-5 scale for legacy ladder thresholds
  const stars = score10 != null
    ? Math.round((score10 / 2) * 10) / 10
    : Math.round((['punctuality', 'attitude', 'performance'].map((k) => Number(req.body[k]) || 3).reduce((a, b) => a + b, 0) / 3) * 10) / 10;

  const punctuality = Math.max(1, Math.min(5, Math.round(Number(req.body.punctuality) || (score10 ? score10 / 2 : 3))));
  const attitude = Math.max(1, Math.min(5, Math.round(Number(req.body.attitude) || (score10 ? score10 / 2 : 3))));
  const performance = Math.max(1, Math.min(5, Math.round(Number(req.body.performance) || (score10 ? score10 / 2 : 3))));

  const strengths = req.body.strengths ? (Array.isArray(req.body.strengths) ? JSON.stringify(req.body.strengths) : String(req.body.strengths)) : null;
  const internalPos = text(req.body.internal_positive_notes, 1500) || null;
  const internalNeg = text(req.body.internal_negative_notes, 1500) || null;
  const comment = text(req.body.comment, 1000) || null;

  await db.run(`
    INSERT INTO ratings (application_id, admin_id, worker_id, punctuality, attitude, performance, stars, score_10, strengths, internal_positive_notes, internal_negative_notes, comment, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (application_id) DO UPDATE SET
      punctuality = excluded.punctuality, attitude = excluded.attitude, performance = excluded.performance,
      stars = excluded.stars, score_10 = excluded.score_10, strengths = excluded.strengths,
      internal_positive_notes = excluded.internal_positive_notes,
      internal_negative_notes = excluded.internal_negative_notes,
      comment = excluded.comment, created_at = excluded.created_at`,
    app.id, req.user.id, app.worker_id, punctuality, attitude, performance,
    stars, score10, strengths, internalPos, internalNeg, comment, nowIso());

  if (req.body.promote_rank) {
    const targetRank = req.body.promote_rank === 'auto' ? null : (RANKS.some((r) => r.key === req.body.promote_rank) ? req.body.promote_rank : undefined);
    if (targetRank !== undefined) {
      const rankReason = text(req.body.rank_reason, 500);
      if (!rankReason) fail(400, 'Please enter a reason for promoting/demoting this part-timer.');
      const prevStats = await workerStats(app.worker_id);
      await db.run('UPDATE users SET rank_override = ? WHERE id = ?', targetRank, app.worker_id);
      await db.run(
        `INSERT INTO rank_changes (worker_id, changed_by_id, event_id, from_rank, to_rank, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        app.worker_id, req.user.id, event.id, prevStats.rank.key, req.body.promote_rank, rankReason, nowIso()
      );
    }
  }

  return { ok: true, stats: await workerStats(app.worker_id) };
}));

// ---------- Excel / CSV / Photo Exports ----------

function generateExcelXml(event, crewList) {
  const escXml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const rows = [];

  rows.push(`
    <Row ss:Height="24">
      <Cell ss:StyleID="Header"><Data ss:Type="String">Worker Full Name (IC)</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Bank Name</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Account Number</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Account Holder Name</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Payment Method</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Hours</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Expected Base Pay (RM)</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Deductions (RM)</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Bonus / Overtime (RM)</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Final Payout Amount (RM)</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Payment Status</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Payment Date</Data></Cell>
      <Cell ss:StyleID="Header"><Data ss:Type="String">Phone Number</Data></Cell>
    </Row>
  `);

  for (const c of crewList) {
    const gross = c.earnings ? c.earnings.gross : expectedPay(event);
    const deduction = c.deduction || 0;
    const bonus = c.bonus_amount || 0;
    const finalAmount = Math.max(0, Math.round((gross - deduction + bonus) * 100) / 100);
    const status = c.paid_at ? 'PAID' : 'PENDING';
    const paidDate = c.paid_at ? new Date(c.paid_at).toLocaleDateString('en-MY') : '';

    rows.push(`
      <Row ss:Height="20">
        <Cell><Data ss:Type="String">${escXml(c.name)}</Data></Cell>
        <Cell><Data ss:Type="String">${escXml(c.bank_name || '—')}</Data></Cell>
        <Cell><Data ss:Type="String">${escXml(c.bank_account_no || '—')}</Data></Cell>
        <Cell><Data ss:Type="String">${escXml(c.bank_account_name || c.name)}</Data></Cell>
        <Cell><Data ss:Type="String">${escXml(c.pay_method || 'Bank transfer')}</Data></Cell>
        <Cell><Data ss:Type="Number">${c.earnings ? c.earnings.hours : shiftHours(event)}</Data></Cell>
        <Cell><Data ss:Type="Number">${gross}</Data></Cell>
        <Cell><Data ss:Type="Number">${deduction > 0 ? -deduction : 0}</Data></Cell>
        <Cell><Data ss:Type="Number">${bonus}</Data></Cell>
        <Cell><Data ss:Type="Number">${finalAmount}</Data></Cell>
        <Cell><Data ss:Type="String">${status}</Data></Cell>
        <Cell><Data ss:Type="String">${paidDate}</Data></Cell>
        <Cell><Data ss:Type="String">${escXml(c.phone || '')}</Data></Cell>
      </Row>
    `);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Vertical="Center"/>
  </Style>
  <Style ss:ID="Header">
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#1E293B" ss:Pattern="Solid"/>
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="Final Payouts">
  <Table>
   <Column ss:Width="160"/>
   <Column ss:Width="110"/>
   <Column ss:Width="140"/>
   <Column ss:Width="160"/>
   <Column ss:Width="100"/>
   <Column ss:Width="70"/>
   <Column ss:Width="120"/>
   <Column ss:Width="100"/>
   <Column ss:Width="120"/>
   <Column ss:Width="130"/>
   <Column ss:Width="90"/>
   <Column ss:Width="100"/>
   <Column ss:Width="110"/>
   ${rows.join('\n')}
  </Table>
 </Worksheet>
</Workbook>`;
}

app.get('/api/admin/events/:id/export/payouts.xls', need('admin'), needPayoutAdmin, async (req, res, next) => {
  try {
    const event = await ownEvent(req);
    const crew = await db.all(`
      SELECT a.*, u.name, u.email, p.phone, p.pay_method, p.bank_name, p.bank_account_name, p.bank_account_no
      FROM applications a
      JOIN users u ON u.id = a.worker_id
      LEFT JOIN profiles p ON p.user_id = a.worker_id
      WHERE a.event_id = ? AND a.status = 'approved' AND a.checkin_at IS NOT NULL
      ORDER BY a.created_at`, event.id);

    const crewWithEarnings = crew.map((c) => ({
      ...c,
      earnings: shiftEarnings(event, c),
    }));

    const xml = generateExcelXml(event, crewWithEarnings);
    res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="CarchCrew_Payouts_Event_${event.id}.xls"`);
    res.send(xml);
  } catch (err) {
    next(err);
  }
});

async function getPayoutRows(_organiserId, { eventId = null, paid = false } = {}) {
  const nowIsoStr = nowIso();
  const params = [];
  let whereExtra = '';
  if (paid) {
    whereExtra += ' AND a.paid_at IS NOT NULL';
  } else {
    whereExtra += ' AND a.paid_at IS NULL AND e.end_at <= ?';
    params.push(nowIsoStr);
  }
  if (eventId) {
    whereExtra += ' AND e.id = ?';
    params.push(eventId);
  }
  const rows = await db.all(`
    SELECT a.*, u.name AS worker_name, u.email AS worker_email,
           p.phone, p.pay_method, p.bank_name, p.bank_account_name, p.bank_account_no,
           e.id AS ev_id, e.title AS event_title, e.start_at, e.end_at, e.pay_unit, e.pay,
           e.checklists AS event_checklists, e.deduction_rules
    FROM applications a
    JOIN events e ON e.id = a.event_id
    JOIN users u ON u.id = a.worker_id
    LEFT JOIN profiles p ON p.user_id = a.worker_id
    WHERE a.status = 'approved'
      ${whereExtra}
    ORDER BY ${paid ? 'a.paid_at DESC' : 'e.end_at DESC'}, u.name ASC
  `, ...params);

  const eventIds = [...new Set(rows.map((r) => r.ev_id))];
  const taskCountsByEvent = {};
  const subCountsByApp = {};
  const qtyByApp = {};

  if (eventIds.length) {
    const placeholders = eventIds.map(() => '?').join(',');
    const appIds = rows.map((r) => r.id);
    const appPh = appIds.map(() => '?').join(',');
    const [tRows, sRows, qRows] = await Promise.all([
      db.all(
        `SELECT event_id, COUNT(*) AS cnt FROM event_tasks WHERE event_id IN (${placeholders}) GROUP BY event_id`,
        ...eventIds
      ),
      db.all(
        `SELECT application_id, COUNT(DISTINCT task_id) AS cnt FROM task_submissions WHERE application_id IN (${appPh}) GROUP BY application_id`,
        ...appIds
      ),
      db.all(
        `SELECT application_id, item_name, SUM(count) AS total FROM quantity_logs WHERE application_id IN (${appPh}) GROUP BY application_id, item_name`,
        ...appIds
      ),
    ]);
    for (const t of tRows) taskCountsByEvent[t.event_id] = Number(t.cnt) || 0;
    for (const s of sRows) subCountsByApp[s.application_id] = Number(s.cnt) || 0;
    for (const q of qRows) {
      if (!qtyByApp[q.application_id]) qtyByApp[q.application_id] = [];
      qtyByApp[q.application_id].push(`${q.item_name}: ${q.total}`);
    }
  }

  const nowMs = Date.now();
  const enriched = rows.map((r) => {
    const ev = {
      id: r.ev_id,
      title: r.event_title,
      start_at: r.start_at,
      end_at: r.end_at,
      pay_unit: r.pay_unit,
      pay: r.pay,
      deduction_rules: r.deduction_rules,
    };
    const earn = shiftEarnings(ev, r);
    const gross = earn ? earn.gross : expectedPay(ev);
    const finalAmount = r.final_payout_amount != null
      ? Number(r.final_payout_amount)
      : Math.max(0, Math.round((gross - (r.deduction || 0) + (r.bonus_amount || 0)) * 100) / 100);
    let chkDefs = [];
    try { chkDefs = JSON.parse(r.event_checklists || '[]'); } catch { chkDefs = []; }
    if (!chkDefs.length) chkDefs = ['Verify uniform & IC badge', 'Setup booth & materials', 'Execute assigned tasks', 'Handover to PIC & area cleanup'];
    let chkDone = [];
    try { chkDone = JSON.parse(r.checklist_items || '[]'); } catch { chkDone = []; }

    const ended = new Date(r.end_at).getTime() <= nowMs;
    const live = new Date(r.start_at).getTime() <= nowMs && !ended;
    const bankParts = [r.bank_name || 'No bank', r.bank_account_no || '—'].filter(Boolean);
    const holder = r.bank_account_name || r.worker_name;
    const bankSummary = r.bank_name && r.bank_account_no
      ? `${r.bank_name} · ${r.bank_account_no} (${holder})`
      : 'Bank details missing';

    return {
      application_id: r.id,
      worker_id: r.worker_id,
      worker_name: r.worker_name,
      phone: r.phone || '',
      bank_name: r.bank_name || '',
      bank_account_no: r.bank_account_no || '',
      bank_account_name: holder,
      bank_summary: bankSummary,
      event_id: r.ev_id,
      event_title: r.event_title,
      start_at: r.start_at,
      end_at: r.end_at,
      batch_label: r.batch_label || (r.batch_number ? `Batch ${r.batch_number}` : 'Batch 1'),
      chosen_roles: r.chosen_roles || '',
      checkin_at: r.checkin_at,
      checkout_at: r.checkout_at,
      briefing_checked_in_at: r.briefing_checked_in_at,
      checklist_done: chkDone.filter((x) => chkDefs.includes(x)).length,
      checklist_total: chkDefs.length,
      tasks_done: subCountsByApp[r.id] || 0,
      tasks_total: taskCountsByEvent[r.ev_id] || 0,
      tallies: qtyByApp[r.id] || [],
      gross,
      deduction: r.deduction || 0,
      deduction_reason: r.deduction_reason || '',
      bonus_amount: r.bonus_amount || 0,
      final_amount: finalAmount,
      paid_at: r.paid_at || null,
      ended,
      live,
    };
  });

  const eventsMap = new Map();
  for (const r of enriched) {
    if (!eventsMap.has(r.event_id)) eventsMap.set(r.event_id, { id: r.event_id, title: r.event_title, start_at: r.start_at });
  }
  return { items: enriched, allCount: enriched.length, events: [...eventsMap.values()] };
}

app.get('/api/admin/unpaid-payouts', need('admin'), needPayoutAdmin, route(async (req) => {
  const eventId = req.query.event_id ? int(req.query.event_id) : null;
  const [unpaid, paid] = await Promise.all([
    getPayoutRows(req.user.id, { eventId, paid: false }),
    getPayoutRows(req.user.id, { eventId, paid: true }),
  ]);
  return { ...unpaid, paidItems: paid.items, paidEvents: paid.events };
}));

app.get('/api/admin/unpaid-payouts/export.xls', need('admin'), needPayoutAdmin, async (req, res, next) => {
  try {
    const eventId = req.query.event_id ? int(req.query.event_id) : null;
    const isPaid = req.query.status === 'paid';
    const q = (req.query.q || '').trim().toLowerCase();
    const { items } = await getPayoutRows(req.user.id, { eventId, paid: isPaid });
    const list = q
      ? items.filter((x) => `${x.worker_name} ${x.bank_summary} ${x.event_title} ${x.chosen_roles}`.toLowerCase().includes(q))
      : items;

    const escXml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const fmtMyDate = (iso) => new Date(iso).toLocaleDateString('en-MY', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' });
    const fmtMyTime = (iso) => new Date(iso).toLocaleTimeString('en-MY', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kuala_Lumpur' });

    const rowsXml = [`
      <Row ss:Height="24">
        <Cell ss:StyleID="Header"><Data ss:Type="String">Name</Data></Cell>
        <Cell ss:StyleID="Header"><Data ss:Type="String">Bank Details</Data></Cell>
        <Cell ss:StyleID="Header"><Data ss:Type="String">Final Payout (RM)</Data></Cell>
        <Cell ss:StyleID="Header"><Data ss:Type="String">Event</Data></Cell>
        <Cell ss:StyleID="Header"><Data ss:Type="String">Date &amp; Time</Data></Cell>
        <Cell ss:StyleID="Header"><Data ss:Type="String">Work Done</Data></Cell>
        <Cell ss:StyleID="Header"><Data ss:Type="String">Adjustments (RM)</Data></Cell>
      </Row>
    `];

    for (const c of list) {
      const when = `${fmtMyDate(c.start_at)} ${fmtMyTime(c.start_at)} - ${fmtMyTime(c.end_at)}`;
      const workParts = [];
      workParts.push(c.checkin_at ? `In ${fmtMyTime(c.checkin_at)}` : 'No check-in');
      if (c.checkout_at) workParts.push(`Out ${fmtMyTime(c.checkout_at)}`);
      workParts.push(`Checklist ${c.checklist_done}/${c.checklist_total}`);
      if (c.tasks_total) workParts.push(`Tasks ${c.tasks_done}/${c.tasks_total}`);
      if (c.tallies.length) workParts.push(c.tallies.join(', '));
      const adj = Math.round(((c.bonus_amount || 0) - (c.deduction || 0)) * 100) / 100;

      rowsXml.push(`
        <Row ss:Height="20">
          <Cell><Data ss:Type="String">${escXml(c.worker_name)}</Data></Cell>
          <Cell><Data ss:Type="String">${escXml(c.bank_summary)}</Data></Cell>
          <Cell><Data ss:Type="Number">${c.final_amount}</Data></Cell>
          <Cell><Data ss:Type="String">${escXml(c.event_title)}${c.chosen_roles ? ` (${escXml(c.chosen_roles)})` : ''}</Data></Cell>
          <Cell><Data ss:Type="String">${escXml(when)}</Data></Cell>
          <Cell><Data ss:Type="String">${escXml(workParts.join(' · '))}</Data></Cell>
          <Cell><Data ss:Type="Number">${adj}</Data></Cell>
        </Row>
      `);
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Center"/></Style>
  <Style ss:ID="Header">
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#1E293B" ss:Pattern="Solid"/>
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="Unpaid Payouts">
  <Table>
   <Column ss:Width="160"/>
   <Column ss:Width="240"/>
   <Column ss:Width="120"/>
   <Column ss:Width="180"/>
   <Column ss:Width="170"/>
   <Column ss:Width="260"/>
   <Column ss:Width="110"/>
   ${rowsXml.join('\n')}
  </Table>
 </Worksheet>
</Workbook>`;

    res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="CarchCrew_Unpaid_Payouts.xls"');
    res.send(xml);
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/events/:id/export/audit.csv', need('admin'), async (req, res, next) => {
  try {
    const event = await ownEvent(req);
    const crew = await db.all(`
      SELECT a.*, u.name, u.email, p.phone
      FROM applications a
      JOIN users u ON u.id = a.worker_id
      LEFT JOIN profiles p ON p.user_id = a.worker_id
      WHERE a.event_id = ? AND a.status = 'approved'
      ORDER BY a.created_at`, event.id);

    const tasks = await eventTasks(event.id);
    const subs = await db.all('SELECT * FROM task_submissions WHERE task_id IN (SELECT id FROM event_tasks WHERE event_id = ?)', event.id);
    const qtyLogs = await db.all('SELECT * FROM quantity_logs WHERE event_id = ?', event.id);

    const escCsv = (val) => `"${String(val == null ? '' : val).replace(/"/g, '""')}"`;

    const headers = [
      'Worker Name', 'Email', 'Phone', 'Role',
      'Check-in Time', 'Check-in Lat', 'Check-in Lng', 'Check-in Distance (m)', 'Check-in Verified',
      'Check-out Time', 'Check-out Lat', 'Check-out Lng', 'Check-out Distance (m)', 'Check-out Status',
      'Early Checkout Reason', 'Briefing Attended', 'Pre-Checklist Status', 'Shift Checklist Status',
      'Tasks Submitted', 'Quantities Logged', 'Gross Pay (RM)', 'Deductions (RM)', 'Bonus (RM)',
      'Final Payout (RM)', 'Payment Status', 'Payment Date'
    ];

    const lines = [headers.join(',')];

    for (const c of crew) {
      const earnings = shiftEarnings(event, c);
      const gross = earnings ? earnings.gross : expectedPay(event);
      const deduction = c.deduction || 0;
      const bonus = c.bonus_amount || 0;
      const finalAmt = Math.max(0, Math.round((gross - deduction + bonus) * 100) / 100);

      let preCount = 0;
      try {
        const pre = JSON.parse(c.pre_checklist || '{}');
        preCount = Object.values(pre).filter(Boolean).length;
      } catch {}

      let shiftCount = 0;
      try {
        const chk = JSON.parse(c.checklist_items || '[]');
        shiftCount = chk.length;
      } catch {}

      const workerSubs = subs.filter((s) => s.application_id === c.id);
      const workerQtys = qtyLogs.filter((q) => q.application_id === c.id || q.worker_id === c.worker_id);
      const qtyStr = workerQtys.map((q) => `${q.count}x ${q.item_name}`).join('; ');

      lines.push([
        escCsv(c.name),
        escCsv(c.email),
        escCsv(c.phone || ''),
        escCsv(c.chosen_roles || 'General'),
        escCsv(c.checkin_at ? new Date(c.checkin_at).toLocaleString('en-MY') : 'MISSING'),
        escCsv(c.checkin_lat || ''),
        escCsv(c.checkin_lng || ''),
        escCsv(c.checkin_distance != null ? Math.round(c.checkin_distance) : ''),
        escCsv(c.checkin_at ? (c.checkin_distance <= event.radius_m + 100 ? 'INSIDE' : 'OUTSIDE') : 'NO'),
        escCsv(c.checkout_at ? new Date(c.checkout_at).toLocaleString('en-MY') : 'MISSING'),
        escCsv(c.checkout_lat || ''),
        escCsv(c.checkout_lng || ''),
        escCsv(c.checkout_distance != null ? Math.round(c.checkout_distance) : ''),
        escCsv(c.checkout_at ? (c.checkout_outside ? 'OFF-SITE' : 'VERIFIED') : 'NO'),
        escCsv(c.early_checkout_reason || ''),
        escCsv(c.briefing_checked_in_at ? 'YES' : 'NO'),
        escCsv(`${preCount}/4`),
        escCsv(`${shiftCount} items`),
        escCsv(`${workerSubs.length}/${tasks.length}`),
        escCsv(qtyStr),
        gross,
        deduction > 0 ? -deduction : 0,
        bonus,
        finalAmt,
        escCsv(c.paid_at ? 'PAID' : 'PENDING'),
        escCsv(c.paid_at ? new Date(c.paid_at).toLocaleDateString('en-MY') : '')
      ].join(','));
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="CarchCrew_Audit_Event_${event.id}.csv"`);
    res.send(lines.join('\r\n'));
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/events/:id/export/photos', need('admin'), route(async (req) => {
  const event = await ownEvent(req);
  const crew = await db.all(`
    SELECT a.id, a.worker_id, a.checkin_at, a.checkin_photo, a.checkout_at, a.checkout_photo, u.name
    FROM applications a JOIN users u ON u.id = a.worker_id
    WHERE a.event_id = ? AND a.status = 'approved'`, event.id);

  const subs = await db.all(`
    SELECT s.*, u.name AS worker_name, t.title AS task_title
    FROM task_submissions s
    JOIN users u ON u.id = s.worker_id
    JOIN event_tasks t ON t.id = s.task_id
    WHERE t.event_id = ?`, event.id);

  const photos = [];
  for (const c of crew) {
    if (c.checkin_photo) {
      photos.push({ type: 'checkin', worker_name: c.name, url: c.checkin_photo, time: c.checkin_at, label: `${c.name} - Check-In` });
    }
    if (c.checkout_photo) {
      photos.push({ type: 'checkout', worker_name: c.name, url: c.checkout_photo, time: c.checkout_at, label: `${c.name} - Check-Out` });
    }
  }
  for (const s of subs) {
    if (s.photo) {
      photos.push({
        type: 'task', worker_name: s.worker_name, url: s.photo, time: s.created_at,
        label: `${s.worker_name} - ${s.task_title}`, markers: s.highlight_markers
      });
    }
  }

  return { ok: true, event_id: event.id, title: event.title, total: photos.length, photos };
}));

// ---------- Telegram Announcements & Webhook ----------

app.post('/api/admin/events/:id/telegram/broadcast', need('admin'), route(async (req) => {
  const event = await ownEvent(req);
  const chatId = req.body.chat_id || event.telegram_chat_id;
  const message = text(req.body.message, 2000);
  if (!message) fail(400, 'Please enter a message to broadcast.');

  const res = await sendTelegramMessage(chatId, `
📢 <b>CarchCrew Announcement: ${event.title}</b>

${message}

📍 <b>Location:</b> ${event.location_name}
⏰ <b>Shift Time:</b> ${new Date(event.start_at).toLocaleTimeString('en-MY', { hour: '2-digit', minute: '2-digit' })} – ${new Date(event.end_at).toLocaleTimeString('en-MY', { hour: '2-digit', minute: '2-digit' })}
  `.trim());

  if (!res.ok) {
    fail(400, res.error || res.warning || 'Failed to dispatch Telegram announcement.');
  }
  return { ok: true, message: 'Announcement sent to Telegram!' };
}));

app.post('/api/telegram/webhook', route(async (req) => {
  const result = await handleTelegramWebhook(req.body);
  return result;
}));

// ---------- organiser: rating visibility settings & crew directory ----------

app.get('/api/admin/settings', need('admin'), route(async () => getRatingSettings()));

const DEFAULT_TASK_PRESETS = [
  { title: 'Selfie at your post', due_min: 30, repeat_min: null, task_type: 'photo', drive_url: null, instructions: 'Take a selfie at your post so we can see you are set up and ready.' },
  { title: 'Booth / display ready', due_min: 15, repeat_min: null, task_type: 'photo', drive_url: null, instructions: 'Show the booth or display fully set up before customers arrive.' },
  { title: 'Arrive in designated attire', due_min: 15, repeat_min: null, task_type: 'check', drive_url: null, instructions: 'Confirm you arrived in the required outfit (optional photo).' },
  { title: 'Clean up & handover to PIC', due_min: null, repeat_min: null, task_type: 'check', drive_url: null, instructions: 'Tidy up booth/area and confirm handover before checkout.' },
];

app.get('/api/admin/task-presets', need('admin'), route(async () => {
  const row = await db.get("SELECT value FROM app_settings WHERE key = 'task_presets'");
  if (!row) return { presets: DEFAULT_TASK_PRESETS };
  try {
    const parsed = JSON.parse(row.value || '[]');
    return { presets: Array.isArray(parsed) ? parsed : DEFAULT_TASK_PRESETS };
  } catch {
    return { presets: DEFAULT_TASK_PRESETS };
  }
}));

app.put('/api/admin/task-presets', need('admin'), route(async (req) => {
  const raw = Array.isArray(req.body?.presets) ? req.body.presets : [];
  const cleaned = raw.slice(0, 30).map((p) => ({
    title: text(p.title, 120),
    task_type: ['drive', 'check'].includes(p.task_type) ? p.task_type : 'photo',
    drive_url: p.task_type === 'drive' ? text(p.drive_url, 500) || null : null,
    instructions: text(p.instructions, 1000) || null,
    due_min: p.due_min === '' || p.due_min === null || p.due_min === undefined ? null : int(p.due_min),
    repeat_min: p.repeat_min === '' || p.repeat_min === null || p.repeat_min === undefined ? null : int(p.repeat_min),
  })).filter((p) => p.title);
  await db.run(
    "INSERT INTO app_settings (key, value) VALUES ('task_presets', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    JSON.stringify(cleaned)
  );
  return { ok: true, presets: cleaned };
}));

app.put('/api/admin/settings', need('admin'), route(async (req) => {
  const showRatings = req.body.show_worker_ratings ? '1' : '0';
  const showFeedback = req.body.show_worker_feedback ? '1' : '0';
  const threshold = Math.max(1, Math.min(20, int(req.body.rating_unlock_threshold) || 5));
  await db.batch([
    ['INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', 'show_worker_ratings', showRatings],
    ['INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', 'show_worker_feedback', showFeedback],
    ['INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', 'rating_unlock_threshold', String(threshold)],
  ]);
  return { ok: true, ...(await getRatingSettings()) };
}));

app.get('/api/admin/workers', need('admin'), route(async () => {
  const [stats, rows] = await Promise.all([
    allWorkerStats(),
    db.all(`
      SELECT u.id, u.name, u.email, u.created_at, p.phone, p.city, p.avatar, p.updated_at AS profile_updated
      FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE ${IS_CREW}`),
  ]);
  const workers = rows.map((w) => ({ ...w, stats: stats.get(w.id) }));
  workers.sort((a, b) => b.stats.rank.level - a.stats.rank.level || b.stats.avgStars - a.stats.avgStars
    || b.stats.ratedJobs - a.stats.ratedJobs);
  return { workers };
}));

app.post('/api/admin/workers/:id/rank', need('admin'), route(async (req) => {
  const user = await db.get(`SELECT u.id, u.name FROM users u WHERE u.id = ? AND ${IS_CREW}`, req.params.id);
  if (!user) fail(404, 'Part-timer not found.');
  const raw = req.body.rank;
  const nextOverride = !raw || raw === 'auto' ? null : (RANKS.some((r) => r.key === raw) ? raw : fail(400, 'Invalid rank.'));
  const reason = text(req.body.reason, 500);
  if (!reason) fail(400, 'Please enter a reason for changing the rank.');
  const eventId = req.body.event_id ? int(req.body.event_id) || null : null;
  const prevStats = await workerStats(user.id);
  await db.run('UPDATE users SET rank_override = ? WHERE id = ?', nextOverride, user.id);
  await db.run(
    `INSERT INTO rank_changes (worker_id, changed_by_id, event_id, from_rank, to_rank, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    user.id, req.user.id, eventId, prevStats.rank.key, nextOverride || 'auto', reason, nowIso()
  );
  const stats = await workerStats(user.id);
  return {
    ok: true,
    stats,
    message: nextOverride ? `${user.name} updated to ${stats.rank.name}.` : `${user.name} reset to automatic rank (${stats.rank.name}).`,
  };
}));

app.get('/api/admin/workers/:id', need('admin'), route(async (req) => {
  const user = await db.get(`SELECT u.id, u.name, u.email, u.created_at FROM users u WHERE u.id = ? AND ${IS_CREW}`, req.params.id);
  if (!user) fail(404, 'Part-timer not found.');

  const [rawHistory, allSubs, allQtys, prof, stats, rankHistory] = await Promise.all([
    db.all(`
      SELECT a.id, a.event_id, a.status, a.batch_number, a.chosen_roles,
             a.checkin_at, a.checkout_at, a.checkin_photo, a.checkout_photo, a.checkin_distance, a.checkout_outside,
             a.briefing_checked_in_at, a.checklist_items, a.early_checkout_reason,
             a.deduction, a.deduction_reason, a.bonus_amount, a.final_payout_amount, a.paid_at,
             a.withdrawal_requested, a.withdrawal_reason,
             e.title, e.category, e.start_at, e.end_at, e.call_time_min, e.location_name,
             e.pay, e.pay_unit, e.checklists, e.batches, e.batch_schedules, e.slots,
             r.stars, r.score_10, r.strengths, r.internal_positive_notes, r.internal_negative_notes,
             r.punctuality, r.attitude, r.performance, r.comment
      FROM applications a
      JOIN events e ON e.id = a.event_id
      LEFT JOIN ratings r ON r.application_id = a.id
      WHERE a.worker_id = ?
      ORDER BY e.start_at DESC`, user.id),
    db.all('SELECT * FROM task_submissions WHERE worker_id = ?', user.id),
    db.all('SELECT * FROM quantity_logs WHERE worker_id = ? ORDER BY created_at DESC', user.id),
    getProfile(user.id),
    workerStats(user.id),
    db.all(`
      SELECT rc.*, u.name AS changed_by_name, e.title AS event_title
      FROM rank_changes rc
      JOIN users u ON u.id = rc.changed_by_id
      LEFT JOIN events e ON e.id = rc.event_id
      WHERE rc.worker_id = ?
      ORDER BY rc.created_at DESC`, user.id),
  ]);

  const eventIds = [...new Set(rawHistory.map((h) => h.event_id))];
  const allTasks = eventIds.length
    ? await db.all(`SELECT * FROM event_tasks WHERE event_id IN (${eventIds.map(() => '?').join(',')}) ORDER BY COALESCE(due_min, 100000), position, id`, ...eventIds)
    : [];

  let onTimeCount = 0;
  let lateCount = 0;
  let totalTasksDone = 0;
  let totalTasksAssigned = 0;
  let totalEarned = 0;

  const history = rawHistory.map((raw) => {
    const h = resolveBatchTiming(raw);
    const evTasks = allTasks.filter((t) => t.event_id === h.event_id);
    const taskDetails = evTasks.map((t) => {
      const sub = allSubs.find((s) => s.task_id === t.id && s.application_id === h.id) || null;
      return {
        id: t.id,
        title: t.title,
        task_type: t.task_type || 'photo',
        submitted_at: sub?.created_at || null,
        photo: sub?.photo || null,
        note: sub?.note || null,
        done: !!sub,
      };
    });

    if (h.status === 'approved') {
      totalTasksAssigned += taskDetails.length;
      totalTasksDone += taskDetails.filter((t) => t.done).length;
    }

    let checklistDefs = [];
    try { checklistDefs = typeof h.checklists === 'string' ? JSON.parse(h.checklists || '[]') : (h.checklists || []); } catch { checklistDefs = []; }
    let completedChecklist = [];
    try { completedChecklist = typeof h.checklist_items === 'string' ? JSON.parse(h.checklist_items || '[]') : (h.checklist_items || []); } catch { completedChecklist = []; }

    const qtyLogs = allQtys.filter((q) => q.application_id === h.id);
    const earnings = shiftEarnings(h, h);
    const gross = earnings ? earnings.gross : expectedPay(h);
    const deduction = Number(h.deduction || 0);
    const bonus = Number(h.bonus_amount || 0);
    const finalPay = h.final_payout_amount != null
      ? Number(h.final_payout_amount)
      : Math.max(0, Math.round((gross - deduction + bonus) * 100) / 100);
    if (h.status === 'approved' && h.checkin_at) totalEarned += finalPay;

    // Punctuality check: compare checkin_at against shift start_at
    let lateMin = null;
    let onTime = null;
    if (h.checkin_at) {
      const diffMin = Math.round((new Date(h.checkin_at).getTime() - new Date(h.start_at).getTime()) / 6e4);
      lateMin = Math.max(0, diffMin);
      onTime = lateMin <= 0;
      if (onTime) onTimeCount++;
      else lateCount++;
    }

    return {
      ...h,
      late_min: lateMin,
      on_time: onTime,
      tasks_done: taskDetails.filter((t) => t.done).length,
      tasks_total: taskDetails.length,
      tasks: taskDetails,
      checklist_done: Array.isArray(completedChecklist) ? completedChecklist.length : 0,
      checklist_total: Array.isArray(checklistDefs) ? checklistDefs.length : 0,
      quantities: qtyLogs,
      gross_pay: gross,
      final_pay: finalPay,
    };
  });

  const checkedInShifts = onTimeCount + lateCount;
  const summary = {
    totalShifts: history.filter((h) => h.status === 'approved').length,
    checkedInShifts,
    onTimeCount,
    lateCount,
    onTimeRate: checkedInShifts ? Math.round((onTimeCount / checkedInShifts) * 100) : null,
    totalTasksDone,
    totalTasksAssigned,
    totalEarned: Math.round(totalEarned * 100) / 100,
  };

  return {
    user,
    profile: withoutPayDetails(prof),
    stats,
    summary,
    rankHistory,
    history,
  };
}));

// ---------- errors ----------

app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found.')));
app.use((err, _req, res, _next) => {
  const status = err.status || (err.type === 'entity.too.large' ? 413 : 500);
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 413 ? 'Upload is too large.' : status === 500 ? `Server error: ${err?.message || 'Something went wrong.'}` : err.message });
});

export default app;
