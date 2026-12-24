// Notification centre helpers: server notifications + reminders computed from data.
import * as S from './store.js';
import * as idb from './idb.js';
import { computedAlerts } from './domain.js';
import { by } from './util.js';

let read = new Set();
export async function loadRead() { read = new Set((await idb.getMeta('readNotifs')) || []); }
export const isRead = id => read.has(id);
export async function markRead(ids) { ids.forEach(i => read.add(i)); const arr = [...read].slice(-800); await idb.setMeta('readNotifs', arr); read = new Set(arr); }

export function allNotifications() {
  const server = S.rows('notifications').map(n => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, when: n.created_at, server: true }));
  const calc = computedAlerts();
  return [...calc, ...server].sort(by(n => n.when, -1));
}
export const unreadCount = () => allNotifications().filter(n => !read.has(n.id)).length;

// Optional browser alerts. These are LOCAL alerts shown while the app is open/recently used.
// Real background push needs a push server (not configured) — the UI says so honestly.
export async function maybeShowBrowserAlerts() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (!(await idb.getMeta('browserAlerts'))) return;
  const shown = new Set((await idb.getMeta('shownAlerts')) || []);
  const fresh = computedAlerts().filter(a => !shown.has(a.id)).slice(0, 3);
  if (!fresh.length) return;
  const reg = await navigator.serviceWorker?.getRegistration();
  for (const a of fresh) {
    try { if (reg) await reg.showNotification(a.title, { body: a.body, icon: 'icon-192.png', tag: a.id }); else new Notification(a.title, { body: a.body }); } catch { /* ignore */ }
    shown.add(a.id);
  }
  await idb.setMeta('shownAlerts', [...shown].slice(-300));
}
