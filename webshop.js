// Website price guide, opening hours, location and customer reviews (owner, online only).
import * as S from './store.js';
import { esc, money, fdatetime } from './util.js';
import { icon, actions, toast, badge, emptyState, confirmDialog, openForm } from './ui.js';
import { listStore } from './webteam.js';

const prices = listStore('price_items', [['sort', true], ['created_at', true]]);
const info = listStore('shop_info', [['id', true]]);
const reviews = listStore('reviews', [['created_at', false]]);
const db = () => S.getClient();
const fail = 'Could not save. Check your connection.';

const renderPrices = () => prices.view(() => {
  const s = info.rows[0] || {};
  return `<div class="card" style="margin-bottom:12px"><div class="row spread"><b>Hours and location</b><button class="btn sm" data-act="wsInfo">${icon('pencil')}Edit</button></div>
      <dl class="kv" style="margin-top:8px"><dt>Address</dt><dd>${esc(s.address || '—')}</dd><dt>Hours</dt><dd style="white-space:pre-line">${esc(s.hours || '—')}</dd><dt>Map search</dt><dd>${esc(s.map_query || '—')}</dd></dl></div>
    <button class="btn primary block" data-act="wsAdd" style="margin-bottom:12px">${icon('plus')}Add a price</button>
    ${prices.rows.length ? prices.rows.map(p => `<div class="card" style="margin-bottom:10px"><div class="row spread"><b>${esc(p.item)}</b><b>from ${money(p.price_from)}</b></div>${p.note ? `<div class="small muted">${esc(p.note)}</div>` : ''}
      <div class="btn-row" style="margin-top:8px"><button class="btn sm" data-act="wsEdit" data-id="${p.id}">${icon('pencil')}Edit</button><button class="btn sm danger" data-act="wsRemove" data-id="${p.id}">${icon('trash-2')}Remove</button></div></div>`).join('') : `<div class="card">${emptyState('tag', 'No prices yet', 'Prices you add show on your website’s Services page.')}</div>`}`;
});

actions.wsInfo = () => {
  const s = info.rows[0] || {};
  openForm({
    title: 'Hours and location', submitText: 'Save', values: s,
    fields: [
      { name: 'address', label: 'Shop address' },
      { name: 'hours', label: 'Opening hours', type: 'textarea', rows: 3, placeholder: 'e.g. Monday to Saturday, 9am to 6pm' },
      { name: 'map_query', label: 'Where the map should point', placeholder: 'e.g. a landmark near your shop, Minna' },
    ],
    onSubmit: async v => {
      const cut = (x, n) => String(x || '').trim().slice(0, n) || null;
      const { error } = await db().from('shop_info').update({ address: cut(v.address, 200), hours: cut(v.hours, 300), map_query: cut(v.map_query, 200) }).eq('id', 1);
      if (error) throw new Error(fail);
      toast('Saved. The website is updated.', 'ok'); info.load();
    },
  });
};
function priceForm(p) {
  openForm({
    title: p ? 'Edit price' : 'Add a price', submitText: 'Save', values: p || { sort: prices.rows.length + 1 },
    fields: [
      { name: 'item', label: 'What you sew', required: true, placeholder: 'e.g. Simple gown' },
      { name: 'price_from', label: 'Starting price (₦)', type: 'number', min: 0, required: true },
      { name: 'note', label: 'Note (optional)', placeholder: 'e.g. Without fabric' },
      { name: 'sort', label: 'Order on the list', type: 'number', min: 1 },
    ],
    onSubmit: async v => {
      if (v.item.trim().length < 2) throw new Error('Enter what you sew.');
      const row = { item: v.item.trim(), price_from: Number(v.price_from), note: String(v.note || '').trim().slice(0, 120) || null, sort: Number(v.sort) || 100 };
      const { error } = p ? await db().from('price_items').update(row).eq('id', p.id) : await db().from('price_items').insert(row);
      if (error) throw new Error(fail);
      toast('Saved. The website is updated.', 'ok'); prices.load();
    },
  });
}
actions.wsAdd = () => priceForm(null);
actions.wsEdit = el => priceForm(prices.rows.find(p => p.id === el.dataset.id));
actions.wsRemove = async el => {
  if (!await confirmDialog('Remove this price from the website?', { confirmText: 'Remove', danger: true })) return;
  const { error } = await db().from('price_items').delete().eq('id', el.dataset.id);
  if (error) return toast('Could not remove.', 'error');
  prices.load();
};

const LABEL = { pending: ['Waiting for you', 'gold'], approved: ['On website', 'green'], hidden: ['Hidden', 'grey'] };
const renderReviews = () => reviews.view(() => reviews.rows.length ? reviews.rows.map(r => `<div class="card" style="margin-bottom:10px"><div class="row spread"><b>${esc(r.name)}</b>${badge(...LABEL[r.status])}</div>
  <div class="gold" aria-label="${r.rating} out of 5">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</div><p class="small" style="margin:6px 0">${esc(r.comment)}</p><div class="small muted">${fdatetime(r.created_at)}</div>
  <div class="btn-row" style="margin-top:8px">${r.status !== 'approved' ? `<button class="btn sm primary" data-act="wsReview" data-id="${r.id}" data-k="approved">${icon('check')}Show on website</button>` : `<button class="btn sm" data-act="wsReview" data-id="${r.id}" data-k="hidden">Hide</button>`}<button class="btn sm danger" data-act="wsReviewDel" data-id="${r.id}">${icon('trash-2')}Delete</button></div></div>`).join('')
  : `<div class="card">${emptyState('star', 'No reviews yet', 'Send customers to the Reviews page on your website.')}</div>`);
actions.wsReview = async el => {
  const { error } = await db().from('reviews').update({ status: el.dataset.k }).eq('id', el.dataset.id);
  if (error) return toast(fail, 'error');
  toast(el.dataset.k === 'approved' ? 'Now showing on your website' : 'Hidden', 'ok'); reviews.load();
};
actions.wsReviewDel = async el => {
  if (!await confirmDialog('Delete this review?', { confirmText: 'Delete', danger: true })) return;
  const { error } = await db().from('reviews').delete().eq('id', el.dataset.id);
  if (error) return toast('Could not delete.', 'error');
  reviews.load();
};

export const routes = {
  prices: { title: 'Prices and location', nav: 'more', allow: () => S.isOwner(), render: renderPrices, mount: () => { if (!prices.loaded) prices.load(); if (!info.loaded) info.load(); }, back: '#/more' },
  reviews: { title: 'Customer reviews', nav: 'more', allow: () => S.isOwner(), render: renderReviews, mount: () => { if (!reviews.loaded) reviews.load(); }, back: '#/more' },
};
