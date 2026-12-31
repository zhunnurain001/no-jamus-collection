import * as S from './store.js';
import * as D from './domain.js';
import { esc, money, fdate, todayStr, uuid, newReceiptNo, by, sum, toCSV, downloadText, downloadBlob } from './util.js';
import { icon, actions, inputs, openForm, openModal, confirmDialog, toast, emptyState } from './ui.js';
import { paymentRow, orderRow } from './parts.js';

let tab = 'all', q = '';
const cur = () => S.business().currency;

function filteredPayments() {
  const n = q.trim().toLowerCase();
  return S.rows('payments').filter(p => !n || [p.receipt_no, p.reference, D.customerName(p.customer_id), S.byId('orders', p.order_id)?.order_number, String(p.amount)].some(x => String(x || '').toLowerCase().includes(n))).sort(by(p => p.paid_on + p.created_at, -1));
}
const owingOrders = () => S.rows('orders').filter(o => o.status !== 'cancelled' && (D.balanceOf(o.id) || 0) > 0).sort(by(o => D.balanceOf(o.id), -1));
function listHtml() {
  if (tab === 'owing') { const l = owingOrders(); return l.length ? l.map(o => orderRow(o)).join('') : emptyState('party-popper', 'No outstanding balances'); }
  const l = filteredPayments(); return l.length ? l.map(paymentRow).join('') : emptyState('wallet', 'No payments found');
}
function render() {
  const all = S.rows('payments'); const month = todayStr().slice(0, 7);
  const recvMonth = sum(all.filter(p => p.paid_on.startsWith(month)), p => p.amount);
  const outstanding = sum(owingOrders(), o => D.balanceOf(o.id));
  return `<div class="stats"><div class="stat gold"><div class="n">${money(sum(all, p => p.amount), cur())}</div><div class="l">Total received</div></div><div class="stat"><div class="n">${money(recvMonth, cur())}</div><div class="l">Received this month</div></div>
    <div class="stat"><div class="n down">${money(outstanding, cur())}</div><div class="l">Outstanding</div></div><div class="stat"><div class="n">${all.length}</div><div class="l">Payments recorded</div></div></div>
    <div class="tabs"><button class="${tab === 'all' ? 'on' : ''}" data-act="payTab" data-k="all">Payments</button><button class="${tab === 'owing' ? 'on' : ''}" data-act="payTab" data-k="owing">Outstanding</button></div>
    ${tab === 'all' ? `<div class="searchbar">${icon('search')}<input type="search" placeholder="Search receipt, customer, reference" value="${esc(q)}" data-input="paySearch"></div><div class="btn-row" style="margin:10px 0"><button class="btn sm ghost" data-act="exportPayments">${icon('download')}Export CSV</button></div>` : ''}
    <div class="card"><div class="list" id="paylist">${listHtml()}</div></div>`;
}
actions.payTab = el => { tab = el.dataset.k; actions.rerender(); };
inputs.paySearch = el => { q = el.value; document.getElementById('paylist').innerHTML = listHtml(); window.lucide?.createIcons(); };
actions.exportPayments = () => downloadText(`payments-${todayStr()}.csv`, paymentsCSV());
export const paymentsCSV = () => toCSV(filteredPayments(), [
  { label: 'Receipt', key: 'receipt_no' }, { label: 'Date', key: 'paid_on' }, { label: 'Customer', get: p => D.customerName(p.customer_id) },
  { label: 'Order', get: p => S.byId('orders', p.order_id)?.order_number || '' }, { label: 'Amount', key: 'amount' }, { label: 'Type', key: 'kind' },
  { label: 'Method', key: 'method' }, { label: 'Reference', key: 'reference' }, { label: 'Notes', key: 'notes' }]);

// ---------------------------------------------------------------- record payment
export function openPaymentForm({ orderId } = {}) {
  const orders = S.rows('orders').filter(o => o.status !== 'cancelled').sort(by(o => o.created_at, -1));
  const label = o => `${o.order_number} · ${o.style_name} · ${D.customerName(o.customer_id)}`;
  const opts = orders.map(o => [o.id, label(o) + (D.priceOf(o.id) != null ? ` (owes ${money(D.balanceOf(o.id), cur())})` : '')]);
  const o0 = orderId ? S.byId('orders', orderId) : null;
  const hasPay = id => D.paymentsOf(id).length > 0;
  openForm({
    title: 'Record payment', submitText: 'Save payment',
    values: { order_id: orderId || '', amount: o0 && D.balanceOf(o0.id) ? D.balanceOf(o0.id) : '', paid_on: todayStr(), method: 'cash' },
    fields: [
      { name: 'order_id', label: 'Order', type: 'select', options: opts, required: true },
      { name: 'amount', label: `Amount (${cur()})`, type: 'number', min: 0.01, step: '0.01', inputmode: 'decimal', required: true, half: true, full: false },
      { name: 'paid_on', label: 'Payment date', type: 'date', required: true, half: true, full: false },
      { name: 'method', label: 'Payment method', type: 'select', options: D.PAY_METHODS, required: true, half: true, full: false },
      { name: 'reference', label: 'Transaction reference', half: true, full: false, placeholder: 'Optional' },
      { name: 'notes', label: 'Payment notes', type: 'textarea', rows: 2 },
    ],
    onSubmit: async v => {
      const o = S.byId('orders', v.order_id); if (!o) throw new Error('Choose an order.');
      if (!(v.amount > 0)) throw new Error('Enter an amount greater than zero.');
      const bal = D.balanceOf(o.id);
      if (bal != null && v.amount > bal && !await confirmDialog(`This is ${money(v.amount - bal, cur())} more than the outstanding balance of ${money(bal, cur())}. Record it anyway?`, { confirmText: 'Record anyway' })) throw new Error('Payment not recorded.');
      const p = await S.save('payments', { id: uuid(), order_id: o.id, customer_id: o.customer_id, receipt_no: newReceiptNo(), amount: v.amount, kind: hasPay(o.id) ? 'additional' : 'deposit', paid_on: v.paid_on, method: v.method, reference: v.reference, notes: v.notes });
      toast('Payment recorded', 'ok');
      setTimeout(() => openReceipt(p.id), 150);
    },
  });
}
actions.newPayment = el => openPaymentForm({ orderId: el?.dataset?.order });

// ---------------------------------------------------------------- receipt
function receiptHtml(p) {
  const o = S.byId('orders', p.order_id); const c = S.byId('customers', p.customer_id); const b = S.business();
  const price = D.priceOf(p.order_id); const paid = D.paidOf(p.order_id); const bal = D.balanceOf(p.order_id);
  return `<div class="receipt"><h2>${esc(b.name)}</h2><div class="c">${esc(b.tagline || '')}<br>${esc(b.address || '')}${b.phone ? ' · ' + esc(b.phone) : ''}</div><hr>
    <div class="r"><span>Receipt no.</span><b>${esc(p.receipt_no)}</b></div><div class="r"><span>Date</span><span>${fdate(p.paid_on)}</span></div>
    <div class="r"><span>Customer</span><span>${esc(c?.full_name || '')}</span></div><div class="r"><span>Order</span><span>${esc(o?.order_number || '')}</span></div><div class="r"><span>Style</span><span>${esc(o?.style_name || '')}</span></div><hr>
    <div class="r"><span>Amount paid</span><b>${money(p.amount, b.currency)}</b></div><div class="r"><span>Method</span><span>${esc(D.PAY_METHODS.find(m => m[0] === p.method)?.[1])}</span></div>${p.reference ? `<div class="r"><span>Reference</span><span>${esc(p.reference)}</span></div>` : ''}<hr>
    ${price != null ? `<div class="r"><span>Agreed price</span><span>${money(price, b.currency)}</span></div><div class="r"><span>Total paid to date</span><span>${money(paid, b.currency)}</span></div><div class="r"><b>Balance</b><b>${money(bal, b.currency)}</b></div><hr>` : ''}
    <div class="c">${esc(b.receipt_footer || '')}</div></div>`;
}
export function openReceipt(id) {
  const p = S.byId('payments', id); if (!p) return;
  openModal(`<div class="sheet-head"><h3>Receipt</h3><button class="icon-btn" data-close>${icon('x')}</button></div><div class="sheet-body">${receiptHtml(p)}</div>
    <div class="sheet-foot" style="flex-wrap:wrap"><button class="btn ghost" data-act="printReceipt" data-id="${p.id}">${icon('printer')}Print</button><button class="btn primary" data-act="shareReceipt" data-id="${p.id}">${icon('share-2')}Share PDF</button>${S.can('delete_records') ? `<button class="btn ghost" data-act="editPayment" data-id="${p.id}">${icon('pencil')}Edit</button><button class="btn ghost" data-act="voidPayment" data-id="${p.id}">${icon('trash-2')}Delete</button>` : ''}</div>`);
}
actions.openReceipt = el => openReceipt(el.dataset.id);
actions.printReceipt = el => { document.getElementById('print-area').innerHTML = receiptHtml(S.byId('payments', el.dataset.id)); setTimeout(() => window.print(), 100); };
actions.voidPayment = async el => {
  if (!await confirmDialog('Delete this payment? The order balance will go back up. A note of it stays in the activity log.', { title: 'Delete payment', confirmText: 'Delete payment', danger: true })) return;
  await S.remove('payments', el.dataset.id); toast('Payment deleted'); [...document.querySelectorAll('.modal-wrap')].pop()?.querySelector('.modal-bg')?.click();
};
actions.editPayment = el => {
  const p = S.byId('payments', el.dataset.id); if (!p) return;
  [...document.querySelectorAll('.modal-wrap')].pop()?.querySelector('.modal-bg')?.click();
  setTimeout(() => openForm({
    title: `Edit payment ${p.receipt_no}`, submitText: 'Save changes', values: p,
    fields: [
      { name: 'amount', label: `Amount (${cur()})`, type: 'number', min: 0.01, step: '0.01', inputmode: 'decimal', required: true, half: true, full: false },
      { name: 'paid_on', label: 'Payment date', type: 'date', required: true, half: true, full: false },
      { name: 'method', label: 'Payment method', type: 'select', options: D.PAY_METHODS, required: true, half: true, full: false },
      { name: 'reference', label: 'Transaction reference', half: true, full: false },
      { name: 'notes', label: 'Payment notes', type: 'textarea', rows: 2 },
    ],
    onSubmit: async v => {
      if (!(v.amount > 0)) throw new Error('Enter an amount greater than zero.');
      await S.save('payments', { id: p.id, amount: v.amount, paid_on: v.paid_on, method: v.method, reference: v.reference, notes: v.notes });
      toast('Payment updated', 'ok');
      setTimeout(() => openReceipt(p.id), 150);
    },
  }), 80);
};
export async function loadJsPdf() {
  if (window.jspdf) return window.jspdf.jsPDF;
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js'; s.onload = res; s.onerror = () => rej(new Error('PDF tool needs an internet connection the first time. Use Print → Save as PDF instead.')); document.head.appendChild(s); });
  return window.jspdf.jsPDF;
}
actions.shareReceipt = async el => {
  const p = S.byId('payments', el.dataset.id); const o = S.byId('orders', p.order_id); const c = S.byId('customers', p.customer_id); const b = S.business();
  try {
    const J = await loadJsPdf(); const doc = new J({ unit: 'mm', format: 'a5' }); let y = 18;
    const line = (l, r, bold) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.text(l, 14, y); if (r != null) doc.text(String(r), 134, y, { align: 'right' }); y += 7; };
    const money2 = n => `${b.currency === '₦' ? 'NGN ' : b.currency}${Number(n).toLocaleString('en-NG')}`;
    doc.setFont('times', 'bold'); doc.setFontSize(16); doc.text(b.name, 74, y, { align: 'center' }); y += 6; doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.text(`${b.tagline || ''}`, 74, y, { align: 'center' }); y += 5; doc.text(`${b.address || ''} ${b.phone || ''}`, 74, y, { align: 'center' }); y += 9; doc.setFontSize(10);
    line('Receipt no.', p.receipt_no, true); line('Date', fdate(p.paid_on)); line('Customer', c?.full_name || ''); line('Order', o?.order_number || ''); line('Style', o?.style_name || ''); y += 2;
    line('Amount paid', money2(p.amount), true); line('Method', D.PAY_METHODS.find(m => m[0] === p.method)?.[1]); if (p.reference) line('Reference', p.reference);
    const price = D.priceOf(p.order_id); if (price != null) { y += 2; line('Agreed price', money2(price)); line('Total paid to date', money2(D.paidOf(p.order_id))); line('Balance', money2(D.balanceOf(p.order_id)), true); }
    y += 6; doc.setFontSize(8); doc.text(b.receipt_footer || '', 74, y, { align: 'center' });
    const blob = doc.output('blob'); const file = new File([blob], `${p.receipt_no}.pdf`, { type: 'application/pdf' });
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `Receipt ${p.receipt_no}` }); else downloadBlob(`${p.receipt_no}.pdf`, blob);
  } catch (e) { if (e.name !== 'AbortError') toast(e.message, 'error', 5000); }
};

export const routes = { payments: { title: 'Payments', nav: 'payments', allow: () => S.canFinance(), render, fab: { act: 'newPayment', allow: () => S.can('record_payments') } } };
