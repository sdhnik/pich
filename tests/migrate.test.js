import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { openDB } from 'idb';
import { legacyConnection } from '../src/migrate.js';

describe('стара таблиця на цьому пристрої', () => {
  it('немає старих баз — null', async () => {
    expect(await legacyConnection()).toBeNull();
  });

  it('бере адресу й ключ зі старої Книги рецептів, а без неї — з Комори', async () => {
    const make = async (name, settings) => {
      const db = await openDB(name, 1, { upgrade(d) { d.createObjectStore('meta'); } });
      await db.put('meta', settings, 'settings');
      db.close();
    };
    await make('komora', { syncUrl: 'https://script.google.com/k', syncKey: 'k-key-1234' });
    expect(await legacyConnection()).toEqual({ url: 'https://script.google.com/k', key: 'k-key-1234' });
    await make('recipes', { syncUrl: 'https://script.google.com/r', syncKey: 'r-key-1234' });
    expect(await legacyConnection()).toEqual({ url: 'https://script.google.com/r', key: 'r-key-1234' });
  });
});
