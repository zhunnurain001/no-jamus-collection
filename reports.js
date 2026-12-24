import * as S from './store.js';
import * as D from './domain.js';
import { esc, money, todayStr, parseD, fdate, sum, by, groupBy, toCSV, downloadText, MONTHS_LONG, pad } from './util.js';
import { icon, actions, inputs, emptyState } from './ui.js';

let from = todayStr().slice(0, 8) + '01', to = todayStr();
const inR = d => d && d.slice(0, 10) >= from && d.slice(0, 10) <= to;

export function compute() {
  const fin = S.canFinance();
  const customers = S.rows('customers'), orders = S.rows('orders').filter(o => o.status !== 'cancelled' || true), pays = fin ? S.rows('payments') : [];
  const ordersIn = orders.filter(o => inR(o.order_date));
  const rangePays = pays.filter(p => inR(p.paid_on));
  const topCust = Object.entries(groupBy(ordersIn.filter(o => o.status !== 'cancelled'), o => o.customer_id)).map(([id, l]) => ({ name: D.customerName(id), n: l.length, spent: fin ? sum(pays.filter(p => p.customer_id === id && inR(p.paid_on)), p => p.amount) : null })).sort(by(x => x.n, -1)).slice(0, 5);
  const styles = Object.entries(groupBy(ordersIn.filter(o => o.status !== 'cancelled'), o => o.style_name.trim().toLowerCase())).map(([k, l]) => ({ name: l[0].style_name.trim(), n: l.length })).sort(by(x => x.n, -1)).slice(0, 5);
  const workload = Object.entries(groupBy(orders.filter(o => !D.CLOSED.includes(o.status)), o => o.assigned_to || 'none')).map(([id, l]) => ({ name: id === 'none' ? 'Unassigned' : D.staffName(id), n: l.length, late: l.filter(D.orderIsOverdue).length })).sort(by(x => x.n, -1));
  const months = []; const now = new Date();
  for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); const k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; months.push({ k, label: MONTHS_LONG[d.getMonth()].slice(0, 3), orders: orders.filter(o => (o.order_date || '').startsWith(k)).length, received: sum(pays.filter(p => p.paid_on.startsWith(k)), p => p.amount) }); }
  return {
    totalCustomers: customers.length, newCustomers: customers.filter(c => inR(c.registered_on)).length, totalOrders: ordersIn.length,
    completed: ordersIn.filter(o => o.status === 'delivered').length, pending: ordersIn.filter(o => o.status === 'pending').length, inProgress: ordersIn.filter(o => !D.CLOSED.includes(o.status) && o.status !== 'pending').length, cancelled: ordersIn.filter(o => o.status === 'cancelled').length,
    received: sum(rangePays, p => p.amount), agreed: fin ? sum(ordersIn.filter(o => o.status !== 'cancelled'), o => D.priceOf(o.id) || 0) : null,
    outstanding: fin ? sum(orders.filter(o => o.status !== 'cancelled'), o => D.balanceOf(o.id) || 0) : null, topCust, styles, workload, months, fin,
  };
}
function bars(vals, key, cls = '') { const max = Math.max(1, ...vals.map(v => v[key])); return `<div class="bars">${vals.map(v => `<div class="b"><small>${v[key] ? (key === 'received' ? Math.round(v[key] / 1000) + 'k' : v[key]) : ''}</small><i class="${cls}" style="height:${Math.max(2, v[key] / max * 100)}%"></i><span>${v.label}</span></div>`).join('')}</div>`; }
function hbars(list, valKey = 'n') { const max = Math.max(1, ...list.map(x => x[valKey])); return list.length ? list.map(x => `<div class="hbar"><span class="lab">${esc(x.name)}</span><span class="track"><i style="width:${x[valKey] / max * 100}%"></i></span><span class="v">${x[valKey]}</span></div>`).join('') : '<p class="muted small">No data for this period.</p>'; }

function render() {
  const r = compute(); const cur = S.business().currency;
  return `<div class="card noprint"><div class="grid"><div class="field"><label>From</label><input type="date" value="${from}" data-change="repFrom"></div><div class="field"><label>To</label><input type="date" value="${to}" data-change="repTo"></div></div>
    <div class="btn-row" style="margin-top:10px"><button class="btn sm ghost" data-act="repMonth">This month</button><button class="btn sm ghost" data-act="repYear">This year</button><button class="btn sm ghost" data-act="repAll">All time</button><button class="btn sm" data-act="repCSV">${icon('download')}CSV</button><button class="btn sm" data-act="repPrint">${icon('printer')}Print</button></div></div>
    <div class="section-head"><h3>${fdate(from)} – ${fdate(to)}</h3></div>
    <div class="stats"><div class="stat"><div class="n">${r.totalCustomers}</div><div class="l">Total customers</div></div><div class="stat"><div class="n">${r.newCustomers}</div><div class="l">New customers</div></div><div class="stat"><div class="n">${r.totalOrders}</div><div class="l">Orders placed</div></div><div class="stat"><div class="n">${r.completed}</div><div class="l">Completed (delivered)</div></div>
    <div class="stat"><div class="n">${r.pending}</div><div class="l">Pending</div></div><div class="stat"><div class="n">${r.inProgress}</div><div class="l">In progress</div></div>
    ${r.fin ? `<div class="stat gold"><div class="n">${money(r.received, cur)}</div><div class="l">Revenue received</div></div><div class="stat"><div class="n">${money(r.agreed, cur)}</div><div class="l">Agreed order value</div></div>` : ''}</div>
    ${r.fin ? `<p class="muted small" style="margin:8px 2px">“Revenue received” is money actually paid in this period. “Agreed order value” is the price agreed on orders placed in the period — not money received. Outstanding on all open orders today: <b>${money(r.outstanding, cur)}</b>.</p>` : ''}
    <div class="section-head"><h3>Monthly performance (last 6 months)</h3></div><div class="card"><b class="small muted">Orders placed</b>${bars(r.months, 'orders', 'dk')}${r.fin ? `<hr style="border:0;border-top:1px solid var(--line);margin:14px 0"><b class="small muted">Payments received (${cur}, thousands)</b>${bars(r.months, 'received')}` : ''}</div>
    <div class="section-head"><h3>Most active customers</h3></div><div class="card">${hbars(r.topCust)}</div>
    <div class="section-head"><h3>Most ordered styles</h3></div><div class="card">${hbars(r.styles)}</div>
    <div class="section-head"><h3>Staff workload (open orders)</h3></div><div class="card">${hbars(r.workload)}${r.workload.some(w => w.late) ? `<p class="small down">${r.workload.filter(w => w.late).map(w => `${esc(w.name)}: ${w.late} overdue`).join(' · ')}</p>` : ''}</div>`;
}
inputs.repFrom = el => { from = el.value || from; actions.rerender(); };
inputs.repTo = el => { to = el.value || to; actions.rerender(); };
actions.repMonth = () => { from = todayStr().slice(0, 8) + '01'; to = todayStr(); actions.rerender(); };
actions.repYear = () => { from = todayStr().slice(0, 4) + '-01-01'; to = todayStr(); actions.rerender(); };
actions.repAll = () => { from = '2000-01-01'; to = todayStr(); actions.rerender(); };
actions.repPrint = () => { document.getElementById('print-area').innerHTML = `<div class="receipt"><h2>${esc(S.business().name)} — Report</h2><div class="c">${fdate(from)} – ${fdate(to)}</div>${document.getElementById('view').innerHTML}</div>`; setTimeout(() => window.print(), 100); };
actions.repCSV = () => {
  const r = compute();
  const rows = [['Period', `${from} to ${to}`], ['Total customers', r.totalCustomers], ['New customers', r.newCustomers], ['Orders placed', r.totalOrders], ['Completed', r.completed], ['Pending', r.pending], ['In progress', r.inProgress]];
  if (r.fin) rows.push(['Revenue received (actual payments)', r.received], ['Agreed order value (not money received)', r.agreed], ['Outstanding (all open orders)', r.outstanding]);
  r.topCust.forEach(c => rows.push([`Top customer: ${c.name}`, c.n])); r.styles.forEach(s => rows.push([`Style: ${s.name}`, s.n])); r.workload.forEach(w => rows.push([`Workload: ${w.name}`, w.n]));
  downloadText(`report-${from}-to-${to}.csv`, toCSV(rows, [{ label: 'Measure', get: x => x[0] }, { label: 'Value', get: x => x[1] }]));
};
void parseD; void emptyState;
export const routes = { reports: { title: 'Reports', nav: 'more', allow: () => S.can('view_reports'), render, back: '#/more' } };
