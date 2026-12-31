// Shared list-row renderers.
import * as S from './store.js';
import * as D from './domain.js';
import { esc, money, fdate, ftime } from './util.js';
import { badge, avatar } from './ui.js';

export const statusBadge = s => badge(D.STATUS_LABEL[s] || s, D.STATUS_TONE[s] || 'grey');

export function customerRow(c) {
  const orders = S.rows('orders').filter(o => o.customer_id === c.id);
  const open = orders.filter(o => !D.CLOSED.includes(o.status)).length;
  return `<a class="item" href="#/customers/${c.id}">${avatar(c.full_name)}<div class="grow"><div class="t">${esc(c.full_name)}${c._dirty ? ' <span class="muted small">· not synced</span>' : ''}</div><div class="s">${esc(c.phone || 'No phone number')}${open ? ` · ${open} active order${open > 1 ? 's' : ''}` : ''}</div></div>${S.canFinance() ? balanceTag(orders) : ''}</a>`;
}
export function balanceTag(orders) {
  let bal = 0, known = false;
  for (const o of orders) { if (o.status === 'cancelled') continue; const b = D.balanceOf(o.id); if (b != null) { known = true; bal += b; } }
  return known && bal > 0 ? `<span class="badge amber">${money(bal, S.business().currency)}</span>` : '';
}
export function orderRow(o, { showCustomer = true } = {}) {
  const late = D.orderIsOverdue(o);
  const bal = S.canFinance() ? D.balanceOf(o.id) : null;
  return `<a class="item" href="#/orders/${o.id}"><div class="grow"><div class="t">${esc(o.style_name)} <span class="muted small">${esc(o.order_number)}</span></div>
    <div class="s">${showCustomer ? esc(D.customerName(o.customer_id)) + ' · ' : ''}Due ${fdate(o.expected_delivery)}${late ? ' · <b class="down">overdue</b>' : ''}${o._dirty ? ' · not synced' : ''}</div></div>
    <div class="right">${statusBadge(o.status)}${bal ? `<div class="small gold">${money(bal, S.business().currency)} due</div>` : ''}</div></a>`;
}
export function apptCard(a, { showDate = false } = {}) {
  const late = D.apptIsOverdue(a);
  const cls = a.status === 'completed' ? 'done' : a.status === 'cancelled' ? 'cancelled' : late ? 'late' : '';
  const tone = { scheduled: late ? 'red' : 'gold', completed: 'green', cancelled: 'grey', missed: 'red' }[a.status];
  return `<div class="appt ${cls}" data-act="openAppt" data-id="${a.id}" style="cursor:pointer"><div class="time">${showDate ? fdate(a.appt_date) + '<br>' : ''}${ftime(a.appt_time)}</div>
    <div class="grow"><div class="t" style="font-weight:600">${esc(D.APPT_LABEL[a.appt_type])}</div><div class="s muted small">${esc(D.customerName(a.customer_id))}${a.location ? ' · ' + esc(a.location) : ''}${a.assigned_to ? ' · ' + esc(D.staffName(a.assigned_to)) : ''}</div></div>
    ${badge(late ? 'Overdue' : D.APPT_STATUSES.find(s => s[0] === a.status)[1], tone)}</div>`;
}
export function paymentRow(p) {
  const o = S.byId('orders', p.order_id);
  return `<div class="item" data-act="openReceipt" data-id="${p.id}"><div class="grow"><div class="t">${money(p.amount, S.business().currency)} <span class="muted small">${esc(D.PAY_METHODS.find(m => m[0] === p.method)?.[1] || p.method)}</span></div>
    <div class="s">${fdate(p.paid_on)} · ${esc(D.customerName(p.customer_id))}${o ? ' · ' + esc(o.order_number) : ''} · ${esc(p.receipt_no)}${p._dirty ? ' · not synced' : ''}</div></div>${badge(p.kind === 'deposit' ? 'Deposit' : 'Payment', p.kind === 'deposit' ? 'gold' : 'grey')}</div>`;
}
