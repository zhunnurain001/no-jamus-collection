import * as S from './store.js';
import * as D from './domain.js';
import { esc, money, fdate, fdatetime, phoneNorm, waLink, newCustomerCode, todayStr, compressImage, sum, by, uuid } from './util.js';
import { icon, actions, inputs, openForm, confirmDialog, toast, badge, emptyState, avatar, go } from './ui.js';
import { customerRow, orderRow, paymentRow } from './parts.js';
import { sessionHtml } from './measure.js';

let q = '', filter = 'all', tab = 'orders';

function filtered() {
  const needle = q.trim().toLowerCase(); const digits = needle.replace(/\D/g, '');
  const month = todayStr().slice(0, 7);
  return S.rows('customers').filter(c => {
    if (needle && !(c.full_name.toLowerCase().includes(needle) || (digits.length > 2 && phoneNorm(c.phone).includes(phoneNorm(digits))) || c.customer_code.toLowerCase().includes(needle))) return false;
    const orders = S.rows('orders').filter(o => o.customer_id === c.id);
    if (filter === 'active') return orders.some(o => !D.CLOSED.includes(o.status));
    if (filter === 'owing') return S.canFinance() && orders.some(o => (D.balanceOf(o.id) || 0) > 0 && o.status !== 'cancelled');
    if (filter === 'new') return (c.registered_on || '').startsWith(month);
    if (filter === 'noorders') return !orders.length;
    return true;
  }).sort(by(c => c.full_name.toLowerCase()));
}
const listHtml = () => { const l = filtered(); return l.length ? l.map(customerRow).join('') : emptyState('users', q || filter !== 'all' ? 'No matching customers' : 'No customers yet', q || filter !== 'all' ? 'Try a different search or filter.' : 'Tap + to add your first customer.'); };

function renderList() {
  const chips = [['all', 'All'], ['active', 'With active orders'], ['new', 'New this month'], ['noorders', 'No orders yet']];
  if (S.canFinance()) chips.splice(2, 0, ['owing', 'Owing']);
  return `<div class="searchbar">${icon('search')}<input type="search" placeholder="Search name or phone" value="${esc(q)}" data-input="custSearch"></div>
    <div class="chips">${chips.map(([k, l]) => `<button class="chip ${filter === k ? 'on' : ''}" data-act="custFilter" data-k="${k}">${l}</button>`).join('')}</div>
    <div class="card"><div class="list" id="custlist">${listHtml()}</div></div>`;
}
inputs.custSearch = el => { q = el.value; document.getElementById('custlist').innerHTML = listHtml(); window.lucide?.createIcons(); };
actions.custFilter = el => { filter = el.dataset.k; actions.rerender(); };

// ---------------------------------------------------------------- add / edit
export function openCustomerForm(id) {
  const c = id ? S.byId('customers', id) : null;
  if (id && !c) return;
  const photoField = { type: 'html', html: `<div class="field full"><label>Customer photograph (optional)</label><input type="file" name="photo" accept="image/*"><small class="hint">Stored privately. Only with the customer's permission.</small></div>` };
  openForm({
    title: c ? 'Edit customer' : 'New customer',
    values: c || { registered_on: todayStr() },
    fields: [
      { name: 'full_name', label: 'Full name', required: true, autocomplete: 'off' },
      { name: 'phone', label: 'Phone number (optional)', type: 'tel', inputmode: 'tel', half: true, full: false },
      { name: 'whatsapp', label: 'WhatsApp number', type: 'tel', inputmode: 'tel', half: true, full: false },
      { name: 'address', label: 'Address' },
      { name: 'gender', label: 'Gender (optional)', type: 'select', options: [['female', 'Female'], ['male', 'Male'], ['other', 'Other']], half: true, full: false },
      { name: 'registered_on', label: 'Date registered', type: 'date', half: true, full: false },
      { name: 'notes', label: 'Additional notes', type: 'textarea' },
      photoField,
      { name: 'photo_consent', label: 'The customer has agreed that I may store their photograph', type: 'checkbox' },
    ],
    onSubmit: async (v, form) => {
      if (v.full_name.length < 2) throw new Error('Please enter the customer\'s full name.');
      if (v.phone && phoneNorm(v.phone).length < 7) throw new Error('Please enter the full phone number, or leave it empty.');
      const dup = v.phone && S.rows('customers').find(x => x.id !== id && phoneNorm(x.phone) === phoneNorm(v.phone));
      if (dup) throw new Error(`A customer with this phone number already exists: ${dup.full_name}.`);
      const file = form.elements.photo.files[0];
      if (file && !v.photo_consent) throw new Error('Tick the box to confirm the customer agreed to their photo being stored.');
      const patch = { id: id || uuid(), full_name: v.full_name, phone: v.phone || null, whatsapp: v.whatsapp, address: v.address, gender: v.gender, notes: v.notes, registered_on: v.registered_on || todayStr(), photo_consent: !!(v.photo_consent && (file || c?.photo_path)) };
      if (!c) patch.customer_code = newCustomerCode();
      if (file) {
        if (file.size > 15 * 1048576) throw new Error('That photo is too large (max 15 MB).');
        const blob = await compressImage(file, 900, 0.8);
        const path = `customers/${patch.id}/photo-${Date.now()}.jpg`;
        patch.photo_path = path; patch.photo_consent = true;
        await S.saveWithBlob('customers', patch, path, blob, 'image/jpeg');
      } else await S.save('customers', patch);
      toast(c ? 'Customer updated' : 'Customer saved', 'ok');
      if (!c) go('#/customers/' + patch.id);
    },
  });
}
actions.newCustomer = () => openCustomerForm();
actions.editCustomer = el => openCustomerForm(el.dataset.id);
actions.deleteCustomer = async el => {
  const c = S.byId('customers', el.dataset.id); if (!c) return;
  const n = S.rows('orders').filter(o => o.customer_id === c.id).length;
  if (!await confirmDialog(`Delete ${c.full_name}?${n ? `\n\nThis customer has ${n} order(s). Their orders and records stay in the database but the customer will be hidden.` : ''}`, { title: 'Delete customer', confirmText: 'Delete', danger: true })) return;
  await S.remove('customers', c.id); toast('Customer deleted'); go('#/customers');
};

// ---------------------------------------------------------------- profile
function renderProfile(ctx) {
  const c = S.byId('customers', ctx.id);
  if (!c) return `<div class="card">${emptyState('user-x', 'Customer not found', 'It may have been deleted or not synced to this phone yet.')}<a class="btn block" href="#/customers">Back to customers</a></div>`;
  const orders = S.rows('orders').filter(o => o.customer_id === c.id).sort(by(o => o.created_at, -1));
  const tabs = [['orders', 'Orders']];
  if (S.can('view_measurements')) tabs.push(['measure', 'Measurements']);
  if (S.canFinance()) tabs.push(['pay', 'Payments']);
  tabs.push(['info', 'Info']);
  if (!tabs.find(t => t[0] === tab)) tab = 'orders';
  const paid = S.canFinance() ? sum(S.rows('payments').filter(p => p.customer_id === c.id), p => p.amount) : 0;
  const owing = S.canFinance() ? sum(orders.filter(o => o.status !== 'cancelled'), o => D.balanceOf(o.id) || 0) : 0;
  let h = `<div class="card"><div class="row"><div id="custphoto" data-path="${esc(c.photo_path || '')}">${avatar(c.full_name)}</div>
    <div class="grow"><h3 style="margin:0">${esc(c.full_name)}</h3><div class="muted small">${esc(c.customer_code)} · since ${fdate(c.registered_on)}${c._dirty ? ' · not synced' : ''}</div></div></div>
    <div class="btn-row" style="margin-top:12px">${c.phone ? `<a class="btn sm" href="tel:${esc(c.phone)}">${icon('phone')}Call</a>` : ''}
    ${c.whatsapp || c.phone ? `<a class="btn sm" href="${waLink(c.whatsapp || c.phone)}" target="_blank" rel="noopener">${icon('message-circle')}WhatsApp</a>` : ''}
    ${S.can('edit_customers') ? `<button class="btn sm" data-act="editCustomer" data-id="${c.id}">${icon('pencil')}Edit</button>` : ''}
    ${S.can('delete_records') ? `<button class="btn sm ghost" data-act="deleteCustomer" data-id="${c.id}">${icon('trash-2')}</button>` : ''}</div>
    ${S.canFinance() ? `<div class="row spread" style="margin-top:12px"><div><div class="muted small">Total paid</div><b>${money(paid, S.business().currency)}</b></div><div class="right"><div class="muted small">Outstanding</div><b class="${owing ? 'down' : ''}">${money(owing, S.business().currency)}</b></div></div>` : ''}</div>
    <div class="tabs">${tabs.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-act="custTab" data-k="${k}">${l}</button>`).join('')}</div>`;
  if (tab === 'orders') {
    h += `${S.can('create_orders') ? `<button class="btn primary block" data-act="newOrderFor" data-id="${c.id}" style="margin-bottom:10px">${icon('plus')}New order for ${esc(c.full_name.split(' ')[0])}</button>` : ''}
      <div class="card"><div class="list">${orders.length ? orders.map(o => orderRow(o, { showCustomer: false })).join('') : emptyState('scissors', 'No orders yet')}</div></div>`;
  } else if (tab === 'measure') {
    const sessions = D.sessionsOf(c.id);
    h += `<div class="btn-row" style="margin-bottom:10px">${S.can('edit_measurements') ? `<button class="btn primary" data-act="newMeasure" data-id="${c.id}">${icon('ruler')}New measurement</button>` : ''}${sessions.length > 1 ? `<button class="btn" data-act="compareMeasure" data-id="${c.id}">${icon('git-compare')}Compare</button>` : ''}</div>
      <div class="card"><div class="list">${sessions.length ? sessions.map((s, i) => `<div class="item" data-act="openSession" data-id="${s.id}"><div class="grow"><div class="t">${fdate(s.taken_on)} ${i === 0 ? badge('Latest', 'gold') : ''}</div><div class="s">${D.valuesOf(s.id).length} measurements · ${s.unit === 'in' ? 'inches' : 'centimetres'}${s.notes ? ' · ' + esc(s.notes.slice(0, 40)) : ''}${s._dirty ? ' · not synced' : ''}</div></div>${icon('chevron-right')}</div>`).join('') : emptyState('ruler', 'No measurements yet', 'Each measuring session is saved as a separate record, so history is never overwritten.')}</div></div>`;
    void sessionHtml;
  } else if (tab === 'pay') {
    const ps = S.rows('payments').filter(p => p.customer_id === c.id).sort(by(p => p.paid_on + p.created_at, -1));
    h += `<div class="card"><div class="list">${ps.length ? ps.map(paymentRow).join('') : emptyState('wallet', 'No payments yet')}</div></div>`;
  } else {
    h += `<div class="card"><dl class="kv"><dt>Phone</dt><dd>${esc(c.phone || '—')}</dd><dt>WhatsApp</dt><dd>${esc(c.whatsapp || '—')}</dd><dt>Address</dt><dd>${esc(c.address || '—')}</dd><dt>Gender</dt><dd>${esc(c.gender ? c.gender[0].toUpperCase() + c.gender.slice(1) : '—')}</dd><dt>Registered</dt><dd>${fdate(c.registered_on)}</dd><dt>Photo consent</dt><dd>${c.photo_consent ? 'Yes' : 'No photo stored'}</dd><dt>Notes</dt><dd>${esc(c.notes || '—')}</dd></dl></div>`;
  }
  return h;
}
actions.custTab = el => { tab = el.dataset.k; actions.rerender(); };
actions.newOrderFor = el => actions.newOrder(el);

async function mountProfile(root, ctx) {
  const c = S.byId('customers', ctx.id); const box = root.querySelector('#custphoto');
  if (!c?.photo_path || !box) return;
  const url = await S.mediaUrl(c.photo_path);
  if (url && box.isConnected) box.innerHTML = avatar(c.full_name, url).replace('class="avatar"', 'class="avatar" style="width:64px;height:64px"');
}

export const routes = {
  customers: {
    title: c => c.id ? 'Customer' : 'Customers', nav: 'customers',
    allow: () => S.canSeeCustomers(),
    render: ctx => ctx.id ? renderProfile(ctx) : renderList(),
    mount: (root, ctx) => { if (ctx.id) mountProfile(root, ctx); },
    back: ctx => ctx.id ? '#/customers' : '',
    fab: { act: 'newCustomer', allow: ctx => !ctx.id && S.can('add_customers') },
  },
};
void fdatetime;
