// Ротація страв між тижнями (G1): історія, штрафи й бонуси, місцева дата, черга готування.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildLibrary } from '../src/core/recipes.js';
import { makeContext, generateWeek, alternatives, planProducts, planScore, rebuildWeek, addDays, daysBetween } from '../src/core/generator.js';
import * as auto from '../src/core/autoWeek.js';
import { planIndex, rowsOf, pastSlots } from '../src/core/plan.js';
import { visibleQueue } from '../src/sync.js';

const TZ = process.env.TZ;
beforeAll(() => { process.env.TZ = 'Asia/Nicosia'; });
afterAll(() => { if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ; });

const WEEK = '2026-12-21';
const PREV = '2026-12-14';
const SAT = '2026-12-19';

/** Бібліотека: n страв на розділ; у кожної свій продукт на вагу, тож бали відрізняє лише ротація. */
function library({ breakfast = 12, lunchbox = 12, weekend = 10, gap = '7' } = {}) {
  const recipes = []; const ingredients = []; const products = [];
  const add = (id, category) => {
    recipes.push({ id, name: id, category, slot: 'both', minDaysBetween: gap });
    ingredients.push({ recipeId: id, order: 0, productId: `p-${id}`, name: `p-${id}`, grams: '100' });
    products.push({ id: `p-${id}`, name: `p-${id}`, unit: 'g', packType: 'weight', packSize: 100, storage: 'cupboard' });
  };
  for (let i = 1; i <= breakfast; i += 1) add(`bf${i}`, 'breakfast');
  for (let i = 1; i <= lunchbox; i += 1) add(`lb${i}`, 'lunchbox');
  for (let i = 1; i <= weekend; i += 1) add(`we${i}`, 'weekend');
  return { recipes, ingredients, products };
}
/** Рядки mealPlan тижня: сніданки bfN…, ланч-бокси lbN…, вихідні weN…, починаючи з номера from. */
function weekRows(weekStart, from = 1, extra = {}) {
  const out = [];
  const put = (day, slot, recipeId) => { const date = addDays(weekStart, day); out.push({ id: `${date}/${slot}`, date, slot, recipeId, portion: '1', status: 'planned', locked: '', ...extra }); };
  for (let i = 0; i < 5; i += 1) { put(i, 'breakfast', `bf${from + i}`); put(i, 'lunchbox', `lb${from + i}`); }
  [['breakfast', 5], ['weekend', 5], ['breakfast', 6], ['weekend', 6]].forEach(([slot, day], i) => put(day, slot, `we${from + i}`));
  return out;
}
const cooked = (rows) => rows.map((r) => ({ id: `c-${r.id}`, at: `${r.date}T06:00:00.000Z`, recipeId: r.recipeId, used: '', missing: '' }));
const idsOf = (plan) => Object.values(plan).map((k) => k.split('/')[0]);
const ctxOf = (lib, extra = {}) => makeContext({ weekStart: WEEK, today: SAT, dishes: buildLibrary(lib), recipes: lib.recipes, products: lib.products, ...extra });
/** Бал страви в порожньому тижні на слоті slot. */
const scoreOf = (ctx, id, slot = 'breakfast') => planScore({ [`${WEEK}/${slot}`]: `${id}/` }, ctx);

describe('повтори сусідніх тижнів', () => {
  it('у суботу генератор бачить недільну страву, яку ще не приготовано', () => {
    const lib = library({ weekend: 5 });
    const plan = weekRows(PREV);
    const done = cooked(plan.filter((r) => r.date <= SAT)); // неділя (we3, we4) — лише в плані
    const ctx = ctxOf(lib, { plan: planIndex(plan), cooklog: done, seed: 5 });
    // 7 днів від неділі — це знову неділя: у суботу недільні страви стояти не можуть зовсім.
    const sat = alternatives({}, `${addDays(WEEK, 5)}/weekend`, ctx, 99).map((a) => a.key);
    expect(sat).not.toContain('we3/');
    expect(sat).not.toContain('we4/');
    const { plan: next } = generateWeek(ctx);
    for (const id of ['we3', 'we4']) for (const [slot, key] of Object.entries(next)) if (key === `${id}/`) expect(slot.slice(0, 10)).toBe('2026-12-27');
  });

  it('є інші допустимі страви — жодного повтору, за будь-якого seed', () => {
    const lib = library({ weekend: 8 });
    // Звичні дні тягнуть до минулотижневих страв: м'яке правило не сміє переважити ротацію.
    lib.recipes = lib.recipes.map((r) => (['bf1', 'bf2', 'lb1', 'lb2'].includes(r.id) ? { ...r, days: 'пн,вт,ср,чт,пт' } : r));
    const plan = weekRows(PREV);
    for (let seed = 1; seed <= 15; seed += 1) {
      const { plan: next } = generateWeek(ctxOf(lib, { plan: planIndex(plan), cooklog: cooked(plan.slice(0, 12)), seed }));
      expect(Object.keys(next)).toHaveLength(14);
      const before = new Set(plan.map((r) => r.recipeId));
      expect(idsOf(next).filter((id) => before.has(id))).toEqual([]);
    }
  });

  it('мала бібліотека: спершу всі інші страви, вимушений повтор — але слот не порожній', () => {
    const lib = library({ breakfast: 7, lunchbox: 5, weekend: 4 });
    const plan = weekRows(PREV);
    const { plan: next } = generateWeek(ctxOf(lib, { plan: planIndex(plan), cooklog: cooked(plan), today: '2026-12-20', seed: 3 }));
    expect(Object.keys(next)).toHaveLength(14);
    expect(idsOf(next)).toEqual(expect.arrayContaining(['bf6', 'bf7'])); // обидві нові — у меню, решта три — повтор
  });

  it('закріплена повторювана страва лишається', () => {
    const plan = weekRows(PREV);
    const slot = `${WEEK}/breakfast`;
    const { plan: next } = generateWeek(ctxOf(library(), { plan: planIndex(plan), cooklog: cooked(plan), seed: 4 }), { locked: { [slot]: 'bf1/' } });
    expect(next[slot]).toBe('bf1/');
    expect(idsOf(next).filter((id) => /^bf[2-5]$/.test(id))).toEqual([]);
  });

  it('повтор сусіднього тижня можливий, а страва без придатного продукту — ні', () => {
    const lib = library({ breakfast: 2 });
    lib.products = lib.products.map((p) => (p.id === 'p-bf2' ? { ...p, packType: 'package', packSize: 200, shelfLifeDays: 2, storage: 'fridge' } : p));
    // Удома 50 г свіжого bf2 (до середи), треба 100 г: решту купували б, і до середи вона зіпсувалася б.
    const ctx = ctxOf(lib, { plan: planIndex([{ ...weekRows(PREV)[0], recipeId: 'bf1' }]), home: new Map([['p-bf2', 50]]), bought: new Map([['p-bf2', '2026-12-21']]) });
    const wed = `${addDays(WEEK, 2)}/breakfast`;
    expect(planProducts({ [wed]: 'bf2/' }, ctx).get('p-bf2').spoiledUses).toBe(1);
    expect(alternatives({}, wed, ctx, 2).map((a) => a.key)).toEqual(['bf1/']);
  });

  it('після закупів повтор кращий за страву, для якої в магазині не було продукту', () => {
    const lib = library({ breakfast: 3 });
    const ctx = ctxOf(lib, { plan: planIndex([{ ...weekRows(PREV)[0], recipeId: 'bf1' }]), today: WEEK, home: new Map([['p-bf1', 500]]), noBuy: new Set(['p-bf2', 'p-bf3']), afterShop: true });
    const id = `${addDays(WEEK, 2)}/breakfast`;
    expect(rebuildWeek({ [id]: 'bf2/' }, [id], ctx).plan[id]).toBe('bf1/');
  });
});

describe('повне меню важливіше за ротацію', () => {
  /** Рев'ю G1: п'ять сніданків; рибний bf1 живе 2 дні, тож може стояти лише в пн–вт, а був минулого понеділка. */
  const tight = (breakfast = 5) => {
    const lib = library({ breakfast });
    lib.products = lib.products.map((p) => (p.id === 'p-bf1' ? { ...p, shelfLifeDays: 2, storage: 'fridge' } : p));
    const row = weekRows(PREV)[0];
    return { lib, history: { plan: planIndex([row]), cooklog: cooked([row]) } };
  };
  const slotOf = (day, slot = 'breakfast') => `${addDays(WEEK, day)}/${slot}`;

  it('жоден слот не лишається порожнім, якщо повне меню можливе (seed 0–11)', () => {
    const { lib, history } = tight();
    for (let seed = 0; seed < 12; seed += 1) {
      const { plan } = generateWeek(ctxOf(lib, { ...history, seed }));
      expect(Object.keys(plan)).toHaveLength(14);
      expect([slotOf(0), slotOf(1)]).toContain(Object.keys(plan).find((id) => plan[id] === 'bf1/')); // лише поки свіжа
    }
  });

  it('є шоста страва — повтору немає, і меню повне', () => {
    const { lib, history } = tight(6);
    for (let seed = 0; seed < 12; seed += 1) {
      const { plan } = generateWeek(ctxOf(lib, { ...history, seed }));
      expect(Object.keys(plan)).toHaveLength(14);
      expect(idsOf(plan)).not.toContain('bf1');
    }
  });

  it('перестановка не чіпає закріплених і пропущених слотів', () => {
    const { lib, history } = tight();
    for (let seed = 0; seed < 12; seed += 1) {
      // Понеділок закріплено: bf1 може стати лише у вівторок.
      const one = generateWeek(ctxOf(lib, { ...history, seed }), { locked: { [slotOf(0)]: 'bf3/' } }).plan;
      expect(one).toMatchObject({ [slotOf(0)]: 'bf3/', [slotOf(1)]: 'bf1/' });
      expect(Object.keys(one)).toHaveLength(14);
      // Закріплено обидва дні, коли bf1 свіжа: повне меню неможливе, слот лишається порожнім, а не з зіпсованим.
      const locked = { [slotOf(0)]: 'bf3/', [slotOf(1)]: 'bf4/' };
      const two = generateWeek(ctxOf(lib, { ...history, seed }), { locked }).plan;
      expect(two).toMatchObject(locked);
      expect(Object.keys(two)).toHaveLength(13);
      expect(idsOf(two)).not.toContain('bf1');
      // Пропущений слот порожній, решта заповнена без повтору.
      const three = generateWeek(ctxOf(lib, { ...history, seed }), { skip: [slotOf(4)] }).plan;
      expect(three[slotOf(4)]).toBeUndefined();
      expect(Object.keys(three)).toHaveLength(13);
      expect(idsOf(three)).not.toContain('bf1');
    }
  });

  it('повтор прибирається перестановкою, коли інша страва годиться лише на інший день', () => {
    // bf6 свіжа лише в понеділок; bf1 була минулого тижня. Щоб обійтися без bf1, bf6 має стати саме на понеділок.
    const lib = library({ breakfast: 6 });
    lib.products = lib.products.map((p) => (p.id === 'p-bf6' ? { ...p, shelfLifeDays: 1, storage: 'fridge' } : p));
    const row = weekRows(PREV)[0];
    const locked = Object.fromEntries([1, 3].map((d, i) => [slotOf(d), `bf${i + 2}/`]));
    for (let seed = 0; seed < 12; seed += 1) {
      const { plan } = generateWeek(ctxOf(lib, { plan: planIndex([row]), cooklog: cooked([row]), seed }), { locked });
      expect(Object.keys(plan)).toHaveLength(14);
      expect(idsOf(plan)).not.toContain('bf1');
      expect(plan[slotOf(0)]).toBe('bf6/');
    }
  });
});

describe('згасання штрафу й бонуси', () => {
  const used = (weeks) => planIndex([{ id: 'x', date: addDays(WEEK, -7 * weeks), slot: 'breakfast', recipeId: 'bf1', status: 'planned' }]);
  const score = (weeks) => scoreOf(ctxOf(library(), { plan: used(weeks) }), 'bf1');

  it('що давніше, то менший штраф; від п’яти тижнів його немає', () => {
    const s = [1, 2, 3, 4, 5].map(score);
    for (let i = 1; i < s.length; i += 1) expect(s[i]).toBeGreaterThan(s[i - 1]);
    expect(s[3]).toBeLessThan(0);
    expect(s[4]).toBeGreaterThanOrEqual(0);
  });
  it('забута страва має невеликий обмежений бонус', () => {
    expect(score(8)).toBeGreaterThan(score(5));
    expect(score(60)).toBe(score(20));
    expect(score(60)).toBeLessThanOrEqual(3);
  });
  it('страва, якої ще не було, має бонус; з низькою оцінкою — ні', () => {
    const lib = library();
    const history = { plan: used(5) };
    expect(scoreOf(ctxOf(lib, history), 'bf2')).toBeGreaterThan(scoreOf(ctxOf(lib, history), 'bf1'));
    expect(scoreOf(ctxOf(lib, history), 'bf2')).toBeLessThanOrEqual(3);
    const rate = (rating) => ({ ...lib, recipes: lib.recipes.map((r) => (r.id === 'bf2' ? { ...r, rating } : r)) });
    // Оцінка сама знімає 0,6 бала за бал; понад це бонусу новизни немає.
    expect(scoreOf(ctxOf(rate('2'), history), 'bf2')).toBeCloseTo(-0.6);
  });
});

describe('історія страв', () => {
  it('повторна генерація не штрафує страви попереднього плану цього ж тижня', () => {
    const lib = library();
    const own = weekRows(WEEK, 6);
    const base = { plan: planIndex(weekRows(PREV)), cooklog: [], seed: 8 };
    const again = { ...base, plan: planIndex([...weekRows(PREV), ...own]) };
    expect(generateWeek(ctxOf(lib, again)).plan).toEqual(generateWeek(ctxOf(lib, base)).plan);
    expect(scoreOf(ctxOf(lib, again), 'bf6')).toBeGreaterThan(scoreOf(ctxOf(lib, again), 'bf1'));
  });

  it('скинута страва не рахується; замінена — рахується лише нова', () => {
    const lib = library();
    const row = { id: `${PREV}/breakfast`, date: PREV, slot: 'breakfast', status: 'planned' };
    const dropped = ctxOf(lib, { plan: planIndex([{ ...row, recipeId: 'bf1', status: 'dropped' }]) });
    expect(scoreOf(dropped, 'bf1')).toBe(scoreOf(dropped, 'bf2'));
    const swapped = ctxOf(lib, { plan: planIndex([{ ...row, recipeId: 'bf1' }], [{ ...row, recipeId: 'bf2' }]) });
    expect(scoreOf(swapped, 'bf1')).toBe(scoreOf(swapped, 'bf3'));
    expect(scoreOf(swapped, 'bf2')).toBeLessThan(scoreOf(swapped, 'bf3'));
  });

  it('запланована, але не приготована страва мінімального інтервалу не вмикає — лише ротацію', () => {
    const lib = library();
    const fri = addDays(PREV, 4);
    const row = { id: `${fri}/breakfast`, date: fri, slot: 'breakfast', recipeId: 'bf1', status: 'planned' };
    const mon = `${WEEK}/breakfast`;
    const keys = (extra) => alternatives({}, mon, ctxOf(lib, extra), 99).map((a) => a.key);
    expect(keys({ plan: planIndex([row]) })).toContain('bf1/'); // учора не приготували
    expect(keys({ plan: planIndex([row]) }).at(-1)).toBe('bf1/'); // але в меню минулого тижня вона була
    expect(keys({ plan: planIndex([row]), cooklog: cooked([row]) })).not.toContain('bf1/');
  });

  it('та сама подія в плані, журналі й черзі — одна', () => {
    const lib = library();
    const row = { id: '2026-12-07/breakfast', date: '2026-12-07', slot: 'breakfast', recipeId: 'bf1', status: 'planned' };
    const [log] = cooked([row]);
    const one = scoreOf(ctxOf(lib, { plan: planIndex([row]) }), 'bf1');
    const all = scoreOf(ctxOf(lib, { plan: planIndex([row], [row]), cooklog: auto.withQueuedCooking([log], [log, { ...log }]) }), 'bf1');
    expect(all).toBe(one);
    expect(one).toBeLessThan(0);
  });

  it('без історії тиждень повний, а всі страви рівні', () => {
    const ctx = ctxOf(library(), { seed: 2 });
    expect(Object.keys(generateWeek(ctx).plan)).toHaveLength(14);
    const plain = ctxOf(library());
    expect(scoreOf(plain, 'bf1')).toBe(scoreOf(plain, 'bf9'));
  });
});

describe('місцева дата готування (FAM-009)', () => {
  /** Чи допустима страва в понеділок weekStart, якщо її готували в момент at (мінімум 7 днів). */
  const allowedOn = (weekStart, at) => {
    const lib = library();
    const ctx = makeContext({ weekStart, today: addDays(weekStart, -1), dishes: buildLibrary(lib), recipes: lib.recipes, products: lib.products, cooklog: [{ id: 'c', at, recipeId: 'bf1' }] });
    return alternatives({}, `${weekStart}/breakfast`, ctx, 99).some((a) => a.key === 'bf1/');
  };
  it('зима, після опівночі: 15 грудня 01:00 за Кіпром — це 15-те, а не 14-те', () => {
    expect(allowedOn('2026-12-21', '2026-12-14T23:00:00.000Z')).toBe(false); // 6 днів
    expect(allowedOn('2026-12-21', '2026-12-14T21:59:00.000Z')).toBe(true); // 14-те 23:59 — рівно 7
  });
  it('літній час (+3): межа доби — 21:00 UTC', () => {
    expect(allowedOn('2026-07-13', '2026-07-06T21:30:00.000Z')).toBe(false); // 7 липня 00:30
    expect(allowedOn('2026-07-13', '2026-07-06T20:30:00.000Z')).toBe(true); // 6 липня 23:30
  });
  it('дні переведення годинника', () => {
    expect(allowedOn('2026-04-06', '2026-03-30T21:30:00.000Z')).toBe(false); // після 29 березня вже +3
    expect(allowedOn('2026-11-02', '2026-10-26T21:30:00.000Z')).toBe(true); // після 25 жовтня вже +2
  });
  it('грудень → січень: межа року', () => {
    expect(allowedOn('2027-01-04', '2026-12-28T23:30:00.000Z')).toBe(false); // 29 грудня 01:30
    expect(allowedOn('2027-01-04', '2026-12-28T10:00:00.000Z')).toBe(true);
    const lib = library();
    const plan = weekRows('2026-12-28');
    const { plan: next } = generateWeek(makeContext({ weekStart: '2027-01-04', today: '2027-01-02', dishes: buildLibrary(lib), recipes: lib.recipes, products: lib.products, plan: planIndex(plan), cooklog: cooked(plan.slice(0, 12)), seed: 6 }));
    const before = new Set(plan.map((r) => r.recipeId));
    expect(Object.keys(next)).toHaveLength(14);
    expect(idsOf(next).filter((id) => before.has(id))).toEqual([]);
  });
});

describe('ручна й автоматична генерація', () => {
  const lib = library();
  const products = lib.products;
  const base = { ...lib, products, mealPlan: weekRows(PREV), cooklog: cooked(weekRows(PREV).slice(0, 10)), events: [], freezer: [], settings: [] };
  const manual = (cooklog, { weekStart = WEEK, today = SAT, seed = 11, opts } = {}) => {
    const cards = buildLibrary(base);
    return generateWeek(auto.weekContext({ weekStart, today, cards, recipes: base.recipes, ingredients: base.ingredients, products, planIdx: planIndex(base.mealPlan), cooklog, seed }), opts).plan;
  };

  it('однакові дані й seed — однакове меню', () => {
    for (const seed of [1, 11, 77]) expect(auto.autoWeek(base, SAT, { seed, force: true }).plan).toEqual(manual(base.cooklog, { seed }));
  });

  it('автоменю не повторює страв затвердженого поточного тижня', () => {
    const before = new Set(base.mealPlan.map((r) => r.recipeId));
    for (let seed = 1; seed <= 10; seed += 1) expect(idsOf(auto.autoWeek({ ...base, cooklog: [] }, SAT, { seed, force: true }).plan).filter((id) => before.has(id))).toEqual([]);
  });

  it('невідправлене готування рахується: і в черзі Печі, і передане ядру; невідомий формат — ні (FAM-010)', () => {
    const op = (id, recipeId, extra = {}) => ({ kind: 'cooklog', data: { id, at: '2026-12-18T06:00:00.000Z', recipeId, used: '' }, ...extra });
    const queue = visibleQueue([op('q1', 'bf11'), op('q3', 'bf12', { v: 2 })], [op('q2', 'bf10')]);
    const log = auto.withQueuedCooking(base.cooklog, queue.filter((o) => o.kind === 'cooklog').map((o) => o.data));
    expect(log).toHaveLength(base.cooklog.length + 2);
    const cards = buildLibrary(base);
    const ctx = auto.weekContext({ weekStart: WEEK, today: SAT, cards, recipes: base.recipes, ingredients: base.ingredients, products, planIdx: planIndex(base.mealPlan), cooklog: log });
    const mon = alternatives({}, `${WEEK}/breakfast`, ctx, 99).map((a) => a.key);
    expect(mon).not.toContain('bf11/');
    expect(mon).not.toContain('bf10/');
    expect(mon).toContain('bf12/');
  });

  it('перебудова поточного тижня: минулі дні й закріплене не міняються', () => {
    const cards = buildLibrary(base);
    const today = addDays(PREV, 2);
    const plan = Object.fromEntries(base.mealPlan.map((r) => [r.id, `${r.recipeId}/`]));
    const past = pastSlots(PREV, today);
    const pinned = `${addDays(PREV, 4)}/lunchbox`;
    const locked = Object.fromEntries([...past, pinned].map((id) => [id, plan[id]]));
    const next = manual(base.cooklog.filter((c) => c.at < `${today}T23`), { weekStart: PREV, today, opts: { locked } });
    for (const id of [...past, pinned]) expect(next[id]).toBe(plan[id]);
    expect(rowsOf(PREV, next, {}, cards)).toHaveLength(14);
  });
});

describe('жорсткі обмеження й недоступні рецепти', () => {
  it('ротація не ставить швидкопсувне після терміну, не ламає інтервал і родину', () => {
    const lib = library({ breakfast: 9 });
    // bf6–bf9 — нові страви з рибою, що живе 2 дні: їх можна ставити лише на пн і вт.
    lib.products = lib.products.map((p) => (/^p-bf[6-9]$/.test(p.id) ? { ...p, shelfLifeDays: 2, storage: 'fridge' } : p));
    lib.recipes = lib.recipes.map((r) => (/^lb(6|7|8)$/.test(r.id) ? { ...r, family: 'soup' } : r));
    const plan = weekRows(PREV);
    const log = cooked(plan);
    for (let seed = 1; seed <= 10; seed += 1) {
      const ctx = ctxOf(lib, { plan: planIndex(plan), cooklog: log, today: '2026-12-20', seed });
      const { plan: next } = generateWeek(ctx);
      for (const [slot, key] of Object.entries(next)) {
        const id = key.split('/')[0]; const date = slot.slice(0, 10);
        if (/^bf[6-9]$/.test(id)) expect(daysBetween(WEEK, date)).toBeLessThan(2);
        for (const c of log) if (c.recipeId === id) expect(daysBetween(c.at.slice(0, 10), date)).toBeGreaterThanOrEqual(7);
      }
      expect(idsOf(next).filter((id) => /^lb[678]$/.test(id)).length).toBeLessThanOrEqual(1);
      for (const r of planProducts(next, ctx).values()) expect(r.spoiledUses).toBe(0);
    }
  });

  it('вимкнені, видалені з таблиці й багатоетапні рецепти в меню не потрапляють, навіть якщо їх давно не було', () => {
    const lib = library();
    lib.recipes = lib.recipes.filter((r) => r.id !== 'bf12').map((r) => (r.id === 'bf10' ? { ...r, active: 'false' } : r.id === 'bf11' ? { ...r, stages: 'напередодні|вранці' } : r));
    const old = ['bf10', 'bf11', 'bf12'].map((id, i) => ({ id: `${addDays('2026-09-07', i)}/breakfast`, date: addDays('2026-09-07', i), slot: 'breakfast', recipeId: id, status: 'planned' }));
    for (let seed = 1; seed <= 10; seed += 1) {
      const ids = idsOf(generateWeek(ctxOf(lib, { plan: planIndex([...old, ...weekRows(PREV)]), seed })).plan);
      expect(ids.filter((id) => ['bf10', 'bf11', 'bf12'].includes(id))).toEqual([]);
      expect(ids).toHaveLength(14);
    }
  });
});
