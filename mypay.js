// A staff member's own work submissions, earnings, payments and receipts.
import * as S from './store.js';
import { esc, money, fdate, todayStr, uuid, by, compressImage } from './util.js';
import { icon, actions, openForm, toast, emptyState } from './ui.js';
import * as P from './paydata.js';
import { person } from './photo.js';

const mine = () => S.state.me.id;
const subsMine = () => P.DATA.subs.filter(s => s.staff_id === mine());
const paysMine = () => P.DATA.pays.filter(p => p.staff_id === mine());
let filter = 'all';

const tabs = on => `<div class="tabs">${[['', 'Overview'], ['work', 'My work'], ['payments', 'Payments']].map(([k, l]) => `<button class="${on === k ? 'on' : ''}" data-act="mpTab" data-k="${k}">${l}</button>`).join('')}</div>`;
actions.mpTab = el => { location.hash = '#/mypay' + (el.dataset.k ? '/' + el.dataset.k : ''); };
const submitBtn = () => `<button class="btn primary block" data-act="mpSubmit">${icon('send')}Submit completed work</button>`;

const jobRow = s => `<a class="item" href="#/mypay/work/${s.id}"><div class="grow"><div class="t">${esc(s.category_name)}${s.quantity > 1 ? ` × ${s.quantity}` : ''}</div><div class="s">${esc(s.description)}<br>${fdate(s.submitted_at)}${s.feedback ? ` · CEO: ${esc(s.feedback)}` : ''}</div></div><div class="right">${s.approved_amount ? `<b>${money(s.approved_amount)}</b><br>` : ''}${P.pill(P.jobState(s))}</div></a>`;
const payRow = p => `<a class="item" href="#/mypay/receipt/${p.id}"><div class="grow"><div class="t">${money(p.amount)}</div><div class="s">${fdate(p.paid_on)} · ${P.methodName(p.method)}${p.txn_ref ? ` · ${esc(p.txn_ref)}` : ''}<br>${p.ref}</div></div>${P.pill(p.status === 'paid' ? ['Received', 'green'] : ['Reversed', 'red'])}</a>`;
const listCard = (rows, ic, title, sub) => `<div class="card"><div class="list">${rows.length ? rows.join('') : emptyState(ic, title, sub)}</div></div>`;

function overview() {
  const t = P.totals(mine()); const prof = P.profileOf(mine());
  const earns = P.DATA.earns.filter(e => e.staff_id === mine());
  const returned = subsMine().filter(s => s.status === 'correction');
  const todo = P.DATA.tasks.filter(x => x.staff_id === mine() && (x.status === 'assigned' || x.status === 'seen'));
  const expected = todo.length ? `<a class="alert" style="display:block;margin-top:12px" href="#/tasks"><b>${money(todo.reduce((a, x) => a + Number(x.amount), 0))} expected</b> from ${todo.length} task${todo.length > 1 ? 's' : ''}. Tap to see.</a>` : '';
  return `${tabs('')}<div class="card row" style="margin-bottom:12px">${person({ id: mine(), full_name: S.state.me.full_name, email: S.state.me.email }, true)}<div><b>${esc(S.state.me.full_name || S.state.me.email)}</b><div class="small muted">${prof.staff_code}</div></div></div>${submitBtn()}${expected}
    ${returned.length ? `<a class="alert" style="display:block;margin-top:12px" href="#/mypay/work/${returned[0].id}"><b>${returned.length} job${returned.length > 1 ? 's need' : ' needs'} correction.</b> Tap to fix and send again.</a>` : ''}
    <div class="stats" style="margin-top:12px">${P.stat(money(t.outstanding), 'Outstanding', 'hourglass', 'gold')}${P.stat(money(t.paid), 'Received', 'banknote')}${P.stat(money(t.approved), 'Total approved', 'badge-check')}${P.stat(t.pending, 'Pending work', 'clock')}${P.stat(t.jobs, 'Approved jobs', 'check-circle-2')}${P.stat(t.rejected, 'Rejected jobs', 'x-circle')}</div>
    <div class="section-head"><h3>My payment schedule</h3></div><div class="card"><dl class="kv"><dt>Paid</dt><dd>${P.FREQ[prof.frequency]}</dd><dt>Payday</dt><dd>${P.paydayText(prof.frequency)}</dd><dt>Next payment</dt><dd>${t.dueNow > 0 ? 'Due now' : fdate(t.next)}</dd><dt>Due now</dt><dd>${money(t.dueNow)}</dd><dt>Awaiting payday</dt><dd>${money(t.waiting)}</dd><dt>Status</dt><dd>${P.pill(t.status)}</dd></dl>
      ${prof.requested_frequency ? `<p class="small muted">You asked to be paid ${P.FREQ[prof.requested_frequency].toLowerCase()}. Waiting for the CEO.</p>` : ''}
      <button class="btn sm" style="margin-top:10px" data-act="mpFreq">${icon('calendar-clock')}Change my preference</button></div>
    <div class="section-head"><h3>My earnings</h3></div><div class="card">${earns.length ? `${earns.slice(0, 15).map(e => P.moneyRow(`${esc(e.kind === 'work' ? e.category_name : e.category_name + ': ' + e.description)}<small class="muted"> ${fdate(e.earned_on)}</small>`, money(e.amount))).join('')}${earns.length > 15 ? `<p class="small muted">Showing the latest 15. The statement has all of them.</p>` : ''}
      ${P.moneyRow('Total approved', money(t.approved))}${P.moneyRow('Amount paid', money(t.paid))}${P.moneyRow('Outstanding', money(t.outstanding), 'total')}
      <button class="btn sm" style="margin-top:10px" data-act="mpStatement">${icon('file-text')}Download my statement</button>` : '<p class="muted small">Earnings appear here when the CEO approves your work.</p>'}</div>`;
}

function work() {
  const opts = [['all', 'All'], ['pending', 'Pending'], ['approved', 'Approved'], ['correction', 'Correction'], ['rejected', 'Rejected']];
  const rows = subsMine().filter(s => filter === 'all' || s.status === filter);
  return `${tabs('work')}${submitBtn()}<div class="chips">${opts.map(([k, l]) => `<button class="chip ${filter === k ? 'on' : ''}" data-act="mpFilter" data-k="${k}">${l}</button>`).join('')}</div>${listCard(rows.map(jobRow), 'scissors', 'No work here yet', 'Submit a job when you finish it.')}`;
}

function one(id) {
  const s = subsMine().find(x => x.id === id);
  if (!s) return `${tabs('work')}<div class="card">${emptyState('search-x', 'Work not found')}</div>`;
  const e = P.DATA.earns.find(x => x.submission_id === s.id);
  return `<div class="card"><div class="row spread"><h3 style="margin:0">${esc(s.category_name)}</h3>${P.pill(P.jobState(s))}</div>
    <p>${esc(s.description)}</p><dl class="kv"><dt>Reference</dt><dd>${s.ref}</dd><dt>Quantity</dt><dd>${s.quantity}</dd><dt>Completed</dt><dd>${fdate(s.done_on)}</dd><dt>Submitted</dt><dd>${fdate(s.submitted_at)}</dd>${s.order_ref ? `<dt>Customer / order</dt><dd>${esc(s.order_ref)}</dd>` : ''}${s.notes ? `<dt>Notes</dt><dd>${esc(s.notes)}</dd>` : ''}${s.approved_amount ? `<dt>Approved amount</dt><dd><b>${money(s.approved_amount)}</b></dd>` : ''}${e ? `<dt>Still to be paid</dt><dd>${money(P.openOf(e))}</dd>` : ''}</dl>
    ${s.feedback ? `<div class="alert ${s.status === 'rejected' ? 'red' : ''}" style="margin-top:10px"><b>CEO:</b> ${esc(s.feedback)}</div>` : ''}
    ${s.photo_path ? `<div data-photo="${esc(s.photo_path)}" style="margin-top:10px" class="muted small">Loading photo…</div>` : ''}
    ${['correction', 'rejected'].includes(s.status) ? `<button class="btn primary block" style="margin-top:12px" data-act="mpSubmit" data-id="${s.id}">${icon('send')}Correct and send again</button>` : ''}</div>
    <div class="section-head"><h3>History</h3></div><div class="card">${P.historyList(P.DATA.history.filter(h => h.submission_id === s.id))}</div>`;
}

function receipt(id) {
  const p = paysMine().find(x => x.id === id);
  if (!p) return `${tabs('payments')}<div class="card">${emptyState('search-x', 'Payment not found')}</div>`;
  return `<div class="card"><div class="row spread"><h3 style="margin:0">${money(p.amount)}</h3>${P.pill(p.status === 'paid' ? ['Received', 'green'] : ['Reversed', 'red'])}</div>
    <dl class="kv" style="margin-top:10px"><dt>Reference</dt><dd>${p.ref}</dd><dt>Date</dt><dd>${fdate(p.paid_on)}</dd><dt>Method</dt><dd>${P.methodName(p.method)}</dd><dt>Transaction ref</dt><dd>${esc(p.txn_ref || '—')}</dd><dt>Balance after</dt><dd>${money(p.balance_after)}</dd>${p.notes ? `<dt>Notes</dt><dd>${esc(p.notes)}</dd>` : ''}${p.reversed_reason ? `<dt>Reversed because</dt><dd>${esc(p.reversed_reason)}</dd>` : ''}</dl>
    <button class="btn primary block" style="margin-top:12px" data-act="mpReceipt" data-id="${p.id}">${icon('download')}Download receipt</button></div>`;
}

const render = ctx => P.view(() => {
  if (ctx.parts[1] === 'work') return ctx.parts[2] ? one(ctx.parts[2]) : work();
  if (ctx.parts[1] === 'receipt') return receipt(ctx.parts[2]);
  if (ctx.parts[1] === 'payments') return `${tabs('payments')}${listCard(paysMine().map(payRow), 'banknote', 'No payments yet', 'Payments the CEO records appear here.')}`;
  return overview();
});
const mount = view => { P.keepFresh(); view.querySelectorAll('[data-photo]').forEach(el => P.showPhoto(el, el.dataset.photo)); };

actions.mpFilter = el => { filter = el.dataset.k; actions.rerender(); };
actions.mpStatement = () => P.statementPdf(mine());
actions.mpReceipt = el => P.receiptPdf(P.DATA.pays.find(p => p.id === el.dataset.id));

actions.mpSubmit = async el => {
  if (!navigator.onLine) return toast('Connect to the internet to submit work.', 'error');
  await P.load();
  const old = el.dataset.id ? subsMine().find(s => s.id === el.dataset.id) : null;
  const cats = P.DATA.cats.filter(c => c.active).sort(by(c => c.grp));
  if (!cats.length) return toast('No work categories yet. Ask the CEO to add them.', 'error');
  const client = uuid(); let uploaded = null;      // same id if the button is pressed again
  openForm({
    title: old ? 'Correct and send again' : 'Submit completed work', submitText: 'Submit work for approval',
    values: old ? { ...old } : { quantity: 1, done_on: todayStr() },
    fields: [
      { name: 'category_id', label: 'Work category', type: 'select', required: true, options: [['', 'Choose the type of work…'], ...cats.map(c => [c.id, `${c.name} (${c.grp})`])] },
      { name: 'description', label: 'Describe the work you did', type: 'textarea', required: true },
      { name: 'quantity', label: 'Quantity', type: 'number', required: true, min: 1, inputmode: 'numeric', half: true, full: false },
      { name: 'done_on', label: 'Date completed', type: 'date', required: true, half: true, full: false },
      { name: 'order_ref', label: 'Customer or order (if any)' },
      { type: 'html', html: `<div class="field full"><label for="f_photo">Photo of the work (optional)</label><input id="f_photo" name="photo" type="file" accept="image/*">${old?.photo_path ? '<small class="hint">Leave empty to keep the photo you sent before.</small>' : ''}</div>` },
      { name: 'notes', label: 'Extra notes', type: 'textarea', rows: 2 },
    ],
    onSubmit: async (v, form) => {
      const file = form.elements.photo.files[0];
      if (file && !uploaded) {
        const path = `${mine()}/${uuid()}.jpg`;
        const up = await P.db().storage.from('nojamus-work').upload(path, await compressImage(file, 1200, 0.8), { contentType: 'image/jpeg' });
        if (up.error) throw new Error('The photo did not upload. Check your connection and try again.');
        uploaded = path;
      }
      await P.rpc('pay_submit', { p_id: old?.id || null, p_client: client, p_category: v.category_id, p_description: v.description, p_order_ref: v.order_ref, p_quantity: Math.round(v.quantity), p_done_on: v.done_on, p_notes: v.notes, p_photo: uploaded });
      toast('Sent to the CEO for approval', 'ok'); await P.refresh();
    },
  });
};

actions.mpFreq = () => {
  const prof = P.profileOf(mine());
  openForm({
    title: 'Preferred payment frequency', submitText: 'Send to CEO', values: { frequency: prof.requested_frequency || prof.frequency },
    top: '<p class="small muted">The CEO approves any change. Money you have already earned stays on your account.</p>',
    fields: [{ name: 'frequency', label: 'I would like to be paid', type: 'select', required: true, options: Object.entries(P.FREQ) }],
    onSubmit: async v => { await P.rpc('pay_request_frequency', { p_frequency: v.frequency }); toast('Saved', 'ok'); await P.refresh(); },
  });
};

export const routes = { mypay: { title: 'My Earnings', nav: 'more', allow: () => !S.isOwner(), render, mount, back: ctx => (ctx.parts[2] ? `#/mypay/${ctx.parts[1] === 'receipt' ? 'payments' : 'work'}` : '#/home') } };
