// Читання таблиці, під час якого людина може щось змінити (FAM-058). Прочитаний знімок таких змін ще не має,
// хоч вони вже могли дійти до таблиці, — накладаємо їх, щоб екран не показував старого до наступної синхронізації.

import { applyOps } from './core/applyOps.js';

/** deps: { flush(): відправити чергу, pull(): прочитати таблицю }. */
export function createPuller({ flush, pull }) {
  let since = [];
  return {
    /** Зміни, передані ядру (applySent). */
    note(ops) { since.push(...ops); },
    /** { pushed: відповідь flush, data: знімок таблиці разом зі змінами, переданими від початку }. */
    async run() {
      since = [];
      const pushed = await flush();
      const data = await pull();
      return { pushed, data: applyOps(data, since) };
    },
  };
}
