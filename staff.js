// Owner-only staff management: accounts, permissions, activity.
import * as S from './store.js';
import * as D from './domain.js';
import { esc, fdatetime, by, titleCase } from './util.js';
import { icon, actions, openModal, openForm, confirmDialog, toast, badge, emptyState, refreshIcons } from './ui.js';
import { person, photoEditor } from './photo.js';

const sb = () => S.getClient();
function render() {
  const people = S.rows('profiles').sort(by(p => (p.role === 'owner' ? '0' : p.is_active ? '1' : '2') + (p.full_name || p.email || '').toLowerCase()));
  const logs = S.rows('activity_logs').sort(by(l => l.created_at, -1)).slice(0, 60);
  const pending = people.filter(p => !p.is_active && p.role !== 'owner').length;
  return `${pending ? `<div class="alert" style="margin-bottom:12px"><b>${pending} account${pending > 1 ? 's' : ''} waiting for approval.</b> Tap a name to activate and set permissions.</div>` : ''}
    <button class="btn primary block" data-act="createStaff">${icon('user-plus')}Create staff account</button>
    <div class="section-head"><h3>Team</h3></div><div class="card"><div class="list">${people.map(p => `<div class="item" data-act="manageStaff" data-id="${p.id}">${person(p)}<div class="grow"><div class="t">${esc(p.full_name || '(no name)')}</div><div class="s">${esc(p.email || '')}</div></div>${p.role === 'owner' ? badge('Owner', 'gold') : p.is_active ? badge('Active', 'green') : badge('Pending', 'amber')}</div>`).join('') || emptyState('users', 'No staff yet')}</div></div>
    <div class="section-head"><h3>Recent staff activity</h3></div><div class="card"><div class="list">${logs.length ? logs.map(l => `<div class="item" style="cursor:default"><div class="grow"><div class="t" style="font-weight:500">${esc(l.user_name || 'System')} <span class="muted">${esc(l.action)}d</span> ${esc(titleCase(l.table_name.replace(/s$/, '')))}</div><div class="s">${esc(l.summary || '')} · ${fdatetime(l.created_at)}</div></div></div>`).join('') : emptyState('activity', 'No activity yet')}</div></div>`;
}

function permFields(sel = {}) {
  const groups = {}; D.PERMISSIONS.forEach(p => (groups[p[2]] || (groups[p[2]] = [])).push(p));
  return `<div class="field full"><label>Quick presets</label><div class="chips" style="padding:0">${Object.keys(D.PRESETS).map(k => `<button type="button" class="chip" data-preset="${esc(k)}">${esc(k)}</button>`).join('')}<button type="button" class="chip" data-preset="__none">Clear</button></div></div>` +
    Object.entries(groups).map(([g, list]) => `<div class="field full"><label>${esc(g)}</label>${list.map(([k, l]) => `<label class="chk" style="margin:6px 0"><input type="checkbox" data-perm="${k}" ${sel[k] ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`).join('');
}
function wirePerms(el) {
  const boxes = () => [...el.querySelectorAll('[data-perm]')];
  el.addEventListener('change', e => {
    const b = e.target.closest('[data-perm]'); if (!b) return;
    const def = D.PERMISSIONS.find(p => p[0] === b.dataset.perm);
    if (b.checked) def[3].forEach(k => { const x = el.querySelector(`[data-perm="${k}"]`); if (x) x.checked = true; });
    else boxes().forEach(x => { const d = D.PERMISSIONS.find(p => p[0] === x.dataset.perm); if (d[3].includes(def[0])) x.checked = false; });
  });
  el.addEventListener('click', e => {
    const c = e.target.closest('[data-preset]'); if (!c) return;
    const set = new Set(D.PRESETS[c.dataset.preset] || []); boxes().forEach(b => { b.checked = set.has(b.dataset.perm); });
  });
}
const readPerms = el => Object.fromEntries([...el.querySelectorAll('[data-perm]')].map(b => [b.dataset.perm, b.checked]));

actions.createStaff = () => {
  if (!navigator.onLine) return toast('Connect to the internet to create staff accounts.', 'error');
  openForm({
    title: 'Create staff account', submitText: 'Create account', cls: 'wide',
    fields: [
      { name: 'full_name', label: 'Full name', required: true }, { name: 'email', label: 'Email (used to log in)', type: 'email', required: true },
      { name: 'password', label: 'Temporary password (min 8 characters)', type: 'text', required: true, hint: 'Tell the staff member to change it from Settings after logging in.' },
      { type: 'html', html: `<div class="field full"><h4>Permissions</h4></div><div id="permbox" class="field full">${permFields({})}</div>` },
    ],
    onMount: m => wirePerms(m.el.querySelector('#permbox')),
    onSubmit: async (v, form) => {
      if (v.password.length < 8) throw new Error('Password must be at least 8 characters.');
      const { data, error } = await sb().functions.invoke('create-staff', { body: { full_name: v.full_name, email: v.email, password: v.password, permissions: readPerms(form.querySelector('#permbox')) } });
      if (error) {
        let msg = error.message || 'Could not create the account.';
        try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* ignore */ }
        if (/not found|404|Failed to send/i.test(msg)) msg = 'The create-staff function is not deployed yet. Either deploy it (see README) or ask the staff member to tap "Create account" on the login screen, then activate them here.';
        throw new Error(msg);
      }
      if (data?.error) throw new Error(data.error);
      toast('Staff account created', 'ok'); await S.syncNow();
    },
  });
};

actions.manageStaff = el => {
  const p = S.cache.profiles.get(el.dataset.id); if (!p) return;
  const perms = S.cache.staff_permissions.get(p.id) || {};
  const isSelf = p.id === S.state.me.id;
  const m = openModal(`<div class="sheet-head"><h3>${esc(p.full_name || p.email)}</h3><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="sheet-body"><p class="muted small">${esc(p.email || '')} ${p.role === 'owner' ? '· Owner (full access)' : ''}</p>
    ${photoEditor(p)}
    ${p.role === 'owner' ? '<div class="alert">The owner always has full access.</div>' : `<label class="chk" style="margin:10px 0"><input type="checkbox" id="stActive" ${p.is_active ? 'checked' : ''}><span><b>Account active</b> — untick to revoke all access immediately</span></label>
    <div class="field" style="margin-top:10px"><label>Full name</label><input id="stName" value="${esc(p.full_name || '')}" maxlength="80"></div>
    <div id="permbox">${permFields(perms)}</div>
    <div class="btn-row" style="margin-top:10px"><button class="btn sm ghost" id="stReset">${icon('mail')}Send password reset email</button></div>`}<div class="form-err" id="stErr"></div></div>
    ${p.role === 'owner' || isSelf ? '' : `<div class="sheet-foot"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="stSave">Save</button></div>`}`, { cls: 'wide' });
  if (p.role === 'owner') return;
  wirePerms(m.el.querySelector('#permbox'));
  m.el.querySelector('#stReset').onclick = async () => { try { await S.resetPassword(p.email); toast('Reset email sent', 'ok'); } catch (e) { toast(e.message, 'error'); } };
  m.el.querySelector('#stSave').onclick = async () => {
    const err = m.el.querySelector('#stErr'); err.textContent = '';
    if (!navigator.onLine) { err.textContent = 'Connect to the internet to save changes.'; return; }
    const active = m.el.querySelector('#stActive').checked;
    if (!active && p.is_active && !await confirmDialog(`Revoke ${p.full_name || p.email}'s access? They will be locked out straight away.`, { danger: true, confirmText: 'Revoke access' })) return;
    try {
      const nm = m.el.querySelector('#stName').value.trim(); if (nm.length < 2) throw new Error('Enter the staff member\'s name.');
      const a = await sb().from('profiles').update({ is_active: active, full_name: nm }).eq('id', p.id); if (a.error) throw a.error;
      const b = await sb().from('staff_permissions').upsert({ user_id: p.id, ...readPerms(m.el.querySelector('#permbox')) }); if (b.error) throw b.error;
      toast('Staff updated', 'ok'); m.close(); S.syncNow();
    } catch (e) { err.textContent = e.message; }
  };
  refreshIcons();
};
export const routes = { staff: { title: 'Staff', nav: 'more', allow: () => S.isOwner(), render, back: '#/more' } };
void emptyState;
