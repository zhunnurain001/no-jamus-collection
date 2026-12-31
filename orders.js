import * as S from './store.js';
import * as D from './domain.js';
import { waLink, esc, money, fdate, fdatetime, todayStr, addDays, newOrderNumber, newReceiptNo, uuid, by, compressImage, fmtBytes, sum } from './util.js';
import { icon, actions, inputs, openForm, openModal, confirmDialog, toast, badge, emptyState, go, refreshIcons } from './ui.js';
import { orderRow, statusBadge, paymentRow } from './parts.js';

let q = '', fStatus = '', fStaff = '', fDue = '', fPay = '';

// ---------------------------------------------------------------- list
function filtered() {
  const n = q.trim().toLowerCase(); const today = todayStr();
  return S.rows('orders').filter(o => {
    if (n && !(o.order_number.toLowerCase().includes(n) || o.style_name.toLowerCase().includes(n) || D.customerName(o.customer_id).toLowerCase().includes(n))) return false;
    if (fStatus === 'open' ? D.CLOSED.includes(o.status) : fStatus && o.status !== fStatus) return false;
    if (fStaff && (fStaff === 'none' ? o.assigned_to : o.assigned_to !== fStaff)) return false;
    if (fDue === 'overdue' && !D.orderIsOverdue(o)) return false;
    if (fDue === 'week' && !(o.expected_delivery && o.expected_delivery >= today && o.expected_delivery <= addDays(today, 7))) return false;
    if (fDue === 'month' && !(o.expected_delivery && o.expected_delivery.slice(0, 7) === today.slice(0, 7))) return false;
    if (fPay && D.payState(o.id) !== fPay) return false;
    return true;
  }).sort(by(o => o.created_at, -1));
}
const listHtml = () => { const l = filtered(); return l.length ? l.map(o => orderRow(o)).join('') : emptyState('scissors', 'No matching orders', S.rows('orders').length ? 'Try changing the filters.' : 'Tap + to create the first order.'); };
const opt = (arr, cur, blank) => `<option value="">${blank}</option>` + arr.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`).join('');
function renderList() {
  const staff = D.staffList().map(p => [p.id, p.full_name || p.email]);
  return `<div class="searchbar">${icon('search')}<input type="search" placeholder="Search order no., style or customer" value="${esc(q)}" data-input="ordSearch"></div>
    <div class="filters"><select data-change="ordFilter" data-k="fStatus">${opt([['open', 'Open orders'], ...D.ORDER_STATUSES], fStatus, 'All statuses')}</select>
      <select data-change="ordFilter" data-k="fDue">${opt([['overdue', 'Overdue'], ['week', 'Due in 7 days'], ['month', 'Due this month']], fDue, 'Any delivery date')}</select>
      <select data-change="ordFilter" data-k="fStaff">${opt([['none', 'Unassigned'], ...staff], fStaff, 'All staff')}</select>
      ${S.canFinance() ? `<select data-change="ordFilter" data-k="fPay">${opt([['unpaid', 'Unpaid'], ['partial', 'Part paid'], ['paid', 'Fully paid']], fPay, 'Any payment status')}</select>` : ''}</div>
    <div class="card"><div class="list" id="ordlist">${listHtml()}</div></div>`;
}
inputs.ordSearch = el => { q = el.value; document.getElementById('ordlist').innerHTML = listHtml(); };
inputs.ordFilter = el => { const k = el.dataset.k, v = el.value; if (k === 'fStatus') fStatus = v; if (k === 'fDue') fDue = v; if (k === 'fStaff') fStaff = v; if (k === 'fPay') fPay = v; document.getElementById('ordlist').innerHTML = listHtml(); };

// ---------------------------------------------------------------- create / edit
const custLabel = c => `${c.full_name} — ${c.phone || c.customer_code}`;
export function openOrderForm({ id, customerId } = {}) {
  const o = id ? S.byId('orders', id) : null;
  const customers = S.rows('customers').sort(by(c => c.full_name.toLowerCase()));
  const map = new Map(customers.map(c => [custLabel(c), c.id]));
  const fin = S.can('record_payments');
  const price = o ? D.priceOf(o.id) : null;
  const staff = D.staffList().map(p => [p.id, p.full_name || p.email]);
  const fields = [
    { name: 'customer', label: 'Customer', type: 'customer', required: true, hint: 'Start typing a name or phone number.' },
    { name: 'style_name', label: 'Outfit / style name', required: true, placeholder: 'e.g. Bridal gown, Agbada, Corset dress' },
    { name: 'description', label: 'Description', type: 'textarea' },
    { name: 'fabric_type', label: 'Fabric type', half: true, full: false }, { name: 'fabric_color', label: 'Fabric colour', half: true, full: false },
    { name: 'quantity', label: 'Quantity', type: 'number', min: 1, half: true, full: false, required: true }, { name: 'priority', label: 'Priority', type: 'select', options: D.PRIORITIES, required: true, half: true, full: false },
    { name: 'order_date', label: 'Order date', type: 'date', half: true, full: false, required: true }, { name: 'expected_delivery', label: 'Expected delivery', type: 'date', half: true, full: false },
    { name: 'assigned_to', label: 'Assigned tailor / staff', type: 'select', options: staff },
  ];
  if (!o) fields.push({ name: 'status', label: 'Status', type: 'select', options: D.ORDER_STATUSES, required: true });
  if (fin) fields.push({ name: 'agreed_price', label: `Agreed price (${S.business().currency})`, type: 'number', min: 0, step: '0.01', inputmode: 'decimal', half: true, full: false });
  if (fin && !o) fields.push({ name: 'deposit', label: 'Deposit paid now', type: 'number', min: 0, step: '0.01', inputmode: 'decimal', half: true, full: false }, { name: 'method', label: 'Deposit method', type: 'select', options: D.PAY_METHODS, required: true, half: true, full: false }, { name: 'reference', label: 'Transaction reference (optional)' });
  const cust = customerId ? S.byId('customers', customerId) : o ? S.byId('customers', o.customer_id) : null;
  openForm({
    title: o ? `Edit order ${o.order_number}` : 'New order', submitText: o ? 'Save changes' : 'Create order', customers: [...map.keys()],
    values: o ? { ...o, customer: cust ? custLabel(cust) : '', agreed_price: price ?? '' } : { customer: cust ? custLabel(cust) : '', quantity: 1, priority: 'normal', status: 'pending', order_date: todayStr(), method: 'cash' },
    fields,
    onSubmit: async v => {
      const cid = map.get(v.customer) || customers.find(c => c.full_name.toLowerCase() === String(v.customer).toLowerCase())?.id;
      if (!cid) throw new Error('Choose a customer from the list. Add them under Customers first if they are new.');
      if (v.expected_delivery && v.expected_delivery < v.order_date) throw new Error('Delivery date cannot be before the order date.');
      const oid = o?.id || uuid();
      const patch = { id: oid, customer_id: cid, style_name: v.style_name, description: v.description, fabric_type: v.fabric_type, fabric_color: v.fabric_color, quantity: v.quantity || 1, priority: v.priority, order_date: v.order_date, expected_delivery: v.expected_delivery, assigned_to: v.assigned_to };
      if (!o) { patch.order_number = newOrderNumber(); patch.status = v.status; }
      await S.save('orders', patch);
      if (fin && v.agreed_price != null) {
        const ex = S.rows('order_pricing').find(p => p.order_id === oid);
        if (!ex || Number(ex.agreed_price) !== Number(v.agreed_price)) await S.save('order_pricing', { id: ex?.id || uuid(), order_id: oid, agreed_price: v.agreed_price });
      }
      if (fin && !o && v.deposit > 0) await S.save('payments', { id: uuid(), order_id: oid, customer_id: cid, receipt_no: newReceiptNo(), amount: v.deposit, kind: 'deposit', paid_on: todayStr(), method: v.method || 'cash', reference: v.reference });
      toast(o ? 'Order updated' : 'Order created', 'ok');
      if (!o) go('#/orders/' + oid);
    },
  });
}
actions.newOrder = el => openOrderForm({ customerId: el?.dataset?.id });
actions.editOrder = el => openOrderForm({ id: el.dataset.id });
actions.deleteOrder = async el => {
  const o = S.byId('orders', el.dataset.id);
  if (!await confirmDialog(`Delete order ${o.order_number}? Its payments stay on record.`, { title: 'Delete order', confirmText: 'Delete', danger: true })) return;
  await S.remove('orders', o.id); toast('Order deleted'); go('#/orders');
};

// ---------------------------------------------------------------- status
actions.changeStatus = async el => {
  const o = S.byId('orders', el.dataset.id); if (!o) return;
  openForm({
    title: `Order status · ${o.order_number}`, submitText: 'Update status',
    values: { status: o.status },
    fields: [{ name: 'status', label: 'New status', type: 'select', options: D.ORDER_STATUSES, required: true }],
    onSubmit: async v => {
      if (v.status === o.status) return;
      if (v.status === 'delivered' && S.canFinance() && (D.balanceOf(o.id) || 0) > 0 && !await confirmDialog(`There is still ${money(D.balanceOf(o.id), S.business().currency)} outstanding on this order. Mark it delivered anyway?`, { confirmText: 'Mark delivered' })) throw new Error('Status not changed.');
      if (v.status === 'cancelled' && !await confirmDialog('Cancel this order?', { danger: true, confirmText: 'Cancel order' })) throw new Error('Status not changed.');
      await S.save('orders', { id: o.id, status: v.status }); toast('Status updated', 'ok');
    },
  });
};

// ---------------------------------------------------------------- detail
// WhatsApp message with the order and balance already typed; the sender just presses send.
const READY = { ready_for_fitting: 'is ready for your fitting', ready_for_collection: 'is ready for collection' };
function readyLink(o, c) {
  const link = READY[o.status] && waLink(c?.whatsapp || c?.phone);
  if (!link) return '';
  const b = S.business(); const bal = S.canFinance() ? D.balanceOf(o.id) : null;
  const text = `Hello ${c.full_name}, your ${o.style_name} (order ${o.order_number}) ${READY[o.status]}.${bal > 0 ? ` Your balance is ${money(bal, b.currency)}.` : ''} Thank you, ${b.name}.`;
  return `<a class="btn sm gold" target="_blank" rel="noopener" href="${esc(`${link}?text=${encodeURIComponent(text)}`)}">${icon('send')}Tell customer it’s ready</a>`;
}
const canStatus = () => S.can('update_order_status') || S.can('create_orders');
function renderDetail(ctx) {
  const o = S.byId('orders', ctx.id);
  if (!o) return `<div class="card">${emptyState('package-x', 'Order not found', 'It may have been deleted or not synced to this phone yet.')}<a class="btn block" href="#/orders">Back to orders</a></div>`;
  const cur = S.business().currency; const c = S.byId('customers', o.customer_id);
  const late = D.orderIsOverdue(o);
  let h = `<div class="card"><div class="row spread"><div><div class="muted small">${esc(o.order_number)}${o._dirty ? ' · not synced' : ''}</div><h3 style="margin:2px 0">${esc(o.style_name)}</h3></div>${canStatus() ? `<button class="chip on" data-act="changeStatus" data-id="${o.id}" style="background:none;border:0;padding:0">${statusBadge(o.status)} ${icon('chevron-down')}</button>` : statusBadge(o.status)}</div>
    <dl class="kv" style="margin-top:10px"><dt>Customer</dt><dd>${c ? `<a href="#/customers/${c.id}">${esc(c.full_name)}</a>` : esc(D.customerName(o.customer_id))}</dd>
    <dt>Order date</dt><dd>${fdate(o.order_date)}</dd><dt>Delivery</dt><dd>${fdate(o.expected_delivery)} ${late ? badge('Overdue', 'red') : ''}</dd>
    <dt>Assigned to</dt><dd>${esc(D.staffName(o.assigned_to))}</dd><dt>Priority</dt><dd>${esc(D.PRIORITIES.find(p => p[0] === o.priority)?.[1])}</dd>
    <dt>Fabric</dt><dd>${esc([o.fabric_type, o.fabric_color].filter(Boolean).join(' · ') || '—')}</dd><dt>Quantity</dt><dd>${o.quantity}</dd>${o.description ? `<dt>Description</dt><dd>${esc(o.description)}</dd>` : ''}</dl>
    <div class="btn-row" style="margin-top:12px">${S.can('create_orders') ? `<button class="btn sm" data-act="editOrder" data-id="${o.id}">${icon('pencil')}Edit</button>` : ''}
    ${S.can('manage_appointments') ? `<button class="btn sm" data-act="newAppt" data-order="${o.id}" data-cust="${o.customer_id}">${icon('calendar-plus')}Schedule</button>` : ''}
    ${S.can('view_measurements') && c ? `<a class="btn sm" href="#/customers/${c.id}">${icon('ruler')}Measurements</a>` : ''}
    ${readyLink(o, c)}
    ${S.can('delete_records') ? `<button class="btn sm ghost" data-act="deleteOrder" data-id="${o.id}">${icon('trash-2')}Delete order</button>` : ''}</div></div>`;

  if (S.canFinance()) {
    const price = D.priceOf(o.id), paid = D.paidOf(o.id), bal = D.balanceOf(o.id); const ps = D.paymentsOf(o.id).sort(by(p => p.paid_on + p.created_at));
    h += `<div class="section-head"><h3>Payments</h3>${S.can('record_payments') ? `<button class="link-btn" data-act="newPayment" data-order="${o.id}">+ Record payment</button>` : ''}</div><div class="card">
      <div class="money-row"><span>Agreed price</span><b>${price == null ? '<span class="muted">not set</span>' : money(price, cur)}</b></div>
      <div class="money-row"><span>Total paid</span><b>${money(paid, cur)}</b></div>
      <div class="money-row total"><span>Outstanding balance</span><b class="${bal > 0 ? 'down' : 'up'}">${bal == null ? '—' : money(bal, cur)}</b></div>
      ${ps.length ? `<div class="list" style="margin-top:8px">${ps.map(paymentRow).join('')}</div>` : `<p class="muted small" style="margin:8px 0 0">No payments recorded yet.</p>`}</div>`;
  }
  const media = S.rows('order_media').filter(m => m.order_id === o.id).sort(by(m => m.created_at));
  if (S.can('view_orders')) {
    h += `<div class="section-head"><h3>Agreed style gallery</h3>${S.can('upload_media') ? `<button class="link-btn" data-act="uploadMedia" data-id="${o.id}">+ Add photos / videos</button>` : ''}</div>
      <div class="card">${media.length ? `<div class="gallery">${media.map(m => tileHtml(m)).join('')}</div>` : emptyState('image', 'No style references yet', 'Add the photos or videos the customer agreed on.')}</div>`;
  }
  if (S.can('view_schedule')) {
    const ap = S.rows('appointments').filter(a => a.order_id === o.id).sort(by(a => a.appt_date + a.appt_time));
    if (ap.length) h += `<div class="section-head"><h3>Appointments</h3></div>${ap.map(a => `<div class="appt ${a.status === 'completed' ? 'done' : ''}" data-act="openAppt" data-id="${a.id}"><div class="time">${fdate(a.appt_date)}</div><div class="grow"><b>${esc(D.APPT_LABEL[a.appt_type])}</b><div class="muted small">${esc(a.appt_time)} · ${a.status}</div></div></div>`).join('')}`;
  }
  const hist = S.rows('order_status_history').filter(x => x.order_id === o.id).sort(by(x => x.changed_at));
  if (S.can('view_orders')) h += `<div class="section-head"><h3>Status history</h3></div><div class="card"><div class="tl">${hist.length ? hist.map(x => `<div><b>${esc(D.STATUS_LABEL[x.new_status] || x.new_status)}</b><div class="muted small">${fdatetime(x.changed_at)} · ${esc(D.staffName(x.changed_by))}</div></div>`).join('') : '<div class="muted small">History appears after the order syncs.</div>'}</div></div>`;
  return h;
}

// ---------------------------------------------------------------- gallery
function tileHtml(m) {
  const prog = S.state.uploads[m.id]; const pending = m._pendingUpload;
  return `<div class="tile ${m.is_final ? 'final' : ''}" data-act="viewMedia" data-id="${m.id}" data-media="${m.id}" data-path="${esc(m.storage_path)}" data-type="${m.media_type}">
    <div class="ph">${icon(m.media_type === 'video' ? 'video' : 'image')}<br>${pending ? 'Waiting to upload' : 'Loading…'}</div>
    ${m.is_final ? `<span class="tag">${badge('Final style', 'gold')}</span>` : ''}${m.description ? `<div class="cap">${esc(m.description.slice(0, 50))}</div>` : ''}
    ${pending ? `<div class="prog" data-prog="${m.id}"><b style="width:${Math.round((prog || 0) * 100)}%"></b></div>` : ''}</div>`;
}
async function loadTiles(root) {
  for (const t of root.querySelectorAll('.tile[data-media]')) {
    S.mediaUrl(t.dataset.path).then(url => {
      if (!t.isConnected) return;
      if (!url) { t.querySelector('.ph').innerHTML = `${icon('cloud-off')}<br>Available when online`; refreshIcons(); return; }
      t.querySelector('.ph')?.remove();
      t.insertAdjacentHTML('afterbegin', t.dataset.type === 'video' ? `<video src="${url}" preload="metadata" muted playsinline></video>` : `<img src="${url}" alt="" loading="lazy">`);
    });
  }
}

actions.viewMedia = async el => {
  const m = S.byId('order_media', el.dataset.id); if (!m) return;
  const url = await S.mediaUrl(m.storage_path);
  const mod = openModal(`<div class="sheet-head"><h3>${m.is_final ? 'Final approved style' : 'Style reference'}</h3><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="sheet-body viewer">${!url ? `<div class="empty">${icon('cloud-off')}<h4>Not available offline</h4></div>` : m.media_type === 'video' ? `<video src="${url}" controls playsinline autoplay></video>` : `<img src="${url}" alt="">`}
    <p style="margin:10px 0 2px">${esc(m.description || 'No description')}</p><p class="muted small">${esc(m.file_name || '')} · ${m.size_bytes ? fmtBytes(m.size_bytes) : ''} · added ${fdate(m.created_at)}</p></div>
    <div class="sheet-foot" style="flex-wrap:wrap">${S.can('upload_media') ? `<button class="btn ghost" data-act="editMedia" data-id="${m.id}">${icon('pencil')}Describe</button>${!m.is_final ? `<button class="btn gold" data-act="finalMedia" data-id="${m.id}">${icon('badge-check')}Mark final</button>` : ''}<button class="btn ghost" data-act="delMedia" data-id="${m.id}">${icon('trash-2')}Remove</button>` : ''}</div>`, { cls: 'wide' });
  void mod;
};
const closeTop = () => { const w = [...document.querySelectorAll('.modal-wrap')].pop(); w?.querySelector('.modal-bg')?.click(); };
actions.editMedia = el => { const m = S.byId('order_media', el.dataset.id); closeTop(); setTimeout(() => openForm({ title: 'Describe this reference', values: m, fields: [{ name: 'description', label: 'Description', type: 'textarea' }], onSubmit: async v => { await S.save('order_media', { id: m.id, description: v.description }); } }), 80); };
actions.finalMedia = async el => {
  const m = S.byId('order_media', el.dataset.id);
  for (const o of S.rows('order_media').filter(x => x.order_id === m.order_id && x.is_final && x.id !== m.id)) await S.save('order_media', { id: o.id, is_final: false });
  await S.save('order_media', { id: m.id, is_final: true }); toast('Marked as the final approved style', 'ok'); closeTop();
};
actions.delMedia = async el => {
  const m = S.byId('order_media', el.dataset.id);
  if (!await confirmDialog('Remove this reference from the order?', { confirmText: 'Remove', danger: true })) return;
  await S.save('order_media', { id: m.id, deleted_at: new Date().toISOString() }); S.removeStorageFile(m.storage_path); toast('Removed'); closeTop();
};

const IMG_OK = /^image\//; const VID_OK = ['video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp'];
const MAX_IMG = 15 * 1048576, MAX_VID = 50 * 1048576;
actions.uploadMedia = el => {
  const o = S.byId('orders', el.dataset.id); if (!o) return;
  openForm({
    title: 'Add style photos / videos', submitText: 'Add to order',
    fields: [
      { type: 'html', html: `<div class="field full"><label>Photos or videos</label><input type="file" name="files" accept="image/*,video/mp4,video/quicktime,video/webm,video/3gpp" multiple><small class="hint">Photos up to 15 MB (resized automatically). Videos up to 50 MB.</small></div>` },
      { name: 'description', label: 'Description (applies to all selected)', type: 'textarea', rows: 2 },
      { name: 'consent', label: 'The customer has agreed that these photos/videos may be stored', type: 'checkbox', required: true, errorText: 'Please confirm the customer agreed.' },
    ],
    onSubmit: async (v, form) => {
      const files = [...form.elements.files.files];
      if (!files.length) throw new Error('Choose at least one photo or video.');
      const prepared = [];
      for (const f of files) {
        if (IMG_OK.test(f.type)) { if (f.size > MAX_IMG) throw new Error(`${f.name} is too large (max 15 MB).`); prepared.push({ f, type: 'image', blob: await compressImage(f), mime: 'image/jpeg', ext: 'jpg' }); }
        else if (VID_OK.includes(f.type)) { if (f.size > MAX_VID) throw new Error(`${f.name} is ${fmtBytes(f.size)}. Videos must be under 50 MB.`); prepared.push({ f, type: 'video', blob: f, mime: f.type, ext: f.type === 'video/quicktime' ? 'mov' : f.type.split('/')[1].replace('3gpp', '3gp') }); }
        else throw new Error(`${f.name}: unsupported file type.`);
      }
      for (const p of prepared) {
        const id = uuid(); const path = `orders/${o.customer_id}/${o.id}/${id}.${p.ext}`;
        await S.saveWithBlob('order_media', { id, order_id: o.id, customer_id: o.customer_id, media_type: p.type, storage_path: path, file_name: p.f.name, mime_type: p.mime, size_bytes: p.blob.size, description: v.description, is_final: false, consent_confirmed: true }, path, p.blob, p.mime);
      }
      toast(`${prepared.length} file(s) added${navigator.onLine ? ' — uploading' : ' — will upload when online'}`, 'ok');
    },
  });
};

export const routes = {
  orders: {
    title: c => c.id ? 'Order' : 'Orders', nav: 'orders', allow: () => S.can('view_orders') || S.can('view_payments') || S.can('view_schedule'),
    render: ctx => ctx.id ? renderDetail(ctx) : renderList(),
    mount: (root, ctx) => { if (ctx.id) loadTiles(root); },
    back: ctx => ctx.id ? '#/orders' : '', fab: { act: 'newOrder', allow: ctx => !ctx.id && S.can('create_orders') },
  },
};
void sum;
