// Локальне сховище: IndexedDB «hospoda-recipes» (стара Книга рецептів на тому ж сайті має базу «recipes»).
// Тут лежать копія рецептів з таблиці, налаштування й поточна сесія готування.

import { openDB } from 'idb';

let dbPromise = null;

export function openStore(name = 'hospoda-recipes') {
  if (!dbPromise) {
    dbPromise = openDB(name, 1, {
      upgrade(db) { db.createObjectStore('meta'); },
    });
  }
  return dbPromise;
}

export async function _reset() {
  if (dbPromise) (await dbPromise).close();
  dbPromise = null;
}

export async function getMeta(key) {
  return (await openStore()).get('meta', key);
}

export async function setMeta(key, value) {
  await (await openStore()).put('meta', value, key);
}

export async function delMeta(key) {
  await (await openStore()).delete('meta', key);
}

/** Просимо браузер не видаляти дані самостійно. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* не критично */ }
}
