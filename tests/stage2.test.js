// Етап 2: зв'язок з Коморою, «Немає вдома», запаси, журнал, набори, прогноз «може не бути».
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildLibrary } from '../src/core/recipes.js';
import { planLinks, applyLinks, matchScore, NONE } from '../src/core/link.js';
import { outOfStock } from '../src/core/stock.js';
import { makeSet, editSet, removeSet, mergeSets, setCards, setFor, itemsOf } from '../src/core/sets.js';
import * as S from '../src/core/session.js';

const PRODUCTS = [
  { id: 'p-eggs', name: 'Яйця', packType: 'tray', packSize: '10', unit: 'pcs', daysPerPack: '14', pantry: '' },
  { id: 'p-oil', name: 'Олія оливкова', packType: 'bottle', packSize: '500', unit: 'ml', daysPerPack: '30', pantry: 'true' },
  { id: 'p-lentil', name: 'Сочевиця червона', packType: 'pack', packSize: '500', unit: 'g', daysPerPack: '14' },
  { id: 'p-chicken', name: 'Куряче філе', packType: 'weight', packSize: '1000', unit: 'g', daysPerPack: '7' },
  { id: 'p-chicken2', name: 'Курячі стегна', packType: 'weight', packSize: '1000', unit: 'g', daysPerPack: '7' },
];

const ROWS = {
  recipes: [
    { id: 'a', name: 'Омлет', category: 'breakfast' },
    { id: 'b', name: 'Суп', category: 'lunchbox' },
  ],
  ingredients: [
    { recipeId: 'a', order: '1', name: 'Яйця', qty: '2 шт.', productId: 'p-eggs', grams: '110' },
    { recipeId: 'a', order: '2', name: 'Олія оливкова', qty: '1 ч. л.', productId: 'p-oil', grams: '5' },
    { recipeId: 'b', order: '1', name: 'Червона сочевиця', qty: '80 г', productId: 'p-lentil', grams: '80' },
    { recipeId: 'b', order: '2', name: 'Олія оливкова', qty: '1 ст. л.', productId: 'p-oil', grams: '15' },
    { recipeId: 'b', order: '3', name: 'Кмин', qty: '' },
  ],
  steps: [{ recipeId: 'a', order: '1', text: 'Смаж' }, { recipeId: 'b', order: '1', text: 'Вари' }],
  products: PRODUCTS,
};
const lib = buildLibrary(ROWS);
const card = (id) => lib.find((c) => c.recipeId === id);

describe("Зв'язок продуктів з Коморою", () => {
  it('упевнено: та сама назва або ті самі слова в іншому порядку', () => {
    expect(matchScore('Яйця', 'Яйця')).toBe(2);
    expect(matchScore('Червона сочевиця', 'Сочевиця червона')).toBe(2);
    expect(matchScore('Куряче філе', 'Курячі стегна')).toBe(1);
    expect(matchScore('Кмин', 'Яйця')).toBe(0);
  });

  it('planLinks: один упевнений збіг — сам; кілька чи лише схожі — питання', () => {
    const ing = [
      { name: 'Червона сочевиця' }, { name: 'Куряче стегно' }, { name: "Куряче м'ясо" }, { name: 'Кмин' }, { name: 'Яйця', productId: 'p-eggs' }, { name: 'яйця' },
    ];
    const { auto, ask } = planLinks(ing, PRODUCTS);
    expect(auto).toContainEqual({ name: 'Червона сочевиця', productId: 'p-lentil' });
    expect(auto).toContainEqual({ name: 'яйця', productId: 'p-eggs' }); // та сама назва вже зв'язана в іншому рядку
    expect(auto).toContainEqual({ name: 'Куряче стегно', productId: 'p-chicken2' }); // інший відмінок
    expect(ask.find((a) => a.name === "Куряче м'ясо").candidates).toEqual(expect.arrayContaining(['p-chicken', 'p-chicken2']));
    expect(ask.find((a) => a.name === 'Кмин').candidates).toEqual([]);
  });

  it("'none' — поза Коморою: питання не повторюється, а продукт не зв'язаний", () => {
    const ing = applyLinks([{ recipeId: 'b', name: 'Кмин' }], [{ name: 'кмин', productId: NONE }]);
    expect(planLinks(ing, PRODUCTS).ask).toEqual([]);
    const d = buildLibrary({ ...ROWS, ingredients: ing }).find((c) => c.recipeId === 'b');
    expect(d.ingredients[0].productId).toBe('');
  });

  it('страва знає запаси й грами', () => {
    expect(card('a').ingredients.map((x) => [x.productId, x.pantry, x.grams])).toEqual([['p-eggs', false, 110], ['p-oil', true, 5]]);
  });
});

describe('Продукти: запаси й «Немає вдома»', () => {
  const start = () => S.newSession([card('a'), card('b')], 1000, 'set-1');

  it('запас відмічається один раз на сесію', () => {
    let s = S.toggleProduct(start(), 0, '1'); // олія в першій страві
    expect(S.isChecked(s, 1, '1')).toBe(true);
    expect(S.alreadyOut(s, 1, '1')).toBe(true);
    expect(S.alreadyOut(s, 0, '1')).toBe(false);
    s = S.toggleProduct(s, 1, '1');
    expect(S.isChecked(s, 0, '1')).toBe(false);
  });

  it('звичайний продукт — лише в своїй страві', () => {
    const s = S.toggleProduct(start(), 0, '0');
    expect(S.leftCount(s, 0)).toBe(1);
  });

  it('«Немає вдома» рахується як оброблене і знімається тапом', () => {
    let s = S.toggleMissing(start(), 0, '0');
    expect(S.isMissing(s, 0, '0')).toBe(true);
    expect(S.leftCount(s, 0)).toBe(1);
    s = S.toggleProduct(s, 0, '1');
    expect(S.leftCount(s, 0)).toBe(0);
    expect(S.isLocked(s, 1)).toBe(false);
    s = S.toggleProduct(s, 0, '0');
    expect(S.isMissing(s, 0, '0')).toBe(false);
    expect(S.isChecked(s, 0, '0')).toBe(false);
  });

  it('журнал: запис на страву, missing і використані грами', () => {
    let s = start();
    s = S.toggleMissing(s, 0, '0');
    s = S.toggleProduct(s, 0, '1');
    s = S.toggleProduct(s, 1, '0');
    s = S.toggleProduct(s, 1, '2');
    s = { ...s, finishedAt: Date.UTC(2026, 11, 2, 8) };
    expect(S.cooklogEntries(s)).toEqual([
      { id: `${s.id}-0`, at: '2026-12-02T08:00:00.000Z', recipeId: 'a', setId: 'set-1', missing: 'p-eggs', used: 'p-oil=5', kcal: '', protein: '' },
      { id: `${s.id}-1`, at: '2026-12-02T08:00:00.000Z', recipeId: 'b', setId: 'set-1', missing: '', used: 'p-lentil=80;p-oil=15', kcal: '', protein: '' },
    ]);
  });

  it('щонайбільше дві страви', () => {
    expect(S.MAX_DISHES).toBe(2);
  });
});

describe('Набори', () => {
  const keys = [card('a').key, card('b').key];
  it('створення, перейменування, видалення й злиття з таблицею', () => {
    const set = makeSet({ name: ' Ранок ', keys: [...keys, 'зайва'], days: [3, 1] }, new Date('2026-12-01T10:00:00Z'));
    expect(set).toMatchObject({ name: 'Ранок', days: 'пн,ср' });
    expect(itemsOf(set)).toEqual(keys);
    const renamed = editSet(set, { name: 'Будні' }, new Date('2026-12-02T10:00:00Z'));
    expect(mergeSets([set], [renamed])).toEqual([renamed]);
    expect(mergeSets([renamed], [set])).toEqual([renamed]); // старіша зміна не перемагає
    expect(mergeSets([set], [removeSet(set, new Date('2026-12-03T10:00:00Z'))])).toEqual([]);
  });

  it('у бібліотеці: спершу ті, що зазвичай сьогодні; без страв — сховані', () => {
    const mon = new Date(2026, 10, 30); // понеділок
    const s1 = makeSet({ name: 'Перший', keys }, new Date('2026-12-01T10:00:00Z'));
    const s2 = makeSet({ name: 'Понеділок', keys: [keys[1]], days: [1] }, new Date('2026-12-02T10:00:00Z'));
    const gone = makeSet({ name: 'Нема страв', keys: ['x/'] });
    const list = setCards([s1, s2, gone], lib, mon);
    expect(list.map((x) => x.set.name)).toEqual(['Понеділок', 'Перший']);
    expect(setFor([s1, s2], keys)).toBe(s1);
    expect(setFor([s1, s2], [...keys].reverse())).toBe(null);
  });
});

describe('Може не бути вдома (журнал Комори)', () => {
  const ev = (id, date, productId, type, value = '') => ({ id, date, productId, type, value });
  it('закінчилось — так; куплено недавно — ні; без даних — ні', () => {
    const events = [
      ev('1', '2026-11-01', 'p-eggs', 'added'), ev('2', '2026-11-01', 'p-eggs', 'bought', '1'),
      ev('3', '2026-11-25', 'p-eggs', 'ranOut'),
      ev('4', '2026-11-01', 'p-lentil', 'added'), ev('5', '2026-11-30', 'p-lentil', 'bought', '1'),
      ev('6', '2026-10-01', 'p-chicken', 'added'), ev('7', '2026-10-01', 'p-chicken', 'bought', '1'), // 7 днів на пачку → давно скінчилось
    ];
    const out = outOfStock(PRODUCTS, events, '2026-12-02');
    expect([...out].sort()).toEqual(['p-chicken', 'p-eggs']);
  });

  it('скасована подія не рахується', () => {
    const events = [
      ev('1', '2026-11-01', 'p-eggs', 'added'), ev('2', '2026-11-28', 'p-eggs', 'bought', '1'),
      ev('3', '2026-11-30', 'p-eggs', 'ranOut'), ev('4', '2026-11-30', 'p-eggs', 'undone', '3'),
    ];
    expect(outOfStock(PRODUCTS, events, '2026-12-02').has('p-eggs')).toBe(false);
  });
});

/* ---------- Apps Script ---------- */

function fakeSheets() {
  const sheets = new Map();
  const mk = (name) => {
    const rows = [];
    const sheet = {
      rows,
      getName: () => name,
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      getMaxRows: () => 1000,
      setFrozenRows() {},
      getRange(r, c, nr = 1, nc = 1) {
        const range = {
          setNumberFormat: () => range, setFontWeight: () => range,
          setValues(v) { v.forEach((row, i) => { rows[r - 1 + i] = rows[r - 1 + i] || []; row.forEach((x, j) => { rows[r - 1 + i][c - 1 + j] = x; }); }); return range; },
          setValue(x) { return range.setValues([[x]]); },
          getDisplayValues() { return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => String(rows[r - 1 + i]?.[c - 1 + j] ?? ''))); },
        };
        return range;
      },
      deleteRows(start, n) { rows.splice(start - 1, n); },
      deleteRow(r) { rows.splice(r - 1, 1); },
    };
    sheets.set(name, sheet);
    return sheet;
  };
  return { getSheetByName: (n) => sheets.get(n) || null, insertSheet: mk, getSheets: () => [...sheets.values()], deleteSheet: (s) => sheets.delete(s.getName()) };
}

function load() {
  const ss = fakeSheets();
  const props = {};
  const ctx = {
    SpreadsheetApp: { getActive: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    Utilities: { getUuid: () => '12345678-1234-1234-1234-123456789abc' },
    Logger: { log() {} },
    ContentService: { createTextOutput: (t) => ({ setMimeType: () => ({ text: t }) }), MimeType: { JSON: 'json' } },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'), ctx);
  const key = () => props.KEY;
  const get = (params) => JSON.parse(ctx.doGet({ parameter: { key: key(), ...params } }).text);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ key: key(), ...body }) } }).text);
  return { ctx, ss, get, post };
}

describe('Apps Script: етап 2', () => {
  it('setup створює sets і cooklog, а в products — колонку pantry', () => {
    const { ctx, ss } = load();
    ctx.setup();
    expect(ss.getSheetByName('sets').rows[0]).toEqual(['id', 'name', 'items', 'days', 'createdAt', 'updatedAt', 'deletedAt']);
    expect(ss.getSheetByName('cooklog').rows[0]).toEqual(['id', 'at', 'recipeId', 'setId', 'missing', 'used']);
    expect(ss.getSheetByName('products').rows[0].at(-1)).toBe('pantry');
  });

  it('журнал лише дописується без дублікатів; Комора читає його з позиції', () => {
    const { ctx, get, post } = load();
    ctx.setup();
    const e = { id: 'c1', at: '2026-12-02T08:00:00Z', recipeId: 'a', setId: '', missing: 'p-eggs', used: 'p-oil=5' };
    expect(post({ recipesApp: true, cooklog: [e] })).toMatchObject({ ok: true, cooklogAdded: 1 });
    expect(post({ recipesApp: true, cooklog: [e, { ...e, id: 'c2' }] })).toMatchObject({ cooklogAdded: 1 });
    const pull = get({ action: 'pull', cooklogFrom: '1' });
    expect(pull.cooklogTotal).toBe(2);
    expect(pull.cooklog.map((x) => x.id)).toEqual(['c2']);
    expect(get({ action: 'pull' }).cooklog[0]).toEqual(e);
  });

  it('набори: новіша зміна перемагає, видалені не віддаються', () => {
    const { ctx, get, post } = load();
    ctx.setup();
    const set = { id: 's1', name: 'Ранок', items: 'a/;b/', days: 'пн', createdAt: '1', updatedAt: '2026-12-02T10:00:00Z', deletedAt: '' };
    post({ recipesApp: true, sets: [set] });
    post({ recipesApp: true, sets: [{ ...set, name: 'Старе', updatedAt: '2026-12-01T10:00:00Z' }] });
    expect(get({ action: 'recipes' }).sets).toEqual([set]);
    post({ recipesApp: true, sets: [{ ...set, deletedAt: 'x', updatedAt: '2026-12-03T10:00:00Z' }] });
    expect(get({ action: 'recipes' }).sets).toEqual([]);
  });

  it("зв'язки пишуть productId в усі рядки з цією назвою", () => {
    const { ctx, ss, get, post } = load();
    ctx.seedRecipes();
    const name = ss.getSheetByName('ingredients').rows[1][4];
    expect(post({ recipesApp: true, links: [{ name: name.toUpperCase(), productId: 'p-x' }] }).linksApplied).toBeGreaterThan(0);
    const res = get({ action: 'recipes' });
    expect(res.ingredients.filter((r) => r.name.toLowerCase() === name.toLowerCase()).every((r) => r.productId === 'p-x')).toBe(true);
  });

  it('recipes віддає журнал Комори й поля товарів для прогнозу', () => {
    const { ctx, get, post } = load();
    ctx.setup();
    post({
      products: [{ id: 'p1', name: 'Яйця', packType: 'tray', packSize: '10', unit: 'pcs', daysPerPack: '14', pantry: 'true', updatedAt: '1' }],
      events: [{ id: 'e1', date: '2026-12-01', productId: 'p1', type: 'bought', value: '1', createdAt: '', seq: '1' }],
    });
    const res = get({ action: 'recipes' });
    expect(res.products[0]).toMatchObject({ id: 'p1', packType: 'tray', daysPerPack: '14', pantry: 'true' });
    expect(res.events).toEqual([{ id: 'e1', date: '2026-12-01', productId: 'p1', type: 'bought', value: '1' }]);
  });
});

describe('Таблиця «Господа» через ядро', () => {
  async function connected() {
    await import('fake-indexeddb/auto');
    const { createHospoda, setToken } = await import('hospoda-core');
    const { fakeGoogle } = await import('./fakeGoogle.js');
    const g = fakeGoogle();
    const h = createHospoda({ app: 'recipes', fetchFn: g.fetch });
    await h.init();
    await h.signOut(); // забути таблицю попереднього тесту
    await setToken('t1');
    await h.signIn();
    const { id } = await h.connect();
    return { g, h, id };
  }

  it('журнал, набори й зв’язки доходять до таблиці; читання — без видалених', async () => {
    const { pushOutbox, pullRecipes } = await import('../src/sync.js');
    const { g, h, id } = await connected();
    await h.append('ingredients', { recipeId: 'r1', order: '1', name: 'Яйця', qty: '3 шт.' });
    await h.append('ingredients', { recipeId: 'r2', order: '1', name: 'яйця', qty: '2 шт.' });
    await h.upsert('products', { id: 'p1', name: 'Яйця', pantry: 'true' });
    await h.upsert('products', { id: 'p2', name: 'Старе', deleted: 'true' });
    await h.sync();

    await pushOutbox(h, [
      { kind: 'cooklog', data: { id: 'c1', at: '2026-12-04T08:00:00Z', recipeId: 'r1', setId: '', missing: '', used: 'p1=150' } },
      { kind: 'set', data: { id: 's1', name: 'Субота', items: 'r1;r2', days: 'сб' } },
      { kind: 'set', data: { id: 's2', name: 'Старий', items: 'r1', days: '', deletedAt: '2026-12-01' } },
      { kind: 'link', data: { name: 'Яйця', productId: 'p1' } },
    ]);
    expect(g.table(id, 'cooklog')[0]).toMatchObject({ id: 'c1', used: 'p1=150' });
    expect(g.table(id, 'ingredients').map((r) => r.productId)).toEqual(['p1', 'p1']);

    const data = await pullRecipes(h);
    expect(data.sets.map((x) => x.id)).toEqual(['s1']);
    expect(data.products.map((p) => p.id)).toEqual(['p1']);
    expect(data.ingredients[0]._row).toBeUndefined();
  });

  it('вхід минув — AuthNeeded, а записи чекають у черзі ядра', async () => {
    const { pushOutbox, pullRecipes } = await import('../src/sync.js');
    const { setToken } = await import('hospoda-core');
    const { h } = await connected();
    await setToken('t1', 0);
    await h.init();
    await expect(pushOutbox(h, [{ kind: 'cooklog', data: { id: 'c9', at: '', recipeId: 'r1' } }])).rejects.toThrow('увійти');
    await expect(pullRecipes(h)).rejects.toThrow('увійти');
    expect((await h.status()).pending).toBe(1);
  });
});
