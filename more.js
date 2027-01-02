// More menu, notification centre, settings, sync centre, global search.
import * as S from './store.js';
import * as D from './domain.js';
import * as N from './notif.js';
import * as idb from './idb.js';
import { CONFIG } from './config.js';
import { esc, fdate, fdatetime, money, by, uuid, titleCase, phoneNorm } from './util.js';
import { icon, actions, inputs, openForm, confirmDialog, alertDialog, toast, emptyState, badge, canInstall, isStandalone, promptInstall, go, refreshIcons } from './ui.js';
import { newBookings } from './bookings.js';
import { person, photoEditor, photoOf } from './photo.js';
import { newOnline } from './online.js';
import { customerRow, orderRow, paymentRow, apptCard } from './parts.js';

// ---------------------------------------------------------------- More
function renderMore() {
  const items = [
    ['tasks', 'list-checks', S.isOwner() ? 'Assign work' : 'My tasks', S.isOwner() ? 'Give staff a job and its pay' : 'Jobs given to you', true],
    ['payroll', 'hand-coins', 'Staff payroll & earnings', 'Approve work, pay staff, reports', S.isOwner()], ['mypay', 'hand-coins', 'My work & earnings', 'Submit work and see your pay', !S.isOwner()],
    ['online', 'globe', 'Online requests', newOnline() ? `${newOnline()} waiting for you` : 'Customer approvals and online orders', S.can('view_orders')],
    ['payments', 'wallet', 'Payments', 'Receipts, deposits and balances', S.canFinance()], ['reports', 'bar-chart-3', 'Reports', 'Business performance and exports', S.can('view_reports')],
    ['staff', 'user-cog', 'Staff management', 'Accounts, permissions and activity', S.isOwner()], ['bookings', 'inbox', 'Website bookings', newBookings() ? `${newBookings()} new request${newBookings() > 1 ? 's' : ''}` : 'Requests from your website', S.can('manage_appointments')], ['applications', 'graduation-cap', 'Training applications', 'People who want to learn tailoring', S.can('manage_appointments')], ['webteam', 'users', 'Website staff', 'Who shows on your Our Team page', S.isOwner()], ['trainees', 'book-open-check', 'Trainee register', 'Attendance, fees and receipts', S.can('manage_appointments')], ['prices', 'tag', 'Prices and location', 'Price guide, hours and map on your website', S.isOwner()], ['reviews', 'star', 'Customer reviews', 'Approve what shows on your website', S.isOwner()], ['notifications', 'bell', 'Notifications', `${N.unreadCount()} unread`, true],
    ['settings', 'settings', 'Settings', 'Business details, account, install', true], ['backup', 'database-backup', 'Backup & restore', 'Export and recover your data', S.isOwner()],
    ['sync', 'refresh-cw', 'Sync & conflicts', S.state.pending + S.state.conflicts ? `${S.state.pending + S.state.conflicts} item(s) need attention` : 'Everything is up to date', true],
  ].filter(x => x[4]);
  const b = S.business();
  return `<div class="card"><div class="row">${person(S.state.me, true)}<div><b>${esc(S.state.me.full_name || S.state.me.email)}</b><div class="muted small">${S.isOwner() ? 'Owner' : 'Staff'} · ${esc(b.name)}</div></div></div></div>
    <div class="card" style="margin-top:12px"><div class="list">${items.map(([r, ic, t, s]) => `<a class="item" href="#/${r}">${icon(ic)}<div class="grow"><div class="t">${t}</div><div class="s">${esc(s)}</div></div>${icon('chevron-right')}</a>`).join('')}${CONFIG.WEBSITE_URL ? `<a class="item" href="${esc(CONFIG.WEBSITE_URL)}" target="_blank" rel="noopener">${icon('globe')}<div class="grow"><div class="t">Open website</div><div class="s">Your public customer website</div></div>${icon('external-link')}</a>${S.can('upload_media') ? `<a class="item" href="${esc(CONFIG.WEBSITE_URL.replace(/\/?$/, '/'))}admin.html" target="_blank" rel="noopener">${icon('image-plus')}<div class="grow"><div class="t">Website admin</div><div class="s">Styles, new posts, pop-ups and photos</div></div>${icon('external-link')}</a>` : ''}` : ''}</div></div>
    <p class="muted small" style="text-align:center;margin-top:16px">${esc(b.tagline)}<br>v${CONFIG.APP_VERSION}</p>`;
}

// ---------------------------------------------------------------- Notifications
function renderNotifs() {
  const list = N.allNotifications(); const icons = { customer: 'user-plus', order: 'scissors', status: 'refresh-cw', payment: 'banknote', fitting: 'shirt', delivery: 'package-check', overdue: 'alert-triangle', appointment: 'calendar-clock', announcement: 'megaphone', payroll: 'hand-coins' };
  return `<div class="btn-row" style="margin-bottom:10px">${list.some(n => !N.isRead(n.id)) ? `<button class="btn sm" data-act="readAll">${icon('check-check')}Mark all read</button>` : ''}${S.isOwner() ? `<button class="btn sm primary" data-act="announce">${icon('megaphone')}Post announcement</button>` : ''}</div>
    <div class="card"><div class="list">${list.length ? list.slice(0, 120).map(n => `<a class="item" href="${esc(n.link || '#/notifications')}" data-act="readOne" data-id="${esc(n.id)}" style="${N.isRead(n.id) ? 'opacity:.6' : ''}">${icon(icons[n.type] || 'bell')}<div class="grow"><div class="t">${esc(n.title)}</div><div class="s">${esc(n.body || '')}${n.server ? ' · ' + fdatetime(n.when) : ''}</div></div>${N.isRead(n.id) ? '' : badge('New', 'gold')}</a>`).join('') : emptyState('bell', 'You are all caught up')}</div></div>`;
}
actions.readOne = el => { N.markRead([el.dataset.id]); const href = el.getAttribute('href'); if (href && href !== '#/notifications') { location.hash = href; } };
actions.readAll = async () => { await N.markRead(N.allNotifications().map(n => n.id)); actions.rerender(); };
actions.announce = () => openForm({ title: 'Post announcement', submitText: 'Post', fields: [{ name: 'title', label: 'Title', required: true }, { name: 'body', label: 'Message', type: 'textarea' }], onSubmit: async v => { await S.save('notifications', { id: uuid(), audience: 'all', type: 'announcement', title: v.title, body: v.body }); toast('Announcement posted', 'ok'); } });

// ---------------------------------------------------------------- Settings
function renderSettings() {
  const b = S.business(); const canBiz = S.can('manage_settings');
  const alerts = ('Notification' in window) ? Notification.permission : 'unsupported';
  return `${canBiz ? `<div class="card"><h3>Business details</h3><dl class="kv"><dt>Name</dt><dd>${esc(b.name)}</dd><dt>Address</dt><dd>${esc(b.address || '—')}</dd><dt>Phone</dt><dd>${esc(b.phone || '—')}</dd><dt>Currency</dt><dd>${esc(b.currency)}</dd><dt>Measure unit</dt><dd>${b.default_unit === 'cm' ? 'Centimetres' : 'Inches'}</dd></dl><button class="btn sm" style="margin-top:10px" data-act="editBusiness">${icon('pencil')}Edit</button></div>` : ''}
    <div class="card" style="margin-top:12px"><h3>My account</h3>${photoEditor({ id: S.state.me.id, full_name: S.state.me.full_name, email: S.state.me.email, avatar: photoOf(S.state.me.id) })}<dl class="kv"><dt>Name</dt><dd>${esc(S.state.me.full_name)}</dd><dt>Email</dt><dd>${esc(S.state.me.email)}</dd><dt>Role</dt><dd>${S.isOwner() ? 'Owner' : 'Staff'}</dd></dl>
      <div class="btn-row" style="margin-top:10px"><button class="btn sm" data-act="editMe">${icon('pencil')}Edit name</button><button class="btn sm" data-act="changePw">${icon('key-round')}Change password</button><button class="btn sm ghost" data-act="logout">${icon('log-out')}Log out</button></div></div>
    <div class="card" style="margin-top:12px"><h3>This phone</h3>
      ${isStandalone() ? '<p class="small">✓ Installed as an app.</p>' : `<button class="btn sm primary" data-act="install">${icon('smartphone')}Install app</button><p class="small muted">Or in Chrome: ⋮ menu → Add to Home screen.</p>`}
      <hr style="border:0;border-top:1px solid var(--line)"><div class="row spread"><div><b>Browser alerts</b><div class="small muted">Reminders for today's fittings and deliveries. They appear when the app is open or was used recently. True background push messages are <b>not</b> set up.</div></div><label class="chk"><input type="checkbox" data-change="toggleAlerts" ${alerts === 'granted' && S.state.__alerts ? 'checked' : ''} ${alerts === 'unsupported' || alerts === 'denied' ? 'disabled' : ''}></label></div>
      ${alerts === 'denied' ? '<p class="small down">Notifications are blocked in Chrome settings for this site.</p>' : ''}</div>
    <p class="muted small" style="text-align:center;margin-top:16px">NO JAMUS COLLECTION — Fashion Manager v${CONFIG.APP_VERSION}</p>`;
}
inputs.toggleAlerts = async el => {
  if (el.checked) { const p = await Notification.requestPermission(); if (p !== 'granted') { el.checked = false; return toast('Permission not granted', 'error'); } await idb.setMeta('browserAlerts', true); S.state.__alerts = true; toast('Browser alerts on', 'ok'); N.maybeShowBrowserAlerts(); }
  else { await idb.setMeta('browserAlerts', false); S.state.__alerts = false; }
};
actions.editBusiness = () => { const b = S.business(); openForm({ title: 'Business details', values: b, fields: [{ name: 'name', label: 'Business name', required: true }, { name: 'tagline', label: 'Tagline' }, { name: 'address', label: 'Address' }, { name: 'phone', label: 'Phone' }, { name: 'currency', label: 'Currency symbol', required: true, half: true, full: false }, { name: 'default_unit', label: 'Default measurement unit', type: 'select', options: [['in', 'Inches'], ['cm', 'Centimetres']], required: true, half: true, full: false }, { name: 'receipt_footer', label: 'Receipt footer message', type: 'textarea', rows: 2 }], onSubmit: async v => { await S.saveSetting('business', { ...b, ...v }); toast('Saved', 'ok'); } }); };
actions.editMe = () => openForm({ title: 'Edit my details', values: { full_name: S.state.me.full_name || '', phone: S.state.me.phone || '' }, fields: [{ name: 'full_name', label: 'Full name', required: true }, { name: 'phone', label: 'Phone (optional)', type: 'tel' }], onSubmit: async v => { await S.updateMyProfile(v); toast('Details saved', 'ok'); } });
actions.changePw = () => openForm({ title: 'Change password', fields: [{ name: 'p1', label: 'New password (min 8 characters)', type: 'password', required: true, autocomplete: 'new-password' }, { name: 'p2', label: 'Repeat new password', type: 'password', required: true, autocomplete: 'new-password' }], onSubmit: async v => { if (v.p1.length < 8) throw new Error('Use at least 8 characters.'); if (v.p1 !== v.p2) throw new Error('Passwords do not match.'); await S.updatePassword(v.p1); toast('Password changed', 'ok'); } });
actions.logout = async () => {
  if (!await confirmDialog('Log out of this phone? Your data stays safe in the cloud.', { confirmText: 'Log out' })) return;
  try { await S.logout(); }
  catch (e) {
    if (await confirmDialog(`${e.message}\n\nYou can download the unsynced changes as a file, then log out anyway. They will be removed from this phone.`, { title: 'Unsynced changes', confirmText: 'Download & log out', danger: true })) {
      const { downloadText } = await import('./util.js'); downloadText(`unsynced-changes-${Date.now()}.json`, JSON.stringify(await S.exportUnsynced()), 'application/json'); await S.logout({ force: true });
    }
  }
};

// ---------------------------------------------------------------- Sync centre
const CONF_HELP = {
  edited_elsewhere: 'Someone else changed the same details while this phone was offline.', duplicate_phone: 'A customer with this phone number already exists in the cloud.', denied: 'This account is not allowed to make this change.',
  missing: 'The record could not be found in the cloud.', duplicate: 'A matching record already exists.', error: 'The cloud rejected this change.',
};
function renderSync() {
  const st = S.state; const label = { offline: 'Offline', syncing: 'Syncing…', synced: 'Synced', failed: 'Sync failed', online: 'Online' }[st.status] || st.status;
  return `<div class="card"><div class="row spread"><div><h3 style="margin:0">${label}</h3><div class="muted small">${st.lastSync ? 'Last sync ' + fdatetime(st.lastSync) : 'Not synced yet'}</div></div><button class="btn primary" data-act="syncNow">${icon('refresh-cw')}Sync now</button></div>
    ${st.statusMsg ? `<p class="alert ${st.status === 'failed' ? 'red' : ''}" style="margin:10px 0 0">${esc(st.statusMsg)}</p>` : ''}
    <p class="small muted" style="margin:10px 0 0">Changes are saved on this phone first, then sent automatically when you are online. Nothing is lost if the signal drops.</p></div>
    <div class="section-head"><h3>Waiting to sync</h3></div><div class="card" id="outbox">…</div>
    <div class="section-head"><h3>Needs attention</h3></div><div id="conflicts"></div>`;
}
async function mountSync() {
  const out = document.getElementById('outbox'), cf = document.getElementById('conflicts'); if (!out) return;
  const items = (await idb.all('outbox')).sort((a, b) => a.qid - b.qid);
  out.innerHTML = items.length ? `<div class="list">${items.map(i => `<div class="item" style="cursor:default"><div class="grow"><div class="t">${esc(titleCase(i.table))} · ${i.op}</div><div class="s">${esc(i.payload.full_name || i.payload.order_number || i.payload.style_name || i.payload.receipt_no || i.id.slice(0, 8))} · ${fdatetime(i.ts)}${i.blobPath ? ' · with file' : ''}</div></div>${badge('Queued', 'amber')}</div>`).join('')}</div>` : `<div class="muted small">Nothing waiting — all changes are in the cloud.</div>`;
  const list = await S.listConflicts(); const owner = S.isOwner();
  cf.innerHTML = list.length ? list.map(c => {
    const name = c.payload.full_name || c.payload.order_number || c.payload.style_name || c.payload.receipt_no || c.id.slice(0, 8);
    let btns = `<button class="btn sm" data-act="cfRetry" data-q="${c.qid}">Retry</button>`;
    if (owner) {
      if (c.kind === 'edited_elsewhere') btns += `<button class="btn sm gold" data-act="cfMine" data-q="${c.qid}">Keep my version</button><button class="btn sm ghost" data-act="cfServer" data-q="${c.qid}">Use cloud version</button>`;
      else if (c.kind === 'duplicate_phone') btns += `<button class="btn sm gold" data-act="cfLink" data-q="${c.qid}">Link to existing customer</button><button class="btn sm ghost" data-act="cfServer" data-q="${c.qid}">Discard mine</button>`;
      else btns += `<button class="btn sm ghost" data-act="cfServer" data-q="${c.qid}">Discard my change</button>`;
    } else btns += `<span class="small muted">Ask the owner to resolve this.</span>`;
    const diff = c.kind === 'edited_elsewhere' && c.data ? `<div class="small" style="margin-top:6px">${(c.data.fields || []).map(f => `<div><b>${esc(f)}</b>: mine “${esc(c.data.mine?.[f] ?? '')}” · cloud “${esc(c.data.server?.[f] ?? '')}”</div>`).join('')}</div>` : '';
    return `<div class="card" style="margin-bottom:10px"><div class="row spread"><b>${esc(titleCase(c.table))}: ${esc(name)}</b>${badge(c.op, 'grey')}</div><div class="alert red" style="margin:8px 0">${esc(c.message)}</div><p class="small muted" style="margin:0">${esc(CONF_HELP[c.kind] || '')}</p>${diff}<div class="btn-row" style="margin-top:10px">${btns}</div></div>`;
  }).join('') : `<div class="card"><div class="muted small">No conflicts.</div></div>`;
  void phoneNorm;
}
const cf = (act, msg) => async el => {
  try { if (msg && !await confirmDialog(msg, { danger: true, confirmText: 'Continue' })) return; await S.resolveConflict(Number(el.dataset.q), act); toast('Done', 'ok'); mountSync(); } catch (e) { alertDialog(e.message, 'Could not resolve'); }
};
actions.cfRetry = cf('retry'); actions.cfMine = cf('mine'); actions.cfLink = cf('link_existing');
actions.cfServer = cf('server', 'Discard the change made on this phone and keep the cloud version? This cannot be undone.');

// ---------------------------------------------------------------- Search
let sq = '';
function searchResults() {
  const n = sq.trim().toLowerCase(); if (n.length < 2) return `<div class="card">${emptyState('search', 'Search everything', 'Customer names, phone numbers, order numbers, outfits, appointment dates and payments.')}</div>`;
  const digits = n.replace(/\D/g, '');
  const cs = S.canSeeCustomers() ? S.rows('customers').filter(c => c.full_name.toLowerCase().includes(n) || c.customer_code.toLowerCase().includes(n) || (digits.length > 2 && phoneNorm(c.phone).includes(phoneNorm(digits)))).slice(0, 8) : [];
  const os = S.can('view_orders') ? S.rows('orders').filter(o => o.order_number.toLowerCase().includes(n) || o.style_name.toLowerCase().includes(n) || (o.fabric_type || '').toLowerCase().includes(n) || D.customerName(o.customer_id).toLowerCase().includes(n)).slice(0, 8) : [];
  const as = S.can('view_schedule') ? S.rows('appointments').filter(a => a.appt_date.includes(n) || fdate(a.appt_date).toLowerCase().includes(n) || D.customerName(a.customer_id).toLowerCase().includes(n) || D.APPT_LABEL[a.appt_type].toLowerCase().includes(n)).slice(0, 8) : [];
  const ps = S.canFinance() ? S.rows('payments').filter(p => p.receipt_no.toLowerCase().includes(n) || (p.reference || '').toLowerCase().includes(n) || D.customerName(p.customer_id).toLowerCase().includes(n) || String(p.amount) === n.replace(/[,₦]/g, '')).slice(0, 8) : [];
  const sec = (t, l, f) => l.length ? `<div class="section-head"><h3>${t}</h3></div><div class="card"><div class="list">${l.map(f).join('')}</div></div>` : '';
  const html = sec('Customers', cs, customerRow) + sec('Orders', os, o => orderRow(o)) + sec('Appointments', as, a => apptCard(a, { showDate: true })) + sec('Payments', ps, paymentRow);
  return html || `<div class="card">${emptyState('search-x', 'No results', `Nothing matches “${sq}”.`)}</div>`;
}
inputs.globalSearch = el => { sq = el.value; document.getElementById('sres').innerHTML = searchResults(); refreshIcons(); };

export const routes = {
  more: { title: 'More', nav: 'more', render: renderMore },
  notifications: { title: 'Notifications', nav: 'more', render: renderNotifs, back: '#/more' },
  settings: { title: 'Settings', nav: 'more', render: renderSettings, back: '#/more' },
  sync: { title: 'Sync & conflicts', nav: 'more', render: renderSync, mount: mountSync, back: '#/more' },
  search: { title: 'Search', nav: 'home', back: () => '#/home', render: () => `<div class="searchbar">${icon('search')}<input type="search" id="gs" placeholder="Search customers, orders, payments…" value="${esc(sq)}" data-input="globalSearch" autofocus></div><div id="sres" style="margin-top:12px">${searchResults()}</div>`, mount: root => { setTimeout(() => root.querySelector('#gs')?.focus(), 50); } },
};
void go; void money; void by; void canInstall; void promptInstall;
