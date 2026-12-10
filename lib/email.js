import nodemailer from 'nodemailer';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

const EMAIL_LOG_DIR = process.env.VERCEL
  ? path.join('/tmp', 'sent_emails')
  : path.join(DATA_DIR, 'sent_emails');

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
 * Send Rules Agreement & Application Confirmation Email to part-timer.
 */
export async function sendRulesAgreementEmail({ to, workerName, event, role, deductionRules, agreedAt }) {
  const t = getTransporter();
  const from = process.env.FROM_EMAIL || '"ShiftCrew Team" <no-reply@shiftcrew.my>';
  const subject = `ShiftCrew Application Confirmation & Rules Agreement — ${event.title}`;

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
      <h1 class="title">ShiftCrew Job Application & Rules Agreement</h1>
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
      ShiftCrew Malaysia · Part-Timer Management Platform<br>
      Keep this email as your official agreement receipt.
    </div>
  </div>
</body>
</html>
`;

  try {
    const info = await t.sendMail({
      from,
      to,
      subject,
      html,
    });

    // Also persist email receipt to disk in sent_emails for verification / inspection
    const filename = `email_${Date.now()}_${to.replace(/[^a-zA-Z0-9]/g, '_')}.html`;
    saveEmailLog(filename, html);
    return { ok: true, messageId: info.messageId, loggedFile: filename };
  } catch (err) {
    console.error('[EmailService] Failed to send email:', err);
    // Even if remote SMTP fails, write receipt to disk so user agreement is preserved
    const fallbackFile = `email_err_${Date.now()}_${to.replace(/[^a-zA-Z0-9]/g, '_')}.html`;
    saveEmailLog(fallbackFile, html);
    return { ok: false, error: err.message, savedCopy: fallbackFile };
  }
}
