import * as S from './store.js';
import * as D from './domain.js';
import { esc, todayStr, addDays, parseD, fdate, ftime, pad, uuid, by, MONTHS_LONG, DAYS, downloadText } from './util.js';
import { icon, actions, openForm, openModal, confirmDialog, toast, emptyState, badge } from './ui.js';
import { apptCard } from './parts.js';

let view = 'day', sel = todayStr();
const appts = () => S.rows('appointments');
const onDay = d => appts().filter(a => a.appt_date === d && a.status !== 'cancelled').sort(by(a => a.appt_time));

function nav(label, prevAct, nextAct) {
  return `<div class="row spread" style="margin:8px 0"><button class="icon-btn" data-act="${prevAct}">${icon('chevron-left')}</button><b>${label}</b><button class="icon-btn" data-act="${nextAct}">${icon('chevron-right')}</button></div>`;
}
function renderDay() {
  const list = onDay(sel);
  return `${nav(`${DAYS[parseD(sel).getDay()]}, ${fdate(sel)}${sel === todayStr() ? ' · Today' : ''}`, 'schedPrev', 'schedNext')}${list.length ? list.map(a => apptCard(a)).join('') : `<div class="card">${emptyState('calendar-check', 'Nothing scheduled', 'Tap + to book an appointment.')}</div>`}`;
}
function weekStart(d) { const x = parseD(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return todayStr(x); }
function renderWeek() {
  const ws = weekStart(sel);
  let h = nav(`${fdate(ws)} – ${fdate(addDays(ws, 6))}`, 'schedPrev', 'schedNext');
  for (let i = 0; i < 7; i++) { const d = addDays(ws, i); const l = onDay(d); h += `<div class="weekcol"><h4>${DAYS[parseD(d).getDay()]} ${fdate(d)}${d === todayStr() ? ' · Today' : ''}</h4>${l.length ? l.map(a => apptCard(a)).join('') : '<div class="muted small" style="padding:0 4px 6px">—</div>'}</div>`; }
  return h;
}
function renderMonth() {
  const d = parseD(sel); const y = d.getFullYear(), m = d.getMonth();
  const first = new Date(y, m, 1); const offset = (first.getDay() + 6) % 7; const days = new Date(y, m + 1, 0).getDate();
  let cells = DAYS.slice(1).concat(DAYS[0]).map(x => `<div class="dow">${x}</div>`).join('');
  for (let i = 0; i < offset; i++) cells += '<div></div>';
  for (let i = 1; i <= days; i++) {
    const ds = `${y}-${pad(m + 1)}-${pad(i)}`; const l = appts().filter(a => a.appt_date === ds && a.status !== 'cancelled');
    cells += `<div class="day ${ds === todayStr() ? 'today' : ''} ${ds === sel ? 'sel' : ''}" data-act="pickDay" data-d="${ds}"><span>${i}</span><span class="pips">${l.slice(0, 4).map(a => `<i class="${D.apptIsOverdue(a) ? 'late' : ''}"></i>`).join('')}</span></div>`;
  }
  const list = onDay(sel);
  return `${nav(`${MONTHS_LONG[m]} ${y}`, 'schedPrev', 'schedNext')}<div class="cal">${cells}</div><div class="section-head"><h3>${fdate(sel)}</h3></div>${list.length ? list.map(a => apptCard(a)).join('') : '<div class="card muted small">No appointments on this day.</div>'}`;
}
function renderList(kind) {
  const now = new Date(); let l;
  if (kind === 'upcoming') l = appts().filter(a => a.status === 'scheduled' && D.apptWhen(a) >= now).sort(by(a => a.appt_date + a.appt_time));
  else if (kind === 'overdue') l = appts().filter(D.apptIsOverdue).sort(by(a => a.appt_date + a.appt_time));
  else l = appts().filter(a => a.status === 'completed').sort(by(a => a.appt_date + a.appt_time, -1));
  return l.length ? l.map(a => apptCard(a, { showDate: true })).join('') : `<div class="card">${emptyState('calendar-check', kind === 'overdue' ? 'No overdue appointments' : `No ${kind} appointments`)}</div>`;
}
function render() {
  const overdue = appts().filter(D.apptIsOverdue).length;
  const tabs = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['upcoming', 'Upcoming'], ['overdue', `Overdue${overdue ? ' (' + overdue + ')' : ''}`], ['completed', 'Completed']];
  return `<div class="tabs">${tabs.map(([k, l]) => `<button class="${view === k ? 'on' : ''}" data-act="schedView" data-k="${k}">${l}</button>`).join('')}</div>` +
    (view === 'day' ? renderDay() : view === 'week' ? renderWeek() : view === 'month' ? renderMonth() : renderList(view));
}
actions.schedView = el => { view = el.dataset.k; actions.rerender(); };
actions.pickDay = el => { sel = el.dataset.d; actions.rerender(); };
const shift = dir => { const d = parseD(sel); if (view === 'month') d.setMonth(d.getMonth() + dir); else d.setDate(d.getDate() + dir * (view === 'week' ? 7 : 1)); sel = todayStr(d); actions.rerender(); };
actions.schedPrev = () => shift(-1); actions.schedNext = () => shift(1);

// ---------------------------------------------------------------- form
export function openApptForm({ id, customerId, orderId, type, date, notes } = {}) {
  const a = id ? S.byId('appointments', id) : null;
  const customers = S.rows('customers').sort(by(c => c.full_name.toLowerCase()));
  const label = c => `${c.full_name} — ${c.phone}`; const map = new Map(customers.map(c => [label(c), c.id]));
  const cid = a?.customer_id || customerId || (orderId ? S.byId('orders', orderId)?.customer_id : null);
  const cust = cid ? S.byId('customers', cid) : null;
  const orders = S.can('view_orders') ? S.rows('orders').filter(o => !D.CLOSED.includes(o.status) || o.id === a?.order_id).map(o => [o.id, `${o.order_number} · ${o.style_name} (${D.customerName(o.customer_id)})`]) : [];
  const staff = D.staffList().map(p => [p.id, p.full_name || p.email]);
  openForm({
    title: a ? 'Edit appointment' : 'New appointment', customers: [...map.keys()], submitText: a ? 'Save changes' : 'Book appointment',
    values: a ? { ...a, customer: cust ? label(cust) : '' } : { customer: cust ? label(cust) : '', appt_type: type || 'fitting', appt_date: (date && date >= todayStr()) ? date : (sel >= todayStr() ? sel : todayStr()), appt_time: '10:00', order_id: orderId || '', notes: notes || '', status: 'scheduled' },
    fields: [
      { name: 'customer', label: 'Customer', type: 'customer', required: true },
      { name: 'appt_type', label: 'Appointment type', type: 'select', options: D.APPT_TYPES, required: true },
      { name: 'appt_date', label: 'Date', type: 'date', required: true, half: true, full: false }, { name: 'appt_time', label: 'Time', type: 'time', required: true, half: true, full: false },
      ...(orders.length ? [{ name: 'order_id', label: 'Related order (optional)', type: 'select', options: orders }] : []),
      { name: 'location', label: 'Location (optional)' },
      { name: 'assigned_to', label: 'Assigned staff', type: 'select', options: staff },
      { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 },
      ...(a ? [{ name: 'status', label: 'Status', type: 'select', options: D.APPT_STATUSES, required: true }] : []),
    ],
    onSubmit: async v => {
      const c = map.get(v.customer); if (!c) throw new Error('Choose a customer from the list.');
      await S.save('appointments', { id: a?.id || uuid(), customer_id: c, order_id: v.order_id || null, appt_type: v.appt_type, appt_date: v.appt_date, appt_time: v.appt_time, location: v.location, assigned_to: v.assigned_to, notes: v.notes, status: v.status || 'scheduled' });
      sel = v.appt_date; toast(a ? 'Appointment updated' : 'Appointment booked', 'ok');
    },
  });
}
actions.newAppt = el => openApptForm({ customerId: el?.dataset?.cust, orderId: el?.dataset?.order });

const gcalDate = a => { const s = D.apptWhen(a); const e = new Date(s.getTime() + 3600000); const f = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`; return [f(s), f(e)]; };
function gcalUrl(a) {
  const [s, e] = gcalDate(a); const b = S.business();
  const p = new URLSearchParams({ action: 'TEMPLATE', text: `${D.APPT_LABEL[a.appt_type]} — ${D.customerName(a.customer_id)}`, dates: `${s}/${e}`, details: `${b.name}\n${a.notes || ''}`, location: a.location || b.address || '' });
  return `https://calendar.google.com/calendar/render?${p}`;
}
actions.openAppt = el => {
  const a = S.byId('appointments', el.dataset.id); if (!a) return;
  const late = D.apptIsOverdue(a); const canM = S.can('manage_appointments');
  openModal(`<div class="sheet-head"><h3>${esc(D.APPT_LABEL[a.appt_type])}</h3><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="sheet-body"><dl class="kv"><dt>Customer</dt><dd><a href="#/customers/${a.customer_id}" data-close>${esc(D.customerName(a.customer_id))}</a></dd><dt>When</dt><dd>${fdate(a.appt_date)} at ${ftime(a.appt_time)}</dd><dt>Status</dt><dd>${badge(late ? 'Overdue' : a.status, late ? 'red' : 'gold')}</dd>
    ${a.location ? `<dt>Location</dt><dd>${esc(a.location)}</dd>` : ''}<dt>Staff</dt><dd>${esc(D.staffName(a.assigned_to))}</dd>${a.order_id ? `<dt>Order</dt><dd><a href="#/orders/${a.order_id}" data-close>${esc(S.byId('orders', a.order_id)?.order_number || '')}</a></dd>` : ''}${a.notes ? `<dt>Notes</dt><dd>${esc(a.notes)}</dd>` : ''}</dl>
    <div class="btn-row" style="margin-top:14px"><a class="btn sm" target="_blank" rel="noopener" href="${esc(gcalUrl(a))}">${icon('calendar-plus')}Google Calendar</a><button class="btn sm" data-act="apptIcs" data-id="${a.id}">${icon('download')}.ics file</button></div></div>
    ${canM ? `<div class="sheet-foot" style="flex-wrap:wrap">${a.status === 'scheduled' ? `<button class="btn primary" data-act="apptDone" data-id="${a.id}">${icon('check')}Completed</button>` : ''}<button class="btn ghost" data-act="apptEdit" data-id="${a.id}">${icon('pencil')}Edit</button>${a.status === 'scheduled' ? `<button class="btn ghost" data-act="apptCancel" data-id="${a.id}">Cancel</button>` : ''}${S.can('delete_records') ? `<button class="btn ghost" data-act="apptDelete" data-id="${a.id}">${icon('trash-2')}Delete</button>` : ''}</div>` : ''}`);
};
const closeTop = () => [...document.querySelectorAll('.modal-wrap')].pop()?.querySelector('.modal-bg')?.click();
actions.apptDone = async el => { await S.save('appointments', { id: el.dataset.id, status: 'completed' }); toast('Marked completed', 'ok'); closeTop(); };
actions.apptCancel = async el => { if (await confirmDialog('Cancel this appointment?', { danger: true, confirmText: 'Cancel appointment', cancelText: 'Keep' })) { await S.save('appointments', { id: el.dataset.id, status: 'cancelled' }); closeTop(); } };
actions.apptEdit = el => { closeTop(); setTimeout(() => openApptForm({ id: el.dataset.id }), 80); };
actions.apptDelete = async el => { if (await confirmDialog('Delete this appointment?', { danger: true, confirmText: 'Delete' })) { await S.remove('appointments', el.dataset.id); closeTop(); } };
actions.apptIcs = el => {
  const a = S.byId('appointments', el.dataset.id); const [s, e] = gcalDate(a);
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//NO JAMUS COLLECTION//Fashion Manager//EN', 'BEGIN:VEVENT', `UID:${a.id}@nojamus`, `DTSTAMP:${s}`, `DTSTART:${s}`, `DTEND:${e}`, `SUMMARY:${D.APPT_LABEL[a.appt_type]} - ${D.customerName(a.customer_id)}`, `LOCATION:${a.location || ''}`, `DESCRIPTION:${(a.notes || '').replace(/\n/g, ' ')}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  downloadText(`appointment-${a.appt_date}.ics`, ics, 'text/calendar');
};

export const routes = { schedule: { title: 'Schedule', nav: 'schedule', allow: () => S.can('view_schedule'), render, fab: { act: 'newAppt', allow: () => S.can('manage_appointments') } } };
