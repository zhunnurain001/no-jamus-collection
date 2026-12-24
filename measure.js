// Measurement book: every session is a new, dated, permanent record.
import * as S from './store.js';
import * as D from './domain.js';
import { esc, fdate, todayStr, uuid, toCSV, downloadText, titleCase } from './util.js';
import { icon, actions, openModal, openForm, toast, refreshIcons } from './ui.js';

const unitLabel = u => (u === 'in' ? 'inches' : 'cm');

export function sessionHtml(s) {
  const vals = D.valuesOf(s.id);
  const order = new Map(D.MEASURE_FIELDS.map((f, i) => [f[0], i]));
  vals.sort((a, b) => (order.get(a.field_key) ?? 999) - (order.get(b.field_key) ?? 999) || a.label.localeCompare(b.label));
  return `<table class="table"><thead><tr><th>Measurement</th><th class="num">${unitLabel(s.unit)}</th></tr></thead><tbody>${vals.map(v => `<tr><td>${esc(v.label)}${v.is_custom ? ' <span class="muted small">(custom)</span>' : ''}</td><td class="num"><b>${v.value}</b></td></tr>`).join('')}</tbody></table>`;
}

// New measurement session (pre-filled from a chosen/latest session; never edits old ones)
export function openMeasureForm(customerId, fromSessionId) {
  const c = S.byId('customers', customerId); if (!c) return;
  const prev = fromSessionId ? S.byId('measurement_sessions', fromSessionId) : D.sessionsOf(customerId)[0];
  const prevVals = prev ? Object.fromEntries(D.valuesOf(prev.id).map(v => [v.field_key, v])) : {};
  const customPrev = prev ? D.valuesOf(prev.id).filter(v => v.is_custom) : [];
  const unit0 = prev?.unit || S.business().default_unit || 'in';
  const grid = D.MEASURE_FIELDS.map(([k, l]) => `<div><label for="m_${k}">${l}</label><input id="m_${k}" data-key="${k}" type="number" inputmode="decimal" step="0.1" min="0" value="${prevVals[k]?.value ?? ''}" placeholder="${prevVals[k] ? 'prev ' + prevVals[k].value : '—'}"></div>`).join('');
  const customRow = (label = '', value = '') => `<div class="mcustom"><div><label>Custom name</label><input class="cl" value="${esc(label)}" placeholder="e.g. Cap length"></div><div><label>Value</label><input class="cv" type="number" inputmode="decimal" step="0.1" min="0" value="${value}"></div><button type="button" class="icon-btn" data-rm aria-label="Remove">${icon('x')}</button></div>`;
  const top = `<div class="alert" style="margin-bottom:10px">${prev ? `Pre-filled from the ${fdate(prev.taken_on)} session. Saving creates a <b>new</b> record — the old one is kept.` : 'First measurement session for this customer.'}</div>`;
  const bottom = `<h4 style="margin:14px 0 4px">Custom measurements</h4><div id="customs">${customPrev.map(v => customRow(v.label, v.value)).join('')}</div><button type="button" class="btn sm ghost" id="addcustom" style="margin-top:8px">${icon('plus')}Add custom measurement</button>
    <div class="field" style="margin-top:12px"><label>Measurement notes</label><textarea name="notes" rows="2" placeholder="Posture, preferences, fit notes…"></textarea></div>`;
  let curUnit = unit0;
  openForm({
    title: `Measure · ${c.full_name}`, cls: 'wide', submitText: 'Save measurement', top, bottom,
    values: { unit: unit0, taken_on: todayStr() },
    fields: [
      { name: 'taken_on', label: 'Date', type: 'date', half: true, full: false, required: true },
      { name: 'unit', label: 'Unit', type: 'select', options: [['in', 'Inches'], ['cm', 'Centimetres']], half: true, full: false, required: true },
      { type: 'html', html: `<div class="field full"><div class="mgrid">${grid}</div></div>` },
    ],
    onMount: (m, form) => {
      const root = m.el;
      root.querySelector('#addcustom').onclick = () => { root.querySelector('#customs').insertAdjacentHTML('beforeend', customRow()); refreshIcons(); };
      root.addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) b.closest('.mcustom').remove(); });
      form.elements.unit.addEventListener('change', () => { // convert what is typed when the unit changes
        const to = form.elements.unit.value; if (to === curUnit) return;
        root.querySelectorAll('.mgrid input, .cv').forEach(i => { if (i.value !== '') i.value = D.toUnit(Number(i.value), curUnit, to); i.placeholder = '—'; });
        curUnit = to;
      });
    },
    onSubmit: async (v, form) => {
      const rows = [];
      form.querySelectorAll('.mgrid input').forEach(i => { if (i.value !== '') rows.push({ field_key: i.dataset.key, label: D.MEASURE_FIELDS.find(f => f[0] === i.dataset.key)[1], value: Number(i.value), is_custom: false }); });
      const seen = new Set(rows.map(r => r.field_key));
      form.querySelectorAll('.mcustom').forEach(r => {
        const label = r.querySelector('.cl').value.trim(), val = r.querySelector('.cv').value;
        if (!label && val === '') return;
        if (!label || val === '') throw new Error('Each custom measurement needs a name and a value.');
        let key = 'custom_' + label.toLowerCase().replace(/[^a-z0-9]+/g, '_'); if (seen.has(key)) throw new Error(`"${label}" is listed twice.`);
        seen.add(key); rows.push({ field_key: key, label, value: Number(val), is_custom: true });
      });
      if (!rows.length) throw new Error('Enter at least one measurement.');
      if (rows.some(r => r.value < 0 || r.value > 400)) throw new Error('A measurement looks wrong (must be between 0 and 400).');
      const id = uuid();
      await S.save('measurement_sessions', { id, customer_id: customerId, taken_on: v.taken_on, unit: v.unit, notes: form.elements.notes.value.trim() || null });
      for (const r of rows) await S.save('measurement_values', { id: uuid(), session_id: id, ...r });
      toast('Measurements saved as a new record', 'ok');
    },
  });
}

function sheetHtml(s) {
  const c = S.byId('customers', s.customer_id); const b = S.business();
  return `<div class="receipt"><h2>${esc(b.name)}</h2><div class="c">Measurement sheet</div><hr>
    <div class="r"><span>Customer</span><b>${esc(c?.full_name || '')}</b></div><div class="r"><span>Phone</span><span>${esc(c?.phone || '')}</span></div>
    <div class="r"><span>Date taken</span><span>${fdate(s.taken_on)}</span></div><div class="r"><span>Unit</span><span>${unitLabel(s.unit)}</span></div><hr>${sessionHtml(s)}
    ${s.notes ? `<hr><div><b>Notes:</b> ${esc(s.notes)}</div>` : ''}</div>`;
}

actions.newMeasure = el => openMeasureForm(el.dataset.id);
actions.copySession = el => { const s = S.byId('measurement_sessions', el.dataset.id); document.querySelector('.modal-wrap')?.querySelector('[data-close]')?.click(); setTimeout(() => openMeasureForm(s.customer_id, s.id), 50); };
actions.openSession = el => {
  const s = S.byId('measurement_sessions', el.dataset.id); if (!s) return;
  const m = openModal(`<div class="sheet-head"><h3>Measurements · ${fdate(s.taken_on)}</h3><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="sheet-body">${sheetHtml(s)}</div>
    <div class="sheet-foot" style="flex-wrap:wrap"><button class="btn ghost" data-act="csvSession" data-id="${s.id}">${icon('download')}CSV</button><button class="btn ghost" data-act="printSession" data-id="${s.id}">${icon('printer')}Print</button>${S.can('edit_measurements') ? `<button class="btn primary" data-act="copySession" data-id="${s.id}">New session from this</button>` : ''}</div>`, { cls: 'wide' });
  void m;
};
actions.printSession = el => { const s = S.byId('measurement_sessions', el.dataset.id); document.getElementById('print-area').innerHTML = sheetHtml(s); setTimeout(() => window.print(), 100); };
actions.csvSession = el => {
  const s = S.byId('measurement_sessions', el.dataset.id); const c = S.byId('customers', s.customer_id);
  downloadText(`measurements-${(c?.full_name || 'customer').replace(/\W+/g, '-')}-${s.taken_on}.csv`, toCSV(D.valuesOf(s.id), [{ label: 'Measurement', key: 'label' }, { label: `Value (${unitLabel(s.unit)})`, key: 'value' }]));
};

actions.compareMeasure = el => {
  const list = D.sessionsOf(el.dataset.id); if (list.length < 2) return;
  const opt = sel => list.map((s, i) => `<option value="${s.id}"${i === sel ? ' selected' : ''}>${fdate(s.taken_on)} (${unitLabel(s.unit)})</option>`).join('');
  const m = openModal(`<div class="sheet-head"><h3>Compare measurements</h3><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="sheet-body"><div class="grid"><div class="field"><label>Older</label><select id="cmpA">${opt(1)}</select></div><div class="field"><label>Newer</label><select id="cmpB">${opt(0)}</select></div></div><div id="cmpOut" class="tscroll" style="margin-top:12px"></div></div>`, { cls: 'wide' });
  const out = m.el.querySelector('#cmpOut');
  const draw = () => {
    const A = S.byId('measurement_sessions', m.el.querySelector('#cmpA').value), B = S.byId('measurement_sessions', m.el.querySelector('#cmpB').value);
    const va = Object.fromEntries(D.valuesOf(A.id).map(v => [v.field_key, v])), vb = Object.fromEntries(D.valuesOf(B.id).map(v => [v.field_key, v]));
    const keys = [...new Set([...Object.keys(va), ...Object.keys(vb)])];
    const order = new Map(D.MEASURE_FIELDS.map((f, i) => [f[0], i])); keys.sort((x, y) => (order.get(x) ?? 999) - (order.get(y) ?? 999));
    out.innerHTML = `<p class="muted small">Shown in ${unitLabel(B.unit)}.</p><table class="table"><thead><tr><th>Measurement</th><th class="num">${fdate(A.taken_on)}</th><th class="num">${fdate(B.taken_on)}</th><th class="num">Change</th></tr></thead><tbody>${keys.map(k => {
      const a = va[k] ? D.toUnit(va[k].value, A.unit, B.unit) : null, b = vb[k] ? vb[k].value : null; const d = a != null && b != null ? Math.round((b - a) * 10) / 10 : null;
      return `<tr><td>${esc((vb[k] || va[k]).label)}</td><td class="num">${a ?? '—'}</td><td class="num">${b ?? '—'}</td><td class="num ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d == null ? '—' : (d > 0 ? '+' : '') + d}</td></tr>`;
    }).join('')}</tbody></table>`;
  };
  m.el.querySelectorAll('select').forEach(s => s.addEventListener('change', draw)); draw();
};
void titleCase;
