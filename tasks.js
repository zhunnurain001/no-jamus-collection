// Assigned work: the owner gives a job with its pay; staff mark it done and the pay is added to their earnings.
import * as S from './store.js';
import { esc, money, fdate, uuid, compressImage } from './util.js';
import { icon, actions, openForm, confirmDialog, toast, emptyState, go } from './ui.js';
import * as P from './paydata.js';

const D = P.DATA;
const BUCKET = 'nojamus-tasks';
const STATE = { assigned: ['Not seen yet', 'amber'], seen: ['In progress', 'blue'], done: ['Done', 'green'], cancelled: ['Cancelled', 'grey'] };
let filter = 'open';
const isOpen = t => t.status === 'assigned' || t.status === 'seen';
const visible = () => D.tasks.filter(t => S.isOwner() || t.staff_id === S.state.me.id);
const stateOf = t => (t.status === 'assigned' && !S.isOwner() ? ['New', 'red'] : STATE[t.status]);
const row = t => `<a class="item" href="#/tasks/${t.id}"><div class="grow"><div class="t">${esc(t.title)}</div><div class="s">${S.isOwner() ? esc(P.nameOf(t.staff_id)) + ' · ' : ''}${t.due_date ? 'Due ' + fdate(t.due_date) : fdate(t.created_at)}</div></div><div class="right"><b>${money(t.amount)}</b><br>${P.pill(stateOf(t))}</div></a>`;

function list() {
  const opts = [['open', 'Open'], ['done', 'Done'], ['all', 'All']];
  const rows = visible().filter(t => filter === 'all' || (filter === 'open' ? isOpen(t) : t.status === 'done'));
  return `${S.isOwner() ? `<button class="btn primary block" data-act="tkNew">${icon('plus')}Assign a task</button>` : ''}
    <div class="chips">${opts.map(([k, l]) => `<button class="chip ${filter === k ? 'on' : ''}" data-act="tkFilter" data-k="${k}">${l}</button>`).join('')}</div>
    <div class="card"><div class="list">${rows.length ? rows.map(row).join('') : emptyState('scissors', 'No tasks here')}</div></div>`;
}

function one(id) {
  const t = visible().find(x => x.id === id);
  if (!t) return `<div class="card">${emptyState('search-x', 'Task not found')}</div>`;
  return `<div class="card"><div class="row spread"><h3 style="margin:0">${esc(t.title)}</h3>${P.pill(stateOf(t))}</div>
    ${t.details ? `<p style="white-space:pre-wrap">${esc(t.details)}</p>` : ''}
    <dl class="kv"><dt>Reference</dt><dd>${t.ref}</dd>${S.isOwner() ? `<dt>Staff</dt><dd>${esc(P.nameOf(t.staff_id))}</dd>` : ''}<dt>Pay</dt><dd><b>${money(t.amount)}</b></dd>${t.order_ref ? `<dt>Order</dt><dd>${esc(t.order_ref)}</dd>` : ''}${t.due_date ? `<dt>Due</dt><dd>${fdate(t.due_date)}</dd>` : ''}<dt>Seen</dt><dd>${t.seen_at ? fdate(t.seen_at) : 'Not yet'}</dd>${t.done_at ? `<dt>Finished</dt><dd>${fdate(t.done_at)}</dd>` : ''}</dl>
    ${(t.media || []).map(m => `<div data-media="${esc(m.path)}" data-type="${esc(m.type)}" style="margin-top:10px" class="muted small">Loading file…</div>`).join('')}
    ${!S.isOwner() && isOpen(t) ? `<button class="btn primary block" style="margin-top:12px" data-act="tkDone" data-id="${t.id}">${icon('check')}I have finished this</button>` : ''}
    ${S.isOwner() && isOpen(t) ? `<button class="btn danger block" style="margin-top:12px" data-act="tkCancel" data-id="${t.id}">Cancel task</button>` : ''}
    ${S.isOwner() && t.status === 'done' ? D.earns.filter(e => e.request_id === t.id).map(e => `<div style="margin-top:12px">${P.cancelBtn(e)}</div>`).join('') : ''}</div>`;
}

const render = ctx => P.view(() => D.tasksMissing
  ? `<div class="alert">${S.isOwner() ? 'One setup step is left: run <b>supabase/tasks.sql</b> in Supabase → SQL Editor, then tap Refresh.' : 'Tasks are not switched on yet. Ask the CEO.'}</div>`
  : ctx.parts[1] ? one(ctx.parts[1]) : list());

async function showMedia(el) {
  const { data, error } = await P.db().storage.from(BUCKET).createSignedUrl(el.dataset.media, 3600);
  if (error || !data) { el.textContent = 'File could not load.'; return; }
  const u = esc(data.signedUrl); const type = el.dataset.type;
  el.innerHTML = type.startsWith('image/') ? `<a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="Task photo" class="work-photo"></a>`
    : type.startsWith('audio/') ? `<audio controls preload="metadata" src="${u}" style="width:100%"></audio>`
    : `<video controls playsinline preload="metadata" src="${u}" style="width:100%;border-radius:12px"></video>`;
}
const mount = (view, ctx) => {
  P.keepFresh();
  view.querySelectorAll('[data-media]').forEach(showMedia);
  const t = !S.isOwner() && D.tasks.find(x => x.id === ctx.parts[1] && x.status === 'assigned');
  if (t && navigator.onLine) P.rpc('task_seen', { p_id: t.id }).then(() => { t.status = 'seen'; t.seen_at = new Date().toISOString(); actions.rerender(); }).catch(() => {});
};

actions.tkFilter = el => { filter = el.dataset.k; actions.rerender(); };
actions.tkDone = async el => {
  const t = D.tasks.find(x => x.id === el.dataset.id);
  if (!(await confirmDialog(`Is "${t.title}" finished? ${money(t.amount)} will be added to your earnings.`, { confirmText: 'Yes, finished' }))) return;
  try { await P.rpc('task_done', { p_id: t.id }); toast(`${money(t.amount)} added to your earnings`, 'ok'); await P.refresh(); } catch (e) { toast(e.message, 'error'); }
};
actions.tkCancel = async el => {
  if (!(await confirmDialog('Cancel this task? The staff member will not be paid for it.', { confirmText: 'Cancel task', cancelText: 'Keep it', danger: true }))) return;
  try { await P.rpc('task_cancel', { p_id: el.dataset.id }); toast('Task cancelled', 'ok'); await P.refresh(); } catch (e) { toast(e.message, 'error'); }
};

actions.tkNew = async () => {
  if (!navigator.onLine) return toast('Connect to the internet to assign a task.', 'error');
  await P.load();
  const staff = P.staffList().filter(p => p.is_active);
  if (!staff.length) return toast('Add or activate a staff account first.', 'error');
  const orders = S.rows('orders').filter(o => !['delivered', 'cancelled'].includes(String(o.status).toLowerCase()));
  const id = uuid(); const sent = new Map(); // same ids if Assign is pressed again
  openForm({
    title: 'Assign a task', submitText: 'Assign',
    fields: [
      { name: 'staff', label: 'Staff member', type: 'select', required: true, options: [['', 'Choose…'], ...staff.map(p => [p.id, p.full_name || p.email])] },
      { name: 'title', label: 'Task', required: true, placeholder: 'e.g. Sew blue gown' },
      { name: 'details', label: 'What should they do?', type: 'textarea' },
      { name: 'order_ref', label: 'Order (if any)', type: 'select', options: orders.map(o => [`${o.order_number} ${o.style_name || ''}`.trim(), `${o.order_number} ${o.style_name || ''}`]) },
      { name: 'amount', label: 'Pay (₦)', type: 'number', required: true, min: 1, inputmode: 'decimal', half: true, full: false },
      { name: 'due', label: 'Finish by', type: 'date', half: true, full: false },
      { type: 'html', html: '<div class="field full"><label for="f_files">Photos, voice notes or videos</label><input id="f_files" name="files" type="file" multiple accept="image/*,audio/*,video/*"><small class="hint">Record your voice note on the phone first, then pick it here. Up to 50 MB each.</small></div>' },
    ],
    onSubmit: async (v, form) => {
      const files = [...form.elements.files.files];
      if (files.length > 6) throw new Error('Choose 6 files or fewer.');
      if (files.some(f => !/^(image|audio|video)\//.test(f.type))) throw new Error('Choose only photos, voice notes or videos.');
      if (files.some(f => !f.type.startsWith('image/') && f.size > 52428800)) throw new Error('One file is over 50 MB. Send a shorter video.');
      const media = [];
      for (const f of files) {
        if (!sent.has(f)) {
          const img = f.type.startsWith('image/');
          const ext = img ? 'jpg' : (f.name.split('.').pop() || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 5);
          const path = `${v.staff}/${id}/${uuid()}.${ext}`; const type = img ? 'image/jpeg' : f.type;
          const up = await P.db().storage.from(BUCKET).upload(path, img ? await compressImage(f, 1400, 0.8) : f, { contentType: type });
          if (up.error) throw new Error('A file did not upload. Check your connection and try again.');
          sent.set(f, { path, type, staff: v.staff });
        }
        const m = sent.get(f);
        if (m.staff !== v.staff) throw new Error('You changed the staff member. Close this form and start again.');
        media.push({ path: m.path, type: m.type });
      }
      await P.rpc('task_assign', { p_id: id, p_staff: v.staff, p_title: v.title, p_details: v.details, p_order_ref: v.order_ref, p_amount: v.amount, p_due: v.due, p_media: media });
      toast('Task assigned', 'ok'); await P.refresh(); go('#/tasks');
    },
  });
};

export const routes = { tasks: { title: () => (S.isOwner() ? 'Assign work' : 'My tasks'), nav: 'more', render, mount, back: ctx => (ctx.parts[1] ? '#/tasks' : '#/more') } };
