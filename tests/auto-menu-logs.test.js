// PK-03 (FAM-097): журнал auto-menu у публічному репозиторії — лише статуси й лічильники.
// Усі дані синтетичні: страви з seed.js, вигадані товари, фейковий Google (tests/fakeGoogle.js), тестовий RSA-ключ.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { fakeGoogle } from './fakeGoogle.js';
import { seedRows } from '../src/core/seed.js';
import { sheetsApi } from 'hospoda-core';
import { shopDateRow, shopSettings } from 'hospoda-core/shopping';
import { PICH_TABS } from '../src/hospoda.js';
import { main, errorLine, SafeError } from '../scripts/auto-menu.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KEY = JSON.stringify({ client_email: 'test@example.invalid', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
const NOW = new Date('2026-12-12T10:00:00'); // субота, після 9:00

const seed = seedRows();
const PRODUCTS = [
  { id: 'syn-p1', name: 'Синтетичний товар Альфа', unit: 'g', packType: 'pack', packSize: '400' },
  { id: 'syn-p2', name: 'Синтетичний товар Бета', unit: 'g', packType: 'pack', packSize: '250' },
];
// Зв'язуємо кілька інгредієнтів із вигаданими товарами, щоб були закупи з назвами й кількостями.
const ingredients = seed.ingredients.map((x, i) => (i % 7 === 0 ? { ...x, productId: PRODUCTS[i % 2].id } : x));

let g; let sheetId;
beforeAll(async () => {
  const { createHospoda, setToken } = await import('hospoda-core');
  g = fakeGoogle();
  const h = createHospoda({ app: 'recipes', fetchFn: g.fetch, tabs: PICH_TABS });
  await h.init();
  await h.signOut();
  await setToken('t1');
  await h.signIn();
  ({ id: sheetId } = await h.connect());
  for (const r of seed.recipes) h.append('recipes', r);
  for (const r of ingredients) h.append('ingredients', r);
  for (const p of PRODUCTS) h.append('products', p);
  h.append('settings', { id: 'generatorMode', value: 'auto' });
  await h.sync();
});

/** fetch для скрипта: токен службового акаунта → t1, решта — фейковий Google. */
const fetchFn = (url, opts) => (String(url).startsWith('https://oauth2.googleapis.com/token')
  ? Promise.resolve({ ok: true, status: 200, json: async () => ({ access_token: 't1' }) })
  : g.fetch(url, opts));

async function run(extraEnv = {}, { now = NOW, fetch = fetchFn } = {}) {
  const lines = [];
  await main({ env: { GOOGLE_SERVICE_ACCOUNT_KEY: KEY, HOSPODA_SHEET_ID: sheetId, ...extraEnv }, fetchFn: fetch, now, log: (s) => lines.push(String(s)) });
  return lines.join('\n');
}

/** Приватне, чого не повинно бути в журналі: назви страв, інгредієнтів, товарів. */
function expectNoPrivate(log) {
  for (const r of seed.recipes) expect(log, `назва страви «${r.name}»`).not.toContain(r.name);
  for (const p of PRODUCTS) expect(log, `товар «${p.name}»`).not.toContain(p.name);
  for (const x of ingredients) if (x.name.length > 3) expect(log, `інгредієнт «${x.name}»`).not.toContain(x.name);
  expect(log).not.toMatch(/порція ×|×\d/);
  expect(log).not.toMatch(/: \d+(\.\d+)?\s*$/m); // рядки «товар: кількість»
  expect(log).not.toContain('PRIVATE KEY');
}

describe('auto-menu: журнал без приватних даних', () => {
  it('пробний запуск: лише лічильники, нічого не записано', async () => {
    const log = await run({ DRY_RUN: '1' });
    expect(log).toMatch(/Таблиця прочитана: 14 страв, 2 товарів/);
    expect(log).toMatch(/складено \d+ прийомів їжі \(\d+ різних страв\), закупів для Комори: \d+/);
    expect(log).toMatch(/нічого не записано/);
    expect(log).toMatch(/Плановий день меню .*: 2026-12-12, від 9:00 за Кіпром\. Запуск за розкладом зараз склав би меню/);
    expect(await run({ DRY_RUN: '1' }, { now: new Date('2026-12-11T10:00:00Z') })).toMatch(/2026-12-12.*нічого не робив би — ще не час/);
    expectNoPrivate(log);
    expect(g.table(sheetId, 'mealPlan')).toHaveLength(0);
  });

  it('до 9:00 за Кіпром і раніше, ніж за день до закупів, нічого не пише', async () => {
    expect(await run({ SCHEDULED: '1' }, { now: new Date('2026-12-12T06:30:00Z') })).toMatch(/ще не час/);
    expect(await run({ SCHEDULED: '1' }, { now: new Date('2026-12-12T03:30:00Z') })).toMatch(/Ще немає 6:00/);
    expect(await run({ SCHEDULED: '1' }, { now: new Date('2026-12-11T10:00:00Z') })).toMatch(/ще не час/);
    expect(g.table(sheetId, 'mealPlan')).toHaveLength(0);
  });

  it('запис обірвався між вкладками: наступний запуск дописує решту без дублікатів', async () => {
    const broken = (url, opts) => (opts?.method === 'POST' && /mealPlan/.test(decodeURIComponent(String(url)))
      ? Promise.resolve({ ok: false, status: 503, json: async () => ({}), text: async () => '' }) : fetchFn(url, opts));
    await expect(run({ SCHEDULED: '1' }, { fetch: broken })).rejects.toThrow();
    expect(g.table(sheetId, 'mealPlan')).toHaveLength(0);
    const first = g.table(sheetId, 'buyRequests').map((r) => [r.id, r.qty]);
    expect(first.length).toBeGreaterThan(0);
    await run({ SCHEDULED: '1' });
    expect(g.table(sheetId, 'buyRequests').map((r) => [r.id, r.qty])).toEqual(first);
    const ids = g.table(sheetId, 'mealPlan').map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    g.table(sheetId, 'mealPlan').forEach((r) => { expect(r.recipeId).toBeTruthy(); });
  });

  it('запис: план і закупи потрапляють у таблицю, у журналі лише кількість рядків', async () => {
    const log = await run({ SCHEDULED: '1' }, { now: new Date('2026-12-19T10:00:00Z') });
    expect(log).toMatch(/Записано: план \d+ рядків, закупи \d+ рядків/);
    expectNoPrivate(log);
    const plan = g.table(sheetId, 'mealPlan');
    expect(plan.length).toBeGreaterThan(0);
    expect(plan.every((m) => m.date >= '2026-12-14' && m.date <= '2026-12-27')).toBe(true);
  });

  it('повторний запуск бачить готовий план і нічого не робить', async () => {
    const log = await run({ SCHEDULED: '1' }, { now: new Date('2026-12-20T10:00:00Z') });
    expect(log).toMatch(/нічого не роблю — план на цей тиждень уже є/);
    expectNoPrivate(log);
  });
});

describe('auto-menu: щогодинні запуски', () => {
  const W = '2027-01-04';
  const setShop = async (date) => {
    const api = sheetsApi('t1', g.fetch);
    const { settings } = await api.read(sheetId, ['settings']);
    const row = shopDateRow(W, date, shopSettings([]), '2026-12-30T08:00:00.000Z');
    const ex = settings.rows.find((r) => r.id === row.id);
    if (ex) await api.update(sheetId, 'settings', settings.header, [{ row: ex._row, obj: { ...ex, ...row } }]);
    else await api.append(sheetId, 'settings', settings.header, [row]);
  };
  const week = () => g.table(sheetId, 'mealPlan').filter((r) => r.date >= W);

  it('закупи перенесли на сьогодні: меню складає найближчий запуск, наступні його не чіпають', async () => {
    const at = (h) => ({ now: new Date(`2026-12-31T${h}:17:00Z`) }); // четвер
    expect(await run({ SCHEDULED: '1' }, at('11'))).toMatch(/ще не час/);
    await setShop('2026-12-31');
    expect(await run({ SCHEDULED: '1' }, at('12'))).toMatch(/Записано/);
    const made = JSON.stringify([week(), g.table(sheetId, 'buyRequests')]);
    expect(week().length).toBeGreaterThan(0);
    for (const h of ['13', '14', '15']) expect(await run({ SCHEDULED: '1' }, at(h))).toMatch(/план на цей тиждень уже є/);
    expect(JSON.stringify([week(), g.table(sheetId, 'buyRequests')])).toBe(made);
  });
});

describe('auto-menu: помилки без подробиць', () => {
  it('невідома помилка — лише тип, без тексту', () => {
    const e = new TypeError('Cannot read properties of «Синтетичний товар Альфа» 400 г');
    const line = errorLine(e);
    expect(line).toMatch(/^Помилка \(TypeError\)/);
    expect(line).not.toContain('Синтетичний');
    expect(line).not.toContain('400');
  });

  it('власні тексти (SafeError) показуються як є', () => {
    expect(errorLine(new SafeError('Немає секрету GOOGLE_SERVICE_ACCOUNT_KEY'))).toBe('Помилка: Немає секрету GOOGLE_SERVICE_ACCOUNT_KEY');
  });

  it('помилки таблиці ядра — власний текст за статусом, текст ядра не виводиться', () => {
    const sheetErr = (message, status) => Object.assign(new Error(message), { name: 'SheetError', status });
    const leak = 'Синтетичний товар Альфа 400 г ya29.secret-token';
    for (const [status, re] of [[0, /немає зв’язку/], [401, /HTTP 401/], [403, /HTTP 403/], [404, /HTTP 404/], [500, /HTTP 500/], [undefined, /немає зв’язку/]]) {
      const line = errorLine(sheetErr(leak, status));
      expect(line).toMatch(re);
      expect(line).not.toContain('Синтетичний');
      expect(line).not.toContain('secret');
    }
  });

  it('зламаний ключ: фіксований текст без уривка секрету', async () => {
    const err = await main({ env: { GOOGLE_SERVICE_ACCOUNT_KEY: '{"private_key":"-----BEGIN secret-part' }, log: () => {} }).catch((e) => e);
    expect(errorLine(err)).toBe('Помилка: GOOGLE_SERVICE_ACCOUNT_KEY — не JSON: вставте весь вміст файлу ключа');
  });

  it('відмова Google у токені: лише код і HTTP-статус, без опису', async () => {
    const deny = async () => ({ ok: false, status: 400, json: async () => ({ error: 'invalid_grant', error_description: 'Account test@example.invalid secret detail' }) });
    const err = await main({ env: { GOOGLE_SERVICE_ACCOUNT_KEY: KEY, HOSPODA_SHEET_ID: 'x' }, fetchFn: deny, now: NOW, log: () => {} }).catch((e) => e);
    const line = errorLine(err);
    expect(line).toBe('Помилка: Google не видав токен службовому акаунту: invalid_grant, HTTP 400');
    expect(line).not.toContain('example.invalid');
  });

  it('збій під час читання таблиці не виводить текст відповіді', async () => {
    const boom = async (url) => (String(url).includes('oauth2')
      ? { ok: true, status: 200, json: async () => ({ access_token: 't1' }) }
      : { ok: false, status: 500, json: async () => ({ error: { message: 'Синтетичний товар Альфа' } }) });
    const err = await main({ env: { GOOGLE_SERVICE_ACCOUNT_KEY: KEY, HOSPODA_SHEET_ID: 'x' }, fetchFn: boom, now: NOW, log: () => {} }).catch((e) => e);
    const line = errorLine(err);
    expect(line).toBe('Помилка таблиці: Google відповів помилкою (HTTP 500).');
    expect(line).not.toContain('Синтетичний');
  });

  it('справжні помилки ядра на кожному статусі дають безпечний рядок', async () => {
    for (const status of [401, 403, 404, 500]) {
      const f = async (url) => (String(url).includes('oauth2')
        ? { ok: true, status: 200, json: async () => ({ access_token: 't1' }) }
        : { ok: false, status, json: async () => ({ error: { message: 'Синтетичний товар Альфа' } }) });
      const err = await main({ env: { GOOGLE_SERVICE_ACCOUNT_KEY: KEY, HOSPODA_SHEET_ID: 'x' }, fetchFn: f, now: NOW, log: () => {} }).catch((e) => e);
      expect(err.name).toBe('SheetError');
      expect(errorLine(err)).toMatch(new RegExp(`HTTP ${status}`));
      expect(errorLine(err)).not.toContain('Синтетичний');
    }
    const offline = async (url) => { if (String(url).includes('oauth2')) return { ok: true, status: 200, json: async () => ({ access_token: 't1' }) }; throw new TypeError('Синтетичний товар Альфа'); };
    const err = await main({ env: { GOOGLE_SERVICE_ACCOUNT_KEY: KEY, HOSPODA_SHEET_ID: 'x' }, fetchFn: offline, now: NOW, log: () => {} }).catch((e) => e);
    expect(errorLine(err)).toMatch(/немає зв’язку/);
    expect(errorLine(err)).not.toContain('Синтетичний');
  });
});
