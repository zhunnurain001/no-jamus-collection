// Backup & restore. Backups are JSON files with a manifest + checksum. Restoring only ADDS
// missing records by default and never deletes or overwrites cloud data unless the owner opts in.
import * as S from './store.js';
import * as D from './domain.js';
import * as idb from './idb.js';
import { CONFIG } from './config.js';
import { esc, todayStr, fdatetime, sha256, readText, downloadText, toCSV } from './util.js';
import { icon, actions, openModal, confirmDialog, toast, refreshIcons } from './ui.js';

const BACKUP_TABLES = ['customers', 'orders', 'order_pricing', 'measurement_sessions', 'measurement_values', 'order_media', 'appointments', 'payments'];
const clean = r => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_')));
let lastBackup = null, selectedFile = null, preview = null;

async function build() {
  const data = {}; for (const t of BACKUP_TABLES) data[t] = S.allRows(t).map(clean);
  const counts = Object.fromEntries(Object.entries(data).map(([t, a]) => [t, a.length]));
  const manifest = { app: 'nojamus-fashion-manager', backup_version: 1, schema_version: CONFIG.SCHEMA_VERSION, app_version: CONFIG.APP_VERSION, created_at: new Date().toISOString(), created_by: S.state.me?.email, counts, checksum: await sha256(JSON.stringify(data)), note: 'Photos and videos stay in Supabase Storage; this file holds their references only.' };
  return { manifest, data };
}
export async function validateBackup(text) {
  let j; try { j = JSON.parse(text); } catch { throw new Error('This is not a valid backup file.'); }
  const m = j?.manifest; if (!m || m.app !== 'nojamus-fashion-manager') throw new Error('This file was not created by NO JAMUS Fashion Manager.');
  if (m.backup_version !== 1) throw new Error(`Unsupported backup version (${m.backup_version}).`);
  if (!j.data || typeof j.data !== 'object') throw new Error('Backup has no data section.');
  if (await sha256(JSON.stringify(j.data)) !== m.checksum) throw new Error('Backup is damaged or was edited: the checksum does not match. Nothing was restored.');
  for (const t of BACKUP_TABLES) if (j.data[t] && (!Array.isArray(j.data[t]) || j.data[t].some(r => !r || !r.id))) throw new Error(`Backup table "${t}" is malformed.`);
  return j;
}

function render() {
  return `<div class="card stack"><h3>Back up now</h3><p class="small muted">Your data is saved in the cloud automatically. A manual backup is an extra safety copy you can keep in Google Drive or email to yourself.</p>
    <button class="btn primary block" data-act="doBackup">${icon('download')}Download full backup (.json)</button>
    <p class="small muted" id="lastbk">${lastBackup ? 'Last backup from this phone: ' + fdatetime(lastBackup) : ''}</p></div>
    <div class="section-head"><h3>Export records (CSV)</h3></div><div class="card"><div class="btn-row"><button class="btn" data-act="csvCustomers">Customers</button><button class="btn" data-act="csvMeasure">Measurements</button><button class="btn" data-act="csvOrders">Orders</button><button class="btn" data-act="csvPayments">Payments</button></div></div>
    <div class="section-head"><h3>Restore from backup</h3></div><div class="card stack"><p class="small">Restoring <b>adds records that are missing</b>. It never deletes anything and, by default, never overwrites records that already exist.</p>
    <input type="file" accept=".json,application/json" data-change="pickBackup"><div id="bkpreview"></div></div>`;
}
actions.doBackup = async () => {
  const b = await build(); downloadText(`nojamus-backup-${todayStr()}.json`, JSON.stringify(b), 'application/json');
  lastBackup = b.manifest.created_at; await idb.setMeta('lastBackup', lastBackup); toast('Backup downloaded', 'ok'); actions.rerender();
};
const clist = (rows, cols, name) => downloadText(`${name}-${todayStr()}.csv`, toCSV(rows, cols));
actions.csvCustomers = () => clist(S.rows('customers'), [{ label: 'Code', key: 'customer_code' }, { label: 'Name', key: 'full_name' }, { label: 'Phone', key: 'phone' }, { label: 'WhatsApp', key: 'whatsapp' }, { label: 'Address', key: 'address' }, { label: 'Gender', key: 'gender' }, { label: 'Registered', key: 'registered_on' }, { label: 'Notes', key: 'notes' }], 'customers');
actions.csvOrders = () => clist(S.rows('orders'), [{ label: 'Order no.', key: 'order_number' }, { label: 'Customer', get: o => D.customerName(o.customer_id) }, { label: 'Style', key: 'style_name' }, { label: 'Fabric', get: o => [o.fabric_type, o.fabric_color].filter(Boolean).join(' ') }, { label: 'Qty', key: 'quantity' }, { label: 'Order date', key: 'order_date' }, { label: 'Delivery', key: 'expected_delivery' }, { label: 'Status', get: o => D.STATUS_LABEL[o.status] }, { label: 'Assigned', get: o => D.staffName(o.assigned_to) }, ...(S.canFinance() ? [{ label: 'Agreed price', get: o => D.priceOf(o.id) ?? '' }, { label: 'Paid', get: o => D.paidOf(o.id) }, { label: 'Balance', get: o => D.balanceOf(o.id) ?? '' }] : [])], 'orders');
actions.csvPayments = () => clist(S.rows('payments'), [{ label: 'Receipt', key: 'receipt_no' }, { label: 'Date', key: 'paid_on' }, { label: 'Customer', get: p => D.customerName(p.customer_id) }, { label: 'Order', get: p => S.byId('orders', p.order_id)?.order_number }, { label: 'Amount', key: 'amount' }, { label: 'Method', key: 'method' }, { label: 'Reference', key: 'reference' }], 'payments');
actions.csvMeasure = () => {
  const rows = []; for (const s of S.rows('measurement_sessions')) for (const v of D.valuesOf(s.id)) rows.push({ c: D.customerName(s.customer_id), d: s.taken_on, u: s.unit, l: v.label, v: v.value });
  clist(rows, [{ label: 'Customer', key: 'c' }, { label: 'Date', key: 'd' }, { label: 'Unit', key: 'u' }, { label: 'Measurement', key: 'l' }, { label: 'Value', key: 'v' }], 'measurements');
};

actions.pickBackup = async el => {
  const box = document.getElementById('bkpreview'); selectedFile = el.files[0]; preview = null; if (!selectedFile) return;
  try {
    preview = await validateBackup(await readText(selectedFile)); const m = preview.manifest;
    const rows = BACKUP_TABLES.map(t => { const arr = preview.data[t] || []; const have = arr.filter(r => S.cache[t].has(r.id)).length; return `<tr><td>${t.replace(/_/g, ' ')}</td><td class="num">${arr.length}</td><td class="num">${arr.length - have}</td></tr>`; }).join('');
    box.innerHTML = `<div class="alert green">Backup is valid · created ${fdatetime(m.created_at)} by ${esc(m.created_by || '')}</div><table class="table"><thead><tr><th>Records</th><th class="num">In file</th><th class="num">Will be added</th></tr></thead><tbody>${rows}</tbody></table>
      <label class="chk" style="margin:10px 0"><input type="checkbox" id="bkOver"><span>Also overwrite existing records with the versions in this backup <b>(not recommended)</b></span></label>
      <button class="btn primary block" data-act="doRestore">Restore missing records</button>`;
  } catch (e) { box.innerHTML = `<div class="alert red">${esc(e.message)}</div>`; }
  refreshIcons();
};
actions.doRestore = async () => {
  if (!preview) return; const over = document.getElementById('bkOver')?.checked;
  if (!await confirmDialog(over ? 'Existing records will be OVERWRITTEN by the backup versions. Continue?' : 'Add the missing records from this backup? Existing records are left untouched.', { title: 'Restore backup', confirmText: 'Restore', danger: !!over })) return;
  let added = 0, skipped = 0;
  try { for (const t of BACKUP_TABLES) { const r = await S.importRecords(t, preview.data[t] || [], { overwrite: over }); added += r.added; skipped += r.skipped; } }
  catch (e) { toast('Restore stopped: ' + e.message, 'error', 6000); return; }
  toast(`Restored ${added} record(s); ${skipped} already existed`, 'ok', 5000); preview = null; document.getElementById('bkpreview').innerHTML = '<div class="alert green">Done. Records are syncing to the cloud.</div>';
};
export const routes = { backup: { title: 'Backup & restore', nav: 'more', allow: () => S.isOwner(), render, back: '#/more', mount: async () => { lastBackup = (await idb.getMeta('lastBackup')) || null; const el = document.getElementById('lastbk'); if (el && lastBackup) el.textContent = 'Last backup from this phone: ' + fdatetime(lastBackup); } } };
void openModal;
