// Trainee register: fees, receipts and daily attendance (online only, read straight from Supabase).
import * as S from './store.js';
import * as D from './domain.js';
import { esc, money, fdate, todayStr, uuid, waLink, newReceiptNo, downloadBlob, sum } from './util.js';
import { icon, actions, inputs, toast, badge, emptyState, confirmDialog, openForm, avatar, go } from './ui.js';
import { listStore } from './webteam.js';
import { loadJsPdf } from './payments.js';

const STATE = [['active', 'Training'], ['completed', 'Completed'], ['stopped', 'Stopped']];
const TONE = { active: 'gold', completed: 'green', stopped: 'dark' };
const MARKS = [['present', 'Present'], ['late', 'Late'], ['absent', 'Absent']];
export const trainees = listStore('trainees', [['created_at', false]]);
const pays = listStore('trainee_payments', [['paid_on', false]]);
const marks = listStore('trainee_attendance', [['day', false]]);
let tab = 'active';
const loadAll = () => { trainees.load(); if (S.canFinance()) pays.load(); else pays.loaded = true; marks.load(); };
const paysOf = id => pays.rows.filter(p => p.trainee_id === id);
const paidOf = id => sum(paysOf(id), p => p.amount);
const markOf = (id, day) => marks.rows.find(m => m.trainee_id === id && m.day === day)?.status;
const db = () => S.getClient();

const markButtons = t => `<div class="btn-row">${MARKS.map(([k, l]) => `<button class="btn sm ${markOf(t.id, todayStr()) === k ? 'primary' : ''}" data-act="trMark" data-id="${t.id}" data-k="${k}" aria-pressed="${markOf(t.id, todayStr()) === k}">${l}</button>`).join('')}</div>`;

function renderList() {
  const shown = trainees.rows.filter(t => t.status === tab);
  return `<div class="tabs">${STATE.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-act="trTab" data-k="${k}">${l} (${trainees.rows.filter(t => t.status === k).length})</button>`).join('')}</div>
    <button class="btn primary block" data-act="trAdd" style="margin-bottom:12px">${icon('user-plus')}Add trainee</button>
    ${tab === 'active' && shown.length ? `<p class="small muted">Mark today's attendance, ${fdate(todayStr())}.</p>` : ''}
    ${shown.length ? shown.map(t => `<div class="card" style="margin-bottom:10px"><a class="row spread" href="#/trainees/${t.id}" style="text-decoration:none;color:inherit"><div class="row">${avatar(t.full_name)}<div><b>${esc(t.full_name)}</b><div class="small muted">${t.duration_months} months, from ${fdate(t.start_date)}</div></div></div>${S.canFinance() ? `<div class="small ${t.fee - paidOf(t.id) > 0 ? 'down' : 'up'}">${t.fee - paidOf(t.id) > 0 ? money(t.fee - paidOf(t.id)) + ' owing' : 'Paid'}</div>` : ''}</a>
      ${t.status === 'active' ? `<div style="margin-top:8px">${markButtons(t)}</div>` : ''}</div>`).join('') : `<div class="card">${emptyState('graduation-cap', 'No trainees here', 'Add one, or open Training applications and tap "Make trainee".')}</div>`}`;
}

function renderOne(t) {
  const list = paysOf(t.id); const mine = marks.rows.filter(m => m.trainee_id === t.id);
  const count = k => mine.filter(m => m.status === k).length;
  const bal = Math.max(0, t.fee - paidOf(t.id));
  return `<div class="card"><div class="row spread"><h3 style="margin:0">${esc(t.full_name)}</h3>${badge(STATE.find(s => s[0] === t.status)[1], TONE[t.status])}</div>
    <dl class="kv" style="margin-top:8px"><dt>Phone</dt><dd>${esc(t.phone || '—')}</dd><dt>Duration</dt><dd>${t.duration_months} months</dd><dt>Started</dt><dd>${fdate(t.start_date)}</dd></dl>
    <div class="btn-row" style="margin-top:10px">${t.phone ? `<a class="btn sm" href="tel:${esc(t.phone.replace(/[^\d+]/g, ''))}">${icon('phone')}Call</a><a class="btn sm" target="_blank" rel="noopener" href="${esc(waLink(t.phone))}">${icon('message-circle')}WhatsApp</a>` : ''}
      <button class="btn sm" data-act="trEdit" data-id="${t.id}">${icon('pencil')}Edit</button>${S.can('delete_records') ? `<button class="btn sm ghost" data-act="trDelete" data-id="${t.id}">${icon('trash-2')}Delete</button>` : ''}</div></div>
    <div class="section-head"><h3>Attendance</h3></div><div class="card">${t.status === 'active' ? `<p class="small muted" style="margin-top:0">Today</p>${markButtons(t)}` : ''}
      <p class="small">Present ${count('present')}, late ${count('late')}, absent ${count('absent')}</p>
      ${mine.slice(0, 10).map(m => `<div class="money-row"><span>${fdate(m.day)}</span><b>${MARKS.find(x => x[0] === m.status)[1]}</b></div>`).join('')}</div>
    ${S.canFinance() ? `<div class="section-head"><h3>Fees</h3>${S.can('record_payments') ? `<button class="link-btn" data-act="trPay" data-id="${t.id}">+ Record payment</button>` : ''}</div><div class="card">
      <div class="money-row"><span>Agreed fee</span><b>${money(t.fee)}</b></div><div class="money-row"><span>Paid</span><b>${money(paidOf(t.id))}</b></div><div class="money-row total"><span>Balance</span><b class="${bal ? 'down' : 'up'}">${money(bal)}</b></div>
      ${list.map(p => `<div class="row spread" style="margin-top:10px"><div><b>${money(p.amount)}</b><div class="small muted">${fdate(p.paid_on)}, ${esc(p.receipt_no)}</div></div><div class="btn-row"><button class="btn sm" data-act="trReceipt" data-id="${p.id}">${icon('share-2')}Receipt</button>${S.can('delete_records') ? `<button class="btn sm ghost" data-act="trPayDelete" data-id="${p.id}" aria-label="Delete payment">${icon('trash-2')}</button>` : ''}</div></div>`).join('')}</div>` : ''}`;
}

function render(ctx) {
  return trainees.view(() => {
    if (!ctx.id) return renderList();
    const t = trainees.rows.find(x => x.id === ctx.id);
    return t ? renderOne(t) : `<div class="card">${emptyState('user-x', 'Trainee not found')}</div>`;
  });
}

const fail = 'Could not save. Check your connection.';
actions.trTab = el => { tab = el.dataset.k; actions.rerender(); };
actions.trMark = async el => {
  const row = { trainee_id: el.dataset.id, day: todayStr(), status: el.dataset.k };
  const { error } = await db().from('trainee_attendance').upsert(row, { onConflict: 'trainee_id,day' });
  if (error) return toast(fail, 'error');
  await marks.load();
};

function traineeForm(t) {
  openForm({
    title: t ? 'Edit trainee' : 'Add trainee', submitText: 'Save',
    values: t || { duration_months: '3', fee: 30000, start_date: todayStr(), status: 'active' },
    fields: [
      { name: 'full_name', label: 'Full name', required: true },
      { name: 'phone', label: 'Phone (optional)', type: 'tel' },
      { name: 'duration_months', label: 'Duration', type: 'select', required: true, options: [['3', '3 months'], ['6', '6 months'], ['8', '8 months']] },
      { name: 'fee', label: 'Agreed fee (₦)', type: 'number', min: 0, required: true },
      { name: 'start_date', label: 'Start date', type: 'date', required: true },
      { name: 'status', label: 'Status', type: 'select', required: true, options: STATE },
    ],
    onSubmit: async v => {
      if (v.full_name.trim().length < 2) throw new Error('Enter the full name.');
      const row = { full_name: v.full_name.trim(), phone: v.phone || null, duration_months: Number(v.duration_months), fee: Number(v.fee), start_date: v.start_date, status: v.status };
      const { error } = t ? await db().from('trainees').update(row).eq('id', t.id) : await db().from('trainees').insert(row);
      if (error) throw new Error(fail);
      toast('Saved', 'ok'); trainees.load();
    },
  });
}
actions.trAdd = () => traineeForm(null);
actions.trEdit = el => { const t = trainees.rows.find(x => x.id === el.dataset.id); if (t) traineeForm({ ...t, duration_months: String(t.duration_months) }); };
actions.trDelete = async el => {
  const t = trainees.rows.find(x => x.id === el.dataset.id); if (!t) return;
  if (!await confirmDialog(`Delete ${t.full_name}? Their attendance and fee payments are deleted too. This cannot be undone.`, { confirmText: 'Delete', danger: true })) return;
  const { error } = await db().from('trainees').delete().eq('id', t.id);
  if (error) return toast('Could not delete. Check your connection.', 'error');
  toast('Deleted', 'ok'); go('#/trainees'); loadAll();
};

actions.trPay = el => {
  const t = trainees.rows.find(x => x.id === el.dataset.id); if (!t) return;
  openForm({
    title: 'Training fee payment', submitText: 'Save payment',
    values: { amount: Math.max(0, t.fee - paidOf(t.id)) || '', paid_on: todayStr(), method: 'cash' },
    fields: [
      { name: 'amount', label: 'Amount (₦)', type: 'number', min: 1, required: true },
      { name: 'paid_on', label: 'Date', type: 'date', required: true },
      { name: 'method', label: 'Method', type: 'select', options: D.PAY_METHODS, required: true },
    ],
    onSubmit: async v => {
      if (!(v.amount > 0)) throw new Error('Enter an amount greater than zero.');
      const { error } = await db().from('trainee_payments').insert({ id: uuid(), trainee_id: t.id, receipt_no: newReceiptNo(), amount: v.amount, paid_on: v.paid_on, method: v.method });
      if (error) throw new Error(fail);
      toast('Payment recorded', 'ok'); pays.load();
    },
  });
};
actions.trPayDelete = async el => {
  if (!await confirmDialog('Delete this payment? The balance will go back up.', { confirmText: 'Delete', danger: true })) return;
  const { error } = await db().from('trainee_payments').delete().eq('id', el.dataset.id);
  if (error) return toast('Could not delete.', 'error');
  pays.load();
};
actions.trReceipt = async el => {
  const p = pays.rows.find(x => x.id === el.dataset.id); const t = p && trainees.rows.find(x => x.id === p.trainee_id); if (!t) return;
  const b = S.business();
  try {
    const J = await loadJsPdf(); const doc = new J({ unit: 'mm', format: 'a5' }); let y = 18;
    const n = v => `NGN ${Number(v).toLocaleString('en-NG')}`;
    const line = (l, r, bold) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.text(l, 14, y); doc.text(String(r), 134, y, { align: 'right' }); y += 7; };
    doc.setFont('times', 'bold'); doc.setFontSize(16); doc.text(b.name, 74, y, { align: 'center' }); y += 8;
    doc.setFontSize(11); doc.text('Training fee receipt', 74, y, { align: 'center' }); y += 11; doc.setFontSize(10);
    line('Receipt no.', p.receipt_no, true); line('Date', fdate(p.paid_on)); line('Trainee', t.full_name); line('Course', `${t.duration_months} months`); y += 2;
    line('Amount paid', n(p.amount), true); line('Method', D.PAY_METHODS.find(m => m[0] === p.method)?.[1] || p.method); y += 2;
    line('Agreed fee', n(t.fee)); line('Total paid to date', n(paidOf(t.id))); line('Balance', n(Math.max(0, t.fee - paidOf(t.id))), true);
    const blob = doc.output('blob'); const file = new File([blob], `${p.receipt_no}.pdf`, { type: 'application/pdf' });
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `Receipt ${p.receipt_no}` }); else downloadBlob(`${p.receipt_no}.pdf`, blob);
  } catch (e) { if (e.name !== 'AbortError') toast(e.message, 'error', 5000); }
};

// Turns an application into a trainee, carrying over what was already paid.
export async function makeTrainee(a) {
  const { data, error } = await db().from('trainees').insert({ application_id: a.id, full_name: a.full_name, phone: a.phone, duration_months: a.duration_months || 3, fee: a.fee ?? 30000 }).select('id').single();
  if (error) throw new Error(error.code === '23505' ? 'They are already in the trainee register.' : fail);
  let note = 'Added to the trainee register';
  if (a.amount_paid > 0) {
    const r = await db().from('trainee_payments').insert({ trainee_id: data.id, receipt_no: newReceiptNo(), amount: a.amount_paid });
    if (r.error) note = 'Added, but record their earlier payment again under Fees';
  }
  await db().from('training_applications').update({ status: 'accepted' }).eq('id', a.id);
  toast(note, 'ok'); loadAll(); go('#/trainees/' + data.id);
}

export const routes = {
  trainees: { title: c => c.id ? 'Trainee' : 'Trainees', nav: 'more', allow: () => S.can('manage_appointments'), render, mount: () => { if (!trainees.loaded) loadAll(); }, back: c => c.id ? '#/trainees' : '#/more' },
};
void inputs;
