// Minimal IndexedDB wrapper. One object store per table + outbox/conflicts/blobs/meta.
export const DATA_TABLES = ['profiles', 'staff_permissions', 'customers', 'orders', 'order_pricing',
  'order_status_history', 'measurement_sessions', 'measurement_values', 'order_media',
  'appointments', 'payments', 'notifications', 'activity_logs'];
const DB_NAME = 'nj-fashion-manager';
const DB_VERSION = 1;
let dbp = null;

export function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const t of DATA_TABLES) if (!db.objectStoreNames.contains(t)) db.createObjectStore(t, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'qid', autoIncrement: true });
      if (!db.objectStoreNames.contains('conflicts')) db.createObjectStore('conflicts', { keyPath: 'qid' });
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'path' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
const run = async (store, mode, fn) => {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    let out;
    Promise.resolve(fn(tx.objectStore(store))).then(r => { out = r; }, reject);
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
};
const wrap = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
export const all = s => run(s, 'readonly', st => wrap(st.getAll()));
export const get = (s, k) => run(s, 'readonly', st => wrap(st.get(k)));
export const put = (s, v) => run(s, 'readwrite', st => wrap(st.put(v)));
export const add = (s, v) => run(s, 'readwrite', st => wrap(st.add(v)));
export const del = (s, k) => run(s, 'readwrite', st => wrap(st.delete(k)));
export const clear = s => run(s, 'readwrite', st => wrap(st.clear()));
export const count = s => run(s, 'readonly', st => wrap(st.count()));
export const putMany = (s, arr) => run(s, 'readwrite', st => { arr.forEach(v => st.put(v)); return null; });
export async function clearAll(keepMetaKeys = []) {
  const db = await open();
  const keep = [];
  for (const k of keepMetaKeys) { const v = await get('meta', k); if (v) keep.push(v); }
  await Promise.all([...DATA_TABLES, 'outbox', 'conflicts', 'blobs', 'meta'].map(clear));
  if (keep.length) await putMany('meta', keep);
}
export const getMeta = async k => (await get('meta', k))?.value;
export const setMeta = (k, value) => put('meta', { key: k, value });
