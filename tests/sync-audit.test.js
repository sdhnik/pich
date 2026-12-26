// Аудит синхронізації, 25 грудня: Піч не губить змін і не показує старого після успішної синхронізації.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { createHospoda, setToken } from 'hospoda-core';
import { PICH_TABS } from '../src/hospoda.js';
import { pullRecipes } from '../src/sync.js';
import { createFlusher } from '../src/flusher.js';
import { createPuller } from '../src/puller.js';
import { getMeta, setMeta, changeList, _reset } from '../src/db.js';
import { upsertRows, yieldToPerson } from '../scripts/auto-menu.js';
import { latePlanWeeks } from '../src/core/plan.js';
import { sheetsApi } from 'hospoda-core';
import { fakeGoogle } from './fakeGoogle.js';

let g, h, sheet;
const T = (t) => `2026-12-25T${t}:00.000Z`;
const plan = (recipeId, at) => ({ kind: 'plan', data: { id: '2026-12-25/dinner', date: '2026-12-25', slot: 'dinner', recipeId, status: 'planned', updatedAt: T(at) } });
const cook = (id) => ({ kind: 'cooklog', data: { id, at: T('08:00'), recipeId: 'r1', used: '' } });

beforeEach(async () => {
  g = fakeGoogle();
  h = createHospoda({ app: 'recipes', fetchFn: g.fetch, tabs: PICH_TABS });
  await h.init();
  await h.signOut();
  await setToken('t1');
  await h.signIn();
  sheet = (await h.connect()).id;
  await _reset();
  await new Promise((ok) => { const r = indexedDB.deleteDatabase('hospoda-recipes'); r.onsuccess = r.onerror = () => ok(); });
});

/** Планшет: черга, відправка й читання, як у застосунку. onRead — дія рівно між читанням таблиці й показом. */
function tablet(onRead = async () => {}) {
  const t = { queue: [] };
  const flusher = createFlusher({ h, get: () => t.queue, save: async (l) => { t.queue = l; }, applySent: async (ops) => t.puller.note(ops), connected: async () => true });
  t.puller = createPuller({ flush: () => flusher.flush(), pull: async () => { const r = await pullRecipes(h); await onRead(t); return r; } });
  t.add = async (op) => { t.queue = t.queue.concat(op); return flusher.flush(); };
  return t;
}

describe('зміна під час читання таблиці (FAM-058)', () => {
  it('приготоване й замінена страва не зникають з екрана до наступної синхронізації', async () => {
    const t = tablet(async (x) => { await x.add([cook('c1'), plan('r2', '10:00')]); });
    const { data } = await t.puller.run();
    expect(g.table(sheet, 'cooklog')).toHaveLength(1);          // у таблиці вже є
    expect(data.cooklog.map((r) => r.id)).toEqual(['c1']);      // і на екрані теж
    expect(data.mealPlan.map((r) => r.recipeId)).toEqual(['r2']);
  });

  it('новіша зміна з іншого пристрою не перекривається давнішою своєю', async () => {
    await h.upsert('mealPlan', plan('phone', '12:00').data);
    await h.sync();
    const t = tablet(async (x) => { await x.add([plan('old', '10:00')]); });
    const { data } = await t.puller.run();
    expect(data.mealPlan[0].recipeId).toBe('phone');
  });
});

describe('Піч відкрита у двох вкладках (FAM-068)', () => {
  it('черга однієї вкладки не стирає черги іншої', async () => {
    const a = { ...cook('a'), oid: '1' }; const b = { ...cook('b'), oid: '2' };
    // обидві вкладки відкрились з порожньою чергою
    await changeList('outbox', { add: [a] });
    await changeList('outbox', { add: [b] });
    expect((await getMeta('outbox')).map((o) => o.data.id)).toEqual(['a', 'b']);
    // перша відправила своє
    await changeList('outbox', { drop: [a] });
    expect((await getMeta('outbox')).map((o) => o.data.id)).toEqual(['b']);
  });

  it('записи черги зі старої версії (без oid) теж прибираються', async () => {
    await setMeta('outbox', [cook('x'), cook('y')]);
    await changeList('outbox', { drop: [cook('x')] });
    expect(await getMeta('outbox')).toEqual([cook('y')]);
  });
});

describe('автоменю і Комора в одному рядку закупів', () => {
  it('позначка «Не було», поставлена між читанням і записом автоменю, лишається', async () => {
    const api = sheetsApi('t1', g.fetch);
    await h.upsert('buyRequests', { id: 'w/milk', productId: 'milk', qty: '1', status: 'open', updatedAt: T('08:00') });
    await h.sync();
    const racing = { ...api, async read(...a) { const r = await api.read(...a); await h.patch('buyRequests', { id: 'w/milk' }, { status: 'missing' }); await h.sync(); return r; } };
    await upsertRows(racing, sheet, 'buyRequests', [{ id: 'w/milk', qty: '2', updatedAt: T('09:00') }]);
    expect(g.table(sheet, 'buyRequests')[0]).toMatchObject({ qty: '2', status: 'missing' });
  });
});

describe('меню, підтверджене на планшеті без зв’язку, і автоменю', () => {
  const id = '2026-12-28/breakfast';
  const row = (recipeId, updatedAt) => ({ id, date: '2026-12-28', slot: 'breakfast', recipeId, status: 'planned', updatedAt });
  const api = () => sheetsApi('t1', g.fetch);
  const auto = async () => upsertRows(api(), sheet, 'mealPlan', yieldToPerson([row('auto', T('12:00'))], (await h.read(['mealPlan'])).mealPlan));

  it('меню людини доходить, хоч автоменю записало своє раніше за відновлення зв’язку', async () => {
    await auto();
    await tablet().add([{ kind: 'plan', data: row('person', T('08:00')) }]);
    expect(g.table(sheet, 'mealPlan').map((r) => r.recipeId)).toEqual(['person']);
  });

  it('автоменю записується поверх скинутого плану', async () => {
    await h.upsert('mealPlan', { ...row('', T('07:00')), status: 'dropped' });
    await h.sync();
    await auto();
    expect(g.table(sheet, 'mealPlan')[0]).toMatchObject({ recipeId: 'auto', status: 'planned' });
  });

  it('тиждень, меню якого чекало зв’язку, перераховує закупи; щойно підтверджений — ні', () => {
    const ops = [{ kind: 'plan', data: row('person', T('08:00')) }, { kind: 'buy', data: { id: 'x' } }];
    expect(latePlanWeeks(ops, Date.parse(T('08:01')))).toEqual([]);
    expect(latePlanWeeks(ops, Date.parse(T('12:00')))).toEqual(['2026-12-28']);
  });
});
