// UI helpers: icons, toast, modal sheets, generic form builder, confirm dialogs.
import { esc, uuid } from './util.js';

export const actions = {};   // data-act handlers (click)
export const inputs = {};    // data-input handlers (input/change)
export const icon = (n, cls = '') => `<i data-lucide="${n}" class="ic ${cls}"></i>`;
export const refreshIcons = () => { try { window.lucide?.createIcons(); } catch { /* ignore */ } };
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function toast(msg, type = 'info', ms = 3200) {
  let box = $('#toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div'); t.className = `toast ${type}`; t.textContent = msg; box.appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}

// ---------- modal sheets (Android back button closes them) --------------------
const stack = [];
export function openModal(html, { cls = '', onClose } = {}) {
  const n = stack.length + 1;
  const el = document.createElement('div'); el.className = 'modal-wrap';
  el.innerHTML = `<div class="modal-bg"></div><div class="sheet ${cls}" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(el); document.body.classList.add('noscroll');
  history.pushState({ m: n }, '');
  const m = { el, n, closed: false, close(viaPop) {
    if (m.closed) return; m.closed = true;
    const i = stack.indexOf(m); if (i >= 0) stack.splice(i, 1);
    el.remove(); if (!stack.length) document.body.classList.remove('noscroll');
    if (!viaPop && history.state?.m === n) history.back();
    onClose?.();
  } };
  stack.push(m);
  el.querySelector('.modal-bg').addEventListener('click', () => m.close());
  el.addEventListener('click', e => { if (e.target.closest('[data-close]')) m.close(); });
  refreshIcons();
  return m;
}
window.addEventListener('popstate', () => {
  const top = stack[stack.length - 1];
  if (top && history.state?.m !== top.n) top.close(true);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') stack[stack.length - 1]?.close(); });
export const closeAllModals = () => [...stack].reverse().forEach(m => m.close());

export function confirmDialog(message, { title = 'Please confirm', confirmText = 'Confirm', danger = false, cancelText = 'Cancel' } = {}) {
  return new Promise(resolve => {
    const m = openModal(`<div class="sheet-head"><h3>${esc(title)}</h3></div><p class="pad">${esc(message).replace(/\n/g, '<br>')}</p>
      <div class="sheet-foot"><button class="btn ghost" data-close>${esc(cancelText)}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(confirmText)}</button></div>`,
      { cls: 'small', onClose: () => resolve(false) });
    m.el.querySelector('[data-ok]').addEventListener('click', () => { resolve(true); m.close(); });
  });
}
export const alertDialog = (message, title = 'Notice') => new Promise(res => {
  const m = openModal(`<div class="sheet-head"><h3>${esc(title)}</h3></div><p class="pad">${esc(message).replace(/\n/g, '<br>')}</p><div class="sheet-foot"><button class="btn primary" data-close>OK</button></div>`, { cls: 'small', onClose: res });
  void m;
});

// ---------- generic form builder ------------------------------------------------
function fieldHtml(f, v, dlId) {
  const id = 'f_' + f.name;
  const req = f.required ? ' required' : '';
  const label = `<label for="${id}">${esc(f.label)}${f.required ? ' <b class="req">*</b>' : ''}</label>`;
  const hint = f.hint ? `<small class="hint">${f.hint}</small>` : '';
  const cls = `field ${f.full === false ? '' : 'full'} ${f.half ? 'half' : ''}`;
  let input = '';
  const val = v ?? '';
  switch (f.type) {
    case 'select':
      input = `<select id="${id}" name="${f.name}"${req}>${f.blank !== false && !f.required ? '<option value="">—</option>' : ''}${(f.options || []).map(([ov, ol]) => `<option value="${esc(ov)}"${String(ov) === String(val) ? ' selected' : ''}>${esc(ol)}</option>`).join('')}</select>`; break;
    case 'textarea':
      input = `<textarea id="${id}" name="${f.name}" rows="${f.rows || 3}" placeholder="${esc(f.placeholder || '')}"${req}>${esc(val)}</textarea>`; break;
    case 'checkbox':
      return `<div class="${cls} check"><label class="chk"><input type="checkbox" id="${id}" name="${f.name}"${val ? ' checked' : ''}${req}> <span>${f.label}${f.required ? ' <b class="req">*</b>' : ''}</span></label>${hint}</div>`;
    case 'customer':
      input = `<input id="${id}" name="${f.name}" list="${dlId}" autocomplete="off" placeholder="${esc(f.placeholder || 'Type a name or phone…')}" value="${esc(val)}"${req}>`; break;
    default:
      input = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${esc(val)}" placeholder="${esc(f.placeholder || '')}"${req}${f.step ? ` step="${f.step}"` : ''}${f.min != null ? ` min="${f.min}"` : ''}${f.inputmode ? ` inputmode="${f.inputmode}"` : ''}${f.autocomplete ? ` autocomplete="${f.autocomplete}"` : ''}>`;
  }
  return `<div class="${cls}">${label}${input}${hint}</div>`;
}

export function collect(form, fields) {
  const out = {};
  for (const f of fields) {
    const el = form.elements[f.name]; if (!el) continue;
    let v;
    if (f.type === 'checkbox') v = el.checked;
    else if (f.type === 'number') v = el.value === '' ? null : Number(el.value);
    else { v = String(el.value).trim(); if (v === '') v = null; }
    out[f.name] = v;
  }
  return out;
}

// openForm({title, fields, values, submitText, onSubmit(values, form, modal), top, bottom, cls})
export function openForm({ title, fields, values = {}, submitText = 'Save', onSubmit, top = '', bottom = '', cls = '', danger = false, customers = null, onMount }) {
  const dlId = 'dl_' + uuid().slice(0, 6);
  const dl = customers ? `<datalist id="${dlId}">${customers.map(c => `<option value="${esc(c)}"></option>`).join('')}</datalist>` : '';
  const body = fields.map(f => f.type === 'html' ? f.html : fieldHtml(f, values[f.name], dlId)).join('');
  const m = openModal(`<div class="sheet-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <form novalidate autocomplete="off"><div class="sheet-body">${top}<div class="grid">${body}</div>${bottom}<div class="form-err" role="alert"></div></div>
    <div class="sheet-foot"><button type="button" class="btn ghost" data-close>Cancel</button><button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${esc(submitText)}</button></div></form>${dl}`, { cls });
  const form = m.el.querySelector('form'); const err = m.el.querySelector('.form-err');
  form.addEventListener('submit', async e => {
    e.preventDefault(); err.textContent = '';
    for (const f of fields) {
      const el = form.elements[f.name]; if (!el || f.type === 'html') continue;
      if (f.required && f.type !== 'checkbox' && !String(el.value).trim()) { err.textContent = `${f.label} is required.`; el.focus(); return; }
      if (f.required && f.type === 'checkbox' && !el.checked) { err.textContent = f.errorText || 'Please tick the required box.'; el.focus(); return; }
      if (f.type === 'number' && el.value !== '' && f.min != null && Number(el.value) < f.min) { err.textContent = `${f.label} must be at least ${f.min}.`; el.focus(); return; }
    }
    const btn = form.querySelector('[type=submit]'); btn.disabled = true;
    try { await onSubmit(collect(form, fields), form, m); m.close(); }
    catch (ex) { err.textContent = ex.message || String(ex); btn.disabled = false; }
  });
  onMount?.(m, form);
  setTimeout(() => form.querySelector('input:not([type=checkbox]),select,textarea')?.focus({ preventScroll: true }), 120);
  return m;
}

export const badge = (text, tone = 'grey') => `<span class="badge ${tone}">${esc(text)}</span>`;
export const emptyState = (ic, title, sub = '') => `<div class="empty">${icon(ic)}<h4>${esc(title)}</h4>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;
export const avatar = (name, url) => url ? `<img class="avatar" src="${esc(url)}" alt="">` : `<span class="avatar txt">${esc((name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase())}</span>`;

export const go = h => { location.hash = h; };
let deferredInstall = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });
  window.addEventListener('appinstalled', () => { deferredInstall = null; });
}
export const canInstall = () => !!deferredInstall;
export const isStandalone = () => (typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches) || (typeof navigator !== 'undefined' && navigator.standalone);
export async function promptInstall() {
  if (deferredInstall) { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; return true; }
  await alertDialog('In Chrome tap the ⋮ menu, then "Add to Home screen" (or "Install app").', 'Install on Android');
  return false;
}

// ---------- show / hide password on every password field ----------------------
function addPwToggle(inp) {
  if (inp.dataset.pw) return; inp.dataset.pw = '1';
  const wrap = document.createElement('span'); wrap.className = 'pw-wrap';
  inp.parentNode.insertBefore(wrap, inp); wrap.appendChild(inp);
  const b = document.createElement('button'); b.type = 'button'; b.className = 'pw-toggle'; b.textContent = 'Show'; b.setAttribute('aria-label', 'Show password'); b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => { const show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; b.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); b.setAttribute('aria-pressed', String(show)); inp.focus(); });
  wrap.appendChild(b);
}
export function enhancePasswords(root = document) { root.querySelectorAll?.('input[type=password]:not([data-pw])').forEach(addPwToggle); }
if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
  const start = () => { enhancePasswords(); new MutationObserver(() => enhancePasswords()).observe(document.body, { childList: true, subtree: true }); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
}
