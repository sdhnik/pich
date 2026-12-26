// Локальне сховище: IndexedDB «hospoda-recipes» (стара Книга рецептів на тому ж сайті має базу «recipes»).
// Тут лежать копія рецептів з таблиці, налаштування й поточна сесія готування.

import { openDbSafe, UpdateRequired } from 'hospoda-core';

const STORES = { meta: { keyPath: null } }; // будова, яку знає ця версія (PK-04)

let dbPromise = null;
// Стан бази цього пристрою: { access: 'full' | 'read' | 'none' | 'closed', reason }.
let access = { access: 'full', reason: '' };
const storageListeners = new Set();

/** Підписатися на події бази Печі: 'blocked' | 'versionchange' | 'terminated'. Повертає відписку. */
export function onPichStorage(fn) {
  storageListeners.add(fn);
  return () => storageListeners.delete(fn);
}

const emit = (type, info = {}) => {
  if (type === 'versionchange' || type === 'terminated') access = { access: 'closed', reason: type };
  for (const fn of storageListeners) {
    try { fn({ type, ...info }); } catch { /* слухач не повинен ламати базу */ }
  }
};

/** Чи може ця версія писати в базу цього пристрою. */
export const pichStorage = () => ({ ...access });

export function openStore(name = 'hospoda-recipes') {
  if (!dbPromise) {
    dbPromise = openDbSafe({
      name,
      version: 1,
      stores: STORES,
      // Кроки лише додають (правило PK-04).
      upgrade(db, oldVersion) { if (oldVersion < 1) db.createObjectStore('meta'); },
      onEvent: emit,
    }).then((r) => {
      access = { access: r.access, reason: r.reason };
      if (r.access === 'none') throw new UpdateRequired('Дані на цьому пристрої записала новіша Піч. Оновіть застосунок.', { reason: 'local-structure' });
      return r.db;
    });
  }
  return dbPromise;
}

/** З'єднання для запису. Якщо писати не можна, нічого не змінюємо й кидаємо UpdateRequired. */
async function writable() {
  const db = await openStore();
  if (access.access === 'closed') throw new UpdateRequired('Піч оновлено в іншій вкладці. Перезавантажте сторінку, щоб зберігати зміни.', { reason: 'local-closed' });
  if (access.access !== 'full') throw new UpdateRequired('Дані на цьому пристрої записала новіша Піч. Оновіть застосунок, щоб зберігати зміни.', { reason: 'local-read' });
  return db;
}

/** Кинути UpdateRequired, якщо ця версія не може писати в базу. Перевіряти ДО змін у черзі ядра. */
export async function assertWritable() {
  await writable();
}

export async function _reset() {
  if (dbPromise) {
    try { (await dbPromise).close(); } catch { /* база не відкрилась */ }
  }
  dbPromise = null;
  access = { access: 'full', reason: '' };
}

export async function getMeta(key) {
  return (await openStore()).get('meta', key);
}

export async function setMeta(key, value) {
  await (await writable()).put('meta', value, key);
}

const identity = (o) => o?.oid || JSON.stringify(o);

/**
 * Змінити список у meta (черга, передане): додати add і прибрати drop, не чіпаючи решти. Піч може бути відкрита
 * двічі (застосунок і вкладка браузера): кожна знає лише свої записи й не повинна стирати чужих (FAM-068).
 */
export async function changeList(key, { add = [], drop = [] }) {
  const tx = (await writable()).transaction('meta', 'readwrite');
  const list = (await tx.store.get(key)) || [];
  const gone = new Set(drop.map(identity));
  const have = new Set(list.map(identity));
  await tx.store.put([...list, ...add.filter((o) => !have.has(identity(o)))].filter((o) => !gone.has(identity(o))), key);
  await tx.done;
}

export async function delMeta(key) {
  await (await writable()).delete('meta', key);
}

/** Просимо браузер не видаляти дані самостійно. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* не критично */ }
}
