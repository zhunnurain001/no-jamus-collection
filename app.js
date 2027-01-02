// App shell: boot, auth screens, router, header/nav, sync indicator.
import * as S from './store.js';
import { esc, debounce } from './util.js';
import { icon, refreshIcons, toast, actions, inputs, $, closeAllModals, go, promptInstall } from './ui.js';
import { photoOf } from './photo.js';
import * as N from './notif.js';
import * as home from './home.js';
import * as customers from './customers.js';
import * as orders from './orders.js';
import * as schedule from './schedule.js';
import * as payments from './payments.js';
import * as reports from './reports.js';
import * as staff from './staff.js';
import * as more from './more.js';
import * as bookings from './bookings.js';
import * as backup from './backup.js';
import * as online from './online.js';
import * as webteam from './webteam.js';
import * as trainees from './trainees.js';
import * as webshop from './webshop.js';
import * as payroll from './payroll.js';
import * as mypay from './mypay.js';
import * as tasks from './tasks.js';
import './measure.js';

const ROUTES = { ...home.routes, ...customers.routes, ...orders.routes, ...schedule.routes, ...payments.routes, ...reports.routes, ...staff.routes, ...more.routes, ...bookings.routes, ...backup.routes, ...online.routes, ...webteam.routes, ...trainees.routes, ...webshop.routes, ...payroll.routes, ...mypay.routes, ...tasks.routes };

const NAV = [
  ['home', 'Home', 'layout-dashboard', () => true, true],
  ['customers', 'Customers', 'users', () => S.canSeeCustomers(), true],
  ['orders', 'Orders', 'scissors', () => S.can('view_orders'), true],
  ['schedule', 'Schedule', 'calendar-days', () => S.can('view_schedule'), true],
  ['online', 'Online requests', 'globe', () => S.can('view_orders'), false],
  ['payments', 'Payments', 'wallet', () => S.canFinance(), false],
  ['payroll', 'Staff payroll', 'hand-coins', () => S.isOwner(), false],
  ['mypay', 'My work & earnings', 'hand-coins', () => !S.isOwner(), false],
  ['tasks', 'Tasks', 'list-checks', () => true, false],
  ['reports', 'Reports', 'bar-chart-3', () => S.can('view_reports'), false],
  ['staff', 'Staff', 'user-cog', () => S.isOwner(), false],
  ['notifications', 'Notifications', 'bell', () => true, false],
  ['settings', 'Settings', 'settings', () => true, false],
  ['backup', 'Backup', 'database-backup', () => S.isOwner(), false],
  ['sync', 'Sync', 'refresh-cw', () => true, false],
];
const MOBILE_NAV = ['home', 'customers', 'orders', 'schedule', 'more'];
const app = () => document.getElementById('app');

// ---------------------------------------------------------------- routing
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs] = h.split('?');
  const parts = path.split('/').filter(Boolean);
  return { name: parts[0] || 'home', parts, id: parts[1], q: new URLSearchParams(qs || '') };
}
let current = null;
function renderRoute() {
  const view = $('#view'); if (!view) return;
  const ctx = parseHash();
  let def = ROUTES[ctx.name];
  if (!def) { def = ROUTES.home; ctx.name = 'home'; }
  current = { def, ctx };
  let html;
  if (def.allow && !def.allow(ctx)) html = `<div class="card"><h3>No access</h3><p class="muted">Your account does not have permission to open this page. Ask the owner if you need it.</p></div>`;
  else { try { html = def.render(ctx); } catch (e) { console.error(e); html = `<div class="alert red">Something went wrong showing this page: ${esc(e.message)}</div>`; } }
  view.innerHTML = html;
  const title = typeof def.title === 'function' ? def.title(ctx) : def.title;
  $('#ttl').textContent = title || 'NO JAMUS COLLECTION';
  $('#backbtn').classList.toggle('hidden', !def.back);
  $('#logo').classList.toggle('hidden', !!def.back);
  $('#backbtn').dataset.to = typeof def.back === 'function' ? def.back(ctx) : (def.back || '');
  const fab = $('#fab'); const f = def.fab && (!def.fab.allow || def.fab.allow(ctx)) ? def.fab : null;
  fab.classList.toggle('hidden', !f); if (f) fab.dataset.act = f.act;
  const navName = def.nav || ctx.name;
  document.querySelectorAll('[data-nav]').forEach(a => {
    const n = a.dataset.nav;
    const moreActive = n === 'more' && !['home', 'customers', 'orders', 'schedule'].includes(navName);
    a.classList.toggle('on', n === navName || moreActive);
  });
  refreshIcons();
  try { if (def.allow && !def.allow(ctx)) return; def.mount?.(view, ctx); } catch (e) { console.error(e); }
  window.scrollTo(0, 0);
}
const softRender = debounce(() => {
  const ae = document.activeElement;
  if (ae && ae.closest?.('#view') && /INPUT|SELECT|TEXTAREA/.test(ae.tagName)) return; // don't disturb typing
  if (document.querySelector('.modal-wrap') && current?.def.noModalRefresh) return;
  const y = window.scrollY; renderRoute(); window.scrollTo(0, y);
}, 120);

// ---------------------------------------------------------------- shell
function shellHtml() {
  const biz = S.business();
  const side = NAV.filter(n => n[3]()).map(([r, l, ic]) => `<a href="#/${r}" data-nav="${r}">${icon(ic)}<span>${l}</span></a>`).join('');
  const bottom = MOBILE_NAV.map(r => {
    const d = { home: ['Home', 'layout-dashboard'], customers: ['Customers', 'users'], orders: ['Orders', 'scissors'], schedule: ['Schedule', 'calendar-days'], more: ['More', 'menu'] }[r];
    return `<a href="#/${r}" data-nav="${r}">${icon(d[1])}<span>${d[0]}</span></a>`;
  }).join('');
  return `
  <aside class="sidebar"><div class="sb-brand"><span class="logo">NJ</span><div><b>${esc(biz.name)}</b><small>${esc(biz.tagline)}</small></div></div>${side}
    <div class="sb-foot">${photoOf(S.state.me.id) ? `<img class="avatar" src="${photoOf(S.state.me.id)}" alt="" style="display:block;margin-bottom:6px">` : ''}${esc(S.state.me.full_name || S.state.me.email)}<br>${S.isOwner() ? 'Owner' : 'Staff'} · v${esc(window.__NJ_VERSION || '')}</div></aside>
  <header class="topbar">
    <button class="icon-btn hidden" id="backbtn" aria-label="Back">${icon('arrow-left')}</button>
    <div class="brand"><span class="logo" id="logo">NJ</span><h1 id="ttl"></h1></div>
    <button class="syncchip offline" id="syncchip" data-act="goSync" aria-label="Sync status"></button>
    <button class="icon-btn" data-act="goSearch" aria-label="Search">${icon('search')}</button>
    <button class="icon-btn" data-act="goBell" aria-label="Notifications">${icon('bell')}<span class="dot hidden" id="belldot"></span></button>
  </header>
  <main id="view" class="page"></main>
  <button id="fab" class="hidden" aria-label="Add">${icon('plus')}</button>
  <nav class="bottomnav">${bottom}</nav>
  <div id="print-area"></div>`;
}

const STATUS_TXT = { offline: ['wifi-off', 'Offline'], syncing: ['refresh-cw', 'Syncing'], synced: ['check-check', 'Synced'], failed: ['alert-triangle', 'Sync failed'], online: ['wifi', 'Online'] };
function updateChip() {
  const chip = $('#syncchip'); if (!chip) return;
  let st = S.state.status;
  if (st === 'synced' && S.state.pending + S.state.conflicts > 0) st = 'online';
  if (st === 'offline' && navigator.onLine) st = 'online';
  const [ic, txt] = STATUS_TXT[st] || STATUS_TXT.offline;
  const n = S.state.pending + S.state.conflicts;
  chip.className = `syncchip ${st}`;
  chip.innerHTML = `${icon(ic)}<span>${txt}${n ? ` · ${n}` : ''}</span>`;
  chip.title = S.state.statusMsg || '';
  refreshIcons();
}
function updateBell() {
  const dot = $('#belldot'); if (!dot) return;
  const n = N.unreadCount(); dot.textContent = n > 9 ? '9+' : n; dot.classList.toggle('hidden', !n);
}

function showShell() {
  app().innerHTML = shellHtml();
  updateChip(); updateBell(); refreshIcons();
  renderRoute();
}

// ---------------------------------------------------------------- auth screens
function authFrame(inner) {
  return `<div class="auth"><span class="logo">NJ</span><h1>NO JAMUS COLLECTION</h1><div class="tag">We Sew Elegance, We Sew Confidence.</div>${inner}</div>`;
}
function showSplash() { app().innerHTML = `<div class="splash" data-started="1"><div style="text-align:center"><div class="logo" style="margin:0 auto 12px;width:70px;height:70px;font-size:1.6rem">NJ</div>Loading…</div></div>`; }

function showConfigHelp() {
  app().innerHTML = authFrame(`<div class="card stack"><h3>One last setup step</h3>
    <p>This app is not connected to your Supabase project yet.</p>
    <p class="small">Open <b>config.js</b> in your GitHub repository and replace <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code> with the values from Supabase → Project Settings → API. Then reload this page.</p>
    <p class="small muted">Full steps are in README.md.</p></div>`);
}

let authMode = 'login', authMsg = '', authOk = '';
function showAuth(mode = authMode) {
  authMode = mode;
  const msg = authMsg ? `<div class="err">${esc(authMsg)}</div>` : '<div class="err"></div>';
  const ok = authOk ? `<div class="ok">${esc(authOk)}</div>` : '';
  let body = '';
  if (mode === 'login') body = `<form id="authform" class="stack"><h3>Log in</h3>
      <div class="field"><label>Email</label><input name="email" type="email" autocomplete="username" required></div>
      <div class="field"><label>Password</label><input name="password" type="password" autocomplete="current-password" required></div>${msg}${ok}
      <button class="btn primary block">Log in</button>
      <div class="alt"><button type="button" data-mode="forgot">Forgot password?</button> · <button type="button" data-mode="register">Create account</button></div></form>`;
  if (mode === 'register') body = `<form id="authform" class="stack"><h3>Create account</h3>
      <p class="small muted">The <b>first</b> account created becomes the <b>Owner</b>. Staff accounts are normally created by the owner under Staff; if you register here as staff, the owner must approve you.</p>
      <div class="field"><label>Full name</label><input name="name" autocomplete="name" required></div>
      <div class="field"><label>Email</label><input name="email" type="email" autocomplete="username" required></div>
      <div class="field"><label>Password (min 8 characters)</label><input name="password" type="password" minlength="8" autocomplete="new-password" required></div>${msg}
      <button class="btn primary block">Create account</button>
      <div class="alt"><button type="button" data-mode="login">Back to log in</button></div></form>`;
  if (mode === 'forgot') body = `<form id="authform" class="stack"><h3>Reset password</h3>
      <p class="small muted">We will email you a link to choose a new password.</p>
      <div class="field"><label>Email</label><input name="email" type="email" required></div>${msg}${ok}
      <button class="btn primary block">Send reset link</button>
      <div class="alt"><button type="button" data-mode="login">Back to log in</button></div></form>`;
  if (mode === 'recovery') body = `<form id="authform" class="stack"><h3>Choose a new password</h3>
      <div class="field"><label>New password (min 8 characters)</label><input name="password" type="password" minlength="8" autocomplete="new-password" required></div>${msg}
      <button class="btn primary block">Save password</button></form>`;
  app().innerHTML = authFrame(`<div class="card">${body}</div>`);
  authMsg = ''; authOk = '';
  const form = $('#authform');
  app().querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { authMsg = ''; showAuth(b.dataset.mode); }));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form)); const btn = form.querySelector('button.primary'); btn.disabled = true;
    try {
      if (mode === 'login') { await S.signIn(f.email.trim(), f.password); await afterAuth(); return; }
      if (mode === 'register') {
        const r = await S.signUp(f.name.trim(), f.email.trim(), f.password);
        if (r.session) { await S.refreshMe(); await afterAuth(); return; }
        authOk = 'Account created. Check your email to confirm it, then log in.'; showAuth('login'); return;
      }
      if (mode === 'forgot') { await S.resetPassword(f.email.trim()); authOk = 'If that email exists, a reset link has been sent.'; showAuth('forgot'); return; }
      if (mode === 'recovery') { await S.updatePassword(f.password); S.state.recovery = false; authOk = 'Password updated.'; history.replaceState(null, '', location.pathname); await boot(); return; }
    } catch (ex) {
      authMsg = /invalid login/i.test(ex.message) ? 'Wrong email or password.' : (S.isNetworkError(ex) ? 'No internet connection. Connect and try again.' : ex.message);
      showAuth(mode);
    }
  });
}
async function afterAuth() { await boot(); }

function showPending() {
  app().innerHTML = authFrame(`<div class="card stack"><h3>Waiting for approval</h3>
    <p>Your account <b>${esc(S.state.me?.email || '')}</b> has been created, but the owner has not activated it yet.</p>
    <p class="small muted">Ask the owner to open <b>More → Staff</b> and activate your account. Then tap the button below.</p>
    <button class="btn primary block" id="recheck">Check again</button><button class="btn ghost block" id="lo">Log out</button></div>`);
  $('#recheck').onclick = async () => { try { await S.refreshMe(); } catch (e) { toast(e.message, 'error'); } boot(); };
  $('#lo').onclick = async () => { try { await S.logout({ force: true }); } catch (e) { toast(e.message, 'error'); } boot(); };
}

// ---------------------------------------------------------------- boot
let booted = false;
export async function boot() {
  closeAllModals();
  if (!S.isConfigured()) { showConfigHelp(); return; }
  showSplash();
  try {
    if (!S.state.ready) await S.bootstrap();
    await N.loadRead();
    S.getClient();
    if (!booted) {
      booted = true;
      S.getClient().auth.onAuthStateChange((ev) => {
        if (ev === 'PASSWORD_RECOVERY') { S.state.recovery = true; showAuth('recovery'); }
      });
    }
    if (S.state.recovery || /type=recovery/.test(location.hash + location.search)) { S.state.recovery = true; showAuth('recovery'); return; }
    const { user } = await S.restoreSession();
    if (!user) { showAuth('login'); return; }
    if (!S.state.me?.is_active) { showPending(); return; }
    window.__NJ_VERSION = (await import('./config.js')).CONFIG.APP_VERSION;
    showShell();
    if (!S.state.__loop) { S.state.__loop = true; S.startSyncLoop(); }
    else S.syncNow();
    N.maybeShowBrowserAlerts();
  } catch (e) {
    console.error(e);
    authMsg = e.message; showAuth('login');
  }
}

// ---------------------------------------------------------------- global events
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (el) { const fn = actions[el.dataset.act]; if (fn) { e.preventDefault(); fn(el, e); } return; }
  const b = e.target.closest('#backbtn');
  if (b) { const to = b.dataset.to; if (to) go(to); else history.back(); }
});
document.addEventListener('input', e => { const el = e.target.closest('[data-input]'); if (el) inputs[el.dataset.input]?.(el, e); });
document.addEventListener('change', e => { const el = e.target.closest('[data-change]'); if (el) inputs[el.dataset.change]?.(el, e); });
window.addEventListener('hashchange', () => { if ($('#view')) renderRoute(); });

actions.goSync = () => go('#/sync');
actions.goSearch = () => go('#/search');
actions.goBell = () => go('#/notifications');
actions.syncNow = async () => { if (!navigator.onLine) { toast('You are offline. Changes are saved on this phone and will sync later.'); return; } await S.syncNow(); toast(S.state.status === 'synced' ? 'Everything is synced' : (S.state.statusMsg || 'Sync finished'), S.state.status === 'failed' ? 'error' : 'ok'); };
actions.rerender = () => renderRoute();

S.on(kind => {
  if (!$('#view')) return;
  if (kind === 'status') updateChip();
  if (kind === 'change') { updateChip(); updateBell(); softRender(); }
  if (kind === 'upload') { document.querySelectorAll('[data-prog]').forEach(el => { const p = S.state.uploads[el.dataset.prog]; if (p != null) el.querySelector('b').style.width = Math.round(p * 100) + '%'; }); }
  if (kind === 'auth') boot();
});

// PWA install + service worker
actions.install = async () => { await promptInstall(); renderRoute(); };

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then(reg => {
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('A new version is ready. Close and reopen the app to update.', 'ok', 6000); });
      });
    }).catch(() => {});
  });
}
boot();
export { renderRoute, ROUTES };
