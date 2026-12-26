// Меню наступного тижня без планшета (scripts/auto-menu.js): ті самі правила, що в режимі «автоматично».
import { describe, it, expect } from 'vitest';
import { seedRows } from '../src/core/seed.js';
import { autoWeek, weekContext, weekSeed, generateOther, swapOptions } from '../src/core/autoWeek.js';
import { generateWeek } from '../src/core/generator.js';
import { buildLibrary } from '../src/core/recipes.js';
import { requestsOf, planIndex } from '../src/core/plan.js';
import { shopOf, shopDates, shopChoice, shopCalendar, menuDue, menuWeek, cyprusHour } from '../src/core/shop.js';
import { shopDateRow, shopDayRow, shopSettings } from 'hospoda-core/shopping';

const rows = (extra = {}) => ({ ...seedRows(), settings: [{ id: 'generatorMode', value: 'auto' }], ...extra });

describe('автоматичне меню наступного тижня', () => {
  it('у суботу складає тиждень з понеділка', () => {
    const r = autoWeek(rows(), '2026-12-12', { seed: 7, now: '2026-12-12T07:00:00.000Z' });
    expect(r.skip).toBeUndefined();
    expect(r.week).toBe('2026-12-14');
    expect(r.mealPlan.length).toBeGreaterThan(0);
    for (const m of r.mealPlan) {
      expect(m.date >= '2026-12-14' && m.date <= '2026-12-20').toBe(true);
      expect(m).toMatchObject({ status: 'planned', portion: '1', updatedAt: '2026-12-12T07:00:00.000Z' });
    }
  });
  it('перемикач вимкнено — нічого не робить (крім force)', () => {
    const off = rows({ settings: [{ id: 'generatorMode', value: 'manual' }] });
    expect(autoWeek(off, '2026-12-12').skip).toMatch(/вимкнено/);
    expect(autoWeek(off, '2026-12-12', { force: true }).skip).toBeUndefined();
  });
  it('підтверджений тиждень не чіпає', () => {
    const first = autoWeek(rows(), '2026-12-12', { seed: 3 });
    const again = autoWeek(rows({ mealPlan: first.mealPlan }), '2026-12-12', { seed: 4 });
    expect(again.skip).toMatch(/уже є/);
  });
  it('скинутий план (dropped) складає заново', () => {
    const first = autoWeek(rows(), '2026-12-12', { seed: 3 });
    const dropped = first.mealPlan.map((m) => ({ ...m, recipeId: '', status: 'dropped' }));
    expect(autoWeek(rows({ mealPlan: dropped }), '2026-12-12').skip).toBeUndefined();
  });
});

describe('дата закупів', () => {
  const W = '2026-12-14';
  const auto = { id: 'generatorMode', value: 'auto' };
  const moved = (date, shop = shopOf()) => shopDateRow(W, date, shop, '2026-12-10T08:00:00.000Z');

  it('меню складається за день до закупів, найпізніше в суботу; пропущений день надолужується', () => {
    for (const [settings, days] of [[[auto], ['12', '13']], [[auto, shopDayRow(6)], ['11', '12', '13']], [[auto, moved('2026-12-11')], ['10', '11', '12', '13']], [[auto, moved(W)], ['12', '13']], [[auto, shopDayRow(3)], ['08', '09', '10', '11', '12', '13']]]) {
      const made = ['08', '09', '10', '11', '12', '13'].filter((d) => !autoWeek(rows({ settings }), `2026-12-${d}`).skip);
      expect(made).toEqual(days);
    }
    expect(menuDue(W, '2026-12-11', shopOf([]))).toBe(false);
  });
  it('планове меню — від 9:00; пропущене чи закупи сьогодні — від 6:00', () => {
    const due = (d, h, s = shopOf()) => menuDue(W, `2026-12-${d}`, s, h);
    expect([due('12', 8), due('12', 9), due('13', 5), due('13', 6)]).toEqual([false, true, false, true]);
    const thursday = shopOf([moved('2026-12-10')]);
    expect([due('09', 8, thursday), due('09', 9, thursday), due('10', 6, thursday)]).toEqual([false, true, true]);
    expect(autoWeek(rows({ settings: [auto] }), '2026-12-12', { hour: 8 }).skip).toMatch(/ще не час/);
  });
  it('закупи в понеділок, а меню ще немає — складаємо цей тиждень, а не наступний', () => {
    const none = () => false;
    expect(menuWeek(W, shopOf([shopDayRow(1)]), none)).toBe(W);
    expect(menuWeek(W, shopOf([shopDayRow(1)]), () => true)).toBe('2026-12-21');
    expect(menuWeek(W, shopOf(), none)).toBe('2026-12-21');
    expect(menuWeek('2026-12-15', shopOf([shopDayRow(1)]), none)).toBe('2026-12-21');
    expect(autoWeek(rows({ settings: [auto, shopDayRow(1)] }), W, { hour: 7 }).mealPlan.every((m) => m.date >= W && m.date <= '2026-12-20')).toBe(true);
  });
  it('9:00 за Кіпром — і взимку, і влітку, і в дні переходу', () => {
    const at = (iso) => cyprusHour(new Date(iso));
    expect([at('2026-12-26T06:59:00Z'), at('2026-12-26T07:00:00Z')]).toEqual([8, 9]); // зима, UTC+2
    expect([at('2026-07-04T05:59:00Z'), at('2026-07-04T06:00:00Z')]).toEqual([8, 9]); // літо, UTC+3
    expect([at('2027-03-28T06:00:00Z'), at('2026-10-25T06:00:00Z')]).toEqual([9, 8]);
  });
  it('генератор бере спільну дату, без записів — неділю', () => {
    const at = (settings) => { const { ctx } = autoWeek(rows({ settings }), '2026-12-12', { force: true }); return [ctx.shopDate, ctx.nextShop]; };
    expect(at([])).toEqual(['2026-12-13', '2026-12-20']);
    expect(at([shopDayRow(6)])).toEqual(['2026-12-12', '2026-12-19']);
    expect(at([shopDayRow(6), moved('2026-12-13', shopOf([shopDayRow(6)]))])).toEqual(['2026-12-13', '2026-12-19']);
  });
  it('вибір дати на «Тижні»: від сьогодні; після закупів ховається', () => {
    expect(shopChoice(W, '2026-12-12', shopOf([]))).toEqual({ trip: '2026-12-13', usual: '2026-12-13', options: ['2026-12-12', '2026-12-13', '2026-12-14'] });
    expect(shopChoice(W, '2026-12-14', shopOf([]))).toBeNull();
    expect(shopChoice(W, '2026-12-12', shopOf([moved('2026-12-11')])).trip).toBe('2026-12-11');
  });
  it('перерахунок після зміни дати не просить купленого вдруге', () => {
    const names = [...new Set(seedRows().ingredients.map((i) => i.name))];
    const products = names.map((name, i) => ({ id: `p${i}`, name, unit: 'g', packType: 'package', packSize: '100', storage: 'cupboard' }));
    const ingredients = seedRows().ingredients.map((i) => ({ ...i, productId: `p${names.indexOf(i.name)}`, grams: '50' }));
    const r = autoWeek(rows({ products, ingredients }), '2026-12-12', { now: '2026-12-12T07:00:00.000Z' });
    expect(r.buyRequests.length).toBeGreaterThan(5);
    const old = r.buyRequests.map((b) => ({ ...b, qty: String(Number(b.qty) + 1) }));
    const opts = { old, now: '2026-12-13T12:00:00.000Z' };
    const kept = requestsOf(W, r.plan, r.ctx, { ...opts, keepSince: true });
    expect(new Set(kept.map((b) => b.createdAt))).toEqual(new Set(['2026-12-12T07:00:00.000Z']));
    expect(new Set(requestsOf(W, r.plan, r.ctx, opts).map((b) => b.createdAt))).toEqual(new Set([opts.now]));
  });
});

describe('те саме меню на планшеті й в автоматичному режимі', () => {
  // Так складає планшет: weekContext з рядків таблиці й weekSeed (App.jsx: автоменю й перше «Скласти тиждень»).
  const tablet = (r, today, week) => {
    const cards = buildLibrary(r); const shop = shopOf(r.settings);
    return weekContext({ weekStart: week, today, cards, recipes: r.recipes, ingredients: r.ingredients, products: r.products || [], events: r.events || [], seed: weekSeed(week), ...shopDates(week, shop) });
  };
  it('за однакових даних — однакове, для кожного дня закупів', () => {
    for (const day of [1, 2, 3, 4, 5, 6, 7]) {
      const r = rows({ settings: [{ id: 'generatorMode', value: 'auto' }, shopDayRow(day)] });
      const a = autoWeek(r, '2026-12-12');
      expect(generateWeek(tablet(r, '2026-12-12', a.week)).plan).toEqual(a.plan);
      expect(autoWeek(r, '2026-12-12').plan).toEqual(a.plan);
    }
  });
  it('«Скласти ще раз» дає інше меню, закріплене лишається; немає з чого обрати — те саме', () => {
    const r = rows(); const a = autoWeek(r, '2026-12-12'); const ctx = tablet(r, '2026-12-12', a.week);
    const [id, key] = Object.entries(a.plan)[0];
    for (let seed = 1; seed <= 20; seed += 1) {
      const b = generateOther(ctx, { locked: { [id]: key } }, a.plan, seed);
      expect(b.plan).not.toEqual(a.plan);
      expect(b.plan[id]).toBe(key);
    }
    expect(generateOther(ctx, { locked: a.plan }, a.plan, 1).plan).toEqual(a.plan);
  });
});

describe('заміна страви після закупів тижня', () => {
  const W = '2026-12-14';
  const names = [...new Set(seedRows().ingredients.map((i) => i.name))];
  const products = names.map((name, i) => ({ id: `p${i}`, name, unit: 'g', packType: 'package', packSize: '1000', storage: 'fridge', shelfLifeDays: '30' }));
  const ingredients = seedRows().ingredients.map((i) => ({ ...i, productId: `p${names.indexOf(i.name)}`, grams: '50' }));
  const setup = (today, eventsOf) => {
    const r = rows({ products, ingredients }); const a = autoWeek(r, '2026-12-12');
    const cards = buildLibrary(r); const planIdx = planIndex(a.mealPlan);
    const id = Object.keys(a.plan).filter((x) => x.startsWith('2026-12-20')).pop();
    const data = { today, cards, recipes: r.recipes, ingredients, products, events: eventsOf(a), planIdx, cooklog: [], freezer: [] };
    const ctx = weekContext({ ...data, weekStart: W });
    return { a, id, data, ctx, uses: (key) => new Set(cards.find((c) => c.key === key).ingredients.filter((x) => !x.optional).map((x) => String(x.productId))) };
  };
  const bought = (pid, g = 1000) => ({ id: `e${pid}`, productId: pid, type: 'bought', value: String(g / 1000), date: '2026-12-13', at: '2026-12-13T10:00:00.000Z' });

  it('до закупів усе ще можна купити', () => {
    const { a, id, data, ctx } = setup('2026-12-12', () => []);
    expect(swapOptions(a.plan, id, ctx, data).every((x) => x.missing.length === 0)).toBe(true);
  });
  it('після закупів каже, чого немає вдома', () => {
    const { a, id, data, ctx, uses } = setup('2026-12-16', () => []);
    const list = swapOptions(a.plan, id, ctx, data);
    expect(list.length).toBeGreaterThan(0);
    for (const x of list) expect(new Set(x.missing)).toEqual(uses(x.key));
  });
  it('страва, для якої вдома є все, — перша, навіть якщо за оцінкою вона остання', () => {
    const before = setup('2026-12-16', () => []);
    const last = swapOptions(before.a.plan, before.id, before.ctx, before.data, 99).pop().key;
    const { a, id, data, ctx } = setup('2026-12-16', () => [...before.uses(last)].map((pid) => bought(pid, 5000)));
    const list = swapOptions(a.plan, id, ctx, data);
    expect(list.filter((x) => !x.missing.length).map((x) => x.key)).toContain(last);
    expect(list[0].missing).toEqual([]);
  });
});

describe('календар дати закупів', () => {
  const w = '2026-12-28';
  const cells = (today, rows = []) => { const c = shopChoice(w, today, shopOf(rows)); return shopCalendar(w, today, c).flat(); };
  it('два тижні від понеділка; обрати можна лише від сьогодні до понеділка плану', () => {
    const all = cells('2026-12-25');
    expect(all).toHaveLength(14);
    expect([all[0].date, all[13].date]).toEqual(['2026-12-21', '2027-01-03']);
    expect(all.filter((d) => d.ok).map((d) => d.day)).toEqual([25, 26, 27, 28]);
    expect(all.filter((d) => d.on || d.usual).map((d) => d.date)).toEqual(['2026-12-27']);
    expect(all.filter((d) => d.today).map((d) => d.date)).toEqual(['2026-12-25']);
  });
  it('перенесена дата: обрано її, а звичний день позначено окремо', () => {
    const all = cells('2026-12-25', [shopDateRow(w, '2026-12-28', shopSettings([]))]);
    expect(all.find((d) => d.on).date).toBe('2026-12-28');
    expect(all.find((d) => d.usual).date).toBe('2026-12-27');
  });
});
