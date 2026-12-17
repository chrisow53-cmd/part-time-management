// Small UI toolkit: safe HTML templates, toasts, modals, formatting, files and GPS.

export const state = { user: null, profile: null, profileComplete: false, stats: null, meta: { currency: '$', ranks: [] } };

// ---- safe templating: values are escaped unless wrapped in raw() / produced by html`` ----
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Safe(s);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
const val = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(val).join('')
  : v === null || v === undefined || v === false ? '' : esc(v));
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += val(v) + strings[i + 1]; });
  return new Safe(out);
}
export function mount(el, content) { el.innerHTML = val(content); return el; }
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---- API ----
let activeRequests = 0;
function setGlobalLoading(active) {
  const loader = document.getElementById('global-loader');
  if (loader) loader.classList.toggle('active', active);
}

export function spinner(label = 'Loading…', size = 22) {
  return html`<div class="loading-state" role="status">
    <span class="spinner-ring" style="width:${size}px;height:${size}px"></span>
    ${label ? html`<span class="loading-label">${label}</span>` : ''}
  </div>`;
}

const _getCache = new Map();
export function clearApiCache(prefix) {
  if (!prefix) { _getCache.clear(); return; }
  for (const k of _getCache.keys()) { if (k.startsWith(prefix)) _getCache.delete(k); }
}

export async function api(url, { method = 'GET', body } = {}) {
  activeRequests++;
  setGlobalLoading(true);
  try {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    if (method !== 'GET') clearApiCache();
    return data;
  } finally {
    activeRequests = Math.max(0, activeRequests - 1);
    if (activeRequests === 0) setGlobalLoading(false);
  }
}

/**
 * Stale-while-revalidate GET helper for tab views: returns cached data immediately (0ms)
 * and silently refreshes in the background when older than 2s.
 */
export async function cachedApi(url, onRefresh) {
  const entry = _getCache.get(url);
  if (entry) {
    if (Date.now() - entry.at > 2000) {
      const startHash = location.hash;
      fetch(url, { credentials: 'same-origin' })
        .then((res) => (res.ok ? res.json() : null))
        .then((fresh) => {
          if (!fresh) return;
          const json = JSON.stringify(fresh);
          const changed = json !== entry.json;
          _getCache.set(url, { data: fresh, json, at: Date.now() });
          if (changed && typeof onRefresh === 'function' && location.hash === startHash && !document.querySelector('.modal-backdrop')) {
            onRefresh(fresh);
          }
        })
        .catch(() => {});
    }
    return entry.data;
  }
  const data = await api(url);
  _getCache.set(url, { data, json: JSON.stringify(data), at: Date.now() });
  return data;
}

// ---- toasts ----
export function toast(message, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  $('#toasts').append(el);
  setTimeout(() => el.classList.add('out'), type === 'error' ? 5000 : 3000);
  setTimeout(() => el.remove(), type === 'error' ? 5400 : 3400);
}

/** Run an async action with a busy button and toast any error. */
export async function busy(button, fn) {
  const label = button?.innerHTML;
  if (button) { button.disabled = true; button.classList.add('loading'); }
  try { return await fn(); }
  catch (err) { toast(err.message, 'error'); }
  finally { if (button) { button.disabled = false; button.classList.remove('loading'); button.innerHTML = label; } }
}

// ---- modal ----
export function modal(content, { wide = false, onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true">
    <button class="modal-x" aria-label="Close">${icons.x}</button><div class="modal-body"></div></div>`;
  mount(wrap.querySelector('.modal-body'), content);
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); onClose?.(); };
  const onKey = (e) => e.key === 'Escape' && close();
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('.modal-x')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(wrap);
  return { el: wrap.querySelector('.modal-body'), close };
}

export function confirmDialog(message, okLabel = 'Confirm', danger = false) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(html`<p class="confirm-msg">${message}</p>
      <div class="row-end"><button class="btn btn-ghost" data-no>Cancel</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${okLabel}</button></div>`,
    { onClose: () => !done && resolve(false) });
    m.el.querySelector('[data-no]').onclick = () => m.close();
    m.el.querySelector('[data-yes]').onclick = () => { done = true; m.close(); resolve(true); };
  });
}

/**
 * Reusable 'Textarea with Quick-Add Chips' component.
 * Visual style and layout matches dynamic quick-add chips bar.
 *
 * @param {Object} props
 * @param {string} [props.label] - Display label for the field
 * @param {string} [props.placeholder] - Placeholder text inside the textarea
 * @param {string[]} [props.chips] - Dynamic array of quick-add chip strings
 * @param {string} [props.name] - Form field name
 * @param {string} [props.value] - Initial textarea value
 * @param {number} [props.rows=3] - Number of visible text rows
 * @param {string} [props.id] - Optional custom DOM ID
 * @param {string} [props.hint] - Optional helper text
 * @param {string} [props.separator=', '] - Separator used when appending chips
 * @param {boolean} [props.required=false] - Whether the textarea is required
 * @param {string} [props.className=''] - Additional CSS classes
 * @returns {Safe} HTML template markup
 */
function parseChipTokens(value, sep = ', ') {
  const str = String(value || '');
  if (!str.trim()) return [];
  const splitter = sep.includes('\n') ? /\r?\n+/ : /[\n,;]+/;
  return str.split(splitter).map((s) => s.trim()).filter(Boolean);
}

function hasChipToken(value, chipText, sep = ', ') {
  const target = String(chipText || '').trim().toLowerCase();
  if (!target) return false;
  return parseChipTokens(value, sep).some((t) => t.toLowerCase() === target);
}

function syncChipFieldState(container) {
  if (!container) return;
  const ta = container.querySelector('textarea');
  if (!ta) return;
  container.querySelectorAll('.quick-add-chip').forEach((btn) => {
    const chipText = btn.dataset.chip || '';
    const sep = btn.dataset.sep != null ? btn.dataset.sep : ', ';
    const active = hasChipToken(ta.value, chipText, sep);
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.textContent = active ? `✓ ${chipText}` : `+ ${chipText}`;
    btn.title = active ? `Remove "${chipText}"` : `Add "${chipText}"`;
  });
}

export function textareaWithChips({
  label = '',
  placeholder = '',
  chips = [],
  name = '',
  value = '',
  rows = 3,
  id = '',
  hint = '',
  separator = ', ',
  required = false,
  className = '',
  disabled = false,
  readonly = false,
} = {}) {
  const uid = id || (name ? `ta-chips-${name}` : `ta-chips-${Math.random().toString(36).slice(2, 9)}`);
  const isLocked = disabled || readonly;
  return html`
    <div class="field-with-chips ${className}" data-chip-field="${uid}">
      ${label ? html`<label class="label chips-label" for="${uid}"><b>${label}</b>${isLocked ? html` <span class="badge-locked">${raw(icons.lock)} Locked</span>` : ''}</label>` : ''}
      ${hint ? html`<p class="hint">${hint}</p>` : ''}
      <textarea
        id="${uid}"
        ${name ? `name="${name}"` : ''}
        rows="${rows}"
        class="chips-textarea ${isLocked ? 'input-locked' : ''}"
        placeholder="${placeholder}"
        ${required ? 'required' : ''}
        ${readonly ? 'readonly' : ''}
        ${disabled ? 'disabled' : ''}
      >${value || ''}</textarea>
      ${!isLocked && chips && chips.length ? html`
        <div class="quick-add-chips-bar" role="group" aria-label="Quick-add options">
          ${chips.map((c) => {
            const active = hasChipToken(value, c, separator);
            return html`
              <button
                type="button"
                class="quick-add-chip ${active ? 'is-active' : ''}"
                data-target="${uid}"
                data-chip="${c}"
                data-sep="${separator}"
                aria-pressed="${active ? 'true' : 'false'}"
                title="${active ? 'Remove' : 'Add'} &ldquo;${c}&rdquo;"
              >${active ? '✓' : '+'} ${c}</button>
            `;
          })}
        </div>
      ` : ''}
    </div>
  `;
}

/** Global click & input delegator for any quick-add chips */
export function initQuickAddChips(root = document) {
  if (root.__quickAddChipsInit) return;
  root.__quickAddChipsInit = true;

  root.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.quick-add-chip');
    if (!btn) return;
    ev.preventDefault();
    const targetId = btn.dataset.target;
    const chipText = btn.dataset.chip;
    const sep = btn.dataset.sep != null ? btn.dataset.sep : ', ';
    const container = btn.closest('.field-with-chips');
    const ta = document.getElementById(targetId) || container?.querySelector('textarea');
    if (!ta || !chipText) return;

    const targetLower = chipText.trim().toLowerCase();
    const tokens = parseChipTokens(ta.value, sep);
    const exists = tokens.some((t) => t.toLowerCase() === targetLower);

    if (exists) {
      ta.value = tokens.filter((t) => t.toLowerCase() !== targetLower).join(sep);
    } else {
      tokens.push(chipText.trim());
      ta.value = tokens.join(sep);
    }

    syncChipFieldState(container);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
    ta.focus();
    if (typeof ta.setSelectionRange === 'function') {
      const len = ta.value.length;
      ta.setSelectionRange(len, len);
    }
  });

  root.addEventListener('input', (ev) => {
    const ta = ev.target.closest('.chips-textarea');
    if (!ta) return;
    syncChipFieldState(ta.closest('.field-with-chips'));
  });
}

/** Fullscreen Image Lightbox with Exit Button, Direct Download & New Tab Action */
export function imageLightbox(src, title = 'Photo Preview', options = {}) {
  if (!src) return;
  const safeTitle = String(title || 'Image Preview').trim();
  const rawFilename = options.filename || `${safeTitle.toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'image'}.png`;
  const filename = rawFilename.endsWith('.png') || rawFilename.endsWith('.jpg') || rawFilename.endsWith('.jpeg') ? rawFilename : `${rawFilename}.png`;

  const wrap = document.createElement('div');
  wrap.className = 'lightbox-backdrop';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', safeTitle);

  wrap.innerHTML = `
    <div class="lightbox-toolbar">
      <div class="lightbox-info">
        <h3 class="lightbox-title">${safeTitle}</h3>
        ${options.subtitle ? `<span class="lightbox-sub">${options.subtitle}</span>` : ''}
      </div>
      <div class="lightbox-actions">
        <button type="button" class="btn btn-primary btn-sm lightbox-btn-dl" id="lb-dl" title="Download image to your device">
          ${icons.download || '📥'} <span>Download</span>
        </button>
        <a href="${src}" target="_blank" rel="noopener" class="btn btn-ghost btn-sm lightbox-btn-tab" title="Open full image in new tab">
          ${icons.external || '↗'} <span>Open</span>
        </a>
        <button type="button" class="btn btn-ghost btn-sm lightbox-close-btn" id="lb-close" title="Exit viewer (Esc)">
          ${icons.x} <span>Exit</span>
        </button>
      </div>
    </div>
    <div class="lightbox-stage">
      <img src="${src}" alt="${safeTitle}" class="lightbox-img" draggable="false">
    </div>
    ${options.note ? `<div class="lightbox-caption">${options.note}</div>` : ''}
  `;

  // Prevent background scrolling while modal is open
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  const close = () => {
    wrap.classList.add('lightbox-closing');
    setTimeout(() => wrap.remove(), 130);
    document.body.style.overflow = prevOverflow;
    document.removeEventListener('keydown', onKey);
    options.onClose?.();
  };

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  // Download handler supporting data URIs, local images, or external blobs
  const dlBtn = wrap.querySelector('#lb-dl');
  if (dlBtn) {
    dlBtn.onclick = (e) => {
      e.stopPropagation();
      try {
        const a = document.createElement('a');
        a.href = src;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast('Download started!');
      } catch (err) {
        window.open(src, '_blank');
      }
    };
  }

  // Close handlers
  wrap.querySelector('#lb-close').onclick = (e) => {
    e.stopPropagation();
    close();
  };

  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.classList.contains('lightbox-stage')) {
      close();
    }
  });

  document.addEventListener('keydown', onKey);
  document.body.appendChild(wrap);
  return { el: wrap, close };
}

// ---- formatting (Malaysian format: DD/MM/YYYY) ----
export function fmtDate(iso, withWeekday = false) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  const dStr = `${day}/${month}/${year}`;
  if (withWeekday) {
    const wd = d.toLocaleDateString('en-MY', { weekday: 'short' });
    return `${wd}, ${dStr}`;
  }
  return dStr;
}

export function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-MY', { hour: 'numeric', minute: '2-digit', hour12: true });
}

export const fmtDateTime = (iso) => `${fmtDate(iso)}, ${fmtTime(iso)}`;

export function fmtRange(start, end) {
  const s = new Date(start), e = new Date(end);
  return s.toDateString() === e.toDateString()
    ? `${fmtDate(start)} · ${fmtTime(start)} – ${fmtTime(end)}`
    : `${fmtDateTime(start)} – ${fmtDateTime(end)}`;
}
export const money = (n) => {
  const cur = state.meta.currency || 'RM';
  const sep = /[A-Za-z]/.test(cur) ? ' ' : '';
  return `${cur}${sep}${Number(n).toLocaleString(undefined, { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
};
export const payLabel = (e) => `${money(e.pay)} / ${e.pay_unit}`;
export const fmtDistance = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function relTime(iso) {
  const diff = new Date(iso) - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (abs < 36e5) return rtf.format(Math.round(diff / 6e4), 'minute');
  if (abs < 864e5) return rtf.format(Math.round(diff / 36e5), 'hour');
  return rtf.format(Math.round(diff / 864e5), 'day');
}
export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

// ---- bits of UI used everywhere ----
export const icons = {
  x: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  pin: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  clock: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  cash: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg>',
  shirt: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3l-5 3 2 4 2-1v12h10V9l2 1 2-4-5-3a4 4 0 0 1-8 0z"/></svg>',
  users: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/></svg>',
  camera: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  file: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/></svg>',
  chat: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  image: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>',
  task: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/></svg>',
  warn: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
  list: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
  chevronDown: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
  chevronRight: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
  checkCircle: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
  hourglass: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 22h14M5 2h14M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg>',
  phone: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',
  download: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
  external: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
  lock: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;flex-shrink:0;"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
};

const RANK_ICONS = {
  rookie: '<circle cx="12" cy="12" r="4.5" fill="currentColor"/>',
  trooper: '<path d="M5 14l7-5 7 5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  ranger: '<path d="M5 11l7-5 7 5M5 17l7-5 7 5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  elite: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" fill="currentColor"/>',
};
export const rankIcon = (key, size = 16) =>
  raw(`<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${RANK_ICONS[key] || RANK_ICONS.rookie}</svg>`);
export const rankBadge = (rank, big = false) =>
  html`<span class="rank rank-${rank.key} ${big ? 'rank-big' : ''}">${rankIcon(rank.key, big ? 22 : 14)}${rank.name}</span>`;
export const rankByKey = (key) => state.meta.ranks.find((r) => r.key === key) || { key, name: key };

export function stars(value, max = 5) {
  const pct = Math.max(0, Math.min(1, (value || 0) / max)) * 100;
  return html`<span class="stars" title="${(value || 0).toFixed(1)} / ${max}" aria-label="${(value || 0).toFixed(1)} out of ${max} stars">
    <span class="stars-bg">★★★★★</span><span class="stars-fg" style="width:${pct}%">★★★★★</span></span>`;
}

export function avatar(src, name, size = 40) {
  return src
    ? html`<img class="avatar" src="${src}" alt="" width="${size}" height="${size}" style="width:${size}px;height:${size}px">`
    : html`<span class="avatar avatar-ph" style="width:${size}px;height:${size}px;font-size:${size * 0.4}px">${initials(name)}</span>`;
}

export const statusChip = (s) => {
  const labels = { pending: 'Pending', approved: 'Approved', rejected: 'Not selected', cancelled: 'Cancelled', waitlisted: 'Waitlisted', open: 'Open', closed: 'Closed' };
  return html`<span class="chip chip-${s}">${labels[s] || s}</span>`;
};

export const empty = (title, body = '', action = '') =>
  html`<div class="empty"><div class="empty-title">${title}</div>${body ? html`<p>${body}</p>` : ''}${action}</div>`;

// ---- files ----
export const fileToDataUrl = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(new Error('Could not read that file.'));
  r.readAsDataURL(file);
});

/** Shrink a photo before upload so it is fast on mobile data. */
export async function compressImage(file, max = 1280, quality = 0.82) {
  if (!file.type.startsWith('image/')) throw new Error('Please choose a photo.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Could not open that photo.'));
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---- GPS ----
export function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(Object.assign(new Error('This device cannot share its location.'), { code: 0 }));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => {
        const msg = e.code === 1
          ? 'Location permission is blocked. Allow location for this site in your browser settings.'
          : 'Could not get your location. Move to an open area and try again.';
        reject(Object.assign(new Error(msg), { code: e.code }));
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  });
}

export function gpsErrorGuideHtml(err) {
  const ua = navigator.userAgent || '';
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return '<b>HTTPS Required:</b> iPhone/Android blocks GPS on <code>http://</code> links. Open the <code>https://</code> site instead.';
  }
  if (/WhatsApp|FBAN|FBAV|Instagram|Line|MicroMessenger|Telegram/i.test(ua)) {
    return '<b>In-App Browser Blocked GPS:</b> Tap the menu (••• or Share) → <b>Open in Safari / Chrome</b>, then tap <b>Refresh GPS</b>.';
  }
  if (err?.code === 1) {
    if (/iPad|iPhone|iPod/.test(ua)) {
      return `<b>Location Blocked on iPhone:</b>
        <div class="small" style="margin-top:4px;line-height:1.45;">
          1. Tap <b>aA</b> in Safari address bar → <b>Website Settings → Location → Allow</b><br>
          2. Check <b>iPhone Settings → Privacy &amp; Security → Location Services → Safari Websites → While Using</b> (turn <b>Precise Location</b> ON)<br>
          Then tap <b>Refresh GPS</b>.
        </div>`;
    }
    return `<b>Location Blocked:</b>
      <div class="small" style="margin-top:4px;line-height:1.45;">
        Tap the <b>lock / settings icon</b> in the address bar → <b>Permissions → Location → Allow</b> (and ensure GPS is ON), then tap <b>Refresh GPS</b>.
      </div>`;
  }
  return '<b>Weak GPS Signal:</b> Move near a window or entrance and tap <b>Refresh GPS</b>.';
}

export function distanceMeters(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const a = Math.sin(toRad(lat2 - lat1) / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lng2 - lng1) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}

// ---- event requirements & terms ----
export const splitTags = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

/** Does free text (e.g. a profile's "English, Mandarin") cover this tag (e.g. "Chinese (Mandarin)")? */
export function tagMatches(tag, text) {
  const hay = String(text || '').toLowerCase();
  if (!hay) return false;
  return tag.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2).some((w) => hay.includes(w));
}

/** Chips for a comma list. With `against`, chips the person has are ticked. */
export function tagChips(list, against) {
  const tags = splitTags(list);
  if (!tags.length) return '';
  return html`<span class="tags">${tags.map((t) => {
    const hit = against !== undefined && tagMatches(t, against);
    return html`<span class="tag ${against !== undefined ? (hit ? 'tag-hit' : 'tag-miss') : ''}">${hit ? '✓ ' : ''}${t}</span>`;
  })}</span>`;
}

export const payDueDate = (e) => new Date(new Date(e.end_at).getTime() + (e.payment_days ?? 14) * 864e5);

/** Payment line + rules list, shown to both organiser and part-timer. */
export function termsBlock(e) {
  const rules = String(e.terms || '').split('\n').map((s) => s.replace(/^[\s•\-*]+/, '').trim()).filter(Boolean);
  return html`<div class="terms">
    <p class="terms-pay">${raw(icons.cash)} <span>Payment <b>${e.payment_days ?? 14} days</b> after the event — by <b>${fmtDate(payDueDate(e).toISOString())}</b></span></p>
    ${rules.length ? html`<ol class="terms-rules">${rules.map((r) => html`<li>${r}</li>`)}</ol>` : html`<p class="muted small">No extra rules for this event.</p>`}
  </div>`;
}

// ---- photo tasks ----
/** When a task is due (Date), or null if it can be done any time during the shift. */
export const taskDueAt = (t, e) => (t.due_min == null ? null : new Date(new Date(e.start_at).getTime() + t.due_min * 6e4));
export function taskDueLabel(t, e) {
  if (t.repeat_min != null) {
    const span = t.repeat_min % 60 === 0 ? `${t.repeat_min / 60} hr` : `${t.repeat_min} min`;
    return `Recurring every ${span} during shift`;
  }
  if (t.due_min == null) return 'Any time during the shift';
  const at = fmtTime(taskDueAt(t, e).toISOString());
  if (t.due_min === 0) return `At the start (${at})`;
  const span = t.due_min % 60 === 0 ? `${t.due_min / 60} h` : `${t.due_min} min`;
  return `Within the first ${span} · by ${at}`;
}
/** Was this submission sent after the task's deadline? */
export const taskLate = (t, e, s) => !!(s && t.due_min != null && new Date(s.created_at) > taskDueAt(t, e));

// ---- pay & deductions ----
export const shiftHours = (e) => Math.max(0, (new Date(e.end_at) - new Date(e.start_at)) / 36e5);
export const fmtHours = (h) => `${Math.round(h * 100) / 100} h`;
/** Full pay for the scheduled shift, before any deduction. */
export const expectedPay = (e) => (e.pay_unit === 'hour' ? Math.round(Number(e.pay) * shiftHours(e) * 100) / 100 : Number(e.pay));
/** The event's deduction list ({label, amount, per_min?}). Events from before this existed use the defaults. */
export function dedRules(e) {
  if (e.deduction_rules == null) return state.meta.defaultDeductions || [];
  try { const r = typeof e.deduction_rules === 'string' ? JSON.parse(e.deduction_rules) : e.deduction_rules; return Array.isArray(r) ? r : []; }
  catch { return []; }
}
/** Deduction for one rule; per-minute rules charge every started block of lateness. */
export const ruleCharge = (r, lateMin = 0) => (r.per_min ? (lateMin > 0 ? Math.ceil(lateMin / r.per_min) * r.amount : 0) : r.amount);
export const ruleLabel = (r) => (r.per_min ? `${r.label} — ${money(r.amount)} per ${r.per_min} min` : r.label);

/**
 * "What will I get?" calculator: full pay for the shift, then tick rules to see what would be deducted.
 * Call bindPayEstimate(root) after mounting.
 */
export function payEstimate(e) {
  const full = expectedPay(e);
  const rules = dedRules(e);
  return html`<div class="estimate" data-est="${full}">
    <div class="est-line"><span>${e.pay_unit === 'hour' ? `${money(e.pay)} × ${fmtHours(shiftHours(e))}` : `${money(e.pay)} per ${e.pay_unit}`}</span>
      <b>${money(full)}</b></div>
    ${rules.length ? html`
      <p class="est-hint">Possible deductions if rules are broken — tick to see what you would get:</p>
      <ul class="est-rules">${rules.map((r, i) => html`<li>
        ${r.per_min
          ? html`<label class="est-rule"><input type="checkbox" data-r="${i}"><span>${r.label}
              <small>${money(r.amount)} per ${r.per_min} min late</small></span></label>
            <span class="est-late">by <input type="number" min="0" step="5" value="15" data-late="${i}"> min</span>`
          : html`<label class="est-rule"><input type="checkbox" data-r="${i}"><span>${r.label}</span></label><span></span>`}
        <span class="est-amt" data-amt="${i}">−${money(ruleCharge(r, 15))}</span>
      </li>`)}</ul>
      <div class="est-line est-total"><span>You would receive</span><b data-total>${money(full)}</b></div>`
    : html`<p class="est-hint">No deductions are listed for this event.</p>`}
  </div>`;
}
export function bindPayEstimate(root, e) {
  const box = root.querySelector('[data-est]');
  if (!box) return;
  const rules = dedRules(e);
  const full = Number(box.dataset.est);
  const update = () => {
    let total = 0;
    rules.forEach((r, i) => {
      const late = Number(box.querySelector(`[data-late="${i}"]`)?.value) || 0;
      const charge = ruleCharge(r, late);
      box.querySelector(`[data-amt="${i}"]`).textContent = `−${money(charge)}`;
      const on = box.querySelector(`[data-r="${i}"]`).checked;
      box.querySelector(`[data-amt="${i}"]`).classList.toggle('on', on);
      if (on) total += charge;
    });
    const net = Math.max(0, Math.round((full - total) * 100) / 100);
    const out = box.querySelector('[data-total]');
    if (out) { out.textContent = money(net); out.classList.toggle('warn', total > 0); }
  };
  box.addEventListener('input', (ev) => {
    if (ev.target.matches('[data-late]')) box.querySelector(`[data-r="${ev.target.dataset.late}"]`).checked = true;
    update();
  });
}

export const lateMinutes = (a, e) => (a.checkin_at ? Math.round((new Date(a.checkin_at) - new Date(e.start_at)) / 6e4) : 0);
