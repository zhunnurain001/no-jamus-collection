import * as S from './store.js';
import * as D from './domain.js';
import * as N from './notif.js';
import { CONFIG } from './config.js';
import { esc, money, todayStr, addDays, fdate, sum, by } from './util.js';
import { icon, emptyState, canInstall, isStandalone } from './ui.js';
import { customerRow, orderRow, apptCard } from './parts.js';

function stat(n, l, ic, cls = '') { return `<div class="stat ${cls}">${icon(ic)}<div class="n">${n}</div><div class="l">${l}</div></div>`; }

function render() {
  const cur = S.business().currency; const today = todayStr();
  const customers = S.canSeeCustomers() ? S.rows('customers') : [];
  const orders = S.can('view_orders') ? S.rows('orders') : [];
  const appts = S.can('view_schedule') ? S.rows('appointments') : [];
  const open = orders.filter(o => !D.CLOSED.includes(o.status));
  const upcoming = appts.filter(a => a.status === 'scheduled' && D.apptWhen(a) >= new Date());
  const todays = appts.filter(a => a.appt_date === today && a.status !== 'cancelled').sort(by(a => a.appt_time));
  const fittings = todays.filter(a => a.appt_type === 'fitting');
  const dueSoon = open.filter(o => o.expected_delivery && o.expected_delivery <= addDays(today, 7)).sort(by(o => o.expected_delivery));
  let h = '';
  if (!isStandalone() && canInstall()) h += `<div class="install-banner">${icon('smartphone')}<div class="grow small">Install this app on your phone for faster access and offline use.</div><button class="btn sm primary" data-act="install">Install</button></div>`;
  h += S.isOwner()
    ? `<a class="card payentry" href="#/payroll">${icon('hand-coins')}<div class="grow"><b>Staff payroll & earnings</b><div class="small muted">Approve work and pay staff</div></div>${icon('chevron-right')}</a>`
    : `<div class="card" style="margin-bottom:12px"><a class="payentry plain" href="#/mypay">${icon('hand-coins')}<div class="grow"><b>My work & earnings</b><div class="small muted">Your submissions, pay and receipts</div></div>${icon('chevron-right')}</a><button class="btn primary block" data-act="mpSubmit" style="margin-top:10px">${icon('send')}Submit completed work</button></div>`;
  const conf = S.state.conflicts;
  if (conf) h += `<a href="#/sync" class="alert red" style="display:block;margin-bottom:12px"><b>${conf} change${conf > 1 ? 's' : ''} need${conf > 1 ? '' : 's'} attention.</b> Tap to review sync conflicts.</a>`;
  // Deliveries due this week (and overdue ones) come first.
  if (dueSoon.length && S.can('view_orders')) {
    const late = open.filter(D.orderIsOverdue);
    h += `<div class="section-head"><h3>Delivery alerts</h3><a href="#/orders">All orders</a></div><div class="card"><div class="list">${dueSoon.length ? dueSoon.slice(0, 6).map(o => orderRow(o)).join('') : emptyState('package-check', 'No deliveries due this week')}</div>${late.length ? `<p class="small down" style="margin:8px 0 0"><b>${late.length} order${late.length > 1 ? 's are' : ' is'} overdue.</b></p>` : ''}</div>`;
  }
  h += `<div class="stats">`;
  if (customers.length || S.canSeeCustomers()) h += stat(customers.length, 'Customers', 'users');
  if (S.can('view_orders')) h += stat(orders.length, 'Total orders', 'scissors') + stat(open.length, 'Active orders', 'activity') + stat(orders.filter(o => o.status === 'delivered').length, 'Completed', 'check-circle-2') + stat(orders.filter(o => o.status === 'pending').length, 'Pending', 'clock');
  if (S.can('view_schedule')) h += stat(upcoming.length, 'Upcoming appts', 'calendar-clock') + stat(fittings.length, "Today's fittings", 'shirt') + stat(dueSoon.length, 'Due in 7 days', 'package-check');
  if (S.canFinance()) {
    const outstanding = sum(orders.filter(o => o.status !== 'cancelled'), o => D.balanceOf(o.id) || 0);
    h += stat(money(outstanding, cur), 'Outstanding', 'hourglass', 'gold') + stat(money(sum(S.rows('payments'), p => p.amount), cur), 'Payments received', 'banknote', 'gold');
  }
  h += `</div>`;
  const qa = [];
  if (S.can('add_customers')) qa.push(['newCustomer', 'user-plus', 'New customer']);
  if (S.can('create_orders')) qa.push(['newOrder', 'scissors', 'New order']);
  if (S.can('manage_appointments')) qa.push(['newAppt', 'calendar-plus', 'Appointment']);
  if (S.can('record_payments')) qa.push(['newPayment', 'banknote', 'Payment']);
  // Shortcut to the website admin page (upload styles, website bookings).
  const admin = CONFIG.WEBSITE_URL && S.can('upload_media') ? `<a class="btn gold" href="${esc(CONFIG.WEBSITE_URL.replace(/\/?$/, '/'))}admin.html" target="_blank" rel="noopener" style="display:flex;justify-content:center;margin-top:12px;text-decoration:none">${icon('image-plus')}Website admin</a>` : '';
  h += admin;
  if (qa.length) h += `<div class="section-head"><h3>Quick actions</h3></div><div class="btn-row">${qa.map(([a, ic, l]) => `<button class="btn" data-act="${a}">${icon(ic)}${l}</button>`).join('')}</div>`;
  if (S.can('view_schedule')) h += `<div class="section-head"><h3>Today's schedule</h3><a href="#/schedule">Open calendar</a></div>${todays.length ? todays.map(a => apptCard(a)).join('') : `<div class="card">${emptyState('calendar-check', 'Nothing scheduled today')}</div>`}`;
  if (S.can('view_orders')) {
    h += `<div class="section-head"><h3>Recent orders</h3></div><div class="card"><div class="list">${orders.length ? [...orders].sort(by(o => o.created_at, -1)).slice(0, 5).map(o => orderRow(o)).join('') : emptyState('scissors', 'No orders yet', 'Create your first order to see it here.')}</div></div>`;
  }
  if (customers.length) h += `<div class="section-head"><h3>Recent customers</h3><a href="#/customers">All</a></div><div class="card"><div class="list">${[...customers].sort(by(c => c.created_at, -1)).slice(0, 5).map(customerRow).join('')}</div></div>`;
  else if (S.can('add_customers')) h += `<div class="card" style="margin-top:12px">${emptyState('users', 'No customers yet', 'Tap "New customer" to add your first one.')}</div>`;
  const notes = N.allNotifications().filter(n => !N.isRead(n.id)).slice(0, 3);
  if (notes.length) h += `<div class="section-head"><h3>Notifications</h3><a href="#/notifications">View all</a></div><div class="card"><div class="list">${notes.map(n => `<a class="item" href="${esc(n.link || '#/notifications')}"><div class="grow"><div class="t">${esc(n.title)}</div><div class="s">${esc(n.body || '')}</div></div></a>`).join('')}</div></div>`;
  void fdate;
  return h;
}
export const routes = { home: { title: 'Dashboard', render, nav: 'home' } };
