// Profile photos for staff and owner: cropped square, kept small so it also shows offline.
import * as S from './store.js';
import * as idb from './idb.js';
import * as P from './paydata.js';
import { esc } from './util.js';
import { icon, actions, inputs, avatar, toast, refreshIcons } from './ui.js';

const rowOf = id => S.cache.profiles.get(id) || P.person(id);
export const photoOf = id => { const row = rowOf(id); return (row ? row.avatar : id === S.state.me?.id && S.state.me.avatar) || ''; };
export const person = (p, big) => {
  const html = avatar(p?.full_name || p?.email, p?.avatar || photoOf(p?.id));
  return big ? html.replace('class="avatar', 'class="avatar big') : html;
};

// Photo with change / remove buttons, used in Settings and Staff management.
export const photoEditor = p => `<div class="row photo-edit" data-photo="${esc(p.id)}" style="margin-bottom:10px">${person(p, true)}<div class="btn-row">
  <label class="btn sm">${icon('camera')}${p.avatar ? 'Change photo' : 'Add photo'}<input type="file" accept="image/*" data-change="setPhoto" data-id="${esc(p.id)}" hidden></label>
  ${p.avatar ? `<button type="button" class="btn sm ghost" data-act="removePhoto" data-id="${esc(p.id)}">Remove</button>` : ''}</div></div>`;

async function squareDataUrl(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('This picture cannot be read. Use a JPG or PNG photo.')); i.src = url; });
    const side = Math.min(img.width, img.height); const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
    // Faces sit near the top of a tall photo, so crop a little above the middle.
    g.drawImage(img, (img.width - side) / 2, (img.height - side) * 0.3, side, side, 0, 0, 256, 256);
    return c.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}

async function store(id, value) {
  if (!navigator.onLine) throw new Error('Connect to the internet to change a photo.');
  const { data, error } = await S.getClient().from('profiles').update({ avatar: value }).eq('id', id).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('You are not allowed to change this photo.');
  const row = S.cache.profiles.get(id); if (row) row.avatar = value;
  const pay = P.DATA.people.find(x => x.id === id); if (pay) pay.avatar = value;
  if (id === S.state.me.id) { S.state.me.avatar = value; await idb.setMeta('me', S.state.me); }
  document.querySelectorAll(`[data-photo="${CSS.escape(id)}"]`).forEach(el => { el.outerHTML = photoEditor({ ...rowOf(id), id, avatar: value }); });
  refreshIcons(); S.syncNow();
}

inputs.setPhoto = async el => {
  const file = el.files?.[0]; if (!file) return;
  try { await store(el.dataset.id, await squareDataUrl(file)); toast('Photo saved', 'ok'); }
  catch (e) { toast(e.message || 'Could not save the photo.', 'error'); }
};
actions.removePhoto = async el => {
  try { await store(el.dataset.id, null); toast('Photo removed', 'ok'); }
  catch (e) { toast(e.message || 'Could not remove the photo.', 'error'); }
};
