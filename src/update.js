// Оновлення застосунку (PK-04). Нова версія ніколи не перезавантажує сторінку сама — ні видиму, ні приховану
// вкладку: введене, закупи й таймери не губляться. Вона лише показує плашку «Є нова версія. Оновити»,
// а перезавантажує ту вкладку, де людина натиснула «Оновити».

import { registerSW } from 'virtual:pwa-register';

// 'none' — оновлень немає; 'ready' — нова версія завантажена й чекає дотику;
// 'reload' — нова версія вже працює (її ввімкнули в іншій вкладці), цій сторінці треба перезавантажитись.
let state = 'none';
let tapped = false;
let update = null;
let registration = null;
const subs = new Set();

const set = (s) => {
  state = s;
  for (const fn of subs) fn(s);
};

export function startUpdates() {
  if (update || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  update = registerSW({
    onNeedRefresh: () => set('ready'),
    // Без цього обробника бібліотека сама перезавантажила б усі вкладки, щойно одна з них оновилась.
    onNeedReload: () => (tapped ? window.location.reload() : set('reload')),
    onRegisteredSW: (_url, r) => { registration = r || null; },
  });
  // Установлений застосунок може днями не закриватись: перевіряємо оновлення, коли його відкривають знову.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') registration?.update().catch(() => {});
  });
}

export const updateState = () => state;

export function onUpdate(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

/** Лише з дотику «Оновити». */
export function applyUpdate() {
  tapped = true;
  if (state !== 'ready' || !update) { window.location.reload(); return; }
  update();
  // Якщо нова версія вже ввімкнулась деінде й подія не прийде — перезавантажуємо самі (людина натиснула).
  setTimeout(() => window.location.reload(), 4000);
}
