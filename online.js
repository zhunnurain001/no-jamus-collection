// Online requests: customer registrations and orders sent from the website (online only).
import * as S from './store.js';
import { esc, fdate, fdatetime, phoneNorm, waLink, titleCase } from './util.js';
import { icon, actions, toast, badge, emptyState, confirmDialog, openForm, avatar } from './ui.js';

const BUCKET = 'nojamus-requests';
let accounts = [], requests = [], urls = {}, tab = 'orders', loaded = false, err = '', count = 0, last = null;
export const newOnline = () => count;
const allowed = () => S.can('view_orders') || S.isOwner();
const tally = (a, r) => (S.isOwner() ? a : 0) + r;

async function check() {
  try {
    if (!S.state.me || !allowed() || navigator.onLine === false) return;
    const c = S.getClient();
    const [a, r] = await Promise.all([
      c.from('customer_accounts').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      c.from('order_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    ]);
    if (a.error || r.error) return;
    const n = tally(a.count || 0, r.count || 0);
    if (last !== null && n > last) { toast('New online request from a customer', 'ok', 6000); loaded = false; }
    const changed = n !== count; last = count = n;
    if (changed && !document.hidden) actions.rerender();
  } catch { /* offline or signed out */ }
}
setTimeout(check, 5000);
setInterval(check, 60000);

async function load() {
  try {
    const c = S.getClient();
    const [a, r] = await Promise.all([
      c.from('customer_accounts').select('*').order('created_at', { ascending: false }).limit(300),
      c.from('order_requests').select('*').order('created_at', { ascending: false }).limit(200),
    ]);
    if (a.error || r.error) throw a.error || r.error;
    accounts = a.data; requests = r.data; err = '';
    const paths = requests.flatMap(x => x.images);
    if (paths.length) {
      const { data } = await c.storage.from(BUCKET).createSignedUrls(paths, 3600);
      urls = Object.fromEntries((data || []).map(d => [d.path, d.signedUrl]));
    }
    last = count = tally(accounts.filter(x => x.status === 'pending').length, requests.filter(x => x.status === 'pending').length);
  } catch (e) {
    err = S.isNetworkError(e) ? 'You are offline. Connect to the internet to see online requests.' : (e.message || 'Could not load requests.');
  }
  loaded = true;
  actions.rerender();
}

const TONE = { pending: 'gold', approved: 'green', accepted: 'green', rejected: 'dark', cancelled: 'grey' };
const contact = phone => { const wa = waLink(phone); return `<a class="btn sm" href="tel:${esc(String(phone).replace(/[^\d+]/g, ''))}">${icon('phone')}Call</a>${wa ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(wa)}">${icon('message-circle')}WhatsApp</a>` : ''}`; };

function orderCard(r) {
  const a = accounts.find(x => x.id === r.account_id) || { full_name: 'Unknown', phone: '', status: '' };
  const rows = [['Style', r.style_title], ['Colour', r.fabric_color], ['Quantity', r.quantity], ['Needed by', r.needed_by && fdate(r.needed_by)], ['Sent', fdatetime(r.created_at)], ['Reason', r.reject_reason]].filter(([, v]) => v);
  const pics = r.images.map(p => urls[p] ? `<a href="${esc(urls[p])}" target="_blank" rel="noopener"><img src="${esc(urls[p])}" alt="Style photo" style="width:88px;height:88px;object-fit:cover;border-radius:8px"></a>` : '').join('');
  const decide = r.status === 'pending' && S.can('create_orders');
  const approve = decide && a.status !== 'approved' && S.isOwner() ? `<button class="btn sm primary" data-act="olApprove" data-id="${esc(a.id)}">${icon('user-check')}Approve customer</button>` : '';
  const due = r.order_id && S.byId('orders', r.order_id)?.expected_delivery;
  return `<div class="card" style="margin-bottom:12px"><div class="row spread"><div class="row">${avatar(a.full_name)}<div><b>${esc(a.full_name)}</b><div class="small muted">${esc(a.phone)}</div></div></div>${badge(titleCase(r.status), TONE[r.status])}</div>
    ${due ? `<div class="row" style="margin-top:8px">${icon('calendar-check')}<b>Delivery: ${esc(fdate(due))}</b></div>` : ''}
    <dl class="kv" style="margin-top:6px">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    ${r.details ? `<p class="small">${esc(r.details)}</p>` : ''}${pics ? `<div class="row" style="flex-wrap:wrap;margin-bottom:8px">${pics}</div>` : ''}
    ${decide && a.status !== 'approved' ? '<p class="small muted">Confirm it is really them, approve, then accept the order.</p>' : ''}
    <div class="btn-row">${approve}${a.phone ? contact(a.phone) : ''}${decide ? `${a.status === 'approved' ? `<button class="btn sm primary" data-act="olAccept" data-id="${esc(r.id)}">${icon('check')}Accept</button>` : ''}<button class="btn sm danger" data-act="olReject" data-id="${esc(r.id)}">${icon('x')}Reject</button>` : ''}${r.order_id ? `<a class="btn sm" href="#/orders/${esc(r.order_id)}">${icon('scissors')}Open order / change date</a>` : ''}${S.can('delete_records') ? `<button class="btn sm ghost" data-act="olDelete" data-id="${esc(r.id)}">${icon('trash-2')}Delete</button>` : ''}</div></div>`;
}

function accountCard(a) {
  const owner = S.isOwner();
  // Same number already approved on another phone: confirm by calling before approving.
  const newPhone = a.status === 'pending' && accounts.some(x => x.id !== a.id && x.phone_norm === a.phone_norm && x.status === 'approved');
  const code = a.id.replace(/-/g, '').slice(0, 4).toUpperCase();
  const note = a.status === 'pending' ? `<div class="alert" style="margin-top:8px">${newPhone ? '<b>Existing customer on a new phone.</b> Call their number first. ' : ''}Their screen shows code <b>${code}</b>.</div>` : '';
  return `<div class="card" style="margin-bottom:10px"><div class="row spread"><b>${esc(a.full_name)}</b>${badge(a.status, TONE[a.status])}</div>
    <div class="small muted">${esc(a.phone)} · registered ${esc(fdatetime(a.created_at))}</div>${note}
    <div class="btn-row" style="margin-top:8px">${contact(a.phone)}
    ${owner && a.status !== 'approved' ? `<button class="btn sm primary" data-act="olApprove" data-id="${esc(a.id)}">${icon('user-check')}Approve</button>` : ''}
    ${owner && a.status !== 'rejected' ? `<button class="btn sm danger" data-act="olBlock" data-id="${esc(a.id)}">${a.status === 'approved' ? 'Remove access' : 'Reject'}</button>` : ''}</div></div>`;
}

function render() {
  if (!loaded) return '<div class="card muted">Loading online requests…</div>';
  if (err) return `<div class="alert red">${esc(err)}</div><button class="btn sm" data-act="olReload">${icon('refresh-cw')}Try again</button>`;
  const rank = x => (x.status === 'pending' ? 0 : 1);
  const list = [...(tab === 'orders' ? requests : accounts)].sort((a, b) => rank(a) - rank(b));
  const n = l => l.filter(x => x.status === 'pending').length;
  return `<div class="tabs"><button class="${tab === 'orders' ? 'on' : ''}" data-act="olTab" data-k="orders">Orders (${n(requests)} new)</button><button class="${tab === 'customers' ? 'on' : ''}" data-act="olTab" data-k="customers">Customers (${n(accounts)} waiting)</button></div>
    ${list.length ? list.map(tab === 'orders' ? orderCard : accountCard).join('') : `<div class="card">${emptyState('inbox', 'Nothing here yet', 'Requests from your customers appear here.')}</div>`}
    <button class="btn sm ghost" data-act="olReload">${icon('refresh-cw')}Refresh</button>`;
}

async function run(fn, args, done) {
  const { error } = await S.getClient().rpc(fn, args);
  if (error) throw new Error(error.message);
  toast(done, 'ok'); S.syncNow(); await load();
}
const attempt = p => p.catch(e => { toast(e.message, 'error'); load(); });

actions.olTab = el => { tab = el.dataset.k; actions.rerender(); };
actions.olReload = () => { loaded = false; actions.rerender(); load(); };
actions.olApprove = async el => {
  const a = accounts.find(x => x.id === el.dataset.id); if (!a) return;
  const { data, error } = await S.getClient().from('customers').select('id,full_name,customer_code').eq('phone_norm', phoneNorm(a.phone)).is('deleted_at', null);
  if (error) return toast('Could not check your customer list. Check your connection.', 'error');
  openForm({
    title: 'Approve customer', submitText: 'Approve',
    top: `<p class="small">Only approve after you have confirmed by call or WhatsApp that <b>${esc(a.full_name)}</b> (${esc(a.phone)}) is really the person who registered. They will be able to see the measurements on the record you choose.</p>`,
    values: { customer: data[0]?.id || 'new' },
    fields: [{ name: 'customer', label: 'Customer record', type: 'select', required: true, options: [...data.map(c => [c.id, `${c.full_name} (${c.customer_code})`]), ['new', 'Create a new customer']] }],
    onSubmit: v => run('decide_customer_account', { p_id: a.id, p_approve: true, p_customer_id: v.customer === 'new' ? null : v.customer }, 'Customer approved'),
  });
};
actions.olBlock = async el => {
  if (!await confirmDialog('This phone will not be able to see any measurements or orders.', { confirmText: 'Yes', danger: true })) return;
  attempt(run('decide_customer_account', { p_id: el.dataset.id, p_approve: false }, 'Done'));
};
actions.olAccept = el => {
  const r = requests.find(x => x.id === el.dataset.id); if (!r) return;
  openForm({
    title: 'Accept and schedule', submitText: 'Accept order', values: { delivery: r.needed_by || '' },
    top: `<p class="small">The customer will see this delivery date.${r.needed_by ? ` They need it by <b>${esc(fdate(r.needed_by))}</b>.` : ''}</p>`,
    fields: [{ name: 'delivery', label: 'Delivery date', type: 'date', required: true }],
    onSubmit: v => run('decide_order_request', { p_id: r.id, p_accept: true, p_delivery: v.delivery }, 'Order saved with delivery date'),
  });
};
actions.olDelete = async el => {
  const r = requests.find(x => x.id === el.dataset.id); if (!r) return;
  const msg = r.order_id ? 'Remove this request from the list? The order itself stays under Orders, where you can delete it.' : 'Delete this request? The customer will no longer see it. This cannot be undone.';
  if (!await confirmDialog(msg, { title: 'Delete request', confirmText: 'Delete', danger: true })) return;
  const c = S.getClient();
  const { data, error } = await c.from('order_requests').delete().eq('id', r.id).select('id');
  if (error || !data?.length) return toast('Could not delete. Check your connection.', 'error');
  // Keep the pictures if an order was made from the request.
  if (!r.order_id && r.images?.length) await c.storage.from(BUCKET).remove(r.images);
  toast('Deleted', 'ok'); await load();
};
actions.olReject = el => openForm({
  title: 'Reject request', submitText: 'Reject', danger: true,
  fields: [{ name: 'reason', label: 'Reason (the customer will see this)', type: 'textarea', rows: 2 }],
  onSubmit: v => run('decide_order_request', { p_id: el.dataset.id, p_accept: false, p_reason: v.reason }, 'Request rejected'),
});

export const routes = { online: { title: 'Online requests', nav: 'more', allow: allowed, render, mount: () => { if (!loaded) load(); }, back: '#/more' } };
