// CEO payroll: overview, work approval, payment centre, staff profiles, rates, reports and paydays.
import * as S from './store.js';
import { esc, money, fdate, todayStr, addDays, parseD, uuid, sum, by, groupBy } from './util.js';
import { icon, actions, inputs, openForm, confirmDialog, toast, emptyState, go } from './ui.js';
import { person } from './photo.js';
import * as P from './paydata.js';

const D = P.DATA;
const NAVS = [['', 'Overview'], ['approvals', 'Approvals'], ['pay', 'Payments'], ['staff', 'Staff'], ['rates', 'Rates'], ['reports', 'Reports'], ['settings', 'Paydays']];
const nav = on => { const n = D.subs.filter(s => s.status === 'pending').length; return `<div class="chips">${NAVS.map(([k, l]) => `<a class="chip ${on === k ? 'on' : ''}" href="#/payroll${k ? '/' + k : ''}">${l}${k === 'approvals' && n ? ` (${n})` : ''}</a>`).join('')}</div>`; };
const listCard = (rows, ic, title, sub) => `<div class="card"><div class="list">${rows.length ? rows.join('') : emptyState(ic, title, sub)}</div></div>`;
const head = t => `<div class="section-head"><h3>${t}</h3></div>`;

// ---------------------------------------------------------------- filters and report rows
const F = { staff: '', from: '', to: '', cat: '', freq: '', status: '', group: 'week' };
const STATUSES = [['pending', 'Pending approval'], ['approved', 'Approved, unpaid'], ['part', 'Partially paid'], ['paid', 'Paid'], ['correction', 'Correction required'], ['rejected', 'Rejected']];
const KEY = { 'Pending approval': 'pending', Approved: 'approved', 'Partially paid': 'part', Paid: 'paid', 'Correction required': 'correction', Rejected: 'rejected', Deducted: 'paid' };
const monday = d => addDays(d, -((parseD(d).getDay() + 6) % 7));
const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`;
const sel = (k, all, list) => `<select data-change="payF" data-k="${k}" aria-label="${all}">${opt('', all, F[k])}${list.map(([v, l]) => opt(v, l, F[k])).join('')}</select>`;
function filterBar() {
  const today = todayStr();
  const quick = [['All time', '', ''], ['Today', today, today], ['This week', monday(today), today], ['This month', today.slice(0, 8) + '01', today]];
  return `<div class="chips">${quick.map(([l, a, b]) => `<button class="chip ${F.from === a && F.to === b ? 'on' : ''}" data-act="payQuick" data-a="${a}" data-b="${b}">${l}</button>`).join('')}</div>
    <div class="filters">${sel('staff', 'All staff', P.staffList().map(p => [p.id, p.full_name || p.email]))}${sel('cat', 'All work types', D.cats.map(c => [c.id, c.name]))}${sel('freq', 'All frequencies', Object.entries(P.FREQ))}${sel('status', 'All statuses', STATUSES)}
      <input type="date" data-change="payF" data-k="from" value="${F.from}" aria-label="From date"><input type="date" data-change="payF" data-k="to" value="${F.to}" aria-label="To date"></div>`;
}
inputs.payF = el => { F[el.dataset.k] = el.value; actions.rerender(); };
actions.payQuick = el => { F.from = el.dataset.a; F.to = el.dataset.b; actions.rerender(); };

function report() {
  const staffOk = id => (!F.staff || id === F.staff) && (!F.freq || P.profileOf(id).frequency === F.freq);
  const inRange = d => (!F.from || d >= F.from) && (!F.to || d <= F.to);
  const row = (x, extra) => ({ id: x.staff_id, staff: P.nameOf(x.staff_id), code: P.profileOf(x.staff_id).staff_code, ...extra });
  // Approved work, bonuses and deductions.
  const rows = D.earns.filter(e => staffOk(e.staff_id) && inRange(e.earned_on) && (!F.cat || e.category_id === F.cat) && (!F.status || KEY[P.earnState(e)[0]] === F.status)).map(e => {
    const s = D.subs.find(x => x.id === e.submission_id);
    return row(e, { date: e.earned_on, kind: e.kind, category: e.category_name || '', description: e.description, qty: s?.quantity ?? '', amount: Number(e.amount), paid: e.amount > 0 ? e.amount - P.openOf(e) : 0, owed: P.openOf(e), status: P.earnState(e)[0] });
  });
  // Work not yet approved, shown when asked for by status.
  if (['pending', 'correction', 'rejected'].includes(F.status)) D.subs.filter(s => s.status === F.status && staffOk(s.staff_id) && inRange(todayStr(new Date(s.submitted_at))) && (!F.cat || s.category_id === F.cat))
    .forEach(s => rows.push(row(s, { date: todayStr(new Date(s.submitted_at)), kind: 'waiting', category: s.category_name, description: s.description, qty: s.quantity, amount: 0, paid: 0, owed: 0, status: P.jobState(s)[0] })));
  const narrowed = F.cat || F.status;
  const pays = D.pays.filter(p => staffOk(p.staff_id) && inRange(p.paid_on));
  const good = pays.filter(p => p.status === 'paid');
  const staffRows = Object.values(groupBy([...rows, ...(narrowed ? [] : good.map(p => row(p, { kind: 'payment', amount: 0, paid: 0, owed: 0 })))], r => r.id)).map(g => {
    const work = g.filter(r => r.kind === 'work');
    return { id: g[0].id, staff: g[0].staff, jobs: work.length, items: sum(work, r => r.qty), approved: sum(g.filter(r => r.kind !== 'payment'), r => r.amount), paid: narrowed ? sum(g, r => r.paid) : sum(good.filter(p => p.staff_id === g[0].id), p => p.amount), owed: sum(g, r => r.owed) };
  }).sort(by(r => r.approved, -1));
  const summary = [['Value of work completed', sum(rows.filter(r => r.kind === 'work'), r => r.amount)], ['Total approved earnings', sum(rows, r => r.amount)],
    [narrowed ? 'Settled on this work' : 'Total paid', narrowed ? sum(rows, r => r.paid) : sum(good, p => p.amount)], ['Still owed on this work', sum(rows, r => r.owed)], ['Jobs completed', String(rows.filter(r => r.kind === 'work').length)]];
  const payRows = narrowed ? [] : pays.map(p => ({ date: p.paid_on, ref: p.ref, staff: P.nameOf(p.staff_id), method: P.methodName(p.method), txn: p.txn_ref || '', amount: Number(p.amount), status: p.status }));
  return { rows: rows.sort(by(r => r.date, -1)), staffRows, summary, pays: good, payRows, narrowed };
}
const subtitle = () => [F.from || F.to ? `${F.from || 'start'} to ${F.to || todayStr()}` : 'All time', F.staff ? P.nameOf(F.staff) : 'All staff', F.cat ? D.cats.find(c => c.id === F.cat)?.name : '', F.freq ? P.FREQ[F.freq] : '', F.status ? STATUSES.find(s => s[0] === F.status)[1] : ''].filter(Boolean).join('  |  ');
const summaryCard = r => `<div class="card">${r.summary.map(([l, v]) => P.moneyRow(l, typeof v === 'number' ? money(v) : v)).join('')}</div>`;

function periods(r, group) {
  const key = d => group === 'day' ? d : group === 'month' ? d.slice(0, 7) : monday(d);
  const map = {};
  r.rows.forEach(x => { (map[key(x.date)] || (map[key(x.date)] = { approved: 0, paid: 0 })).approved += x.amount; });
  if (!r.narrowed) r.pays.forEach(p => { (map[key(p.paid_on)] || (map[key(p.paid_on)] = { approved: 0, paid: 0 })).paid += Number(p.amount); });
  const label = k => group === 'month' ? new Date(k + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }) : fdate(k).replace(/ \d{4}$/, '');
  return Object.keys(map).sort().map(k => ({ label: label(k), ...map[k] }));
}
const chart = rows => { const last = rows.slice(-6); const max = Math.max(1, ...last.map(x => Math.max(x.approved, x.paid))); return last.length ? `<div class="card"><div class="bars">${last.map(x => `<div class="b" title="${esc(x.label)}: approved ${money(x.approved)}, paid ${money(x.paid)}"><div class="pair"><i style="height:${Math.max(0, x.approved) / max * 100}%"></i><i class="dk" style="height:${x.paid / max * 100}%"></i></div><span>${esc(x.label)}</span></div>`).join('')}</div><p class="small muted" style="margin:8px 0 0"><span class="key"></span>Approved <span class="key dk"></span>Paid</p></div>` : ''; };
const periodTable = rows => rows.length ? `<div class="card tscroll"><table class="table"><tr><th>Period</th><th class="num">Approved</th><th class="num">Paid</th></tr>${[...rows].reverse().slice(0, 31).map(x => `<tr><td>${esc(x.label)}</td><td class="num">${money(x.approved)}</td><td class="num">${money(x.paid)}</td></tr>`).join('')}</table></div>` : '';

// ---------------------------------------------------------------- overview
function overview() {
  const staff = P.staffList(); const r = report();
  const shown = staff.filter(p => (!F.staff || p.id === F.staff) && (!F.freq || P.profileOf(p.id).frequency === F.freq)).map(p => ({ p, t: P.totals(p.id) }));
  const filtered = F.staff || F.cat || F.freq || F.status || F.from || F.to;
  const subs = D.subs.filter(s => (!F.staff || s.staff_id === F.staff) && (!F.freq || P.profileOf(s.staff_id).frequency === F.freq) && (!F.cat || s.category_id === F.cat) && (!F.from || todayStr(new Date(s.submitted_at)) >= F.from) && (!F.to || todayStr(new Date(s.submitted_at)) <= F.to));
  const due = shown.filter(x => x.t.dueNow > 0);
  const since = from => ({ a: sum(D.earns.filter(e => e.earned_on >= from), e => e.amount), p: sum(D.pays.filter(p => p.status === 'paid' && p.paid_on >= from), p => p.amount) });
  const wk = since(monday(todayStr())); const mo = since(todayStr().slice(0, 8) + '01');
  const asks = D.profiles.filter(p => p.requested_frequency);
  return `${nav('')}
    ${asks.map(a => `<a class="alert" style="display:block;margin-bottom:8px" href="#/payroll/staff/${a.staff_id}"><b>${esc(P.nameOf(a.staff_id))}</b> asks to be paid ${P.FREQ[a.requested_frequency].toLowerCase()}.</a>`).join('')}
    <details ${filtered ? 'open' : ''}><summary class="filter-sum">Filter${filtered ? ' (on)' : ''}</summary>${filterBar()}</details>
    <div class="stats">${P.stat(staff.length, 'Registered staff', 'users')}${P.stat(subs.length, 'Work submissions', 'scissors')}${P.stat(subs.filter(s => s.status === 'pending').length, 'Pending assessment', 'clock')}${P.stat(r.rows.filter(x => x.kind === 'work' && x.owed > 0).length, 'Jobs awaiting payment', 'hourglass', 'gold')}
      ${P.stat(money(r.summary[1][1]), 'Total staff earnings', 'badge-check')}${P.stat(money(r.summary[2][1]), 'Already paid', 'banknote')}${P.stat(money(sum(shown, x => x.t.outstanding)), 'Outstanding now', 'wallet', 'gold')}${P.stat(due.length, 'Staff due now', 'alarm-clock')}</div>
    ${head('Due for payment')}${listCard(due.map(x => staffRow(x, true)), 'check-circle-2', 'Nobody is due today')}
    ${head('This week and this month')}<div class="card">${P.moneyRow('Approved this week', money(wk.a))}${P.moneyRow('Paid this week', money(wk.p))}${P.moneyRow('Approved this month', money(mo.a))}${P.moneyRow('Paid this month', money(mo.p))}</div>
    ${head('Last six weeks')}${chart(periods(r, 'week')) || '<div class="card muted small">A chart appears once work is approved.</div>'}`;
}
const staffRow = ({ p, t }, pay) => `<div class="item" data-act="payOpen" data-id="${p.id}">${person(p)}<div class="grow"><div class="t">${esc(p.full_name || p.email)}</div><div class="s">${P.FREQ[P.profileOf(p.id).frequency]} · ${t.outstanding > 0 ? (t.dueNow > 0 ? 'due now' : 'next ' + fdate(t.next)) : 'nothing owed'}<br>Earned ${money(t.approved)}, paid ${money(t.paid)}</div></div><div class="right"><b>${money(t.outstanding)}</b><br>${P.pill(t.status)}${pay && t.outstanding > 0 ? `<br><button class="btn sm gold" data-act="payNow" data-id="${p.id}">Pay</button>` : ''}</div></div>`;
actions.payOpen = el => go('#/payroll/staff/' + el.dataset.id);

// ---------------------------------------------------------------- approvals
let sTab = 'pending';
const subRow = s => `<a class="item" href="#/payroll/work/${s.id}">${person(P.person(s.staff_id))}<div class="grow"><div class="t">${esc(P.nameOf(s.staff_id))}</div><div class="s">${esc(s.category_name)} × ${s.quantity}: ${esc(s.description)}<br>${s.ref} · ${fdate(s.submitted_at)}${s.photo_path ? ' · photo' : ''}</div></div><div class="right">${s.approved_amount ? `<b>${money(s.approved_amount)}</b><br>` : ''}${P.pill(P.jobState(s))}</div></a>`;
function approvals() {
  const opts = [['pending', 'Waiting'], ['correction', 'Returned'], ['rejected', 'Rejected'], ['approved', 'Approved']];
  const rows = D.subs.filter(s => s.status === sTab);
  if (sTab === 'pending') rows.sort(by(s => s.submitted_at));
  return `${nav('approvals')}<h3>Work approval centre</h3><div class="tabs">${opts.map(([k, l]) => `<button class="${sTab === k ? 'on' : ''}" data-act="paySTab" data-k="${k}">${l}</button>`).join('')}</div>${listCard(rows.map(subRow), 'check-circle-2', sTab === 'pending' ? 'Nothing waiting for you' : 'Nothing here')}`;
}
actions.paySTab = el => { sTab = el.dataset.k; actions.rerender(); };
const typed = {};   // amount and note typed on a submission survive a screen refresh
function assess(id) {
  const s = D.subs.find(x => x.id === id);
  if (!s) return `${nav('approvals')}<div class="card">${emptyState('search-x', 'Work not found')}</div>`;
  const rate = P.rateOf(s.staff_id, s.category_id); const suggest = rate ? rate * s.quantity : '';
  const t = typed[id] || {};
  return `<div class="card"><div class="row spread"><div class="row">${person(P.person(s.staff_id))}<h3 style="margin:0">${esc(P.nameOf(s.staff_id))}</h3></div>${P.pill(P.jobState(s))}</div>
    <dl class="kv" style="margin-top:10px"><dt>Reference</dt><dd>${s.ref}</dd><dt>Category</dt><dd>${esc(s.category_name)}</dd><dt>Description</dt><dd>${esc(s.description)}</dd><dt>Quantity</dt><dd>${s.quantity}</dd><dt>Completed</dt><dd>${fdate(s.done_on)}</dd><dt>Submitted</dt><dd>${fdate(s.submitted_at)}</dd>${s.order_ref ? `<dt>Customer / order</dt><dd>${esc(s.order_ref)}</dd>` : ''}${s.notes ? `<dt>Staff notes</dt><dd>${esc(s.notes)}</dd>` : ''}${s.approved_amount ? `<dt>Approved amount</dt><dd><b>${money(s.approved_amount)}</b></dd>` : ''}${s.feedback ? `<dt>Your note</dt><dd>${esc(s.feedback)}</dd>` : ''}</dl>
    ${s.photo_path ? `<div data-photo="${esc(s.photo_path)}" style="margin-top:10px" class="muted small">Loading photo…</div>` : ''}</div>
    ${s.status === 'pending' ? `<div class="card" style="margin-top:12px"><p class="small" style="margin-top:0">${rate ? `Suggested: <b>${money(suggest)}</b> (${money(rate)} × ${s.quantity})` : 'No rate set for this person and work type. Enter the amount.'}</p>
      <div class="field"><label for="pAmt">Amount to pay (₦)</label><input id="pAmt" type="number" inputmode="decimal" min="1" data-input="payTyped" data-k="amt" data-id="${id}" value="${esc(t.amt ?? suggest)}"></div>
      <div class="field" style="margin-top:10px"><label for="pNote">Reason or note (needed to reject or return)</label><textarea id="pNote" rows="2" maxlength="500" data-input="payTyped" data-k="note" data-id="${id}">${esc(t.note || '')}</textarea></div>
      <button class="btn primary block" style="margin-top:12px" data-act="payReview" data-k="approve" data-id="${id}">${icon('check')}Approve</button>
      <div class="btn-row" style="margin-top:8px"><button class="btn grow" data-act="payReview" data-k="correction" data-id="${id}">Request correction</button><button class="btn danger grow" data-act="payReview" data-k="reject" data-id="${id}">Reject</button></div></div>` : ''}
    ${D.earns.filter(e => e.submission_id === s.id).map(e => `<div style="margin-top:12px">${P.cancelBtn(e)}</div>`).join('')}
    ${head('Approval history')}<div class="card">${P.historyList(D.history.filter(h => h.submission_id === s.id))}</div>`;
}
inputs.payTyped = el => { (typed[el.dataset.id] || (typed[el.dataset.id] = {}))[el.dataset.k] = el.value; };
let reviewing = false;
actions.payReview = async el => {
  if (reviewing) return;
  const s = D.subs.find(x => x.id === el.dataset.id); const action = el.dataset.k;
  const amount = Number(document.getElementById('pAmt').value); const note = document.getElementById('pNote').value.trim();
  if (action === 'approve' && !(amount > 0)) return toast('Enter the amount to pay.', 'error');
  if (action !== 'approve' && !note) { document.getElementById('pNote').focus(); return toast('Write the reason first.', 'error'); }
  const text = action === 'approve' ? `Approve ${s.ref} and add ${money(amount)} to ${P.nameOf(s.staff_id)}'s earnings?` : `${action === 'reject' ? 'Reject' : 'Return'} ${s.ref}?`;
  if (!await confirmDialog(text, { confirmText: action === 'approve' ? 'Approve' : action === 'reject' ? 'Reject' : 'Return', danger: action === 'reject' })) return;
  reviewing = true; el.disabled = true;
  try { await P.rpc('pay_review', { p_id: s.id, p_action: action, p_amount: action === 'approve' ? amount : null, p_feedback: note || null }); delete typed[s.id]; toast('Done. The staff member has been notified.', 'ok'); await P.refresh(); await new Promise(r => setTimeout(r, 250)); go('#/payroll/approvals'); }
  catch (e) { toast(e.message, 'error', 5000); await P.refresh(); }
  reviewing = false;
};

// ---------------------------------------------------------------- payment centre
function payCentre() {
  const rows = P.staffList().map(p => ({ p, t: P.totals(p.id) })).sort(by(x => x.t.dueNow * 1e9 + x.t.outstanding, -1));
  return `${nav('pay')}<h3>Staff payment centre</h3><p class="small muted">Approval is not payment. Record a payment here after you have sent or handed over the money.</p>${listCard(rows.map(x => staffRow(x, true)), 'users', 'No staff yet')}`;
}
actions.payNow = async el => {
  if (!navigator.onLine) return toast('Connect to the internet to record a payment.', 'error');
  await P.refresh();
  const id = el.dataset.id; const t = P.totals(id);
  if (t.outstanding <= 0) return toast('Nothing is owed to this person.', 'info');
  const request = uuid();   // one id per payment form, so it can never be saved twice
  openForm({
    title: `Pay ${P.nameOf(id)}`, submitText: 'Confirm payment',
    values: { amount: t.dueNow || t.outstanding, method: 'bank', paid_on: todayStr() },
    top: `<div class="card" style="margin-bottom:12px">${P.moneyRow('Total approved', money(t.approved))}${P.moneyRow('Already paid', money(t.paid))}${P.moneyRow('Outstanding', money(t.outstanding), 'total')}
      <details><summary class="small">Jobs in this balance (${t.open.length})</summary>${[...t.open].sort(by(e => e.due_on)).map(e => P.moneyRow(`${esc(e.category_name)} <small class="muted">due ${fdate(e.due_on)}</small>`, money(P.openOf(e)))).join('')}</details></div>`,
    fields: [
      { name: 'amount', label: 'Amount you are paying (₦)', type: 'number', required: true, min: 1, inputmode: 'decimal' },
      { name: 'method', label: 'Payment method', type: 'select', required: true, options: [['bank', 'Bank transfer'], ['cash', 'Cash'], ['other', 'Other']] },
      { name: 'paid_on', label: 'Date paid', type: 'date', required: true },
      { name: 'txn', label: 'Transaction reference (if any)' },
      { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 },
    ],
    onSubmit: async v => {
      if (!(v.amount > 0) || v.amount > t.outstanding) throw new Error(`Enter an amount up to ${money(t.outstanding)}.`);
      if (!await confirmDialog(`Record ${money(v.amount)} paid to ${P.nameOf(id)}?\nBalance afterwards: ${money(t.outstanding - v.amount)}.`, { confirmText: 'Record payment' })) throw new Error('Not recorded.');
      let pay;
      try { pay = await P.rpc('pay_record_payment', { p_staff: id, p_amount: v.amount, p_method: v.method, p_txn: v.txn, p_notes: v.notes, p_paid_on: v.paid_on, p_request: request, p_expected: t.outstanding }); }
      catch (e) { await P.refresh(); throw e; }
      toast('Payment recorded', 'ok'); await P.refresh(); setTimeout(() => go('#/payroll/receipt/' + pay), 100);
    },
  });
};
function receipt(id) {
  const p = D.pays.find(x => x.id === id);
  if (!p) return `${nav('pay')}<div class="card">${emptyState('search-x', 'Payment not found')}</div>`;
  const parts = D.allocs.filter(a => a.payment_id === p.id).map(a => [D.earns.find(e => e.id === a.earning_id), a.amount]);
  return `<div class="card"><div class="row spread"><h3 style="margin:0">${money(p.amount)}</h3>${P.pill(p.status === 'paid' ? ['Paid', 'green'] : ['Reversed', 'red'])}</div>
    <dl class="kv" style="margin-top:10px"><dt>Paid to</dt><dd>${esc(P.nameOf(p.staff_id))}</dd><dt>Reference</dt><dd>${p.ref}</dd><dt>Date</dt><dd>${fdate(p.paid_on)}</dd><dt>Method</dt><dd>${P.methodName(p.method)}</dd><dt>Transaction ref</dt><dd>${esc(p.txn_ref || '—')}</dd><dt>Balance after</dt><dd>${money(p.balance_after)}</dd>${p.notes ? `<dt>Notes</dt><dd>${esc(p.notes)}</dd>` : ''}${p.reversed_reason ? `<dt>Reversed because</dt><dd>${esc(p.reversed_reason)}</dd>` : ''}</dl>
    ${parts.length ? `<div style="margin-top:10px">${parts.map(([e, a]) => P.moneyRow(esc(e?.category_name || 'Work'), money(a))).join('')}</div>` : ''}
    <button class="btn primary block" style="margin-top:12px" data-act="mpReceipt" data-id="${p.id}">${icon('download')}Download receipt</button>
    ${p.status === 'paid' ? `<button class="btn danger block" style="margin-top:8px" data-act="payReverse" data-id="${p.id}">Cancel this payment</button>` : ''}</div>`;
}
actions.payReverse = el => openForm({
  title: 'Cancel this payment', submitText: 'Cancel payment', danger: true,
  top: '<p class="small muted">Use this only if the record is wrong. It stays in history, and the amount goes back to outstanding.</p>',
  fields: [{ name: 'why', label: 'Reason', type: 'textarea', required: true }],
  onSubmit: async v => { await P.rpc('pay_reverse_payment', { p_payment: el.dataset.id, p_reason: v.why }); toast('Payment cancelled', 'ok'); await P.refresh(); },
});

// ---------------------------------------------------------------- staff profiles
function staffPage() {
  return `${nav('staff')}<h3>Payroll profiles</h3><p class="small muted">Every staff account has one. Create accounts under More, then Staff management.</p>${listCard(P.staffList().map(p => staffRow({ p, t: P.totals(p.id) })), 'users', 'No staff accounts yet')}`;
}
function profile(id) {
  const p = P.person(id);
  if (!p) return `${nav('staff')}<div class="card">${emptyState('user-x', 'Staff member not found')}</div>`;
  const t = P.totals(id); const prof = P.profileOf(id);
  const subs = D.subs.filter(s => s.staff_id === id); const pays = D.pays.filter(x => x.staff_id === id);
  const earns = D.earns.filter(e => e.staff_id === id).sort(by(e => e.created_at, -1));
  return `<div class="card"><div class="row">${person(p, true)}<div class="grow"><b>${esc(p.full_name || p.email)}</b><div class="small muted">${prof.staff_code}${p.is_active ? '' : ' · account not active'}</div></div>${P.pill(t.status)}</div>
    <dl class="kv" style="margin-top:10px"><dt>Phone</dt><dd>${esc(p.phone || '—')}</dd><dt>Responsibility</dt><dd>${esc(prof.role_title || '—')}</dd><dt>Paid</dt><dd>${P.FREQ[prof.frequency]} (${esc(P.paydayText(prof.frequency).replace(/^(Every|The)/, m => m.toLowerCase()))})</dd>${prof.requested_frequency ? `<dt>Asks for</dt><dd><b>${P.FREQ[prof.requested_frequency]}</b></dd>` : ''}<dt>Next payment</dt><dd>${t.dueNow > 0 ? 'Due now' : fdate(t.next)}</dd><dt>Approved jobs</dt><dd>${t.jobs}</dd></dl>
    ${P.moneyRow('Total approved', money(t.approved))}${P.moneyRow('Total paid', money(t.paid))}${P.moneyRow('Outstanding', money(t.outstanding), 'total')}
    <div class="btn-row" style="margin-top:10px">${t.outstanding > 0 ? `<button class="btn sm gold" data-act="payNow" data-id="${id}">${icon('banknote')}Pay</button>` : ''}<button class="btn sm" data-act="payProfile" data-id="${id}">${icon('pencil')}Payment settings</button><a class="btn sm" href="#/payroll/rates/${id}">${icon('tag')}Rates</a><button class="btn sm" data-act="payAdjust" data-id="${id}" data-k="bonus">${icon('plus')}Bonus</button><button class="btn sm" data-act="payAdjust" data-id="${id}" data-k="deduction">${icon('minus')}Deduction</button><button class="btn sm" data-act="payStatement" data-id="${id}">${icon('printer')}Statement</button></div></div>
    ${head('Work history')}${listCard(subs.map(subRow), 'scissors', 'No work submitted yet')}
    ${earns.length ? head('Earnings, bonuses and deductions') + `<div class="card">${earns.map(e => `${P.moneyRow(`${esc(e.description)} <small class="muted">${fdate(e.earned_on)} · ${P.earnState(e)[0]}</small>`, money(e.amount))}<div style="text-align:right;margin-bottom:8px">${P.cancelBtn(e)}</div>`).join('')}</div>` : ''}
    ${head('Payment history')}${listCard(pays.map(x => `<a class="item" href="#/payroll/receipt/${x.id}"><div class="grow"><div class="t">${money(x.amount)}</div><div class="s">${fdate(x.paid_on)} · ${P.methodName(x.method)} · ${x.ref}</div></div>${P.pill(x.status === 'paid' ? ['Paid', 'green'] : ['Reversed', 'red'])}</a>`), 'banknote', 'No payments yet')}
    ${head('Record of actions')}<div class="card">${P.historyList(D.history.filter(h => h.staff_id === id).slice(0, 30))}</div>`;
}
actions.payStatement = el => P.statementPdf(el.dataset.id);
actions.payProfile = el => {
  const id = el.dataset.id; const prof = P.profileOf(id);
  openForm({
    title: 'Payment settings', values: { role_title: prof.role_title || '', frequency: prof.requested_frequency || prof.frequency },
    fields: [{ name: 'role_title', label: 'Work category or responsibility', placeholder: 'e.g. Tailor, Beadwork' }, { name: 'frequency', label: 'Payment frequency', type: 'select', required: true, options: Object.entries(P.FREQ) }],
    onSubmit: async v => { await P.rpc('pay_set_profile', { p_staff: id, p_role_title: v.role_title, p_frequency: v.frequency }); toast('Saved', 'ok'); await P.refresh(); },
  });
};
actions.payAdjust = el => {
  const id = el.dataset.id; const kind = el.dataset.k; const request = uuid();
  openForm({
    title: `${kind === 'bonus' ? 'Bonus for' : 'Deduction from'} ${P.nameOf(id)}`, submitText: kind === 'bonus' ? 'Add bonus' : 'Record deduction',
    fields: [{ name: 'amount', label: 'Amount (₦)', type: 'number', required: true, min: 1, inputmode: 'decimal' }, { name: 'why', label: 'Explanation (the staff member sees this)', type: 'textarea', required: true }],
    onSubmit: async v => { await P.rpc('pay_adjust', { p_staff: id, p_kind: kind, p_amount: v.amount, p_reason: v.why, p_request: request }); toast('Saved', 'ok'); await P.refresh(); },
  });
};

// ---------------------------------------------------------------- categories and rates
const rateTyped = {};
function rates(staffId) {
  const cats = D.cats.filter(c => c.active).sort(by(c => c.grp));
  const groups = Object.entries(groupBy(cats, c => c.grp));
  return `${nav('rates')}<h3>Work types and rates</h3><div class="field"><label for="rStaff">Rates for</label><select id="rStaff" data-change="payRateStaff"><option value="">Choose a staff member…</option>${P.staffList().map(p => opt(p.id, p.full_name || p.email, staffId)).join('')}</select></div>
    <button class="btn block" style="margin:12px 0" data-act="payCat">${icon('plus')}Add a work type</button>
    ${groups.map(([g, list]) => `${head(esc(g))}<div class="card">${list.map(c => `<div class="rate-row"><button class="link-btn grow" data-act="payCat" data-id="${c.id}">${esc(c.name)} ${icon('pencil')}</button>${staffId ? `<input type="number" inputmode="decimal" min="0" placeholder="₦ rate" aria-label="Rate for ${esc(c.name)}" data-input="payRate" data-id="${c.id}" data-s="${staffId}" value="${esc(rateTyped[staffId + c.id] ?? P.rateOf(staffId, c.id) ?? '')}">` : ''}</div>`).join('')}</div>`).join('')}
    ${staffId ? `<button class="btn primary block savebar" data-act="payRateSave" data-id="${staffId}">Save ${esc(P.nameOf(staffId))}'s rates</button>` : '<p class="small muted">Choose a staff member to set what they earn for each work type.</p>'}`;
}
inputs.payRateStaff = el => go('#/payroll/rates' + (el.value ? '/' + el.value : ''));
inputs.payRate = el => { rateTyped[el.dataset.s + el.dataset.id] = el.value; };
actions.payRateSave = async el => {
  const id = el.dataset.id; const save = [], drop = [];
  for (const c of D.cats.filter(c => c.active)) {
    const v = rateTyped[id + c.id]; if (v === undefined) continue;
    const old = P.rateOf(id, c.id);
    if (v === '' || Number(v) === 0) { if (old) drop.push(c.id); } else if (Number(v) < 0) return toast('Rates cannot be negative.', 'error'); else if (Number(v) !== Number(old)) save.push({ staff_id: id, category_id: c.id, rate: Number(v) });
  }
  if (!save.length && !drop.length) return toast('No changes to save.');
  el.disabled = true;
  try {
    if (save.length) { const { error } = await P.db().from('pay_rates').upsert(save, { onConflict: 'staff_id,category_id' }); if (error) throw error; }
    if (drop.length) { const { error } = await P.db().from('pay_rates').delete().eq('staff_id', id).in('category_id', drop); if (error) throw error; }
    Object.keys(rateTyped).forEach(k => { if (k.startsWith(id)) delete rateTyped[k]; });
    toast('Rates saved. Past approved jobs are unchanged.', 'ok'); await P.refresh();
  } catch (e) { console.error(e); toast('Could not save. Check your connection.', 'error'); el.disabled = false; }
};
actions.payCat = el => {
  const c = D.cats.find(x => x.id === el.dataset.id);
  openForm({
    title: c ? 'Edit work type' : 'Add work type', values: c || { grp: 'Tailoring' },
    fields: [{ name: 'name', label: 'Name', required: true }, { name: 'grp', label: 'Group', type: 'select', required: true, options: ['Tailoring', 'Specialised work', 'Support work', 'Other work'].map(x => [x, x]) }],
    bottom: c ? `<button type="button" class="btn sm danger" style="margin-top:12px" data-del>${icon('trash-2')}Delete this work type</button>` : '',
    onMount: m => m.el.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (!await confirmDialog(`Delete "${c.name}"? Past jobs keep their records.`, { danger: true, confirmText: 'Delete' })) return;
      try { await P.rpc('pay_delete_category', { p_id: c.id }); m.close(); toast('Deleted', 'ok'); await P.refresh(); } catch (e) { toast(e.message, 'error'); }
    }),
    onSubmit: async v => {
      const q = c ? P.db().from('pay_categories').update({ name: v.name, grp: v.grp }).eq('id', c.id) : P.db().from('pay_categories').insert({ name: v.name, grp: v.grp });
      const { error } = await q; if (error) throw new Error(/duplicate|unique/i.test(error.message) ? 'That work type already exists.' : 'Could not save. Check your connection.');
      await P.refresh();
    },
  });
};

// ---------------------------------------------------------------- reports and paydays
function reports() {
  const r = report();
  return `${nav('reports')}<h3>Payroll reports</h3>${filterBar()}${summaryCard(r)}
    <div class="btn-row" style="margin-top:10px"><button class="btn sm" data-act="payExport" data-k="pdf">${icon('file-text')}PDF</button><button class="btn sm" data-act="payExport" data-k="xlsx">${icon('file-spreadsheet')}Excel</button><button class="btn sm" data-act="payExport" data-k="csv">${icon('download')}CSV</button></div>
    ${head('Staff productivity')}<div class="card tscroll"><table class="table"><tr><th>Staff</th><th class="num">Jobs</th><th class="num">Approved</th><th class="num">Paid</th><th class="num">Owed</th></tr>${r.staffRows.map(x => `<tr><td><a href="#/payroll/staff/${x.id}">${esc(x.staff)}</a></td><td class="num">${x.jobs}</td><td class="num">${money(x.approved)}</td><td class="num">${money(x.paid)}</td><td class="num">${money(x.owed)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No records match.</td></tr>'}</table></div>
    <div class="section-head"><h3>Totals by period</h3></div><div class="chips">${[['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']].map(([k, l]) => `<button class="chip ${F.group === k ? 'on' : ''}" data-act="payGroup" data-k="${k}">${l}</button>`).join('')}</div>${periodTable(periods(r, F.group))}
    ${F.staff ? `<button class="btn block" style="margin-top:10px" data-act="payStatementF">${icon('printer')}${esc(P.nameOf(F.staff))}'s statement</button>` : '<p class="small muted">Choose one staff member above to print their statement.</p>'}`;
}
actions.payGroup = el => { F.group = el.dataset.k; actions.rerender(); };
actions.payStatementF = () => P.statementPdf(F.staff, F.from, F.to);
actions.payExport = el => {
  const r = report(); if (!r.rows.length && !r.payRows.length) return toast('No records to export.');
  if (el.dataset.k === 'csv') P.reportCsv(r.rows);
  else if (el.dataset.k === 'xlsx') P.reportXlsx(r.rows, r.staffRows, r.payRows);
  else P.reportPdf(subtitle(), r.summary, r.staffRows, r.rows);
};
function settings() {
  const c = D.config;
  return `${nav('settings')}<h3>Paydays</h3><div class="card"><dl class="kv"><dt>Daily staff</dt><dd>${P.paydayText('daily')}</dd><dt>Weekly staff</dt><dd>${P.paydayText('weekly')}</dd><dt>Monthly staff</dt><dd>${P.paydayText('monthly')}</dd></dl><button class="btn sm" style="margin-top:10px" data-act="payConfig">${icon('pencil')}Change</button></div>
    <p class="small muted">Changing a payday moves the due date of unpaid earnings only. Amounts never change. If a month is shorter than the chosen date, it uses the last day. Currently: weekly on ${P.DAY_LONG[c.weekly_day]}.</p>`;
}
actions.payConfig = () => openForm({
  title: 'Paydays', values: D.config,
  fields: [{ name: 'weekly_day', label: 'Weekly payment day', type: 'select', required: true, options: P.DAY_LONG.map((d, i) => [i, d]) },
    { name: 'monthly_day', label: 'Monthly payment date (1 to 31)', type: 'number', required: true, min: 1 },
    { name: 'daily_offset', label: 'Daily staff are paid', type: 'select', required: true, options: [[0, 'The day work is approved'], [1, 'The next day']] }],
  onSubmit: async v => {
    if (v.monthly_day > 31) throw new Error('Choose a date from 1 to 31.');
    await P.rpc('pay_set_config', { p_weekly: Number(v.weekly_day), p_monthly: Math.round(v.monthly_day), p_offset: Number(v.daily_offset) }); toast('Paydays saved', 'ok'); await P.refresh();
  },
});

// ---------------------------------------------------------------- routes
const render = ctx => P.view(() => {
  const [, page, id] = ctx.parts;
  if (page === 'approvals') return approvals();
  if (page === 'work') return assess(id);
  if (page === 'pay') return payCentre();
  if (page === 'receipt') return receipt(id);
  if (page === 'staff') return id ? profile(id) : staffPage();
  if (page === 'rates') return rates(id);
  if (page === 'reports') return reports();
  if (page === 'settings') return settings();
  return overview();
});
const mount = view => { P.keepFresh(); view.querySelectorAll('[data-photo]').forEach(el => P.showPhoto(el, el.dataset.photo)); };
const BACK = { work: '#/payroll/approvals', receipt: '#/payroll/pay', staff: '#/payroll/staff' };
export const routes = { payroll: { title: 'Payroll', nav: 'more', allow: () => S.isOwner(), render, mount, back: ctx => (ctx.parts[2] && BACK[ctx.parts[1]]) || (ctx.parts[1] ? '#/payroll' : '#/more') } };
