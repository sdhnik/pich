// Генератор меню (етап 6): слоти, залишки упаковок, фільтри й пошук.
import { describe, it, expect } from 'vitest';
import { buildLibrary } from '../src/core/recipes.js';
import {
  weekSlots, nextWeekStart, parseGenProduct, simulateProduct, makeContext, generateWeek, alternatives, planSummary,
  slotsToRebuild, rebuildWeek,
} from '../src/core/generator.js';
import { stockState } from '../src/core/stock.js';
import { homeStock } from '../src/core/autoWeek.js';
import { requestsOf } from '../src/core/plan.js';

const P = (id, extra = {}) => ({ id, name: id, unit: 'g', packType: 'package', packSize: 200, storage: 'cupboard', ...extra });

describe('тиждень і слоти', () => {
  it('пн–пт сніданок і ланч-бокс, сб–нд сніданок і страва вихідних', () => {
    const s = weekSlots('2026-12-14');
    expect(s).toHaveLength(14);
    expect(s[0]).toEqual({ id: '2026-12-14/breakfast', date: '2026-12-14', day: 1, slot: 'breakfast' });
    expect(s.filter((x) => x.slot === 'weekend').map((x) => x.date)).toEqual(['2026-12-19', '2026-12-20']);
  });
  it('наступний тиждень починається в понеділок', () => {
    expect(nextWeekStart('2026-12-13')).toBe('2026-12-14'); // неділя → завтра
    expect(nextWeekStart('2026-12-12')).toBe('2026-12-14'); // субота
    expect(nextWeekStart('2026-12-14')).toBe('2026-12-21'); // понеділок → наступний
  });
});

describe('залишок упаковки', () => {
  const packs = (n, exp) => Array.from({ length: n }, () => ({ g: 250, exp }));
  const fish = parseGenProduct(P('fish', { packSize: 400, shelfLifeDays: 2, storage: 'fridge' }));
  it('швидкопсувне: решта упаковки псується', () => {
    const r = simulateProduct(fish, [{ day: 1, grams: 150 }]);
    expect(r).toMatchObject({ packs: 1, buyG: 400, wasteG: 250, spoiledUses: 0 });
  });
  it('страва після терміну — порушення', () => {
    expect(simulateProduct(fish, [{ day: 3, grams: 150 }]).spoiledUses).toBe(1);
  });
  it('можна заморозити — залишок іде в морозилку', () => {
    const p = parseGenProduct(P('m', { packSize: 500, shelfLifeDays: 3, freezable: 'true' }));
    expect(simulateProduct(p, [{ day: 1, grams: 200 }])).toMatchObject({ wasteG: 0, freezeG: 300 });
  });
  it("можна заморозити: м'ясо на суботу морозиться після закупів, розморожене живе 2 дні", () => {
    const mince = parseGenProduct(P('mince', { packSize: 500, shelfLifeDays: 2, freezable: 'true' }));
    const r = simulateProduct(mince, [{ day: 6, grams: 300 }]);
    expect(r).toMatchObject({ packs: 1, spoiledUses: 0, frozenUses: 1, wasteG: 200 });
    // пн свіже, решта йде в морозилку й доїдається в суботу
    expect(simulateProduct(mince, [{ day: 1, grams: 250 }, { day: 6, grams: 250 }])).toMatchObject({ packs: 1, wasteG: 0, freezeG: 0 });
  });
  it('відкрита банка живе openDays: пізнє використання відкриває нову', () => {
    const jar = parseGenProduct(P('coco', { packSize: 400, unit: 'ml', openDays: 3 }));
    const r = simulateProduct(jar, [{ day: 1, grams: 200 }, { day: 5, grams: 200 }]);
    expect(r.packs).toBe(2);
    expect(r.wasteG).toBe(400);
    expect(simulateProduct(jar, [{ day: 1, grams: 200 }, { day: 3, grams: 200 }])).toMatchObject({ packs: 1, wasteG: 0 });
  });
  it('спершу те, що вдома; на вагу — рівно скільки треба', () => {
    expect(simulateProduct(parseGenProduct(P('rice', { packSize: 500 })), [{ day: 2, grams: 300 }], { lots: [{ g: 400, exp: Infinity }] })).toMatchObject({ packs: 0, buyG: 0 });
    const w = parseGenProduct(P('pot', { packType: 'weight', unit: 'kg', packSize: 1 }));
    expect(simulateProduct(w, [{ day: 1, grams: 300 }])).toMatchObject({ buyG: 300, wasteG: 0 });
  });
  it('довге зберігання: решта лишається на наступні тижні', () => {
    expect(simulateProduct(parseGenProduct(P('pasta', { packSize: 500 })), [{ day: 1, grams: 100 }])).toMatchObject({ wasteG: 0, leftG: 400 });
  });
  it('домашні пачки: термін від дня покупки, відкривається з першої страви', () => {
    const quark = parseGenProduct(P('quark', { packSize: 250, shelfLifeDays: 5, openDays: 3, storage: 'fridge' }));
    // 3 пачки вдома, придатні до середи (день 3): дві страви в пн і вт беруть одну пачку, решта псується.
    const r = simulateProduct(quark, [{ day: 1, grams: 125 }, { day: 2, grams: 125 }], { lots: packs(3, 3) });
    expect(r).toMatchObject({ packs: 0, wasteG: 500 });
    // страва в четвер — домашні вже зіпсовані, треба купити нову, а свіжа пачка живе лише 5 днів від неділі
    const late = simulateProduct(quark, [{ day: 4, grams: 125 }], { lots: packs(3, 3) });
    expect(late.packs).toBe(1);
    expect(late.wasteG).toBe(750 + 125);
  });
  it('відкрита домашня пачка живе openDays, наступна страва відкриває другу', () => {
    const quark = parseGenProduct(P('quark', { packSize: 250, shelfLifeDays: 14, openDays: 3, storage: 'fridge' }));
    const r = simulateProduct(quark, [{ day: 1, grams: 100 }, { day: 5, grams: 100 }], { lots: packs(2, 14) });
    expect(r.packs).toBe(0);
    expect(r.wasteG).toBe(150 + 150); // залишки обох відкритих пачок
  });
  it('відкрита вдома пачка — перша, а її рештка на кінець тижня — зайве', () => {
    const milk = parseGenProduct(P('milk', { packSize: 1000, unit: 'ml', openDays: 3, storage: 'fridge' }));
    const lots = [{ g: 1000, exp: Infinity }, { g: 300, exp: 2, opened: true }];
    expect(simulateProduct(milk, [{ day: 1, grams: 200 }], { lots })).toMatchObject({ packs: 0, wasteG: 100, leftG: 1000 });
    expect(simulateProduct(milk, [{ day: 4, grams: 200 }], { lots })).toMatchObject({ packs: 0, wasteG: 300 + 800 });
    // відкрите в суботу не доживе до страв наступного тижня — теж зайве
    expect(simulateProduct(milk, [{ day: 6, grams: 200 }])).toMatchObject({ packs: 1, wasteG: 800, leftG: 0 });
  });
  it('невідомо коли відкрите: перша страва дає верхню межу, далі діє термін після відкриття (як у ядрі)', () => {
    const jar = parseGenProduct(P('jar', { packSize: 500, openDays: 3 }));
    const lots = [{ g: 300, exp: Infinity, loose: true }];
    expect(simulateProduct(jar, [{ day: 1, grams: 100 }, { day: 3, grams: 100 }], { lots })).toMatchObject({ packs: 0, wasteG: 100 });
    expect(simulateProduct(jar, [{ day: 1, grams: 100 }, { day: 6, grams: 100 }], { lots })).toMatchObject({ packs: 1 });
    // почата поза стравами — так само, хоч поруч є ще невідоме
    expect(simulateProduct(jar, [{ day: 1, grams: 100 }, { day: 6, grams: 100 }], { lots: [{ g: 300, exp: Infinity, touched: true }] })).toMatchObject({ packs: 1 });
  });
  it('у невідомому залишку кілька упаковок: дати немає, нічого не списуємо за припущенням', () => {
    const jar = parseGenProduct(P('jar', { packSize: 500, openDays: 3 }));
    expect(simulateProduct(jar, [{ day: 1, grams: 100 }, { day: 6, grams: 100 }], { lots: [{ g: 900, exp: Infinity, loose: true }] })).toMatchObject({ packs: 0, wasteG: 0, leftG: 700 });
  });
  it('закупи в суботу: термін на день коротший, недільна страва перед тижнем бере з них', () => {
    expect(simulateProduct(fish, [{ day: 2, grams: 150 }], { shopDay: 0 }).spoiledUses).toBe(0);
    expect(simulateProduct(fish, [{ day: 2, grams: 150 }], { shopDay: -1 }).spoiledUses).toBe(1);
    expect(simulateProduct(fish, [{ day: 0, grams: 150 }, { day: 1, grams: 250 }], { shopDay: -1 })).toMatchObject({ packs: 1, need: 400, beforeG: 150, fromBuyG: 400, wasteG: 0 });
  });
  it('наступні закупи до неділі: свіже для неділі купується вже тоді', () => {
    const r = simulateProduct(fish, [{ day: 1, grams: 150 }, { day: 7, grams: 150 }], { shopDay: -1, topDay: 6 });
    expect(r).toMatchObject({ packs: 1, fromBuyG: 150, topG: 400, spoiledUses: 0 });
  });
  it('штуки без ваги штуки — невідомо', () => {
    expect(simulateProduct(parseGenProduct(P('x', { unit: 'pcs' })), [{ day: 1, grams: 1 }]).unknown).toBe(true);
  });
});

// Маленька бібліотека: 8 сніданків, 6 ланч-боксів, 3 на вихідні.
function rows() {
  const recipes = []; const ingredients = [];
  const add = (id, category, ings, extra = {}) => {
    recipes.push({ id, name: id, category, minDaysBetween: '7', ...extra });
    ings.forEach(([productId, grams], i) => ingredients.push({ recipeId: id, order: i, productId, name: productId, grams: String(grams) }));
  };
  for (let i = 1; i <= 8; i += 1) add(`bf${i}`, 'breakfast', [['oats', 50], [`fruit${i}`, 100]]);
  add('feta1', 'lunchbox', [['feta', 100], ['rice', 80]]);
  add('feta2', 'lunchbox', [['feta', 100], ['pasta', 80]]);
  add('fish', 'lunchbox', [['salmon', 150], ['rice', 80]]);
  add('ball1', 'lunchbox', [['mince', 150], ['rice', 80]], { family: 'meatballs' });
  add('ball2', 'lunchbox', [['mince', 150], ['pasta', 80]], { family: 'meatballs' });
  add('beans', 'lunchbox', [['beans', 200], ['rice', 80]]);
  add('veg', 'lunchbox', [['zucchini', 200], ['pasta', 80]]);
  // вихідні: два сніданки, два обіди, одна «обидва»
  ['breakfast', 'breakfast', 'lunch', 'lunch', 'both'].forEach((slot, i) => add(`we${i + 1}`, 'weekend', [['flour', 100], [`fruit${i + 1}`, 100]], { slot }));
  const products = [
    P('oats', { packSize: 500 }), P('rice', { packSize: 1, unit: 'kg' }), P('pasta', { packSize: 500 }), P('flour', { packSize: 1, unit: 'kg' }),
    P('feta', { packSize: 200, shelfLifeDays: 14, openDays: 5, storage: 'fridge' }),
    P('salmon', { packSize: 300, shelfLifeDays: 2, storage: 'fridge' }),
    P('mince', { packSize: 300, shelfLifeDays: 2, storage: 'fridge', freezable: 'true' }),
    P('beans', { packSize: 400, openDays: 3 }), P('zucchini', { packType: 'weight', unit: 'kg', packSize: 1, shelfLifeDays: 7 }),
    ...Array.from({ length: 8 }, (_, i) => P(`fruit${i + 1}`, { packType: 'weight', unit: 'g', packSize: 100 })),
  ];
  return { recipes, ingredients, products };
}

function ctxOf(extra = {}) {
  const r = rows();
  const dishes = buildLibrary({ ...r, steps: [] });
  return makeContext({ weekStart: '2026-12-14', dishes, recipes: r.recipes, products: r.products, ...extra });
}
const names = (plan, ctx, slot) => ctx.slots.filter((s) => s.slot === slot).map((s) => ctx.dishes.get(plan[s.id])?.recipeId);

describe('складання тижня', () => {
  it('усі слоти заповнені, страва не повторюється, одна родина раз на тиждень', () => {
    const ctx = ctxOf();
    const { plan } = generateWeek(ctx);
    expect(Object.keys(plan)).toHaveLength(14);
    const all = Object.values(plan);
    expect(new Set(all).size).toBe(14);
    const lunch = names(plan, ctx, 'lunchbox');
    expect(lunch.filter((x) => x.startsWith('ball')).length).toBeLessThanOrEqual(1);
  });
  it('риба (2 дні) — лише в пн або вт', () => {
    const ctx = ctxOf();
    const { plan } = generateWeek(ctx);
    for (const s of ctx.slots) if (s.day > 2) expect(plan[s.id]).not.toBe('fish/');
    const alt = alternatives(plan, '2026-12-17/lunchbox', ctx, 10).map((a) => a.key);
    expect(alt).not.toContain('fish/');
  });
  it('фету купують під дві страви поспіль, без залишку', () => {
    const ctx = ctxOf();
    const { plan } = generateWeek(ctx);
    const days = ctx.slots.filter((s) => ['feta1/', 'feta2/'].includes(plan[s.id])).map((s) => s.day);
    expect(days).toHaveLength(2); // фета смачна: одна страва без другої лишила б пів упаковки
    expect(Math.abs(days[0] - days[1])).toBeLessThan(5);
    expect(planSummary(plan, ctx).waste.find((w) => w.productId === 'feta')).toBeUndefined();
  });
  it('вихідні: на сніданок — сніданок вихідних, на обід — обід вихідних', () => {
    const ctx = ctxOf();
    const { plan } = generateWeek(ctx);
    for (const s of ctx.slots.filter((x) => x.weekend)) {
      const d = ctx.dishes.get(plan[s.id]);
      expect(d.category).toBe('weekend');
      expect(['both', s.slot === 'breakfast' ? 'breakfast' : 'lunch']).toContain(d.slot);
    }
  });
  it('закріплена страва лишається на своєму місці', () => {
    const ctx = ctxOf();
    const { plan } = generateWeek(ctx, { locked: { '2026-12-20/weekend': 'we3/' } });
    expect(plan['2026-12-20/weekend']).toBe('we3/');
    expect(names(plan, ctx, 'weekend').filter((x) => x === 'we3')).toHaveLength(1);
  });
  it('журнал готування: страва, зварена 3 дні тому, не повертається (раз на 7 днів)', () => {
    const ctx = ctxOf({ cooklog: [{ at: '2026-12-15T07:00:00Z', recipeId: 'bf1' }] });
    const { plan } = generateWeek(ctx);
    const bf1 = ctx.slots.find((s) => plan[s.id] === 'bf1/');
    if (bf1) expect(bf1.date >= '2026-12-22').toBe(true);
    expect(ctx.slots.filter((s) => plan[s.id] === 'bf1/' && s.date < '2026-12-22')).toHaveLength(0);
  });
  it('швидкопсувне вдома, куплене давно, не стоїть на кінець тижня', () => {
    // лосось куплено в суботу (за день до закупів), живе 2 дні → придатний лише в понеділок
    const ctx = ctxOf({ home: new Map([['salmon', 300]]), bought: new Map([['salmon', '2026-12-12']]) });
    expect(ctx.lots.get('salmon')[0].exp).toBe(1);
    const { plan } = generateWeek(ctx);
    for (const s of ctx.slots) if (s.day > 2) expect(plan[s.id]).not.toBe('fish/');
  });
  it('доїдає те, що вдома', () => {
    const ctx = ctxOf({ home: new Map([['beans', 400]]) });
    const { plan } = generateWeek(ctx);
    expect(Object.values(plan)).toContain('beans/');
  });
  it('три заміни для слоту, без поточної страви', () => {
    const ctx = ctxOf();
    const { plan } = generateWeek(ctx);
    const alt = alternatives(plan, '2026-12-14/breakfast', ctx);
    expect(alt.length).toBeLessThanOrEqual(3);
    expect(alt.map((a) => a.key)).not.toContain(plan['2026-12-14/breakfast']);
    for (const a of alt) expect(ctx.dishes.get(a.key).category).toBe('breakfast');
  });
  it('список закупів: цілі упаковки в одиницях Комори', () => {
    const ctx = ctxOf();
    const plan = { '2026-12-14/lunchbox': 'feta1/', '2026-12-15/lunchbox': 'feta2/' };
    const s = planSummary(plan, ctx);
    expect(s.buy.find((b) => b.productId === 'feta')).toMatchObject({ packs: 1, qty: 200, unit: 'g' });
    expect(s.buy.find((b) => b.productId === 'rice')).toMatchObject({ packs: 1, qty: 1, unit: 'kg' });
  });
  it('різні запуски дають різний тиждень', () => {
    const a = generateWeek(ctxOf({ seed: 1 })).plan;
    const b = generateWeek(ctxOf({ seed: 2 })).plan;
    const c = generateWeek(ctxOf({ seed: 3 })).plan;
    expect(JSON.stringify(a) !== JSON.stringify(b) || JSON.stringify(a) !== JSON.stringify(c)).toBe(true);
  });
});

describe('запити на покупку під план', () => {
  it('скільки докупити до того, що вдома, в одиницях Комори; зайве з минулого плану — dropped', () => {
    const ctx = ctxOf({ home: new Map([['rice', 50]]) });
    const plan = { '2026-12-14/lunchbox': 'feta1/', '2026-12-15/lunchbox': 'feta2/' };
    const old = [{ id: '2026-12-14/salmon', productId: 'salmon', qty: '0.3', forWeek: '2026-12-14', status: 'open' }];
    const rows = requestsOf('2026-12-14', plan, ctx, { old, now: 'T' });
    const by = Object.fromEntries(rows.map((r) => [r.productId, r]));
    expect(by.feta).toMatchObject({ id: '2026-12-14/feta', qty: '200', reason: 'plan', forWeek: '2026-12-14', status: 'open' });
    expect(by.rice.qty).toBe('0.03'); // 80 г треба, 50 вдома → 30 г = 0,03 кг
    expect(by.pasta.qty).toBe('80');
    expect(by.salmon).toMatchObject({ status: 'dropped' });
  });
  it('вдома вистачає — рядок qty 0 (reason stock); той самий запит зберігає дату створення', () => {
    const ctx = ctxOf({ home: new Map([['rice', 1000]]) });
    const plan = { '2026-12-14/lunchbox': 'feta1/', '2026-12-15/lunchbox': 'feta2/' };
    const rows = requestsOf('2026-12-14', plan, ctx, { now: 'T2', old: [{ id: '2026-12-14/feta', productId: 'feta', qty: '200', forWeek: '2026-12-14', status: 'open', createdAt: 'T1' }] });
    const by = Object.fromEntries(rows.map((r) => [r.productId, r]));
    expect(by.rice).toMatchObject({ qty: '0', reason: 'stock', status: 'open' }); // новий рядок
    expect(by.feta).not.toHaveProperty('status'); // наявний — статус Комори
    expect(by.feta).toMatchObject({ qty: '200', createdAt: 'T1', updatedAt: 'T2' });
  });
  it('минулі слоти не рахуються', () => {
    const ctx = ctxOf();
    const rows = requestsOf('2026-12-14', { '2026-12-14/lunchbox': 'feta1/' }, ctx, { skip: ['2026-12-14/lunchbox'] });
    expect(rows).toEqual([]);
  });
});

describe('перебудова після закупів', () => {
  const plan = {
    '2026-12-14/lunchbox': 'feta1/', '2026-12-15/lunchbox': 'feta2/', '2026-12-16/lunchbox': 'veg/',
    '2026-12-14/breakfast': 'bf1/', '2026-12-15/breakfast': 'bf2/',
  };
  it('фети не було: міняються лише страви з фетою, і не з минулих днів', () => {
    const ctx = ctxOf({ noBuy: new Set(['feta']), afterShop: true, home: new Map([['rice', 1000], ['pasta', 500], ['beans', 400]]) });
    expect(slotsToRebuild(plan, ctx, '2026-12-13').sort()).toEqual(['2026-12-14/lunchbox', '2026-12-15/lunchbox']);
    expect(slotsToRebuild(plan, ctx, '2026-12-14')).toEqual(['2026-12-15/lunchbox']); // понеділок уже минув
    const { plan: next, changed } = rebuildWeek(plan, ['2026-12-14/lunchbox', '2026-12-15/lunchbox'], ctx);
    expect(changed.sort()).toEqual(['2026-12-14/lunchbox', '2026-12-15/lunchbox']);
    expect(Object.values(next)).not.toContain('feta1/');
    expect(Object.values(next)).not.toContain('feta2/');
    expect(Object.values(next)).toContain('beans/'); // квасоля вдома — не треба докуповувати
    for (const id of ['2026-12-16/lunchbox', '2026-12-14/breakfast', '2026-12-15/breakfast']) expect(next[id]).toBe(plan[id]);
    expect(Object.keys(next).sort()).toEqual(Object.keys(plan).sort()); // порожні слоти лишаються порожні
  });
  it('фета вдома є — нічого не перебудовуємо', () => {
    const ctx = ctxOf({ noBuy: new Set(['feta']), afterShop: true, home: new Map([['feta', 200]]) });
    expect(slotsToRebuild(plan, ctx, '2026-12-13')).toEqual([]);
  });
  it('«не було» лишається в запитах, щоб Комора не пропонувала знову', () => {
    const ctx = ctxOf();
    const old = [{ id: '2026-12-14/feta', productId: 'feta', qty: '200', forWeek: '2026-12-14', status: 'missing' }, { id: '2026-12-14/salmon', productId: 'salmon', qty: '1', forWeek: '2026-12-14', status: 'missing' }];
    const rows = requestsOf('2026-12-14', { '2026-12-14/lunchbox': 'feta1/' }, ctx, { old, now: 'T' });
    // статус не пишемо: у таблиці лишається Коморин «missing» (і «Повернути», якщо його натиснули тим часом)
    expect(rows.find((r) => r.productId === 'feta')).not.toHaveProperty('status');
    expect({ ...old[0], ...rows.find((r) => r.productId === 'feta') }.status).toBe('missing');
    expect(rows.find((r) => r.productId === 'salmon')).toBeUndefined(); // не в плані, але й не dropped
  });
});

describe('запаси з Комори', () => {
  it('залишок у грамах на день закупів', () => {
    const products = [P('rice', { packSize: 1, unit: 'kg', daysPerPack: 100 })];
    const state = stockState(products, [{ id: 'e1', date: '2026-12-01', productId: 'rice', type: 'bought', value: '1' }], '2026-12-13');
    const g = homeStock(state).home.get('rice');
    expect(g).toBeGreaterThan(800);
    expect(g).toBeLessThan(1000);
  });
});

describe('заморожені залишки', () => {
  it('беруться раніше за покупку й не штрафуються як нове заморожування', async () => {
    const { simulateProduct, parseGenProduct } = await import('../src/core/generator.js');
    const mince = parseGenProduct({ id: 'mince', name: 'Фарш', unit: 'g', packSize: 500, shelfLifeDays: 2, freezable: 'true', storage: 'fridge' });
    const r = simulateProduct(mince, [{ day: 2, grams: 300 }], { frozenG: 300 });
    expect(r).toMatchObject({ packs: 0, thawG: 300, thawDay: 2, freezeG: 0, wasteG: 0 });
    const left = simulateProduct(mince, [], { frozenG: 300 });
    expect(left).toMatchObject({ frozenLeftG: 300, freezeG: 0 }); // лишається в морозилці, без штрафу
    const part = simulateProduct(mince, [{ day: 1, grams: 200 }], { frozenG: 300 });
    expect(part.wasteG).toBeCloseTo(100); // розморожене цілим шматком — решта не доживе
  });
});

describe('свіжість на всю кількість', () => {
  const products = [P('quark', { packSize: 250, shelfLifeDays: 4, storage: 'fridge' }), P('roll', { unit: 'pcs', gramsPerPiece: 100, buyDays: '6', shelfLifeDays: 3 }), P('oat')];
  const recipes = ['a', 'b', 'c'].map((id) => ({ id, name: id, category: 'breakfast', slot: 'both' })).concat({ id: 'r', name: 'r', category: 'weekend', slot: 'breakfast' }, { id: 'o', name: 'o', category: 'weekend', slot: 'breakfast' });
  const ing = (recipeId, productId, grams) => ({ recipeId, order: 1, productId, name: productId, qty: `${grams} г`, grams: String(grams) });
  const lib = { recipes, products, steps: [], ingredients: [ing('a', 'quark', 100), ing('b', 'quark', 100), ing('c', 'oat', 50), ing('r', 'roll', 100), ing('o', 'oat', 50)] };
  const ctx = (extra) => makeContext({ weekStart: '2026-12-14', dishes: buildLibrary(lib), recipes, products, ...extra });
  const fri = '2026-12-18/breakfast'; const thu = '2026-12-17/breakfast';
  it('вдома 50 г із 100 г, докуплене не доживе — страва не підходить', () => {
    const lots = (g) => new Map([['quark', [{ g, exp: '2026-12-20' }]]]);
    const keys = (g, plan = {}, id = fri) => alternatives(plan, id, ctx({ home: new Map([['quark', g]]), lots: lots(g) }), 9).map((x) => x.key);
    expect(keys(50)).toEqual(['c/']);
    expect(keys(100).sort()).toEqual(['a/', 'b/', 'c/']);
    // ті самі 100 г уже забирає страва четверга, а куплене в неділю до п'ятниці не доживе
    expect(keys(100, { [thu]: 'a/' })).toEqual(['c/']);
  });
  it('«купую й одразу з\'їдаю» — лише вручну', () => {
    const { plan } = generateWeek(ctx());
    expect(Object.values(plan)).not.toContain('r/');
    expect(generateWeek(ctx(), { locked: { '2026-12-19/breakfast': 'r/' } }).plan['2026-12-19/breakfast']).toBe('r/');
  });
});
