import {
  state, api, cachedApi, html, raw, mount, $, $$, busy, toast, modal, confirmDialog, icons,
  fmtRange, fmtDateTime, fmtTime, fmtDate, payLabel, money, fmtDistance, toLocalInput, relTime,
  rankBadge, rankByKey, stars, avatar, statusChip, empty, tagChips, termsBlock, lateMinutes,
  taskDueLabel, taskDueAt, taskLate,
  dedRules, ruleCharge, expectedPay, payEstimate, bindPayEstimate, fmtHours, payDueDate,
  imageLightbox, textareaWithChips,
} from './ui.js';
import { chatPage } from './chat.js';
import { siteMap, pickerMap, geocode } from './map.js';
import { getPosition } from './ui.js';

export async function route(path, view) {
  let m;
  if (path === '/' || path === '/events') return eventsList(view);
  if (path === '/events/new') return eventForm(view);
  if ((m = path.match(/^\/events\/(\d+)\/edit$/))) return eventForm(view, Number(m[1]));
  if ((m = path.match(/^\/events\/(\d+)$/))) return eventManage(view, Number(m[1]));
  if ((m = path.match(/^\/events\/(\d+)\/chat$/))) return chatPage(view, Number(m[1]), `#/events/${m[1]}`, 'Back to event');
  if (path === '/crew') return crewList(view);
  if ((m = path.match(/^\/crew\/(\d+)$/))) return crewDetail(view, Number(m[1]));
  if (path === '/payouts') return payoutsPage(view);
  location.replace('#/events');
}

// ---------------------------------------------------------------- payouts (all unpaid)

async function payoutsPage(view) {
  let eventFilter = '';
  let query = '';
  const selectedIds = new Set();

  const data = await cachedApi('/api/admin/unpaid-payouts');
  const allItems = data.items || [];
  const allPaidItems = data.paidItems || [];
  const eventsMap = new Map();
  for (const ev of [...(data.events || []), ...(data.paidEvents || [])]) {
    if (!eventsMap.has(ev.id)) eventsMap.set(ev.id, ev);
  }
  const eventsList = [...eventsMap.values()];

  const renderPage = () => {
    const q = query.trim().toLowerCase();
    const filterList = (list) => list.filter((item) => {
      if (eventFilter && String(item.event_id) !== eventFilter) return false;
      if (q) {
        const hay = `${item.worker_name} ${item.bank_summary} ${item.event_title} ${item.chosen_roles}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const filtered = filterList(allItems);
    const paidFiltered = filterList(allPaidItems);

    const filteredIds = new Set(filtered.map((x) => x.application_id));
    for (const id of [...selectedIds]) {
      if (!filteredIds.has(id)) selectedIds.delete(id);
    }

    const totalOutstanding = filtered.reduce((sum, x) => sum + (Number(x.final_amount) || 0), 0);
    const totalPaid = paidFiltered.reduce((sum, x) => sum + (Number(x.final_amount) || 0), 0);
    const uniqueEvents = new Set(filtered.map((x) => x.event_id)).size;
    const selectedItems = filtered.filter((x) => selectedIds.has(x.application_id));
    const selectedTotal = selectedItems.reduce((sum, x) => sum + (Number(x.final_amount) || 0), 0);
    const allSelected = filtered.length > 0 && selectedItems.length === filtered.length;
    const someSelected = selectedItems.length > 0 && selectedItems.length < filtered.length;

    const exportParams = new URLSearchParams();
    if (eventFilter) exportParams.set('event_id', eventFilter);
    if (q) exportParams.set('q', query.trim());
    const exportUrl = `/api/admin/unpaid-payouts/export.xls?${exportParams.toString()}`;
    const paidExportParams = new URLSearchParams(exportParams);
    paidExportParams.set('status', 'paid');
    const paidExportUrl = `/api/admin/unpaid-payouts/export.xls?${paidExportParams.toString()}`;

    mount(view, html`
      <div class="page-head">
        <div>
          <h1>Payouts</h1>
          <p class="muted small" style="margin: 2px 0 0;">Completed shifts awaiting payment</p>
        </div>
        <a href="${exportUrl}" class="btn btn-primary" download>
          ${raw(icons.download)} Download Excel (.xls)
        </a>
      </div>

      <div class="payouts-summary-grid">
        <div class="card payouts-stat">
          <span class="muted small">Unpaid Shifts</span>
          <b>${filtered.length}</b>
        </div>
        <div class="card payouts-stat">
          <span class="muted small">Completed Events</span>
          <b>${uniqueEvents}</b>
        </div>
        <div class="card payouts-stat">
          <span class="muted small">Total Outstanding</span>
          <b style="color: var(--brand);">${money(totalOutstanding)}</b>
        </div>
      </div>

      <div class="payouts-toolbar">
        <input type="search" id="payout-search" placeholder="Search name, bank, or event..." value="${query}">
        <select id="payout-event">
          <option value="">All Events (${eventsList.length})</option>
          ${eventsList.map((ev) => html`<option value="${ev.id}" ${eventFilter === String(ev.id) ? 'selected' : ''}>${ev.title}</option>`)}
        </select>
      </div>

      ${selectedItems.length ? html`
        <div class="payouts-bulk-bar">
          <span><b>${selectedItems.length}</b> selected · Total <b>${money(selectedTotal)}</b></span>
          <div class="row" style="gap: 8px;">
            <button type="button" class="btn btn-ghost btn-sm" id="payout-clear-sel">Clear</button>
            <button type="button" class="btn btn-primary btn-sm" id="payout-bulk-paid">Mark Selected Paid (${selectedItems.length})</button>
          </div>
        </div>` : ''}

      ${filtered.length ? html`
        <div class="card payouts-table-wrap">
          <table class="payouts-table">
            <thead>
              <tr>
                <th class="chk-col"><input type="checkbox" id="payout-select-all" ${allSelected ? 'checked' : ''} aria-label="Select all"></th>
                <th>Name</th>
                <th>Bank Details</th>
                <th class="num">Final Payout</th>
                <th>Event</th>
                <th>When</th>
                <th>Work Done</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map((item) => {
                const adj = Math.round(((item.bonus_amount || 0) - (item.deduction || 0)) * 100) / 100;
                const isChecked = selectedIds.has(item.application_id);
                return html`
                  <tr class="${isChecked ? 'is-selected' : ''}">
                    <td class="chk-col">
                      <input type="checkbox" data-payout-select="${item.application_id}" ${isChecked ? 'checked' : ''} aria-label="Select ${item.worker_name}">
                    </td>
                    <td>
                      <a href="#/crew/${item.worker_id}" class="payout-name-link"><b>${item.worker_name}</b></a>
                      ${item.chosen_roles || item.batch_label ? html`
                        <div class="small muted">${[item.batch_label, item.chosen_roles].filter(Boolean).join(' · ')}</div>` : ''}
                    </td>
                    <td>
                      ${item.bank_name && item.bank_account_no ? html`
                        <div><b>${item.bank_name}</b> · <span class="mono">${item.bank_account_no}</span></div>
                        <div class="small muted">${item.bank_account_name}</div>
                      ` : html`<span class="warn small">Missing bank details</span>`}
                    </td>
                    <td class="num">
                      <b>${money(item.final_amount)}</b>
                      ${adj !== 0 ? html`<div class="small ${adj < 0 ? 'warn' : 'checked'}">${adj > 0 ? `+${money(adj)}` : `−${money(Math.abs(adj))}`}</div>` : ''}
                    </td>
                    <td>
                      <a href="#/events/${item.event_id}" class="payout-event-link">${item.event_title}</a>
                    </td>
                    <td>
                      <div>${fmtDate(item.start_at)}</div>
                      <div class="small muted">${fmtTime(item.start_at)} – ${fmtTime(item.end_at)}</div>
                      <span class="chip ${item.ended ? 'chip-approved' : item.live ? 'chip-live' : 'chip-pending'}" style="margin-top:3px;">
                        ${item.ended ? 'Ended' : item.live ? 'Live' : 'Upcoming'}
                      </span>
                    </td>
                    <td>
                      <div class="work-done-list">
                        <span>${item.checkin_at ? `In ${fmtTime(item.checkin_at)}` : 'No check-in'}${item.checkout_at ? ` · Out ${fmtTime(item.checkout_at)}` : ''}</span>
                        <span class="small muted">Checklist ${item.checklist_done}/${item.checklist_total}${item.tasks_total ? ` · Tasks ${item.tasks_done}/${item.tasks_total}` : ''}</span>
                        ${item.tallies.length ? html`<span class="small muted">${item.tallies.join(' · ')}</span>` : ''}
                      </div>
                    </td>
                    <td>
                      <button type="button" class="btn btn-primary btn-sm" data-mark-paid="${item.application_id}" data-worker="${item.worker_name}">Mark Paid</button>
                    </td>
                  </tr>`;
              })}
            </tbody>
          </table>
        </div>
      ` : empty('No unpaid payouts', 'All completed shifts have been paid.')}

      <div class="page-head" style="margin-top: 26px;">
        <div>
          <h2 style="margin:0;">Already Paid <small class="muted" style="font-size:.85rem;font-weight:500;">(${paidFiltered.length} · ${money(totalPaid)})</small></h2>
          <p class="muted small" style="margin: 2px 0 0;">Completed shifts that have already been paid out</p>
        </div>
        ${paidFiltered.length ? html`
          <a href="${paidExportUrl}" class="btn btn-ghost btn-sm" download>
            ${raw(icons.download)} Download Paid (.xls)
          </a>` : ''}
      </div>

      ${paidFiltered.length ? html`
        <div class="card payouts-table-wrap">
          <table class="payouts-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Bank Details</th>
                <th class="num">Final Payout</th>
                <th>Event</th>
                <th>When</th>
                <th>Paid Date</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${paidFiltered.map((item) => {
                const adj = Math.round(((item.bonus_amount || 0) - (item.deduction || 0)) * 100) / 100;
                return html`
                  <tr>
                    <td>
                      <a href="#/crew/${item.worker_id}" class="payout-name-link"><b>${item.worker_name}</b></a>
                      ${item.chosen_roles || item.batch_label ? html`
                        <div class="small muted">${[item.batch_label, item.chosen_roles].filter(Boolean).join(' · ')}</div>` : ''}
                    </td>
                    <td>
                      ${item.bank_name && item.bank_account_no ? html`
                        <div><b>${item.bank_name}</b> · <span class="mono">${item.bank_account_no}</span></div>
                        <div class="small muted">${item.bank_account_name}</div>
                      ` : html`<span class="warn small">Missing bank details</span>`}
                    </td>
                    <td class="num">
                      <b>${money(item.final_amount)}</b>
                      ${adj !== 0 ? html`<div class="small ${adj < 0 ? 'warn' : 'checked'}">${adj > 0 ? `+${money(adj)}` : `−${money(Math.abs(adj))}`}</div>` : ''}
                    </td>
                    <td>
                      <a href="#/events/${item.event_id}" class="payout-event-link">${item.event_title}</a>
                    </td>
                    <td>
                      <div>${fmtDate(item.start_at)}</div>
                      <div class="small muted">${fmtTime(item.start_at)} – ${fmtTime(item.end_at)}</div>
                    </td>
                    <td>
                      <span class="chip chip-approved">Paid</span>
                      ${item.paid_at ? html`<div class="small muted" style="margin-top:3px;">${fmtDate(item.paid_at)}</div>` : ''}
                    </td>
                    <td>
                      <button type="button" class="btn btn-ghost btn-sm" data-mark-unpaid="${item.application_id}" data-worker="${item.worker_name}">Undo</button>
                    </td>
                  </tr>`;
              })}
            </tbody>
          </table>
        </div>
      ` : empty('No paid payouts yet', 'Marked payouts will appear here for record keeping.')}
    `);

    const searchIn = $('#payout-search', view);
    if (searchIn) searchIn.oninput = (ev) => {
      const pos = ev.target.selectionStart;
      query = ev.target.value;
      renderPage();
      const next = $('#payout-search', view);
      if (next) { next.focus(); if (typeof next.setSelectionRange === 'function') next.setSelectionRange(pos, pos); }
    };

    const evSel = $('#payout-event', view);
    if (evSel) evSel.onchange = (ev) => { eventFilter = ev.target.value; renderPage(); };

    const selAll = $('#payout-select-all', view);
    if (selAll) {
      selAll.indeterminate = someSelected;
      selAll.onchange = () => {
        if (selAll.checked) {
          for (const item of filtered) selectedIds.add(item.application_id);
        } else {
          selectedIds.clear();
        }
        renderPage();
      };
    }

    for (const cb of $$('[data-payout-select]', view)) {
      cb.onchange = () => {
        const id = Number(cb.dataset.payoutSelect);
        if (cb.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        renderPage();
      };
    }

    const clearBtn = $('#payout-clear-sel', view);
    if (clearBtn) clearBtn.onclick = () => { selectedIds.clear(); renderPage(); };

    const bulkBtn = $('#payout-bulk-paid', view);
    if (bulkBtn) {
      bulkBtn.onclick = () => {
        const ids = [...selectedIds];
        const today = new Date().toISOString().slice(0, 10);
        const m = modal(html`
          <h2>Mark ${ids.length} Shifts as Paid</h2>
          <p class="muted">Confirm payout for <b>${ids.length} selected part-timer${ids.length === 1 ? '' : 's'}</b> (${money(selectedTotal)}).</p>
          <form id="bulk-paid-form" class="form">
            <label class="field">
              <span class="label">Payment Date</span>
              <input type="date" name="paid_at" value="${today}" required>
            </label>
            <div class="form-actions">
              <button type="button" class="btn btn-ghost" data-close>Cancel</button>
              <button type="submit" class="btn btn-primary">Confirm Paid (${ids.length})</button>
            </div>
          </form>
        `);
        $('[data-close]', m.el).onclick = () => m.close();
        $('#bulk-paid-form', m.el).onsubmit = (ev) => {
          ev.preventDefault();
          const paidDate = ev.target.elements.paid_at.value;
          busy(ev.submitter, async () => {
            await api('/api/admin/applications/bulk-paid', {
              method: 'POST',
              body: { ids, paid_at: paidDate },
            });
            m.close();
            toast(`Marked ${ids.length} shift${ids.length === 1 ? '' : 's'} as paid`);
            await payoutsPage(view);
          });
        };
      };
    }

    for (const b of $$('[data-mark-paid]', view)) {
      b.onclick = () => {
        const appId = Number(b.dataset.markPaid);
        const wName = b.dataset.worker;
        const today = new Date().toISOString().slice(0, 10);
        const m = modal(html`
          <h2>Mark as Paid</h2>
          <p class="muted">Confirm payout for <b>${wName}</b>.</p>
          <form id="mark-paid-form" class="form">
            <label class="field">
              <span class="label">Payment Date</span>
              <input type="date" name="paid_at" value="${today}" required>
            </label>
            <div class="form-actions">
              <button type="button" class="btn btn-ghost" data-close>Cancel</button>
              <button type="submit" class="btn btn-primary">Confirm Paid</button>
            </div>
          </form>
        `);
        $('[data-close]', m.el).onclick = () => m.close();
        $('#mark-paid-form', m.el).onsubmit = (ev) => {
          ev.preventDefault();
          const paidDate = ev.target.elements.paid_at.value;
          busy(ev.submitter, async () => {
            await api(`/api/admin/applications/${appId}/paid`, {
              method: 'POST',
              body: { paid: true, paid_at: paidDate },
            });
            m.close();
            toast(`Marked ${wName} as paid`);
            await payoutsPage(view);
          });
        };
      };
    }

    for (const b of $$('[data-mark-unpaid]', view)) {
      b.onclick = async () => {
        const appId = Number(b.dataset.markUnpaid);
        const wName = b.dataset.worker;
        if (!(await confirmDialog({ title: 'Move back to unpaid?', body: `Mark ${wName}'s payout as unpaid again?`, okLabel: 'Mark Unpaid' }))) return;
        await busy(b, async () => {
          await api(`/api/admin/applications/${appId}/paid`, {
            method: 'POST',
            body: { paid: false },
          });
          toast(`Moved ${wName} back to unpaid`);
          await payoutsPage(view);
        });
      };
    }
  };

  renderPage();
}

const isLive = (e) => new Date(e.start_at) <= new Date() && new Date(e.end_at) > new Date();
const isEnded = (e) => new Date(e.end_at) <= new Date();
const eventStatusChip = (e) => (isEnded(e)
  ? html`<span class="chip">Ended</span>`
  : isLive(e)
    ? html`<span class="chip chip-live">Live now</span>`
    : statusChip(e.status));

// ---------------------------------------------------------------- events list

async function eventsList(view, prefetched) {
  const { events } = prefetched || await cachedApi('/api/admin/events', (fresh) => eventsList(view, fresh));
  const now = new Date();
  const upcoming = events.filter((e) => new Date(e.end_at) > now).reverse();
  const past = events.filter((e) => new Date(e.end_at) <= now);
  const pendingTotal = upcoming.reduce((n, e) => n + e.pending_count, 0);

  const card = (e) => html`
    <a class="card event-card" href="#/events/${e.id}">
      <div class="event-card-head">
        <h3>${e.title}</h3>
        ${eventStatusChip(e)}
      </div>
      <div class="meta">
        <span class="meta-datetime">${raw(icons.clock)} ${fmtRange(e.start_at, e.end_at)}</span>
        <span>${raw(icons.pin)}${e.location_name}</span>
        <span>${raw(icons.cash)}${payLabel(e)}</span>
      </div>
      <div class="event-card-foot">
        <span class="fill"><span class="fill-bar"><span style="width:${Math.min(100, (e.approved_count / e.slots) * 100)}%"></span></span>
          ${e.approved_count}/${e.slots} crew</span>
        ${e.pending_count ? html`<span class="chip chip-pending">${e.pending_count} to review</span>` : ''}
        ${isLive(e) ? html`<span class="muted">${e.checked_in_count} checked in</span>` : ''}
        ${e.min_rank !== 'rookie' ? rankBadge(rankByKey(e.min_rank)) : ''}
      </div>
    </a>`;

  mount(view, html`
    <div class="page-head">
      <div><h1>Events</h1><p class="muted">${upcoming.length} upcoming${pendingTotal ? html` · <b>${pendingTotal} applications</b> waiting for you` : ''}</p></div>
      <a class="btn btn-primary" href="#/events/new">${raw(icons.plus)} New event</a>
    </div>
    ${events.length === 0 ? empty('No events yet', 'Create your first event: set the place, time, pay and dress code, then crew can apply.',
      html`<a class="btn btn-primary" href="#/events/new">${raw(icons.plus)} Create event</a>`) : ''}
    ${upcoming.length ? html`<h2 class="section-title">Upcoming &amp; live</h2><div class="grid">${upcoming.map(card)}</div>` : ''}
    ${past.length ? html`<h2 class="section-title">Past</h2><div class="grid grid-muted">${past.map(card)}</div>` : ''}`);
}

// ---------------------------------------------------------------- create / edit

export const SKILL_PRESETS = ['Sales', 'Promotion', 'Product sampling', 'Usher', 'Crowd control', 'Event setup',
  'MC / Host', 'Cashier', 'Customer service', 'Booth crew', 'Flyering', 'Driving'];
export const LANGUAGE_PRESETS = ['English', 'Malay', 'Chinese (Mandarin)', 'Cantonese', 'Hokkien', 'Tamil'];
const splitTags = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

/** Tick-box chips: the presets plus any custom tags already on the event (those come ticked). */
const tagOptions = (name, presets, current) => {
  const have = splitTags(current);
  const custom = have.filter((s) => !presets.includes(s));
  return [...presets, ...custom].map((s) => html`<label class="tag-opt"><input type="checkbox" name="${name}" value="${s}" ${have.includes(s) ? 'checked' : ''}><span>${s}</span></label>`);
};

const DRESS_PRESETS = ['Black T-shirt', 'All black', 'White shirt, black pants', 'Smart casual', 'Formal', 'Closed shoes', 'Uniform provided'];

async function eventForm(view, id) {
  let e;
  let existingTasks = [];
  const presetsPromise = cachedApi('/api/admin/task-presets').then((r) => r.presets || []).catch(() => []);
  let taskPresets = [];
  if (id) {
    const [evData, loadedPresets] = await Promise.all([api(`/api/admin/events/${id}`), presetsPromise]);
    e = evData.event;
    existingTasks = evData.tasks || [];
    taskPresets = loadedPresets;
  } else {
    taskPresets = await presetsPromise;
    const start = new Date(); start.setDate(start.getDate() + 1); start.setHours(10, 0, 0, 0);
    const end = new Date(start); end.setHours(18);
    e = { title: '', description: '', location_name: '', lat: null, lng: null, radius_m: 200,
      start_at: start.toISOString(), end_at: end.toISOString(), pay: '', pay_unit: 'hour',
      dress_code: '', slots: 5, min_rank: 'rookie', status: 'open',
      skills: '', languages: '', payment_days: 14, terms: state.meta.defaultTerms, deduction_rules: null,
      category: 'Event', batches: 1, call_time_min: 30, outfit_head_to_toe: '', required_certs: '',
      venue_type: 'outdoor', pic_name: '', pic_phone: '', rundown: '', checklists: '', quantity_targets: '',
      whatsapp_group_link: '', telegram_chat_id: '', briefing_required: 1, briefing_at: '', briefing_note: '' };
  }

  mount(view, html`
    <a class="back" href="${id ? `#/events/${id}` : '#/events'}">${raw(icons.back)} Back</a>
    <div class="page-head"><h1>${id ? 'Edit event' : 'New event'}</h1></div>
    <form id="ev-form" class="form form-cols" novalidate>
      <div class="form-col">
      <section class="card form-section">
        <h2>Basics &amp; Categorization</h2>
        <label class="field"><span class="label">Event / campaign title</span>
          <input name="title" value="${e.title}" placeholder="e.g. Mall Roadshow — Product Sampling" required></label>
        
        <div class="field-row">
          <label class="field"><span class="label">Job Category</span>
            <select name="category">
              ${['Mascot', 'Flyering', 'Event', 'Promote'].map((c) => html`<option value="${c}" ${(e.category || 'Event') === c ? 'selected' : ''}>${c}</option>`)}
            </select>
          </label>
          <label class="field"><span class="label">Batch count</span>
            <select name="batches">
              ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((b) => html`<option value="${b}" ${(e.batches || 1) === b ? 'selected' : ''}>${b} Batch${b > 1 ? 'es' : ''}</option>`)}
            </select>
          </label>
        </div>

        <div class="field-row">
          <label class="field"><span class="label">Person-in-Charge (PIC) Name</span>
            <input name="pic_name" value="${e.pic_name || ''}" placeholder="e.g. Lead Supervisor or Organiser Name">
          </label>
          <label class="field"><span class="label">PIC Phone / WhatsApp</span>
            <input name="pic_phone" value="${e.pic_phone || ''}" placeholder="e.g. +60 12-345 6789">
          </label>
        </div>

        <label class="field"><span class="label">Job description</span>
          <textarea name="description" rows="4" placeholder="What will crew do? Briefing time, meals, breaks…">${e.description}</textarea></label>
        <div class="field-row" id="single-schedule-row">
          <label class="field"><span class="label">Start</span><input type="datetime-local" name="start_at" value="${toLocalInput(e.start_at)}" required></label>
          <label class="field"><span class="label">End</span><input type="datetime-local" name="end_at" value="${toLocalInput(e.end_at)}" required></label>
        </div>
        <div id="batch-schedules-wrap" class="batch-schedules-wrap" hidden></div>
        <div class="field-row">
          <label class="field"><span class="label">Call Time (Minutes prior · Unpaid)</span>
            <input type="number" name="call_time_min" min="0" max="180" value="${e.call_time_min ?? 30}" placeholder="30">
            <span class="hint">Crew must report early for briefing. Call time is unpaid.</span>
          </label>
          <div class="field">
            <span class="label">Expected Payout (${state.meta.currency})</span>
            <div class="field-row" style="margin: 0;">
              <input type="number" name="pay" min="0" step="0.01" value="${e.pay}" placeholder="0.00" required>
              <select name="pay_unit">${['hour', 'day', 'shift'].map((u) => html`<option value="${u}" ${e.pay_unit === u ? 'selected' : ''}>${u}</option>`)}</select>
            </div>
          </div>
        </div>
        <div class="field-row">
          <label class="field" id="single-slots-field"><span class="label">Crew needed</span><input type="number" name="slots" min="1" max="1000" value="${e.slots}" required></label>
          <label class="field"><span class="label">Minimum rank</span>
            <select name="min_rank">${[...state.meta.ranks].reverse().map((r) =>
              html`<option value="${r.key}" ${e.min_rank === r.key ? 'selected' : ''}>${r.key === 'rookie' ? 'Anyone (Rookie+)' : `${r.name} and above`}</option>`)}</select></label>
        </div>
        ${textareaWithChips({
          name: 'outfit_head_to_toe',
          label: 'Head-to-Toe Outfit Requirements',
          placeholder: 'e.g. Plain black polo, black formal trousers, black covered formal shoes (strictly no sneakers)',
          chips: DRESS_PRESETS,
          value: e.outfit_head_to_toe || e.dress_code || '',
          rows: 3,
        })}
        ${textareaWithChips({
          name: 'required_certs',
          label: 'Required Documents / Certifications',
          placeholder: 'e.g. Typhoid cert, Food handling (LPM), Driving license (D/B2), IC copy',
          chips: ['Typhoid cert', 'Food handling (LPM)', 'Driving license (D/B2)', 'First Aid / CPR', 'Emcee / Hosting', 'AV / Sound setup', 'Photography / Video', 'Valid IC copy'],
          value: e.required_certs || '',
          rows: 2,
        })}
        ${id ? html`<label class="field field-inline"><input type="checkbox" name="open" ${e.status === 'open' ? 'checked' : ''}>
          <span>Open for applications</span></label>` : ''}
      </section>

      <section class="card form-section">
        <h2>Shift Execution: Rundown, Checklists &amp; Quantities</h2>
        <div class="field">
          <label class="field field-inline" style="margin:0;">
            <input type="checkbox" id="toggle-rundown">
            <span><strong>Include Chronological Event Rundown</strong> <small class="muted">(optional)</small></span>
          </label>
          <div id="rundown-section-body" hidden style="margin-top:8px;">
            <span class="hint" style="display:block;margin-bottom:4px;">Call, start &amp; end times sync automatically with your shift schedule. Add breaks or milestones in between.</span>
            <div id="rundown-builder-list" class="rundown-timeline-editor"></div>
            <div class="tag-pick" id="rundown-presets" style="margin-top:6px;">
              <button type="button" class="btn btn-primary btn-sm" id="rundown-add">+ Add block</button>
              <button type="button" class="btn btn-ghost btn-sm" data-rundown-preset="Lunch / Break Rotation|30 min staggered break">+ Lunch / Break</button>
              <button type="button" class="btn btn-ghost btn-sm" data-rundown-preset="Peak Crowd / Main Activation|All crew at assigned posts">+ Peak Activation</button>
              <button type="button" class="btn btn-ghost btn-sm" data-rundown-preset="Mid-Shift Check &amp; Stock Refill|Update live quantity tally">+ Mid-Shift Check</button>
              <button type="button" class="btn btn-ghost btn-sm" id="rundown-reset-sync" hidden>↻ Restore Start &amp; End</button>
            </div>
          </div>
        </div>

        <div class="field">
          <span class="label">Quantity Reporting Targets <small class="muted">(optional)</small></span>
          <div class="tag-pick" id="qty-preset-bar">
            ${['Flyers Distributed', 'Samples Handed Out', 'Customer Leads'].map((qName) => html`
              <button type="button" class="btn btn-ghost btn-sm" data-qty-preset="${qName}">+ ${qName}</button>
            `)}
            <button type="button" class="btn btn-ghost btn-sm" id="qty-other-toggle">+ Other</button>
          </div>
          <div class="add-row" id="qty-other-row" hidden style="margin-top:4px;">
            <input id="qty-other-name" placeholder="Describe item (e.g. Booth Visitors, Redemptions)">
            <input id="qty-other-target" type="number" min="1" placeholder="Out of (opt.)" style="max-width:120px;">
            <button type="button" class="btn btn-ghost btn-sm" id="qty-other-add">Add</button>
          </div>
          <div id="qty-targets-list" style="display:flex;flex-direction:column;gap:8px;margin-top:4px;"></div>
          <span class="hint">Choose items crew will count during the shift, with an optional target (e.g. out of 500).</span>
        </div>
      </section>

      <section class="card form-section">
        <h2>Who you need</h2>
        <div class="field"><span class="label">Skills / job type</span>
          <div class="tag-pick" id="pick-skill">${tagOptions('skill', SKILL_PRESETS, e.skills)}</div>
          <div class="add-row"><input name="skills_other" placeholder="Add another skill (e.g. Barista, Photography)">
            <button type="button" class="btn btn-ghost btn-sm" data-add="skill">+ Add</button></div></div>
        <div class="field"><span class="label">Languages they must speak</span>
          <div class="tag-pick" id="pick-language">${tagOptions('language', LANGUAGE_PRESETS, e.languages)}</div>
          <div class="add-row"><input name="languages_other" placeholder="Add another language (e.g. Japanese)">
            <button type="button" class="btn btn-ghost btn-sm" data-add="language">+ Add</button></div>
          <span class="hint">Leave everything unticked if any language is fine.</span></div>
      </section>
      </div>

      <div class="form-col">
      <section class="card form-section">
        <h2>Location &amp; Geofencing</h2>
        <label class="field"><span class="label">Venue Type &amp; Geofence Preset</span>
          <select name="venue_type" id="venue-preset">
            <option value="outdoor" ${(e.venue_type || 'outdoor') === 'outdoor' ? 'selected' : ''}>Outdoor Booth / Street Event (80m radius)</option>
            <option value="indoor" ${(e.venue_type || 'outdoor') === 'indoor' ? 'selected' : ''}>Standard Indoor / Plaza (150m radius)</option>
            <option value="mall" ${(e.venue_type || 'outdoor') === 'mall' ? 'selected' : ''}>Shopping Mall / Multi-Wing (350m radius)</option>
            <option value="convention" ${(e.venue_type || 'outdoor') === 'convention' ? 'selected' : ''}>Convention Centre / Expo Arena (600m radius)</option>
            <option value="custom" ${(e.venue_type || 'outdoor') === 'custom' ? 'selected' : ''}>Custom Radius</option>
          </select>
        </label>
        <label class="field"><span class="label">Location name / address</span>
          <input name="location_name" value="${e.location_name}" placeholder="e.g. Main Atrium, City Mall" required></label>
        <div class="search-row">
          <input id="geo-q" placeholder="Search an address to move the pin…">
          <button type="button" class="btn btn-ghost" id="geo-go">Search</button>
          <button type="button" class="btn btn-ghost" id="geo-me">Use my location</button>
        </div>
        <div id="geo-results" class="geo-results"></div>
        <div id="picker" class="map map-tall"></div>
        <p class="hint" id="pin-hint">${e.lat != null ? '' : 'Click the map to drop a pin where crew should check in.'}</p>
        <label class="field"><span class="label">Check-in radius: <b id="radius-val">${e.radius_m} m</b></span>
          <input type="range" name="radius_m" id="radius-input" min="30" max="1000" step="10" value="${e.radius_m}">
          <span class="hint">Crew can only check in when their phone's live GPS dot is inside this circle.</span></label>
      </section>

      <section class="card form-section">
        <h2>Mandatory Briefing</h2>
        <label class="check" style="margin:0;">
          <input type="checkbox" name="briefing_required" id="briefing-req-cb" ${e.briefing_required !== 0 ? 'checked' : ''}>
          <span>Require mandatory briefing</span>
        </label>
        <div id="briefing-fields" ${e.briefing_required === 0 ? 'hidden' : ''} style="display:flex;flex-direction:column;gap:12px;">
          <label class="field">
            <span class="label">Briefing Date &amp; Time <small class="muted">(optional)</small></span>
            <input type="datetime-local" name="briefing_at" value="${e.briefing_at ? toLocalInput(e.briefing_at) : ''}">
            <span class="hint">Leave blank to hold briefing at Call Time, or set a specific date &amp; time.</span>
          </label>
          <label class="field">
            <span class="label">Briefing Location / Link / Notes <small class="muted">(optional)</small></span>
            <input name="briefing_note" value="${e.briefing_note || ''}" placeholder="e.g. Main entrance booth, or Google Meet / Zoom link">
          </label>
        </div>
      </section>

      <section class="card form-section">
        <div class="row-between" style="align-items:center;">
          <h2 style="margin:0;">Shift Tasks <small class="muted" style="font-size:.78rem;font-weight:500;">(Checklist, Photo &amp; Drive)</small></h2>
          <button type="button" class="btn btn-ghost btn-sm" id="form-add-task">${raw(icons.plus)} Custom task</button>
        </div>
        <p class="hint" style="margin:0;">Add tap-to-tick SOPs (with optional photo), required photo checks, or Google Drive uploads. Tap a saved preset or create your own:</p>
        <div class="tag-pick" id="form-task-presets"></div>
        <div id="form-tasks-list" style="display:flex;flex-direction:column;gap:8px;"></div>
      </section>

      <section class="card form-section">
        <h2>Payment &amp; rules</h2>
        <label class="field"><span class="label">Payment is made</span>
          <span class="inline-num"><input type="number" name="payment_days" min="0" max="120" value="${e.payment_days ?? 14}"> days after the event ends</span></label>
        <label class="field"><span class="label">Terms &amp; conditions (one rule per line)</span>
          <textarea name="terms" rows="8" placeholder="e.g. Late check-in: RM10 deducted for every 15 minutes late">${e.terms || ''}</textarea></label>
        <span class="hint">Part-timers must tick “I agree” to these before they can apply. <button type="button" class="link-btn" id="terms-default">Use the default rules</button></span>
        <div class="field"><span class="label">Deductions (${state.meta.currency})</span>
          <div class="ded-list" id="ded-list"></div>
          <div class="row"><button type="button" class="btn btn-ghost btn-sm" id="ded-add">${raw(icons.plus)} Add deduction</button>
            <button type="button" class="btn btn-ghost btn-sm" id="ded-late">${raw(icons.plus)} Add late rule</button></div>
          <span class="hint">Part-timers see these amounts in a pay calculator before applying. When you deduct pay, you pick from this list.</span></div>
      </section>

      <section class="card form-section">
        <h2>Group Chats &amp; Bot Automations</h2>
        <label class="field"><span class="label">WhatsApp Group Link</span>
          <input name="whatsapp_group_link" value="${e.whatsapp_group_link || ''}" placeholder="https://chat.whatsapp.com/...">
          <span class="hint">Approved crew see a direct button on their dashboard to join this WhatsApp briefing group.</span>
        </label>
        <label class="field"><span class="label">Telegram Chat ID (Channel or Group)</span>
          <input name="telegram_chat_id" value="${e.telegram_chat_id || ''}" placeholder="e.g. -1001234567890">
          <span class="hint">Send instant broadcast announcements to your Telegram group directly from this organiser dashboard.</span>
        </label>
      </section>
      </div>

      <div class="form-actions">
        <a class="btn btn-ghost" href="${id ? `#/events/${id}` : '#/events'}">Cancel</a>
        <button class="btn btn-primary" type="submit">${id ? 'Save changes' : 'Create event'}</button>
      </div>
    </form>`);

  const form = $('#ev-form');
  const briefCb = $('#briefing-req-cb', form);
  const briefFields = $('#briefing-fields', form);
  if (briefCb && briefFields) {
    briefCb.onchange = () => { briefFields.hidden = !briefCb.checked; };
  }

  let qtyTargetsList = [];
  try {
    const parsedQty = typeof e.quantity_targets === 'string'
      ? JSON.parse(e.quantity_targets || '[]')
      : (Array.isArray(e.quantity_targets) ? e.quantity_targets : []);
    qtyTargetsList = parsedQty.map((q) => (typeof q === 'string'
      ? { name: q, target: null }
      : { name: q?.name || q?.label || '', target: q?.target ? Number(q.target) : null })).filter((q) => q.name);
  } catch { qtyTargetsList = []; }

  const renderQtyTargets = () => {
    const box = $('#qty-targets-list', form);
    if (!box) return;
    mount(box, qtyTargetsList.length ? qtyTargetsList.map((q, idx) => html`
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--surface-2);flex-wrap:wrap;">
        <b style="flex:1;min-width:140px;">${q.name}</b>
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:.82rem;" class="muted">
          <span>Out of:</span>
          <input type="number" min="1" data-qty-target-idx="${idx}" value="${q.target || ''}" placeholder="No limit" style="width:95px;padding:4px 8px;font-size:.82rem;">
        </label>
        <button type="button" class="btn btn-ghost btn-sm" data-rm-qty="${idx}" title="Remove">×</button>
      </div>`) : html`<span class="muted small">No quantity targets selected (defaults will be used if empty).</span>`);

    for (const inp of $$('[data-qty-target-idx]', box)) {
      inp.oninput = () => {
        const idx = Number(inp.dataset.qtyTargetIdx);
        qtyTargetsList[idx].target = inp.value ? Math.max(1, Number(inp.value)) : null;
      };
    }
    for (const rb of $$('[data-rm-qty]', box)) {
      rb.onclick = () => {
        qtyTargetsList.splice(Number(rb.dataset.rmQty), 1);
        renderQtyTargets();
      };
    }
  };
  renderQtyTargets();

  for (const pb of $$('[data-qty-preset]', form)) {
    pb.onclick = () => {
      const name = pb.dataset.qtyPreset;
      if (qtyTargetsList.some((q) => q.name.toLowerCase() === name.toLowerCase())) {
        return toast(`"${name}" is already added.`);
      }
      qtyTargetsList.push({ name, target: null });
      renderQtyTargets();
    };
  }
  const otherToggle = $('#qty-other-toggle', form);
  const otherRow = $('#qty-other-row', form);
  if (otherToggle && otherRow) {
    otherToggle.onclick = () => {
      otherRow.hidden = !otherRow.hidden;
      if (!otherRow.hidden) $('#qty-other-name', form)?.focus();
    };
  }
  const otherAddBtn = $('#qty-other-add', form);
  if (otherAddBtn) {
    otherAddBtn.onclick = () => {
      const nameIn = $('#qty-other-name', form);
      const targetIn = $('#qty-other-target', form);
      const name = nameIn?.value?.trim();
      if (!name) return toast('Enter a description for the item.', 'error');
      if (qtyTargetsList.some((q) => q.name.toLowerCase() === name.toLowerCase())) {
        return toast(`"${name}" is already added.`);
      }
      const target = targetIn?.value ? Math.max(1, Number(targetIn.value)) : null;
      qtyTargetsList.push({ name, target });
      nameIn.value = '';
      if (targetIn) targetIn.value = '';
      renderQtyTargets();
    };
  }

  const queuedTasks = [];
  const taskTypeLabel = (t) => (t.task_type === 'drive' ? 'Google Drive' : t.task_type === 'check' ? 'Checkbox (opt. photo)' : 'Photo required');
  const renderFormTasks = () => {
    const box = $('#form-tasks-list', form);
    if (!box) return;
    const allShown = [
      ...existingTasks.map((t) => ({ ...t, isExisting: true })),
      ...queuedTasks.map((t, idx) => ({ ...t, qIdx: idx, isExisting: false })),
    ];
    mount(box, allShown.length ? allShown.map((t) => html`
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--surface-2);flex-wrap:wrap;">
        <div style="min-width:0;flex:1;">
          <b>${t.title}</b>
          <small class="muted" style="display:block;">${taskTypeLabel(t)}${t.repeat_min ? ` · Every ${t.repeat_min}m` : t.due_min ? ` · ${t.due_min}m in` : ''}</small>
        </div>
        ${t.isExisting
          ? html`<span class="chip">Saved</span>`
          : html`<div style="display:flex;align-items:center;gap:6px;">
              <select class="form-task-type-sel" data-qtask-type="${t.qIdx}" style="padding:4px 8px;font-size:.8rem;width:auto;">
                <option value="check" ${t.task_type === 'check' ? 'selected' : ''}>Checkbox</option>
                <option value="photo" ${t.task_type === 'photo' ? 'selected' : ''}>Photo</option>
                <option value="drive" ${t.task_type === 'drive' ? 'selected' : ''}>Drive</option>
              </select>
              <button type="button" class="btn btn-ghost btn-sm" data-rm-qtask="${t.qIdx}" title="Remove">×</button>
            </div>`}
      </div>`) : html`<span class="muted small">No shift tasks added yet (optional).</span>`);

    for (const sel of $$('[data-qtask-type]', box)) {
      sel.onchange = () => {
        const idx = Number(sel.dataset.qtaskType);
        const nextType = sel.value;
        if (nextType === 'drive' && !queuedTasks[idx].drive_url) {
          const url = prompt('Enter the Google Drive folder URL (https://...):', 'https://drive.google.com/');
          if (!url || !/^https?:\/\//i.test(url.trim())) {
            toast('Valid Google Drive URL starting with https:// is required.', 'error');
            renderFormTasks();
            return;
          }
          queuedTasks[idx].drive_url = url.trim();
        }
        queuedTasks[idx].task_type = nextType;
        renderFormTasks();
      };
    }
    for (const rb of $$('[data-rm-qtask]', box)) {
      rb.onclick = () => {
        queuedTasks.splice(Number(rb.dataset.rmQtask), 1);
        renderFormTasks();
      };
    }
  };
  renderFormTasks();

  const renderTaskPresets = () => {
    const box = $('#form-task-presets', form);
    if (!box) return;
    mount(box, taskPresets.length ? taskPresets.map((p, i) => html`
      <span class="preset-chip-group" style="display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:999px;overflow:hidden;">
        <button type="button" class="btn btn-ghost btn-sm" data-form-preset="${i}" style="border:0;border-radius:0;">+ ${p.title}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-del-preset="${i}" title="Delete reusable preset" aria-label="Delete preset" style="border:0;border-left:1px solid var(--line);border-radius:0;padding:4px 8px;color:var(--muted);">×</button>
      </span>`) : html`<span class="muted small">No saved presets yet. Click <b>+ Custom task</b> and tick <b>Save as reusable preset</b>.</span>`);

    for (const pb of $$('[data-form-preset]', box)) {
      pb.onclick = () => {
        const p = taskPresets[Number(pb.dataset.formPreset)];
        if (!p) return;
        if (existingTasks.some((t) => t.title === p.title) || queuedTasks.some((t) => t.title === p.title)) {
          return toast(`"${p.title}" is already added.`);
        }
        queuedTasks.push({
          title: p.title,
          instructions: p.instructions || '',
          due_min: p.due_min ?? null,
          repeat_min: p.repeat_min ?? null,
          drive_url: p.drive_url || null,
          task_type: p.task_type || 'photo',
        });
        renderFormTasks();
      };
    }
    for (const dbBtn of $$('[data-del-preset]', box)) {
      dbBtn.onclick = async () => {
        const idx = Number(dbBtn.dataset.delPreset);
        const removed = taskPresets[idx];
        taskPresets.splice(idx, 1);
        renderTaskPresets();
        try {
          await api('/api/admin/task-presets', { method: 'PUT', body: { presets: taskPresets } });
          toast(`Removed "${removed.title}" from saved presets`);
        } catch (err) {
          toast(err.message || 'Could not delete preset', 'error');
        }
      };
    }
  };
  renderTaskPresets();

  const customTaskBtn = $('#form-add-task', form);
  if (customTaskBtn) {
    customTaskBtn.onclick = () => {
      const m = modal(html`
        <h2>Add Shift Task</h2>
        <form id="qtask-form" class="form">
          <label class="field"><span class="label">Completion Method</span>
            <select name="task_type">
              <option value="check">Checkbox (tap to tick · optional photo)</option>
              <option value="photo">Photo required (in-app camera)</option>
              <option value="drive">Google Drive upload (link)</option>
            </select>
          </label>
          <label class="field"><span class="label">Task Title *</span>
            <input name="title" required placeholder="e.g. Selfie at booth">
          </label>
          <label class="field" id="qtask-drive-wrap" hidden><span class="label">Google Drive Folder Link *</span>
            <input name="drive_url" type="url" placeholder="https://drive.google.com/drive/folders/...">
          </label>
          <label class="field"><span class="label">Instructions <small class="muted">(optional)</small></span>
            <textarea name="instructions" rows="2" placeholder="What should crew show or upload?"></textarea>
          </label>
          <div class="field-row">
            <label class="field"><span class="label">Due (mins after start)</span>
              <input name="due_min" type="number" min="0" placeholder="Optional">
            </label>
            <label class="field"><span class="label">Repeat every (mins)</span>
              <input name="repeat_min" type="number" min="5" placeholder="Optional">
            </label>
          </div>
          <label class="field field-inline">
            <input type="checkbox" name="save_preset">
            <span>Save as reusable preset for future events</span>
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" data-close>Cancel</button>
            <button type="submit" class="btn btn-primary">Add to Event</button>
          </div>
        </form>
      `);
      const qf = $('#qtask-form', m.el);
      $('[data-close]', m.el).onclick = () => m.close();
      qf.elements.task_type.onchange = () => {
        $('#qtask-drive-wrap', m.el).hidden = qf.elements.task_type.value !== 'drive';
      };
      qf.onsubmit = async (ev) => {
        ev.preventDefault();
        const tType = qf.elements.task_type.value;
        const driveUrl = qf.elements.drive_url.value.trim();
        if (tType === 'drive' && !driveUrl) return toast('Enter the Google Drive link.', 'error');
        const newTask = {
          task_type: tType,
          drive_url: tType === 'drive' ? driveUrl : null,
          title: qf.elements.title.value.trim(),
          instructions: qf.elements.instructions.value.trim(),
          due_min: qf.elements.due_min.value ? Number(qf.elements.due_min.value) : null,
          repeat_min: qf.elements.repeat_min.value ? Number(qf.elements.repeat_min.value) : null,
        };
        queuedTasks.push(newTask);
        if (qf.elements.save_preset?.checked) {
          if (!taskPresets.some((p) => p.title.toLowerCase() === newTask.title.toLowerCase())) {
            taskPresets.push({ ...newTask });
            try {
              await api('/api/admin/task-presets', { method: 'PUT', body: { presets: taskPresets } });
              renderTaskPresets();
              toast(`Saved "${newTask.title}" as a reusable preset`);
            } catch {}
          }
        }
        m.close();
        renderFormTasks();
      };
    };
  }
  let existingBatches = [];
  try {
    existingBatches = Array.isArray(e.batch_schedules) ? e.batch_schedules : JSON.parse(e.batch_schedules || '[]');
  } catch { existingBatches = []; }

  const renderBatchInputs = () => {
    // Preserve any edits already typed into existing batch rows before re-rendering
    const currentRows = [...$$('[data-batch-row]', form)];
    if (currentRows.length) {
      existingBatches = currentRows.map((row, idx) => ({
        batch: idx + 1,
        label: row.querySelector('.batch-label').value.trim() || `Batch ${idx + 1}`,
        roles: row.querySelector('.batch-roles').value.trim(),
        start_at: row.querySelector('.batch-start').value,
        end_at: row.querySelector('.batch-end').value,
        slots: Number(row.querySelector('.batch-slots').value) || 1,
      }));
    }

    const count = Number(form.elements.batches.value) || 1;
    const wrap = $('#batch-schedules-wrap');
    const singleSched = $('#single-schedule-row');
    const singleSlots = $('#single-slots-field');
    if (count <= 1) {
      wrap.hidden = true;
      mount(wrap, '');
      singleSched.hidden = false;
      singleSlots.hidden = false;
      return;
    }
    wrap.hidden = false;
    singleSched.hidden = true;
    singleSlots.hidden = true;

    const baseStart = form.elements.start_at.value || toLocalInput(e.start_at);
    const baseEnd = form.elements.end_at.value || toLocalInput(e.end_at);
    const baseSlots = Math.max(1, Math.ceil((Number(form.elements.slots.value) || 4) / count));

    const rows = Array.from({ length: count }, (_, idx) => {
      const saved = existingBatches[idx] || {};
      const startVal = saved.start_at
        ? (saved.start_at.includes('T') && saved.start_at.length <= 16 ? saved.start_at : toLocalInput(saved.start_at))
        : baseStart;
      const endVal = saved.end_at
        ? (saved.end_at.includes('T') && saved.end_at.length <= 16 ? saved.end_at : toLocalInput(saved.end_at))
        : baseEnd;
      return {
        batch: idx + 1,
        label: saved.label || `Batch ${idx + 1}`,
        roles: saved.roles || '',
        start_at: startVal,
        end_at: endVal,
        slots: saved.slots || baseSlots,
      };
    });

    mount(wrap, html`
      <div class="batch-editor-header">
        <span class="label">Batch Schedules, Roles &amp; Slots (${count} Batches)</span>
        <span class="hint">Part-timers see one event post and pick their preferred batch. Leave roles blank to use the main event roles.</span>
      </div>
      <div class="batch-editor-grid">
        ${rows.map((r) => html`
          <div class="batch-editor-row" data-batch-row="${r.batch}">
            <div class="field-row">
              <label class="field">
                <span class="label">Batch ${r.batch} Label</span>
                <input class="batch-label" value="${r.label}" maxlength="60" placeholder="e.g. Batch ${r.batch} (Morning)">
              </label>
              <label class="field">
                <span class="label">Crew Slots</span>
                <input class="batch-slots" type="number" min="1" max="1000" value="${r.slots}" required>
              </label>
            </div>
            <label class="field">
              <span class="label">Role / Skills for Batch ${r.batch} (optional)</span>
              <input class="batch-roles" value="${r.roles}" maxlength="200" placeholder="e.g. Flyering, Marketing, Setup Crew">
            </label>
            <div class="field-row">
              <label class="field">
                <span class="label">Start</span>
                <input class="batch-start" type="datetime-local" value="${r.start_at}" required>
              </label>
              <label class="field">
                <span class="label">End</span>
                <input class="batch-end" type="datetime-local" value="${r.end_at}" required>
              </label>
            </div>
          </div>
        `)}
      </div>
    `);
  };
  form.elements.batches.onchange = () => { renderBatchInputs(); syncRundownAnchors(); };
  renderBatchInputs();

  // ---- Chronological Event Rundown Builder ----
  const toMinutes = (hhmm) => {
    const [h, m] = String(hhmm || '09:00').split(':').map(Number);
    return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
  };
  const fromMinutes = (min) => {
    const w = ((Math.round(min) % 1440) + 1440) % 1440;
    return `${String(Math.floor(w / 60)).padStart(2, '0')}:${String(w % 60).padStart(2, '0')}`;
  };
  const fmt12h = (hhmm) => {
    const [h, m] = String(hhmm || '00:00').split(':').map(Number);
    const ampm = h >= 12 ? 'pm' : 'am';
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
  };
  const hhmmFromInput = (val, fallbackIso) => {
    const s = val || toLocalInput(fallbackIso);
    const m = String(s || '').match(/T(\d{2}:\d{2})/);
    return m ? m[1] : '09:00';
  };
  const getShiftWindow = () => {
    const batchCount = Number(form.elements.batches?.value) || 1;
    let startVal = form.elements.start_at?.value || toLocalInput(e.start_at);
    let endVal = form.elements.end_at?.value || toLocalInput(e.end_at);
    if (batchCount > 1) {
      const bStarts = [...$$('.batch-start', form)].map((i) => i.value).filter(Boolean).sort();
      const bEnds = [...$$('.batch-end', form)].map((i) => i.value).filter(Boolean).sort();
      if (bStarts.length) startVal = bStarts[0];
      if (bEnds.length) endVal = bEnds[bEnds.length - 1];
    }
    const startHHMM = hhmmFromInput(startVal, e.start_at);
    const endHHMM = hhmmFromInput(endVal, e.end_at);
    const callMin = Math.max(0, Number(form.elements.call_time_min?.value ?? 30) || 0);
    const callHHMM = callMin > 0 ? fromMinutes(toMinutes(startHHMM) - callMin) : startHHMM;
    return { startHHMM, endHHMM, callHHMM, callMin };
  };

  let hasSavedRundown = false;
  let rundownItems = (() => {
    const win = getShiftWindow();
    let parsed = [];
    try {
      if (typeof e.rundown === 'string' && e.rundown.trim().startsWith('[')) {
        parsed = JSON.parse(e.rundown);
      } else if (typeof e.rundown === 'string' && e.rundown.trim()) {
        parsed = e.rundown.trim().split('\n').map((line) => {
          const parts = line.split('-').map((s) => s.trim());
          return { time: parts[0] || win.startHHMM, title: parts[1] || 'Rundown Item', note: parts.slice(2).join(' - ') || '' };
        });
      }
    } catch {}
    if (Array.isArray(parsed) && parsed.length) {
      hasSavedRundown = true;
      return parsed.map((r) => {
        const t = String(r.title || '').toLowerCase();
        let kind = r.kind || null;
        if (!kind) {
          if (t.includes('call time')) kind = 'call';
          else if (t.includes('shift start')) kind = 'start';
          else if (t.includes('shift end')) kind = 'end';
        }
        return { time: r.time || win.startHHMM, title: r.title || '', note: r.note || '', kind };
      });
    }
    const defaults = [];
    if (win.callMin > 0) {
      defaults.push({ time: win.callHHMM, title: 'Call Time & Briefing', note: 'Mandatory briefing & attire check', kind: 'call' });
    }
    defaults.push({ time: win.startHHMM, title: 'Shift Starts', note: 'Station setup & post check-in', kind: 'start' });
    defaults.push({ time: win.endHHMM, title: 'Shift Ends', note: 'Final tally & checkout', kind: 'end' });
    return defaults;
  })();

  const rundownToggle = $('#toggle-rundown', form);
  const rundownBody = $('#rundown-section-body', form);
  if (rundownToggle && rundownBody) {
    rundownToggle.checked = hasSavedRundown;
    rundownBody.hidden = !hasSavedRundown;
    rundownToggle.onchange = () => {
      rundownBody.hidden = !rundownToggle.checked;
      if (rundownToggle.checked) syncRundownAnchors();
    };
  }

  const sortRundown = () => {
    const win = getShiftWindow();
    const base = toMinutes(win.callMin > 0 ? win.callHHMM : win.startHHMM);
    const relMin = (t) => {
      const m = toMinutes(t);
      return m < base - 120 ? m + 1440 : m;
    };
    const kindOrder = { call: 0, start: 1, end: 3 };
    rundownItems.sort((a, b) => {
      const diff = relMin(a.time) - relMin(b.time);
      if (diff !== 0) return diff;
      return (kindOrder[a.kind] ?? 2) - (kindOrder[b.kind] ?? 2);
    });
  };

  const buildTimeOptions = (selectedHHMM) => {
    const win = getShiftWindow();
    const startM = toMinutes(win.callMin > 0 ? win.callHHMM : win.startHHMM);
    let endM = toMinutes(win.endHHMM);
    if (endM <= startM) endM += 1440;
    const set = new Set([win.startHHMM, win.endHHMM]);
    if (win.callMin > 0) set.add(win.callHHMM);
    if (selectedHHMM) set.add(selectedHHMM);
    const firstSlot = Math.ceil(startM / 15) * 15;
    for (let m = firstSlot; m <= endM; m += 15) {
      set.add(fromMinutes(m));
    }
    const base = startM;
    return [...set].sort((a, b) => {
      const ma = toMinutes(a) < base - 120 ? toMinutes(a) + 1440 : toMinutes(a);
      const mb = toMinutes(b) < base - 120 ? toMinutes(b) + 1440 : toMinutes(b);
      return ma - mb;
    });
  };

  const renderRundownBuilder = () => {
    const box = $('#rundown-builder-list', form);
    if (!box) return;
    sortRundown();
    const win = getShiftWindow();
    const restoreBtn = $('#rundown-reset-sync', form);
    if (restoreBtn) {
      const missingStart = !rundownItems.some((r) => r.kind === 'start');
      const missingEnd = !rundownItems.some((r) => r.kind === 'end');
      const missingCall = win.callMin > 0 && !rundownItems.some((r) => r.kind === 'call');
      restoreBtn.hidden = !(missingStart || missingEnd || missingCall);
    }

    mount(box, rundownItems.length ? rundownItems.map((item, idx) => {
      const opts = buildTimeOptions(item.time);
      const isAnchor = item.kind === 'call' || item.kind === 'start' || item.kind === 'end';
      const anchorLabel = item.kind === 'call' ? 'Call' : item.kind === 'start' ? 'Start' : 'End';
      return html`
        <div class="rundown-tl-item ${item.kind ? `is-${item.kind}` : ''}" data-r-idx="${idx}">
          <span class="rundown-tl-dot" aria-hidden="true"></span>
          <div class="rundown-tl-body">
            <div class="rundown-tl-top">
              ${isAnchor
                ? html`<span class="rundown-anchor-pill rundown-badge-${item.kind}">${anchorLabel} · ${fmt12h(item.time)}</span>`
                : html`<select class="rundown-time-select" data-r-time="${idx}" aria-label="Time">
                    ${opts.map((t) => html`<option value="${t}" ${t === item.time ? 'selected' : ''}>${fmt12h(t)}</option>`)}
                  </select>`}
              <button type="button" class="btn btn-ghost btn-sm rundown-del-btn" data-r-del="${idx}" title="Remove block" aria-label="Remove block">×</button>
            </div>
            <input class="rundown-title-input" data-r-title="${idx}" value="${item.title}" maxlength="80" placeholder="Title (e.g. Lunch Rotation)">
            <input class="rundown-note-input" data-r-note="${idx}" value="${item.note || ''}" maxlength="140" placeholder="Optional note (e.g. 30 min break)">
          </div>
        </div>`;
    }) : html`<div class="muted small" style="padding:10px 12px;border:1px dashed var(--line);border-radius:10px;">No rundown blocks yet. Click <b>+ Add block</b> below.</div>`);

    for (const sel of $$('[data-r-time]', box)) {
      sel.onchange = () => {
        const idx = Number(sel.dataset.rTime);
        rundownItems[idx].time = sel.value;
        renderRundownBuilder();
      };
    }
    for (const inp of $$('[data-r-title]', box)) {
      inp.oninput = () => { rundownItems[Number(inp.dataset.rTitle)].title = inp.value; };
    }
    for (const inp of $$('[data-r-note]', box)) {
      inp.oninput = () => { rundownItems[Number(inp.dataset.rNote)].note = inp.value; };
    }
    for (const del of $$('[data-r-del]', box)) {
      del.onclick = () => {
        rundownItems.splice(Number(del.dataset.rDel), 1);
        renderRundownBuilder();
      };
    }
  };

  // ---- Unified Shift Tasks replace standalone checklists ----

  function syncRundownAnchors() {
    const win = getShiftWindow();
    for (const item of rundownItems) {
      if (item.kind === 'call') item.time = win.callHHMM;
      else if (item.kind === 'start') item.time = win.startHHMM;
      else if (item.kind === 'end') item.time = win.endHHMM;
    }
    renderRundownBuilder();
  }

  const pickMidpointTime = () => {
    const win = getShiftWindow();
    const s = toMinutes(win.startHHMM);
    let en = toMinutes(win.endHHMM);
    if (en <= s) en += 1440;
    const mid = Math.round(((s + en) / 2) / 15) * 15;
    const candidate = fromMinutes(mid);
    if (!rundownItems.some((r) => r.time === candidate)) return candidate;
    for (let offset = 15; offset < (en - s); offset += 15) {
      const t = fromMinutes(s + offset);
      if (!rundownItems.some((r) => r.time === t)) return t;
    }
    return candidate;
  };

  const addRundownBlock = (title = '', note = '') => {
    const time = pickMidpointTime();
    rundownItems.push({ time, title, note, kind: null });
    renderRundownBuilder();
    const idx = rundownItems.findIndex((r) => r.time === time && r.title === title && r.note === note);
    if (idx >= 0) $(`[data-r-title="${idx}"]`, form)?.focus();
  };

  $('#rundown-add', form)?.addEventListener('click', () => addRundownBlock('', ''));
  for (const pb of $$('[data-rundown-preset]', form)) {
    pb.onclick = () => {
      const [title, note] = pb.dataset.rundownPreset.split('|');
      addRundownBlock(title, note || '');
    };
  }
  $('#rundown-reset-sync', form)?.addEventListener('click', () => {
    const win = getShiftWindow();
    if (!rundownItems.some((r) => r.kind === 'start')) {
      rundownItems.push({ time: win.startHHMM, title: 'Shift Starts', note: 'Station setup & post check-in', kind: 'start' });
    }
    if (!rundownItems.some((r) => r.kind === 'end')) {
      rundownItems.push({ time: win.endHHMM, title: 'Shift Ends', note: 'Final tally & checkout', kind: 'end' });
    }
    if (win.callMin > 0 && !rundownItems.some((r) => r.kind === 'call')) {
      rundownItems.push({ time: win.callHHMM, title: 'Call Time & Briefing', note: 'Mandatory briefing & attire check', kind: 'call' });
    }
    syncRundownAnchors();
    toast('Rundown synced with shift start & end times.');
  });

  form.elements.start_at?.addEventListener('change', syncRundownAnchors);
  form.elements.end_at?.addEventListener('change', syncRundownAnchors);
  form.elements.call_time_min?.addEventListener('input', syncRundownAnchors);
  $('#batch-schedules-wrap', form)?.addEventListener('change', (ev) => {
    if (ev.target.closest('.batch-start, .batch-end')) syncRundownAnchors();
  });
  renderRundownBuilder();
  let coords = e.lat != null ? { lat: e.lat, lng: e.lng } : null;
  const picker = pickerMap($('#picker'), {
    lat: e.lat, lng: e.lng, radius: e.radius_m,
    onChange: (lat, lng) => { coords = { lat, lng }; $('#pin-hint').textContent = `Pinned at ${lat.toFixed(5)}, ${lng.toFixed(5)} — drag the pin to adjust.`; },
  });
  form.elements.radius_m.oninput = () => { $('#radius-val').textContent = `${form.elements.radius_m.value} m`; picker.setRadius(Number(form.elements.radius_m.value)); };

  const venuePreset = $('#venue-preset');
  if (venuePreset) {
    venuePreset.onchange = () => {
      const v = venuePreset.value;
      let r = 150;
      if (v === 'outdoor') r = 80;
      else if (v === 'indoor') r = 150;
      else if (v === 'mall') r = 350;
      else if (v === 'convention') r = 600;
      if (v !== 'custom') {
        form.elements.radius_m.value = r;
        $('#radius-val').textContent = `${r} m`;
        picker.setRadius(r);
      }
    };
  }

  $('#terms-default').onclick = () => { form.elements.terms.value = state.meta.defaultTerms; };

  // Deduction rules: fixed amounts, plus at most one "per X minutes late" rule.
  const dedRow = (r) => html`<div class="ded-row" data-late-rule="${r.per_min ? 1 : ''}">
    <input class="ded-label" value="${r.label}" maxlength="60" placeholder="e.g. Wrong attire" aria-label="Deduction reason">
    <span class="inline-num"><input class="ded-amount" type="number" min="0" step="0.5" value="${r.amount}" aria-label="Amount"></span>
    <button type="button" class="btn btn-ghost btn-sm ded-rm" aria-label="Remove">${raw(icons.x)}</button>
    ${r.per_min ? html`<span class="inline-num ded-per">for every <input class="ded-per-min" type="number" min="1" max="240" value="${r.per_min}" aria-label="Minutes"> minutes late</span>` : ''}
  </div>`;
  const dedList = $('#ded-list');
  const syncLateBtn = () => { $('#ded-late').hidden = !!dedList.querySelector('[data-late-rule="1"]'); };
  mount(dedList, dedRules(e).map(dedRow));
  syncLateBtn();
  const addRow = (r) => { dedList.insertAdjacentHTML('beforeend', String(dedRow(r))); syncLateBtn(); dedList.lastElementChild.querySelector('input').focus(); };
  $('#ded-add').onclick = () => addRow({ label: '', amount: '' });
  $('#ded-late').onclick = () => addRow({ label: 'Late check-in', amount: 10, per_min: 15 });
  dedList.addEventListener('click', (ev) => { const b = ev.target.closest('.ded-rm'); if (b) { b.closest('.ded-row').remove(); syncLateBtn(); } });
  const readDedRows = () => [...dedList.querySelectorAll('.ded-row')].map((row) => ({
    label: row.querySelector('.ded-label').value.trim(),
    amount: Number(row.querySelector('.ded-amount').value) || 0,
    ...(row.dataset.lateRule ? { per_min: Number(row.querySelector('.ded-per-min').value) || 15 } : {}),
  })).filter((r) => r.label);

  // "+ Add" (or Enter) turns what was typed into a ticked chip.
  const other = { skill: 'skills_other', language: 'languages_other' };
  const addTags = (kind) => {
    const input = form.elements[other[kind]];
    for (const value of splitTags(input.value)) {
      const box = [...form.querySelectorAll(`input[name="${kind}"]`)].find((i) => i.value.toLowerCase() === value.toLowerCase());
      if (box) { box.checked = true; continue; }
      const label = document.createElement('label');
      label.className = 'tag-opt';
      const cb = Object.assign(document.createElement('input'), { type: 'checkbox', name: kind, value: value.slice(0, 40), checked: true });
      const span = document.createElement('span');
      span.textContent = cb.value;
      label.append(cb, span);
      $(`#pick-${kind}`).append(label);
    }
    input.value = '';
    input.focus();
  };
  for (const [kind, name] of Object.entries(other)) {
    form.querySelector(`[data-add="${kind}"]`).onclick = () => addTags(kind);
    form.elements[name].onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); addTags(kind); } };
  }

  const search = () => busy($('#geo-go'), async () => {
    const q = $('#geo-q').value.trim();
    if (!q) return;
    const results = await geocode(q);
    mount($('#geo-results'), results.length
      ? results.map((r, i) => html`<button type="button" class="geo-hit" data-i="${i}">${r.name}</button>`)
      : html`<p class="hint">No matches. Try a shorter search or click the map.</p>`);
    for (const b of $$('.geo-hit')) {
      b.onclick = () => {
        const r = results[Number(b.dataset.i)];
        picker.set(r.lat, r.lng, true);
        if (!form.elements.location_name.value.trim()) form.elements.location_name.value = r.name.split(',').slice(0, 2).join(',');
        mount($('#geo-results'), '');
      };
    }
  });
  $('#geo-go').onclick = search;
  $('#geo-q').onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); search(); } };
  $('#geo-me').onclick = () => busy($('#geo-me'), async () => { const p = await getPosition(); picker.set(p.lat, p.lng, true); });

  form.onsubmit = (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const f = Object.fromEntries(fd);
    f.skills = [...fd.getAll('skill'), ...splitTags(f.skills_other)];
    f.languages = [...fd.getAll('language'), ...splitTags(f.languages_other)];
    if (!coords) return toast('Drop a pin on the map for the check-in location.', 'error');

    // Chronological rundown list from builder (only when ticked)
    sortRundown();
    const rundownEnabled = $('#toggle-rundown', form)?.checked;
    const rundownList = rundownEnabled
      ? rundownItems
        .map((r) => ({ time: r.time || '09:00', title: String(r.title || '').trim(), note: String(r.note || '').trim() }))
        .filter((r) => r.title)
      : [];

    // Preserve any legacy checklists on edit, otherwise unified Shift Tasks handle everything
    const checklistsList = id && Array.isArray(e.checklists) ? e.checklists
      : (id && typeof e.checklists === 'string' && e.checklists.startsWith('[') ? JSON.parse(e.checklists) : []);

    // Quantity targets list
    const qtyList = qtyTargetsList.map((q) => ({ name: q.name, ...(q.target ? { target: q.target } : {}) }));

    const batchCount = Number(f.batches) || 1;
    let batchSchedules = [];
    let finalStart = f.start_at && new Date(f.start_at).toISOString();
    let finalEnd = f.end_at && new Date(f.end_at).toISOString();
    let finalSlots = Number(f.slots) || 1;
    if (batchCount > 1) {
      batchSchedules = [...$$('[data-batch-row]', form)].map((row, idx) => ({
        batch: idx + 1,
        label: row.querySelector('.batch-label').value.trim() || `Batch ${idx + 1}`,
        roles: row.querySelector('.batch-roles').value.trim(),
        start_at: new Date(row.querySelector('.batch-start').value).toISOString(),
        end_at: new Date(row.querySelector('.batch-end').value).toISOString(),
        slots: Number(row.querySelector('.batch-slots').value) || 1,
      }));
      if (batchSchedules.length) {
        finalStart = new Date(Math.min(...batchSchedules.map((x) => new Date(x.start_at).getTime()))).toISOString();
        finalEnd = new Date(Math.max(...batchSchedules.map((x) => new Date(x.end_at).getTime()))).toISOString();
        finalSlots = batchSchedules.reduce((sum, x) => sum + x.slots, 0);
      }
    }

    const body = {
      ...f, ...coords,
      whatsapp_group_link: f.whatsapp_group_link ? f.whatsapp_group_link.trim() : null,
      telegram_chat_id: f.telegram_chat_id ? f.telegram_chat_id.trim() : null,
      briefing_required: form.elements.briefing_required?.checked ? 1 : 0,
      briefing_at: form.elements.briefing_required?.checked && form.elements.briefing_at?.value
        ? new Date(form.elements.briefing_at.value).toISOString()
        : null,
      briefing_note: form.elements.briefing_required?.checked && form.elements.briefing_note?.value
        ? form.elements.briefing_note.value.trim()
        : null,
      rundown: JSON.stringify(rundownList),
      checklists: JSON.stringify(checklistsList),
      quantity_targets: JSON.stringify(qtyList),
      start_at: finalStart,
      end_at: finalEnd,
      slots: finalSlots,
      batch_schedules: JSON.stringify(batchSchedules),
      status: form.elements.open ? (form.elements.open.checked ? 'open' : 'closed') : 'open',
      deduction_rules: JSON.stringify(readDedRows()),
    };
    busy(ev.submitter, async () => {
      const res = await api(id ? `/api/admin/events/${id}` : '/api/admin/events', { method: id ? 'PUT' : 'POST', body });
      const targetId = id || res.id;
      if (queuedTasks.length && targetId) {
        await Promise.all(queuedTasks.map((qt) => api(`/api/admin/events/${targetId}/tasks`, { method: 'POST', body: qt })));
      }
      toast(id ? 'Event updated' : 'Event created — crew can now apply');
      location.hash = `#/events/${targetId}`;
    });
  };
}

// ---------------------------------------------------------------- manage one event

export function cvModal(url, name) {
  const isImg = /\.(jpg|jpeg|png|webp|gif)$/i.test(url) || (url && url.startsWith('data:image/'));
  const m = modal(html`
    <div class="cv-modal-wrap">
      <div class="row-between" style="align-items:center;">
        <h3 style="margin:0;">📄 ${name || 'Worker Curriculum Vitae (CV)'}</h3>
        <a href="${url}" download="${name || 'resume'}" target="_blank" rel="noopener" class="btn btn-ghost btn-sm">Download Original</a>
      </div>
      <div class="cv-frame-box">
        ${isImg
          ? html`<img src="${url}" alt="${name || 'Resume'}" class="cv-img-preview">`
          : html`<iframe src="${url}" class="cv-frame" title="CV Viewer"></iframe>`}
      </div>
    </div>
  `, { wide: true });
}

function payAdjustModal(a, e, onDone) {
  const gross = a.earnings ? a.earnings.gross : expectedPay(e);
  const rules = dedRules(e);
  const actualLate = a.checkin_at ? lateMinutes(a, e) : 0;
  const initialDeduct = Number(a.deduction) || 0;
  const initialBonus = Number(a.bonus_amount) || 0;
  const initialNote = a.adjustment_note || a.deduction_reason || '';

  const m = modal(html`
    <h2>Pay Adjustment · ${a.name}</h2>
    <p class="muted">Select agreed rule deductions, or add an optional bonus / extra deduction.</p>
    <form id="adj-form" class="form">
      ${rules.length ? html`
        <div class="field">
          <span class="label">Agreed Rules (Tick to Deduct)</span>
          <div style="display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--surface-2);">
            ${rules.map((r, idx) => {
              const initMin = r.per_min ? (actualLate > 0 ? actualLate : r.per_min) : 0;
              const charge = ruleCharge(r, initMin);
              return html`
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <label style="display:flex;align-items:center;gap:8px;cursor:pointer;flex:1;min-width:160px;">
                    <input type="checkbox" data-adj-rule="${idx}" style="width:16px;height:16px;accent-color:var(--brand);">
                    <span>
                      <b>${r.label}</b>
                      ${r.per_min ? html`<small class="muted" style="display:block;">${money(r.amount)} per ${r.per_min} min</small>` : ''}
                    </span>
                  </label>
                  ${r.per_min ? html`
                    <span class="small muted" style="display:inline-flex;align-items:center;gap:4px;">
                      <input type="number" data-adj-min="${idx}" min="1" value="${initMin}" style="width:62px;padding:4px 6px;font-size:.82rem;"> min
                    </span>` : ''}
                  <b class="warn" data-adj-amt="${idx}" style="white-space:nowrap;">-${money(charge)}</b>
                </div>`;
            })}
          </div>
        </div>` : ''}

      <div class="field-row">
        <label class="field">
          <span class="label">Other Deduction (RM)</span>
          <input type="number" name="extra_deduction" min="0" step="0.5" value="${initialDeduct}" placeholder="0.00">
          <span class="hint">Optional extra deduction (-RM)</span>
        </label>
        <label class="field">
          <span class="label">Bonus / Additions (RM)</span>
          <input type="number" name="bonus_amount" min="0" step="0.5" value="${initialBonus}" placeholder="0.00">
          <span class="hint">Optional positive addition (+RM)</span>
        </label>
      </div>

      <label class="field">
        <span class="label">Adjustment Reason / Notes</span>
        <input name="adjustment_note" value="${initialNote}" placeholder="Auto-filled from selected rules, or add custom note">
      </label>

      <div class="calc-breakdown-box">
        <span style="font-size:.8rem;font-weight:700;text-transform:uppercase;color:var(--muted);">Calculation Breakdown</span>
        <div class="calc-step-row">
          <span>Expected Base Pay:</span>
          <b>${money(gross)}</b>
        </div>
        <div class="calc-step-row" style="color:#dc2626;">
          <span>Total Deductions:</span>
          <b id="calc-deduct">-RM ${initialDeduct.toFixed(2)}</b>
        </div>
        <div class="calc-step-row" style="color:#059669;">
          <span>Bonus / Additions:</span>
          <b id="calc-bonus">+RM ${initialBonus.toFixed(2)}</b>
        </div>
        <div class="calc-step-row calc-step-total">
          <span>Final Payout Amount:</span>
          <b id="calc-final" style="color:var(--brand);">${money(Math.max(0, gross - initialDeduct + initialBonus))}</b>
        </div>
      </div>

      <div class="callout small" style="margin-bottom:12px;">
        <strong>Target Bank Account:</strong> ${a.bank_name || 'Bank'} · <code>${a.bank_account_no || 'No account yet'}</code> (${a.bank_account_name || a.name})
      </div>

      <div class="row-end">
        <button type="button" class="btn btn-ghost" id="adj-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Save Adjustment</button>
      </div>
    </form>
  `);

  const form = $('#adj-form', m.el);
  $('#adj-cancel', m.el).onclick = () => m.close();

  let noteEditedManually = Boolean(initialNote);
  form.elements.adjustment_note.oninput = () => { noteEditedManually = true; };

  const computeAgreed = () => {
    let agreedSum = 0;
    const pickedLabels = [];
    rules.forEach((r, idx) => {
      const cb = $(`[data-adj-rule="${idx}"]`, m.el);
      const minIn = $(`[data-adj-min="${idx}"]`, m.el);
      const amtEl = $(`[data-adj-amt="${idx}"]`, m.el);
      const mins = minIn ? Math.max(0, Number(minIn.value) || 0) : 0;
      const amt = ruleCharge(r, mins);
      if (amtEl) amtEl.textContent = `-${money(amt)}`;
      if (cb?.checked) {
        agreedSum += amt;
        pickedLabels.push(`${r.label}${r.per_min ? ` (${mins}m)` : ''} (-${money(amt)})`);
      }
    });
    return { agreedSum, pickedLabels };
  };

  const updateCalc = (fromRule = false) => {
    const { agreedSum, pickedLabels } = computeAgreed();
    const extraD = Math.max(0, Number(form.elements.extra_deduction.value) || 0);
    const totalD = Math.round((agreedSum + extraD) * 100) / 100;
    const b = Math.max(0, Number(form.elements.bonus_amount.value) || 0);
    $('#calc-deduct', m.el).textContent = `-RM ${totalD.toFixed(2)}`;
    $('#calc-bonus', m.el).textContent = `+RM ${b.toFixed(2)}`;
    $('#calc-final', m.el).textContent = money(Math.max(0, gross - totalD + b));
    if (fromRule && !noteEditedManually) {
      form.elements.adjustment_note.value = pickedLabels.join(', ');
    }
  };

  for (const cb of $$('[data-adj-rule]', m.el)) cb.onchange = () => updateCalc(true);
  for (const mi of $$('[data-adj-min]', m.el)) mi.oninput = () => updateCalc(true);
  form.elements.extra_deduction.oninput = () => updateCalc(false);
  form.elements.bonus_amount.oninput = () => updateCalc(false);

  form.onsubmit = (ev) => {
    ev.preventDefault();
    const { agreedSum, pickedLabels } = computeAgreed();
    const extraD = Math.max(0, Number(form.elements.extra_deduction.value) || 0);
    const deduction = Math.round((agreedSum + extraD) * 100) / 100;
    const bonus_amount = Math.max(0, Number(form.elements.bonus_amount.value) || 0);
    const adjustment_note = form.elements.adjustment_note.value.trim() || pickedLabels.join(', ');

    busy(ev.submitter, async () => {
      await api(`/api/admin/applications/${a.id}/adjust`, {
        method: 'POST',
        body: { deduction, bonus_amount, adjustment_note },
      });
      m.close();
      toast('Pay adjustment saved.');
      onDone();
    });
  };
}

function markPaidModal(a, e, onDone) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const gross = a.earnings ? a.earnings.gross : expectedPay(e);
  const finalPay = a.final_payout_amount != null ? a.final_payout_amount : Math.max(0, gross - (a.deduction || 0) + (a.bonus_amount || 0));

  const m = modal(html`
    <h2>Mark Paid · ${a.name}</h2>
    <p class="muted">Confirm payout disbursement for this crew member.</p>
    <form id="mark-paid-form" class="form">
      <label class="field">
        <span class="label">Disbursement Payment Date *</span>
        <input type="date" name="paid_at" value="${todayStr}" required>
        <span class="hint">Recorded in the audit trail and worker's payout history.</span>
      </label>
      <div class="callout small" style="margin-bottom:12px;">
        <strong>Disbursement Bank Target:</strong> ${a.bank_name || 'Bank'} · <code>${a.bank_account_no || '—'}</code> (${a.bank_account_name || a.name})<br>
        <strong>Final Amount Disbursed:</strong> <b style="color:var(--brand);font-size:1.05rem;">${money(finalPay)}</b>
      </div>
      <div class="row-end">
        <button type="button" class="btn btn-ghost" id="mp-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Confirm Marked as Paid</button>
      </div>
    </form>
  `);
  $('#mp-cancel', m.el).onclick = () => m.close();
  $('#mark-paid-form', m.el).onsubmit = (ev) => {
    ev.preventDefault();
    const paid_at = ev.target.elements.paid_at.value;
    busy(ev.submitter, async () => {
      await api(`/api/admin/applications/${a.id}/paid`, {
        method: 'POST',
        body: { paid: true, paid_at },
      });
      m.close();
      toast(`Marked as paid on ${fmtDate(paid_at)}.`);
      onDone();
    });
  };
}

const STRENGTH_TAGS = [
  'Punctual', 'Proactive', 'Great Sales', 'Leadership',
  'Good Communication', 'Team Player', 'Fast Learner', 'Neat Attire'
];

function rateModal(a, onDone) {
  let curScore = a.score_10 != null ? Number(a.score_10) : (a.stars ? Math.round(a.stars * 2 * 10) / 10 : 8.0);
  let strengths = [];
  try {
    strengths = Array.isArray(a.strengths) ? a.strengths : JSON.parse(a.strengths || '[]');
  } catch {
    strengths = typeof a.strengths === 'string' ? a.strengths.split(',').map((s) => s.trim()) : [];
  }

  const m = modal(html`
    <h2>Rate ${a.name} (10-Point System)</h2>
    <p class="muted">Score from 1.0 to 10.0. Select strength classifications and internal organiser notes.</p>
    <form id="rate-form" class="form">
      <div class="rating-10-slider-wrap">
        <div class="rating-10-display">
          <span class="rating-10-num" id="rate-num">${curScore.toFixed(1)}</span>
          <span style="font-size:1.1rem;font-weight:700;color:var(--muted);">/ 10.0</span>
        </div>
        <input type="range" class="rating-10-slider" id="rate-range" min="1" max="10" step="0.5" value="${curScore}">
      </div>

      <div class="field">
        <span class="label">Strength Classifications</span>
        <div class="strengths-grid" id="strengths-pick">
          ${STRENGTH_TAGS.map((tag) => html`
            <span class="strength-pill ${strengths.includes(tag) ? 'selected' : ''}" data-strength="${tag}">
              ${tag}
            </span>`)}
        </div>
      </div>

      <div class="notes-internal-box">
        <span style="font-size:.84rem;font-weight:700;color:var(--warn);display:inline-flex;align-items:center;gap:6px;">${raw(icons.lock)} Internal Organiser Notes (Private - Not visible to crew)</span>
        <label class="field" style="margin:0;">
          <span class="label" style="font-size:.8rem;">Positive Strengths / Highlights</span>
          <textarea name="internal_positive_notes" rows="2" placeholder="e.g. Excellent upsell ability, proactive in assisting customers">${a.internal_positive_notes || ''}</textarea>
        </label>
        <label class="field" style="margin:0;">
          <span class="label" style="font-size:.8rem;">Areas for Improvement / Watch-outs</span>
          <textarea name="internal_negative_notes" rows="2" placeholder="e.g. Slouched occasionally, arrived right on call time">${a.internal_negative_notes || ''}</textarea>
        </label>
      </div>

      <label class="field" style="margin-top:8px;">
        <span class="label">Public Feedback Review <small class="muted">(Unlocked to crew after 5 shifts)</small></span>
        <textarea name="comment" rows="3" placeholder="Constructive review seen by the crew member...">${a.rating_comment || a.comment || ''}</textarea>
      </label>

      <label class="field" style="margin-top:8px;">
        <span class="label">Promote / Demote Rank <small class="muted">(Optional — overrides shift experience)</small></span>
        <select name="promote_rank" id="rate-promote-rank">
          <option value="">Keep current (${a.stats?.rank?.name || 'Rookie'})</option>
          ${[...state.meta.ranks].reverse().map((r) => html`<option value="${r.key}">${r.name}</option>`)}
          <option value="auto">Reset to Automatic (by shifts &amp; rating)</option>
        </select>
      </label>
      <label class="field" id="rate-rank-reason-field" hidden>
        <span class="label">Reason for Rank Change *</span>
        <input name="rank_reason" id="rate-rank-reason" maxlength="500" placeholder="Explain why this part-timer is being promoted/demoted...">
      </label>

      <button class="btn btn-primary btn-block" type="submit">Save 10-Point Rating</button>
    </form>
  `, { wide: true });

  const range = $('#rate-range', m.el);
  const num = $('#rate-num', m.el);
  range.oninput = () => {
    num.textContent = Number(range.value).toFixed(1);
  };

  const selectedStrengths = new Set(strengths);
  for (const pill of $$('[data-strength]', m.el)) {
    pill.onclick = () => {
      const tag = pill.dataset.strength;
      if (selectedStrengths.has(tag)) {
        selectedStrengths.delete(tag);
        pill.classList.remove('selected');
      } else {
        selectedStrengths.add(tag);
        pill.classList.add('selected');
      }
    };
  }

  const promoteSel = $('#rate-promote-rank', m.el);
  const rankReasonField = $('#rate-rank-reason-field', m.el);
  const rankReasonInput = $('#rate-rank-reason', m.el);
  if (promoteSel) {
    promoteSel.onchange = () => {
      const hasChange = !!promoteSel.value;
      rankReasonField.hidden = !hasChange;
      rankReasonInput.required = hasChange;
      if (!hasChange) rankReasonInput.value = '';
    };
  }

  $('#rate-form', m.el).onsubmit = (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const body = {
      score_10: Number(range.value),
      strengths: JSON.stringify([...selectedStrengths]),
      internal_positive_notes: fd.get('internal_positive_notes'),
      internal_negative_notes: fd.get('internal_negative_notes'),
      comment: fd.get('comment'),
      promote_rank: fd.get('promote_rank') || undefined,
      rank_reason: fd.get('rank_reason') || undefined,
    };
    busy(ev.submitter, async () => {
      const res = await api(`/api/admin/applications/${a.id}/rate`, { method: 'POST', body });
      m.close();
      toast(`Rating saved! ${a.name} scored ${body.score_10.toFixed(1)}/10.`);
      onDone();
    });
  };
}

async function eventManage(view, id) {
  const { event: e, applications, tasks, submissions, messageCount, quantities } = await api(`/api/admin/events/${id}`);
  const by = (s) => applications.filter((a) => a.status === s);
  const pending = by('pending'), crew = by('approved'), waitlisted = by('waitlisted');
  const substitutes = applications.filter((a) => a.replacement_status === 'pending' || a.replacement_worker_id);
  const others = applications.filter((a) => ['rejected', 'cancelled'].includes(a.status));
  const ended = new Date(e.end_at) <= new Date();
  let currentCrewFilter = 'all';
  let currentBatchFilter = 'all';
  let batchList = [];
  try {
    batchList = Array.isArray(e.batch_schedules) ? e.batch_schedules : JSON.parse(e.batch_schedules || '[]');
  } catch { batchList = []; }

  const reload = () => eventManage(view, id);

  const who = (a, withRole = false) => html`
    <button class="person" data-profile="${a.worker_id}">
      ${avatar(a.avatar, a.name, 44)}
      <span class="person-text"><b>${a.name}</b>
        <span class="person-sub">${a.stats ? rankBadge(a.stats.rank) : ''}
          ${(e.batches || 1) > 1 ? html`<span class="job-badge-batch" style="font-size:.68rem;padding:1px 6px;">Batch ${a.batch_number || 1}</span>` : ''}
          ${a.score_10 != null ? html`<span class="rating-10-badge">★ ${Number(a.score_10).toFixed(1)}/10</span>` : a.stats?.avgScore10 ? html`<span class="rating-10-badge">★ ${a.stats.avgScore10.toFixed(1)}/10</span>` : (a.stats?.ratedJobs && a.stats?.avgStars != null) ? html`${stars(a.stats.avgStars)} <span class="muted">${a.stats.avgStars.toFixed(1)}</span>` : html`<span class="muted">No ratings yet</span>`}</span>
        ${withRole && a.chosen_roles ? roleChips(a.chosen_roles) : ''}
      </span>
    </button>`;

  const speaks = (list, chosen) => {
    const have = new Set(splitTags(chosen).map((s) => s.toLowerCase()));
    return html`<span class="tags">${splitTags(list).map((l) => have.has(l.toLowerCase())
      ? html`<span class="tag tag-hit">✓ ${l}</span>` : html`<span class="tag tag-miss">✗ ${l}</span>`)}</span>`;
  };
  const roleChips = (list) => html`<span class="tags">${splitTags(list).map((r) => html`<span class="tag tag-role">${r}</span>`)}</span>`;

  const proof = (a, kind) => {
    const at = a[`${kind}_at`];
    if (!at) return html`<span class="muted">—</span>`;
    const flag = kind === 'checkout' && a.checkout_outside;
    const late = kind === 'checkin' ? lateMinutes(a, e) : 0;
    const photoUrl = a[`${kind}_photo`];
    return html`<button class="proof" data-proof="${a.id}" data-kind="${kind}">
      ${photoUrl ? html`<img src="${photoUrl}" alt="" onerror="this.style.display='none'">` : ''}
      <span><b>${fmtTime(at)}${late > 0 ? html` <span class="chip chip-rejected">Late ${late}m</span>` : ''}</b>
        <small class="${flag ? 'warn' : ''}">${flag ? raw(icons.warn) : ''}${fmtDistance(a[`${kind}_distance`])} from site</small></span>
    </button>`;
  };

  const crewRow = (a) => html`
    <div class="crew-row">
      ${who(a, true)}
      <div class="crew-cell">
        <span class="cell-label">Briefing</span>
        ${a.briefing_checked_in_at
          ? html`<span class="chip chip-approved">✓ In ${fmtTime(a.briefing_checked_in_at)}</span>`
          : html`<div class="row" style="gap:6px;align-items:center;flex-wrap:wrap;">
              <span class="chip chip-rejected">Missed</span>
              ${!a.checkin_at ? html`<button class="btn btn-ghost btn-sm btn-danger-text" data-kick-briefing="${a.id}">Kick</button>` : ''}
            </div>`}
      </div>
      <div class="crew-cell"><span class="cell-label">Check in</span>${proof(a, 'checkin')}</div>
      <div class="crew-cell"><span class="cell-label">Check out</span>${proof(a, 'checkout')}</div>
      <div class="crew-cell"><span class="cell-label">Pay</span>
        ${a.earnings ? html`<b>${money(a.final_payout_amount != null ? a.final_payout_amount : a.earnings.amount)}</b><small>${a.earnings.hours} h${a.deduction ? html` · <span class="warn">−${money(a.deduction)}</span>` : ''}${a.bonus_amount ? html` · <span class="ok">+${money(a.bonus_amount)}</span>` : ''}</small>` : html`<span class="muted">—</span>`}
        ${a.deduction || a.bonus_amount ? html`<small class="muted">${a.adjustment_note || a.deduction_reason || ''}</small>` : ''}
        ${a.checkin_at ? html`<button class="link-btn small" data-adjust="${a.id}">Adjust pay</button>` : ''}</div>
      <div class="crew-cell crew-actions">
        ${a.score_10 != null || a.stars != null
          ? html`<button class="rating-10-badge" data-rate="${a.id}" title="Edit rating">★ ${(a.score_10 != null ? Number(a.score_10) : a.stars * 2).toFixed(1)}/10</button>`
          : a.checkout_at || ended
            ? html`<button class="btn btn-primary btn-sm" data-rate="${a.id}">Rate</button>`
            : !a.checkin_at ? html`<button class="btn btn-ghost btn-sm" data-status="${a.id}" data-to="pending">Remove</button>` : html`<span class="chip chip-live">On shift</span>`}
        ${a.checkin_at && (a.checkout_at || ended)
          ? (a.paid_at
            ? html`<span class="chip chip-approved">Paid ${fmtDate(a.paid_at)}</span><button class="link-btn small" data-undo-paid="${a.id}">Undo</button>`
            : html`<button class="btn btn-primary btn-sm" data-mark-paid="${a.id}">Mark Paid</button>`)
          : ''}
        <a href="#/crew/${a.worker_id}" class="btn btn-ghost btn-sm" title="View full work &amp; rating history">History</a>
      </div>

      ${a.early_checkout_reason ? html`
        <div class="callout callout-warn" style="width: 100%; margin-top: 6px;">
          ⚠️ <strong>Early Checkout (${fmtTime(a.checkout_at)}):</strong> “${a.early_checkout_reason}”
        </div>` : ''}

      ${a.withdrawal_requested ? html`
        <div class="callout callout-warn" style="width: 100%; margin-top: 8px;">
          <strong>⚠️ Late Withdrawal Request (&lt;24h):</strong> “${a.withdrawal_reason || 'Emergency notice'}”
          <div style="margin-top: 6px;">
            <button class="btn btn-ghost btn-sm btn-danger-text" data-status="${a.id}" data-to="cancelled">Acknowledge &amp; Cancel Slot</button>
          </div>
        </div>` : ''}

      ${a.replacement_status === 'pending' ? html`
        <div class="replacement-box" style="width: 100%; margin-top: 8px;">
          <strong>🔄 Substitute Nominated:</strong> ${a.replacement_worker_name || 'Nominee'}
          ${a.replacement_note ? html`<br><small class="muted">Note: “${a.replacement_note}”</small>` : ''}
          <div class="row" style="margin-top: 6px; gap: 6px;">
            <button class="btn btn-primary btn-sm" data-rep-approve="${a.id}">Approve Substitute</button>
            <button class="btn btn-ghost btn-sm" data-rep-reject="${a.id}">Decline</button>
          </div>
        </div>` : a.replacement_status ? html`
        <div class="replacement-box" style="width: 100%; margin-top: 8px;">
          <strong>Substitute Transfer:</strong> ${a.replacement_worker_name || 'Nominee'} · <span class="chip ${a.replacement_status === 'approved' ? 'chip-approved' : 'chip-rejected'}">${a.replacement_status}</span>
        </div>` : ''}
    </div>`;

  const applicantRow = (a) => html`
    <div class="list-row">
      ${who(a)}
      <div class="app-mid">
        ${a.note ? html`<p class="note">“${a.note}”</p>` : ''}
        ${a.chosen_roles ? html`<div class="match"><small class="muted">Wants to do</small>${roleChips(a.chosen_roles)}</div>`
          : e.skills ? html`<div class="match"><small class="muted">Skills</small>${tagChips(e.skills, `${a.skills || ''} ${a.experience || ''}`)}</div>` : ''}
        ${e.languages ? html`<div class="match"><small class="muted">Speaks</small>${a.chosen_languages != null || a.chosen_roles ? speaks(e.languages, a.chosen_languages) : tagChips(e.languages, a.languages)}</div>` : ''}
      </div>
      <div class="row">
        <button class="btn btn-ghost btn-sm" data-status="${a.id}" data-to="rejected">Decline</button>
        <button class="btn btn-primary btn-sm" data-status="${a.id}" data-to="approved" ${crew.length >= e.slots ? 'disabled title="All slots filled"' : ''}>Approve</button>
      </div>
    </div>`;

  const waitlistRow = (a) => html`
    <div class="list-row">
      ${who(a)}
      <div class="app-mid">
        <span class="chip chip-waitlisted">Waitlist Queue</span>
        ${a.note ? html`<p class="note">“${a.note}”</p>` : ''}
        ${a.chosen_roles ? html`<div class="match"><small class="muted">Wants</small>${roleChips(a.chosen_roles)}</div>` : ''}
      </div>
      <div class="row">
        <button class="btn btn-ghost btn-sm" data-status="${a.id}" data-to="rejected">Decline</button>
        <button class="btn btn-primary btn-sm" data-status="${a.id}" data-to="approved">Promote / Approve</button>
      </div>
    </div>`;

  const substituteRow = (a) => html`
    <div class="list-row">
      ${who(a)}
      <div class="app-mid">
        <strong>🔄 Substitute Request:</strong> ${a.replacement_worker_name || 'Nominee'}
        ${a.replacement_note ? html`<p class="note">“${a.replacement_note}”</p>` : ''}
        <span class="chip ${a.replacement_status === 'approved' ? 'chip-approved' : a.replacement_status === 'rejected' ? 'chip-rejected' : 'chip-pending'}">${a.replacement_status || 'pending'}</span>
      </div>
      <div class="row">
        ${a.replacement_status === 'pending' ? html`
          <button class="btn btn-ghost btn-sm" data-rep-reject="${a.id}">Decline</button>
          <button class="btn btn-primary btn-sm" data-rep-approve="${a.id}">Approve</button>` : ''}
      </div>
    </div>`;

  // Settlement rows
  const payRows = crew.filter((a) => a.checkin_at && (a.checkout_at || ended));
  const netOf = (a) => (a.final_payout_amount != null ? a.final_payout_amount : (a.earnings ? a.earnings.amount : expectedPay(e)));
  const toPay = payRows.filter((a) => !a.paid_at).reduce((n, a) => n + netOf(a), 0);

  // Photo / Drive tasks rows
  const taskRow = (t) => {
    const subs = submissions.filter((s) => s.task_id === t.id && crew.some((a) => a.id === s.application_id));
    const waiting = crew.filter((a) => !subs.some((s) => s.application_id === a.id));
    const due = taskDueAt(t, e);
    const overdue = due && due < new Date() && waiting.some((a) => a.checkin_at);
    const isDrive = t.task_type === 'drive';
    const isCheck = t.task_type === 'check';
    return html`<div class="task-row">
      <div class="task-info">
        <b>${t.title} ${isDrive ? html`<span class="tag" style="margin-left:4px;">Google Drive</span>` : isCheck ? html`<span class="tag" style="margin-left:4px;">Checklist</span>` : ''}</b>
        <small class="${overdue ? 'warn' : 'muted'}">${raw(icons.clock)} ${taskDueLabel(t, e)}${overdue ? ' · overdue' : ''}</small>
        ${t.instructions ? html`<small class="task-instr">${t.instructions}</small>` : ''}
        ${isDrive && t.drive_url ? html`<small><a href="${t.drive_url}" target="_blank" rel="noopener">Open Drive folder</a></small>` : ''}
      </div>
      <div class="task-shots">
        <span class="chip ${crew.length && !waiting.length ? 'chip-approved' : ''}">${subs.length}/${crew.length} done</span>
        ${subs.map((s) => {
          const a = crew.find((x) => x.id === s.application_id);
          if (isDrive || (isCheck && !s.photo)) {
            return html`<span class="chip chip-approved" title="${a.name} · ${fmtTime(s.created_at)}">✓ ${a.name.split(' ')[0]}</span>`;
          }
          return html`<button class="shot ${taskLate(t, e, s) ? 'shot-late' : ''}" data-shot="${s.id}" title="${a.name} · ${fmtTime(s.created_at)}">
            <img src="${s.photo}" alt="${a.name}"><span>${a.name.split(' ')[0]}</span></button>`;
        })}
        ${waiting.length && crew.length ? html`<small class="muted task-waiting">Waiting for ${waiting.map((a) => a.name.split(' ')[0]).join(', ')}</small>` : ''}
      </div>
      <div class="row task-actions">
        <button class="btn btn-ghost btn-sm" data-edit-task="${t.id}">Edit</button>
        <button class="btn btn-ghost btn-sm btn-danger-text" data-del-task="${t.id}">Delete</button>
      </div>
    </div>`;
  };

  const checkPoints = crew.filter((a) => a.checkin_at).map((a) => ({ lat: a.checkin_lat, lng: a.checkin_lng, label: `${a.name} · in ${fmtTime(a.checkin_at)}` }));

  // Color-Coded Audit Matrix Table
  const renderAuditTable = () => {
    let checklistDefs = [];
    try { checklistDefs = typeof e.checklists === 'string' ? JSON.parse(e.checklists || '[]') : (e.checklists || []); } catch { checklistDefs = []; }
    const totalChk = checklistDefs.length || 4;

    return html`
      <div class="audit-actions-bar">
        <a href="/api/admin/events/${id}/export/payouts.xls" class="btn btn-primary btn-sm" download="payouts_${id}.xls">
          ${raw(icons.download)} Export Payouts (.xls)
        </a>
        <a href="/api/admin/events/${id}/export/audit.csv" class="btn btn-ghost btn-sm" download="audit_${id}.csv">
          ${raw(icons.download)} Export Report (.csv)
        </a>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-export-photos">
          ${raw(icons.image)} Download Photos
        </button>
      </div>

      <div class="audit-table-wrap">
        <table class="audit-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Check-In</th>
              <th>Check-Out</th>
              <th>Photos</th>
              <th>Checklist</th>
              <th>Tallies</th>
            </tr>
          </thead>
          <tbody>
            ${crew.length === 0 ? html`<tr><td colspan="6" class="muted pad">No approved crew members yet.</td></tr>`
              : crew.map((a) => {
                const hasIn = !!a.checkin_at;
                const inLate = hasIn ? lateMinutes(a, e) : 0;
                const inOutside = hasIn && a.checkin_distance > e.radius_m;
                const inClass = !hasIn ? 'audit-cell-red' : (inLate > 0 || inOutside ? 'audit-cell-amber' : 'audit-cell-green');

                const hasOut = !!a.checkout_at;
                const outEarly = hasOut && a.early_checkout_reason;
                const outOutside = hasOut && a.checkout_outside;
                const outClass = !hasOut ? 'audit-cell-red' : (outEarly || outOutside ? 'audit-cell-amber' : 'audit-cell-green');

                // Task count
                const subs = submissions.filter((s) => s.application_id === a.id);
                const taskTotal = tasks.length;
                const taskClass = taskTotal === 0 ? 'audit-cell-green' : subs.length >= taskTotal ? 'audit-cell-green' : subs.length > 0 ? 'audit-cell-amber' : 'audit-cell-red';

                // Checklist count
                let completedList = [];
                try { completedList = typeof a.checklist_items === 'string' ? JSON.parse(a.checklist_items || '[]') : (a.checklist_items || []); } catch { completedList = []; }
                const chkClass = completedList.length >= totalChk ? 'audit-cell-green' : completedList.length > 0 ? 'audit-cell-amber' : 'audit-cell-red';

                // Quantities
                const workerQtys = (quantities?.byWorker && quantities.byWorker[a.name]) || {};
                const qtyEntries = Object.entries(workerQtys);

                return html`
                  <tr>
                    <td>
                      <button class="link-btn" data-profile="${a.worker_id}" style="font-weight:700;text-align:left;">
                        ${a.name}
                      </button>
                      <small class="muted" style="display:block;">${a.chosen_roles || 'Crew'}</small>
                    </td>
                    <td>
                      <span class="${inClass}">
                        ${hasIn ? `✓ In ${fmtTime(a.checkin_at)}` : '✗ Not Checked In'}
                      </span>
                      ${hasIn
                        ? html`<small class="muted" style="display:block;">${fmtDistance(a.checkin_distance)}${inLate > 0 ? ` · Late ${inLate}m` : ''} · <button type="button" class="link-btn small" data-override-att="${a.id}" data-mode="checkin">Edit</button></small>`
                        : html`<div style="margin-top:4px;"><button type="button" class="btn btn-ghost btn-sm" data-override-att="${a.id}" data-mode="checkin">Approve Check-In</button></div>`}
                    </td>
                    <td>
                      <span class="${outClass}">
                        ${hasOut ? `✓ Out ${fmtTime(a.checkout_at)}` : '✗ Not Checked Out'}
                      </span>
                      ${hasOut
                        ? html`<small class="muted" style="display:block;">${fmtDistance(a.checkout_distance)}${outEarly ? ' · Early' : ''} · <button type="button" class="link-btn small" data-override-att="${a.id}" data-mode="checkout">Edit</button></small>`
                        : html`<div style="margin-top:4px;"><button type="button" class="btn btn-ghost btn-sm" data-override-att="${a.id}" data-mode="checkout">Approve Check-Out</button></div>`}
                    </td>
                    <td>
                      <span class="${taskClass}">${subs.length}/${taskTotal} tasks</span>
                    </td>
                    <td>
                      <span class="${chkClass}">${completedList.length}/${totalChk} items</span>
                    </td>
                    <td>
                      ${qtyEntries.length ? qtyEntries.map(([k, v]) => html`<span class="tag tag-hit" style="margin:2px;">${k}: <b>${v}</b></span>`) : html`<span class="muted">—</span>`}
                    </td>
                  </tr>`;
              })}
          </tbody>
        </table>
      </div>`;
  };

  // Single-Line Settlement Table
  const renderSettlementTable = () => html`
    <div class="settlement-table-wrap">
      <table class="settlement-table">
        <thead>
          <tr>
            <th>Crew Member</th>
            <th>Shift Times</th>
            <th>Expected Base</th>
            <th>Adjustments</th>
            <th>10-Pt Rating</th>
            <th>Disbursement Target</th>
            <th>Final Payout</th>
            <th>Payment Action</th>
          </tr>
        </thead>
        <tbody>
          ${payRows.map((a) => {
            const gross = a.earnings ? a.earnings.gross : expectedPay(e);
            const deduct = a.deduction || 0;
            const bonus = a.bonus_amount || 0;
            const finalPay = a.final_payout_amount != null ? a.final_payout_amount : Math.max(0, gross - deduct + bonus);
            const score10 = a.score_10 != null ? Number(a.score_10) : (a.stars ? a.stars * 2 : null);

            return html`
              <tr class="${a.paid_at ? 'is-paid' : ''}">
                <td>
                  <button class="link-btn" data-profile="${a.worker_id}" style="font-weight:700;text-align:left;">
                    ${a.name}
                  </button>
                  <small class="muted" style="display:block;">${a.chosen_roles || 'Crew'}</small>
                </td>
                <td>
                  <small>${a.checkin_at ? fmtTime(a.checkin_at) : '—'} → ${a.checkout_at ? fmtTime(a.checkout_at) : '—'}</small>
                  ${a.earnings ? html`<small class="muted" style="display:block;">${fmtHours(a.earnings.hours)}</small>` : ''}
                </td>
                <td>
                  <b>${money(gross)}</b>
                </td>
                <td>
                  ${deduct > 0 ? html`<span class="pay-adj-deduct" data-adjust="${a.id}" title="Click to edit adjustments">-RM${deduct.toFixed(2)}</span> ` : ''}
                  ${bonus > 0 ? html`<span class="pay-adj-bonus" data-adjust="${a.id}" title="Click to edit adjustments">+RM${bonus.toFixed(2)}</span> ` : ''}
                  ${deduct === 0 && bonus === 0 ? html`<button type="button" class="pay-adj-neutral" data-adjust="${a.id}">+ Adjust</button>` : ''}
                  ${a.adjustment_note ? html`<small class="muted" style="display:block;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${a.adjustment_note}</small>` : ''}
                </td>
                <td>
                  ${score10 != null
                    ? html`<button class="rating-10-badge" data-rate="${a.id}" title="Edit rating">★ ${score10.toFixed(1)}/10</button>`
                    : html`<button class="btn btn-ghost btn-sm" data-rate="${a.id}">Rate</button>`}
                </td>
                <td>
                  <small style="display:block;"><b>${a.bank_name || 'Bank'}</b> · <code>${a.bank_account_no || '—'}</code></small>
                  <small class="muted">${a.bank_account_name || a.name}</small>
                </td>
                <td>
                  <b style="color:var(--brand);font-size:1.05rem;">${money(finalPay)}</b>
                </td>
                <td>
                  ${a.paid_at
                    ? html`<span class="chip chip-approved">Paid ${fmtDate(a.paid_at)}</span><button class="link-btn small" data-undo-paid="${a.id}">Undo</button>`
                    : html`<button class="btn btn-primary btn-sm" data-mark-paid="${a.id}">Mark Paid</button>`}
                </td>
              </tr>`;
          })}
        </tbody>
      </table>
    </div>`;

  const byBatch = (list) => currentBatchFilter === 'all'
    ? list
    : list.filter((a) => String(a.batch_number || 1) === currentBatchFilter);

  const renderCrewListByFilter = () => {
    const fCrew = byBatch(crew);
    const fPending = byBatch(pending);
    const fWaitlisted = byBatch(waitlisted);
    const fSubstitutes = byBatch(substitutes);
    const fAll = byBatch(applications);

    if (currentCrewFilter === 'approved') {
      return fCrew.length ? html`<div class="card list crew-list">${fCrew.map(crewRow)}</div>` : html`<p class="muted pad">No approved crew members yet.</p>`;
    }
    if (currentCrewFilter === 'pending') {
      return fPending.length ? html`<div class="card list">${fPending.map(applicantRow)}</div>` : html`<p class="muted pad">No pending applicants.</p>`;
    }
    if (currentCrewFilter === 'waitlisted') {
      return fWaitlisted.length ? html`<div class="card list">${fWaitlisted.map(waitlistRow)}</div>` : html`<p class="muted pad">Waitlist queue is empty.</p>`;
    }
    if (currentCrewFilter === 'substitutes') {
      return fSubstitutes.length ? html`<div class="card list">${fSubstitutes.map(substituteRow)}</div>` : html`<p class="muted pad">No substitute nominations.</p>`;
    }
    // 'all'
    return html`
      <div class="card list crew-list">
        ${fAll.length === 0 ? html`<p class="muted pad">No applications yet.</p>`
          : fAll.map((a) => {
            if (a.status === 'approved') return crewRow(a);
            if (a.status === 'pending') return applicantRow(a);
            if (a.status === 'waitlisted') return waitlistRow(a);
            if (a.replacement_status === 'pending' || a.replacement_worker_id) return substituteRow(a);
            return html`
              <div class="list-row">
                ${who(a)}
                ${statusChip(a.status)}
                ${a.status === 'rejected' ? html`<button class="btn btn-ghost btn-sm" data-status="${a.id}" data-to="pending">Reconsider</button>` : html`<span></span>`}
              </div>`;
          })}
      </div>`;
  };

  const drawPage = () => {
    mount(view, html`
      <a class="back" href="#/events">${raw(icons.back)} All events</a>
      <div class="page-head">
        <div>
          <h1>${e.title}</h1>
          <p class="muted">${!isEnded(e) && e.is_urgent ? html`<span class="job-badge-urgent">Urgent</span> ` : ''}${eventStatusChip(e)} · <span class="meta-datetime">${fmtRange(e.start_at, e.end_at)}</span></p>
        </div>
        <div class="row" style="flex-wrap: wrap; gap: 8px;">
          ${e.whatsapp_group_link ? html`
            <a class="whatsapp-group-btn" href="${e.whatsapp_group_link}" target="_blank" rel="noopener">
              ${raw(icons.chat)} WhatsApp Group
            </a>` : ''}
          <a class="btn btn-primary" href="#/events/${id}/chat">${raw(icons.chat)} Group chat${messageCount ? html` <span class="count">${messageCount}</span>` : ''}</a>
          <button class="btn ${e.is_urgent ? 'btn-urgent-active' : 'btn-urgent'}" id="toggle-urgent" type="button">
            ${e.is_urgent ? 'Urgent: On' : 'Urgent'}
          </button>
          <a class="btn btn-ghost" href="#/events/${id}/edit">Edit</a>
          <button class="btn btn-ghost" id="toggle-open">${e.status === 'open' ? 'Close applications' : 'Reopen'}</button>
          <button class="btn btn-ghost btn-danger-text" id="del">Delete</button>
        </div>
      </div>

      <div class="detail-grid">
        <section class="card">
          <dl class="facts">
            <div><dt>${raw(icons.pin)} Where</dt><dd>${e.location_name}<small>Check-in radius ${e.radius_m} m</small></dd></div>
            <div><dt>${raw(icons.cash)} Pay</dt><dd>${payLabel(e)}</dd></div>
            <div><dt>${raw(icons.shirt)} Dress code</dt><dd>${e.dress_code || e.outfit_head_to_toe || '—'}</dd></div>
            <div><dt>${raw(icons.users)} Crew</dt><dd>${crew.length} of ${e.slots} filled${e.min_rank !== 'rookie' ? html` · needs ${rankBadge(rankByKey(e.min_rank))}+` : ''}</dd></div>
          </dl>
          ${e.description ? html`<p class="desc">${e.description}</p>` : ''}
          ${e.skills || e.languages ? html`<div class="reqs">
            ${e.skills ? html`<div><span class="label">Skills</span>${tagChips(e.skills)}</div>` : ''}
            ${e.languages ? html`<div><span class="label">Languages</span>${tagChips(e.languages)}</div>` : ''}</div>` : ''}
        </section>
        <section class="card card-flush"><div id="ev-map" class="map"></div></section>
      </div>

      <!-- Group Announcement (Telegram) -->
      <div class="telegram-broadcast-card">
        <div class="row-between" style="align-items:center;">
          <h3 style="margin:0;">Group Announcement (Telegram)</h3>
          <span class="chip ${e.telegram_chat_id ? 'chip-approved' : 'chip-pending'}">
            ${e.telegram_chat_id ? 'Connected' : 'Not connected'}
          </span>
        </div>
        ${e.telegram_chat_id ? html`
          <p class="muted small" style="margin:0;">
            Send a quick update or reminder to your event's Telegram group.
          </p>
          <div class="telegram-templates">
            <button type="button" class="btn btn-ghost btn-sm tg-preset" data-msg="Shift Reminder: Please arrive by call time in your assigned outfit.">Reminder (1h)</button>
            <button type="button" class="btn btn-ghost btn-sm tg-preset" data-msg="Team Briefing: Briefing is starting now at the main booth. Please report immediately.">Briefing Starting</button>
            <button type="button" class="btn btn-ghost btn-sm tg-preset" data-msg="Shift Wrap-Up: Please submit your final counts and check out.">Wrap-up &amp; Checkout</button>
          </div>
          <div class="field-row" style="margin:0;gap:8px;">
            <input id="tg-msg" placeholder="Write an announcement..." style="flex:1;">
            <button type="button" class="btn btn-primary" id="tg-send">Send Message</button>
          </div>
        ` : html`
          <p class="muted small" style="margin:0;">
            No Telegram group linked yet. Add one in <a href="#/events/${id}/edit">Edit Event</a> to send announcements here.
          </p>
        `}
      </div>

      <!-- Color-Coded Attendance & Task Audit Table -->
      <h2 class="section-title">Attendance &amp; Tasks <span class="count">${crew.length} crew</span></h2>
      ${renderAuditTable()}

      <!-- Unified Organiser Crew Card & Instant Vetting -->
      <div class="row-between" style="align-items:center;gap:10px;flex-wrap:wrap;margin-top:22px;margin-bottom:10px;">
        <h2 class="section-title" style="margin:0;">Crew &amp; Applicants <span class="count">${applications.length} total</span></h2>
        ${(e.batches || 1) > 1 ? html`
          <select id="crew-batch-select" style="width:auto;min-width:140px;padding:6px 10px;font-size:.84rem;">
            <option value="all" ${currentBatchFilter === 'all' ? 'selected' : ''}>All Batches</option>
            ${Array.from({ length: e.batches || 1 }, (_, i) => i + 1).map((bNum) => {
              const bInfo = batchList.find((x) => Number(x.batch) === bNum);
              const bCrewCount = crew.filter((a) => Number(a.batch_number || 1) === bNum).length;
              return html`<option value="${bNum}" ${currentBatchFilter === String(bNum) ? 'selected' : ''}>${bInfo?.label || `Batch ${bNum}`} (${bCrewCount}${bInfo?.slots ? `/${bInfo.slots}` : ''})</option>`;
            })}
          </select>` : ''}
      </div>
      <div class="crew-filter-bar">
        <button type="button" class="crew-filter-btn ${currentCrewFilter === 'all' ? 'active' : ''}" data-crew-tab="all">
          All <span class="crew-filter-badge">${applications.length}</span>
        </button>
        <button type="button" class="crew-filter-btn ${currentCrewFilter === 'approved' ? 'active' : ''}" data-crew-tab="approved">
          Approved <span class="crew-filter-badge">${crew.length}/${e.slots}</span>
        </button>
        <button type="button" class="crew-filter-btn ${currentCrewFilter === 'pending' ? 'active' : ''}" data-crew-tab="pending">
          Applicants <span class="crew-filter-badge">${pending.length}</span>
        </button>
        <button type="button" class="crew-filter-btn ${currentCrewFilter === 'waitlisted' ? 'active' : ''}" data-crew-tab="waitlisted">
          Waitlist <span class="crew-filter-badge">${waitlisted.length}</span>
        </button>
        <button type="button" class="crew-filter-btn ${currentCrewFilter === 'substitutes' ? 'active' : ''}" data-crew-tab="substitutes">
          Substitutes <span class="crew-filter-badge">${substitutes.length}</span>
        </button>
      </div>

      <div id="crew-list-container">
        ${renderCrewListByFilter()}
      </div>

      <!-- Single-Line Settlement Table -->
      ${payRows.length ? html`
        <h2 class="section-title">Settlement &amp; Final Payouts <span class="count">${payRows.filter((a) => a.paid_at).length}/${payRows.length} paid</span></h2>
        <p class="muted small">Disbursement due by ${fmtDate(payDueDate(e).toISOString())} (${e.payment_days ?? 14} days net). Still to disburse: <b>${money(toPay)}</b></p>
        ${renderSettlementTable()}
      ` : ''}

      <!-- Live Quantities Summary -->
      ${quantities && quantities.logs && quantities.logs.length ? html`
        <h2 class="section-title">Live Quantities Reported</h2>
        <div class="card" style="padding: 16px;">
          <div class="quantity-tally-list" style="margin-bottom: 12px;">
            ${Object.entries(quantities.totals).map(([item, total]) => html`
              <div class="quantity-tally-chip">
                <span>${item}:</span>
                <b>${total}</b>
              </div>`)}
          </div>
          <div class="card-flush list">
            ${quantities.logs.slice(0, 10).map((l) => html`
              <div class="list-row small">
                <span class="person-text"><b>${l.worker_name}</b> · ${l.item_name}${l.note ? ` (${l.note})` : ''}</span>
                <span class="dir-stat"><b>+${l.count}</b><small>${fmtTime(l.created_at)}</small></span>
              </div>`)}
          </div>
        </div>` : ''}

      <!-- Photo Tasks Management -->
      <h2 class="section-title">Photo Tasks <span class="count">${tasks.length}</span>
        <button class="btn btn-ghost btn-sm push" id="add-task">${raw(icons.plus)} Add task</button></h2>
      ${tasks.length ? html`<div class="card list">${tasks.map(taskRow)}</div>`
        : html`<div class="card task-empty">
            <p class="muted">Ask the crew for photo updates during the shift, e.g. a selfie at their post 30 minutes in, or a photo with the store. They see these tasks after they check in.</p>
            <div class="tag-pick">${TASK_PRESETS.map((p, i) => html`<button type="button" class="btn btn-ghost btn-sm" data-preset-task="${i}">+ ${p.title}</button>`)}</div>
          </div>`}

      <details class="card terms-card" style="margin-top:20px;"><summary><b>Payment &amp; rules</b> <span class="muted small">— part-timers agreed to these when applying</span></summary>
        ${termsBlock(e)}<h3 class="terms-title">Pay calculator</h3>${payEstimate(e)}</details>
    `);

    siteMap($('#ev-map'), e, checkPoints);

    // Bind crew tab filter buttons
    for (const b of $$('[data-crew-tab]', view)) {
      b.onclick = () => {
        currentCrewFilter = b.dataset.crewTab;
        drawPage();
      };
    }
    const batchSel = $('#crew-batch-select', view);
    if (batchSel) {
      batchSel.onchange = () => {
        currentBatchFilter = batchSel.value;
        drawPage();
      };
    }

    // Bind Telegram actions
    const tgSendBtn = $('#tg-send', view);
    if (tgSendBtn) {
      tgSendBtn.onclick = () => busy(tgSendBtn, async () => {
        const textMsg = $('#tg-msg', view).value.trim();
        if (!textMsg) return toast('Please type an announcement message.', 'error');
        const res = await api(`/api/admin/events/${id}/telegram/broadcast`, {
          method: 'POST',
          body: { message: textMsg },
        });
        toast(res.message || 'Announcement broadcasted to Telegram!');
        $('#tg-msg', view).value = '';
      });
    }
    for (const b of $$('.tg-preset', view)) {
      b.onclick = () => {
        const input = $('#tg-msg', view);
        if (input) input.value = b.dataset.msg;
      };
    }

    for (const b of $$('[data-override-att]', view)) {
      b.onclick = () => {
        const appId = Number(b.dataset.overrideAtt);
        const mode = b.dataset.mode;
        const a = applications.find((x) => x.id === appId);
        if (!a) return;
        const splitDT = (iso, fallbackIso) => {
          const src = iso || fallbackIso || '';
          if (!src) return { d: '', t: '' };
          const local = toLocalInput(src);
          const [d = '', t = ''] = local.split('T');
          return { d, t };
        };
        const nowIsoStr = new Date().toISOString();
        const inDT = splitDT(a.checkin_at, mode === 'checkin' ? nowIsoStr : '');
        const outDT = splitDT(a.checkout_at, mode === 'checkout' ? nowIsoStr : '');
        const combineDT = (d, t) => (d && t ? new Date(`${d}T${t}`).toISOString() : null);

        const m = modal(html`
          <h2>Approve / Edit Attendance</h2>
          <p class="muted">Manual override for <b>${a.name}</b> (if crew had GPS, battery, or browser issues).</p>
          <form id="att-override-form" class="form">
            <div class="field">
              <span class="label">Check-In</span>
              <div class="field-row" style="gap:8px;margin:0;">
                <input type="date" name="in_date" value="${inDT.d}" style="min-width:0;">
                <input type="time" name="in_time" value="${inDT.t}" style="min-width:0;">
              </div>
            </div>
            <div class="field">
              <span class="label">Check-Out</span>
              <div class="field-row" style="gap:8px;margin:0;">
                <input type="date" name="out_date" value="${outDT.d}" style="min-width:0;">
                <input type="time" name="out_time" value="${outDT.t}" style="min-width:0;">
              </div>
            </div>
            <label style="display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;cursor:pointer;">
              <input type="checkbox" name="briefed" ${a.briefing_checked_in_at || mode === 'checkin' ? 'checked' : ''} style="width:16px;height:16px;accent-color:var(--brand);">
              <span>Mark Briefing as Attended</span>
            </label>
            <div class="form-actions">
              <button type="button" class="btn btn-ghost" data-close>Cancel</button>
              <button type="submit" class="btn btn-primary">Save Attendance</button>
            </div>
          </form>
        `);
        $('[data-close]', m.el).onclick = () => m.close();
        $('#att-override-form', m.el).onsubmit = (ev) => {
          ev.preventDefault();
          const f = ev.target.elements;
          busy(ev.submitter, async () => {
            await api(`/api/admin/applications/${appId}/override-attendance`, {
              method: 'POST',
              body: {
                checkin_at: combineDT(f.in_date.value, f.in_time.value),
                checkout_at: combineDT(f.out_date.value, f.out_time.value),
                briefed: f.briefed.checked,
              },
            });
            m.close();
            toast(`Updated attendance for ${a.name}`);
            eventManage(view, id);
          });
        };
      };
    }

    // Photo download modal
    const photosBtn = $('#btn-export-photos', view);
    if (photosBtn) {
      photosBtn.onclick = () => busy(photosBtn, async () => {
        const { photos } = await api(`/api/admin/events/${id}/export/photos`);
        if (!photos || !photos.length) return toast('No photos submitted yet for this event.');
        const m = modal(html`
          <h2>📷 Submitted Photos (${photos.length})</h2>
          <p class="muted">Check-in, check-out, and task verification photos submitted by crew.</p>
          <div class="row" style="margin-bottom:12px;gap:8px;">
            <button type="button" class="btn btn-primary btn-sm" id="dl-all-photos">Download All (Open Tabs)</button>
          </div>
          <div class="past-photos-grid" style="max-height:55vh;overflow-y:auto;">
            ${photos.map((ph, idx) => html`
              <button type="button" class="past-photo-item kyc-img-btn" data-ph-idx="${idx}" title="${ph.worker_name} - ${ph.type}">
                <img src="${ph.url}" alt="${ph.type}">
                <small style="display:block;font-size:0.7rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${ph.worker_name} · ${ph.type}</small>
                <span class="kyc-img-hint">🔍 View</span>
              </button>
            `)}
          </div>
        `, { wide: true });

        for (const b of $$('[data-ph-idx]', m.el)) {
          b.onclick = () => {
            const ph = photos[Number(b.dataset.phIdx)];
            if (!ph) return;
            imageLightbox(ph.url, `${ph.worker_name} - ${ph.type}`, {
              subtitle: ph.time ? fmtDateTime(ph.time) : '',
              filename: ph.filename || `${ph.worker_name}_${ph.type}.png`
            });
          };
        }
        $('#dl-all-photos', m.el).onclick = () => {
          photos.slice(0, 15).forEach((p, idx) => {
            setTimeout(() => {
              const a = document.createElement('a');
              a.href = p.url;
              a.download = p.filename;
              a.target = '_blank';
              a.click();
            }, idx * 250);
          });
          if (photos.length > 15) toast('Downloading first 15 photos in sequence. Click individual photos to download more.');
        };
      });
    }

    // Bind event actions
    $('#toggle-urgent').onclick = (ev) => busy(ev.currentTarget, async () => {
      const res = await api(`/api/admin/events/${id}/urgent`, { method: 'POST', body: { urgent: !e.is_urgent } });
      toast(res.message || 'Updated');
      reload();
    });
    $('#toggle-open').onclick = (ev) => busy(ev.currentTarget, async () => {
      await api(`/api/admin/events/${id}`, { method: 'PUT', body: { ...e, status: e.status === 'open' ? 'closed' : 'open' } });
      reload();
    });
    $('#del').onclick = async () => {
      if (!(await confirmDialog(`Delete “${e.title}”? All applications, check-ins and ratings for it will be removed.`, 'Delete event', true))) return;
      await api(`/api/admin/events/${id}`, { method: 'DELETE' });
      toast('Event deleted');
      location.hash = '#/events';
    };

    for (const b of $$('[data-status]', view)) {
      b.onclick = () => busy(b, async () => {
        await api(`/api/admin/applications/${b.dataset.status}/status`, { method: 'POST', body: { status: b.dataset.to } });
        reload();
      });
    }
    for (const b of $$('[data-kick-briefing]', view)) {
      b.onclick = async () => {
        if (!(await confirmDialog('Kick this crew member from the shift for failing to attend the mandatory briefing?', 'Yes, kick crew', true))) return;
        await busy(b, () => api(`/api/admin/applications/${b.dataset.kickBriefing}/kick-briefing`, { method: 'POST' }));
        toast('Crew member removed for missing briefing.');
        reload();
      };
    }
    for (const b of $$('[data-rep-approve]', view)) {
      b.onclick = () => busy(b, async () => {
        const res = await api(`/api/admin/applications/${b.dataset.repApprove}/replacement/approve`, { method: 'POST' });
        toast(res.message || 'Substitute approved and slot transferred.');
        reload();
      });
    }
    for (const b of $$('[data-rep-reject]', view)) {
      b.onclick = () => busy(b, async () => {
        await api(`/api/admin/applications/${b.dataset.repReject}/replacement/reject`, { method: 'POST' });
        toast('Substitute request declined.');
        reload();
      });
    }

    for (const b of $$('[data-profile]', view)) b.onclick = () => profileModal(Number(b.dataset.profile));
    for (const b of $$('[data-proof]', view)) {
      b.onclick = () => proofModal(applications.find((a) => a.id === Number(b.dataset.proof)), b.dataset.kind, e);
    }
    for (const b of $$('[data-rate]', view)) {
      b.onclick = () => rateModal(applications.find((a) => a.id === Number(b.dataset.rate)), reload);
    }
    for (const b of $$('[data-adjust]', view)) {
      b.onclick = () => payAdjustModal(applications.find((a) => a.id === Number(b.dataset.adjust)), e, reload);
    }
    for (const b of $$('[data-deduct]', view)) {
      b.onclick = () => deductModal(applications.find((a) => a.id === Number(b.dataset.deduct)), e, reload);
    }
    for (const b of $$('[data-mark-paid]', view)) {
      b.onclick = () => markPaidModal(applications.find((a) => a.id === Number(b.dataset.markPaid)), e, reload);
    }
    for (const b of $$('[data-undo-paid]', view)) {
      b.onclick = () => busy(b, async () => {
        await api(`/api/admin/applications/${b.dataset.undoPaid}/paid`, { method: 'POST', body: { paid: false } });
        toast('Payment marked as unpaid.');
        reload();
      });
    }

    bindPayEstimate(view, e);
    for (const b of $$('[data-copy]', view)) {
      b.onclick = async () => {
        try { await navigator.clipboard.writeText(b.dataset.copy); toast('Account number copied'); }
        catch { toast('Could not copy — select the number instead', 'error'); }
      };
    }

    $('#add-task').onclick = () => taskModal(e, null, reload);
    for (const b of $$('[data-preset-task]', view)) b.onclick = () => taskModal(e, TASK_PRESETS[Number(b.dataset.presetTask)], reload);
    for (const b of $$('[data-edit-task]', view)) b.onclick = () => taskModal(e, tasks.find((t) => t.id === Number(b.dataset.editTask)), reload);
    for (const b of $$('[data-del-task]', view)) {
      b.onclick = async () => {
        const t = tasks.find((x) => x.id === Number(b.dataset.delTask));
        if (!(await confirmDialog(`Delete the task “${t.title}”? Photos the crew sent for it are removed too.`, 'Delete task', true))) return;
        await busy(b, () => api(`/api/admin/tasks/${t.id}`, { method: 'DELETE' }));
        reload();
      };
    }
    for (const b of $$('[data-shot]', view)) {
      b.onclick = () => {
        const s = submissions.find((x) => x.id === Number(b.dataset.shot));
        shotModal(s, tasks.find((t) => t.id === s.task_id), crew.find((a) => a.id === s.application_id), e);
      };
    }
  };

  drawPage();
}

// ---------------------------------------------------------------- shift tasks

async function taskModal(e, t, onDone) {
  const editing = !!t?.id;
  const whenMode = t?.repeat_min != null ? 'repeat' : (t ? (t.due_min != null ? 'timed' : 'any') : 'timed');
  const initType = ['drive', 'check'].includes(t?.task_type) ? t.task_type : 'photo';
  let modalPresets = editing ? [] : await cachedApi('/api/admin/task-presets').then((r) => r.presets || []).catch(() => []);
  const m = modal(html`
    <h2>${editing ? 'Edit task' : 'New task'}</h2>
    <p class="muted">Crew see this on their shift after they check in.</p>
    ${editing ? '' : html`<div class="tag-pick task-presets" id="task-presets-box"></div>`}
    <form id="task-form" class="form">
      <div class="field">
        <span class="label">Completion method</span>
        <div class="field-row" style="gap: 10px; flex-wrap: wrap;">
          <label class="radio"><input type="radio" name="task_type" value="check" ${initType === 'check' ? 'checked' : ''}> Checkbox (opt. photo)</label>
          <label class="radio"><input type="radio" name="task_type" value="photo" ${initType === 'photo' ? 'checked' : ''}> Photo required</label>
          <label class="radio"><input type="radio" name="task_type" value="drive" ${initType === 'drive' ? 'checked' : ''}> Google Drive (link)</label>
        </div>
      </div>
      <label class="field" id="drive-url-field" ${initType === 'drive' ? '' : 'hidden'}>
        <span class="label">Google Drive Link *</span>
        <input type="url" name="drive_url" maxlength="500" value="${t?.drive_url || ''}" placeholder="https://drive.google.com/drive/folders/...">
        <span class="hint">Part-timers will be redirected to this link when they tap the task.</span>
      </label>
      <label class="field"><span class="label">Task (what to do)</span>
        <input name="title" maxlength="120" required value="${t?.title || ''}" placeholder="${initType === 'drive' ? 'e.g. Upload event photos to Drive' : 'e.g. Selfie at your post'}"></label>
      <label class="field"><span class="label">Instructions <small class="muted">(optional)</small></span>
        <textarea name="instructions" rows="3" maxlength="1000" placeholder="What should they upload or show?">${t?.instructions || ''}</textarea></label>
      <div class="field"><span class="label">When</span>
        <label class="radio"><input type="radio" name="when" value="timed" ${whenMode === 'timed' ? 'checked' : ''}>
          <span class="inline-num">Within the first <input type="number" name="due_min" min="0" max="1440" step="5" value="${t?.due_min ?? 30}"> minutes of the start</span></label>
        <label class="radio"><input type="radio" name="when" value="repeat" ${whenMode === 'repeat' ? 'checked' : ''}>
          <span class="inline-num">Recurring every <input type="number" name="repeat_min" min="5" max="720" step="5" value="${t?.repeat_min ?? 60}"> minutes during the shift</span></label>
        <label class="radio"><input type="radio" name="when" value="any" ${whenMode === 'any' ? 'checked' : ''}> Any time during the shift</label>
        <span class="hint">Event starts ${fmtDateTime(e.start_at)}.</span>
      </div>
      ${editing ? '' : html`<label class="field field-inline"><input type="checkbox" name="save_preset"><span>Save as reusable preset for future events</span></label>`}
      <button class="btn btn-primary btn-block" type="submit">${editing ? 'Save task' : 'Add task'}</button>
    </form>`);
  const f = $('#task-form', m.el);
  const syncType = () => {
    const isDrive = f.elements.task_type.value === 'drive';
    $('#drive-url-field', m.el).hidden = !isDrive;
    f.elements.drive_url.required = isDrive;
    f.elements.title.placeholder = isDrive ? 'e.g. Upload event photos to Drive' : 'e.g. Selfie at your post';
  };
  for (const r of $$('input[name="task_type"]', f)) r.onchange = syncType;
  syncType();

  const drawModalPresets = () => {
    const box = $('#task-presets-box', m.el);
    if (!box) return;
    mount(box, modalPresets.map((p, i) => html`
      <span style="display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:999px;overflow:hidden;">
        <button type="button" class="btn btn-ghost btn-sm" data-p="${i}" style="border:0;border-radius:0;">+ ${p.title}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-del-mp="${i}" title="Delete preset" style="border:0;border-left:1px solid var(--line);border-radius:0;padding:4px 8px;color:var(--muted);">×</button>
      </span>`));
    for (const b of $$('[data-p]', box)) {
      b.onclick = () => {
        const p = modalPresets[Number(b.dataset.p)];
        f.elements.task_type.value = p.task_type || 'photo';
        syncType();
        if (p.drive_url) f.elements.drive_url.value = p.drive_url;
        f.elements.title.value = p.title;
        f.elements.instructions.value = p.instructions || '';
        f.elements.when.value = p.repeat_min != null ? 'repeat' : (p.due_min == null ? 'any' : 'timed');
        if (p.due_min != null) f.elements.due_min.value = p.due_min;
        if (p.repeat_min != null) f.elements.repeat_min.value = p.repeat_min;
      };
    }
    for (const dbBtn of $$('[data-del-mp]', box)) {
      dbBtn.onclick = async () => {
        modalPresets.splice(Number(dbBtn.dataset.delMp), 1);
        drawModalPresets();
        await api('/api/admin/task-presets', { method: 'PUT', body: { presets: modalPresets } }).catch(() => {});
      };
    }
  };
  drawModalPresets();
  f.elements.due_min.onfocus = () => { f.elements.when.value = 'timed'; };
  f.elements.repeat_min.onfocus = () => { f.elements.when.value = 'repeat'; };
  f.onsubmit = (ev) => {
    ev.preventDefault();
    const tType = f.elements.task_type.value;
    const isDrive = tType === 'drive';
    const whenVal = f.elements.when.value;
    const body = {
      task_type: ['drive', 'check'].includes(tType) ? tType : 'photo',
      drive_url: isDrive ? f.elements.drive_url.value.trim() : null,
      title: f.elements.title.value,
      instructions: f.elements.instructions.value,
      due_min: whenVal === 'timed' ? f.elements.due_min.value : null,
      repeat_min: whenVal === 'repeat' ? f.elements.repeat_min.value : null,
    };
    busy(ev.submitter, async () => {
      await api(editing ? `/api/admin/tasks/${t.id}` : `/api/admin/events/${e.id}/tasks`, { method: editing ? 'PUT' : 'POST', body });
      if (!editing && f.elements.save_preset?.checked && !modalPresets.some((p) => p.title.toLowerCase() === body.title.trim().toLowerCase())) {
        modalPresets.push({ ...body, title: body.title.trim() });
        await api('/api/admin/task-presets', { method: 'PUT', body: { presets: modalPresets } }).catch(() => {});
      }
      m.close();
      toast(editing ? 'Task updated' : 'Task added — crew will see it after checking in');
      onDone();
    });
  };
}

function shotModal(s, t, a, e) {
  const late = taskLate(t, e, s);
  const title = `${t.title} - ${a.name}`;
  const m = modal(html`
    <div class="row-between" style="align-items:center;margin-bottom:10px;">
      <h2 style="margin:0;padding-right:0;">${t.title}</h2>
      ${s.photo ? html`
        <button type="button" class="btn btn-primary btn-sm" id="shot-view-full" style="margin-right:32px;">
          ${raw(icons.download)} View &amp; Download
        </button>` : ''}
    </div>
    <p class="muted">${a.name} · sent ${fmtDateTime(s.created_at)}
      ${late ? html` <span class="chip chip-rejected">After the deadline</span>` : t.due_min != null ? html` <span class="chip chip-approved">On time</span>` : ''}</p>
    ${s.photo ? html`
      <div style="cursor:pointer;position:relative;" id="shot-img-box" title="Click to view full image and download">
        <img class="proof-big" src="${s.photo}" alt="Photo from ${a.name}">
        <div style="position:absolute;bottom:8px;right:8px;background:rgba(0,0,0,0.7);color:#fff;padding:4px 8px;border-radius:6px;font-size:0.75rem;">🔍 Click to expand</div>
      </div>` : ''}
    ${s.note ? html`<p class="note">“${s.note}”</p>` : ''}
    <p class="small muted">${s.distance != null ? `${fmtDistance(s.distance)} from ${e.location_name}` : 'No location was shared with this photo.'}
      · ${taskDueLabel(t, e)}</p>`, { wide: true });

  const openFull = () => imageLightbox(s.photo, title, {
    subtitle: `${a.name} · sent ${fmtDateTime(s.created_at)}`,
    note: s.note ? `“${s.note}”` : null,
    filename: `${a.name.replace(/\s+/g, '_')}_${t.title.replace(/\s+/g, '_')}.png`
  });
  $('#shot-view-full', m.el)?.addEventListener('click', openFull);
  $('#shot-img-box', m.el)?.addEventListener('click', openFull);
}

function deductModal(a, e, onDone) {
  const late = Math.max(0, lateMinutes(a, e));
  const rules = dedRules(e);
  const gross = a.earnings ? a.earnings.gross : expectedPay(e);
  // Rebuild what was saved before: items whose label starts with a rule's label tick that rule.
  let saved = [];
  try { saved = JSON.parse(a.deduction_items || '[]'); } catch { saved = []; }
  if (!saved.length && a.deduction) saved = [{ label: a.deduction_reason || 'Deduction', amount: a.deduction }];
  const used = new Set();
  const ruleState = rules.map((r, i) => {
    const hit = saved.findIndex((s, j) => !used.has(j) && s.label.startsWith(r.label));
    if (hit >= 0) used.add(hit);
    return { on: hit >= 0 || (!saved.length && !!r.per_min && late > 0), amount: hit >= 0 ? saved[hit].amount : ruleCharge(r, late), i };
  });
  const custom = saved.filter((_, j) => !used.has(j));

  const m = modal(html`
    <h2>Deduct pay · ${a.name}</h2>
    <p class="muted">Pick what applies from this event's deduction list. ${a.name.split(' ')[0]} sees each item in My shifts.</p>
    ${late > 0 ? html`<p class="callout callout-warn">Checked in ${late} minutes late${a.checkin_at ? ` (${fmtTime(a.checkin_at)})` : ''}.</p>` : ''}
    <form id="deduct-form" class="form">
      <div class="ded-pick">
        ${rules.map((r, i) => html`<label class="ded-opt">
          <input type="checkbox" data-rule="${i}" ${ruleState[i].on ? 'checked' : ''}>
          <span><b>${r.label}</b><small class="muted">${r.per_min ? `${money(r.amount)} per ${r.per_min} min late${late > 0 ? ` · ${late} min late` : ''}` : 'From the event rules'}</small></span>
          <span class="inline-num"><input type="number" min="0" step="0.5" data-amt="${i}" value="${ruleState[i].amount}"></span>
        </label>`)}
        <label class="ded-opt">
          <input type="checkbox" data-rule="other" ${custom.length ? 'checked' : ''}>
          <span><b>Other</b><input class="ded-other" maxlength="100" placeholder="Reason" value="${custom.map((c) => c.label).join(', ')}"></span>
          <span class="inline-num"><input type="number" min="0" step="0.5" data-amt="other" value="${custom.reduce((n, c) => n + c.amount, 0) || ''}"></span>
        </label>
      </div>
      <div class="ded-sum">
        <span>Pay ${a.earnings ? `for ${fmtHours(a.earnings.hours)}` : '(full shift)'}</span><b>${money(gross)}</b>
        <span>Deductions</span><b class="warn" id="ded-total">−${money(0)}</b>
        <span>They will receive</span><b id="ded-net">${money(gross)}</b>
      </div>
      <div class="row-end">
        ${a.deduction ? html`<button type="button" class="btn btn-ghost" id="deduct-clear">Remove all</button>` : ''}
        <button class="btn btn-primary" type="submit">Save deduction</button></div>
    </form>`);
  const form = $('#deduct-form', m.el);
  const items = () => {
    const out = [];
    rules.forEach((r, i) => {
      if (!form.querySelector(`[data-rule="${i}"]`).checked) return;
      const amount = Number(form.querySelector(`[data-amt="${i}"]`).value) || 0;
      out.push({ label: r.per_min && late > 0 ? `${r.label} (${late} min)` : r.label, amount });
    });
    if (form.querySelector('[data-rule="other"]').checked) {
      out.push({ label: form.querySelector('.ded-other').value.trim(), amount: Number(form.querySelector('[data-amt="other"]').value) || 0 });
    }
    return out.filter((x) => x.amount > 0);
  };
  const update = () => {
    const total = items().reduce((n, x) => n + x.amount, 0);
    $('#ded-total', m.el).textContent = `−${money(Math.min(total, gross))}`;
    $('#ded-net', m.el).textContent = money(Math.max(0, gross - total));
  };
  form.addEventListener('input', (ev) => {
    const key = ev.target.dataset.amt ?? (ev.target.classList.contains('ded-other') ? 'other' : null);
    if (key != null) form.querySelector(`[data-rule="${key}"]`).checked = true;
    update();
  });
  update();
  const save = (btn, list) => busy(btn, async () => {
    await api(`/api/admin/applications/${a.id}/deduct`, { method: 'POST', body: { items: list } });
    m.close();
    toast(list.length ? 'Deduction saved' : 'Deduction removed');
    onDone();
  });
  $('#deduct-clear', m.el)?.addEventListener('click', (ev) => save(ev.currentTarget, []));
  form.onsubmit = (ev) => {
    ev.preventDefault();
    const list = items();
    if (list.some((x) => !x.label)) return toast('Give a reason for the “Other” deduction.', 'error');
    save(ev.submitter, list);
  };
}

function proofModal(a, kind, e) {
  const lat = a[`${kind}_lat`], lng = a[`${kind}_lng`];
  const photoUrl = a[`${kind}_photo`];
  const title = `${a.name} · ${kind === 'checkin' ? 'Check in' : 'Check out'}`;
  const m = modal(html`
    <div class="row-between" style="align-items:center;margin-bottom:10px;">
      <h2 style="margin:0;padding-right:0;">${title}</h2>
      ${photoUrl ? html`
        <button type="button" class="btn btn-primary btn-sm" id="proof-view-full" style="margin-right:32px;">
          ${raw(icons.download)} View &amp; Download
        </button>` : ''}
    </div>
    ${photoUrl ? html`
      <div style="cursor:pointer;position:relative;" id="proof-img-box" title="Click to view full image and download">
        <img class="proof-big" src="${photoUrl}" alt="Proof photo">
        <div style="position:absolute;bottom:8px;right:8px;background:rgba(0,0,0,0.7);color:#fff;padding:4px 8px;border-radius:6px;font-size:0.75rem;">🔍 Click to expand</div>
      </div>` : ''}
    <dl class="facts facts-compact">
      <div><dt>Time</dt><dd>${fmtDateTime(a[`${kind}_at`])}</dd></div>
      <div><dt>Distance from site</dt><dd>${fmtDistance(a[`${kind}_distance`])}
        ${kind === 'checkout' && a.checkout_outside ? html` <span class="chip chip-rejected">Outside check-in area</span>` : ''}</dd></div>
      <div><dt>GPS accuracy</dt><dd>${a[`${kind}_accuracy`] ? `± ${Math.round(a[`${kind}_accuracy`])} m` : '—'}</dd></div>
    </dl>
    <div id="proof-map" class="map"></div>`, { wide: true });
  siteMap($('#proof-map', m.el), e, [{ lat, lng, label: `${a.name}` }]);

  const openFull = () => imageLightbox(photoUrl, title, {
    subtitle: `${fmtDateTime(a[`${kind}_at`])} · ${fmtDistance(a[`${kind}_distance`])} from site`,
    filename: `${a.name.replace(/\s+/g, '_')}_${kind}.png`
  });
  $('#proof-view-full', m.el)?.addEventListener('click', openFull);
  $('#proof-img-box', m.el)?.addEventListener('click', openFull);
}

// ---------------------------------------------------------------- crew directory

function rankChangeModal({ workerId, workerName, fromLabel, targetRank, onDone, onCancel }) {
  const targetLabel = targetRank === 'auto' ? 'Automatic (by shifts & rating)' : (rankByKey(targetRank)?.name || targetRank);
  let submitted = false;
  const m = modal(html`
    <h2>Change Rank — ${workerName}</h2>
    <p class="muted">Updating rank from <b>${fromLabel}</b> to <b>${targetLabel}</b>.</p>
    <form id="rank-reason-form" class="form">
      <label class="field">
        <span class="label">Reason for promotion / demotion *</span>
        <textarea name="reason" rows="3" maxlength="500" required placeholder="e.g. Consistently punctual, took initiative, and handled crowd well"></textarea>
      </label>
      <div class="row" style="justify-content:flex-end;gap:8px;">
        <button type="button" class="btn btn-ghost" id="rank-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary">Confirm Rank Change</button>
      </div>
    </form>
  `);
  const prevClose = m.close;
  m.close = () => {
    if (!submitted && onCancel) onCancel();
    prevClose();
  };
  $('#rank-cancel', m.el).onclick = () => m.close();
  $('#rank-reason-form', m.el).onsubmit = (ev) => {
    ev.preventDefault();
    const reason = ev.target.elements.reason.value.trim();
    if (!reason) return toast('Please enter a reason for changing the rank.', 'error');
    busy(ev.submitter, async () => {
      const res = await api(`/api/admin/workers/${workerId}/rank`, {
        method: 'POST',
        body: { rank: targetRank, reason },
      });
      submitted = true;
      toast(res.message || 'Rank updated');
      prevClose();
      onDone();
    });
  };
}

async function crewList(view) {
  const [{ workers }, settings] = await Promise.all([
    cachedApi('/api/admin/workers'),
    cachedApi('/api/admin/settings'),
  ]);
  const ranks = state.meta.ranks;
  const counts = Object.fromEntries(ranks.map((r) => [r.key, workers.filter((w) => w.stats.rank.key === r.key).length]));

  mount(view, html`
    <div class="page-head"><div><h1>Crew &amp; ranks</h1><p class="muted">${workers.length} part-timers, best first.</p></div></div>
    <div class="ladder">${ranks.map((r) => html`
      <div class="ladder-step ladder-${r.key}">
        ${rankBadge(r, true)}
        <b class="ladder-count">${counts[r.key]}</b>
        <small>${r.minJobs ? `${r.minJobs}+ rated shifts, ${r.minAvg.toFixed(1)}★+ avg` : 'Starting rank'}</small>
      </div>`)}</div>

    <section class="card settings-card" style="margin-bottom: 16px;">
      <form id="rating-vis-form" class="settings-form">
        <div class="settings-head">
          <div>
            <h3>Rating &amp; Feedback Visibility</h3>
            <p class="muted small">Control whether part-timers can view their own scores and feedback.</p>
          </div>
        </div>

        <div class="settings-list">
          <label class="setting-row">
            <div class="setting-copy">
              <b>Show rating score to part-timers</b>
              <small class="muted">When off, part-timers only see their rank and completed shift count.</small>
            </div>
            <span class="toggle-switch">
              <input type="checkbox" name="show_worker_ratings" ${settings.show_worker_ratings ? 'checked' : ''}>
              <span class="toggle-slider"></span>
            </span>
          </label>

          <div id="rating-unlock-opts" class="settings-sublist" ${settings.show_worker_ratings ? '' : 'hidden'}>
            <div class="setting-row">
              <div class="setting-copy">
                <b>Unlock score after</b>
                <small class="muted">Minimum completed shifts required before score is revealed.</small>
              </div>
              <select name="rating_unlock_threshold" class="setting-select">
                ${[5, 10].map((n) => html`<option value="${n}" ${Number(settings.rating_unlock_threshold) === n ? 'selected' : ''}>${n} shifts</option>`)}
                ${![5, 10].includes(Number(settings.rating_unlock_threshold)) ? html`<option value="${settings.rating_unlock_threshold}" selected>${settings.rating_unlock_threshold} shifts</option>` : ''}
              </select>
            </div>

            <label class="setting-row">
              <div class="setting-copy">
                <b>Show written organiser comments</b>
                <small class="muted">Keep off to treat written notes as internal-only for organisers.</small>
              </div>
              <span class="toggle-switch">
                <input type="checkbox" name="show_worker_feedback" ${settings.show_worker_feedback ? 'checked' : ''}>
                <span class="toggle-slider"></span>
              </span>
            </label>
          </div>
        </div>

        <div class="settings-foot">
          <button type="submit" class="btn btn-primary btn-sm">Save settings</button>
        </div>
      </form>
    </section>

    <div class="toolbar">
      <input id="q" type="search" placeholder="Search name, city or email">
      <select id="rank-f"><option value="">All ranks</option>${ranks.map((r) => html`<option value="${r.key}">${r.name}</option>`)}</select>
    </div>
    <div class="card list" id="crew"></div>`);

  const visForm = $('#rating-vis-form', view);
  visForm.elements.show_worker_ratings.onchange = () => {
    $('#rating-unlock-opts', view).hidden = !visForm.elements.show_worker_ratings.checked;
  };
  visForm.onsubmit = (ev) => {
    ev.preventDefault();
    busy(ev.submitter, async () => {
      await api('/api/admin/settings', {
        method: 'PUT',
        body: {
          show_worker_ratings: visForm.elements.show_worker_ratings.checked,
          show_worker_feedback: visForm.elements.show_worker_feedback.checked,
          rating_unlock_threshold: Number(visForm.elements.rating_unlock_threshold.value) || 5,
        },
      });
      toast('Rating visibility setting saved');
    });
  };

  const draw = () => {
    const q = $('#q').value.trim().toLowerCase();
    const rf = $('#rank-f').value;
    const rows = workers.filter((w) => (!rf || w.stats.rank.key === rf)
      && (!q || [w.name, w.email, w.city].some((s) => s?.toLowerCase().includes(q))));
    mount($('#crew'), rows.length ? rows.map((w, i) => html`
      <div class="list-row crew-dir">
        <span class="pos">${i + 1}</span>
        <a href="#/crew/${w.id}" class="crew-person-link">
          ${avatar(w.avatar, w.name, 44)}
          <span class="person-text"><b>${w.name}</b><span class="muted">${w.city || 'Profile not completed'}</span></span>
        </a>
        <div class="crew-rank-ctrl">
          ${rankBadge(w.stats.rank)}
          <select class="rank-override-select" data-set-rank="${w.id}" aria-label="Change rank for ${w.name}" title="Promote or demote rank">
            ${[...ranks].reverse().map((r) => html`<option value="${r.key}" ${w.stats.rank.key === r.key ? 'selected' : ''}>${r.name}</option>`)}
            ${w.stats.rank.isOverride ? html`<option value="auto">Reset to Auto</option>` : ''}
          </select>
        </div>
        <span class="dir-stat">${w.stats.avgScore10 ? html`<span class="rating-10-badge">★ ${w.stats.avgScore10.toFixed(1)}/10</span>` : (w.stats.ratedJobs && w.stats.avgStars != null) ? html`${stars(w.stats.avgStars)}<small>${w.stats.avgStars.toFixed(1)} avg</small>` : html`<small class="muted">Unrated</small>`}</span>
        <span class="dir-stat"><b>${w.stats.completed}</b><small>shifts done</small></span>
        <a href="#/crew/${w.id}" class="btn btn-ghost btn-sm crew-hist-btn">History</a>
      </div>`) : html`<p class="muted pad">Nobody matches.</p>`);

    for (const sel of $$('[data-set-rank]', $('#crew'))) {
      const w = rows.find((x) => String(x.id) === sel.dataset.setRank);
      const prevVal = w?.stats?.rank?.key || 'rookie';
      sel.onchange = () => {
        if (!w || sel.value === prevVal) return;
        rankChangeModal({
          workerId: w.id,
          workerName: w.name,
          fromLabel: w.stats.rank.name,
          targetRank: sel.value,
          onDone: () => crewList(view),
          onCancel: () => { sel.value = prevVal; },
        });
      };
    }
  };
  $('#q').oninput = draw;
  $('#rank-f').onchange = draw;
  draw();
}

function profileBody({ user, profile: p, stats, summary = {}, history = [], rankHistory = [], activeTab = 'work' }) {
  const age = p?.birth_date ? Math.floor((Date.now() - new Date(p.birth_date)) / 31557600000) : null;
  let pastPhotos = [];
  try { pastPhotos = Array.isArray(p?.past_photos) ? p.past_photos : JSON.parse(p?.past_photos || '[]'); } catch { pastPhotos = []; }
  let gearCerts = [];
  try { gearCerts = Array.isArray(p?.gear_certs) ? p.gear_certs : JSON.parse(p?.gear_certs || '[]'); } catch { gearCerts = []; }
  let certList = [];
  try { certList = Array.isArray(p?.certificates) ? p.certificates : JSON.parse(p?.certificates || '[]'); } catch { certList = []; }

  const cleanPhone = p?.phone ? (p.phone.replace(/[^0-9]/g, '').startsWith('0') ? '6' + p.phone.replace(/[^0-9]/g, '') : p.phone.replace(/[^0-9]/g, '')) : '';

  const renderWorkHistoryTab = () => {
    if (!history.length) return html`<p class="muted pad">No shifts yet.</p>`;
    const approvedHist = history.filter((h) => h.status === 'approved');
    const onTimeCount = approvedHist.filter((h) => h.on_time === true).length;
    const unpaidCount = approvedHist.filter((h) => !h.paid_at && new Date(h.end_at) <= new Date()).length;
    return html`
      <div class="row-between" style="margin-bottom:10px;flex-wrap:wrap;gap:6px;">
        <span class="small muted">${approvedHist.length} approved shifts · ${onTimeCount} on time${unpaidCount ? ` · ${unpaidCount} unpaid` : ''}</span>
      </div>
      <div class="work-hist-list">${history.map((h) => {
      const score10 = h.score_10 != null ? Number(h.score_10) : (h.stars ? h.stars * 2 : null);
      let strTags = [];
      try { strTags = Array.isArray(h.strengths) ? h.strengths : JSON.parse(h.strengths || '[]'); } catch { strTags = []; }
      const aggQty = {};
      for (const q of (h.quantities || [])) {
        aggQty[q.item_name] = (aggQty[q.item_name] || 0) + (Number(q.count) || 0);
      }
      const qtyEntries = Object.entries(aggQty);
      return html`
        <div class="work-hist-card" style="padding:12px 14px;">
          <div class="work-hist-head" style="margin-bottom:8px;">
            <div style="min-width:0;">
              <div class="row" style="gap:6px;align-items:center;flex-wrap:wrap;">
                <b style="font-size:1rem;">${h.title}</b>
                <span class="job-badge-category">${h.category || 'Event'}</span>
                ${(h.batches || 1) > 1 ? html`<span class="job-badge-batch">${h.batch_label || `Batch ${h.batch_number || 1}`}</span>` : ''}
                ${h.chosen_roles ? html`<span class="tag">${h.chosen_roles}</span>` : ''}
              </div>
              <div class="small muted" style="margin-top:2px;">${fmtRange(h.start_at, h.end_at)} · ${h.location_name}</div>
            </div>
            <div class="row" style="gap:6px;align-items:center;flex-shrink:0;">
              ${statusChip(h.status)}
              ${h.on_time === true ? html`<span class="chip chip-approved">On Time</span>`
                : h.on_time === false ? html`<span class="chip chip-rejected">Late ${h.late_min}m</span>`
                : ''}
            </div>
          </div>

          ${h.status === 'approved' ? html`
            <div class="work-hist-metrics" style="padding:8px 10px;gap:8px;">
              <div class="work-hist-metric">
                <small class="muted">Check-In</small>
                <b>${h.checkin_at ? fmtTime(h.checkin_at) : '—'}</b>
                ${h.checkin_photo ? html`<button type="button" class="link-btn small" data-img-preview="${h.checkin_photo}" data-img-title="Check-In - ${h.title}">Photo</button>` : ''}
              </div>
              <div class="work-hist-metric">
                <small class="muted">Check-Out</small>
                <b>${h.checkout_at ? fmtTime(h.checkout_at) : '—'}</b>
                ${h.checkout_photo ? html`<button type="button" class="link-btn small" data-img-preview="${h.checkout_photo}" data-img-title="Check-Out - ${h.title}">Photo</button>` : ''}
              </div>
              <div class="work-hist-metric">
                <small class="muted">Briefing</small>
                <b>${h.briefing_checked_in_at ? fmtTime(h.briefing_checked_in_at) : 'No'}</b>
              </div>
              <div class="work-hist-metric">
                <small class="muted">Tasks</small>
                <b>${h.tasks_total ? `${h.tasks_done}/${h.tasks_total}` : '—'}${h.checklist_total ? ` · ${h.checklist_done}/${h.checklist_total} chk` : ''}</b>
              </div>
            </div>

            ${(h.tasks?.length || qtyEntries.length) ? html`
              <div class="work-hist-tasks" style="margin-top:6px;">
                ${(h.tasks || []).map((t) => html`
                  <span class="chip ${t.done ? 'chip-approved' : 'chip-rejected'}">
                    ${t.done ? '✓' : '✗'} ${t.title}${t.submitted_at ? ` (${fmtTime(t.submitted_at)})` : ''}
                    ${t.photo ? html` <button type="button" class="link-btn small" style="margin-left:4px;" data-img-preview="${t.photo}" data-img-title="${t.title} - ${user.name}">Photo</button>` : ''}
                  </span>`)}
                ${qtyEntries.map(([name, total]) => html`<span class="quantity-tally-chip"><span>${name}:</span><b>${total}</b></span>`)}
              </div>` : ''}

            ${h.early_checkout_reason ? html`<div class="small warn" style="margin-top:6px;">Early checkout: “${h.early_checkout_reason}”</div>` : ''}

            <div class="work-hist-foot" style="margin-top:8px;padding-top:8px;align-items:center;">
              <div style="min-width:0;">
                ${score10 != null ? html`
                  <span class="rating-10-badge">★ ${score10.toFixed(1)}/10</span>
                  ${strTags.map((t) => html` <span class="tag tag-hit">★ ${t}</span>`)}
                  ${h.internal_positive_notes ? html`<div class="small" style="margin-top:3px;color:var(--ok);">+ ${h.internal_positive_notes}</div>` : ''}
                  ${h.internal_negative_notes ? html`<div class="small warn" style="margin-top:2px;">− ${h.internal_negative_notes}</div>` : ''}
                  ${h.comment ? html`<div class="small muted" style="margin-top:2px;">“${h.comment}”</div>` : ''}
                ` : html`<span class="small muted">Not rated yet</span>`}
              </div>
              <div class="row" style="gap:8px;align-items:center;flex-shrink:0;">
                <span class="small muted">
                  ${h.deduction > 0 ? html`<span class="warn">−${money(h.deduction)}</span> · ` : ''}
                  ${h.paid_at ? html`<span class="chip chip-approved">Paid ${fmtDate(h.paid_at)}</span>` : 'Unpaid'}
                </span>
                <b>${money(h.final_pay)}</b>
                ${h.paid_at
                  ? html`<button type="button" class="link-btn small" data-hist-undo-paid="${h.id}">Undo</button>`
                  : html`<button type="button" class="btn btn-primary btn-sm" data-hist-paid="${h.id}">Mark Paid</button>`}
              </div>
            </div>
          ` : h.withdrawal_requested ? html`<div class="small warn" style="margin-top:6px;">Late withdrawal reason: “${h.withdrawal_reason || '—'}”</div>` : ''}
        </div>`;
    })}</div>`;
  };

  const renderRankHistoryTab = () => {
    if (!rankHistory.length) return html`<p class="muted pad">No manual rank promotions or demotions recorded yet.</p>`;
    return html`
      <div class="feedback">
        ${rankHistory.map((rc) => html`
          <div class="fb">
            <div class="fb-head">
              <b>${rankByKey(rc.from_rank)?.name || rc.from_rank} → ${rc.to_rank === 'auto' ? 'Automatic' : (rankByKey(rc.to_rank)?.name || rc.to_rank)}</b>
              <span class="meta-date">${fmtDateTime(rc.created_at)}</span>
            </div>
            <div class="small muted" style="margin-bottom:4px;">
              Updated by <b>${rc.changed_by_name}</b>${rc.event_title ? html` · Event: <b>${rc.event_title}</b>` : ''}
            </div>
            <p style="margin:0;">“${rc.reason}”</p>
          </div>`)}
      </div>`;
  };

  return html`
    <div class="profile-head">
      ${avatar(p?.avatar, user.name, 96)}
      <div>
        <h1>${user.name}</h1>
        <div class="row" style="gap:8px;align-items:center;margin:4px 0;">
          ${rankBadge(stats.rank, true)}
          <select class="rank-override-select" data-profile-rank="${user.id}" aria-label="Change rank">
            ${[...state.meta.ranks].reverse().map((r) => html`<option value="${r.key}" ${stats.rank.key === r.key ? 'selected' : ''}>${r.name}</option>`)}
            ${stats.rank.isOverride ? html`<option value="auto">Reset to Auto</option>` : ''}
          </select>
        </div>
        <p class="muted">${stats.avgScore10 ? html`<span class="rating-10-badge">★ ${stats.avgScore10.toFixed(1)}/10</span> · ` : (stats.ratedJobs && stats.avgStars != null) ? html`${stars(stats.avgStars)} ${stats.avgStars.toFixed(2)} avg · ` : ''}${stats.completed} shifts completed</p>
      </div>
    </div>

    <!-- KPI Summary Grid -->
    <div class="crew-kpi-grid">
      <div class="crew-kpi-card">
        <small class="muted">Avg Rating</small>
        <b>${stats.avgScore10 ? `${stats.avgScore10.toFixed(1)} / 10` : 'Unrated'}</b>
        <small class="muted">${stats.ratedJobs || 0} rated shift${stats.ratedJobs === 1 ? '' : 's'}</small>
      </div>
      <div class="crew-kpi-card">
        <small class="muted">On-Time Rate</small>
        <b>${summary.onTimeRate != null ? `${summary.onTimeRate}%` : '—'}</b>
        <small class="muted">${summary.onTimeCount || 0} on time · ${summary.lateCount || 0} late</small>
      </div>
      <div class="crew-kpi-card">
        <small class="muted">Tasks Done</small>
        <b>${summary.totalTasksAssigned ? `${summary.totalTasksDone}/${summary.totalTasksAssigned}` : '0'}</b>
        <small class="muted">${summary.totalShifts || 0} approved shifts</small>
      </div>
      <div class="crew-kpi-card">
        <small class="muted">Total Earned</small>
        <b>${money(summary.totalEarned || 0)}</b>
        <small class="muted">across all shifts</small>
      </div>
    </div>

    <!-- Direct One-Tap Contact & In-App CV Bar -->
    <div class="vetting-contact-bar">
      ${p?.phone ? html`
        <a href="https://wa.me/${cleanPhone}" target="_blank" rel="noopener" class="vetting-btn-wa">
          ${raw(icons.chat)} WhatsApp Crew
        </a>
        <a href="tel:${p.phone}" class="vetting-btn-call">
          ${raw(icons.phone)} Call ${p.phone}
        </a>` : ''}
      ${p?.resume ? html`
        <button type="button" class="vetting-btn-cv" data-view-cv="${p.resume}" data-cv-name="${p.resume_name || 'Resume'}">
          ${raw(icons.file)} View CV (In-App)
        </button>` : ''}
    </div>

    ${p?.is_frozen ? html`
      <div class="frozen-banner" style="margin: 12px 0;">
        <strong>Account in Frozen Mode</strong>
        <p>This user was frozen due to a late cancellation (&lt;24h) or penalty (Penalty count: ${p.withdrawal_penalty_count || 1}).</p>
        <button type="button" class="btn btn-ghost btn-sm" data-unfreeze="${user.id}">Unfreeze Account</button>
      </div>` : ''}

    ${p?.cooldown_until && new Date(p.cooldown_until) > new Date() ? html`
      <div class="cooldown-banner" style="margin: 12px 0;">
        <strong>Application Cooldown Active:</strong> Until ${fmtDateTime(p.cooldown_until)}
      </div>` : ''}

    <!-- Clean Section Tabs -->
    <div class="crew-tabs-bar" role="tablist">
      <button type="button" class="crew-filter-btn ${activeTab === 'work' ? 'active' : ''}" data-profile-tab="work">
        Shift History <span class="crew-filter-badge">${history.length}</span>
      </button>
      <button type="button" class="crew-filter-btn ${activeTab === 'rank' ? 'active' : ''}" data-profile-tab="rank">
        Rank &amp; Reasons <span class="crew-filter-badge">${rankHistory.length}</span>
      </button>
      <button type="button" class="crew-filter-btn ${activeTab === 'kyc' ? 'active' : ''}" data-profile-tab="kyc">
        ID &amp; Profile
      </button>
    </div>

    ${activeTab === 'work' ? renderWorkHistoryTab()
      : activeTab === 'rank' ? renderRankHistoryTab()
      : (!p ? html`<p class="muted">This part-timer has not filled in their profile yet.</p>` : html`
    <dl class="facts facts-2">
      <div><dt>Phone</dt><dd><a href="tel:${p.phone}">${p.phone}</a></dd></div>
      <div><dt>Email</dt><dd><a href="mailto:${user.email}">${user.email}</a></dd></div>
      <div><dt>City / area</dt><dd>${p.city || '—'}</dd></div>
      <div><dt>Age · Gender · Height</dt><dd>${[age && `${age} yrs`, p.gender, p.height_cm && `${p.height_cm} cm`].filter(Boolean).join(' · ') || '—'}</dd></div>
      <div><dt>Languages</dt><dd>${p.languages || '—'}</dd></div>
      <div><dt>Skills</dt><dd>${p.skills || '—'}</dd></div>
    </dl>

    <h3>ID &amp; Photos</h3>
    <div class="kyc-grid" style="margin-bottom: 16px;">
      <div class="kyc-upload-card">
        <span class="label">IC (Front)</span>
        ${p.ic_front ? html`
          <button type="button" class="kyc-img-btn" data-img-preview="${p.ic_front}" data-img-title="IC Front - ${user.name}" data-img-sub="Identity Card (Front)">
            <img src="${p.ic_front}" class="kyc-preview" alt="IC Front">
            <span class="kyc-img-hint">🔍 View &amp; Download</span>
          </button>` : html`<span class="muted small">Not provided</span>`}
      </div>
      <div class="kyc-upload-card">
        <span class="label">IC (Back)</span>
        ${p.ic_back ? html`
          <button type="button" class="kyc-img-btn" data-img-preview="${p.ic_back}" data-img-title="IC Back - ${user.name}" data-img-sub="Identity Card (Back)">
            <img src="${p.ic_back}" class="kyc-preview" alt="IC Back">
            <span class="kyc-img-hint">🔍 View &amp; Download</span>
          </button>` : html`<span class="muted small">Not provided</span>`}
      </div>
      <div class="kyc-upload-card">
        <span class="label">Full-Body (Front)</span>
        ${p.body_front ? html`
          <button type="button" class="kyc-img-btn" data-img-preview="${p.body_front}" data-img-title="Full-Body Front - ${user.name}" data-img-sub="Attire &amp; Grooming Check">
            <img src="${p.body_front}" class="kyc-preview" alt="Body Front">
            <span class="kyc-img-hint">🔍 View &amp; Download</span>
          </button>` : html`<span class="muted small">Not provided</span>`}
      </div>
      <div class="kyc-upload-card">
        <span class="label">Full-Body (Back)</span>
        ${p.body_back ? html`
          <button type="button" class="kyc-img-btn" data-img-preview="${p.body_back}" data-img-title="Full-Body Back - ${user.name}" data-img-sub="Attire &amp; Grooming Check">
            <img src="${p.body_back}" class="kyc-preview" alt="Body Back">
            <span class="kyc-img-hint">🔍 View &amp; Download</span>
          </button>` : html`<span class="muted small">Not provided</span>`}
      </div>
    </div>

    ${pastPhotos.length ? html`
      <h3>Past Event Photos</h3>
      <div class="past-photos-grid" style="margin-bottom: 16px;">
        ${pastPhotos.map((ph, idx) => html`
          <button type="button" class="past-photo-item kyc-img-btn" data-img-preview="${ph}" data-img-title="Past Event Photo #${idx + 1} - ${user.name}">
            <img src="${ph}" alt="Past photo">
            <span class="kyc-img-hint">🔍 View</span>
          </button>`)}
      </div>` : ''}

    <h3>Verified Certifications &amp; Abilities</h3>
    ${certList.length ? html`
      <div class="certs-list-grid" style="margin-bottom: 16px;">
        ${certList.map((c) => html`
          <div class="cert-card-item">
            <div class="cert-card-info">
              <span class="cert-card-title">${c.name}</span>
              ${c.ability ? html`<span class="cert-ability-tag">★ Ability: ${c.ability}</span>` : ''}
            </div>
            ${c.cert_photo ? html`
              <button type="button" class="kyc-img-btn" style="width:54px;height:54px;flex-shrink:0;" data-img-preview="${c.cert_photo}" data-img-title="${c.name} - ${user.name}" data-img-sub="${c.ability || 'Certificate Document'}">
                <img src="${c.cert_photo}" class="cert-card-thumb" style="width:54px;height:54px;" alt="Certificate photo">
                <span class="kyc-img-hint" style="font-size:0.55rem;padding:2px;">View</span>
              </button>` : html`<span class="muted small">No doc</span>`}
          </div>
        `)}
      </div>`
      : gearCerts.length ? html`
      <div class="vetting-gear-chips" style="margin-bottom: 16px;">
        ${gearCerts.map((g) => html`<span class="vetting-gear-chip">✓ ${g.replace(/_/g, ' ')}</span>`)}
      </div>`
      : html`<p class="muted small" style="margin-bottom: 16px;">No certificates or special qualifications uploaded.</p>`}

    ${p.experience ? html`<h3>Experience</h3><p class="desc">${p.experience}</p>` : ''}
    ${p.about ? html`<h3>About</h3><p class="desc">${p.about}</p>` : ''}
    ${p.resume ? html`
      <div class="row" style="margin: 12px 0; gap: 8px;">
        <button type="button" class="btn btn-ghost" data-view-cv="${p.resume}" data-cv-name="${p.resume_name || 'Resume'}">
          ${raw(icons.file)} View CV (${p.resume_name})
        </button>
      </div>` : ''}`)}`;
}

function bindProfileBodyEvents(container, data, reloadFn) {
  const rankSel = $('[data-profile-rank]', container);
  if (rankSel) {
    const prevVal = data.stats.rank.key;
    rankSel.onchange = () => {
      if (rankSel.value === prevVal) return;
      rankChangeModal({
        workerId: data.user.id,
        workerName: data.user.name,
        fromLabel: data.stats.rank.name,
        targetRank: rankSel.value,
        onDone: reloadFn,
        onCancel: () => { rankSel.value = prevVal; },
      });
    };
  }
  const unfreezeBtn = $('[data-unfreeze]', container);
  if (unfreezeBtn) {
    unfreezeBtn.onclick = () => busy(unfreezeBtn, async () => {
      await api(`/api/admin/users/${data.user.id}/unfreeze`, { method: 'POST' });
      toast('Account unfrozen.');
      reloadFn();
    });
  }
  for (const b of $$('[data-view-cv]', container)) {
    b.onclick = () => cvModal(b.dataset.viewCv, b.dataset.cvName);
  }
  for (const b of $$('[data-hist-paid]', container)) {
    b.onclick = () => {
      const h = (data.history || []).find((x) => x.id === Number(b.dataset.histPaid));
      if (!h) return;
      markPaidModal(
        { ...h, name: data.user.name, earnings: { gross: h.gross_pay } },
        { pay: h.pay, pay_unit: h.pay_unit, start_at: h.start_at, end_at: h.end_at },
        reloadFn
      );
    };
  }
  for (const b of $$('[data-hist-undo-paid]', container)) {
    b.onclick = () => busy(b, async () => {
      await api(`/api/admin/applications/${b.dataset.histUndoPaid}/paid`, { method: 'POST', body: { paid: false } });
      toast('Payment status reverted to unpaid.');
      reloadFn();
    });
  }
  for (const b of $$('[data-img-preview]', container)) {
    b.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      imageLightbox(b.dataset.imgPreview, b.dataset.imgTitle, {
        subtitle: b.dataset.imgSub,
        filename: `${(b.dataset.imgTitle || 'kyc_photo').replace(/\s+/g, '_')}.png`
      });
    };
  }
}

async function profileModal(workerId) {
  const data = await api(`/api/admin/workers/${workerId}`);
  let activeTab = 'work';
  const m = modal(html`<div id="pm-body"></div><p style="margin-top:12px;"><a href="#/crew/${workerId}" class="link">Open full history page →</a></p>`, { wide: true });
  $('a.link', m.el).addEventListener('click', () => m.close());
  const draw = () => {
    const box = $('#pm-body', m.el);
    mount(box, profileBody({ ...data, activeTab }));
    for (const b of $$('[data-profile-tab]', box)) {
      b.onclick = () => { activeTab = b.dataset.profileTab; draw(); };
    }
    bindProfileBodyEvents(box, data, () => { m.close(); profileModal(workerId); });
  };
  draw();
}

async function crewDetail(view, workerId) {
  const data = await api(`/api/admin/workers/${workerId}`);
  let activeTab = 'work';
  const draw = () => {
    mount(view, html`<a class="back" href="#/crew">${raw(icons.back)} Crew</a><section class="card" id="crew-detail-card">${profileBody({ ...data, activeTab })}</section>`);
    for (const b of $$('[data-profile-tab]', view)) {
      b.onclick = () => { activeTab = b.dataset.profileTab; draw(); };
    }
    bindProfileBodyEvents(view, data, () => crewDetail(view, workerId));
  };
  draw();
}

