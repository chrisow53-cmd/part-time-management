import {
  state, api, cachedApi, html, raw, mount, $, $$, busy, toast, modal, confirmDialog, icons,
  fmtRange, fmtDateTime, fmtTime, fmtDate, payLabel, money, fmtDistance, relTime,
  rankBadge, rankByKey, stars, avatar, statusChip, empty,
  fileToDataUrl, compressImage, getPosition, gpsErrorGuideHtml, distanceMeters, tagChips, termsBlock, payDueDate, splitTags, tagMatches,
  taskDueLabel, taskDueAt, taskLate,
  expectedPay, shiftHours, fmtHours, payEstimate, bindPayEstimate,
  imageLightbox, textareaWithChips,
} from './ui.js';
import { chatPage } from './chat.js';
import { siteMap, baseMap } from './map.js';
import { refreshMe, render } from './main.js';

export async function route(path, view) {
  if (path === '/' || path === '/shifts') return shifts(view);
  if (path === '/live') return shifts(view, { liveMode: true });
  if (path === '/jobs') return jobs(view);
  const chat = path.match(/^\/shifts\/chat\/(\d+)$/);
  if (chat) return chatPage(view, Number(chat[1]), '#/shifts', 'Dashboard');
  if (path === '/rank') return rank(view);
  if (path === '/profile') return profile(view);
  location.replace('#/shifts');
}

const myLevel = () => state.stats?.rank.level ?? 0;
const levelOf = (key) => { const i = state.meta.ranks.findIndex((r) => r.key === key); return state.meta.ranks.length - 1 - i; };

export const STANDARD_CERTS = [
  { name: 'Typhoid Vaccination Certificate', ability: 'F&B sampling and food preparation', desc: 'Valid KKM certified typhoid jab for food handling' },
  { name: 'Food Handler Training (LPM)', ability: 'Food & beverage hygiene and booth prep', desc: 'Accredited by Ministry of Health Malaysia' },
  { name: 'Driving License (Class D / B2)', ability: 'Event runner, logistics & prop delivery', desc: 'Valid JPJ car or motorcycle license' },
  { name: 'First Aid & CPR Certification', ability: 'Event medical first response and crowd safety', desc: 'Red Crescent / St. John / DOSH accredited' },
  { name: 'Emcee / Event Hosting', ability: 'Stage hosting, roadshow mic & crowd engagement', desc: 'Corporate launches, roadshows & live activations' },
  { name: 'AV / Sound & Lighting Setup', ability: 'PA system, mic & technical booth support', desc: 'Audio, visual & stage equipment handling' },
  { name: 'Photography / Videography / Content', ability: 'Event coverage, DSLR & social Reels', desc: 'Live event photo/video production' },
  { name: 'Musical / Talent Performance', ability: 'Live piano, acoustic, DJ or mascot performance', desc: 'Live entertainment for mall & corporate galas' },
  { name: 'Barista / Beverage Prep', ability: 'Coffee cart & specialty drink activations', desc: 'Espresso machine & beverage booth operations' },
];

export const GEAR_ITEMS = STANDARD_CERTS.map(c => ({ key: c.name, label: c.name, desc: c.ability }));

// ---------------------------------------------------------------- find jobs

async function jobs(view, prefetched) {
  const { events } = prefetched || await cachedApi('/api/events', (fresh) => jobs(view, fresh));
  const card = (e) => {
    const batchSchedules = Array.isArray(e.batch_schedules) ? e.batch_schedules : [];
    const batchCounts = e.batch_counts || {};
    const hasMultiBatches = (e.batches || 1) > 1 && batchSchedules.length > 1;
    const left = hasMultiBatches
      ? batchSchedules.reduce((sum, b) => sum + Math.max(0, b.slots - (batchCounts[b.batch]?.approved_count || 0)), 0)
      : e.slots - e.approved_count;
    const locked = levelOf(e.min_rank) > myLevel();
    const callMin = e.call_time_min || 30;
    const callTime = new Date(new Date(e.start_at).getTime() - callMin * 6e4);
    const category = e.category || 'Event';
    const batches = e.batches || 1;

    return html`
      <button class="card event-card job-card ${locked ? 'locked' : ''} ${e.is_urgent ? 'job-card-urgent' : ''}" data-ev="${e.listing_id || e.id}">
        <div class="card-corner-badges">
          ${e.is_urgent ? html`<span class="job-badge-urgent">Urgent</span>` : ''}
          <span class="job-badge-category">${category}</span>
          <span class="job-badge-batch">${batches} Batch${batches > 1 ? 'es' : ''}</span>
          ${e.is_multi_role ? html`<span class="tag">${e.role}</span>` : ''}
        </div>
        <div class="event-card-head">
          <h3>${e.role_title || e.title}</h3>
          ${e.my_status && e.my_status !== 'cancelled' ? statusChip(e.my_status) : html`<span class="pay-tag">Expected Payout: ${money(expectedPay(e))}</span>`}
        </div>
        <div class="muted small">${e.organiser}</div>
        <div class="meta">
          ${hasMultiBatches ? html`
            <div class="batch-preview-list">
              ${batchSchedules.map((b) => {
                const bLeft = Math.max(0, b.slots - (batchCounts[b.batch]?.approved_count || 0));
                return html`
                  <div class="batch-preview-row">
                    <span><b>${b.label}</b>${b.roles ? html` · <span class="tag" style="font-size:.7rem;padding:1px 7px;">${b.roles}</span>` : ''}</span>
                    <span>${fmtRange(b.start_at, b.end_at)}</span>
                    <span class="batch-slot-pill ${bLeft <= 0 ? 'waitlist' : ''}">${bLeft <= 0 ? 'Waitlist' : `${bLeft} left`}</span>
                  </div>`;
              })}
            </div>` : html`<span class="meta-datetime">${raw(icons.clock)} ${fmtRange(e.start_at, e.end_at)}</span>`}
          <span class="call-time-badge">${raw(icons.clock)} Arrive Early: ${fmtTime(callTime)} (${callMin} mins prior · unpaid)</span>
          <span class="unpaid-notice">Required for briefing &amp; attendance check (unpaid).</span>
          <span>${raw(icons.pin)} ${e.location_name}</span>
          <span>${raw(icons.cash)} Expected Payout: <b>${money(expectedPay(e))}</b>&nbsp;for the shift</span>
          <span class="unpaid-notice">Fixed shift pay — complete the full shift for full pay; rule violations may be deducted.</span>
          ${e.outfit_head_to_toe || e.dress_code ? html`<span>${raw(icons.shirt)} ${e.outfit_head_to_toe || e.dress_code}</span>` : ''}
        </div>
        ${e.skills || e.languages ? html`<div class="card-tags">${tagChips(e.skills)}${tagChips(e.languages, state.profile?.languages)}</div>` : ''}
        <div class="event-card-foot">
          <span class="muted">${raw(icons.cash)} Expected Payout: ${money(e.pay)}/${e.pay_unit}</span>
          ${left <= 0 ? html`<span class="chip chip-waitlisted">Waitlist Open (${e.waitlist_count || 0})</span>` : html`<span class="muted">${left} slot${left === 1 ? '' : 's'} left</span>`}
          ${e.min_rank !== 'rookie' ? html`<span class="${locked ? 'lock' : ''}">${rankBadge(rankByKey(e.min_rank))}${locked ? ' required' : '+'}</span>` : ''}
        </div>
      </button>`;
  };

  mount(view, html`
    <div class="page-head"><div><h1>Find jobs</h1><p class="muted">${events.length} open position${events.length === 1 ? '' : 's'}. Tap one for details &amp; rules agreement.</p></div></div>
    ${events.length ? html`<div class="grid">${events.map(card)}</div>`
      : empty('No open jobs right now', 'New events from organisers will show up here. Check back soon.')}`);

  for (const b of $$('[data-ev]')) {
    const listingId = b.dataset.ev;
    b.onclick = () => jobModal(events.find((e) => (e.listing_id || String(e.id)) === listingId), () => jobs(view));
  }
}

function jobModal(e, onDone) {
  const batchSchedules = Array.isArray(e.batch_schedules) ? e.batch_schedules : [];
  const batchCounts = e.batch_counts || {};
  const hasMultiBatches = (e.batches || 1) > 1 && batchSchedules.length > 1;
  const left = hasMultiBatches
    ? batchSchedules.reduce((sum, b) => sum + Math.max(0, b.slots - (batchCounts[b.batch]?.approved_count || 0)), 0)
    : e.slots - e.approved_count;
  const locked = levelOf(e.min_rank) > myLevel();
  const myApps = Array.isArray(e.my_applications) && e.my_applications.length
    ? e.my_applications
    : (e.my_status && e.my_status !== 'cancelled' ? [{ status: e.my_status, batch_number: e.my_batch || 1, chosen_roles: e.my_roles }] : []);
  const batchOverlaps = (b1, b2) => {
    const s1 = new Date(b1.start_at).getTime(), e1 = new Date(b1.end_at).getTime();
    const s2 = new Date(b2.start_at).getTime(), e2 = new Date(b2.end_at).getTime();
    return !(e1 <= s2 || s1 >= e2);
  };
  const batchStates = batchSchedules.map((b) => {
    const own = myApps.find((a) => Number(a.batch_number || 1) === b.batch);
    if (own) return { batch: b.batch, state: 'applied', label: `Applied (${own.status})` };
    const conflictApp = myApps.find((a) => {
      const ob = batchSchedules.find((x) => x.batch === Number(a.batch_number || 1));
      return ob && batchOverlaps(b, ob);
    });
    if (conflictApp) {
      const ob = batchSchedules.find((x) => x.batch === Number(conflictApp.batch_number || 1));
      return { batch: b.batch, state: 'conflict', label: `Overlaps ${ob?.label || `Batch ${conflictApp.batch_number}`}` };
    }
    return { batch: b.batch, state: 'open', label: '' };
  });
  const firstOpenIdx = hasMultiBatches ? batchStates.findIndex((x) => x.state === 'open') : (myApps.length ? -1 : 0);
  const applied = hasMultiBatches ? firstOpenIdx === -1 : myApps.length > 0;
  const callMin = e.call_time_min || 30;
  const callTime = new Date(new Date(e.start_at).getTime() - callMin * 6e4);

  let deductionRules = [];
  try { deductionRules = JSON.parse(e.deduction_rules || '[]'); } catch { deductionRules = []; }
  if (!deductionRules.length) deductionRules = [
    { label: 'Late check-in', amount: 10, per_min: 15 },
    { label: 'Wrong attire / head-to-toe violation', amount: 20 },
    { label: 'Leaving post without permission', amount: 20 },
    { label: 'Not doing the job properly / phone misuse', amount: 30 },
  ];

  const m = modal(html`
    <div class="card-corner-badges" style="margin-bottom: 10px;">
      ${e.is_urgent ? html`<span class="job-badge-urgent">Urgent</span>` : ''}
      <span class="job-badge-category">${e.category || 'Event'}</span>
      <span class="job-badge-batch">${e.batches || 1} Batch${(e.batches || 1) > 1 ? 'es' : ''}</span>
      ${e.is_multi_role ? html`<span class="tag">${e.role}</span>` : ''}
    </div>
    <h2>${e.role_title || e.title}</h2>
    <p class="muted">${e.organiser}</p>
    <dl class="facts">
      <div>
        <dt>${raw(icons.clock)} Shift Schedule</dt>
        <dd class="meta-datetime">${fmtRange(e.start_at, e.end_at)}<small class="muted">${relTime(e.start_at)}</small></dd>
      </div>
      <div>
        <dt>${raw(icons.clock)} Call Time</dt>
        <dd>
          <strong class="warn">${fmtTime(callTime)} (${callMin} mins prior)</strong>
          <small class="muted">Call time is mandatory for briefing &amp; attendance; call time is unpaid.</small>
        </dd>
      </div>
      <div>
        <dt>${raw(icons.pin)} Location</dt>
        <dd>
          ${e.location_name}
          <div style="margin-top: 6px;">
            <a class="btn btn-ghost btn-sm" href="https://www.google.com/maps/search/?api=1&query=${e.lat},${e.lng}" target="_blank" rel="noopener">
              ${raw(icons.pin)} Open in Google Maps →
            </a>
          </div>
        </dd>
      </div>
      <div>
        <dt>${raw(icons.cash)} Expected Payout</dt>
        <dd>
          <b>${money(expectedPay(e))}</b> total for ${fmtHours(shiftHours(e))} (${money(e.pay)}/${e.pay_unit})
          <small class="muted">Expected payout is non-prorated. Deductions are strictly applied for rule violations.</small>
        </dd>
      </div>
      <div>
        <dt>${raw(icons.shirt)} Head-to-Toe Outfit</dt>
        <dd>${e.outfit_head_to_toe || e.dress_code || 'Standard neat black attire (plain black polo/tee, black formal trousers, closed dark shoes)'}</dd>
      </div>
      <div>
        <dt>${raw(icons.file)} Required Documents</dt>
        <dd>${e.required_certs || 'Registered IC verification'}</dd>
      </div>
      ${e.min_rank !== 'rookie' ? html`<div><dt>Rank</dt><dd>${rankBadge(rankByKey(e.min_rank))}+ only</dd></div>` : ''}
    </dl>
    ${e.description ? html`<div class="desc"><strong>Job Description:</strong><p>${e.description}</p></div>` : ''}
    ${e.skills || e.languages ? html`<div class="reqs">
      ${e.skills ? html`<div><span class="label">Roles / Skills</span>${tagChips(e.skills)}</div>` : ''}
      ${e.languages ? html`<div><span class="label">Languages</span>${tagChips(e.languages, state.profile?.languages)}</div>` : ''}
    </div>` : ''}
    <div id="job-map" class="map"></div>

    <h3 class="terms-title">Event Rules &amp; Exact Penalty Schedule</h3>
    <div class="callout" style="background: var(--surface-2); margin: 12px 0 16px;">
      <ul style="margin: 0; padding-left: 20px; font-size: .88rem; display: flex; flex-direction: column; gap: 6px;">
        ${deductionRules.map((r) => html`<li><strong>${r.label}:</strong> −${money(r.amount)}${r.per_min ? ` per ${r.per_min} mins` : ''}</li>`)}
        <li><strong>No-show / Late withdrawal (&lt;24h):</strong> No payout, reliability penalty, and account placed in Frozen Mode.</li>
        <li><strong>Withdrawal (&gt;48h):</strong> Permitted with 24-hour re-application cooldown timer.</li>
      </ul>
    </div>
    ${termsBlock(e)}

    ${applied ? html`
      <div class="callout">You applied — status: ${statusChip(e.my_status)}${e.my_roles ? html`<br><small>Your role: <b>${e.my_roles}</b></small>` : ''}
        ${e.my_status === 'waitlisted' ? html`<br><small class="muted">You are on the priority waitlist. If a spot opens up, the organiser can approve your application.</small>` : ''}
      </div>
      ${['pending', 'approved', 'waitlisted'].includes(e.my_status) ? html`<button class="btn btn-ghost btn-block" id="cancel">Withdraw application</button>` : ''}`
    : locked ? html`<div class="callout callout-warn">This event is for ${rankByKey(e.min_rank).name} rank and above. You are ${state.stats?.rank?.name || 'Rookie'}. Do great shifts to rank up!</div>`
    : html`<form id="apply" class="form">
        ${hasMultiBatches ? html`
          <div class="field">
            <span class="label">Select Your Batch *</span>
            <div class="batch-picker-grid">
              ${batchSchedules.map((b, idx) => {
                const c = batchCounts[b.batch] || { approved_count: 0, waitlist_count: 0 };
                const bLeft = Math.max(0, b.slots - c.approved_count);
                const bCall = new Date(new Date(b.start_at).getTime() - callMin * 6e4);
                const bState = batchStates[idx];
                const isDisabled = bState.state !== 'open';
                return html`
                  <label class="batch-pick-card" style="${isDisabled ? 'opacity:0.55;cursor:not-allowed;' : ''}">
                    <input type="radio" name="batch_number" value="${b.batch}" ${idx === firstOpenIdx ? 'checked' : ''} ${isDisabled ? 'disabled' : ''} data-batch-left="${bLeft}" data-batch-roles="${b.roles || ''}">
                    <div class="batch-pick-body">
                      <div class="row-between" style="align-items:center;">
                        <b>${b.label}</b>
                        ${bState.state === 'applied'
                          ? html`<span class="chip chip-approved">${bState.label}</span>`
                          : bState.state === 'conflict'
                            ? html`<span class="chip chip-rejected">${bState.label}</span>`
                            : html`<span class="chip ${bLeft <= 0 ? 'chip-waitlisted' : 'chip-open'}">${bLeft <= 0 ? `Waitlist (${c.waitlist_count || 0})` : `${bLeft} slot${bLeft === 1 ? '' : 's'} left`}</span>`}
                      </div>
                      ${b.roles ? html`<span class="small">Role / Skills: <b>${b.roles}</b></span>` : ''}
                      <span class="small">${fmtRange(b.start_at, b.end_at)}</span>
                      <span class="small warn">Call Time: ${fmtTime(bCall)} (${callMin} mins prior · unpaid)</span>
                    </div>
                  </label>`;
              })}
            </div>
          </div>` : html`<input type="hidden" name="batch_number" value="1">`}
        <div id="batch-role-picker"></div>
        ${e.languages ? html`<div class="field"><span class="label">Which of these languages can you speak?</span>
          <div class="tag-pick">${splitTags(e.languages).map((s) => html`<label class="tag-opt"><input type="checkbox" name="lang" value="${s}" ${tagMatches(s, state.profile?.languages) ? 'checked' : ''}><span>${s}</span></label>`)}</div></div>` : ''}
        <label class="field"><span class="label">Message to organiser (optional)</span>
          <input name="note" maxlength="500" placeholder="e.g. I have experience in this role, can arrive early"></label>
        <label class="agree"><input type="checkbox" name="agree" required>
          <span>I have read and agree to all shift rules, call times, dress codes, and the non-prorated expected payout terms with deductions specified above.</span></label>
        <button class="btn btn-primary btn-block" type="submit" id="apply-submit-btn">
          ${left <= 0 ? 'Join Priority Waitlist' : 'Apply for this job'}
        </button>
      </form>`}`, { wide: true });

  siteMap($('#job-map', m.el), e);
  bindPayEstimate(m.el, e);
  const syncBatchSelection = () => {
    const chosen = $('#apply input[name="batch_number"]:checked', m.el);
    const btn = $('#apply-submit-btn', m.el);
    const roleBox = $('#batch-role-picker', m.el);
    if (chosen && btn) {
      const bLeft = Number(chosen.dataset.batchLeft);
      btn.textContent = bLeft <= 0 ? `Join Priority Waitlist (Batch ${chosen.value})` : `Apply for Batch ${chosen.value}`;
    }
    if (roleBox) {
      const batchRolesStr = chosen?.dataset?.batchRoles || '';
      const rolePool = batchRolesStr ? splitTags(batchRolesStr) : (!e.is_multi_role && e.skills ? splitTags(e.skills) : []);
      if (rolePool.length) {
        mount(roleBox, html`<div class="field"><span class="label">Which role do you want? (Pick 1)</span>
          <div class="tag-pick">${rolePool.map((s, rIdx) => html`<label class="tag-opt"><input type="radio" name="role" value="${s}" ${rolePool.length === 1 || rIdx === 0 ? 'checked' : ''}><span>${s}</span></label>`)}</div></div>`);
      } else {
        mount(roleBox, '');
      }
    }
  };
  for (const r of $$('#apply input[name="batch_number"]', m.el)) {
    r.onchange = syncBatchSelection;
  }
  syncBatchSelection();
  $('#apply', m.el)?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    busy(ev.submitter, async () => {
      const f = ev.target;
      const picked = (name) => [...f.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => i.value);
      const chosen = $('#apply input[name="batch_number"]:checked', m.el);
      const batchRolesStr = chosen?.dataset?.batchRoles || '';
      const hasRolePicker = !!batchRolesStr || (!e.is_multi_role && !!e.skills);
      const roles = hasRolePicker ? picked('role') : (e.is_multi_role ? [e.role] : []);
      const languages = picked('lang');
      const batchNumber = Number(f.elements.batch_number?.value) || 1;
      if (hasRolePicker && !roles.length) throw new Error('Pick at least one role you want to do.');
      if (e.languages && !languages.length) throw new Error('Tick the languages you can speak.');
      if (!f.elements.agree.checked) throw new Error('Please tick that you agree to all terms and rules first.');
      const res = await api(`/api/events/${e.id}/apply`, { method: 'POST', body: { note: f.elements.note.value, roles, languages, batch_number: batchNumber, acceptTerms: true } });
      m.close();
      toast(res.message || 'Applied! A copy of the rules has been sent to your email.');
      onDone();
    });
  });
  $('#cancel', m.el)?.addEventListener('click', async (ev) => {
    if (!(await confirmDialog('Withdraw your application for this job?', 'Withdraw', true))) return;
    await busy(ev.target, () => api(`/api/applications/${e.my_app_id}/cancel`, { method: 'POST' }));
    m.close();
    onDone();
  });
}

// ---------------------------------------------------------------- my shifts + check in/out

function dateKey(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let calYear = new Date().getFullYear();
let calMonth = new Date().getMonth();
let selectedDate = null; // 'YYYY-MM-DD' or null

async function shifts(view, { liveMode = false, prefetched } = {}) {
  const data = prefetched || await cachedApi('/api/my/shifts', (fresh) => shifts(view, { liveMode, prefetched: fresh }));
  const all = data.shifts || [];
  const now = Date.now();
  const opensMs = state.meta.checkinOpensMin * 6e4;
  const checkoutCutoffMs = (endIso) => {
    const ymd = new Date(endIso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
    return new Date(`${ymd}T23:59:59.999+08:00`).getTime();
  };
  const active = all.filter((s) => s.status === 'approved' && !s.checkout_at && new Date(s.end_at) > now)
    .sort((a, b) => new Date(a.start_at) - new Date(b.start_at));
  const waiting = all.filter((s) => s.status === 'pending' && new Date(s.end_at) > now);
  const history = all.filter((s) => !active.includes(s) && !waiting.includes(s) && s.status !== 'cancelled');
  const reload = async () => { await refreshMe(); return shifts(view, { liveMode }); };

  // Compute pending & received payouts
  let pendingPayout = 0;
  let receivedPayout = 0;
  let pendingCount = 0;
  let receivedCount = 0;
  for (const s of all) {
    if (s.status !== 'approved') continue;
    const amt = s.earnings?.amount || 0;
    if (amt > 0) {
      if (s.paid_at) {
        receivedPayout += amt;
        receivedCount++;
      } else {
        pendingPayout += amt;
        pendingCount++;
      }
    }
  }
  if (data.summary) {
    if (data.summary.pendingPayout != null) pendingPayout = data.summary.pendingPayout;
    if (data.summary.receivedPayout != null) receivedPayout = data.summary.receivedPayout;
  }

  const activeCard = (s) => {
    const opens = new Date(s.start_at).getTime() - opensMs;
    const callMin = s.call_time_min || 30;
    const callTime = new Date(new Date(s.start_at).getTime() - callMin * 6e4);
    const category = s.category || 'Event';
    const batches = s.batches || 1;
    const picName = s.pic_name || s.organiser || 'Event Lead';
    const picPhone = s.pic_phone || '';
    const cleanPhone = picPhone.replace(/\D/g, '');

    // Parse pre-checklist state
    let preCheck = {};
    try { preCheck = typeof s.pre_checklist === 'string' ? JSON.parse(s.pre_checklist || '{}') : (s.pre_checklist || {}); } catch { preCheck = {}; }

    // Parse rundown
    let rundownList = [];
    try { rundownList = typeof s.rundown === 'string' ? JSON.parse(s.rundown || '[]') : (s.rundown || []); } catch { rundownList = []; }
    if (!rundownList.length) {
      rundownList = [
        { time: fmtTime(callTime), title: 'Briefing & Roll Call', desc: 'Meet PIC and receive materials' },
        { time: fmtTime(s.start_at), title: 'Shift Commencement', desc: 'Stationed at assigned post' },
        { time: fmtTime(s.end_at), title: 'Shift Wrap-up & Checkout', desc: 'Handover & daily tally check' },
      ];
    }
    const curTimeMinutes = new Date().getHours() * 60 + new Date().getMinutes();
    const parseTimeMin = (str) => {
      const match = (str || '').match(/(\d+):(\d+)\s*(AM|PM)?/i);
      if (!match) return 0;
      let h = parseInt(match[1], 10);
      const m = parseInt(match[2], 10);
      const meridiem = match[3]?.toUpperCase();
      if (meridiem === 'PM' && h < 12) h += 12;
      if (meridiem === 'AM' && h === 12) h = 0;
      return h * 60 + m;
    };
    let activeRundownIdx = -1;
    if (s.checkin_at) {
      for (let i = 0; i < rundownList.length; i++) {
        const curBlockMin = parseTimeMin(rundownList[i].time);
        const nextBlockMin = i + 1 < rundownList.length ? parseTimeMin(rundownList[i + 1].time) : 24 * 60;
        if (curTimeMinutes >= curBlockMin && curTimeMinutes < nextBlockMin) {
          activeRundownIdx = i;
          break;
        }
      }
      if (activeRundownIdx === -1) activeRundownIdx = 0;
    }

    // Parse legacy checklists (only shown if event explicitly has legacy checklists)
    let checklistDefs = [];
    try { checklistDefs = typeof s.checklists === 'string' ? JSON.parse(s.checklists || '[]') : (s.checklists || []); } catch { checklistDefs = []; }

    let completedChecklist = [];
    try { completedChecklist = typeof s.checklist_items === 'string' ? JSON.parse(s.checklist_items || '[]') : (s.checklist_items || []); } catch { completedChecklist = []; }
    const checkPct = checklistDefs.length ? Math.round((completedChecklist.filter(x => checklistDefs.includes(x)).length / checklistDefs.length) * 100) : 0;

    // Parse quantity tallies
    let quantityTargets = [];
    try { quantityTargets = typeof s.quantity_targets === 'string' ? JSON.parse(s.quantity_targets || '[]') : (s.quantity_targets || []); } catch { quantityTargets = []; }
    if (!quantityTargets.length) quantityTargets = ['Flyers Distributed', 'Samples Given', 'Customer Inquiries'];
    quantityTargets = quantityTargets.map((q) => (typeof q === 'string'
      ? { name: q, target: null }
      : { name: q?.label || q?.name || q?.title || 'Item', target: q?.target ? Number(q.target) : null }));
    const myQtys = s.my_quantities || {};
    const shiftLiveActive = Boolean(s.checkin_at && !s.checkout_at);
    const lockHint = s.checkout_at
      ? 'Shift completed — read-only'
      : (now >= opens ? 'Check in first to unlock' : `Unlocks after Check-In (${relTime(new Date(opens).toISOString())})`);

    let action;
    if (s.checkin_at) {
      action = html`
        <div class="row-between" style="align-items: center; margin-bottom: 6px;">
          <span class="checked">✓ Checked in ${fmtTime(s.checkin_at)}</span>
          <span class="small muted">Shift ends ${fmtTime(s.end_at)}</span>
        </div>
        <button class="btn btn-primary btn-lg btn-block" data-out="${s.id}">${raw(icons.camera)} Check out</button>`;
    } else if (now >= opens) {
      action = html`<button class="btn btn-primary btn-lg btn-block" data-in="${s.id}">${raw(icons.camera)} Check in</button>`;
    } else {
      action = html`<button class="btn btn-ghost btn-block" disabled>Check-in opens ${relTime(new Date(opens).toISOString())}</button>`;
    }

    const doneCount = completedChecklist.filter((x) => checklistDefs.includes(x)).length;
    const photoDone = (s.tasks || []).filter((t) => t.submission).length;
    const photoTotal = (s.tasks || []).length;

    return html`<div class="card compact-active-card ${s.checkin_at ? 'on-shift' : ''}">
      <div class="card-corner-badges">
        <span class="job-badge-category">${category}</span>
        <span class="job-badge-batch">${batches > 1 ? (s.batch_label || `Batch ${s.batch_number || 1}`) : '1 Batch'}</span>
        ${s.chosen_roles ? html`<span class="tag">${s.chosen_roles}</span>` : ''}
      </div>
      <div class="event-card-head">
        <h3>${s.title}</h3>
        ${s.checkin_at ? html`<span class="chip chip-live">On shift</span>` : statusChip('approved')}
      </div>

      <div class="meta" style="margin: 0; gap: 4px;">
        <span class="meta-datetime">${raw(icons.clock)} ${fmtRange(s.start_at, s.end_at)}</span>
        <span class="call-time-badge">${raw(icons.clock)} Call Time: ${fmtTime(callTime)} (${callMin} mins prior · unpaid)</span>
        <span>${raw(icons.pin)} ${s.location_name} · <a href="https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}" target="_blank" rel="noopener">Directions</a></span>
        <span>${raw(icons.cash)} Expected Payout: <b>${money(expectedPay(s))}</b></span>
        ${s.outfit_head_to_toe || s.dress_code ? html`<span>${raw(icons.shirt)} <b>Outfit:</b> ${s.outfit_head_to_toe || s.dress_code}</span>` : ''}
        ${s.briefing_required !== 0 ? html`<span>${raw(icons.clock)} <b>Briefing:</b> ${s.briefing_at ? fmtDateTime(s.briefing_at) : `Call Time (${fmtTime(callTime)})`}${s.briefing_note ? ` · ${s.briefing_note}` : ''}</span>` : ''}
        ${s.description ? html`<span class="small muted" style="line-height:1.4;">${s.description}</span>` : ''}
      </div>

      <div class="pic-quick-bar" style="margin-top:8px;">
        <div class="pic-info">
          <span class="pic-label">PIC</span>
          <span class="pic-name">${picName}</span>
        </div>
        <div class="pic-actions">
          ${picPhone ? html`
            <a href="tel:${picPhone}" class="pic-btn">${raw(icons.phone || '')} Call</a>
            <a href="https://wa.me/${cleanPhone}" target="_blank" rel="noopener" class="pic-btn pic-btn-wa">WhatsApp</a>` : ''}
          ${s.whatsapp_group_link ? html`<a href="${s.whatsapp_group_link}" target="_blank" rel="noopener" class="pic-btn pic-btn-wa">Group</a>` : ''}
          <a href="#/shifts/chat/${s.event_id}" class="pic-btn">${raw(icons.chat)} Chat</a>
        </div>
      </div>

      <div class="compact-status-strip" style="align-items:center;">
        ${s.briefing_required === 0 ? '' : s.briefing_checked_in_at
          ? html`<span class="chip chip-approved">✓ Briefed</span>`
          : html`<span class="chip chip-pending">Briefing pending</span><button type="button" class="btn btn-warning btn-sm" style="padding:3px 10px;font-size:.76rem;" data-join-briefing="${s.id}">Join Briefing</button>`}
        <span class="chip">Checklist ${doneCount}/${checklistDefs.length}</span>
        ${photoTotal ? html`<span class="chip">Tasks ${photoDone}/${photoTotal}</span>` : ''}
      </div>

      ${s.withdrawal_requested ? html`
        <div class="callout callout-warn">
          <strong>Late Withdrawal Requested (&lt;24h):</strong> Awaiting organiser response.
        </div>` : ''}

      ${s.replacement_status ? html`
        <div class="replacement-box">
          <strong>Substitute:</strong> ${s.replacement_worker_name || 'Nominee'}
          <span class="chip ${s.replacement_status === 'approved' ? 'chip-approved' : s.replacement_status === 'rejected' ? 'chip-rejected' : 'chip-pending'}">
            ${s.replacement_status === 'pending' ? 'Pending Approval' : s.replacement_status}
          </span>
        </div>` : ''}

      <div class="shift-action" style="margin-top: 6px; display: flex; flex-direction: column; gap: 8px;">
        ${action}
        <button type="button" class="btn btn-ghost btn-block" data-open-shift="${s.id}">
          Schedule, Tasks &amp; Rules ${raw(icons.chevronRight)}
        </button>
      </div>
    </div>`;
  };

  const renderShiftWorkspaceContent = (s, activeTab) => {
    const opens = new Date(s.start_at).getTime() - opensMs;
    const callMin = s.call_time_min || 30;
    const callTime = new Date(new Date(s.start_at).getTime() - callMin * 6e4);
    const category = s.category || 'Event';
    const batches = s.batches || 1;
    const picName = s.pic_name || s.organiser || 'Event Lead';
    const picPhone = s.pic_phone || '';
    const cleanPhone = picPhone.replace(/\D/g, '');

    let preCheck = {};
    try { preCheck = typeof s.pre_checklist === 'string' ? JSON.parse(s.pre_checklist || '{}') : (s.pre_checklist || {}); } catch { preCheck = {}; }

    let rundownList = [];
    try { rundownList = typeof s.rundown === 'string' ? JSON.parse(s.rundown || '[]') : (s.rundown || []); } catch { rundownList = []; }
    if (!rundownList.length) {
      rundownList = [
        { time: fmtTime(callTime), title: 'Briefing & Roll Call', desc: 'Meet PIC and receive materials' },
        { time: fmtTime(s.start_at), title: 'Shift Commencement', desc: 'Stationed at assigned post' },
        { time: fmtTime(s.end_at), title: 'Shift Wrap-up & Checkout', desc: 'Handover & daily tally check' },
      ];
    }
    const curTimeMinutes = new Date().getHours() * 60 + new Date().getMinutes();
    const parseTimeMin = (str) => {
      const match = (str || '').match(/(\d+):(\d+)\s*(AM|PM)?/i);
      if (!match) return 0;
      let h = parseInt(match[1], 10);
      const mins = parseInt(match[2], 10);
      const meridiem = match[3]?.toUpperCase();
      if (meridiem === 'PM' && h < 12) h += 12;
      if (meridiem === 'AM' && h === 12) h = 0;
      return h * 60 + mins;
    };
    let activeRundownIdx = -1;
    if (s.checkin_at) {
      for (let i = 0; i < rundownList.length; i++) {
        const curBlockMin = parseTimeMin(rundownList[i].time);
        const nextBlockMin = i + 1 < rundownList.length ? parseTimeMin(rundownList[i + 1].time) : 24 * 60;
        if (curTimeMinutes >= curBlockMin && curTimeMinutes < nextBlockMin) {
          activeRundownIdx = i;
          break;
        }
      }
      if (activeRundownIdx === -1) activeRundownIdx = 0;
    }

    let checklistDefs = [];
    try { checklistDefs = typeof s.checklists === 'string' ? JSON.parse(s.checklists || '[]') : (s.checklists || []); } catch { checklistDefs = []; }

    let completedChecklist = [];
    try { completedChecklist = typeof s.checklist_items === 'string' ? JSON.parse(s.checklist_items || '[]') : (s.checklist_items || []); } catch { completedChecklist = []; }
    const checkPct = checklistDefs.length ? Math.round((completedChecklist.filter((x) => checklistDefs.includes(x)).length / checklistDefs.length) * 100) : 0;

    let quantityTargets = [];
    try { quantityTargets = typeof s.quantity_targets === 'string' ? JSON.parse(s.quantity_targets || '[]') : (s.quantity_targets || []); } catch { quantityTargets = []; }
    if (!quantityTargets.length) quantityTargets = ['Flyers Distributed', 'Samples Given', 'Customer Inquiries'];
    quantityTargets = quantityTargets.map((q) => (typeof q === 'string'
      ? { name: q, target: null }
      : { name: q?.label || q?.name || q?.title || 'Item', target: q?.target ? Number(q.target) : null }));
    const myQtys = s.my_quantities || {};
    const shiftLiveActive = Boolean(s.checkin_at && !s.checkout_at);
    const lockHint = s.checkout_at
      ? 'Shift completed — read-only'
      : (now >= opens ? 'Check in first to unlock' : `Unlocks after Check-In (${relTime(new Date(opens).toISOString())})`);

    let action;
    if (s.checkin_at && now > checkoutCutoffMs(s.end_at)) {
      action = html`<button class="btn btn-ghost btn-block" disabled>Check-out closed (11:59 pm)</button>`;
    } else if (s.checkin_at) {
      action = html`<button class="btn btn-primary btn-lg btn-block" data-out="${s.id}">${raw(icons.camera)} Check out</button>`;
    } else if (now >= opens) {
      action = html`<button class="btn btn-primary btn-lg btn-block" data-in="${s.id}">${raw(icons.camera)} Check in</button>`;
    } else {
      action = html`<button class="btn btn-ghost btn-block" disabled>Check-in opens ${relTime(new Date(opens).toISOString())}</button>`;
    }

    return {
      opens, callMin, callTime, category, batches, picName, picPhone, cleanPhone, action,
      body: html`
        <div class="shift-ws-tabs" role="tablist">
          <button type="button" class="shift-ws-tab ${activeTab === 'tasks' ? 'is-active' : ''}" data-ws-tab="tasks">Tasks &amp; Counts</button>
          <button type="button" class="shift-ws-tab ${activeTab === 'prep' ? 'is-active' : ''}" data-ws-tab="prep">Schedule &amp; Prep</button>
          <button type="button" class="shift-ws-tab ${activeTab === 'overview' ? 'is-active' : ''}" data-ws-tab="overview">Event Info</button>
        </div>

        <div class="shift-ws-body">
          ${activeTab === 'overview' ? html`
            <div class="pic-quick-bar">
              <div class="pic-info">
                <span class="pic-label">Person-in-Charge (PIC)</span>
                <span class="pic-name">${picName}</span>
              </div>
              <div class="pic-actions">
                ${picPhone ? html`
                  <a href="tel:${picPhone}" class="pic-btn">${raw(icons.phone || '')} Call</a>
                  <a href="https://wa.me/${cleanPhone}" target="_blank" rel="noopener" class="pic-btn pic-btn-wa">WhatsApp</a>` : ''}
                <a href="#/shifts/chat/${s.event_id}" class="pic-btn" data-ws-close>${raw(icons.chat)} Chat</a>
              </div>
            </div>

            ${s.whatsapp_group_link ? html`
              <div style="margin: 10px 0;">
                <a href="${s.whatsapp_group_link}" target="_blank" rel="noopener" class="whatsapp-group-btn">
                  ${raw(icons.chat)} Join Event WhatsApp Group
                </a>
              </div>` : ''}

            ${s.briefing_required === 0 ? '' : s.briefing_checked_in_at ? html`
              <div class="briefing-box">
                <div class="briefing-meta">
                  <span class="briefing-tag" style="color: #10b981;">✓ Briefing Verified</span>
                  <span class="small">Checked in for briefing at ${fmtTime(s.briefing_checked_in_at)}</span>
                </div>
                <span class="briefing-done-badge">✓ Briefed</span>
              </div>` : html`
              <div class="briefing-box">
                <div class="briefing-meta">
                  <span class="briefing-tag">Mandatory Briefing</span>
                  <span class="small">When: <b>${s.briefing_at ? fmtDateTime(s.briefing_at) : `Call Time (${fmtTime(callTime)})`}</b>${s.briefing_note ? html` · <b>Where:</b> ${s.briefing_note}` : ''}</span>
                </div>
                <button type="button" class="btn btn-warning btn-sm" data-join-briefing="${s.id}">Join Briefing</button>
              </div>`}

            <div class="meta" style="margin: 10px 0; gap: 4px;">
              ${s.outfit_head_to_toe || s.dress_code ? html`<span>${raw(icons.shirt)} <b>Outfit:</b> ${s.outfit_head_to_toe || s.dress_code}</span>` : ''}
              <span class="unpaid-notice">Call time is unpaid and required for briefing. Expected payout is non-prorated; deductions apply for rule violations.</span>
            </div>

            ${s.withdrawal_requested ? html`
              <div class="callout callout-warn">
                <strong>Late Withdrawal Requested (&lt;24h):</strong> Awaiting organiser response. Reason: "${s.withdrawal_reason || 'Emergency'}"
              </div>` : ''}

            ${s.replacement_status ? html`
              <div class="replacement-box">
                <strong>Substitute Transfer:</strong> ${s.replacement_worker_name || 'Nominee'}
                <span class="chip ${s.replacement_status === 'approved' ? 'chip-approved' : s.replacement_status === 'rejected' ? 'chip-rejected' : 'chip-pending'}">
                  ${s.replacement_status === 'pending' ? 'Pending Organiser Approval' : s.replacement_status}
                </span>
              </div>` : ''}

            <button class="link-btn small" data-terms="${s.id}" style="margin: 6px 0;">Pay calculator, payment &amp; rules</button>
            ${!s.checkin_at && s.status === 'approved' && !s.withdrawal_requested ? html`
              <div class="row" style="margin-top: 8px; gap: 8px;">
                <button class="btn btn-ghost btn-sm" data-substitute="${s.id}">${raw(icons.users || '')} Find Replacement</button>
                <button class="btn btn-ghost btn-sm btn-danger-text" data-cancel="${s.id}">Can't make it / Withdraw</button>
              </div>` : ''}
          ` : activeTab === 'prep' ? html`
            <div class="pre-checklist-panel">
              <span class="pre-check-title">Pre-Event Readiness Checklist</span>
              <div class="pre-check-grid">
                <label class="pre-check-opt">
                  <input type="checkbox" data-pre-check="attire" data-shift-id="${s.id}" ${preCheck.attire ? 'checked' : ''}>
                  <span>Black attire ready</span>
                </label>
                <label class="pre-check-opt">
                  <input type="checkbox" data-pre-check="ic" data-shift-id="${s.id}" ${preCheck.ic ? 'checked' : ''}>
                  <span>Physical IC ready</span>
                </label>
                <label class="pre-check-opt">
                  <input type="checkbox" data-pre-check="jd" data-shift-id="${s.id}" ${preCheck.jd ? 'checked' : ''}>
                  <span>Clear on JD &amp; duties</span>
                </label>
                <label class="pre-check-opt">
                  <input type="checkbox" data-pre-check="arrival" data-shift-id="${s.id}" ${preCheck.arrival ? 'checked' : ''}>
                  <span>Arrived near site</span>
                </label>
              </div>
            </div>

            <div class="rundown-timeline" style="margin-top: 12px;">
              <div class="rundown-head">${raw(icons.clock)} Event Rundown</div>
              <div class="rundown-list">
                ${rundownList.map((item, idx) => {
                  const isActive = s.checkin_at && idx === activeRundownIdx;
                  return html`
                    <div class="rundown-block ${isActive ? 'is-active' : ''}">
                      <span class="rundown-time">${item.time}</span>
                      <div class="rundown-text">
                        <b>${item.title}</b>
                        ${item.desc ? html`<small>${item.desc}</small>` : ''}
                      </div>
                      ${isActive ? html`<span class="rundown-active-pill">NOW</span>` : ''}
                    </div>`;
                })}
              </div>
            </div>
          ` : html`
            ${checklistDefs.length ? html`
            <div class="tap-checklist-box" style="margin-bottom:12px;">
              <div class="tap-checklist-head">
                <h4 style="margin:0;font-size:.88rem;font-weight:700;">Shift Tasks Checklist</h4>
                <small class="muted">${(shiftLiveActive || s.checkout_at) ? `${completedChecklist.length}/${checklistDefs.length} done (${checkPct}%)` : 'After check-in'}</small>
              </div>
              ${(shiftLiveActive || s.checkout_at) ? html`
                <div class="checklist-progress-bar">
                  <div class="checklist-progress-fill" style="width:${checkPct}%;"></div>
                </div>
              ` : html`
                <p class="small muted" style="margin:6px 0 4px;display:flex;align-items:center;gap:6px;">${raw(icons.lock)} ${lockHint}</p>
              `}
              <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px;${!shiftLiveActive && !s.checkout_at ? 'opacity:0.55;pointer-events:none;' : ''}">
                ${checklistDefs.map((taskStr, idx) => {
                  const isChecked = completedChecklist.includes(taskStr);
                  return html`
                    <label class="tap-check-row">
                      <input type="checkbox" data-shift-check="${idx}" data-shift-id="${s.id}" data-item-text="${taskStr}" ${isChecked ? 'checked' : ''} ${!shiftLiveActive ? 'disabled' : ''}>
                      <span>${taskStr}</span>
                    </label>`;
                })}
              </div>
            </div>` : ''}

            ${s.tasks?.length ? html`<div style="margin-bottom: 12px;">${taskList(s)}</div>` : ''}

            <div class="quantity-box" style="margin-top: 12px;">
              <div class="quantity-head">
                <h4>Live Quantity Tallies</h4>
                ${shiftLiveActive
                  ? html`<button type="button" class="btn btn-ghost btn-sm" data-log-quantity="${s.id}">+ Log Count</button>`
                  : html`<small class="muted">${s.checkout_at ? 'Final' : 'After check-in'}</small>`}
              </div>
              ${(!shiftLiveActive && !s.checkout_at) ? html`
                <p class="small muted" style="margin:6px 0 4px;display:flex;align-items:center;gap:6px;">${raw(icons.lock)} ${lockHint}</p>
              ` : ''}
              <div class="quantity-tally-list" style="${!shiftLiveActive && !s.checkout_at ? 'opacity:0.55;' : ''}">
                ${quantityTargets.map((q) => {
                  const val = myQtys[q.name] || 0;
                  return html`
                    <div class="quantity-tally-chip">
                      <span>${q.name}:</span>
                      <b>${val}${q.target ? html` <small class="muted" style="font-weight:500;">/ ${q.target}</small>` : ''}</b>
                    </div>`;
                })}
              </div>
            </div>
          `}
        </div>
      `,
    };
  };

  const openShiftWorkspace = (s, initialTab) => {
    let activeTab = initialTab || (s.checkin_at && !s.checkout_at ? 'tasks' : 'overview');
    const m = modal(html`<div id="shift-ws-root"></div>`);
    const wsReload = async () => { m.close(); await reload(); };

    const renderWs = () => {
      const ws = renderShiftWorkspaceContent(s, activeTab);
      mount($('#shift-ws-root', m.el), html`
        <div class="shift-ws-header">
          <div class="card-corner-badges" style="margin-bottom:6px;">
            <span class="job-badge-category">${ws.category}</span>
            <span class="job-badge-batch">${ws.batches > 1 ? (s.batch_label || `Batch ${s.batch_number || 1}`) : '1 Batch'}</span>
            ${s.chosen_roles ? html`<span class="tag">${s.chosen_roles}</span>` : ''}
            ${s.checkin_at ? html`<span class="chip chip-live">On shift</span>` : statusChip('approved')}
          </div>
          <h2 style="margin:0 0 6px;">${s.title}</h2>
          <div class="meta" style="margin:0;gap:4px;">
            <span class="meta-datetime">${raw(icons.clock)} ${fmtRange(s.start_at, s.end_at)}</span>
            <span class="call-time-badge">${raw(icons.clock)} Call Time: ${fmtTime(ws.callTime)} (${ws.callMin} mins prior · unpaid)</span>
            <span>${raw(icons.pin)} ${s.location_name} · <a href="https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}" target="_blank" rel="noopener">Directions</a></span>
            <span>${raw(icons.cash)} Expected Payout: <b>${money(expectedPay(s))}</b> for the shift</span>
          </div>
        </div>
        ${ws.body}
        ${activeTab === 'overview' ? html`<div class="shift-action" style="margin-top:12px;">${ws.action}</div>` : ''}
      `);

      for (const t of $$('[data-ws-tab]', m.el)) {
        t.onclick = () => { activeTab = t.dataset.wsTab; renderWs(); };
      }
      for (const a of $$('[data-ws-close]', m.el)) {
        a.onclick = () => m.close();
      }
      bindShiftActions(m.el, renderWs, wsReload);
    };

    renderWs();
  };

  const taskList = (s) => {
    const done = s.tasks.filter((t) => t.submission).length;
    return html`<div class="tasks">
      <div class="tasks-head"><b>${raw(icons.task)} Shift tasks</b><small class="muted">${done}/${s.tasks.length} done</small></div>
      ${s.tasks.map((t) => {
        const sub = t.submission;
        const due = taskDueAt(t, s);
        const overdue = !sub && due && due < now;
        const isDrive = t.task_type === 'drive';
        const isCheck = t.task_type === 'check';
        return html`<div class="task ${sub ? 'task-done' : ''}">
          ${isCheck
            ? html`<input type="checkbox" data-check-task="${s.id}:${t.id}" ${sub ? 'checked' : ''} ${s.checkin_at && !s.checkout_at ? '' : 'disabled'} style="width:18px;height:18px;accent-color:var(--brand);flex-shrink:0;cursor:pointer;">`
            : (sub
              ? (isDrive ? html`<span class="task-dot" style="display:grid;place-items:center;border-color:var(--ok);color:var(--ok);font-weight:700;">✓</span>`
                : html`<img class="task-thumb" src="${sub.photo}" alt="">`)
              : html`<span class="task-dot"></span>`)}
          ${isCheck && sub?.photo ? html`<img class="task-thumb" src="${sub.photo}" alt="">` : ''}
          <span class="task-text"><b>${t.title}</b>
            <small class="${overdue ? 'warn' : 'muted'}">${sub ? `${isDrive ? 'Opened' : isCheck ? (sub.photo ? 'Done + photo' : 'Checked') : 'Sent'} ${fmtTime(sub.created_at)}${t.repeat_min ? ` · ${taskDueLabel(t, s)}` : (taskLate(t, s, sub) ? ' (late)' : '')}` : `${taskDueLabel(t, s)}${overdue ? ' · overdue' : ''}`}</small>
            ${t.instructions && !sub ? html`<small>${t.instructions}</small>` : ''}</span>
          ${s.checkin_at && !s.checkout_at
            ? (isDrive
              ? html`<a href="${t.drive_url}" target="_blank" rel="noopener" class="btn ${sub ? 'btn-ghost' : 'btn-primary'} btn-sm" data-drive-task="${s.id}:${t.id}">${sub ? 'Open Drive' : 'Open Google Drive'}</a>`
              : isCheck
                ? html`<button class="btn btn-ghost btn-sm" data-task="${s.id}:${t.id}" title="Attach optional photo">${raw(icons.camera)} ${sub?.photo ? 'Retake' : '+ Photo'}</button>`
                : html`<button class="btn ${sub ? 'btn-ghost' : 'btn-primary'} btn-sm" data-task="${s.id}:${t.id}">${sub ? (t.repeat_min ? 'Update' : 'Retake') : html`${raw(icons.camera)} Photo`}</button>`)
            : (!s.checkin_at ? html`<small class="muted">After check-in</small>` : '')}
        </div>`;
      })}
    </div>`;
  };

  const deductionLines = (s) => {
    let items = [];
    try { items = JSON.parse(s.deduction_items || '[]'); } catch { items = []; }
    if (!items.length) items = [{ label: s.deduction_reason || 'Deduction', amount: s.earnings.deduction }];
    return items.map((i) => html`<small class="warn">−${money(i.amount)} ${i.label}</small>`);
  };
  const needsPayDetails = !state.profile?.pay_method && all.some((s) => s.status === 'approved');

  const renderCalendarWidget = () => {
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const firstDayIndex = (new Date(calYear, calMonth, 1).getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const today = new Date();
    const isCurrentMonth = today.getFullYear() === calYear && today.getMonth() === calMonth;
    const todayDate = today.getDate();

    const dayShiftsMap = new Map();
    let futureMonthCount = 0;
    let prevMonthCount = 0;
    for (const s of active) {
      const d = new Date(s.start_at);
      const y = d.getFullYear();
      const m = d.getMonth();
      if (y === calYear && m === calMonth) {
        const day = d.getDate();
        if (!dayShiftsMap.has(day)) dayShiftsMap.set(day, []);
        dayShiftsMap.get(day).push(s);
      } else if (y > calYear || (y === calYear && m > calMonth)) {
        futureMonthCount++;
      } else {
        prevMonthCount++;
      }
    }

    const daysHeader = [
      { full: 'Mon', short: 'M' },
      { full: 'Tue', short: 'T' },
      { full: 'Wed', short: 'W' },
      { full: 'Thu', short: 'T' },
      { full: 'Fri', short: 'F' },
      { full: 'Sat', short: 'S' },
      { full: 'Sun', short: 'S' },
    ];
    const cells = [];
    for (let i = 0; i < firstDayIndex; i++) {
      cells.push(html`<div class="calendar-day-empty" aria-hidden="true"></div>`);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dayShifts = dayShiftsMap.get(d) || [];
      const hasShifts = dayShifts.length > 0;
      const isToday = isCurrentMonth && d === todayDate;
      const dKey = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const isSelected = selectedDate === dKey;
      const dFormatted = fmtDate(dKey);
      const shiftDesc = hasShifts ? `${dayShifts.length} shift${dayShifts.length > 1 ? 's' : ''}` : 'No shifts';

      cells.push(html`
        <button type="button" class="calendar-day ${hasShifts ? 'has-shifts' : ''} ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''}"
          data-cal-date="${dKey}"
          aria-label="${dFormatted}: ${shiftDesc}"
          aria-pressed="${isSelected ? 'true' : 'false'}"
          title="${dFormatted} (${shiftDesc})">
          <span class="calendar-day-num">${d}</span>
          ${hasShifts ? html`<span class="calendar-dot" aria-hidden="true"></span>` : ''}
        </button>`);
    }

    return html`
      <div class="calendar-card" role="region" aria-label="Shift Calendar">
        <div class="calendar-nav">
          <button type="button" class="btn btn-ghost btn-sm cal-nav-btn ${prevMonthCount ? 'has-events' : ''}" data-cal-prev aria-label="Previous month" title="${prevMonthCount ? `${prevMonthCount} shift(s) in earlier months` : 'Previous month'}">
            ${prevMonthCount ? html`<span class="cal-nav-badge" aria-hidden="true">${prevMonthCount}</span>` : ''}
            ${raw(icons.back)} <span class="cal-nav-text">Prev</span>
          </button>
          <span class="calendar-month-title">${monthNames[calMonth]} ${calYear}</span>
          <button type="button" class="btn btn-ghost btn-sm cal-nav-btn ${futureMonthCount ? 'has-events' : ''}" data-cal-next aria-label="Next month" title="${futureMonthCount ? `${futureMonthCount} upcoming shift(s) ahead` : 'Next month'}">
            <span class="cal-nav-text">Next</span> ${raw(icons.chevronRight)}
            ${futureMonthCount ? html`<span class="cal-nav-badge" aria-hidden="true">${futureMonthCount}</span>` : ''}
          </button>
        </div>
        <div class="calendar-grid" role="grid">
          ${daysHeader.map((h) => html`<div class="calendar-day-header" role="columnheader"><span class="day-full">${h.full}</span><span class="day-short">${h.short}</span></div>`)}
          ${cells}
        </div>
      </div>`;
  };

  const renderDashboard = () => {
    const todayRef = new Date();
    const isViewingCurrentMonth = todayRef.getFullYear() === calYear && todayRef.getMonth() === calMonth;
    // Filter active shifts if a calendar date is selected
    const displayedActive = selectedDate
      ? active.filter((s) => dateKey(s.start_at) === selectedDate)
      : active;

    mount(view, html`
      ${state.liveShift ? html`
        <a href="#/live" class="live-banner">
          <span class="live-banner-left">
            <span class="nav-live-dot"></span>
            <span><b>${state.liveShift.checkin_at ? 'On shift' : 'Check-in open'}:</b> ${state.liveShift.title}</span>
          </span>
          <span class="live-banner-cta">Open Live Shift ${raw(icons.chevronRight)}</span>
        </a>` : ''}

      ${state.profile?.is_frozen ? html`
        <div class="frozen-banner" role="alert">
          <strong>🚨 Account in Frozen Mode</strong>
          <p>Your account was placed into Frozen Mode due to a late cancellation (&lt;24h) or reliability penalty. You are temporarily blocked from submitting new shift applications until reviewed by an organiser or administrator.</p>
        </div>` : ''}

      ${state.profile?.cooldown_until && new Date(state.profile.cooldown_until) > new Date() ? html`
        <div class="cooldown-banner" role="alert">
          <strong>⏳ Application Cooldown Active</strong>
          <p>Following a recent shift withdrawal, a temporary cooldown timer is active until <b>${fmtDateTime(state.profile.cooldown_until)}</b>. You will be able to apply for shifts once this cooldown concludes.</p>
        </div>` : ''}

      <!-- TOP SECTION: Financial Summary Cards -->
      <section class="finance-grid" aria-label="Financial Summary">
        <a href="#/history" class="finance-card finance-card-pending">
          <div class="finance-top">
            <span class="finance-title">
              <span class="finance-icon">${raw(icons.hourglass)}</span>
              <span class="finance-label">Pending Payout</span>
            </span>
            <span class="finance-pill">${pendingCount} shift${pendingCount === 1 ? '' : 's'}</span>
          </div>
          <div class="finance-amount">
            <span class="finance-cur">${state.meta.currency || 'RM'}</span>
            <span class="finance-val">${Number(pendingPayout).toLocaleString(undefined, { minimumFractionDigits: Number(pendingPayout) % 1 ? 2 : 0, maximumFractionDigits: 2 })}</span>
          </div>
          <div class="finance-foot">
            <span class="finance-sub">Awaiting disbursement</span>
            <span class="finance-link">History ${raw(icons.chevronRight)}</span>
          </div>
        </a>
        <a href="#/history" class="finance-card finance-card-received">
          <div class="finance-top">
            <span class="finance-title">
              <span class="finance-icon">${raw(icons.checkCircle)}</span>
              <span class="finance-label">Received Payout</span>
            </span>
            <span class="finance-pill">${receivedCount} shift${receivedCount === 1 ? '' : 's'}</span>
          </div>
          <div class="finance-amount">
            <span class="finance-cur">${state.meta.currency || 'RM'}</span>
            <span class="finance-val">${Number(receivedPayout).toLocaleString(undefined, { minimumFractionDigits: Number(receivedPayout) % 1 ? 2 : 0, maximumFractionDigits: 2 })}</span>
          </div>
          <div class="finance-foot">
            <span class="finance-sub">Paid to your account</span>
            <span class="finance-link">History ${raw(icons.chevronRight)}</span>
          </div>
        </a>
      </section>

      ${needsPayDetails ? html`<div class="callout callout-warn pay-callout">${raw(icons.cash)}
        <span>Add your bank or e-wallet details so organisers can pay you. <a href="#/profile">Add payment details</a></span></div>` : ''}

      <!-- MIDDLE SECTION: Upcoming Schedule (Calendar + Shift List) -->
      <section class="schedule-section">
        <div class="schedule-header" style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <h2 style="margin:0;">Upcoming Schedule</h2>
          ${!isViewingCurrentMonth || selectedDate ? html`<button type="button" class="btn btn-ghost btn-sm" data-cal-today>Today</button>` : ''}
        </div>

        ${renderCalendarWidget()}
        ${selectedDate ? html`
          <div class="calendar-filter-bar">
            <span class="calendar-filter-text">
              Showing shifts for <b>${fmtDate(selectedDate)}</b> (${displayedActive.length} found)
            </span>
            <button type="button" class="btn btn-ghost btn-sm" data-reset-filter>Show all dates</button>
          </div>` : html`
          <div class="calendar-filter-bar">
            <span class="calendar-filter-text">Tap any date above to filter shifts</span>
          </div>`}

        ${displayedActive.length ? html`<div class="grid">${displayedActive.map(activeCard)}</div>`
          : selectedDate ? html`<div class="empty">
              <div class="empty-title">No shifts on ${fmtDate(selectedDate)}</div>
              <p>Select another date on the calendar or show all upcoming shifts.</p>
              <button type="button" class="btn btn-ghost" data-reset-filter>Show all dates</button>
            </div>`
          : empty('No confirmed shifts yet', 'Apply for jobs and they will appear here once an organiser approves you.',
            html`<a class="btn btn-primary" href="#/jobs">Find jobs</a>`)}

        ${waiting.length ? html`
          <h3 class="section-title">Waiting for reply</h3>
          <div class="card list">${waiting.map((s) => html`
            <div class="list-row">
              <span class="person-text">
                <b>${s.title}</b>
                <span class="meta-datetime">${fmtRange(s.start_at, s.end_at)}</span>
              </span>
              ${statusChip('pending')}
              <button class="btn btn-ghost btn-sm" data-cancel="${s.id}">Withdraw</button>
            </div>`)}</div>` : ''}
      </section>

      <!-- BOTTOM SECTION: Previous Jobs (Collapsed / Expandable) -->
      <details class="previous-jobs-collapse" id="prev-jobs">
        <summary class="previous-jobs-summary">
          <div class="previous-jobs-left">
            <span>Previous Jobs</span>
            <span class="count">${history.length} completed</span>
          </div>
          <div class="previous-jobs-right">
            <span>${history.length ? 'Tap to view history' : 'No past jobs'}</span>
            <span class="previous-jobs-chevron">${raw(icons.chevronDown)}</span>
          </div>
        </summary>
        <div class="card-flush list">
          ${history.length ? history.map((s) => html`
            <div class="list-row hist-row cursor-pointer" data-hist-modal="${s.id}" title="Tap to view Event Details &amp; Post-Event Page">
              <div class="hist-row-top">
                <div class="person-text" style="min-width:0;flex:1;">
                  <b>${s.title}</b>
                  <span class="meta-datetime">${fmtDate(s.start_at)}</span>
                </div>
                ${s.status !== 'approved' ? statusChip(s.status)
                  : s.earnings ? html`<div class="hist-row-pay"><b>${money(s.earnings.amount)}</b>
                      <small>${s.paid_at ? html`<span class="chip chip-approved">Paid ${fmtDate(s.paid_at)}</span>` : `${s.earnings.hours} h · due ${fmtDate(payDueDate(s).toISOString())}`}</small></div>`
                  : html`<span class="muted small">No check-out</span>`}
              </div>
              <div class="hist-row-meta">
                <span class="muted small">${s.location_name} · <span style="text-decoration:underline;color:var(--accent);">View Details &amp; Proof</span></span>
                <div class="hist-row-right">
                  ${s.earnings?.deduction ? deductionLines(s) : ''}
                  ${s.ratings_disabled ? ''
                    : s.rating_locked ? html`<small class="muted" style="display:inline-flex;align-items:center;gap:4px;">${raw(icons.lock)} Rating locked (&lt;${s.rating_progress?.required || 5} shifts)</small>`
                    : s.score_10 != null ? html`<span class="rating-10-badge">★ ${Number(s.score_10).toFixed(1)}/10</span>`
                    : s.stars != null ? html`<span>${stars(s.stars)}</span>`
                    : s.status === 'approved' ? html`<small class="muted">Not rated yet</small>` : ''}
                </div>
              </div>
            </div>`) : empty('No previous jobs yet', 'Completed shifts will appear here once finished.')}
        </div>
      </details>
    `);

    // Bind calendar handlers
    const prevBtn = $('[data-cal-prev]', view);
    if (prevBtn) prevBtn.onclick = () => {
      calMonth--;
      if (calMonth < 0) { calMonth = 11; calYear--; }
      renderDashboard();
    };
    const nextBtn = $('[data-cal-next]', view);
    if (nextBtn) nextBtn.onclick = () => {
      calMonth++;
      if (calMonth > 11) { calMonth = 0; calYear++; }
      renderDashboard();
    };
    const todayBtn = $('[data-cal-today]', view);
    if (todayBtn) todayBtn.onclick = () => {
      const t = new Date();
      calYear = t.getFullYear();
      calMonth = t.getMonth();
      selectedDate = null;
      renderDashboard();
    };
    for (const b of $$('[data-cal-date]', view)) {
      b.onclick = () => {
        const d = b.dataset.calDate;
        selectedDate = selectedDate === d ? null : d;
        renderDashboard();
      };
    }
    for (const resetBtn of $$('[data-reset-filter]', view)) {
      resetBtn.onclick = () => {
        selectedDate = null;
        renderDashboard();
      };
    }

    for (const b of $$('[data-open-shift]', view)) {
      b.onclick = () => {
        const s = all.find((x) => x.id === Number(b.dataset.openShift));
        if (s) openShiftWorkspace(s);
      };
    }
    for (const row of $$('[data-hist-modal]', view)) {
      row.onclick = () => {
        const s = all.find((x) => x.id === Number(row.dataset.histModal));
        if (s) postEventModal(s);
      };
    }
    bindShiftActions(view, renderDashboard, reload);
  };

  function bindShiftActions(rootEl, onLocalRefresh, onFullReload) {
    for (const b of $$('[data-terms]', rootEl)) {
      b.onclick = () => {
        const s = all.find((x) => x.id === Number(b.dataset.terms));
        const m = modal(html`<h2>${s.title}</h2><h3 class="terms-title">What you'll earn</h3>${payEstimate(s)}
          <h3 class="terms-title">Payment &amp; rules</h3>${termsBlock(s)}`);
        bindPayEstimate(m.el, s);
      };
    }
    for (const b of $$('[data-task]', rootEl)) {
      b.onclick = () => {
        const [sid, tid] = b.dataset.task.split(':').map(Number);
        const s = all.find((x) => x.id === sid);
        taskFlow(s, s.tasks.find((t) => t.id === tid), onFullReload);
      };
    }
    for (const cb of $$('[data-check-task]', rootEl)) {
      cb.onchange = async () => {
        const [sid, tid] = cb.dataset.checkTask.split(':').map(Number);
        try {
          await api(`/api/applications/${sid}/tasks/${tid}`, {
            method: 'POST',
            body: cb.checked ? { note: 'Checked off' } : { undone: true },
          });
          toast(cb.checked ? 'Task completed' : 'Task unchecked');
          onFullReload();
        } catch (err) {
          cb.checked = !cb.checked;
          toast(err.message || 'Could not update task', 'error');
        }
      };
    }
    for (const a of $$('[data-drive-task]', rootEl)) {
      a.onclick = () => {
        const [sid, tid] = a.dataset.driveTask.split(':').map(Number);
        api(`/api/applications/${sid}/tasks/${tid}`, { method: 'POST', body: { note: 'Opened Google Drive link' } })
          .then(() => onFullReload())
          .catch(() => {});
      };
    }
    for (const b of $$('[data-join-briefing]', rootEl)) {
      b.onclick = () => busy(b, async () => {
        const sid = Number(b.dataset.joinBriefing);
        const res = await api(`/api/applications/${sid}/briefing`, { method: 'POST' });
        toast(res.message || 'Briefing attendance verified!');
        onFullReload();
      });
    }
    for (const cb of $$('[data-pre-check]', rootEl)) {
      cb.onchange = async () => {
        const sid = Number(cb.dataset.shiftId);
        const s = all.find((x) => x.id === sid);
        if (!s) return;
        let pre = {};
        try { pre = typeof s.pre_checklist === 'string' ? JSON.parse(s.pre_checklist || '{}') : (s.pre_checklist || {}); } catch { pre = {}; }
        pre[cb.dataset.preCheck] = cb.checked;
        s.pre_checklist = pre;
        await api(`/api/applications/${sid}/checklist`, { method: 'POST', body: { pre_checklist: pre } });
        toast('Pre-event readiness saved');
      };
    }
    for (const cb of $$('[data-shift-check]', rootEl)) {
      cb.onchange = async () => {
        const sid = Number(cb.dataset.shiftId);
        const s = all.find((x) => x.id === sid);
        if (!s) return;
        let items = [];
        try { items = typeof s.checklist_items === 'string' ? JSON.parse(s.checklist_items || '[]') : (s.checklist_items || []); } catch { items = []; }
        const text = cb.dataset.itemText;
        if (cb.checked) {
          if (!items.includes(text)) items.push(text);
        } else {
          items = items.filter((x) => x !== text);
        }
        s.checklist_items = items;
        await api(`/api/applications/${sid}/checklist`, { method: 'POST', body: { checklist_items: items } });
        onLocalRefresh();
      };
    }
    for (const b of $$('[data-log-quantity]', rootEl)) {
      b.onclick = () => {
        const s = all.find((x) => x.id === Number(b.dataset.logQuantity));
        if (s) quantityReportModal(s, onFullReload);
      };
    }
    for (const b of $$('[data-in]', rootEl)) b.onclick = () => proofFlow(all.find((s) => s.id === Number(b.dataset.in)), 'checkin', onFullReload);
    for (const b of $$('[data-out]', rootEl)) {
      b.onclick = () => {
        const s = all.find((x) => x.id === Number(b.dataset.out));
        if (!s) return;
        const shiftEnd = new Date(s.end_at).getTime();
        if (Date.now() < shiftEnd) {
          earlyCheckoutConfirm(s, (reason) => proofFlow(s, 'checkout', onFullReload, reason));
        } else {
          proofFlow(s, 'checkout', onFullReload);
        }
      };
    }
    for (const b of $$('[data-cancel]', rootEl)) {
      b.onclick = () => {
        const s = all.find((x) => x.id === Number(b.dataset.cancel));
        if (s) handleShiftWithdrawal(s, onFullReload);
      };
    }
    for (const b of $$('[data-substitute]', rootEl)) {
      b.onclick = () => {
        const s = all.find((x) => x.id === Number(b.dataset.substitute));
        if (s) substituteModal(s, onFullReload);
      };
    }
  }

  if (liveMode) {
    const liveObj = all.find((s) => s.status === 'approved' && !s.checkout_at
      && now <= checkoutCutoffMs(s.end_at)
      && (s.checkin_at || (new Date(s.start_at).getTime() - opensMs <= now && new Date(s.end_at).getTime() >= now)));
    if (!liveObj) {
      await refreshMe();
      location.replace('#/shifts');
      return;
    }
    let liveTab = liveObj.checkin_at ? 'tasks' : 'overview';
    const renderLivePage = () => {
      const ws = renderShiftWorkspaceContent(liveObj, liveTab);
      mount(view, html`
        <div class="live-cockpit">
          <div class="live-cockpit-top">
            <a href="#/shifts" class="link-btn small" style="display:inline-flex;align-items:center;gap:4px;">${raw(icons.back)} Dashboard</a>
            <span class="live-status-pill">
              <span class="nav-live-dot"></span>
              ${liveObj.checkin_at ? `Checked in ${fmtTime(liveObj.checkin_at)}` : 'Check-in open'}
            </span>
          </div>

          <div class="card live-cockpit-card">
            <div class="card-corner-badges" style="margin-bottom:6px;">
              <span class="job-badge-category">${ws.category}</span>
              <span class="job-badge-batch">${ws.batches > 1 ? (liveObj.batch_label || `Batch ${liveObj.batch_number || 1}`) : '1 Batch'}</span>
              ${liveObj.chosen_roles ? html`<span class="tag">${liveObj.chosen_roles}</span>` : ''}
            </div>
            <h1 style="margin:0 0 8px;font-size:1.3rem;">${liveObj.title}</h1>
            <div class="meta" style="margin:0 0 12px;gap:4px;">
              <span class="meta-datetime">${raw(icons.clock)} ${fmtRange(liveObj.start_at, liveObj.end_at)}</span>
              <span class="call-time-badge">${raw(icons.clock)} Call Time: ${fmtTime(ws.callTime)} (${ws.callMin} mins prior · unpaid)</span>
              <span>${raw(icons.pin)} ${liveObj.location_name} · <a href="https://www.google.com/maps/dir/?api=1&destination=${liveObj.lat},${liveObj.lng}" target="_blank" rel="noopener">Directions</a></span>
              <span>${raw(icons.cash)} Expected Payout: <b>${money(expectedPay(liveObj))}</b></span>
            </div>
            <div class="shift-action">${ws.action}</div>
          </div>

          ${ws.body}
        </div>
      `);
      for (const t of $$('[data-ws-tab]', view)) {
        t.onclick = () => { liveTab = t.dataset.wsTab; renderLivePage(); };
      }
      bindShiftActions(view, renderLivePage, reload);
    };
    renderLivePage();
    return;
  }

  renderDashboard();
}

/** 3-tier withdrawal enforcement: >48h (24h cooldown), 24-48h (48h cooldown), <24h (freeze + penalty) */
async function handleShiftWithdrawal(s, reload) {
  if (s.status === 'pending' || s.status === 'waitlisted') {
    if (!(await confirmDialog('Withdraw your application for this position?', 'Withdraw', true))) return;
    const res = await api(`/api/applications/${s.id}/cancel`, { method: 'POST' });
    toast(res.message || 'Application withdrawn.');
    reload();
    return;
  }

  const hoursUntil = (new Date(s.start_at).getTime() - Date.now()) / 36e5;

  if (hoursUntil < 24) {
    const m = modal(html`
      <h2>⚠️ Late Withdrawal Request (&lt;24h Notice)</h2>
      <div class="callout callout-warn" style="margin: 12px 0;">
        <strong>Strict Policy Alert:</strong> Withdrawing less than 24 hours prior to shift commencement causes severe disruption.
        Submitting this cancellation will automatically place your account into <strong>Frozen Mode</strong> (blocking you from applying for future jobs) and record a reliability penalty.
      </div>
      <form id="late-withdraw-form" class="form">
        <label class="field">
          <span class="label">Emergency Reason *</span>
          <textarea name="reason" rows="3" required placeholder="Please explain the emergency or reason..."></textarea>
        </label>
        <div class="form-actions" style="margin-top: 16px;">
          <button type="button" class="btn btn-ghost" id="cancel-withdraw">Keep my shift</button>
          <button type="submit" class="btn btn-danger">Submit Request &amp; Freeze Account</button>
        </div>
      </form>
    `);

    $('#cancel-withdraw', m.el).onclick = () => m.close();
    $('#late-withdraw-form', m.el).onsubmit = (ev) => {
      ev.preventDefault();
      const reason = ev.target.elements.reason.value.trim();
      if (!reason) return toast('Please enter a reason.', 'error');
      busy(ev.submitter, async () => {
        const res = await api(`/api/applications/${s.id}/cancel`, { method: 'POST', body: { reason } });
        m.close();
        await refreshMe();
        toast(res.message || 'Late withdrawal submitted. Account placed in Frozen Mode.', 'warn');
        reload();
      });
    };
    return;
  }

  if (hoursUntil <= 48) {
    const confirmed = await confirmDialog(
      'Notice: Withdrawing between 24 and 48 hours prior to shift will apply a mandatory 48-Hour Application Cooldown timer to your account during which you cannot apply for new shifts. Do you want to proceed?',
      'Yes, withdraw with 48h cooldown',
      true
    );
    if (!confirmed) return;
    const res = await api(`/api/applications/${s.id}/cancel`, { method: 'POST' });
    await refreshMe();
    toast(res.message || 'Shift withdrawn. 48-hour cooldown applied.');
    reload();
    return;
  }

  const confirmed = await confirmDialog(
    'Notice: Withdrawing more than 48 hours prior to shift will apply a 24-Hour Application Cooldown timer to your account during which you cannot apply for new shifts. Do you want to proceed?',
    'Yes, withdraw with 24h cooldown',
    true
  );
  if (!confirmed) return;
  const res = await api(`/api/applications/${s.id}/cancel`, { method: 'POST' });
  await refreshMe();
  toast(res.message || 'Shift withdrawn. 24-hour cooldown applied.');
  reload();
}

/** Peer Replacement / Substitute flow */
function substituteModal(s, reload) {
  const m = modal(html`
    <h2>🔄 Find Replacement / Substitute Crew</h2>
    <p class="muted">Nominate another registered crew member to take over your approved shift for <b>${s.title}</b>.</p>
    <div class="callout" style="margin: 12px 0;">
      The nominated crew member will be vetted by the organiser. If approved, your shift slot will transfer directly to them and you will avoid withdrawal penalties.
    </div>
    <form id="sub-form" class="form">
      <label class="field">
        <span class="label">Candidate Email or Registered Name *</span>
        <input name="candidate" required placeholder="e.g. colleague@demo.test or registered full name">
      </label>
      <label class="field">
        <span class="label">Note to Organiser (optional)</span>
        <input name="note" placeholder="e.g. Briefed on shift details and ready to attend">
      </label>
      <div class="form-actions" style="margin-top: 16px;">
        <button type="button" class="btn btn-ghost" id="sub-close">Cancel</button>
        <button type="submit" class="btn btn-primary">Nominate Replacement</button>
      </div>
    </form>
  `);

  $('#sub-close', m.el).onclick = () => m.close();
  $('#sub-form', m.el).onsubmit = (ev) => {
    ev.preventDefault();
    const candidate = ev.target.elements.candidate.value.trim();
    const note = ev.target.elements.note.value.trim();
    if (!candidate) return toast('Please enter a candidate email or name.', 'error');
    busy(ev.submitter, async () => {
      const res = await api(`/api/applications/${s.id}/substitute`, { method: 'POST', body: { candidate, note } });
      m.close();
      toast(res.message || 'Substitute nominated! Awaiting organiser review.');
      reload();
    });
  };
}

/** Check if current client is mobile device or simulation */
export function isMobileDevice() {
  if (sessionStorage.getItem('dev_simulate_mobile') === '1') return true;
  const ua = navigator.userAgent || '';
  const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const isTouchScreen = navigator.maxTouchPoints > 1 && window.innerWidth <= 1024;
  const isSmallScreen = window.innerWidth <= 500;
  return isMobileUA || isTouchScreen || isSmallScreen;
}

function showMobileBlockModal(onDevSimulate) {
  const m = modal(html`
    <div class="mobile-block-card">
      <div class="mobile-block-icon">📱</div>
      <h3>Please use this on your phone</h3>
      <p>Attendance verification, live geofence tracking, and selfie capture require an active mobile device.</p>
      <div class="row" style="margin-top: 14px; gap: 8px;">
        <button type="button" class="btn btn-ghost" id="mob-close">Close</button>
        <button type="button" class="btn btn-primary" id="mob-sim">🛠️ (Dev: Simulate Mobile)</button>
      </div>
    </div>
  `);
  $('#mob-close', m.el).onclick = () => m.close();
  $('#mob-sim', m.el).onclick = () => {
    sessionStorage.setItem('dev_simulate_mobile', '1');
    m.close();
    onDevSimulate();
  };
}

/** Early check-out confirmation warning modal */
function earlyCheckoutConfirm(s, onProceed) {
  const m = modal(html`
    <h2>⚠️ Early Check-Out Warning</h2>
    <div class="callout callout-warn" style="margin: 12px 0;">
      <strong>Are you sure you want to checkout early?</strong><br>
      The official scheduled shift ends at <b>${fmtTime(s.end_at)}</b> (${fmtDate(s.end_at)}). Checking out ahead of schedule is logged for the organiser and may result in pay deductions or ranking impact unless approved.
    </div>
    <form id="early-checkout-form" class="form">
      <label class="field">
        <span class="label">Reason for Early Departure *</span>
        <textarea name="reason" rows="3" required placeholder="e.g. Event concluded early by organiser PIC, urgent emergency..."></textarea>
      </label>
      <div class="form-actions" style="margin-top: 16px;">
        <button type="button" class="btn btn-ghost" id="cancel-early">Stay on Shift</button>
        <button type="submit" class="btn btn-danger">Proceed to Early Checkout</button>
      </div>
    </form>
  `);
  $('#cancel-early', m.el).onclick = () => m.close();
  $('#early-checkout-form', m.el).onsubmit = (ev) => {
    ev.preventDefault();
    const reason = ev.target.elements.reason.value.trim();
    if (!reason) return toast('Please specify a reason for leaving early.', 'error');
    m.close();
    onProceed(reason);
  };
}

/** Quantity Reporting Modal for Crew */
function quantityReportModal(s, reload) {
  let rawTargets = [];
  try { rawTargets = typeof s.quantity_targets === 'string' ? JSON.parse(s.quantity_targets || '[]') : (s.quantity_targets || []); } catch { rawTargets = []; }
  if (!rawTargets.length) rawTargets = ['Flyers Distributed', 'Samples Given', 'Customer Inquiries'];
  const targets = rawTargets.map((t) => (typeof t === 'string'
    ? { name: t, target: null }
    : { name: t?.label || t?.name || t?.title || 'Item', target: t?.target ? Number(t.target) : null }));
  const myQtys = s.my_quantities || {};

  const m = modal(html`
    <h2>Log Quantity</h2>
    <p class="muted">Add to your shift tally for <b>${s.title}</b>.</p>
    <form id="qty-form" class="form">
      <label class="field">
        <span class="label">Item / Task Category *</span>
        <select name="item_name" required>
          ${targets.map((t) => {
            const cur = myQtys[t.name] || 0;
            return html`<option value="${t.name}">${t.name} (Current: ${cur}${t.target ? ` / ${t.target}` : ''})</option>`;
          })}
        </select>
      </label>
      <label class="field">
        <span class="label">Add to Count (+) *</span>
        <div class="quantity-input-row">
          <input name="count" type="number" min="1" step="1" required value="10" style="font-size: 1.1rem; font-weight: 700;">
          <div class="row" style="gap: 4px;">
            <button type="button" class="btn btn-ghost btn-sm" data-add-q="1">+1</button>
            <button type="button" class="btn btn-ghost btn-sm" data-add-q="5">+5</button>
            <button type="button" class="btn btn-ghost btn-sm" data-add-q="10">+10</button>
            <button type="button" class="btn btn-ghost btn-sm" data-add-q="50">+50</button>
          </div>
        </div>
      </label>
      <div id="qty-preview-box" style="padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:var(--surface-2);font-size:.88rem;"></div>
      <label class="field">
        <span class="label">Note / Location details <small class="muted">(optional)</small></span>
        <input name="note" placeholder="e.g. Batch near Main Entrance, 2:30 PM">
      </label>
      <div class="form-actions" style="margin-top: 16px;">
        <button type="button" class="btn btn-ghost" id="qty-close">Cancel</button>
        <button type="submit" class="btn btn-primary" id="qty-submit-btn">+ Add 10</button>
      </div>
      ${(s.quantity_logs || []).length ? html`
        <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line);">
          <span class="small muted" style="display:block;margin-bottom:6px;">Recent entries (tap Undo if you made a typo):</span>
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${(s.quantity_logs || []).slice(0, 3).map((l) => html`
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border:1px solid var(--line);border-radius:8px;font-size:.84rem;">
                <span><b>+${l.count}</b> ${l.item_name} <small class="muted">(${fmtTime(l.created_at)})</small></span>
                <button type="button" class="btn btn-ghost btn-sm" data-undo-qty="${l.id}">Undo</button>
              </div>`)}
          </div>
        </div>` : ''}
    </form>
  `);

  $('#qty-close', m.el).onclick = () => m.close();
  for (const ub of $$('[data-undo-qty]', m.el)) {
    ub.onclick = () => busy(ub, async () => {
      await api(`/api/applications/${s.id}/quantities/${ub.dataset.undoQty}`, { method: 'DELETE' });
      m.close();
      toast('Entry removed.');
      reload();
    });
  }
  const selIn = $('select[name=item_name]', m.el);
  const countIn = $('input[name=count]', m.el);
  const previewBox = $('#qty-preview-box', m.el);
  const submitBtn = $('#qty-submit-btn', m.el);

  const updatePreview = () => {
    const selectedName = selIn.value;
    const tObj = targets.find((t) => t.name === selectedName);
    const cur = Number(myQtys[selectedName] || 0);
    const add = Math.max(0, Number(countIn.value) || 0);
    const nextTotal = cur + add;
    const capHtml = tObj?.target ? ` <span class="muted">/ ${tObj.target}</span>` : '';
    previewBox.innerHTML = `Current: <b>${cur}</b> &nbsp;+&nbsp; Adding: <b>${add}</b> &nbsp;→&nbsp; New Total: <b style="color:var(--brand);">${nextTotal}</b>${capHtml}`;
    submitBtn.textContent = `+ Add ${add} (Total: ${nextTotal})`;
  };
  updatePreview();

  selIn.onchange = updatePreview;
  countIn.oninput = updatePreview;
  for (const b of $$('[data-add-q]', m.el)) {
    b.onclick = () => {
      const cur = Number(countIn.value) || 0;
      countIn.value = cur + Number(b.dataset.addQ);
      updatePreview();
    };
  }

  $('#qty-form', m.el).onsubmit = (ev) => {
    ev.preventDefault();
    const item_name = ev.target.elements.item_name.value;
    const count = Number(ev.target.elements.count.value);
    const note = ev.target.elements.note.value.trim();
    if (!count || count <= 0) return toast('Please enter a valid positive count.', 'error');
    busy(ev.submitter, async () => {
      const res = await api(`/api/applications/${s.id}/quantity`, {
        method: 'POST', body: { item_name, count, note },
      });
      m.close();
      toast(res.message || 'Quantity logged successfully!');
      reload();
    });
  };
}

/** Post-Event & Completed Job View Modal */
function postEventModal(s) {
  let activeTab = 'details';

  const renderContent = () => {
    let checklistDefs = [];
    try { checklistDefs = typeof s.checklists === 'string' ? JSON.parse(s.checklists || '[]') : (s.checklists || []); } catch { checklistDefs = []; }
    let completedChecklist = [];
    try { completedChecklist = typeof s.checklist_items === 'string' ? JSON.parse(s.checklist_items || '[]') : (s.checklist_items || []); } catch { completedChecklist = []; }
    const myQtys = s.my_quantities || {};

    let deductionRules = [];
    try { deductionRules = JSON.parse(s.deduction_rules || '[]'); } catch { deductionRules = []; }

    const isPaid = !!s.paid_at;
    const dueDate = payDueDate(s);

    const detailsTab = html`
      <div class="event-modal-details">
        <h3>${s.title}</h3>
        <p class="muted">${s.organiser} · ${s.category || 'Event'}</p>
        <div class="meta" style="margin: 12px 0;">
          <span class="meta-datetime">${raw(icons.clock)} ${fmtRange(s.start_at, s.end_at)}</span>
          <span>${raw(icons.pin)} ${s.location_name} · <a href="https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}" target="_blank" rel="noopener">Google Maps</a></span>
          <span>${raw(icons.cash)} Agreed Rate: <b>${money(s.pay)}</b>/${s.pay_unit}</span>
          ${s.outfit_head_to_toe || s.dress_code ? html`<span>${raw(icons.shirt)} Attire: ${s.outfit_head_to_toe || s.dress_code}</span>` : ''}
        </div>
        ${s.description ? html`<div class="form-section"><h4>Job Description</h4><p style="font-size:.9rem;line-height:1.4;">${s.description}</p></div>` : ''}
        <div class="form-section">
          <h4>Event Rules &amp; Penalties</h4>
          <ul class="clean-list small" style="display:flex;flex-direction:column;gap:4px;">
            ${deductionRules.map((r) => html`<li>• <b>${r.label}</b>: -${money(r.amount)}${r.per_min ? ` per ${r.per_min}m` : ''}</li>`)}
          </ul>
        </div>
      </div>
    `;

    const postTab = html`
      <div class="post-event-page">
        <!-- Attendance Verification Proof -->
        <div class="timeline-card">
          <span class="timeline-date-badge">✓ Attendance Proof Verified</span>
          <div class="row-between small" style="margin-top: 4px;">
            <span>Check-in: <b>${s.checkin_at ? fmtDateTime(s.checkin_at) : 'N/A'}</b></span>
            <span>Check-out: <b>${s.checkout_at ? fmtDateTime(s.checkout_at) : 'N/A'}</b></span>
          </div>
          ${s.early_checkout_reason ? html`
            <div class="callout callout-warn small" style="margin-top: 8px;">
              <strong>Early Checkout Reason:</strong> "${s.early_checkout_reason}"
            </div>` : ''}
          <div class="row" style="gap: 12px; margin-top: 8px;">
            ${s.checkin_photo ? html`<button type="button" class="kyc-img-btn" data-img-preview="${s.checkin_photo}" data-img-title="Attendance Check-in Selfie - ${s.title}" style="width:72px;height:72px;"><img src="${s.checkin_photo}" style="width:72px;height:72px;object-fit:cover;border-radius:10px;border:1px solid var(--line);"><span class="kyc-img-hint" style="font-size:0.6rem;padding:2px 4px;">In</span></button>` : ''}
            ${s.checkout_photo ? html`<button type="button" class="kyc-img-btn" data-img-preview="${s.checkout_photo}" data-img-title="Attendance Check-out Selfie - ${s.title}" style="width:72px;height:72px;"><img src="${s.checkout_photo}" style="width:72px;height:72px;object-fit:cover;border-radius:10px;border:1px solid var(--line);"><span class="kyc-img-hint" style="font-size:0.6rem;padding:2px 4px;">Out</span></button>` : ''}
          </div>
        </div>

        <!-- Payment Timeline -->
        <div class="timeline-card">
          <div class="row-between">
            <span style="font-size:.82rem;font-weight:700;text-transform:uppercase;color:var(--muted);">Expected Payment</span>
            ${isPaid ? html`<span class="chip chip-approved">Paid</span>` : html`<span class="chip chip-pending">Pending</span>`}
          </div>
          <div style="font-size: 1.4rem; font-weight: 800; color: var(--brand); margin: 4px 0;">
            ${s.earnings ? money(s.earnings.amount) : money(expectedPay(s))}
          </div>
          <div class="small muted">
            ${isPaid ? `Disbursed to your account on ${fmtDate(s.paid_at)}.`
              : `Disbursement scheduled by ${fmtDate(dueDate.toISOString())} (standard net terms).`}
          </div>
          ${s.earnings?.deduction ? html`
            <div class="callout callout-warn small" style="margin-top: 8px;">
              <strong>Deductions: −${money(s.earnings.deduction)}</strong>
              ${s.earnings.deduction_reason ? html`<p style="margin:2px 0 0;">${s.earnings.deduction_reason}</p>` : ''}
            </div>` : ''}
        </div>

        <!-- Checklists & Quantities Summary -->
        <div class="timeline-card">
          <span style="font-size:.82rem;font-weight:700;text-transform:uppercase;color:var(--muted);">Completed Checklists &amp; Quantities</span>
          <div class="small" style="margin-top: 6px;">
            <b>Tasks Completed:</b> ${completedChecklist.length} / ${checklistDefs.length}
          </div>
          ${Object.keys(myQtys).length ? html`
            <div class="quantity-tally-list" style="margin-top: 8px;">
              ${Object.entries(myQtys).map(([k, v]) => html`<div class="quantity-tally-chip"><span>${k}:</span><b>${v}</b></div>`)}
            </div>` : ''}
        </div>

        <!-- Organiser Feedback / Rating -->
        ${s.ratings_disabled ? '' : s.rating_locked ? html`
          <div class="timeline-card">
            <span style="font-size:.82rem;font-weight:700;text-transform:uppercase;color:var(--muted);">Organiser Review</span>
            <div class="rating-locked-banner" style="margin: 6px 0; padding: 10px 12px;">
              <span class="rating-locked-icon">${raw(icons.lock)}</span>
              <span class="small muted">Rating score unlocks after completing at least ${s.rating_progress?.required || 5} shifts.</span>
            </div>
          </div>`
          : s.score_10 != null || s.stars != null ? html`
          <div class="timeline-card">
            <span style="font-size:.82rem;font-weight:700;text-transform:uppercase;color:var(--muted);">Organiser Review</span>
            <div style="margin: 6px 0; display:flex; align-items:center; gap:8px;">
              <span class="rating-10-badge" style="font-size:1.05rem;padding:4px 10px;">★ ${(s.score_10 != null ? Number(s.score_10) : s.stars * 2).toFixed(1)} / 10.0</span>
              ${stars(s.stars || (s.score_10 ? s.score_10 / 2 : 3))}
            </div>
            ${s.strengths ? html`
              <div class="card-tags" style="margin:6px 0;">
                ${(Array.isArray(s.strengths) ? s.strengths : JSON.parse(s.strengths || '[]')).map((st) => html`<span class="tag tag-hit">★ ${st}</span>`)}
              </div>` : ''}
            ${s.rating_comment ? html`<p style="font-style:italic;font-size:.88rem;margin:6px 0 0;">“${s.rating_comment}”</p>` : ''}
          </div>` : html`
          <div class="timeline-card">
            <span class="small muted">Organiser has not submitted a rating for this shift yet.</span>
          </div>`}
      </div>
    `;

    return html`
      <h2>${s.title}</h2>
      <div class="post-event-toggle">
        <button type="button" class="post-event-tab ${activeTab === 'details' ? 'active' : ''}" data-tab="details">Event Details</button>
        <button type="button" class="post-event-tab ${activeTab === 'post' ? 'active' : ''}" data-tab="post">Post-Event Page</button>
      </div>
      <div id="modal-tab-body">
        ${activeTab === 'details' ? detailsTab : postTab}
      </div>
    `;
  };

  const m = modal(renderContent(), { wide: true });

  const bindTabs = () => {
    for (const b of $$('.post-event-tab', m.el)) {
      b.onclick = () => {
        activeTab = b.dataset.tab;
        mount(m.el, renderContent());
        bindTabs();
      };
    }
    for (const b of $$('[data-img-preview]', m.el)) {
      b.onclick = (e) => {
        e.stopPropagation();
        imageLightbox(b.dataset.imgPreview, b.dataset.imgTitle);
      };
    }
  };
  bindTabs();
}

/** Photo task with Tap-to-Highlight Markers Tool & Mobile Check */
function taskFlow(s, t, onDone) {
  if (!isMobileDevice()) {
    return showMobileBlockModal(() => taskFlow(s, t, onDone));
  }
  let photo = null;
  let fix = null;
  let markers = [];

  const m = modal(html`
    <h2>${t.title}</h2>
    <p class="muted">${t.instructions || 'Capture high-resolution photo for the organiser and highlight key points.'}</p>
    <p class="small ${taskDueAt(t, s) && taskDueAt(t, s) < new Date() && !t.submission ? 'warn' : 'muted'}">${raw(icons.clock)} ${taskDueLabel(t, s)}</p>

    <div id="task-drop-container">
      <label class="photo-drop" id="task-drop">
        <input type="file" accept="image/*" capture="environment" id="task-in" hidden>
        <span class="photo-ph">${raw(icons.camera)}<b>High-Res Photo Capture</b><small>Tap to open native camera</small></span>
      </label>
    </div>

    <label class="field task-note" style="margin-top: 10px;">
      <span class="label">Note <small class="muted">(optional)</small></span>
      <input name="note" maxlength="300" placeholder="e.g. Booth B, front counter display">
    </label>
    <button class="btn btn-primary btn-lg btn-block" id="task-send" disabled>Send to organiser</button>
  `, { wide: true });

  const send = $('#task-send', m.el);

  const renderInteractivePreview = () => {
    mount($('#task-drop-container', m.el), html`
      <div class="marker-interactive-wrap" id="marker-wrap">
        <img src="${photo}" alt="Task photo" id="task-img">
        ${markers.map((mk) => html`
          <span class="tap-highlight-pin" style="left:${mk.xPct}%;top:${mk.yPct}%;" data-pin-idx="${mk.num}" title="Tap to remove marker">${mk.num}</span>`)}
      </div>
      <div class="marker-hint-bar">
        <span>📍 Tap photo to mark/highlight · Tap marker to remove (${markers.length} pinned)</span>
        <label class="btn btn-ghost btn-sm" style="cursor:pointer;padding:2px 8px;">
          <input type="file" accept="image/*" capture="environment" id="task-in" hidden> Retake
        </label>
      </div>
    `);

    const wrap = $('#marker-wrap', m.el);
    const img = $('#task-img', m.el);
    if (wrap && img) {
      wrap.onclick = (ev) => {
        if (ev.target.classList.contains('tap-highlight-pin')) {
          const num = Number(ev.target.dataset.pinIdx);
          markers = markers.filter((x) => x.num !== num).map((x, i) => ({ ...x, num: i + 1 }));
          renderInteractivePreview();
          return;
        }
        const rect = img.getBoundingClientRect();
        if (ev.clientX < rect.left || ev.clientX > rect.right || ev.clientY < rect.top || ev.clientY > rect.bottom) return;
        const xPct = Math.round(((ev.clientX - rect.left) / rect.width) * 100);
        const yPct = Math.round(((ev.clientY - rect.top) / rect.height) * 100);
        markers.push({ xPct, yPct, num: markers.length + 1 });
        renderInteractivePreview();
      };
    }
  };

  m.el.addEventListener('change', async (ev) => {
    if (ev.target.id !== 'task-in') return;
    const file = ev.target.files[0];
    if (!file) return;
    try {
      photo = await compressImage(file, 1600, 0.88);
      markers = [];
      renderInteractivePreview();
      send.disabled = false;
    } catch (err) { toast(err.message, 'error'); }
  });

  getPosition().then((p) => { fix = p; }).catch(() => {});

  send.onclick = () => busy(send, async () => {
    await api(`/api/applications/${s.id}/tasks/${t.id}`, {
      method: 'POST',
      body: {
        photo,
        note: $('input[name=note]', m.el).value,
        highlight_markers: JSON.stringify(markers),
        lat: fix?.lat ?? null,
        lng: fix?.lng ?? null,
      },
    });
    m.close();
    toast('Photo sent to the organiser with markers!');
    onDone();
  });
}

/** Selfie + GPS proof for check-in or check-out with Guided Frame & Live GPS Dot */
function proofFlow(s, kind, onDone, earlyReason) {
  if (!isMobileDevice()) {
    return showMobileBlockModal(() => proofFlow(s, kind, onDone, earlyReason));
  }
  const isIn = kind === 'checkin';
  let photo = null, fix = null, map = null, liveDot = null, circle = null, watchId = null;
  const opensMs = (state.meta?.checkinOpensMin || 30) * 6e4;
  const opens = new Date(s.start_at).getTime() - opensMs;
  const inWindow = isIn ? Date.now() >= opens : true;

  const m = modal(html`
    <h2>${isIn ? 'On-Site Attendance Check-in' : 'Shift Check-out'} · ${s.title}</h2>
    <p class="muted">${isIn ? 'Position yourself within the geofenced perimeter of the venue to unlock the attendance camera.'
      : 'Verify your departure selfie and GPS location before leaving site.'}</p>

    <!-- Live GPS Tracking Section -->
    <div class="live-gps-container">
      <div id="live-gps-status" class="live-gps-status locked">
        <span class="gps-status-icon">📍</span>
        <span id="gps-status-text">Acquiring live GPS satellite lock…</span>
      </div>
      <div id="gps-map" class="map map-sm" style="height: 190px; border-radius: 12px; margin: 4px 0;"></div>
      <div class="row-between small muted">
        <span>Required geofence radius: <b>${s.radius_m}m</b> (${s.venue_type || 'standard'})</span>
        <button type="button" class="btn btn-ghost btn-sm" id="gps-refresh">Refresh GPS</button>
      </div>
    </div>

    <!-- Camera / Guided Selfie Frame -->
    <div id="camera-section" style="${isIn ? 'opacity: 0.55;' : ''}" ${isIn ? `data-lock-reason="${!inWindow ? 'Check-in is not open yet.' : 'Waiting for GPS location inside the venue.'}"` : ''}>
      <div class="selfie-frame-wrap" id="selfie-frame-wrap">
        <label id="photo-drop" style="width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; cursor: pointer;">
          <input type="file" accept="image/*" capture="user" id="photo-in" hidden>
          <span class="photo-ph">${raw(icons.camera)}<b style="color:#fff;margin-top:6px;">Take Attendance Selfie</b><small style="color:rgba(255,255,255,0.75);">Tap to open front camera</small></span>
        </label>
        <div class="selfie-guide-overlay">
          <svg class="selfie-guide-svg" viewBox="0 0 200 240" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="6 4">
            <ellipse cx="100" cy="85" rx="55" ry="70" />
            <line x1="60" y1="80" x2="140" y2="80" stroke-width="1.5" stroke-dasharray="2 2" />
            <path d="M 20 230 C 20 180, 50 165, 100 165 C 150 165, 180 180, 180 230" />
          </svg>
          <span class="selfie-guide-text">Align Head &amp; Shoulders in Frame</span>
        </div>
      </div>

      <div class="selfie-reference-card">
        <div class="ref-thumb">
          <span class="passport-icon">👤</span>
          <span>Sample</span>
        </div>
        <div class="ref-tips">
          <strong>Selfie Quality Guidelines:</strong>
          <ul>
            <li>Align head and shoulders within the guide frame</li>
            <li>Wear required shift attire (${s.outfit_head_to_toe || s.dress_code || 'event uniform'})</li>
            <li>Ensure bright lighting and face clearly visible</li>
          </ul>
        </div>
      </div>
    </div>

    ${earlyReason ? html`
      <div class="callout callout-warn small" style="margin-bottom: 10px;">
        <strong>Early Departure Reason:</strong> "${earlyReason}"
      </div>` : ''}

    <button class="btn btn-primary btn-lg btn-block" id="submit" disabled>${isIn ? 'Confirm Check In' : 'Confirm Check Out'}</button>
  `, {
    wide: true,
    onClose: () => {
      if (watchId != null && navigator.geolocation?.clearWatch) {
        navigator.geolocation.clearWatch(watchId);
      }
    }
  });

  const submit = $('#submit', m.el);
  const statusEl = $('#live-gps-status', m.el);
  const statusText = $('#gps-status-text', m.el);
  const cameraSec = $('#camera-section', m.el);

  // Setup zoomed Leaflet map
  const mapEl = $('#gps-map', m.el);
  map = baseMap(mapEl, { lat: s.lat, lng: s.lng, zoom: 18 });
  circle = L.circle([s.lat, s.lng], {
    radius: s.radius_m,
    color: '#10b981',
    weight: 2,
    fillColor: '#10b981',
    fillOpacity: 0.15,
  }).addTo(map);
  L.marker([s.lat, s.lng]).addTo(map).bindTooltip(s.location_name);

  const dotIcon = L.divIcon({
    className: 'live-gps-dot-container',
    html: '<span class="gps-live-dot"></span>',
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });

  const checkReady = () => {
    const inside = fix && fix.distance <= s.radius_m + Math.min(fix.accuracy, 100);
    const okGPS = isIn ? (inside && inWindow) : true;
    submit.disabled = !(photo && fix && okGPS);
  };

  const updateLocation = (p) => {
    const distance = distanceMeters(p.lat, p.lng, s.lat, s.lng);
    fix = { ...p, distance };
    const inside = distance <= s.radius_m + Math.min(p.accuracy, 100);

    if (!liveDot) {
      liveDot = L.marker([p.lat, p.lng], { icon: dotIcon }).addTo(map);
      liveDot.bindTooltip('You (Live GPS)');
    } else {
      liveDot.setLatLng([p.lat, p.lng]);
    }

    if (isIn) {
      if (!inWindow) {
        statusEl.className = 'live-gps-status locked';
        statusText.innerHTML = `<b>Step 1 of 2 (Time):</b> Check-in opens ${relTime(new Date(opens).toISOString())}.`;
        cameraSec.style.opacity = '0.55';
        cameraSec.dataset.lockReason = `Check-in opens ${relTime(new Date(opens).toISOString())}.`;
      } else if (!inside) {
        statusEl.className = 'live-gps-status locked';
        statusText.innerHTML = `<b>Step 1 of 2 (GPS):</b> You are <b>${fmtDistance(distance)}</b> away. Move within ${s.radius_m}m of ${s.location_name} to unlock Step 2.`;
        cameraSec.style.opacity = '0.55';
        cameraSec.dataset.lockReason = `Move closer to ${s.location_name} (you are ${fmtDistance(distance)} away, need within ${s.radius_m}m).`;
      } else {
        statusEl.className = 'live-gps-status unlocked';
        statusText.innerHTML = `<b>✓ Step 1 Done (Inside Venue):</b> ${fmtDistance(distance)} from site. <b>Step 2:</b> Take your selfie below!`;
        cameraSec.style.opacity = '1';
        delete cameraSec.dataset.lockReason;
      }
    } else {
      statusEl.className = `live-gps-status ${inside ? 'unlocked' : 'locked'}`;
      statusText.innerHTML = inside
        ? `<b>✓ At Venue:</b> ${fmtDistance(distance)} from site (±${Math.round(p.accuracy)}m).`
        : `<b>Notice:</b> You are ${fmtDistance(distance)} away from site. Checkout will record off-site position.`;
      cameraSec.style.opacity = '1';
      delete cameraSec.dataset.lockReason;
    }

    checkReady();
  };

  const bindSelfieInput = () => {
    const photoIn = $('#photo-in', m.el);
    const photoDrop = $('#photo-drop', m.el);
    if (photoDrop) {
      photoDrop.onclick = (ev) => {
        if (cameraSec.dataset.lockReason) {
          ev.preventDefault();
          toast(cameraSec.dataset.lockReason, 'error');
        }
      };
    }
    if (!photoIn) return;
    photoIn.onchange = async (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      try {
        photo = await compressImage(file, 900, 0.85);
        mount($('#selfie-frame-wrap', m.el), html`
          <img src="${photo}" alt="Your selfie">
          <div class="selfie-guide-overlay">
            <svg class="selfie-guide-svg" viewBox="0 0 200 240" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="6 4">
              <ellipse cx="100" cy="85" rx="55" ry="70" />
              <line x1="60" y1="80" x2="140" y2="80" stroke-width="1.5" stroke-dasharray="2 2" />
              <path d="M 20 230 C 20 180, 50 165, 100 165 C 150 165, 180 180, 180 230" />
            </svg>
            <span class="selfie-guide-text">✓ Framing Captured</span>
          </div>
          <label style="position:absolute;bottom:10px;right:10px;background:rgba(0,0,0,0.7);color:#fff;padding:4px 10px;border-radius:6px;cursor:pointer;font-size:0.75rem;z-index:10;">
            <input type="file" accept="image/*" capture="user" id="photo-in" hidden> Retake
          </label>
        `);
        bindSelfieInput();
      } catch (err) { toast(err.message, 'error'); }
      checkReady();
    };
  };
  bindSelfieInput();

  const showGpsError = (e) => {
    statusEl.className = 'live-gps-status locked';
    statusText.innerHTML = gpsErrorGuideHtml(e);
  };

  if (navigator.geolocation?.watchPosition) {
    watchId = navigator.geolocation.watchPosition(
      (pos) => updateLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      () => {
        getPosition().then(updateLocation).catch(showGpsError);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  } else {
    getPosition().then(updateLocation).catch(showGpsError);
  }

  $('#gps-refresh', m.el).onclick = () => {
    statusText.textContent = 'Refreshing GPS location...';
    getPosition().then(updateLocation).catch((e) => {
      showGpsError(e);
      toast(e.message, 'error');
    });
  };

  submit.onclick = () => busy(submit, async () => {
    if (watchId != null && navigator.geolocation?.clearWatch) {
      navigator.geolocation.clearWatch(watchId);
    }
    const res = await api(`/api/applications/${s.id}/${kind}`, {
      method: 'POST',
      body: {
        lat: fix.lat,
        lng: fix.lng,
        accuracy: fix.accuracy,
        photo,
        early_checkout_reason: earlyReason || null,
      },
    });
    m.close();
    toast(isIn ? 'Checked in. Have a great shift!' : res.outside ? 'Checked out (outside geofence — organiser notified).' : 'Checked out. Thanks for your work!');
    onDone();
  });
}

// ---------------------------------------------------------------- rank

async function rank(view, prefetched) {
  if (!state.stats) await refreshMe();
  const { feedback } = prefetched || await cachedApi('/api/my/shifts', (fresh) => rank(view, fresh));
  const st = state.stats;
  const r = st.rank;
  const ranks = state.meta.ranks;
  const nextDef = r.next && ranks.find((x) => x.key === r.next.key);
  const jobPct = nextDef && nextDef.minJobs ? Math.min(100, ((st.ratedJobs || 0) / nextDef.minJobs) * 100) : 100;

  mount(view, html`
    <div class="page-head"><h1>My rank</h1></div>

    ${st.ratings_disabled ? '' : st.rating_locked ? html`
      <div class="rating-locked-banner" style="margin-bottom: 14px;">
        <span class="rating-locked-icon">${raw(icons.lock)}</span>
        <div>
          <strong>Ratings Locked</strong>
          <p class="muted small" style="margin: 2px 0 0;">
            Your 10-point rating score unlocks automatically after completing <b>${st.rating_progress?.required || 5} shifts</b>.<br>
            Current Progress: <b>${st.rating_progress?.completed || st.completed || 0} / ${st.rating_progress?.required || 5} completed</b>
          </p>
        </div>
      </div>` : ''}

    <section class="card rank-hero rank-hero-${r.key}">
      ${rankBadge(r, true)}
      <div class="rank-stats">
        ${st.ratings_disabled ? '' : st.rating_locked ? html`
          <div><b>${raw(icons.lock)} Locked</b><small>unlocks at ${st.rating_progress?.required || 5} shifts</small></div>
        ` : html`
          <div><b>${st.avgScore10 ? st.avgScore10.toFixed(1) : (st.avgStars ? (st.avgStars * 2).toFixed(1) : '—')} / 10</b><small>avg rating</small></div>
          <div><b>${st.ratedJobs || 0}</b><small>rated shifts</small></div>
        `}
        <div><b>${st.completed || 0}</b><small>completed shifts</small></div>
      </div>
      ${r.next ? html`
        <div class="next">
          <div class="next-head">Next: ${rankBadge(rankByKey(r.next.key))}</div>
          <div class="progress"><span style="width:${jobPct}%"></span></div>
          <p class="small">${r.next.jobsNeeded > 0 ? `${r.next.jobsNeeded} more completed shift${r.next.jobsNeeded > 1 ? 's' : ''}` : 'Enough shifts ✓'}
            ${st.ratings_disabled ? '' : html` · average ${r.next.minAvg != null ? r.next.minAvg.toFixed(1) : '0'}★ or higher ${r.next.avgOk ? '✓' : `(current: ${st.avgStars != null ? `${st.avgStars.toFixed(2)}★` : (st.rating_locked ? 'ratings locked' : 'unrated')})`}`}</p>
        </div>` : html`<p class="next">You've reached the top rank. Legend.</p>`}
    </section>

    <h2 class="section-title">The ladder</h2>
    <div class="ladder">${ranks.map((x) => html`
      <div class="ladder-step ladder-${x.key} ${x.key === r.key ? 'current' : ''}">
        ${rankBadge(x, true)}
        <small>${x.minJobs ? `${x.minJobs}+ rated shifts & ${x.minAvg.toFixed(1)}★ avg` : 'Everyone starts here'}</small>
        <small class="muted">${x.blurb}</small>
      </div>`)}</div>
    <p class="muted small">Organisers rate you after each shift on punctuality, attitude and performance. Higher ranks unlock better-paid events.</p>

    ${st.ratings_disabled ? '' : html`
      <h2 class="section-title">Ratings history</h2>
      ${st.rating_locked ? html`
        <div class="card" style="padding: 16px;">
          <p class="muted pad" style="margin:0;display:flex;align-items:center;gap:6px;">${raw(icons.lock)} Your performance scores will appear here once you complete ${st.rating_progress?.required || 5} shifts (${st.rating_progress?.completed || 0}/${st.rating_progress?.required || 5} done).</p>
        </div>`
        : feedback.length ? html`<div class="feedback">${feedback.map((f) => {
          const score10 = f.score_10 != null ? Number(f.score_10) : (f.stars ? f.stars * 2 : null);
          let strTags = [];
          try { strTags = Array.isArray(f.strengths) ? f.strengths : JSON.parse(f.strengths || '[]'); } catch { strTags = []; }
          return html`
            <div class="card fb">
              <div class="fb-head">
                <b>${f.title}</b>
                <span class="muted">${fmtDate(f.created_at)}</span>
              </div>
              <div>
                ${score10 != null ? html`<span class="rating-10-badge">★ ${score10.toFixed(1)}/10</span> ` : ''}
                ${stars(f.stars)}
              </div>
              ${strTags.length ? html`
                <div class="card-tags" style="margin: 4px 0;">
                  ${strTags.map((t) => html`<span class="tag tag-hit">★ ${t}</span>`)}
                </div>` : ''}
              ${f.comment ? html`<p>“${f.comment}”</p>` : ''}
            </div>`;
        })}</div>`
        : html`<p class="muted">No ratings yet. Finish a shift and your organiser will rate you.</p>`}`}`);
}

// ---------------------------------------------------------------- profile / resume

async function profile(view) {
  const p = state.profile || {};
  const first = !state.profileComplete;
  let avatarData = null, resumeData = null, removeResume = false;
  let icFrontData = null, icBackData = null, bodyFrontData = null, bodyBackData = null;

  let currentGear = [];
  try {
    currentGear = Array.isArray(p.gear_certs) ? p.gear_certs : JSON.parse(p.gear_certs || '[]');
  } catch { currentGear = []; }

  let certsList = [];
  try {
    certsList = Array.isArray(p.certificates) ? p.certificates : JSON.parse(p.certificates || '[]');
  } catch { certsList = []; }

  if (!certsList.length && currentGear.includes('typhoid')) {
    certsList.push({
      name: 'Typhoid Vaccination Certificate',
      ability: 'F&B sampling and food preparation',
      cert_photo: '/logo.png',
      updated_at: new Date().toISOString(),
    });
  }

  mount(view, html`
    <div class="page-head"><div>
      <h1>${first ? 'Set Up Your Profile' : 'My Profile'}</h1>
      <p class="muted">${first ? 'Upload your IC, full-body photos, and CV to start applying for shifts.' : 'Keep your contact details, payment info, and profile up to date.'}</p>
    </div></div>

    ${state.profile?.is_frozen ? html`
      <div class="frozen-banner" role="alert">
        <strong>🚨 Account in Frozen Mode</strong>
        <p>Your account was placed into Frozen Mode due to a late cancellation (&lt;24h) or reliability penalty. Contact an organiser to review and unfreeze your profile.</p>
      </div>` : ''}

    <form id="pf" class="form form-cols" novalidate>
      <section class="card form-section">
        <h2>Identity &amp; Contact Details</h2>
        <div class="avatar-pick">
          <label class="avatar-drop" id="av-drop">${avatar(p.avatar, state.user.name, 96)}
            <input type="file" accept="image/*" id="av-in" hidden><span class="change">Change photo</span></label>
          <div><b>Profile photo *</b><p class="hint">Clear, well-lit photo of your face. Organisers verify this against your IC and shift check-in selfies.</p></div>
        </div>

        <label class="field">
          <span class="label">Full name (Registered IC) * ${state.user.name_locked ? html`<span class="badge-locked">${raw(icons.lock)} Locked to IC</span>` : html`<span class="tag">1-Time Edit Allowed</span>`}</span>
          <input name="name" value="${state.user.name}" maxlength="100" required ${state.user.name_locked ? 'readonly disabled class="input-locked" title="Locked to registered IC and cannot be altered."' : 'placeholder="Enter your exact IC full name"'}>
          <span class="hint">${state.user.name_locked ? 'Full name is permanently locked to prevent identity tampering. Payouts are made strictly to this name.' : 'You can edit your full name once to match your Malaysian IC. After changing it, it will be locked.'}</span>
        </label>

        <div class="field-row">
          <label class="field"><span class="label">Email address *</span><input name="email" type="email" value="${state.user.email}" required></label>
          <label class="field"><span class="label">Phone number *</span><input name="phone" type="tel" value="${p.phone || ''}" required></label>
        </div>

        <div class="field-row field-row-3">
          <label class="field"><span class="label">City / area *</span><input name="city" value="${p.city || ''}" required></label>
          <label class="field"><span class="label">Date of birth</span><input name="birth_date" type="date" value="${p.birth_date || ''}"></label>
          <label class="field"><span class="label">Gender</span><select name="gender">
            ${['', 'Female', 'Male', 'Other', 'Prefer not to say'].map((g) => html`<option value="${g}" ${p.gender === g ? 'selected' : ''}>${g || '—'}</option>`)}</select></label>
        </div>

        <div class="field-row field-row-3">
          <label class="field"><span class="label">ID Type</span>
            <select name="id_type">
              <option value="ic" ${(p.id_type || 'ic') === 'ic' ? 'selected' : ''}>Malaysian IC</option>
              <option value="passport" ${p.id_type === 'passport' ? 'selected' : ''}>Passport</option>
            </select>
          </label>
          <label class="field"><span class="label" id="ic-num-label">${p.id_type === 'passport' ? 'Passport Number' : 'Malaysian IC / NRIC Number'}</span>
            <input name="ic_number" inputmode="${p.id_type === 'passport' ? 'text' : 'numeric'}" maxlength="${p.id_type === 'passport' ? '15' : '14'}" value="${p.ic_number || ''}" placeholder="${p.id_type === 'passport' ? 'e.g. A12345678' : 'e.g. 990512-14-5678'}">
            <span class="hint" id="ic-num-hint">${p.id_type === 'passport' ? '6–15 characters · letters & numbers (e.g. A12345678).' : '12 digits · numbers only (YYMMDD-PB-###G). Auto-fills when you upload IC Front.'}</span>
          </label>
          <label class="field"><span class="label">Height (cm)</span><input name="height_cm" type="number" min="100" max="230" value="${p.height_cm || ''}" placeholder="e.g. 170"></label>
        </div>

        ${textareaWithChips({
          name: 'languages',
          label: 'Languages',
          placeholder: 'e.g. English, Bahasa Malaysia, Mandarin',
          chips: ['English', 'Bahasa Malaysia', 'Mandarin', 'Cantonese', 'Tamil', 'Hokkien', 'Japanese', 'Korean'],
          value: p.languages || '',
          rows: 2,
        })}
      </section>

      <section class="card form-section">
        <h2>ID &amp; Photos</h2>
        <p class="hint" id="id-photos-hint">${p.id_type === 'passport' ? 'Upload clear photos of your Passport bio page, visa/pass, and full-body shots for event uniform fitting.' : 'Upload clear photos of your Malaysian IC and full-body shots for event uniform fitting.'}</p>

        <div class="kyc-grid">
          <div class="kyc-upload-card">
            <span class="label" id="ic-front-label">${p.id_type === 'passport' ? 'Passport Photo Page *' : 'Malaysian IC (Front) *'}</span>
            <label class="kyc-drop" id="ic-front-drop">
              <input type="file" accept="image/*" id="ic-front-in" hidden>
              ${p.ic_front ? html`<img src="${p.ic_front}" class="kyc-preview" alt="IC Front" data-img-preview="${p.ic_front}" data-img-title="Malaysian IC (Front)" style="cursor:pointer;" title="Click to view full image"><span class="retake">Change</span>`
                : html`<div class="kyc-placeholder">${raw(icons.file)}<span>Upload IC Front</span><small>Tap to choose file</small></div>`}
            </label>
          </div>

          <div class="kyc-upload-card">
            <span class="label" id="ic-back-label">${p.id_type === 'passport' ? 'Visa / Student Pass / Back *' : 'Malaysian IC (Back) *'}</span>
            <label class="kyc-drop" id="ic-back-drop">
              <input type="file" accept="image/*" id="ic-back-in" hidden>
              ${p.ic_back ? html`<img src="${p.ic_back}" class="kyc-preview" alt="IC Back" data-img-preview="${p.ic_back}" data-img-title="Malaysian IC (Back)" style="cursor:pointer;" title="Click to view full image"><span class="retake">Change</span>`
                : html`<div class="kyc-placeholder">${raw(icons.file)}<span>Upload IC Back</span><small>Tap to choose file</small></div>`}
            </label>
          </div>

          <div class="kyc-upload-card">
            <span class="label">Full-Body Photo (Front) *</span>
            <label class="kyc-drop" id="body-front-drop">
              <input type="file" accept="image/*" id="body-front-in" hidden>
              ${p.body_front ? html`<img src="${p.body_front}" class="kyc-preview" alt="Body Front" data-img-preview="${p.body_front}" data-img-title="Full-Body (Front)" style="cursor:pointer;" title="Click to view full image"><span class="retake">Change</span>`
                : html`<div class="kyc-placeholder">${raw(icons.camera)}<span>Full-Body (Front)</span><small>Head-to-toe fitting shot</small></div>`}
            </label>
          </div>

          <div class="kyc-upload-card">
            <span class="label">Full-Body Photo (Back) *</span>
            <label class="kyc-drop" id="body-back-drop">
              <input type="file" accept="image/*" id="body-back-in" hidden>
              ${p.body_back ? html`<img src="${p.body_back}" class="kyc-preview" alt="Body Back" data-img-preview="${p.body_back}" data-img-title="Full-Body (Back)" style="cursor:pointer;" title="Click to view full image"><span class="retake">Change</span>`
                : html`<div class="kyc-placeholder">${raw(icons.camera)}<span>Full-Body (Back)</span><small>Head-to-toe rear shot</small></div>`}
            </label>
          </div>
        </div>
        <div id="ic-scan-status" class="ic-scan-status" hidden></div>
      </section>

      <section class="card form-section">
        <h2>Certificates &amp; Skills <small class="muted">(opt.)</small></h2>
        <p class="hint">Upload any valid certificates and list your skills. Organisers verify these for role-specific shifts:</p>

        <div class="certs-builder-card">
          <label class="label"><b>Quick Add:</b></label>
          <div class="cert-quick-presets">
            ${STANDARD_CERTS.map((sc) => html`
              <button type="button" class="cert-preset-btn" data-cert-preset-name="${sc.name}" data-cert-preset-ability="${sc.ability}">
                + ${sc.name}
              </button>
            `)}
          </div>

          <div class="field-row">
            <label class="field" style="flex:1;">
              <span class="label">Certificate <small class="muted">(opt.)</small></span>
              <input type="text" id="new-cert-name" placeholder="e.g. Typhoid Vaccination">
            </label>
            <label class="field" style="flex:1;">
              <span class="label">Skill / Ability <small class="muted">(opt.)</small></span>
              <input type="text" id="new-cert-ability" placeholder="e.g. F&amp;B sampling">
            </label>
          </div>

          <div style="margin: 10px 0;">
            <span class="label">Document / Photo <small class="muted">(opt.)</small></span>
            <div style="display:flex;align-items:center;gap:12px;margin-top:6px;">
              <label class="btn btn-ghost btn-sm" style="cursor:pointer;">
                <input type="file" id="new-cert-file" accept="image/*,application/pdf" hidden>
                ${raw(icons.camera)} Choose File
              </label>
              <span id="new-cert-filename" class="muted small">No file chosen</span>
            </div>
            <div id="new-cert-preview-box" style="margin-top:8px;"></div>
          </div>

          <button type="button" class="btn btn-primary btn-sm" id="btn-save-cert" style="margin-top:8px;">
            ${raw(icons.plus)} Add Certificate
          </button>
        </div>

        <div id="certs-list-box" class="certs-list-grid"></div>
      </section>

      <section class="card form-section">
        <h2>Experience &amp; Resume</h2>
        <label class="field"><span class="label">Work experience</span>
          <textarea name="experience" rows="4" placeholder="e.g. Roadshow promoter for 2 years, usher at concerts, sampling crew">${p.experience || ''}</textarea></label>
        <label class="field"><span class="label">Skills</span><input name="skills" value="${p.skills || ''}" placeholder="e.g. MC, crowd control, sales, sampling"></label>
        <label class="field"><span class="label">Short intro</span>
          <textarea name="about" rows="3" placeholder="A few lines about yourself">${p.about || ''}</textarea></label>
        <div class="field"><span class="label">Resume / CV *</span>
          <div class="resume-box" id="resume-box"></div>
          <input type="file" id="cv-in" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden>
          <span class="hint">Required: PDF, DOC, or DOCX only, up to 3 MB.</span></div>
      </section>

      <section class="card form-section pay-section" id="pay">
        <h2>Payment Details</h2>
        <div class="bank-warning-box">
          <strong>⚠️ Bank Account Name Notice:</strong>
          <p>Your bank account holder name must strictly match your registered IC full name (<b id="ic-name-preview">${state.user.name}</b>). Third-party transfers or mismatched names will be rejected by compliance.</p>
        </div>
        <div class="field-row">
          <label class="field"><span class="label">Bank *</span>
            <select name="bank_name" required>
              <option value="">Choose bank</option>
              ${state.meta.banks.map((x) => html`<option ${p.bank_name === x ? 'selected' : ''}>${x}</option>`)}
            </select>
          </label>
          <label class="field"><span class="label" id="acct-label">Account number *</span>
            <input name="bank_account_no" inputmode="numeric" autocomplete="off" maxlength="20" required placeholder="Numbers only (e.g. 1234567890)" value="${p.bank_account_no || ''}">
            <span class="hint" id="acct-hint">Select your bank to see required digit length (numbers only).</span>
          </label>
        </div>
        <label class="field">
          <span class="label">Name on the account</span>
          <input name="bank_account_name" class="input-locked" readonly disabled maxlength="100" value="${state.user.name}" title="Locked to your registered IC name (${state.user.name}) and cannot be edited.">
          <span class="hint">Locked to registered IC name (<b id="ic-name-hint">${state.user.name}</b>). Third-party accounts are rejected.</span>
        </label>
      </section>

      <div class="form-actions"><button class="btn btn-primary btn-lg" type="submit">${first ? 'Save & Continue' : 'Save Changes'}</button></div>
    </form>`);

  const pf = $('#pf');
  state.hasUnsavedProfile = false;
  pf.addEventListener('input', () => { state.hasUnsavedProfile = true; });
  pf.addEventListener('change', () => { state.hasUnsavedProfile = true; });

  const syncIdTypeUi = () => {
    const isPassport = pf.elements.id_type?.value === 'passport';
    const inp = pf.elements.ic_number;
    const lbl = $('#ic-num-label', pf);
    const hint = $('#ic-num-hint', pf);
    const fLbl = $('#ic-front-label', pf);
    const bLbl = $('#ic-back-label', pf);
    const pHint = $('#id-photos-hint', pf);
    if (lbl) lbl.textContent = isPassport ? 'Passport Number' : 'Malaysian IC / NRIC Number';
    if (hint) hint.textContent = isPassport
      ? '6–15 characters · letters & numbers (no spaces/symbols, e.g. A12345678).'
      : '12 digits · numbers only (YYMMDD-PB-###G). Auto-fills when you upload IC Front.';
    if (fLbl) fLbl.textContent = isPassport ? 'Passport Photo Page *' : 'Malaysian IC (Front) *';
    if (bLbl) bLbl.textContent = isPassport ? 'Visa / Student Pass / Back *' : 'Malaysian IC (Back) *';
    if (pHint) pHint.textContent = isPassport
      ? 'Upload clear photos of your Passport bio page, visa/pass, and full-body shots for event uniform fitting.'
      : 'Upload clear photos of your Malaysian IC and full-body shots for event uniform fitting.';
    if (inp) {
      inp.inputMode = isPassport ? 'text' : 'numeric';
      inp.maxLength = isPassport ? 15 : 14;
      inp.placeholder = isPassport ? 'e.g. A12345678' : 'e.g. 990512-14-5678';
    }
  };
  if (pf.elements.id_type) {
    pf.elements.id_type.onchange = () => {
      syncIdTypeUi();
      if (pf.elements.ic_number) pf.elements.ic_number.dispatchEvent(new Event('input'));
    };
  }
  if (pf.elements.ic_number) {
    pf.elements.ic_number.oninput = () => {
      const isPassport = pf.elements.id_type?.value === 'passport';
      if (isPassport) {
        pf.elements.ic_number.value = pf.elements.ic_number.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 15);
      } else {
        const digits = pf.elements.ic_number.value.replace(/\D/g, '').slice(0, 12);
        let formatted = digits;
        if (digits.length > 8) formatted = `${digits.slice(0, 6)}-${digits.slice(6, 8)}-${digits.slice(8)}`;
        else if (digits.length > 6) formatted = `${digits.slice(0, 6)}-${digits.slice(6)}`;
        pf.elements.ic_number.value = formatted;
      }
    };
  }
  syncIdTypeUi();

  const updateBankHint = () => {
    const bName = pf.elements.bank_name?.value;
    const hintEl = $('#acct-hint', pf);
    if (!hintEl) return;
    const rule = state.meta.bankDigitRules?.[bName];
    hintEl.textContent = rule
      ? `${bName}: ${rule.label} · numbers only (no letters)`
      : 'Select your bank to see required digit length (numbers only).';
  };
  if (pf.elements.bank_name) pf.elements.bank_name.onchange = updateBankHint;
  if (pf.elements.bank_account_no) {
    pf.elements.bank_account_no.oninput = () => {
      const clean = pf.elements.bank_account_no.value.replace(/\D/g, '').slice(0, 18);
      if (pf.elements.bank_account_no.value !== clean) pf.elements.bank_account_no.value = clean;
    };
  }
  updateBankHint();

  if (!state.user.name_locked && pf.elements.name) {
    pf.elements.name.oninput = () => {
      const val = pf.elements.name.value.trim() || state.user.name;
      pf.elements.bank_account_name.value = val;
      const p1 = $('#ic-name-preview', pf);
      const p2 = $('#ic-name-hint', pf);
      if (p1) p1.textContent = val;
      if (p2) p2.textContent = val;
    };
  }

  // Wire up KYC image inputs
  const bindKycInput = (inputId, dropId, onData) => {
    const inp = $(`#${inputId}`);
    if (!inp) return;
    inp.onchange = async (ev) => {
      const f = ev.target.files[0];
      if (!f) return;
      try {
        const compressed = await compressImage(f, 1200, 0.85);
        onData(compressed);
        mount($(`#${dropId}`), html`
          <input type="file" accept="image/*" id="${inputId}" hidden>
          <img src="${compressed}" class="kyc-preview" alt="KYC preview" data-img-preview="${compressed}">
          <span class="retake">Change</span>`);
        bindKycInput(inputId, dropId, onData);
      } catch (err) { toast(err.message, 'error'); }
    };
  };

  let tesseractLoader = null;
  const loadTesseract = () => {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (tesseractLoader) return tesseractLoader;
    tesseractLoader = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
      s.async = true;
      s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('OCR failed to load')));
      s.onerror = () => reject(new Error('OCR script blocked or offline'));
      document.head.appendChild(s);
    });
    return tesseractLoader;
  };

  const toTitleCase = (str) => String(str || '')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();

  const parseMalaysianICText = (rawText) => {
    const out = {};
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/[^A-Za-z0-9\s@./'-]/g, ' ').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const full = lines.join('\n');

    // 1. NRIC pattern: YYMMDD-PB-###G -> gives exact DOB and Gender
    const nricMatch = full.match(/\b(\d{2})(\d{2})(\d{2})[-\s]?(\d{2})[-\s]?(\d{4})\b/);
    let nricLineIdx = -1;
    if (nricMatch) {
      const yy = Number(nricMatch[1]);
      const mm = Number(nricMatch[2]);
      const dd = Number(nricMatch[3]);
      const lastDigit = Number(nricMatch[5].slice(-1));
      const curYY = new Date().getFullYear() % 100;
      const yyyy = yy <= curYY ? 2000 + yy : 1900 + yy;
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        out.birth_date = `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      }
      out.ic_number = `${nricMatch[1]}${nricMatch[2]}${nricMatch[3]}-${nricMatch[4]}-${nricMatch[5]}`;
      out.gender = lastDigit % 2 === 1 ? 'Male' : 'Female';
      nricLineIdx = lines.findIndex((l) => /\d{6}[-\s]?\d{2}[-\s]?\d{4}/.test(l));
    }

    // 2. Gender fallback from text if NRIC wasn't clear
    if (!out.gender) {
      if (/\bLELAKI\b/i.test(full)) out.gender = 'Male';
      else if (/\bPEREMPUAN\b/i.test(full)) out.gender = 'Female';
    }

    // 3. Name extraction (typically 1-2 uppercase lines right after NRIC, before address/postcode)
    const ignoreRe = /\b(MALAYSIA|KAD PENGENALAN|IDENTITY CARD|MYKAD|WARGANEGARA|ISLAM|LELAKI|PEREMPUAN|NO\.?|JALAN|TAMAN|LORONG|KAMPUNG|BLOK|APT|PANGSAPURI|TINGKAT)\b/i;
    const startIdx = nricLineIdx >= 0 ? nricLineIdx + 1 : 0;
    const nameParts = [];
    for (let i = startIdx; i < Math.min(lines.length, startIdx + 4); i++) {
      const line = lines[i];
      if (/\d{5}/.test(line) || /\d{2,}/.test(line)) break; // address / postcode reached
      if (ignoreRe.test(line)) continue;
      const alphaOnly = line.replace(/[^A-Za-z\s@'./-]/g, '').trim();
      if (alphaOnly.length >= 3 && /^[A-Z\s@'./-]+$/.test(alphaOnly)) {
        nameParts.push(alphaOnly);
        if (nameParts.length >= 2) break;
      }
    }
    if (nameParts.length) {
      out.name = toTitleCase(nameParts.join(' '));
    }

    // 4. City extraction from 5-digit Malaysian postcode line (e.g. "47500 SUBANG JAYA")
    const pcMatch = full.match(/\b\d{5}\s+([A-Za-z][A-Za-z\s]{2,28})/);
    if (pcMatch) {
      const rawCity = pcMatch[1].split(/\n/)[0].replace(/\b(SELANGOR|PERAK|PENANG|PULAU PINANG|JOHOR|KEDAH|PAHANG|SABAH|SARAWAK|MELAKA|NEGERI SEMBILAN|KELANTAN|TERENGGANU|PERLIS)\b/i, '').trim();
      if (rawCity.length >= 3) out.city = toTitleCase(rawCity);
    }

    return out;
  };

  const scanMalaysianIC = async (imageDataUrl) => {
    const statusEl = $('#ic-scan-status', pf);
    if (!statusEl) return;
    statusEl.hidden = false;
    mount(statusEl, html`<div class="ic-scan-row"><span class="spinner-ring" style="width:16px;height:16px;"></span><span>Scanning IC to auto-fill your details…</span></div>`);
    try {
      const Tesseract = await loadTesseract();
      const result = await Tesseract.recognize(imageDataUrl, 'eng');
      const parsed = parseMalaysianICText(result?.data?.text || '');
      const updated = [];

      const flashField = (el) => {
        if (!el) return;
        el.classList.add('field-autofilled');
        setTimeout(() => el.classList.remove('field-autofilled'), 3000);
      };

      if (parsed.name && !state.user.name_locked && pf.elements.name) {
        pf.elements.name.value = parsed.name;
        pf.elements.name.dispatchEvent(new Event('input'));
        flashField(pf.elements.name);
        updated.push(`Name (${parsed.name})`);
      }
      if (parsed.ic_number && pf.elements.ic_number) {
        pf.elements.ic_number.value = parsed.ic_number;
        flashField(pf.elements.ic_number);
        updated.push(`IC (${parsed.ic_number})`);
      }
      if (parsed.birth_date && pf.elements.birth_date) {
        pf.elements.birth_date.value = parsed.birth_date;
        flashField(pf.elements.birth_date);
        updated.push(`DOB (${parsed.birth_date})`);
      }
      if (parsed.gender && pf.elements.gender) {
        pf.elements.gender.value = parsed.gender;
        flashField(pf.elements.gender);
        updated.push(`Gender (${parsed.gender})`);
      }
      if (parsed.city && pf.elements.city && !pf.elements.city.value.trim()) {
        pf.elements.city.value = parsed.city;
        flashField(pf.elements.city);
        updated.push(`City (${parsed.city})`);
      }

      if (updated.length) {
        mount(statusEl, html`
          <div class="ic-scan-ok">
            <b>Auto-filled from IC:</b> ${updated.join(' · ')}
            <div class="small muted" style="margin-top:2px;">Please double-check the details above before saving.</div>
          </div>`);
      } else {
        mount(statusEl, html`<div class="small muted">Could not auto-read IC text clearly — please fill in your details manually.</div>`);
      }
    } catch {
      mount(statusEl, html`<div class="small muted">IC auto-scan unavailable — please fill in your details manually.</div>`);
    }
  };

  bindKycInput('ic-front-in', 'ic-front-drop', (d) => { icFrontData = d; scanMalaysianIC(d); });
  bindKycInput('ic-back-in', 'ic-back-drop', (d) => { icBackData = d; });
  bindKycInput('body-front-in', 'body-front-drop', (d) => { bodyFrontData = d; });
  // Certificate builder logic
  let newCertPhoto = null;
  const renderCertsList = () => {
    mount($('#certs-list-box'), certsList.length
      ? certsList.map((c, idx) => html`
        <div class="cert-card-item">
          <div class="cert-card-info">
            <span class="cert-card-title">${c.name}</span>
            <span class="cert-ability-tag">★ Ability: ${c.ability || 'General qualification'}</span>
          </div>
          ${c.cert_photo ? html`
            <button type="button" class="kyc-img-btn" style="width:54px;height:54px;flex-shrink:0;" data-img-preview="${c.cert_photo}" data-img-title="${c.name}">
              <img src="${c.cert_photo}" class="cert-card-thumb" style="width:54px;height:54px;" alt="Cert preview">
              <span class="kyc-img-hint" style="font-size:0.55rem;padding:2px;">View</span>
            </button>` : ''}
          <button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-del-cert="${idx}" title="Remove certificate">×</button>
        </div>`)
      : html`<span class="muted small" style="padding: 8px 0;">No certificates uploaded yet. Click a quick preset or enter details above.</span>`);

    for (const b of $$('[data-del-cert]', $('#certs-list-box'))) {
      b.onclick = () => {
        certsList.splice(Number(b.dataset.delCert), 1);
        renderCertsList();
      };
    }
    for (const b of $$('[data-img-preview]', $('#certs-list-box'))) {
      b.onclick = () => imageLightbox(b.dataset.imgPreview, b.dataset.imgTitle);
    }
  };
  renderCertsList();

  // Quick presets for certificates
  for (const b of $$('[data-cert-preset-name]')) {
    b.onclick = () => {
      $('#new-cert-name').value = b.dataset.certPresetName;
      $('#new-cert-ability').value = b.dataset.certPresetAbility;
      toast('Preset filled — upload a photo (optional) or click Add.');
    };
  }

  $('#new-cert-file').onchange = async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    try {
      if (f.type.startsWith('image/')) {
        newCertPhoto = await compressImage(f, 1400, 0.85);
      } else {
        newCertPhoto = await fileToDataUrl(f);
      }
      $('#new-cert-filename').textContent = f.name;
      mount($('#new-cert-preview-box'), html`
        <div style="display:flex;align-items:center;gap:8px;">
          <img src="${newCertPhoto}" style="width:54px;height:54px;border-radius:8px;object-fit:cover;border:1px solid var(--line);" alt="Preview">
          <small class="muted">Ready to add</small>
        </div>
      `);
    } catch (err) { toast(err.message, 'error'); }
  };

  $('#btn-save-cert').onclick = () => {
    const name = $('#new-cert-name').value.trim();
    const ability = $('#new-cert-ability').value.trim();
    if (!name) return toast('Please enter a certificate or qualification name.', 'error');

    certsList.push({
      name,
      ability: ability || '',
      cert_photo: newCertPhoto || null,
      updated_at: new Date().toISOString(),
    });
    renderCertsList();

    // Reset inputs
    $('#new-cert-name').value = '';
    $('#new-cert-ability').value = '';
    $('#new-cert-filename').textContent = 'No file chosen';
    mount($('#new-cert-preview-box'), '');
    newCertPhoto = null;
    toast(`Added "${name}"`);
  };

  bindKycInput('body-back-in', 'body-back-drop', (d) => { bodyBackData = d; });

  const drawResume = () => mount($('#resume-box'), resumeData
    ? html`<span>${raw(icons.file)} ${resumeData.name}</span><button type="button" class="btn btn-ghost btn-sm" data-cv>Change</button>`
    : p.resume && !removeResume
      ? html`<a href="${p.resume}" target="_blank" rel="noopener">${raw(icons.file)} ${p.resume_name}</a>
          <button type="button" class="btn btn-ghost btn-sm" data-cv>Replace</button><button type="button" class="btn btn-ghost btn-sm" data-cv-rm>Remove</button>`
      : html`<button type="button" class="btn btn-ghost" data-cv>${raw(icons.plus)} Upload resume</button>`);
  const bindResume = () => {
    drawResume();
    $('[data-cv]').onclick = () => $('#cv-in').click();
    const rm = $('[data-cv-rm]');
    if (rm) rm.onclick = () => { removeResume = true; bindResume(); };
  };
  bindResume();
  $('#cv-in').onchange = async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    const allowed = /\.(pdf|docx?)$/i.test(f.name) || ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'].includes(f.type);
    if (!allowed) {
      ev.target.value = '';
      return toast('Resume must be a PDF, DOC, or DOCX file (images are not accepted).', 'error');
    }
    if (f.size > 3 * 1024 * 1024) {
      ev.target.value = '';
      return toast('That file is over 3 MB. Try saving it as a smaller PDF or Word document.', 'error');
    }
    resumeData = { name: f.name, dataUrl: await fileToDataUrl(f) };
    removeResume = false;
    state.hasUnsavedProfile = true;
    bindResume();
  };

  $('#av-in').onchange = async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    try {
      avatarData = await compressImage(f, 600, 0.85);
      $('#av-drop .avatar').outerHTML = `<img class="avatar" src="${avatarData}" alt="" style="width:96px;height:96px">`;
    } catch (err) { toast(err.message, 'error'); }
  };

  const focusMissing = (el, msg) => {
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('field-missing-highlight');
      setTimeout(() => el.classList.remove('field-missing-highlight'), 2200);
      if (typeof el.focus === 'function' && ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) {
        el.focus({ preventScroll: true });
      }
    }
    toast(msg, 'error');
  };

  $('#pf').onsubmit = async (ev) => {
    ev.preventDefault();
    const els = ev.target.elements;
    if (!p.avatar && !avatarData) return focusMissing($('#av-drop'), 'Please upload your Profile Photo.');
    if (!state.user.name_locked && els.name && !els.name.value.trim()) return focusMissing(els.name, 'Please enter your Full Name.');
    if (els.email && !els.email.value.trim()) return focusMissing(els.email, 'Please enter your Email address.');
    if (els.phone && !els.phone.value.trim()) return focusMissing(els.phone, 'Please enter your Phone number.');
    if (els.city && !els.city.value.trim()) return focusMissing(els.city, 'Please enter your City / area.');
    if (!p.ic_front && !icFrontData) return focusMissing($('#ic-front-drop'), 'Please upload your Malaysian IC (Front) photo.');
    if (!p.ic_back && !icBackData) return focusMissing($('#ic-back-drop'), 'Please upload your Malaysian IC (Back) photo.');
    if (!p.body_front && !bodyFrontData) return focusMissing($('#body-front-drop'), 'Please upload your Full-Body Photo (Front).');
    if (!p.body_back && !bodyBackData) return focusMissing($('#body-back-drop'), 'Please upload your Full-Body Photo (Back).');
    if ((!p.resume || removeResume) && !resumeData) return focusMissing($('#resume-box'), 'Please upload your Resume / CV (required).');
    if (els.ic_number && els.ic_number.value.trim()) {
      const isPassport = els.id_type?.value === 'passport';
      if (isPassport) {
        const cleanPass = els.ic_number.value.replace(/\s+/g, '').toUpperCase();
        if (!/^[A-Z0-9]{6,15}$/.test(cleanPass) || !/\d/.test(cleanPass)) {
          return focusMissing(els.ic_number, 'Passport number must be 6–15 letters and numbers (e.g. A12345678).');
        }
      } else {
        const icDigits = els.ic_number.value.replace(/[\s-]/g, '');
        if (!/^\d{12}$/.test(icDigits)) {
          return focusMissing(els.ic_number, 'Malaysian IC number must be exactly 12 digits (numbers only, e.g. 990512-14-5678).');
        }
        const yy = Number(icDigits.slice(0, 2));
        const mm = Number(icDigits.slice(2, 4));
        const dd = Number(icDigits.slice(4, 6));
        const pb = icDigits.slice(6, 8);
        const curYY = new Date().getFullYear() % 100;
        const yyyy = yy <= curYY ? 2000 + yy : 1900 + yy;
        const dt = new Date(yyyy, mm - 1, dd);
        if (mm < 1 || mm > 12 || dd < 1 || dt.getFullYear() !== yyyy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd || pb === '00') {
          return focusMissing(els.ic_number, 'Please enter a valid Malaysian IC number (first 6 digits must be a valid YYMMDD birth date).');
        }
      }
    }
    if (els.bank_name && !els.bank_name.value) return focusMissing(els.bank_name, 'Please select your Bank.');
    if (els.bank_account_no && !els.bank_account_no.value.trim()) return focusMissing(els.bank_account_no, 'Please enter your Bank Account number.');
    if (els.bank_account_no) {
      const acctDigits = els.bank_account_no.value.replace(/[\s-]/g, '');
      if (!/^\d+$/.test(acctDigits)) {
        return focusMissing(els.bank_account_no, 'Bank account number must contain numbers only (no letters).');
      }
      const bName = els.bank_name?.value;
      const rule = state.meta.bankDigitRules?.[bName];
      if (rule?.lengths && !rule.lengths.includes(acctDigits.length)) {
        return focusMissing(els.bank_account_no, `${bName} account numbers must be ${rule.label} (you entered ${acctDigits.length}).`);
      }
      if (rule?.min && (acctDigits.length < rule.min || acctDigits.length > rule.max)) {
        return focusMissing(els.bank_account_no, `${bName} account numbers must be ${rule.label} (you entered ${acctDigits.length}).`);
      }
    }

    const pendingCertName = $('#new-cert-name')?.value?.trim();
    if (pendingCertName && !certsList.some((c) => c.name === pendingCertName)) {
      certsList.push({
        name: pendingCertName,
        ability: $('#new-cert-ability')?.value?.trim() || '',
        cert_photo: newCertPhoto || null,
        updated_at: new Date().toISOString(),
      });
    }
    const fd = new FormData(ev.target);
    const body = Object.fromEntries(fd);
    body.certificates = certsList;
    body.gear_certs = certsList.map(c => c.name);

    // Payment method is strictly Bank transfer;
    // account holder name remains locked to registered IC name.
    body.pay_method = 'Bank transfer';
    body.bank_account_name = (!state.user.name_locked && ev.target.elements.name)
      ? (ev.target.elements.name.value.trim() || state.user.name)
      : state.user.name;
    if (ev.target.elements.bank_name) body.bank_name = ev.target.elements.bank_name.value;
    if (ev.target.elements.bank_account_no) body.bank_account_no = ev.target.elements.bank_account_no.value;
    if (ev.target.elements.email) body.email = ev.target.elements.email.value;
    if (ev.target.elements.phone) body.phone = ev.target.elements.phone.value;

    if (!p.resume && !resumeData) {
      return toast('Please upload your Resume / CV (required).', 'error');
    }

    if (avatarData) body.avatar = avatarData;
    if (icFrontData) body.ic_front = icFrontData;
    if (icBackData) body.ic_back = icBackData;
    if (bodyFrontData) body.body_front = bodyFrontData;
    if (bodyBackData) body.body_back = bodyBackData;
    if (resumeData) body.resume = resumeData;
    if (removeResume) body.removeResume = true;

    if (body.name && !state.user.name_locked && body.name.trim() !== state.user.name.trim()) {
      const okName = await confirmDialog({
        title: 'Confirm your IC / Bank Name',
        body: `Lock your full name as "${body.name.trim()}"? It must match your IC/Passport and bank account — it cannot be edited later.`,
        okLabel: 'Yes, Lock Name',
      });
      if (!okName) return;
    }

    busy(ev.submitter, async () => {
      await api('/api/profile', { method: 'PUT', body });
      state.hasUnsavedProfile = false;
      await refreshMe();
      toast(first ? 'Profile saved — you can now apply for jobs!' : 'Profile updated');
      if (first) location.hash = '#/jobs';
      else render();
    });
  };

  // Lightbox click delegation for any preview images in the view
  for (const img of $$('[data-img-preview]', view)) {
    img.onclick = () => imageLightbox(img.dataset.imgPreview, img.dataset.imgTitle);
  }
}
