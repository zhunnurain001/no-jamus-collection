// Payroll data, calculations, receipts and exports. Online only: the database is the single source of truth.
import * as S from './store.js';
import { esc, money, fdate, fdatetime, todayStr, addDays, parseD, sum, by, toCSV, downloadText, downloadBlob, DAYS } from './util.js';
import { actions, icon, toast, badge, openForm } from './ui.js';
import { loadJsPdf } from './payments.js';

export const db = () => S.getClient();
export const DATA = { config: { weekly_day: 6, monthly_day: 28, daily_offset: 0 }, people: [], profiles: [], cats: [], rates: [], subs: [], earns: [], pays: [], allocs: [], history: [], tasks: [], tasksMissing: false };
const st = { loaded: false, err: '', at: 0, busy: null, who: '' };

async function all(table, order, asc = false) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    let q = db().from(table).select('*').order(order, { ascending: asc });
    const { data, error } = await q.range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}
const redraw = () => { const y = window.scrollY; actions.rerender(); window.scrollTo(0, y); };

export function load() {
  if (st.busy) return st.busy;
  const who = S.state.me?.id;
  st.busy = (async () => {
    try {
      const [config, people, profiles, cats, rates, subs, earns, pays, allocs, history] = await Promise.all([
        all('pay_config', 'id'), all('profiles', 'created_at', true), all('pay_profiles', 'staff_code', true), all('pay_categories', 'created_at', true), all('pay_rates', 'staff_id'),
        all('pay_submissions', 'created_at'), all('pay_earnings', 'created_at'), all('pay_payments', 'created_at'), all('pay_allocations', 'id'), all('pay_history', 'id')]);
      // Loaded on its own so payroll still works before supabase/tasks.sql has been run.
      const tk = await db().from('pay_tasks').select('*').order('created_at', { ascending: false });
      if (tk.error && !/pay_tasks/.test(tk.error.message || '')) throw tk.error;
      if (who !== S.state.me?.id) return;
      DATA.tasks = tk.data || []; DATA.tasksMissing = !!tk.error;
      Object.assign(DATA, { config: config[0] || DATA.config, people, profiles, cats, rates, subs, earns, pays, allocs, history });
      st.loaded = true; st.err = '';
    } catch (e) {
      console.error(e);
      st.err = S.isNetworkError(e) ? 'You are offline. Payroll needs an internet connection.' : 'Could not load payroll. ' + (e.message || '');
    }
    st.at = Date.now(); st.who = who; st.busy = null;
    if (/^#\/(payroll|mypay|tasks)/.test(location.hash)) redraw();
  })();
  return st.busy;
}
// Refresh when a payroll screen is opened, and every 30 seconds while it stays open.
export function keepFresh() {
  if (st.who !== S.state.me?.id) { st.loaded = false; Object.assign(DATA, { people: [], profiles: [], subs: [], earns: [], pays: [], allocs: [], history: [], rates: [], tasks: [] }); }
  if (Date.now() - st.at > 15000 || st.who !== S.state.me?.id) load();
}
setInterval(() => { if (/^#\/(payroll|mypay|tasks)/.test(location.hash) && !document.hidden && navigator.onLine && !document.querySelector('.modal-wrap') && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) load(); }, 30000);
export const view = body => !st.loaded
  ? (st.err ? `<div class="alert red">${esc(st.err)}</div><button class="btn sm" data-act="payReload">${icon('refresh-cw')}Try again</button>` : '<div class="card muted">Loading payroll…</div>')
  : `${st.err ? `<div class="alert red" style="margin-bottom:10px">${esc(st.err)}</div>` : ''}${body()}<p style="text-align:center"><button class="btn sm ghost" data-act="payReload">${icon('refresh-cw')}Refresh</button></p>`;
actions.payReload = () => { st.err = ''; load(); };

// Calls a database action and shows its message if it refuses.
export async function rpc(name, args) {
  if (!navigator.onLine) throw new Error('Connect to the internet first.');
  const { data, error } = await db().rpc(name, args);
  if (error) throw new Error(S.isNetworkError(error) ? 'No internet connection. Check, then try again.' : error.message);
  return data;
}
export const refresh = async () => { st.busy && await st.busy; await load(); };

// ---------------------------------------------------------------- calculations
export const person = id => DATA.people.find(p => p.id === id);
export const nameOf = id => person(id)?.full_name || person(id)?.email || 'Staff';
export const staffList = () => DATA.people.filter(p => p.role === 'staff').sort(by(p => (p.full_name || '').toLowerCase()));
export const profileOf = id => DATA.profiles.find(p => p.staff_id === id) || { frequency: 'weekly', staff_code: '' };
export const rateOf = (staff, cat) => DATA.rates.find(r => r.staff_id === staff && r.category_id === cat)?.rate;
export const settledOf = e => sum(DATA.allocs.filter(a => a.earning_id === e.id), a => a.amount);
export const openOf = e => (Number(e.amount) > 0 ? Math.round((e.amount - settledOf(e)) * 100) / 100 : 0);
export const FREQ = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
export const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ord = n => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
export const paydayText = f => f === 'daily' ? (DATA.config.daily_offset ? 'The day after approval' : 'The day of approval') : f === 'weekly' ? `Every ${DAY_LONG[DATA.config.weekly_day]}` : `The ${ord(DATA.config.monthly_day)} of each month`;

export function nextPayday(freq, from = todayStr()) {
  const c = DATA.config;
  if (freq === 'daily') return addDays(from, c.daily_offset);
  if (freq === 'weekly') return addDays(from, (c.weekly_day - parseD(from).getDay() + 7) % 7);
  const d = parseD(from);
  const at = (y, m) => new Date(y, m, Math.min(c.monthly_day, new Date(y, m + 1, 0).getDate()));
  let x = at(d.getFullYear(), d.getMonth()); if (x < d) x = at(d.getFullYear(), d.getMonth() + 1);
  return todayStr(x);
}

export function totals(id) {
  const earns = DATA.earns.filter(e => e.staff_id === id); const pays = DATA.pays.filter(p => p.staff_id === id && p.status === 'paid');
  const approved = sum(earns, e => e.amount); const paid = sum(pays, p => p.amount); const outstanding = Math.round((approved - paid) * 100) / 100;
  const open = earns.filter(e => openOf(e) > 0); const today = todayStr();
  const dueNow = sum(open.filter(e => e.due_on <= today), openOf);
  const subs = DATA.subs.filter(s => s.staff_id === id); const n = k => subs.filter(s => s.status === k).length;
  const next = dueNow > 0 ? today : open.map(e => e.due_on).sort()[0] || nextPayday(profileOf(id).frequency);
  const status = !approved && !paid ? ['Nothing yet', 'grey'] : outstanding <= 0 ? ['Fully paid', 'green'] : dueNow > 0 ? ['Due now', 'red'] : paid > 0 ? ['Partially paid', 'amber'] : ['Awaiting payday', 'blue'];
  return { approved, paid, outstanding, dueNow, waiting: Math.round((outstanding - dueNow) * 100) / 100, next, status, open, pending: n('pending'), jobs: n('approved'), rejected: n('rejected'), correction: n('correction') };
}

export function jobState(s) {
  if (s.status === 'pending') return ['Pending approval', 'amber'];
  if (s.status === 'rejected') return ['Rejected', 'red'];
  if (s.status === 'correction') return ['Correction required', 'purple'];
  return earnState(DATA.earns.find(e => e.submission_id === s.id));
}
export function earnState(e) {
  if (!e) return ['Approved', 'blue'];
  if (e.kind === 'deduction') return ['Deducted', 'grey'];
  const open = openOf(e);
  return open <= 0 ? ['Paid', 'green'] : open < e.amount ? ['Partially paid', 'gold'] : ['Approved', 'blue'];
}
export const pill = ([t, tone]) => badge(t, tone);

// ---------------------------------------------------------------- shared screen pieces
export const stat = (n, l, ic, cls = '') => `<div class="stat ${cls}">${icon(ic)}<div class="n">${n}</div><div class="l">${l}</div></div>`;
export const moneyRow = (l, v, cls = '') => `<div class="money-row ${cls}"><span>${l}</span><b>${v}</b></div>`;
export async function showPhoto(el, path) {
  const { data, error } = await db().storage.from('nojamus-work').createSignedUrl(path, 600);
  if (error || !data) { el.textContent = 'Photo could not load.'; return; }
  el.innerHTML = `<a href="${esc(data.signedUrl)}" target="_blank" rel="noopener"><img src="${esc(data.signedUrl)}" alt="Photo of the completed work" class="work-photo"></a>`;
}
export const cancelBtn = e => `<button class="btn sm danger" data-act="payCancelEarn" data-id="${e.id}">${e.kind === 'work' ? 'Cancel this work' : 'Cancel'}</button>`;
actions.payCancelEarn = el => openForm({
  title: 'Cancel this', submitText: 'Yes, cancel it', danger: true,
  top: '<p class="small muted">The money is removed from the staff member\'s earnings and they are told why. If it is already paid, cancel that payment first.</p>',
  fields: [{ name: 'why', label: 'Reason (the staff member sees this)', type: 'textarea', required: true }],
  onSubmit: async v => { await rpc('pay_cancel_earning', { p_earning: el.dataset.id, p_reason: v.why }); toast('Cancelled', 'ok'); await refresh(); },
});
export const historyList = rows => rows.length ? `<div class="tl">${rows.map(h => `<div><b style="text-transform:capitalize">${esc(h.action)}</b><div class="small">${esc(h.detail || '')}</div><div class="small muted">${esc(h.actor_name || '')}, ${fdatetime(h.at)}</div></div>`).join('')}</div>` : '<p class="muted small">Nothing yet.</p>';

// ---------------------------------------------------------------- documents
const ngn = n => `NGN ${Number(n || 0).toLocaleString('en-NG')}`;
const METHOD = { bank: 'Bank transfer', cash: 'Cash', other: 'Other' };
export const methodName = m => METHOD[m] || m;

async function pdf(title, subtitle) {
  const J = await loadJsPdf(); const doc = new J({ unit: 'mm', format: 'a4' }); let y = 18;
  doc.setFont('times', 'bold'); doc.setFontSize(18); doc.text('NO JAMUS COLLECTION', 105, y, { align: 'center' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); y += 5; doc.text('We Sew Elegance, We Sew Confidence.', 105, y, { align: 'center' });
  y += 10; doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text(title, 14, y);
  if (subtitle) { doc.setFont('helvetica', 'normal'); doc.setFontSize(9); y += 5; doc.text(String(subtitle), 14, y); }
  y += 8; doc.setFontSize(10);
  const page = h => { if (y + h > 285) { doc.addPage(); y = 18; } };
  return {
    doc,
    pair(l, r, bold) { page(7); doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.text(String(l), 14, y); doc.text(String(r), 196, y, { align: 'right' }); y += 6.5; },
    table(cols, rows) {
      const draw = (cells, bold) => {
        doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(8.5);
        let x = 14; const lines = cells.map((c, i) => doc.splitTextToSize(String(c ?? ''), cols[i][1] - 2)); const h = Math.max(...lines.map(l => l.length)) * 4 + 2;
        page(h); lines.forEach((l, i) => { const [, w, right] = cols[i]; doc.text(l, right ? x + w - 2 : x, y, right ? { align: 'right' } : undefined); x += w; }); y += h;
      };
      draw(cols.map(c => c[0]), true); doc.line(14, y - 3, 196, y - 3); rows.forEach(r => draw(r)); doc.setFontSize(10);
    },
    gap(n = 5) { y += n; },
  };
}
const deliver = async (p, name) => {
  const blob = p.doc.output('blob'); const file = new File([blob], name, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  downloadBlob(name, blob);
};

export async function receiptPdf(pay) {
  try {
    const p = await pdf('Staff payment receipt', pay.status === 'reversed' ? 'REVERSED: ' + pay.reversed_reason : 'Payment record');
    p.pair('Reference', pay.ref, true); p.pair('Date', fdate(pay.paid_on)); p.pair('Staff', nameOf(pay.staff_id)); p.pair('Staff ID', profileOf(pay.staff_id).staff_code);
    p.pair('Method', methodName(pay.method)); if (pay.txn_ref) p.pair('Transaction reference', pay.txn_ref); if (pay.notes) p.pair('Notes', pay.notes);
    p.gap(); p.pair('Amount paid', ngn(pay.amount), true); p.pair('Balance after this payment', ngn(pay.balance_after));
    await deliver(p, `${pay.ref}.pdf`);
  } catch (e) { toast(e.message, 'error'); }
}

export async function statementPdf(id, from = '', to = '') {
  try {
    const t = totals(id); const inRange = d => (!from || d >= from) && (!to || d <= to);
    const p = await pdf('Payroll statement', `${nameOf(id)} (${profileOf(id).staff_code})  |  ${from || to ? `${from ? fdate(from) : 'Start'} to ${to ? fdate(to) : fdate(todayStr())}` : 'All records'}  |  Printed ${fdate(todayStr())}`);
    const earns = DATA.earns.filter(e => e.staff_id === id && inRange(e.earned_on)).sort(by(e => e.created_at));
    const pays = DATA.pays.filter(x => x.staff_id === id && inRange(x.paid_on)).sort(by(x => x.created_at));
    p.table([['Date', 26], ['Work', 100], ['Status', 28], ['Amount', 28, true]], earns.map(e => [fdate(e.earned_on), `${e.category_name || ''}: ${e.description}`, earnState(e)[0], ngn(e.amount)]));
    p.gap(); p.table([['Date', 26], ['Payment', 100], ['Method', 28], ['Amount', 28, true]], pays.map(x => [fdate(x.paid_on), `${x.ref}${x.txn_ref ? ' / ' + x.txn_ref : ''}${x.status === 'reversed' ? ' (reversed)' : ''}`, methodName(x.method), ngn(x.amount)]));
    p.gap(); p.pair('Total approved earnings (all time)', ngn(t.approved)); p.pair('Total paid (all time)', ngn(t.paid)); p.pair('Outstanding balance', ngn(t.outstanding), true);
    await deliver(p, `statement-${profileOf(id).staff_code}.pdf`);
  } catch (e) { toast(e.message, 'error'); }
}

// rows: [{ date, staff, code, category, description, qty, amount, paid, owed, status }]
const COLS = [['date', 'Date'], ['staff', 'Staff'], ['code', 'Staff ID'], ['category', 'Category'], ['description', 'Description'], ['qty', 'Quantity'], ['amount', 'Amount (NGN)'], ['paid', 'Settled (NGN)'], ['owed', 'Outstanding (NGN)'], ['status', 'Status']];
const safeCell = v => (typeof v === 'string' && /^[=+\-@\t]/.test(v) ? "'" + v : v);   // stops spreadsheet formulas typed into descriptions
const safeRows = rows => rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safeCell(v)])));
export function reportCsv(rows) { downloadText(`payroll-${todayStr()}.csv`, toCSV(safeRows(rows), COLS.map(([key, label]) => ({ key, label })))); }
export async function reportXlsx(rows, staffRows, payRows) {
  try {
    if (!window.XLSX) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'; s.onload = res; s.onerror = () => rej(new Error('The Excel tool needs an internet connection. Try CSV instead.')); document.head.appendChild(s); });
    const X = window.XLSX; const wb = X.utils.book_new();
    const add = (name, head, body) => X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([head, ...body]), name);
    add('Work', COLS.map(c => c[1]), safeRows(rows).map(r => COLS.map(([k]) => r[k])));
    add('By staff', ['Staff', 'Jobs', 'Items', 'Approved (NGN)', 'Paid (NGN)', 'Outstanding (NGN)'], safeRows(staffRows).map(r => [r.staff, r.jobs, r.items, r.approved, r.paid, r.owed]));
    add('Payments', ['Date', 'Reference', 'Staff', 'Method', 'Transaction ref', 'Amount (NGN)', 'Status'], safeRows(payRows).map(r => [r.date, r.ref, r.staff, r.method, r.txn, r.amount, r.status]));
    downloadBlob(`payroll-${todayStr()}.xlsx`, new Blob([X.write(wb, { type: 'array', bookType: 'xlsx' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  } catch (e) { toast(e.message, 'error'); }
}
export async function reportPdf(subtitle, summary, staffRows, rows) {
  try {
    const p = await pdf('Payroll report', subtitle);
    summary.forEach(([l, v]) => p.pair(l, typeof v === 'number' ? ngn(v) : v));
    p.gap(); p.table([['Staff', 62], ['Jobs', 14, true], ['Items', 16, true], ['Approved', 30, true], ['Paid', 30, true], ['Outstanding', 30, true]], staffRows.map(r => [r.staff, r.jobs, r.items, ngn(r.approved), ngn(r.paid), ngn(r.owed)]));
    p.gap(); p.table([['Date', 24], ['Staff', 36], ['Work', 72], ['Status', 24], ['Amount', 26, true]], rows.map(r => [r.date, r.staff, `${r.category}: ${r.description}`, r.status, ngn(r.amount)]));
    await deliver(p, `payroll-report-${todayStr()}.pdf`);
  } catch (e) { toast(e.message, 'error'); }
}
