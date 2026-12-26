// PK-04 (крок 2): Піч на ядрі 1.13.0 — власна черга, відправка без нескінченного циклу, безпечна база,
// плашка, автоменю з перевіркою мінімальної версії ядра. Усі дані синтетичні.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { openDB } from 'idb';
import { generateKeyPairSync } from 'node:crypto';
import { createHospoda, setToken, VERSION } from 'hospoda-core';
import { PICH_TABS } from '../src/hospoda.js';
import { pushOutbox, planLocal, localHold } from '../src/sync.js';
import { createFlusher } from '../src/flusher.js';
import { getMeta, setMeta, pichStorage, _reset } from '../src/db.js';
import { noticeOf } from '../src/notice.js';
import { main, errorLine } from '../scripts/auto-menu.js';
import { seedRows } from '../src/core/seed.js';
import { fakeGoogle } from './fakeGoogle.js';

let g, h, sheet;

beforeEach(async () => {
  g = fakeGoogle();
  h = createHospoda({ app: 'recipes', fetchFn: g.fetch, tabs: PICH_TABS });
  await h.init();
  await h.signOut();
  await setToken('t1');
  await h.signIn();
  sheet = (await h.connect()).id;
});

const cook = (id) => ({ kind: 'cooklog', data: { id, at: '2026-12-19T08:00:00Z', recipeId: 'r1', used: '' } });

describe('черга Печі: невідоме й залежне чекає', () => {
  it('невідомий запис і все після нього не передаються; передане — лише початок черги', async () => {
    const q = [cook('c1'), { kind: 'timerPreset', data: { id: 't1' } }, cook('c2')];
    const r = await pushOutbox(h, q);
    expect(r.handed).toEqual([q[0]]);
    expect(r).toMatchObject({ held: 2, heldReason: 'unknown-kind' });
    expect(g.table(sheet, 'cooklog').map((x) => x.id)).toEqual(['c1']);
    expect((await h.status()).pending).toBe(0);
  });

  it('старі записи без версії передаються як раніше', async () => {
    const q = [cook('c1'), { kind: 'setting', data: { id: 'generatorMode', value: 'auto' } }];
    const r = await pushOutbox(h, q);
    expect(r.handed).toEqual(q);
    expect(r.held).toBe(0);
  });

  it('empty-where: дні без id рецепта чи зв’язок без назви не йдуть у ядро', () => {
    expect(localHold({ kind: 'days', data: { recipeId: '', days: 'пн' } })).toBe('empty-where');
    expect(localHold({ kind: 'link', data: { name: '  ', productId: 'p1' } })).toBe('empty-where');
    expect(localHold({ kind: 'plan', data: { id: '' } })).toBe('bad-shape');
    expect(localHold({ kind: 'days', data: { recipeId: 'r1', days: 'пн' } })).toBe('');
    const plan = planLocal([cook('c1'), { kind: 'link', data: { name: '', productId: 'p1' } }, cook('c2')]);
    expect(plan.ready).toHaveLength(1);
    expect(plan.reason).toBe('empty-where');
  });
});

/** Відправник з лічильниками поверх справжнього ядра. */
function harness(initial) {
  let queue = [...initial];
  const calls = { sync: 0, saves: 0 };
  const hh = { ...h, sync: async () => { calls.sync++; return h.sync(); }, status: () => h.status(), append: (...a) => h.append(...a), upsert: (...a) => h.upsert(...a), patch: (...a) => h.patch(...a) };
  const f = createFlusher({ h: hh, get: () => queue, save: async (l) => { calls.saves++; queue = l; }, connected: async () => true });
  return { f, calls, queue: () => queue, push: (o) => { queue = queue.concat(o); } };
}

describe('flush(): утримана зміна не крутить синхронізацію', () => {
  it('черга лише з утриманого — один захід, без повторів', async () => {
    const t = harness([{ kind: 'future', data: { id: 'x' } }, cook('c1')]);
    const r = await t.f.flush();
    expect(r).toMatchObject({ ok: true, held: 2, heldReason: 'unknown-kind' });
    expect(t.calls.sync).toBe(1);
    expect(t.queue()).toHaveLength(2);
    // Наступні виклики (кожна синхронізація) — теж по одному заходу.
    await t.f.flush();
    await t.f.flush();
    expect(t.calls.sync).toBe(3);
  });

  it('додане під час відправки: готове йде наступним заходом, після утриманого — чекає', async () => {
    const t = harness([cook('c1')]);
    let first = true;
    const realSync = h.sync;
    h.sync = async () => {
      if (first) { first = false; t.push(cook('c2')); t.push({ kind: 'future', data: {} }); t.push(cook('c3')); }
      return realSync();
    };
    try {
      const r = await t.f.flush();
      expect(r.ok).toBe(true);
      expect(t.calls.sync).toBe(2);
      expect(t.queue().map((o) => o.data.id ?? o.kind)).toEqual(['future', 'c3']);
      expect(g.table(sheet, 'cooklog').map((x) => x.id)).toEqual(['c1', 'c2']);
    } finally {
      h.sync = realSync;
    }
  });

  it('помилка відправки — передане ядру прибрано з черги Печі (без дублів), у ядрі чекає, нового заходу немає', async () => {
    const t = harness([cook('c1')]);
    const realSync = h.sync;
    h.sync = async () => { throw new Error('немає мережі'); };
    try {
      const r = await t.f.flush();
      expect(r.ok).toBe(false);
      expect(t.queue()).toHaveLength(0);
      expect(t.calls.saves).toBe(1);
      expect(t.calls.sync).toBe(1);
      expect((await h.status()).pending).toBe(1);
    } finally {
      h.sync = realSync;
    }
  });
});

describe('безпечна база Печі', () => {
  const wipe = () => new Promise((ok) => { const r = indexedDB.deleteDatabase('hospoda-recipes'); r.onsuccess = r.onerror = r.onblocked = () => ok(); });
  beforeEach(async () => { await _reset(); await wipe(); });

  it('стара база v1 без позначки — повний доступ', async () => {
    const db = await openDB('hospoda-recipes', 1, { upgrade(d) { d.createObjectStore('meta'); } });
    await db.put('meta', { phase: 'cooking' }, 'session');
    db.close();
    expect(await getMeta('session')).toEqual({ phase: 'cooking' });
    await setMeta('x', 1);
    expect(pichStorage().access).toBe('full');
  });

  it('новіша база без позначки — лише читання, запис відмовляє зрозуміло', async () => {
    const db = await openDB('hospoda-recipes', 2, { upgrade(d) { d.createObjectStore('meta'); d.createObjectStore('future'); } });
    await db.put('meta', [cook('c1')], 'outbox');
    db.close();
    expect(await getMeta('outbox')).toHaveLength(1);
    expect(pichStorage().access).toBe('read');
    await expect(setMeta('outbox', [])).rejects.toMatchObject({ name: 'UpdateRequired' });
    await _reset();
    const raw = await openDB('hospoda-recipes');
    expect(await raw.get('meta', 'outbox')).toHaveLength(1); // черга не стерта
    raw.close();
  });

  it('новіша база з коректною позначкою — повний доступ', async () => {
    const db = await openDB('hospoda-recipes', 2, { upgrade(d) { d.createObjectStore('meta'); } });
    await db.put('meta', { version: 2, level: 1 }, '__compat');
    db.close();
    await getMeta('x');
    expect(pichStorage().access).toBe('full');
  });
});

describe('плашка в Печі', () => {
  it('нова версія — кнопка «Оновити»; утримані зміни — пояснення', () => {
    const base = { update: 'none', storageEvent: '', localAccess: 'full', coreAccess: 'full', writeBlockedBy: '', held: 0, heldReason: '' };
    expect(noticeOf('Піч', { ...base, update: 'ready' })).toMatchObject({ action: 'update', button: 'Оновити' });
    expect(noticeOf('Піч', { ...base, held: 1, heldReason: 'unknown-kind' }).text).toBe('1 зміна чекає оновлення');
  });
});

describe('автоменю: мінімальна версія ядра до першого запису', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const KEY = JSON.stringify({ client_email: 'test@example.invalid', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  const NOW = new Date('2026-12-12T10:00:00'); // субота, після 9:00
  const fetchFn = (url, opts) => (String(url).startsWith('https://oauth2.googleapis.com/token')
    ? Promise.resolve({ ok: true, status: 200, json: async () => ({ access_token: 't1' }) })
    : g.fetch(url, opts));
  const seed = seedRows();

  beforeEach(async () => {
    for (const r of seed.recipes) h.append('recipes', r);
    for (const r of seed.ingredients) h.append('ingredients', r);
    h.append('settings', { id: 'generatorMode', value: 'auto' });
    await h.sync();
  });
  const run = () => main({ env: { GOOGLE_SERVICE_ACCOUNT_KEY: KEY, HOSPODA_SHEET_ID: sheet }, fetchFn, now: NOW, log: () => {} });
  const writes = () => g.table(sheet, 'mealPlan').length + g.table(sheet, 'buyRequests').length;

  it('позначки немає — меню записується як раніше', async () => {
    await run();
    expect(g.table(sheet, 'mealPlan').length).toBeGreaterThan(0);
  });

  it('таблиця вимагає новішого ядра — нічого не записано, зрозуміла помилка без даних', async () => {
    g.setMeta(sheet, 'hospoda.minWriterCore', '1.99.0');
    const err = await run().catch((e) => e);
    expect(err?.name).toBe('SafeError');
    expect(errorLine(err)).toMatch(/ядра 1\.99\.0 або новішого.*Нічого не записано/);
    expect(errorLine(err)).toContain(VERSION);
    expect(writes()).toBe(0);
  });

  it('незрозуміла чи суперечлива позначка — нічого не записано', async () => {
    g.setMeta(sheet, 'hospoda.minWriterCore', 'якесь значення');
    const err = await run().catch((e) => e);
    expect(errorLine(err)).toBe('Помилка: у таблиці незрозуміла позначка мінімальної версії ядра. Нічого не записано');
    expect(errorLine(err)).not.toContain('якесь');
    expect(writes()).toBe(0);
  });

  it('позначка 1.13.0 — запис дозволено', async () => {
    g.setMeta(sheet, 'hospoda.minWriterCore', '1.13.0');
    await run();
    expect(g.table(sheet, 'mealPlan').length).toBeGreaterThan(0);
  });
});
