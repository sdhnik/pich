// PK-04 крок 2, незалежне рев'ю: зауваження 2, 3, 4 (аналог у Печі) і 6. Усі дані синтетичні.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { openDB } from 'idb';
import { createHospoda, setToken } from 'hospoda-core';
import { PICH_TABS } from '../src/hospoda.js';
import { localHold, visibleQueue } from '../src/sync.js';
import { createFlusher } from '../src/flusher.js';
import { getMeta, setMeta, _reset } from '../src/db.js';
import { fakeGoogle } from './fakeGoogle.js';

let g, h, sheet;
const cook = (id) => ({ kind: 'cooklog', data: { id, at: '2026-12-19T08:00:00Z', recipeId: 'r1', used: '' } });
const coreQueue = async () => { const db = await openDB('hospoda'); const all = await db.getAll('outbox'); db.close(); return all; };
const futureOp = async () => { const db = await openDB('hospoda'); const seq = await db.add('outbox', { app: 'komora', tab: 'products', kind: 'upsert', key: 'id', row: { id: 'p9' }, v: 2 }); db.close(); return seq; };
const dropOp = async (seq) => { const db = await openDB('hospoda'); await db.delete('outbox', seq); db.close(); };

beforeEach(async () => {
  g = fakeGoogle();
  h = createHospoda({ app: 'recipes', fetchFn: g.fetch, tabs: PICH_TABS });
  await h.init();
  await h.signOut();
  await setToken('t1');
  await h.signIn();
  sheet = (await h.connect()).id;
  for (const op of await coreQueue()) await dropOp(op.seq);
  await _reset();
  await new Promise((ok) => { const r = indexedDB.deleteDatabase('hospoda-recipes'); r.onsuccess = r.onerror = () => ok(); });
});

/** Черга Печі в базі (як у застосунку: meta 'outbox'). */
const flusherOn = (hh = h) => createFlusher({
  h: hh,
  get: () => current,
  save: async (l) => { await setMeta('outbox', l); current = l; },
  connected: async () => true,
});
let current = [];

describe('зауваження 2: порожня локальна черга, але ядро тримає зміни', () => {
  it('другий flush бачить утримане в ядрі; після зняття блокування cooklog іде без нової зміни', async () => {
    const seq = await futureOp();
    current = [cook('c1')];
    const f = flusherOn();
    expect(await f.flush()).toMatchObject({ ok: true, held: 2 });
    expect(await f.flush()).toMatchObject({ ok: true, held: 2 });
    expect(g.table(sheet, 'cooklog')).toHaveLength(0);
    await dropOp(seq);
    expect(await f.flush()).toMatchObject({ ok: true, held: 0 });
    expect(g.table(sheet, 'cooklog').map((r) => r.id)).toEqual(['c1']);
  });
});

describe('зауваження 3: передане ядру не дублюється, коли Google недоступний', () => {
  it('три невдалі спроби — у черзі ядра один запис; локальна черга порожня, зміна видна як pending', async () => {
    current = [cook('c1')];
    const hh = { ...h, sync: async () => { throw new Error('немає мережі'); } };
    const f = flusherOn(hh);
    for (let i = 0; i < 3; i++) {
      const r = await f.flush();
      expect(r.ok).toBe(false);
      expect((await coreQueue()).length).toBe(1);
    }
    expect(current).toEqual([]);
    expect((await h.status()).pending).toBe(1);
    expect(await flusherOn().flush()).toMatchObject({ ok: true, held: 0 });
    expect(g.table(sheet, 'cooklog').map((r) => r.id)).toEqual(['c1']);
  });
});

describe('зауваження 4 у Печі: база лише для читання — нічого не передаємо ядру й таблиці', () => {
  it('flush не змінює черги ядра й не губить локальної', async () => {
    const db = await openDB('hospoda-recipes', 2, { upgrade(d) { d.createObjectStore('meta'); } });
    await db.put('meta', [cook('c1')], 'outbox');
    db.close();
    current = await getMeta('outbox');
    const f = flusherOn();
    for (let i = 0; i < 3; i++) {
      const r = await f.flush();
      expect(r.ok).toBe(false);
      expect(r.error?.name).toBe('UpdateRequired');
      expect((await coreQueue()).length).toBe(0);
      expect(g.table(sheet, 'cooklog')).toHaveLength(0); // і в таблицю нічого не пішло (без дублів при повторі)
    }
    expect(current).toHaveLength(1);
  });
});

describe('зауваження 6: контракт версій черги Печі', () => {
  it('без v і v:1 — сумісні; відомий kind з v:2 чекає', () => {
    expect(localHold(cook('c1'))).toBe('');
    expect(localHold({ ...cook('c1'), v: 1 })).toBe('');
    expect(localHold({ ...cook('c1'), v: 2 })).toBe('newer-format');
    expect(localHold({ kind: 'link', v: 'x', data: { name: 'Яйця', productId: 'p1' } })).toBe('newer-format');
  });

  it('cooklog v:2 не передається ядру й лишається в черзі', async () => {
    current = [{ ...cook('c2'), v: 2 }, cook('c3')];
    const r = await flusherOn().flush();
    expect(r).toMatchObject({ ok: true, held: 2, heldReason: 'newer-format' });
    expect(current).toHaveLength(2);
    expect((await coreQueue()).length).toBe(0);
  });
});

describe('повторне рев’ю, 1–2: що бачать екран і обчислення', () => {
  const unknown = { v: 2, kind: 'cooklog', payload: { id: 'z' } };
  it('невідомий формат і некоректні записи не потрапляють в обчислення (але лишаються в черзі)', () => {
    const outbox = [unknown, { kind: 'future', data: { id: 'f' } }, { kind: 'cooklog' }, { kind: 'link', data: { name: '', productId: 'p1' } }, cook('c1')];
    const vis = visibleQueue(outbox, []);
    expect(vis).toEqual([cook('c1')]);
    // те, що робить екран: cooklog з id — без помилок
    expect(vis.filter((o) => o.kind === 'cooklog').map((o) => o.data.id)).toEqual(['c1']);
    expect(outbox).toHaveLength(5); // черга не змінюється
  });

  it('хронологія: передане (старше) іде перед чергою Печі, пізніша зміна перемагає', () => {
    const sent = [{ kind: 'setting', data: { id: 'generatorMode', value: 'auto' } }, { kind: 'plan', data: { id: 'w1/lunch', recipeId: 'r1' } }];
    const outbox = [unknown, { kind: 'setting', data: { id: 'generatorMode', value: 'manual' } }, { kind: 'plan', data: { id: 'w1/lunch', recipeId: 'r2' } }, { kind: 'setting', data: { id: 'portionsMode', value: 'off' } }];
    const vis = visibleQueue(outbox, sent);
    const last = (kind, id) => vis.filter((o) => o.kind === kind && o.data.id === id).pop()?.data;
    expect(last('setting', 'generatorMode').value).toBe('manual');
    expect(last('plan', 'w1/lunch').recipeId).toBe('r2');
    expect(last('setting', 'portionsMode').value).toBe('off');
    // для порівняння: старий порядок outbox.concat(sent) показав би auto і r1
    const old = outbox.concat(sent).filter((o) => o.data);
    expect(old.filter((o) => o.data.id === 'generatorMode').pop().data.value).toBe('auto');
  });
});
