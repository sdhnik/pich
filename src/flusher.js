// Відправка черги Печі (PK-04). Окремо від екрана, щоб її можна було перевірити тестом.
//
// Два підтвердження, окремо:
//  1. Передано ядру (handOver): запис уже в черзі ядра (у базі, переживає перезапуск). Його одразу
//     прибираємо з черги Печі — інакше після невдалої відправки наступна спроба додала б його до ядра ще раз.
//     Поки його не записано в таблицю, він лежить у списку «передано, ще не в таблиці» (sent): екран
//     показує його, як і раніше, а лічильник «не записано» його враховує.
//  2. Записано в таблицю (sendCore): коли черга ядра порожня, список sent очищається.
// Інші правила:
//  - перед передачею перевіряємо, що базу Печі можна змінити: інакше передане не вдалося б прибрати;
//  - з черги прибираються лише передані записи; те, що додалось під час відправки, і те, що чекає, лишається;
//  - новий захід починається, лише поки в черзі Печі є що передати. Запис, що чекає оновлення
//    чи виправлення, нового заходу не запускає — без нескінченного циклу;
//  - порожня черга Печі не означає «усе відправлено»: якщо черга ядра не порожня, відправляємо й її.

import { handOver, sendCore, planLocal } from './sync.js';
import { assertWritable } from './db.js';

const MAX_ROUNDS = 20; // запобіжник: стільки заходів поспіль буває лише тоді, коли зміни додаються безперервно
const DONE = { ok: true, held: 0, heldReason: '' };

/**
 * deps: { h, get(): черга Печі, save(list), getSent(): передане, ще не в таблиці, saveSent(list),
 *         applySent(handed), connected(): Promise<boolean>, writable(): кидає, якщо базу не можна змінити }.
 * flush() повертає { ok, held, heldReason, error? }.
 */
export function createFlusher({ h, get, save, getSent = () => [], saveSent = async () => {}, applySent = async () => {}, connected, writable = assertWritable }) {
  let pushing = null;

  const fail = (error) => ({ ok: false, held: 0, heldReason: '', error });

  async function once() {
    try {
      await writable();
    } catch (error) {
      return fail(error);
    }
    let handed = [];
    let local = { held: 0, heldReason: '' };
    let error = null;
    try {
      local = await handOver(h, get());
      handed = local.handed;
    } catch (e) {
      handed = e?.handed || [];
      error = e;
    }
    if (handed.length) {
      const set = new Set(handed);
      try {
        await save(get().filter((o) => !set.has(o)));
        await saveSent(getSent().concat(handed));
        await applySent(handed);
      } catch (e) {
        return fail(e);
      }
    }
    if (error) return fail(error);
    try {
      const core = await sendCore(h);
      if (!(await h.status()).pending && getSent().length) await saveSent([]);
      return { ok: true, held: local.held + core.held, heldReason: local.heldReason || core.heldReason };
    } catch (e) {
      return fail(e);
    }
  }

  async function flush() {
    if (!(await connected())) return DONE;
    while (pushing) await pushing;
    if (!get().length && !(await h.status()).pending) {
      if (getSent().length) await saveSent([]);
      return DONE;
    }
    let r;
    let rounds = 0;
    do {
      pushing = once();
      try { r = await pushing; } finally { pushing = null; }
      rounds++;
    } while (r.ok && planLocal(get()).ready.length && rounds < MAX_ROUNDS);
    return r;
  }

  return { flush };
}
