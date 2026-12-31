// Website bookings: requests sent from the public website (online only, read straight from Supabase).
import * as S from './store.js';
import { esc, fdate, fdatetime, phoneNorm, waLink, newCustomerCode, todayStr, uuid } from './util.js';
import { icon, actions, inputs, toast, badge, emptyState, confirmDialog } from './ui.js';
import { openApptForm } from './schedule.js';

const STATUSES = [['new', 'New'], ['contacted', 'Contacted'], ['confirmed', 'Confirmed'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
const TONE = { new: 'gold', contacted: 'blue', confirmed: 'green', completed: 'grey', cancelled: 'dark' };
let pics = {};
let list = [], filter = 'new', loaded = false, err = '';
let newCount = 0, lastSeen = null;
export const newBookings = () => newCount;

// Quietly checks for new website requests (every minute while the app is open and online).
async function check() {
  try {
    if (!S.state.me || !S.can('manage_appointments') || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    const { data, error } = await S.getClient().from('booking_requests').select('id,full_name').eq('status', 'new');
    if (error) return;
    const n = data.length;
    if (lastSeen !== null && n > lastSeen) toast(`New website booking: ${data[data.length - 1].full_name}`, 'ok', 6000);
    const changed = n !== newCount; lastSeen = n; newCount = n;
    if (changed && !document.hidden) actions.rerender();
  } catch { /* ignore: offline or signed out */ }
}
setTimeout(check, 4000);
setInterval(check, 60000);

async function load() {
  try {
    const { data, error } = await S.getClient().from('booking_requests').select('*').order('created_at', { ascending: false }).limit(300);
    if (error) throw error;
    list = data || []; err = '';
    const paths = list.flatMap(b => b.images || []);
    if (paths.length) {
      const { data: links } = await S.getClient().storage.from('nojamus-requests').createSignedUrls(paths, 3600);
      pics = Object.fromEntries((links || []).map(l => [l.path, l.signedUrl]));
    } newCount = list.filter(b => b.status === 'new').length; lastSeen = newCount;
  } catch (e) {
    err = S.isNetworkError(e) ? 'You are offline. Connect to the internet to load website bookings.' : (e.message || 'Could not load bookings.');
  }
  loaded = true;
  actions.rerender();
}

function card(b) {
  const rows = [['Style', b.style_title || 'Own idea'], ['Occasion', b.occasion], ['Wants to meet', b.preferred_date && fdate(b.preferred_date)], ['Needed by', b.event_date && fdate(b.event_date)], ['Received', fdatetime(b.created_at)]].filter(([, v]) => v);
  const tel = 'tel:' + String(b.phone).replace(/[^\d+]/g, '');
  const wa = waLink(b.phone);
  return `<div class="card" style="margin-bottom:10px"><div class="row spread"><b>${esc(b.full_name)}</b>${badge(STATUSES.find(s => s[0] === b.status)?.[1] || b.status, TONE[b.status] || 'grey')}</div>
    <dl class="kv" style="margin-top:6px">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    ${b.notes ? `<p class="small">${esc(b.notes)}</p>` : ''}
    ${b.images?.length ? `<div class="row" style="flex-wrap:wrap;margin-bottom:8px">${b.images.map(p => pics[p] ? `<a href="${esc(pics[p])}" target="_blank" rel="noopener"><img src="${esc(pics[p])}" alt="Customer's picture" style="width:88px;height:88px;object-fit:cover;border-radius:8px"></a>` : '').join('')}</div>` : ''}
    <div class="btn-row"><a class="btn sm" href="${esc(tel)}">${icon('phone')}Call</a>${wa ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(wa)}">${icon('message-circle')}WhatsApp</a>` : ''}
      ${b.status !== 'cancelled' && b.status !== 'completed' && S.can('manage_appointments') ? `<button class="btn sm primary" data-act="bkAdd" data-id="${esc(b.id)}">${icon('calendar-plus')}Add customer &amp; appointment</button>` : ''}</div>
    ${S.can('delete_records') ? `<div class="btn-row" style="margin-top:8px"><button class="btn sm danger" data-act="bkDelete" data-id="${esc(b.id)}">${icon('trash-2')}Delete booking</button></div>` : ''}
    <label class="small muted" style="display:block;margin-top:8px">Status
      <select data-change="bkStatus" data-id="${esc(b.id)}">${STATUSES.map(([k, l]) => `<option value="${k}" ${b.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>`;
}

function render() {
  if (!loaded) return `<div class="card muted">Loading website bookings…</div>`;
  if (err) return `<div class="alert red">${esc(err)}</div><button class="btn sm" data-act="bkReload">${icon('refresh-cw')}Try again</button>`;
  const counts = Object.fromEntries(STATUSES.map(([k]) => [k, list.filter(b => b.status === k).length]));
  const shown = filter === 'all' ? list : list.filter(b => b.status === filter);
  return `<div class="tabs">${[['all', `All (${list.length})`], ...STATUSES.map(([k, l]) => [k, `${l} (${counts[k]})`])].map(([k, l]) => `<button class="${filter === k ? 'on' : ''}" data-act="bkFilter" data-k="${k}">${l}</button>`).join('')}</div>
    ${shown.length ? shown.map(card).join('') : `<div class="card">${emptyState('inbox', 'No bookings here', 'Requests sent from your website appear in this list.')}</div>`}
    <button class="btn sm ghost" data-act="bkReload">${icon('refresh-cw')}Refresh</button>`;
}

actions.bkFilter = el => { filter = el.dataset.k; actions.rerender(); };
actions.bkReload = () => { loaded = false; actions.rerender(); load(); };
inputs.bkStatus = async el => {
  const { error } = await S.getClient().from('booking_requests').update({ status: el.value }).eq('id', el.dataset.id);
  if (error) { toast('Could not update the status. Check your connection.', 'error'); return load(); }
  const b = list.find(x => x.id === el.dataset.id); if (b) b.status = el.value; newCount = list.filter(x => x.status === 'new').length; lastSeen = newCount;
  toast('Status updated', 'ok'); actions.rerender();
};
actions.bkDelete = async el => {
  const b = list.find(x => x.id === el.dataset.id); if (!b) return;
  if (!await confirmDialog(`Delete the booking from ${b.full_name}? This cannot be undone.`, { title: 'Delete booking', confirmText: 'Delete', danger: true })) return;
  const { data, error } = await S.getClient().from('booking_requests').delete().eq('id', b.id).select('id');
  if (error || !data?.length) return toast('Could not delete the booking. Check your connection.', 'error');
  if (b.images?.length) await S.getClient().storage.from('nojamus-requests').remove(b.images);
  toast('Booking deleted', 'ok'); await load();
};
actions.bkAdd = async el => {
  const b = list.find(x => x.id === el.dataset.id); if (!b) return;
  let cust = S.rows('customers').find(c => phoneNorm(c.phone) === phoneNorm(b.phone));
  if (!cust) {
    if (!S.can('add_customers')) return toast('You need the "add customers" permission to create this customer.', 'error');
    if (!await confirmDialog(`${b.full_name} (${b.phone}) is not a customer yet. Create them and book an appointment?`, { title: 'New customer', confirmText: 'Create & continue' })) return;
    cust = await S.save('customers', { id: uuid(), customer_code: newCustomerCode(), full_name: b.full_name, phone: b.phone, whatsapp: b.phone, registered_on: todayStr(), photo_consent: false, notes: `Booked from the website${b.style_title ? ': ' + b.style_title : ''}` });
  }
  if (b.status === 'new') {
    const { error } = await S.getClient().from('booking_requests').update({ status: 'contacted' }).eq('id', b.id);
    if (!error) b.status = 'contacted';
  }
  const note = [b.style_title && `Style: ${b.style_title}`, b.occasion && `Occasion: ${b.occasion}`, b.event_date && `Needed by ${fdate(b.event_date)}`, b.notes].filter(Boolean).join('. ');
  openApptForm({ customerId: cust.id, type: 'measurement', date: b.preferred_date || '', notes: note });
};

export const routes = { bookings: { title: 'Website bookings', nav: 'more', allow: () => S.can('manage_appointments'), render, mount: () => { if (!loaded) load(); }, back: '#/more' } };
