import { api, html, mount, $, $$, busy, toast, modal } from './ui.js';
import { refreshMe, render } from './main.js';

export function renderAuth(mode = 'login', role = 'worker') {
  const isLogin = mode === 'login';
  mount($('#app'), html`
    <div class="auth">
      <section class="auth-hero">
        <div class="brand brand-lg"><img src="/logo.png" class="brand-logo-lg" alt=""><span>CarchCrew</span></div>
        <h1>Run your part-time crew without the <em>group-chat chaos.</em></h1>
        <ul class="hero-points">
          <li><b>Organisers</b> post events with location, time, pay and dress code, pick crew, and rate them after.</li>
          <li><b>Part-timers</b> set up a profile once, apply in one tap, and check in with GPS + photo proof.</li>
          <li><b>Ranks</b> — Rookie → Trooper → Ranger → Elite — reward people who show up and do great work.</li>
        </ul>
      </section>
      <section class="auth-card card">
        <div class="tabs">
          <button class="tab ${isLogin ? 'active' : ''}" data-mode="login">Log in</button>
          <button class="tab ${!isLogin ? 'active' : ''}" data-mode="register">Sign up</button>
        </div>
        <form id="auth-form" class="form" novalidate>
          ${isLogin ? '' : html`
            <div class="field">
              <span class="label">I am a…</span>
              <div class="role-pick">
                <label class="role-opt"><input type="radio" name="role" value="worker" ${role === 'worker' ? 'checked' : ''}>
                  <span><b>Part-timer</b><small>Find and work shifts</small></span></label>
                <label class="role-opt"><input type="radio" name="role" value="admin" ${role === 'admin' ? 'checked' : ''}>
                  <span><b>Organiser</b><small>Post events, manage crew</small></span></label>
              </div>
            </div>
            <label class="field"><span class="label">Full name</span><input name="name" autocomplete="name" placeholder="Enter your IC / Passport name" required></label>`}
          <label class="field"><span class="label">Email</span><input name="email" type="email" autocomplete="email" placeholder="you@example.com" required></label>
          <label class="field"><span class="label">Password</span>
            <div class="pw-wrap" style="display:flex;gap:6px;align-items:center;">
              <input name="password" type="password" autocomplete="${isLogin ? 'current-password' : 'new-password'}" minlength="6" placeholder="${isLogin ? 'Enter password' : 'At least 6 characters'}" required style="flex:1;min-width:0;">
              <button type="button" class="btn btn-ghost btn-sm" id="toggle-pw" aria-label="Show password">Show</button>
            </div>
          </label>
          ${isLogin ? html`<div style="text-align:right;margin-top:-6px;"><button type="button" class="link-btn small" id="forgot-pw-btn">Forgot password?</button></div>` : ''}
          ${!isLogin && role === 'admin' ? html`
            <label class="field"><span class="label">Organiser code</span>
              <input name="organiserCode" autocomplete="off" required>
              <span class="hint">Ask the site owner for this code. It stops random people creating organiser accounts.</span></label>` : ''}
          <button class="btn btn-primary btn-block" type="submit">${isLogin ? 'Log in' : 'Create account'}</button>
        </form>
      </section>
    </div>`);

  // Keep what was typed when switching tab / role.
  const keep = (values) => {
    for (const [k, v] of Object.entries(values)) { const el = $(`#auth-form [name=${k}]`); if (el && el.type !== 'radio') el.value = v; }
  };
  const typed = () => Object.fromEntries(new FormData($('#auth-form')));
  for (const t of $$('[data-mode]')) t.onclick = () => { const v = typed(); renderAuth(t.dataset.mode, role); keep(v); };
  for (const r of $$('input[name=role]')) r.onchange = () => { const v = typed(); renderAuth('register', r.value); keep(v); };

  const pwToggle = $('#toggle-pw');
  const pwIn = $('#auth-form [name=password]');
  if (pwToggle && pwIn) {
    pwToggle.onclick = () => {
      const show = pwIn.type === 'password';
      pwIn.type = show ? 'text' : 'password';
      pwToggle.textContent = show ? 'Hide' : 'Show';
    };
  }

  const forgotBtn = $('#forgot-pw-btn');
  if (forgotBtn) {
    forgotBtn.onclick = () => {
      const preEmail = $('#auth-form [name=email]')?.value?.trim() || '';
      const m = modal(html`
        <h2>Reset Password</h2>
        <p class="muted small">Enter your registered email to receive a 6-digit reset code.</p>
        <form id="forgot-form" class="form">
          <label class="field"><span class="label">Email</span>
            <input name="email" type="email" value="${preEmail}" placeholder="you@example.com" required>
          </label>
          <button type="submit" class="btn btn-primary btn-block">Send Reset Code</button>
        </form>
        <form id="reset-form" class="form" hidden>
          <label class="field"><span class="label">6-Digit Code</span>
            <input name="code" inputmode="numeric" maxlength="6" placeholder="e.g. 123456" required>
          </label>
          <label class="field"><span class="label">New Password</span>
            <div style="display:flex;gap:6px;align-items:center;">
              <input name="password" type="password" minlength="6" placeholder="At least 6 characters" required style="flex:1;min-width:0;">
              <button type="button" class="btn btn-ghost btn-sm" id="toggle-reset-pw">Show</button>
            </div>
          </label>
          <button type="submit" class="btn btn-primary btn-block">Reset &amp; Log in</button>
        </form>
      `);
      const ff = $('#forgot-form', m.el);
      const rf = $('#reset-form', m.el);
      let resetEmail = preEmail;
      $('#toggle-reset-pw', m.el).onclick = () => {
        const inp = rf.elements.password;
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        $('#toggle-reset-pw', m.el).textContent = show ? 'Hide' : 'Show';
      };
      ff.onsubmit = (ev) => {
        ev.preventDefault();
        resetEmail = ff.elements.email.value.trim();
        if (!/^\S+@\S+\.\S+$/.test(resetEmail)) return toast('Please enter a valid email address.', 'error');
        busy(ev.submitter, async () => {
          const res = await api('/api/auth/forgot', { method: 'POST', body: { email: resetEmail } });
          toast(res.message || 'Check your email for the reset code.');
          if (res.sent) {
            ff.hidden = true;
            rf.hidden = false;
            rf.elements.code.focus();
          }
        });
      };
      rf.onsubmit = (ev) => {
        ev.preventDefault();
        busy(ev.submitter, async () => {
          await api('/api/auth/reset', {
            method: 'POST',
            body: { email: resetEmail, code: rf.elements.code.value.trim(), password: rf.elements.password.value },
          });
          m.close();
          toast('Password updated! Welcome back.');
          await refreshMe();
          if (location.hash === '#/') render();
          else location.hash = '#/';
        });
      };
    };
  }

  $('#auth-form').onsubmit = (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    if (!isLogin && !String(body.name || '').trim()) return toast('Please enter your full name.', 'error');
    if (!/^\S+@\S+\.\S+$/.test(String(body.email || '').trim())) return toast('Please enter a valid email address.', 'error');
    if (String(body.password || '').length < 6) return toast('Password must be at least 6 characters.', 'error');
    if (!isLogin && role === 'admin' && !String(body.organiserCode || '').trim()) return toast('Please enter the organiser code.', 'error');
    busy(e.submitter, async () => {
      await api(isLogin ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body });
      await refreshMe();
      if (location.hash === '#/') render();
      else location.hash = '#/'; // hashchange renders
    });
  };
}
