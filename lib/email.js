import nodemailer from 'nodemailer';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

const EMAIL_LOG_DIR = process.env.VERCEL
  ? path.join('/tmp', 'sent_emails')
  : path.join(DATA_DIR, 'sent_emails');

const escHtml = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const fmtMyDateTime = (iso) => new Date(iso).toLocaleString('en-MY', {
  day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kuala_Lumpur',
});

function saveEmailLog(filename, content) {
  try {
    if (!fs.existsSync(EMAIL_LOG_DIR)) {
      fs.mkdirSync(EMAIL_LOG_DIR, { recursive: true });
    }
    fs.writeFileSync(path.join(EMAIL_LOG_DIR, filename), content, 'utf-8');
    return filename;
  } catch (err) {
    console.warn('[EmailService] Could not write email log:', err.message);
    return null;
  }
}

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  if (process.env.SMTP_HOST && process.env.SMTP_USER) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  } else {
    // Development / fallback: JSON transport that logs or saves sent emails
    transporter = nodemailer.createTransport({
      jsonTransport: true,
    });
  }
  return transporter;
}

/**
 * Unified transactional email sender:
 * 1) Resend HTTP API (RESEND_API_KEY) — free 3,000/mo, ideal for Vercel
 * 2) SMTP via Nodemailer (SMTP_HOST + SMTP_USER + SMTP_PASS) — e.g. Brevo / Gmail
 * 3) Local JSON/HTML log fallback when neither is configured
 */
async function sendEmail({ to, subject, html }) {
  const from = process.env.FROM_EMAIL || (process.env.RESEND_API_KEY
    ? 'CarchCrew <onboarding@resend.dev>'
    : '"CarchCrew Team" <no-reply@carchcrew.my>');

  const filename = `email_${Date.now()}_${String(to).replace(/[^a-zA-Z0-9]/g, '_')}.html`;

  if (process.env.RESEND_API_KEY) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from, to: [to], subject, html }),
      });
      const data = await res.json().catch(() => ({}));
      saveEmailLog(filename, html);
      if (!res.ok) {
        console.error('[EmailService] Resend error:', data);
        return { ok: false, error: data.message || `Resend HTTP ${res.status}`, loggedFile: filename };
      }
      return { ok: true, provider: 'resend', messageId: data.id, loggedFile: filename };
    } catch (err) {
      console.error('[EmailService] Resend fetch failed:', err);
      saveEmailLog(`err_${filename}`, html);
      return { ok: false, error: err.message };
    }
  }

  try {
    const t = getTransporter();
    const info = await t.sendMail({ from, to, subject, html });
    saveEmailLog(filename, html);
    return { ok: true, provider: process.env.SMTP_HOST ? 'smtp' : 'log', messageId: info.messageId, loggedFile: filename };
  } catch (err) {
    console.error('[EmailService] Failed to send email:', err);
    saveEmailLog(`err_${filename}`, html);
    return { ok: false, error: err.message };
  }
}

function renderEmailShell({ badge, title, bodyHtml, footerNote }) {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #1e293b; background: #f8fafc; padding: 24px 12px; margin: 0; }
    .card { background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; padding: 28px; max-width: 600px; margin: 0 auto; box-shadow: 0 4px 12px rgba(0,0,0,0.05); }
    .header { border-bottom: 2px solid #0d9488; padding-bottom: 16px; margin-bottom: 20px; }
    .brand { font-size: 13px; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; color: #0d9488; margin-bottom: 4px; }
    .title { color: #0f172a; margin: 0; font-size: 20px; font-weight: 700; }
    .badge { display: inline-block; background: #f0fdfa; color: #0d9488; border: 1px solid #99f6e4; font-weight: 700; padding: 4px 10px; border-radius: 999px; font-size: 12px; margin-top: 8px; }
    .details { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 18px 0; }
    .details dt { font-weight: 700; color: #64748b; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; }
    .details dd { font-size: 15px; font-weight: 600; margin: 2px 0 12px 0; color: #0f172a; }
    .details dd:last-child { margin-bottom: 0; }
    .cta { display: inline-block; background: #0d9488; color: #ffffff !important; text-decoration: none; font-weight: 700; padding: 11px 20px; border-radius: 8px; font-size: 14px; margin-top: 8px; }
    .note-box { background: #fef3c7; border-left: 4px solid #d97706; padding: 12px 14px; border-radius: 4px; margin: 16px 0; font-size: 13px; color: #92400e; }
    .footer { font-size: 12px; color: #94a3b8; text-align: center; margin-top: 24px; border-top: 1px solid #f1f5f9; padding-top: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div class="brand">CarchCrew</div>
      <h1 class="title">${escHtml(title)}</h1>
      ${badge ? `<span class="badge">${escHtml(badge)}</span>` : ''}
    </div>
    ${bodyHtml}
    <div class="footer">
      CarchCrew Malaysia · Event Crew &amp; Shift Management Platform<br>
      ${escHtml(footerNote || 'This is an automated notification. Please do not reply directly to this email.')}
    </div>
  </div>
</body>
</html>`;
}

/**
 * Send Welcome & Account Confirmation Email upon registration.
 */
export async function sendWelcomeEmail({ to, name, role, appUrl }) {
  const isAdmin = role === 'admin';
  const roleLabel = isAdmin ? 'Organiser Account' : 'Part-Timer Account';
  const baseUrl = appUrl || process.env.APP_URL || 'https://part-time-management.vercel.app';
  const nextSteps = isAdmin
    ? `<li><strong>Create your first event:</strong> Set shift dates, batch schedules, geofence check-in radius, and payout rates.</li>
       <li><strong>Review applicants:</strong> Approve crew, manage waitlists, and track live check-ins.</li>
       <li><strong>Process payouts:</strong> Export bank transfer sheets and mark shifts paid in one click.</li>`
    : `<li><strong>Complete your profile:</strong> Upload your Malaysian IC / Passport, full-body photos, resume, and bank details (in your exact IC name).</li>
       <li><strong>Apply for shifts:</strong> Browse open events and pick non-overlapping batches that fit your schedule.</li>
       <li><strong>Check in on site:</strong> Use GPS check-in when your shift opens and complete shift tasks to grow your rank.</li>`;

  const html = renderEmailShell({
    badge: roleLabel,
    title: 'Welcome to CarchCrew',
    bodyHtml: `
      <p>Hi <strong>${escHtml(name)}</strong>,</p>
      <p>Thank you for registering with <strong>CarchCrew</strong>. Your <strong>${escHtml(roleLabel)}</strong> has been created and is ready to use.</p>
      <div class="details">
        <dt>Registered Name</dt>
        <dd>${escHtml(name)}</dd>
        <dt>Email Address</dt>
        <dd>${escHtml(to)}</dd>
        <dt>Account Role</dt>
        <dd>${escHtml(roleLabel)}</dd>
        <dt>Created On</dt>
        <dd>${escHtml(fmtMyDateTime(new Date().toISOString()))}</dd>
      </div>
      <p style="margin-bottom:6px;"><strong>Recommended Next Steps:</strong></p>
      <ul style="padding-left:20px;margin-top:0;font-size:14px;">${nextSteps}</ul>
      <p><a class="cta" href="${escHtml(baseUrl)}" target="_blank">Open CarchCrew</a></p>
      <p style="font-size:12px;color:#64748b;margin-top:16px;">If you did not create this account, please ignore this email.</p>`,
    footerNote: 'Keep this email for your account records.',
  });

  return sendEmail({ to, subject: 'Welcome to CarchCrew — Your Account is Ready', html });
}

/**
 * Send Shift Confirmation Email when an organiser approves a part-timer's application.
 */
export async function sendApplicationApprovedEmail({ to, workerName, event, batchLabel, role, appUrl }) {
  const baseUrl = appUrl || process.env.APP_URL || 'https://part-time-management.vercel.app';
  const callMin = event.call_time_min ?? 30;
  const callTimeIso = new Date(new Date(event.start_at).getTime() - callMin * 6e4).toISOString();
  const dress = event.outfit_head_to_toe || event.dress_code || '';
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${event.lat},${event.lng}`;

  const html = renderEmailShell({
    badge: `Shift Confirmed${batchLabel ? ` · ${batchLabel}` : ''}`,
    title: `You’re Approved: ${event.title}`,
    bodyHtml: `
      <p>Hi <strong>${escHtml(workerName)}</strong>,</p>
      <p>Great news — your application for <strong>${escHtml(event.title)}</strong> has been <strong>approved</strong> by the organiser.</p>
      <div class="details">
        <dt>Event</dt>
        <dd>${escHtml(event.title)}</dd>
        ${batchLabel ? `<dt>Batch</dt><dd>${escHtml(batchLabel)}</dd>` : ''}
        <dt>Assigned Role</dt>
        <dd>${escHtml(role || 'General Crew')}</dd>
        <dt>Shift Schedule</dt>
        <dd>${escHtml(fmtMyDateTime(event.start_at))} – ${escHtml(fmtMyDateTime(event.end_at))}</dd>
        <dt>Mandatory Call Time</dt>
        <dd>${escHtml(fmtMyDateTime(callTimeIso))} (${callMin} mins prior · unpaid briefing)</dd>
        <dt>Location</dt>
        <dd>${escHtml(event.location_name)} · <a href="${escHtml(mapsUrl)}" target="_blank">Open in Google Maps</a></dd>
        ${dress ? `<dt>Dress Code / Attire</dt><dd>${escHtml(dress)}</dd>` : ''}
        ${event.pic_name || event.pic_phone ? `<dt>Person-in-Charge (PIC)</dt><dd>${escHtml([event.pic_name, event.pic_phone].filter(Boolean).join(' · '))}</dd>` : ''}
        <dt>Expected Payout</dt>
        <dd>RM ${escHtml(event.pay)} / ${escHtml(event.pay_unit)} (Non-prorated)</dd>
      </div>
      <div class="note-box">
        <strong>Important Reminders:</strong><br>
        • Please arrive by your <strong>Call Time</strong> for briefing and attire inspection.<br>
        • GPS check-in opens <strong>60 minutes before shift start</strong> inside the venue geofence.<br>
        • Unable to attend? Withdraw at least <strong>24 hours before</strong> shift start to avoid account freeze or rank penalties.
      </div>
      <p><a class="cta" href="${escHtml(baseUrl)}#/shifts" target="_blank">View My Shift</a></p>`,
    footerNote: 'Keep this confirmation email for your shift reference.',
  });

  return sendEmail({
    to,
    subject: `Shift Confirmed: ${event.title}${batchLabel ? ` (${batchLabel})` : ''}`,
    html,
  });
}

/**
 * Send 6-digit password reset code.
 */
export async function sendPasswordResetEmail({ to, name, code }) {
  const html = renderEmailShell({
    badge: 'Password Reset',
    title: 'Reset Your CarchCrew Password',
    bodyHtml: `
      <p>Hi <strong>${escHtml(name || 'there')}</strong>,</p>
      <p>Use the 6-digit verification code below to reset your CarchCrew password. This code expires in <strong>15 minutes</strong>.</p>
      <div class="details" style="text-align:center;">
        <dt>Your Reset Code</dt>
        <dd style="font-size:28px;letter-spacing:6px;color:#0d9488;margin-top:6px;">${escHtml(code)}</dd>
      </div>
      <p style="font-size:13px;color:#64748b;">If you did not request a password reset, you can safely ignore this email.</p>`,
    footerNote: 'Do not share this code with anyone.',
  });
  return sendEmail({ to, subject: `CarchCrew Password Reset Code: ${code}`, html });
}

/**
 * Send Rules Agreement & Application Confirmation Email to part-timer.
 */
export async function sendRulesAgreementEmail({ to, workerName, event, role, deductionRules, agreedAt }) {
  const subject = `CarchCrew Application Confirmation & Rules Agreement — ${event.title}`;

  const rulesHtml = (deductionRules || [])
    .map((r) => `<li><strong>${r.label}:</strong> Deduct RM ${r.amount}${r.per_min ? ` per ${r.per_min} mins` : ''}</li>`)
    .join('');

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #1e293b; background: #f8fafc; padding: 24px; margin: 0; }
    .card { background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; padding: 28px; max-width: 600px; margin: 0 auto; box-shadow: 0 4px 12px rgba(0,0,0,0.05); }
    .header { border-bottom: 2px solid #0d9488; padding-bottom: 16px; margin-bottom: 20px; }
    .title { color: #0d9488; margin: 0; font-size: 20px; font-weight: 700; }
    .badge { display: inline-block; background: #f0fdfa; color: #0d9488; font-weight: 700; padding: 4px 10px; border-radius: 6px; font-size: 13px; margin-top: 8px; }
    .details { background: #f1f5f9; border-radius: 8px; padding: 16px; margin: 18px 0; }
    .details dt { font-weight: 600; color: #64748b; font-size: 13px; text-transform: uppercase; }
    .details dd { font-size: 15px; font-weight: 600; margin: 0 0 10px 0; color: #0f172a; }
    .warn-box { background: #fef3c7; border-left: 4px solid #d97706; padding: 12px 14px; border-radius: 4px; margin: 16px 0; font-size: 14px; color: #92400e; }
    .rules-list { padding-left: 20px; margin: 10px 0; }
    .rules-list li { margin-bottom: 6px; font-size: 14px; }
    .footer { font-size: 12px; color: #94a3b8; text-align: center; margin-top: 24px; border-top: 1px solid #f1f5f9; padding-top: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1 class="title">CarchCrew Job Application & Rules Agreement</h1>
      <span class="badge">Role: ${role || 'Crew'}</span>
    </div>

    <p>Hi <strong>${workerName}</strong>,</p>
    <p>This email confirms that you have officially submitted your application for <strong>${event.title}</strong> and agreed to the non-prorated expected payout and event terms.</p>

    <div class="details">
      <dt>Event</dt>
      <dd>${event.title}</dd>
      <dt>Role Applied For</dt>
      <dd>${role || 'General Crew'}</dd>
      <dt>Location</dt>
      <dd>${event.location_name} (<a href="https://www.google.com/maps/search/?api=1&query=${event.lat},${event.lng}" target="_blank">View in Google Maps</a>)</dd>
      <dt>Shift Schedule</dt>
      <dd>${new Date(event.start_at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur' })} – ${new Date(event.end_at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur' })}</dd>
      <dt>Call Time</dt>
      <dd>${event.call_time_min || 30} minutes prior (<strong>Mandatory for briefing; call time is unpaid</strong>)</dd>
      <dt>Expected Payout</dt>
      <dd>RM ${event.pay} / ${event.pay_unit} (Non-prorated; deductions apply for rule violations)</dd>
    </div>

    <div class="warn-box">
      <strong>⚠️ Non-Prorated Payout & Penalty Agreement:</strong><br>
      Expected payout is non-prorated. Deductions are strictly applied for any violations of event rules, late attendance, or improper attire.
    </div>

    <h3>Agreed Event Rules & Penalty Amounts</h3>
    <ul class="rules-list">
      ${rulesHtml || '<li>Follow all instructions from the organiser.</li>'}
      <li><strong>Withdrawal &lt; 24h / No-Show:</strong> Account frozen, rank penalty, and forfeiture of shift.</li>
      <li><strong>Withdrawal &gt; 48h:</strong> Permitted with 24-hour application cooldown timer.</li>
    </ul>

    <p style="font-size: 13px; color: #64748b;">
      Agreed timestamp: <strong>${agreedAt || new Date().toISOString()}</strong><br>
      Applicant Email: <strong>${to}</strong>
    </p>

    <div class="footer">
      CarchCrew Malaysia · Part-Timer Management Platform<br>
      Keep this email as your official agreement receipt.
    </div>
  </div>
</body>
</html>
`;

  return sendEmail({ to, subject, html });
}
