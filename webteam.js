// Website staff page and tailoring training applications (online only, read straight from Supabase).
import * as S from './store.js';
import { CONFIG } from './config.js';
import { esc, money, fdatetime, waLink, uuid, compressImage } from './util.js';
import { makeTrainee, trainees } from './trainees.js';
import { icon, actions, inputs, toast, badge, emptyState, confirmDialog, openForm, avatar } from './ui.js';

const BUCKET = 'nojamus-posts';
const photoUrl = p => `${CONFIG.SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${p}`;
const STATUSES = [['new', 'New'], ['contacted', 'Contacted'], ['accepted', 'Accepted'], ['declined', 'Declined']];
const TONE = { new: 'gold', contacted: 'blue', accepted: 'green', declined: 'dark' };

// One small online list: loads from a table, remembers it, and reports errors.
export function listStore(table, order) {
  const st = { rows: [], loaded: false, err: '' };
  st.load = async () => {
    try {
      let q = S.getClient().from(table).select('*');
      for (const [col, asc] of order) q = q.order(col, { ascending: asc });
      const { data, error } = await q.limit(300);
      if (error) throw error;
      st.rows = data || []; st.err = '';
    } catch (e) { st.err = S.isNetworkError(e) ? 'You are offline. Connect to the internet.' : (e.message || 'Could not load.'); }
    st.loaded = true; actions.rerender();
  };
  st.reload = () => { st.loaded = false; actions.rerender(); st.load(); };
  st.view = body => !st.loaded ? '<div class="card muted">Loading…</div>'
    : st.err ? `<div class="alert red">${esc(st.err)}</div><button class="btn sm" data-act="wtReload" data-k="${table}">${icon('refresh-cw')}Try again</button>`
      : `${body()}<button class="btn sm ghost" data-act="wtReload" data-k="${table}">${icon('refresh-cw')}Refresh</button>`;
  return st;
}
const team = listStore('team_members', [['sort', true], ['created_at', true]]);
const apps = listStore('training_applications', [['created_at', false]]);
const plans = listStore('training_plans', [['months', true]]);
actions.wtReload = el => (el.dataset.k === 'team_members' ? team : apps).reload();

// ---------------------------------------------------------------- staff on the website
const teamCard = m => `<div class="card" style="margin-bottom:10px"><div class="row spread"><div class="row">${avatar(m.name, m.photo_path ? photoUrl(m.photo_path) : '')}<div><b>${esc(m.name)}</b><div class="small muted">${esc(m.position)}</div></div></div>${m.visible ? '' : badge('Hidden', 'grey')}</div>
  <div class="btn-row" style="margin-top:8px"><button class="btn sm" data-act="wtEdit" data-id="${m.id}">${icon('pencil')}Edit</button><button class="btn sm danger" data-act="wtRemove" data-id="${m.id}">${icon('trash-2')}Remove</button></div></div>`;

const renderTeam = () => team.view(() => `<p class="small muted">These people show on the <b>Our Team</b> page of your website. This does not change who can log in to this app.</p>
  <button class="btn primary block" data-act="wtAdd" style="margin-bottom:12px">${icon('user-plus')}Add staff</button>
  ${team.rows.length ? team.rows.map(teamCard).join('') : `<div class="card">${emptyState('users', 'No staff on the website yet')}</div>`}`);

function teamForm(m) {
  openForm({
    title: m ? 'Edit staff' : 'Add staff', submitText: 'Save',
    values: m || { visible: true, sort: team.rows.length + 1 },
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'position', label: 'Position', required: true, placeholder: 'e.g. Head tailor' },
      { name: 'about', label: 'About (optional)', type: 'textarea', rows: 2 },
      { type: 'html', html: '<div class="field full"><label>Photo (optional)</label><input type="file" name="photo" accept="image/*"></div>' },
      { name: 'sort', label: 'Order on the page (1 shows first)', type: 'number', min: 1 },
      { name: 'visible', label: 'Show on the website', type: 'checkbox' },
    ],
    onSubmit: async (v, form) => {
      if (v.name.trim().length < 2 || v.position.trim().length < 2) throw new Error('Enter the name and position.');
      const c = S.getClient(); const file = form.elements.photo.files[0];
      let photo = m?.photo_path || null;
      if (file) {
        photo = `team/${uuid()}.jpg`;
        const up = await c.storage.from(BUCKET).upload(photo, await compressImage(file, 1200), { contentType: 'image/jpeg' });
        if (up.error) throw new Error('The photo could not be uploaded. Check your connection.');
      }
      const row = { name: v.name.trim(), position: v.position.trim(), about: String(v.about || '').trim().slice(0, 300) || null, photo_path: photo, sort: Number(v.sort) || 100, visible: !!v.visible };
      const { error } = m ? await c.from('team_members').update(row).eq('id', m.id) : await c.from('team_members').insert(row);
      if (error) throw new Error('Could not save. Check your connection.');
      if (file && m?.photo_path) await c.storage.from(BUCKET).remove([m.photo_path]);
      toast('Saved. The website is updated.', 'ok'); team.load();
    },
  });
}
actions.wtAdd = () => teamForm(null);
actions.wtEdit = el => teamForm(team.rows.find(m => m.id === el.dataset.id));
actions.wtRemove = async el => {
  const m = team.rows.find(x => x.id === el.dataset.id); if (!m) return;
  if (!await confirmDialog(`Remove ${m.name} from the website?`, { confirmText: 'Remove', danger: true })) return;
  const c = S.getClient();
  const { error } = await c.from('team_members').delete().eq('id', m.id);
  if (error) return toast('Could not remove. Check your connection.', 'error');
  if (m.photo_path) await c.storage.from(BUCKET).remove([m.photo_path]);
  toast('Removed', 'ok'); team.load();
};

// ---------------------------------------------------------------- training applications
function appCard(a) {
  const rows = [['Duration', a.duration_months && `${a.duration_months} months`], ['Fee', a.fee && money(a.fee)], ['Paid', money(a.amount_paid)], ['Balance', a.fee && money(Math.max(0, a.fee - a.amount_paid))], ['Rules', a.agreed_rules && 'Agreed and signed'], ['Emergency', a.emergency_name && `${a.emergency_name} ${a.emergency_phone || ''}`], ['Age', a.age], ['Gender', a.gender], ['Address', a.address], ['Education', a.education], ['Experience', a.experience], ['Can start', a.start_when], ['Guardian', a.guardian_name && `${a.guardian_name}, ${a.guardian_phone}`], ['Applied', fdatetime(a.created_at)]].filter(([, v]) => v);
  const wa = waLink(a.phone);
  return `<div class="card" style="margin-bottom:10px"><div class="row spread"><b>${esc(a.full_name)}</b>${badge(STATUSES.find(s => s[0] === a.status)?.[1] || a.status, TONE[a.status] || 'grey')}</div>
    <dl class="kv" style="margin-top:6px">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    ${a.reason ? `<p class="small">${esc(a.reason)}</p>` : ''}
    <div class="btn-row"><a class="btn sm" href="tel:${esc(String(a.phone).replace(/[^\d+]/g, ''))}">${icon('phone')}Call</a>${wa ? `<a class="btn sm" target="_blank" rel="noopener" href="${esc(wa)}">${icon('message-circle')}WhatsApp</a>` : ''}${trainees.rows.some(t => t.application_id === a.id) ? `<a class="btn sm" href="#/trainees">${icon('check')}In trainee register</a>` : `<button class="btn sm" data-act="wtAppPay" data-id="${a.id}">${icon('banknote')}Fee &amp; payment</button><button class="btn sm primary" data-act="wtMake" data-id="${a.id}">${icon('user-plus')}Make trainee</button>`}<button class="btn sm danger" data-act="wtAppDel" data-id="${a.id}">${icon('trash-2')}Delete</button></div>
    <label class="small muted" style="display:block;margin-top:8px">Status<select data-change="wtAppStatus" data-id="${a.id}">${STATUSES.map(([k, l]) => `<option value="${k}" ${a.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>`;
}
const priceCard = () => S.isOwner() && plans.rows.length ? `<div class="card" style="margin-bottom:12px"><div class="row spread"><div><b>Training prices</b><div class="small muted">${plans.rows.map(p => `${p.months} months: ${money(p.fee)}`).join(' · ')}</div></div><button class="btn sm" data-act="wtPrices">${icon('pencil')}Edit</button></div></div>` : '';
actions.wtPrices = () => openForm({
  title: 'Training prices', submitText: 'Save', values: Object.fromEntries(plans.rows.map(p => ['m' + p.months, p.fee])),
  fields: plans.rows.map(p => ({ name: 'm' + p.months, label: `${p.months} months (₦)`, type: 'number', min: 1, required: true, inputmode: 'decimal' })),
  onSubmit: async v => {
    for (const p of plans.rows) {
      const { error } = await S.getClient().from('training_plans').update({ fee: Number(v['m' + p.months]) }).eq('months', p.months);
      if (error) throw new Error('Could not save. Check your connection.');
    }
    toast('Prices saved. The website is updated.', 'ok'); plans.load();
  },
});
const renderApps = () => apps.view(() => priceCard() + (apps.rows.length ? apps.rows.map(appCard).join('') : `<div class="card">${emptyState('graduation-cap', 'No applications yet', 'People who apply on your website appear here.')}</div>`));
inputs.wtAppStatus = async el => {
  const { error } = await S.getClient().from('training_applications').update({ status: el.value }).eq('id', el.dataset.id);
  if (error) toast('Could not update the status.', 'error'); else toast('Status updated', 'ok');
  apps.load();
};
actions.wtAppPay = el => {
  const a = apps.rows.find(x => x.id === el.dataset.id); if (!a) return;
  openForm({
    title: 'Training fee', submitText: 'Save', values: { fee: a.fee, amount_paid: a.amount_paid },
    fields: [{ name: 'fee', label: 'Agreed fee (₦)', type: 'number', min: 0, required: true, inputmode: 'decimal' }, { name: 'amount_paid', label: 'Total paid so far (₦)', type: 'number', min: 0, required: true, inputmode: 'decimal' }],
    onSubmit: async v => {
      const { error } = await S.getClient().from('training_applications').update({ fee: Number(v.fee), amount_paid: Number(v.amount_paid) }).eq('id', a.id);
      if (error) throw new Error('Could not save. Check your connection.');
      toast('Saved', 'ok'); apps.load();
    },
  });
};
actions.wtMake = async el => {
  const a = apps.rows.find(x => x.id === el.dataset.id); if (!a) return;
  if (!await confirmDialog(`Add ${a.full_name} to the trainee register, starting today?`, { confirmText: 'Make trainee' })) return;
  try { await makeTrainee(a); apps.load(); } catch (e) { toast(e.message, 'error'); }
};
actions.wtAppDel = async el => {
  const a = apps.rows.find(x => x.id === el.dataset.id); if (!a) return;
  if (!await confirmDialog(`Delete the application from ${a.full_name}? This cannot be undone.`, { confirmText: 'Delete', danger: true })) return;
  const { error } = await S.getClient().from('training_applications').delete().eq('id', a.id);
  if (error) return toast('Could not delete. Check your connection.', 'error');
  toast('Deleted', 'ok'); apps.load();
};

export const routes = {
  webteam: { title: 'Website staff', nav: 'more', allow: () => S.isOwner(), render: renderTeam, mount: () => { if (!team.loaded) team.load(); }, back: '#/more' },
  applications: { title: 'Training applications', nav: 'more', allow: () => S.can('manage_appointments'), render: renderApps, mount: () => { if (!apps.loaded) apps.load(); if (!plans.loaded) plans.load(); if (!trainees.loaded) trainees.load(); }, back: '#/more' },
};
