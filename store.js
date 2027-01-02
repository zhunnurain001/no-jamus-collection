// ============================================================================
// Data layer: Supabase auth + IndexedDB cache + offline outbox + sync engine.
//
// How it works
//  * Every screen reads from the local IndexedDB cache (in memory), so the app
//    is instant and works offline.
//  * Every change is written locally FIRST and put in an "outbox" queue.
//  * When online, the outbox is pushed to Supabase (in order), then changes made
//    by others are pulled down. Records use stable UUIDs, so retries never
//    create duplicates.
//  * Nothing in the outbox is ever dropped silently: failures become
//    "conflicts" that the owner can inspect and resolve.
// ============================================================================
import { CONFIG } from './config.js';
import * as idb from './idb.js';
import { uuid, newCustomerCode, newOrderNumber, newReceiptNo, phoneNorm } from './util.js';

// ---------- table registry ---------------------------------------------------
// cols = fields that may be pushed to the server (everything else is server-owned).
export const TABLES = {
  profiles: {},
  staff_permissions: {},
  customers: { cols: ['id', 'customer_code', 'full_name', 'phone', 'whatsapp', 'address', 'gender', 'photo_path', 'photo_consent', 'notes', 'registered_on', 'deleted_at'], soft: true },
  orders: { cols: ['id', 'order_number', 'customer_id', 'order_date', 'style_name', 'description', 'fabric_type', 'fabric_color', 'quantity', 'expected_delivery', 'assigned_to', 'priority', 'status', 'deleted_at'], soft: true },
  order_pricing: { cols: ['id', 'order_id', 'agreed_price'] },
  order_status_history: {},
  measurement_sessions: { cols: ['id', 'customer_id', 'taken_on', 'unit', 'notes'], insertOnly: true },
  measurement_values: { cols: ['id', 'session_id', 'field_key', 'label', 'value', 'is_custom'], insertOnly: true },
  order_media: { cols: ['id', 'order_id', 'customer_id', 'media_type', 'storage_path', 'file_name', 'mime_type', 'size_bytes', 'description', 'is_final', 'consent_confirmed', 'deleted_at'], soft: true },
  appointments: { cols: ['id', 'customer_id', 'order_id', 'appt_type', 'appt_date', 'appt_time', 'location', 'assigned_to', 'notes', 'status', 'deleted_at'], soft: true },
  payments: { cols: ['id', 'order_id', 'customer_id', 'receipt_no', 'amount', 'kind', 'paid_on', 'method', 'reference', 'notes', 'deleted_at'], soft: true },
  notifications: { cols: ['id', 'audience', 'type', 'title', 'body', 'link'] },
  activity_logs: {},
};
const PULL_ORDER = idb.DATA_TABLES;
const CODE_FIELD = { customers: ['customer_code', newCustomerCode], orders: ['order_number', newOrderNumber], payments: ['receipt_no', newReceiptNo] };
// Which local tables a user may keep (mirrors the RLS rules; used to purge cache when access is revoked)
const READ_RULES = {
  customers: () => canSeeCustomers(),
  orders: () => can('view_orders') || can('view_schedule') || can('view_payments'),
  order_pricing: () => can('view_payments'), payments: () => can('view_payments'),
  order_status_history: () => can('view_orders'), order_media: () => can('view_orders'),
  measurement_sessions: () => can('view_measurements'), measurement_values: () => can('view_measurements'),
  appointments: () => can('view_schedule'), activity_logs: () => isOwner(),
};

// ---------- state & events ---------------------------------------------------
export const state = {
  ready: false, me: null, status: 'offline', statusMsg: '', pending: 0, conflicts: 0,
  lastSync: null, uploads: {}, settings: {}, recovery: false, offlineSession: false, deviceId: null,
};
const listeners = new Set();
export const on = fn => { listeners.add(fn); return () => listeners.delete(fn); };
let emitT = null;
export function emit(kind = 'change') {
  if (kind === 'change') { clearTimeout(emitT); emitT = setTimeout(() => listeners.forEach(f => f('change')), 30); }
  else listeners.forEach(f => f(kind));
}

export const cache = {};
const ver = {}; const memo = {};
for (const t of idb.DATA_TABLES) { cache[t] = new Map(); ver[t] = 0; }
const bump = t => { ver[t]++; delete memo[t]; };
export function rows(t) {
  if (memo[t]) return memo[t];
  return (memo[t] = [...cache[t].values()].filter(r => !r.deleted_at));
}
export const allRows = t => [...cache[t].values()];
export const byId = (t, id) => { const r = cache[t].get(id); return r && !r.deleted_at ? r : null; };

// ---------- supabase client --------------------------------------------------
let sb = null;
export function getClient() {
  if (!sb) {
    if (!window.supabase) throw new Error('Supabase library failed to load. Check your internet connection and reload.');
    sb = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }
  return sb;
}
export const setClient = c => { sb = c; };
export const isConfigured = () => !/YOUR-PROJECT-REF|YOUR-ANON/.test(CONFIG.SUPABASE_URL + CONFIG.SUPABASE_ANON_KEY);

// ---------- permissions ------------------------------------------------------
export const isOwner = () => !!(state.me && state.me.is_active && state.me.role === 'owner');
export const can = p => !!(state.me && state.me.is_active && (state.me.role === 'owner' || state.me.perms?.[p]));
export const canSeeCustomers = () => ['view_customers', 'view_orders', 'view_schedule', 'view_measurements', 'view_payments'].some(can);
export const canFinance = () => can('view_payments');

// ---------- bootstrap --------------------------------------------------------
export async function bootstrap() {
  await idb.open();
  state.deviceId = (await idb.getMeta('deviceId')) || uuid();
  await idb.setMeta('deviceId', state.deviceId);
  for (const t of idb.DATA_TABLES) { cache[t] = new Map((await idb.all(t)).map(r => [r.id, r])); bump(t); }
  state.settings = (await idb.getMeta('settings')) || {};
  state.lastSync = (await idb.getMeta('lastSync')) || null;
  state.me = (await idb.getMeta('me')) || null;
  await countPending();
  state.ready = true;
}

export async function countPending() {
  state.pending = await idb.count('outbox');
  state.conflicts = await idb.count('conflicts');
  return state.pending + state.conflicts;
}

// Decide who is signed in. Returns {user, offline}
export async function restoreSession() {
  const c = getClient();
  let session = null;
  try { ({ data: { session } } = await c.auth.getSession()); } catch { /* offline */ }
  if (!session) return { user: null };
  if (navigator.onLine) {
    try { await refreshMe(); state.offlineSession = false; }
    catch (e) { if (!isNetworkError(e)) throw e; state.offlineSession = true; if (!state.me || state.me.id !== session.user.id) return { user: null }; }
  } else {
    if (state.me && state.me.id === session.user.id) state.offlineSession = true; else return { user: null };
  }
  return { user: session.user };
}

export async function refreshMe() {
  const c = getClient();
  const { data: { session } } = await c.auth.getSession();
  if (!session) throw Object.assign(new Error('Not signed in'), { auth: true });
  const uid = session.user.id;
  const { data: p, error } = await c.from('profiles').select('*').eq('id', uid).maybeSingle();
  if (error) throw error;
  if (!p) throw new Error('Your profile was not found. Ask the owner to check your account.');
  let perms = {};
  if (p.role !== 'owner') {
    const { data: sp, error: e2 } = await c.from('staff_permissions').select('*').eq('user_id', uid).maybeSingle();
    if (e2) throw e2;
    perms = sp || {};
  }
  state.me = { id: uid, email: session.user.email, full_name: p.full_name, phone: p.phone, role: p.role, is_active: p.is_active, avatar: p.avatar || null, perms };
  await idb.setMeta('me', state.me);
  await purgeUnauthorized();
  emit('change');
  return state.me;
}

async function purgeUnauthorized() {
  const m = state.me;
  for (const [t, rule] of Object.entries(READ_RULES)) {
    if (!m.is_active || !rule()) {
      if (cache[t].size) { cache[t] = new Map(); bump(t); await idb.clear(t); await idb.setMeta('cur:' + t, null); }
    }
  }
}

// ---------- auth actions -----------------------------------------------------
export async function signIn(email, password) {
  const c = getClient();
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  const prev = await idb.getMeta('me');
  if (prev && prev.id !== data.user.id) {
    if (await countPending()) {
      await c.auth.signOut();
      throw new Error(`This phone still has unsynced changes from ${prev.email}. Sign in as ${prev.email} first so they can sync.`);
    }
    await wipeLocal();
  }
  await refreshMe();
  return data.user;
}
export async function signUp(full_name, email, password) {
  const { data, error } = await getClient().auth.signUp({ email, password, options: { data: { full_name } } });
  if (error) throw error;
  return data;
}
export const resetPassword = email => getClient().auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
export async function updateMyProfile({ full_name, phone }) {
  if (!state.me) throw new Error('Not signed in');
  const patch = { full_name: String(full_name || '').trim(), phone: String(phone || '').trim() || null };
  if (patch.full_name.length < 2) throw new Error('Enter your name.');
  const { error } = await getClient().from('profiles').update(patch).eq('id', state.me.id);
  if (error) throw error;
  state.me = { ...state.me, ...patch };
  await idb.setMeta('me', state.me);
  const row = cache.profiles?.get(state.me.id); if (row) { row.full_name = patch.full_name; row.phone = patch.phone; }
  emit('change');
}
export async function updatePassword(pw) { const { error } = await getClient().auth.updateUser({ password: pw }); if (error) throw error; }

export async function logout({ force = false } = {}) {
  if (await countPending()) {
    if (navigator.onLine) await syncNow();
    if (await countPending() && !force) {
      throw new Error('You have changes that are not synced yet. Connect to the internet and sync before logging out.');
    }
  }
  try { await getClient().auth.signOut(); } catch { /* ignore */ }
  await wipeLocal();
  state.me = null;
  emit('auth');
}
export async function wipeLocal() {
  await idb.clearAll(['deviceId']);
  for (const t of idb.DATA_TABLES) { cache[t] = new Map(); bump(t); }
  state.settings = {}; state.lastSync = null; state.pending = 0; state.conflicts = 0;
}
export async function exportUnsynced() {
  return { app: 'nojamus-unsynced', created_at: new Date().toISOString(), outbox: await idb.all('outbox'), conflicts: await idb.all('conflicts') };
}

// ---------- writes (local first) ----------------------------------------------
const nowISO = () => new Date().toISOString();
export const pick = (o, cols) => { const r = {}; for (const c of cols) if (o[c] !== undefined) r[c] = o[c]; return r; };

export async function save(table, patch) {
  const T = TABLES[table];
  if (!T?.cols) throw new Error(`${table} is read-only`);
  const id = patch.id || uuid();
  const prev = cache[table].get(id) || null;
  if (prev && T.insertOnly) throw new Error('This record cannot be edited (history is kept).');
  const row = { ...(prev || {}), ...patch, id };
  if (!prev) { row.created_at = row.created_at || nowISO(); row.updated_at = row.updated_at || row.created_at; }
  row._dirty = true;
  if (table === 'customers') row.phone_norm = phoneNorm(row.phone);
  cache[table].set(id, row); bump(table);
  await idb.put(table, row);
  await enqueue(table, id, prev ? 'update' : 'insert', row, prev);
  emit('change');
  requestSync();
  return row;
}
export const remove = (table, id) => save(table, { id, deleted_at: nowISO() });

async function enqueue(table, id, op, row, prev, extra = {}) {
  const T = TABLES[table];
  const items = await idb.all('outbox');
  const existing = items.find(i => i.table === table && i.id === id && i.qid !== state.cur);
  const payload = pick(row, T.cols);
  if (!existing) {
    const parked = (await idb.all('conflicts')).find(i => i.table === table && i.id === id && i.op === 'insert');
    if (parked) { await idb.del('conflicts', parked.qid); op = 'insert'; prev = null; }
  }
  if (existing) {
    existing.payload = payload;
    Object.assign(existing, extra);
    await idb.put('outbox', existing);
  } else {
    await idb.add('outbox', { table, id, op, payload, base: prev ? pick(prev, T.cols) : null, ts: nowISO(), tries: 0, ...extra });
  }
  state.pending = await idb.count('outbox');
}

// Queue a file for upload (customer photo / style gallery). Path is the storage path.
export async function queueBlob(path, blob, mime) { await idb.put('blobs', { path, blob, mime }); }
export async function saveWithBlob(table, patch, path, blob, mime) {
  await queueBlob(path, blob, mime);
  const T = TABLES[table];
  const id = patch.id || uuid();
  const prev = cache[table].get(id) || null;
  const row = { ...(prev || {}), ...patch, id, _dirty: true, _pendingUpload: path };
  if (!prev) { row.created_at = nowISO(); row.updated_at = row.created_at; }
  cache[table].set(id, row); bump(table);
  await idb.put(table, row);
  await enqueue(table, id, prev ? 'update' : 'insert', row, prev, { blobPath: path });
  emit('change'); requestSync();
  return row;
}
export async function localBlobUrl(path) { const b = await idb.get('blobs', path); return b ? URL.createObjectURL(b.blob) : null; }

const urlCache = new Map();
export async function mediaUrl(path) {
  if (!path) return null;
  const local = await localBlobUrl(path);
  if (local) return local;
  const hit = urlCache.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  if (!navigator.onLine) return null;
  try {
    const { data, error } = await getClient().storage.from(CONFIG.MEDIA_BUCKET).createSignedUrl(path, 3600);
    if (error || !data) return null;
    urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60000 });
    return data.signedUrl;
  } catch { return null; }
}
export async function removeStorageFile(path) {
  try { if (navigator.onLine) await getClient().storage.from(CONFIG.MEDIA_BUCKET).remove([path]); } catch { /* best effort */ }
}

// ---------- error classification ----------------------------------------------
export function isNetworkError(e) {
  if (!e) return false;
  if (e.network) return true;
  if (e instanceof ConflictError) return false;
  const m = String(e.message || e);
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|timed out|ERR_INTERNET|network error/i.test(m) || (e.name === 'TypeError' && /fetch/i.test(m)) || (!navigator.onLine);
}
const isAuthError = e => e && (e.auth || e.status === 401 || e.code === 'PGRST301' || /jwt (expired|invalid)|not signed in|invalid token/i.test(String(e.message)));
class ConflictError extends Error { constructor(kind, message, data = {}) { super(message); this.kind = kind; this.data = data; } }

const eq = (a, b) => {
  const n = v => (v === '' || v === undefined) ? null : v;
  a = n(a); b = n(b);
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (typeof a === 'string' && typeof b === 'string' && /^\d{2}:\d{2}(:\d{2})?$/.test(a) && /^\d{2}:\d{2}(:\d{2})?$/.test(b)) return a.slice(0, 5) === b.slice(0, 5);
  if (!isNaN(Number(a)) && !isNaN(Number(b))) return Number(a) === Number(b);
  return JSON.stringify(a) === JSON.stringify(b);
};

// ---------- file upload with progress ------------------------------------------
async function uploadBlob(path, blob, mime, onProgress) {
  const { data: { session } } = await getClient().auth.getSession();
  if (!session) throw Object.assign(new Error('Not signed in'), { auth: true });
  const url = `${CONFIG.SUPABASE_URL}/storage/v1/object/${CONFIG.MEDIA_BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;
  await new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', url);
    x.setRequestHeader('Authorization', 'Bearer ' + session.access_token);
    x.setRequestHeader('apikey', CONFIG.SUPABASE_ANON_KEY);
    x.setRequestHeader('Content-Type', mime || 'application/octet-stream');
    x.setRequestHeader('cache-control', '3600');
    x.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = () => {
      if (x.status < 300) return resolve();
      if (x.status === 409 || /duplicate|already exists/i.test(x.responseText)) return resolve(); // already uploaded earlier
      const err = new Error(`Upload failed (${x.status}): ${String(x.responseText).slice(0, 160)}`);
      err.status = x.status; reject(err);
    };
    x.onerror = () => reject(Object.assign(new Error('Network error during upload'), { network: true }));
    x.ontimeout = x.onerror;
    x.send(blob);
  });
}

// ---------- push ---------------------------------------------------------------
async function pushOne(it) {
  const c = getClient();
  const T = TABLES[it.table];
  // 1) upload the file first (if this change carries one)
  if (it.blobPath) {
    const b = await idb.get('blobs', it.blobPath);
    if (b) {
      const key = it.id;
      state.uploads[key] = 0; emit('upload');
      try {
        await uploadBlob(it.blobPath, b.blob, b.mime, p => { state.uploads[key] = p; emit('upload'); });
      } finally { delete state.uploads[key]; emit('upload'); }
      await idb.del('blobs', it.blobPath);
    }
  }
  // 2) write the row
  if (it.op === 'insert') {
    let payload = { ...it.payload };
    for (let attempt = 0; attempt < 5; attempt++) {
      const { error } = await c.from(it.table).insert(payload);
      if (!error) {
        const { data: got } = await c.from(it.table).select('*').eq('id', it.id).maybeSingle();
        if (got) await mergeServer(it.table, got); else await markClean(it.table, it.id);
        return;
      }
      if (error.code === '23505') {
        const msg = error.message || '';
        if (/_pkey/.test(msg)) { // already inserted by an earlier attempt: this is success
          const { data: ex } = await c.from(it.table).select('*').eq('id', it.id).maybeSingle();
          await mergeServer(it.table, ex); return;
        }
        const cf = CODE_FIELD[it.table];
        if (cf && msg.includes(cf[0])) { // generated code collided: make a new one and retry
          payload = { ...payload, [cf[0]]: cf[1]() };
          const local = cache[it.table].get(it.id); if (local) { local[cf[0]] = payload[cf[0]]; await idb.put(it.table, local); }
          continue;
        }
        if (it.table === 'customers' && /phone/.test(msg)) throw new ConflictError('duplicate_phone', 'A customer with this phone number already exists.', { server: null });
        throw new ConflictError('duplicate', 'A matching record already exists on the server.');
      }
      if (error.code === '23503') throw Object.assign(new Error(error.message), { dependency: true });
      if (error.code === '42501' || /row-level security|permission denied/i.test(error.message)) throw new ConflictError('denied', 'You do not have permission to save this record.');
      throw error;
    }
    throw new ConflictError('duplicate', 'Could not generate a unique reference number. Retry.');
  }
  // update
  const { data: srv, error: e1 } = await c.from(it.table).select('*').eq('id', it.id).maybeSingle();
  if (e1) throw e1;
  if (!srv) throw new ConflictError('missing', 'This record no longer exists or you can no longer access it.');
  const base = it.base || {};
  const mine = it.payload;
  const changed = Object.keys(mine).filter(f => f !== 'id' && !eq(mine[f], base[f]));
  if (!changed.length) { await mergeServer(it.table, srv); return; }
  const clash = changed.filter(f => !eq(srv[f], base[f]) && !eq(srv[f], mine[f]));
  if (clash.length) throw new ConflictError('edited_elsewhere', `Someone else changed ${clash.join(', ')} while you were offline.`, { fields: clash, mine: pick(mine, changed), server: pick(srv, changed) });
  const upd = pick(mine, changed.filter(f => !eq(srv[f], mine[f])));
  if (!Object.keys(upd).length) { await mergeServer(it.table, srv); return; }
  const { data, error } = await c.from(it.table).update(upd).eq('id', it.id).select();
  if (error) {
    if (error.code === '23505') throw new ConflictError(it.table === 'customers' ? 'duplicate_phone' : 'duplicate', 'This change clashes with an existing record (duplicate value).');
    if (error.code === '23503') throw Object.assign(new Error(error.message), { dependency: true });
    if (/only update the status|permission to delete|Only the owner/i.test(error.message)) throw new ConflictError('denied', error.message);
    throw error;
  }
  if (!data?.length) throw new ConflictError('denied', 'You do not have permission to change this record.');
  await mergeServer(it.table, data[0]);
}

async function markClean(table, id) {
  const r = cache[table].get(id); if (!r) return;
  r._dirty = false; await idb.put(table, r);
}
async function mergeServer(table, srv) {
  if (!srv) return;
  const r = normalizeRow(table, srv);
  // keep local edits that were queued after this push started
  const pendingMore = (await idb.all('outbox')).some(i => i.table === table && i.id === r.id && i.qid !== state.cur);
  if (pendingMore) return;
  cache[table].set(r.id, r); bump(table);
  await idb.put(table, r);
}
function normalizeRow(table, r) {
  const x = { ...r, _dirty: false };
  if (table === 'staff_permissions') x.id = x.user_id;
  if (table === 'appointments' && x.appt_time) x.appt_time = x.appt_time.slice(0, 5);
  return x;
}

async function push() {
  const items = (await idb.all('outbox')).sort((a, b) => a.qid - b.qid);
  for (const it of items) {
    state.cur = it.qid;
    try {
      await pushOne(it);
      await idb.del('outbox', it.qid);
      const local = cache[it.table].get(it.id);
      if (local && local._pendingUpload) { delete local._pendingUpload; await idb.put(it.table, local); }
    } catch (e) {
      if (isNetworkError(e)) throw e;
      if (isAuthError(e)) throw e;
      if (e.dependency) { it.tries = (it.tries || 0) + 1; await idb.put('outbox', it); continue; }
      const kind = e instanceof ConflictError ? e.kind : 'error';
      await idb.put('conflicts', { ...it, kind, message: e.message || String(e), data: e.data || null, failed_at: nowISO() });
      await idb.del('outbox', it.qid);
    } finally { state.cur = null; }
  }
  await countPending();
}

// ---------- pull -----------------------------------------------------------------
async function pull() {
  const pendingIds = new Set((await idb.all('outbox')).map(i => i.table + ':' + i.id));
  const c = getClient();
  for (const t of PULL_ORDER) {
    if (READ_RULES[t] && !READ_RULES[t]()) continue; // not allowed to see this table: don't even ask
    if (t === 'activity_logs') {
      if (!isOwner()) continue;
      const { data, error } = await c.from(t).select('*').order('created_at', { ascending: false }).limit(300);
      if (error) throw error;
      cache[t] = new Map((data || []).map(r => [r.id, normalizeRow(t, r)])); bump(t);
      await idb.clear(t); await idb.putMany(t, [...cache[t].values()]);
      continue;
    }
    const cur = await idb.getMeta('cur:' + t);
    let max = cur || null, from = 0, changed = false;
    for (;;) {
      let q = c.from(t).select('*').order('updated_at', { ascending: true });
      q = t === 'staff_permissions' ? q.order('user_id') : q.order('id');
      if (cur) q = q.gte('updated_at', new Date(new Date(cur).getTime() - 5 * 60000).toISOString());
      const { data, error } = await q.range(from, from + 999);
      if (error) throw error;
      const batch = [];
      for (const raw of data || []) {
        const r = normalizeRow(t, raw);
        if (!max || raw.updated_at > max) max = raw.updated_at;
        if (pendingIds.has(t + ':' + r.id)) continue; // never overwrite unsynced local edits
        const loc = cache[t].get(r.id);
        if (loc && loc._pendingUpload) continue;
        cache[t].set(r.id, r); batch.push(r); changed = true;
      }
      if (batch.length) await idb.putMany(t, batch);
      if (!data || data.length < 1000) break;
      from += 1000;
    }
    if (changed) bump(t);
    if (max !== cur) await idb.setMeta('cur:' + t, max);
  }
  // settings (small, always full)
  const { data: st, error } = await c.from('settings').select('key,value');
  if (error) throw error;
  state.settings = Object.fromEntries((st || []).map(r => [r.key, r.value]));
  await idb.setMeta('settings', state.settings);
}

export async function saveSetting(key, value) {
  if (!navigator.onLine) throw new Error('Settings can only be changed while online.');
  const { error } = await getClient().from('settings').upsert({ key, value }, { onConflict: 'key' });
  if (error) throw error;
  state.settings[key] = value; await idb.setMeta('settings', state.settings); emit('change');
}
export const business = () => ({ name: 'NO JAMUS COLLECTION', tagline: 'We Sew Elegance, We Sew Confidence.', currency: '₦', default_unit: 'in', receipt_footer: '', address: '', phone: '', ...(state.settings.business || {}) });

// ---------- sync orchestration -----------------------------------------------------
let syncing = false, syncTimer = null;
function setStatus(s, msg = '') { state.status = s; state.statusMsg = msg; emit('status'); }
export function requestSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), 400);
}
export async function syncNow() {
  if (syncing || !state.me || !state.me.is_active) return;
  if (!navigator.onLine) { await countPending(); setStatus('offline'); emit('change'); return; }
  syncing = true; setStatus('syncing');
  try {
    const { data: { session } } = await getClient().auth.getSession();
    if (!session) throw Object.assign(new Error('Session expired. Please log in again.'), { auth: true });
    await refreshMe();
    if (!state.me.is_active) { setStatus('failed', 'Your account is not active.'); return; }
    await push();
    await pull();
    state.lastSync = nowISO(); await idb.setMeta('lastSync', state.lastSync);
    await countPending();
    if (state.pending) setStatus('failed', `${state.pending} change(s) are waiting for related records. They will retry automatically.`);
    else setStatus('synced');
    getClient().from('sync_metadata').upsert({ user_id: state.me.id, device_id: state.deviceId, last_sync_at: state.lastSync, last_status: state.pending ? 'partial' : 'ok', pending_count: state.pending + state.conflicts, user_agent: navigator.userAgent.slice(0, 200) }, { onConflict: 'user_id,device_id' }).then(() => {}, () => {});
  } catch (e) {
    await countPending();
    if (isNetworkError(e)) setStatus('offline');
    else if (isAuthError(e)) { setStatus('failed', 'Session expired. Log in again to continue syncing (your changes are safe on this phone).'); emit('auth'); }
    else setStatus('failed', e.message || 'Sync failed');
  } finally { syncing = false; emit('change'); }
}

export function startSyncLoop() {
  window.addEventListener('online', () => { setStatus('syncing'); syncNow(); });
  window.addEventListener('offline', () => { setStatus('offline'); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
  setInterval(() => { if (navigator.onLine && state.me) syncNow(); }, 60000);
  if (!navigator.onLine) setStatus('offline');
  syncNow();
}

// ---------- conflict resolution -------------------------------------------------------
export const listConflicts = async () => (await idb.all('conflicts')).sort((a, b) => a.qid - b.qid);
const CUSTOMER_FKS = ['orders', 'measurement_sessions', 'order_media', 'appointments', 'payments'];

export async function resolveConflict(qid, action) {
  const it = await idb.get('conflicts', qid);
  if (!it) return;
  const c = getClient();
  if (action === 'retry') { // re-queue from the current local row
    const row = cache[it.table].get(it.id);
    const payload = row ? pick(row, TABLES[it.table].cols) : it.payload;
    await idb.add('outbox', { table: it.table, id: it.id, op: it.op, payload, base: it.base, ts: nowISO(), tries: 0, blobPath: it.blobPath });
  } else if (action === 'mine') { // keep my version: base becomes the server version
    const { data: srv } = await c.from(it.table).select('*').eq('id', it.id).maybeSingle();
    await idb.add('outbox', { table: it.table, id: it.id, op: 'update', payload: it.payload, base: srv ? pick(srv, TABLES[it.table].cols) : it.base, ts: nowISO(), tries: 0 });
  } else if (action === 'server' || action === 'discard') { // take the server version / drop my change
    if (it.op === 'insert') {
      const deps = CUSTOMER_FKS.some(t => it.table === 'customers' && allRows(t).some(r => r.customer_id === it.id));
      if (deps) throw new Error('Other records depend on this customer. Use "Link to existing customer" instead.');
      cache[it.table].delete(it.id); bump(it.table); await idb.del(it.table, it.id);
    } else {
      const { data: srv } = await c.from(it.table).select('*').eq('id', it.id).maybeSingle();
      if (srv) { const r = normalizeRow(it.table, srv); cache[it.table].set(r.id, r); bump(it.table); await idb.put(it.table, r); }
    }
  } else if (action === 'link_existing') { // duplicate customer: point my records at the existing one
    const norm = phoneNorm(it.payload.phone);
    const { data: ex, error } = await c.from('customers').select('*').eq('phone_norm', norm).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!ex) throw new Error('Could not find the existing customer. Try again when online.');
    await remapCustomer(it.id, ex);
  }
  await idb.del('conflicts', qid);
  await countPending(); emit('change'); requestSync();
}

async function remapCustomer(oldId, existing) {
  const r = normalizeRow('customers', existing);
  cache.customers.set(r.id, r); await idb.put('customers', r);
  cache.customers.delete(oldId); await idb.del('customers', oldId);
  bump('customers');
  for (const t of CUSTOMER_FKS) {
    for (const row of allRows(t)) if (row.customer_id === oldId) { row.customer_id = r.id; await idb.put(t, row); }
    bump(t);
  }
  for (const store of ['outbox', 'conflicts']) {
    for (const it of await idb.all(store)) {
      if (it.payload?.customer_id === oldId) { it.payload.customer_id = r.id; await idb.put(store, it); }
      if (it.table === 'customers' && it.id === oldId && store === 'outbox') await idb.del('outbox', it.qid);
    }
  }
}

// ---------- bulk import (used by backup restore) ----------------------------------------
// Queue records as inserts. Existing ids are skipped unless overwrite=true.
export async function importRecords(table, records, { overwrite = false } = {}) {
  const T = TABLES[table]; let added = 0, skipped = 0;
  for (const rec of records) {
    if (!rec?.id) { skipped++; continue; }
    const exists = cache[table].has(rec.id);
    if (exists && (!overwrite || T.insertOnly)) { skipped++; continue; }
    const clean = pick(rec, T.cols);
    await save(table, clean); added++;
  }
  return { added, skipped };
}

export function peekStatus() { return { status: state.status, pending: state.pending, conflicts: state.conflicts }; }
