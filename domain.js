// Business constants + calculations shared by all screens.
import * as S from './store.js';
import { sum, todayStr, parseDT, parseD, by } from './util.js';

export const ORDER_STATUSES = [
  ['pending', 'Pending'], ['confirmed', 'Confirmed'], ['fabric_awaiting', 'Fabric Awaiting'],
  ['in_progress', 'In Progress'], ['ready_for_fitting', 'Ready for Fitting'], ['fitting_completed', 'Fitting Completed'],
  ['alteration_required', 'Alteration Required'], ['ready_for_collection', 'Ready for Collection'],
  ['delivered', 'Delivered'], ['cancelled', 'Cancelled'],
];
export const STATUS_LABEL = Object.fromEntries(ORDER_STATUSES);
export const STATUS_TONE = { pending: 'grey', confirmed: 'blue', fabric_awaiting: 'amber', in_progress: 'gold', ready_for_fitting: 'purple', fitting_completed: 'purple', alteration_required: 'red', ready_for_collection: 'green', delivered: 'green', cancelled: 'dark' };
export const CLOSED = ['delivered', 'cancelled'];
export const PRIORITIES = [['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['urgent', 'Urgent']];
export const PAY_METHODS = [['cash', 'Cash'], ['bank_transfer', 'Bank transfer'], ['pos', 'POS'], ['other', 'Other']];
export const APPT_TYPES = [
  ['measurement', 'Measurement appointment'], ['fabric_collection', 'Fabric collection'], ['design_consultation', 'Design consultation'],
  ['fitting', 'Fitting appointment'], ['alteration', 'Alteration appointment'], ['delivery', 'Delivery appointment'], ['customer_consultation', 'Customer consultation'],
];
export const APPT_LABEL = Object.fromEntries(APPT_TYPES);
export const APPT_STATUSES = [['scheduled', 'Scheduled'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['missed', 'Missed']];

// Standard measurement fields (the order tailors expect to see them)
export const MEASURE_FIELDS = [
  ['shoulder', 'Shoulder'], ['bust', 'Bust'], ['under_bust', 'Under bust'], ['waist', 'Waist'], ['hips', 'Hips'],
  ['tummy', 'Tummy'], ['chest', 'Chest'], ['neck', 'Neck'], ['armhole', 'Armhole'], ['sleeve_length', 'Sleeve length'],
  ['wrist', 'Wrist'], ['cuff', 'Cuff'], ['back_length', 'Back length'], ['front_length', 'Front length'],
  ['top_length', 'Top length'], ['half_length', 'Half length'], ['gown_length', 'Gown length'], ['half_gown_length', 'Half gown length'],
  ['skirt_length', 'Skirt length'], ['under_skirt', 'Under skirt'], ['trouser_length', 'Trouser length'],
  ['thigh', 'Thigh'], ['knee', 'Knee'], ['inseam', 'Inseam'], ['outseam', 'Outseam'],
];

// Staff permissions: [key, label, group, implies[]]
export const PERMISSIONS = [
  ['view_customers', 'View customers', 'Customers', []],
  ['add_customers', 'Add customers', 'Customers', ['view_customers']],
  ['edit_customers', 'Edit customers', 'Customers', ['view_customers']],
  ['view_measurements', 'View measurements', 'Measurements', ['view_customers']],
  ['edit_measurements', 'Add / edit measurements', 'Measurements', ['view_measurements', 'view_customers']],
  ['view_orders', 'View orders', 'Orders', ['view_customers']],
  ['create_orders', 'Create / edit orders', 'Orders', ['view_orders', 'view_customers']],
  ['update_order_status', 'Update order status', 'Orders', ['view_orders', 'view_customers']],
  ['upload_media', 'Upload style photos & videos', 'Orders', ['view_orders', 'view_customers']],
  ['view_schedule', 'View schedule', 'Schedule', ['view_customers']],
  ['manage_appointments', 'Manage appointments', 'Schedule', ['view_schedule', 'view_customers']],
  ['view_payments', 'View payments & prices (financial)', 'Money', ['view_orders', 'view_customers']],
  ['record_payments', 'Record payments & set prices (financial)', 'Money', ['view_payments', 'view_orders', 'view_customers']],
  ['view_reports', 'View reports', 'Reports', ['view_customers', 'view_orders']],
  ['delete_records', 'Delete records (sensitive)', 'Sensitive', []],
  ['manage_settings', 'Change business settings (sensitive)', 'Sensitive', []],
];
export const PRESETS = {
  'Tailor': ['view_customers', 'view_measurements', 'edit_measurements', 'view_orders', 'update_order_status', 'upload_media', 'view_schedule'],
  'Front desk': ['view_customers', 'add_customers', 'edit_customers', 'view_measurements', 'edit_measurements', 'view_orders', 'create_orders', 'upload_media', 'view_schedule', 'manage_appointments'],
  'Cashier': ['view_customers', 'view_orders', 'view_payments', 'record_payments', 'view_schedule'],
  'View only': ['view_customers', 'view_orders', 'view_schedule'],
};

// ---------- money ------------------------------------------------------------
export const paymentsOf = orderId => S.rows('payments').filter(p => p.order_id === orderId);
export const paidOf = orderId => sum(paymentsOf(orderId), p => p.amount);
export const priceOf = orderId => { const r = S.rows('order_pricing').find(p => p.order_id === orderId); return r ? Number(r.agreed_price) : null; };
export const balanceOf = orderId => { const p = priceOf(orderId); return p == null ? null : Math.max(0, p - paidOf(orderId)); };
export function payState(orderId) {
  const price = priceOf(orderId), paid = paidOf(orderId);
  if (price == null) return 'unknown';
  if (paid <= 0) return 'unpaid';
  return paid >= price ? 'paid' : 'partial';
}
export const PAY_LABEL = { unpaid: 'Unpaid', partial: 'Part paid', paid: 'Fully paid', unknown: '—' };

// ---------- lookups ------------------------------------------------------------
export const customerName = id => S.byId('customers', id)?.full_name || (S.allRows('customers').find(c => c.id === id)?.full_name) || 'Unknown customer';
export const staffName = id => { if (!id) return 'Unassigned'; const p = S.cache.profiles.get(id); return p ? (p.full_name || p.email || 'Staff') : 'Staff'; };
export const staffList = () => S.rows('profiles').filter(p => p.is_active).sort(by(p => (p.full_name || p.email || '').toLowerCase()));
export const orderLabel = o => o ? `${o.order_number} · ${o.style_name}` : '—';

// ---------- schedule -------------------------------------------------------------
export const apptWhen = a => parseDT(a.appt_date, a.appt_time);
export const apptIsOverdue = a => a.status === 'scheduled' && apptWhen(a) < new Date();
export const orderIsOverdue = o => !CLOSED.includes(o.status) && o.expected_delivery && o.expected_delivery < todayStr();
export const daysUntil = d => Math.round((parseD(d) - parseD(todayStr())) / 86400000);

// ---------- measurements ---------------------------------------------------------
export const sessionsOf = cid => S.rows('measurement_sessions').filter(s => s.customer_id === cid).sort((a, b) => (b.taken_on + b.created_at).localeCompare(a.taken_on + a.created_at));
export const valuesOf = sid => S.rows('measurement_values').filter(v => v.session_id === sid);
export const toUnit = (v, from, to) => from === to ? v : Math.round((from === 'in' ? v * 2.54 : v / 2.54) * 10) / 10;

// ---------- reminders computed from data (shown in the notification centre) --------
export function computedAlerts() {
  const out = []; const today = todayStr();
  const tomorrow = todayStr(new Date(Date.now() + 86400000));
  if (S.can('view_schedule')) {
    for (const a of S.rows('appointments')) {
      if (a.status !== 'scheduled') continue;
      const cname = customerName(a.customer_id);
      if (a.appt_date === today || a.appt_date === tomorrow) {
        out.push({ id: `calc:appt:${a.id}:${a.appt_date}`, type: a.appt_type === 'fitting' ? 'fitting' : 'appointment', title: `${APPT_LABEL[a.appt_type]} ${a.appt_date === today ? 'today' : 'tomorrow'}`, body: `${cname} at ${a.appt_time}`, link: '#/schedule', when: a.appt_date + ' ' + a.appt_time });
      } else if (apptIsOverdue(a)) {
        out.push({ id: `calc:apptover:${a.id}`, type: 'overdue', title: 'Overdue appointment', body: `${APPT_LABEL[a.appt_type]} · ${cname} · ${a.appt_date}`, link: '#/schedule', when: a.appt_date + ' ' + a.appt_time });
      }
    }
  }
  if (S.can('view_orders')) {
    for (const o of S.rows('orders')) {
      if (CLOSED.includes(o.status) || !o.expected_delivery) continue;
      const d = daysUntil(o.expected_delivery);
      if (d < 0) out.push({ id: `calc:orderover:${o.id}`, type: 'overdue', title: `Overdue order ${o.order_number}`, body: `${customerName(o.customer_id)} · was due ${o.expected_delivery}`, link: `#/orders/${o.id}`, when: o.expected_delivery });
      else if (d <= 3) out.push({ id: `calc:delivery:${o.id}:${o.expected_delivery}`, type: 'delivery', title: `Delivery ${d === 0 ? 'today' : `in ${d} day${d > 1 ? 's' : ''}`}: ${o.order_number}`, body: `${o.style_name} · ${customerName(o.customer_id)}`, link: `#/orders/${o.id}`, when: o.expected_delivery });
    }
  }
  return out.sort(by(a => a.when));
}
