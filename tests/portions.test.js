// Етап 7: порції під ціль Безміна.
import { describe, it, expect } from 'vitest';
import { buildLibrary } from '../src/core/recipes.js';
import { dietOf, dayBudget, snackKcal, snackCodeKcal, solvePortion, dishParts, weekPortions, scaleDish } from '../src/core/portions.js';
import { factorFor } from 'hospoda-core/portions';
import { dishNutrition } from '../src/core/nutrition.js';
import { makeContext, planSummary } from '../src/core/generator.js';
import { requestsOf } from '../src/core/plan.js';
import { cooklogEntries } from '../src/core/session.js';

const products = [
  { id: 'egg', name: 'Яйця', unit: 'pcs', gramsPerPiece: '55', kcal100: '140', protein100: '12.5', packSize: '10', packType: 'package', storage: 'fridge', shelfLifeDays: '28' },
  { id: 'tort', name: 'Тортилья', unit: 'pcs', gramsPerPiece: '60', kcal100: '300', protein100: '9', packSize: '6', packType: 'package', storage: 'cupboard' },
  { id: 'oil', name: 'Олія', unit: 'ml', kcal100: '900', protein100: '0', packSize: '500', packType: 'package', storage: 'cupboard' },
  { id: 'rice', name: 'Рис', unit: 'g', kcal100: '350', protein100: '7', packSize: '1000', packType: 'package', storage: 'cupboard' },
  { id: 'chick', name: 'Курка', unit: 'g', kcal100: '110', protein100: '23', packSize: '500', packType: 'package', storage: 'fridge', shelfLifeDays: '3', freezable: 'true' },
  { id: 'brc', name: 'Броколі', unit: 'g', kcal100: '35', protein100: '3', packSize: '400', packType: 'package', storage: 'fridge', shelfLifeDays: '7' },
];
const byId = new Map(products.map((p) => [p.id, p]));
const cards = buildLibrary({
  recipes: [{ id: 'om', name: 'Омлет', category: 'breakfast' }, { id: 'cr', name: 'Курка з рисом', category: 'lunchbox' }],
  ingredients: [
    { recipeId: 'om', order: 1, productId: 'egg', name: 'Яйця', qty: '3 шт.', grams: '165', role: 'protein', scalable: 'true' },
    { recipeId: 'om', order: 2, productId: 'brc', name: 'Броколі', qty: '150 г', grams: '150', role: 'veg', scalable: 'true' },
    { recipeId: 'om', order: 3, productId: 'oil', name: 'Олія', qty: '1 ч. л.', grams: '4', role: 'fat', scalable: 'true' },
    { recipeId: 'om', order: 4, productId: 'tort', name: 'Тортилья', qty: '1 шт.', grams: '60', role: 'base', scalable: 'true' },
    { recipeId: 'cr', order: 1, productId: 'chick', name: 'Курка', qty: '150 г', grams: '150', role: 'protein', scalable: 'true' },
    { recipeId: 'cr', order: 2, productId: 'rice', name: 'Рис', qty: '80 г', grams: '80', role: 'base', scalable: 'true' },
    { recipeId: 'cr', order: 3, productId: 'oil', name: 'Олія', qty: '1 ст. л.', grams: '13', role: 'fat', scalable: 'false' },
    { recipeId: 'cr', order: 4, productId: '', name: 'Сіль', qty: 'дрібка' },
  ],
  steps: [{ recipeId: 'cr', order: 1, text: 'Звари **80 г рису**', items: 'Рис=80 г; Курка=150 г' }],
  products,
});
const om = cards.find((c) => c.recipeId === 'om');
const cr = cards.find((c) => c.recipeId === 'cr');

const diet = dietOf({
  dietTarget: [{ id: '2026-12-07', weekStart: '2026-12-07', targetKcalDay: '2200', loadBonus: '350' }],
  trainingWeek: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ id: String(d), weekday: d, load: d === 3 ? 'hard' : 'rest' })),
  weights: [{ date: '2026-12-08', snackYesterday: 'medium' }, { date: '2026-12-07', snackYesterday: 'large' }],
});

describe('норма дня', () => {
  it('важкий день +350, інші менше; перекуси — середнє відповідей', () => {
    expect(snackKcal(diet, '2026-12-09')).toBe(450); // 300 і 600
    const hard = dayBudget(diet, '2026-12-09', '2026-12-09');
    const rest = dayBudget(diet, '2026-12-10', '2026-12-09');
    expect(hard).toMatchObject({ target: 2550, load: 'hard', snack: 450, budget: 2100 });
    expect(rest.target).toBe(2140); // 2200 − 350/6
    expect(rest.budget).toBe(1690);
  });
  it('ласощі порціями з Безміна 0.3.0 (t3o1)', () => {
    expect(snackCodeKcal('t3')).toBe(750);
    expect(snackCodeKcal('t1o1')).toBe(1050);
    expect(snackCodeKcal('large')).toBe(600);
    expect(snackCodeKcal('x')).toBeNull();
    const d = dietOf({ weights: [{ date: '2026-12-08', snackYesterday: 't2' }] });
    expect(d.snacks).toEqual([{ date: '2026-12-07', kcal: 500 }]);
  });

  it('без відповідей — 300; наступний тиждень бере останню ціль', () => {
    expect(snackKcal(dietOf({}), '2026-12-09')).toBe(300);
    expect(dayBudget(diet, '2026-12-15', '2026-12-09').target).toBe(2140);
    expect(dayBudget(dietOf({}), '2026-12-15', '2026-12-09')).toBeNull();
  });
});

describe('множник порції', () => {
  it('більше — усе масштабоване, менше — лише основа й жир', () => {
    expect(factorFor({ grams: 100, role: 'protein' }, 1.3)).toBe(1.3);
    expect(factorFor({ grams: 100, role: 'protein' }, 0.8)).toBe(1);
    expect(factorFor({ grams: 100, role: 'base' }, 0.8)).toBe(0.8);
    expect(factorFor({ grams: 13, role: 'fat', scalable: 'false' }, 0.8)).toBe(1);
  });
  it('розв’язок у межах ×0,6…×1,5', () => {
    const parts = { fixed: 100, low: 400, up: 500 };
    expect(solvePortion([parts], 1000)).toBe(1);
    expect(solvePortion([parts], 1180)).toBe(1.2);
    expect(solvePortion([parts], 840)).toBe(0.6);
    expect(solvePortion([parts], 500)).toBe(0.6);
    expect(solvePortion([parts], 5000)).toBe(1.5);
  });
  it('обидві страви дня — один множник; страви з порцією дають норму', () => {
    const plan = { '2026-12-10/breakfast': om.key, '2026-12-10/lunchbox': cr.key };
    const ps = weekPortions(plan, new Map(cards.map((c) => [c.key, c])), byId, diet, '2026-12-09');
    const p = ps.get('2026-12-10/breakfast');
    expect(p).toBe(ps.get('2026-12-10/lunchbox'));
    expect(p).toBe(1.5); // норма 1690 при 1061 у рецептах — більше ×1,5 не буває
    const total = dishNutrition(scaleDish(om, p), byId).kcal + dishNutrition(scaleDish(cr, p), byId).kcal;
    expect(Math.abs(total - 1533)).toBeLessThan(150); // штуки — лише цілі (4,5 яйця → 5, 1,5 тортильї → 2)
    // Важкий день з меншою нормою: менше лише основа й жир
    const small = dietOf({ dietTarget: [{ weekStart: '2026-12-07', targetKcalDay: '1200' }], trainingWeek: [] });
    const q = weekPortions(plan, new Map(cards.map((c) => [c.key, c])), byId, small, '2026-12-09').get('2026-12-10/lunchbox');
    expect(q).toBeLessThan(1);
    expect(weekPortions(plan, new Map(cards.map((c) => [c.key, c])), byId, dietOf({}), '2026-12-09').size).toBe(0);
  });
  it('частини страви', () => {
    const parts = dishParts(cr, byId);
    expect(Math.round(parts.fixed)).toBe(117);
    expect(Math.round(parts.low)).toBe(280);
    expect(Math.round(parts.up)).toBe(165);
  });
});

describe('кількість і страва', () => {
  it('страва з порцією: грами, продукти кроків, журнал', () => {
    const s = scaleDish(cr, 1.25);
    expect(s.portion).toBe(1.25);
    expect(s.ingredients.map((x) => x.show)).toEqual(['188 г', '100 г', '13 г', 'дрібка']);
    expect(s.ingredients.map((x) => x.qty)).toEqual(['150 г', '80 г', '1 ст. л.', 'дрібка']); // рецептурна — без змін
    expect(s.ingredients[0].grams).toBe(187.5);
    expect(s.steps[0].items.map((x) => x.show)).toEqual(['100 г', '188 г']);
    expect(s.steps[0].text).toBe('Звари **80 г рису**');
    const less = scaleDish(cr, 0.75);
    expect(less.ingredients.map((x) => x.show)).toEqual(['150 г', '60 г', '13 г', 'дрібка']);
    expect(scaleDish(cr, 1).portion).toBeUndefined();
    expect(scaleDish(s, 1.25)).toBe(s); // двічі не множиться
    const sess = { id: 's', dishes: [s], checked: { '0:0': true, '0:1': true, '0:2': true }, missing: {}, finishedAt: 0 };
    const [e] = cooklogEntries(sess, 0, products);
    expect(e.portion).toBe('1.25');
    expect(e.kcal).toBe(dishNutrition(s, byId).kcal);
    expect(e.used).toBe('chick=187.5;rice=100;oil=13'); // списується те саме, що на екрані й у калоріях, без округлення
  });
  it('закупи з порціями', () => {
    const ctx = makeContext({ weekStart: '2026-12-14', dishes: cards, products });
    const plan = { '2026-12-14/lunchbox': cr.key };
    const base = requestsOf('2026-12-14', plan, ctx).find((r) => r.productId === 'rice');
    const more = requestsOf('2026-12-14', plan, { ...ctx, portions: new Map([['2026-12-14/lunchbox', 1.5]]) }).find((r) => r.productId === 'rice');
    expect(Number(base.need)).toBe(80);
    expect(Number(more.need)).toBe(120);
    expect(planSummary(plan, { ...ctx, portions: new Map([['2026-12-14/lunchbox', 1.5]]) }).buy.length).toBeGreaterThan(0);
  });
});

describe('кількості в тексті кроку', () => {
  const dish = buildLibrary({
    recipes: [{ id: 'bg', name: 'Булгур', category: 'lunchbox' }],
    ingredients: [
      { recipeId: 'bg', order: 1, productId: 'bulgur', name: 'Булгур', qty: '80 г', grams: '80', role: 'base', scalable: 'true' },
      { recipeId: 'bg', order: 2, productId: 'chick', name: 'Курка', qty: '150 г', grams: '150', role: 'protein', scalable: 'true' },
      { recipeId: 'bg', order: 3, productId: '', name: 'Сіль', qty: 'дрібка' },
    ],
    steps: [{ recipeId: 'bg', order: 1, text: 'Залий **{Булгур=80 г} булгуру** {Булгур=160 мл} окропу, додай **{Курка=150 г} курки** і **½ ч. л. солі**' }],
    products: [],
  })[0];
  it('без порції — лише кількість', async () => {
    const { segments } = await import('../src/core/session.js');
    expect(segments(dish.steps[0].text).map((x) => x.t).join('')).toBe('Залий 80 г булгуру 160 мл окропу, додай 150 г курки і 0,5 ч. л. солі');
  });
  it('з порцією: більше — усе, менше — лише основа', async () => {
    const { plain } = await import('../src/core/session.js');
    expect(plain(scaleDish(dish, 1.3).steps[0].text)).toBe('Залий 104 г булгуру 208 мл окропу, додай 195 г курки і 0,5 ч. л. солі');
    expect(plain(scaleDish(dish, 0.75).steps[0].text)).toBe('Залий 60 г булгуру 120 мл окропу, додай 150 г курки і 0,5 ч. л. солі');
  });
  it('імпорт перевіряє назву в позначці', async () => {
    const { parseRecipesMd } = await import('../src/core/markdown.js');
    const md = '# Т\n- id: t\n- розділ: сніданок\n## Продукти\n- Рис — 80 г · 80 г · основа\n## Кроки\n1. Звари {Рис=80 г} і {Гречка=50 г}, {зле}\n';
    const { errors } = parseRecipesMd(md);
    expect(errors.some((e) => e.includes('{Гречка=…}'))).toBe(true);
    expect(errors.some((e) => e.includes('позначка — {Продукт=кількість}'))).toBe(true);
    expect(errors).toHaveLength(2);
  });
});

describe('показ кількості', () => {
  it('дроби десяткові, примітка «~150 г» і «жменя» — з новою вагою', async () => {
    const { decimals } = await import('../src/core/recipes.js');
    expect(decimals('1½ ст. л. і ½ ч. л., ¼ шт.')).toBe('1,5 ст. л. і 0,5 ч. л., 0,25 шт.');
    const d = buildLibrary({
      recipes: [{ id: 'x', name: 'Салат', category: 'lunchbox' }],
      ingredients: [
        { recipeId: 'x', order: 1, productId: 'c', name: 'Огірок', qty: '1 шт.', note: '~150 г', grams: '150', role: 'veg', scalable: 'true' },
        { recipeId: 'x', order: 2, productId: 's', name: 'Шпинат', qty: 'жменя', grams: '30', role: 'veg', scalable: 'true' },
        { recipeId: 'x', order: 3, productId: 'o', name: 'Олія', qty: '½ ст. л.', grams: '6', role: 'fat', scalable: 'true' },
      ],
      steps: [], products: [],
    })[0];
    expect(d.ingredients[2].qty).toBe('0,5 ст. л.');
    const s = scaleDish(d, 1.5);
    expect(s.ingredients.map((x) => [x.show, x.sub])).toEqual([['225 г (1,5 шт.)', ''], ['45 г', ''], ['9 г', '']]);
    expect(s.ingredients[0].grams).toBe(225);
  });
  it('яйця цілі, олія в грамах навіть з літрової картки, рідке — у мілілітрах, примітка без ваги лишається', () => {
    const products = [{ id: 'e', name: 'Яйця', icon: 'egg', unit: 'pcs', gramsPerPiece: '55' }, { id: 'o', name: 'Оливкова олія', unit: 'l' }, { id: 'm', name: 'Молоко', unit: 'l' }, { id: 'b', name: 'Банан', unit: 'pcs' }];
    const d = buildLibrary({
      recipes: [{ id: 'x', name: 'X', category: 'breakfast' }], products,
      ingredients: [
        { recipeId: 'x', order: 1, productId: 'e', name: 'Яйця', qty: '3 шт.', grams: '165', role: 'protein' },
        { recipeId: 'x', order: 2, productId: 'o', name: 'Оливкова олія', qty: '1 ст. л.', grams: '10', role: 'fat' },
        { recipeId: 'x', order: 3, productId: 'm', name: 'Молоко', qty: '150 мл', grams: '150' },
        { recipeId: 'x', order: 4, productId: 'b', name: 'Банан', qty: '1 шт.', note: '~120 г без шкірки', grams: '120' },
      ],
      steps: [{ recipeId: 'x', order: 1, text: 'Налий {Оливкова олія=1 ст. л.} олії', items: 'Яйця=3 шт.' }],
    })[0];
    const s = scaleDish(d, 1.35, new Map(products.map((p) => [p.id, p])));
    expect(s.ingredients.map((x) => x.show)).toEqual(['4 шт.', '14 г', '203 мл', '162 г (1,4 шт.)']);
    expect(s.ingredients.map((x) => x.grams)).toEqual([220, 13.5, 202.5, 162]);
    expect(s.ingredients[3].sub).toBe('без шкірки');
    expect(s.steps[0].text).toBe('Налий {Оливкова олія=14 г} олії');
    expect(s.steps[0].items[0].show).toBe('4 шт.');
  });
});
