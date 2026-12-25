import { describe, it, expect } from 'vitest';
import { ingredientGrams } from 'hospoda-core/portions';
import { dishNutrition, kcalLabel } from '../src/core/nutrition.js';
import { buildLibrary } from '../src/core/recipes.js';
import { seedRows } from '../src/core/seed.js';
import * as S from '../src/core/session.js';

const P = {
  egg: { id: 'egg', name: 'Яйця', icon: 'egg', unit: 'pcs', kcal100: '143', protein100: '12.6', gramsPerPiece: '55' },
  oil: { id: 'oil', name: 'Оливкова олія', icon: 'oil', unit: 'ml', kcal100: '884', protein100: '0' },
  honey: { id: 'honey', name: 'Мед', icon: 'honey', kcal100: '304', protein100: '0.3' },
  passata: { id: 'passata', name: 'Passata', icon: 'passata', kcal100: '32', protein100: '1,5' },
  pepper: { id: 'pepper', name: 'Перець солодкий', icon: 'pepper', unit: 'pcs', kcal100: '26', protein100: '1' },
  tortilla: { id: 'tortilla', name: 'Тортилья', icon: 'tortilla', unit: 'pcs', kcal100: '300' },
  cheese: { id: 'cheese', name: 'Edam', icon: 'cheese' },
};
const g = (qty, product, extra = {}) => ingredientGrams({ name: product?.name || '', qty, ...extra }, product).grams;

describe('грами з кількості', () => {
  it('поле grams важливіше за все', () => expect(g('4 шт.', P.egg, { grams: '220' })).toBe(220));
  it('г, кг, мл, л', () => {
    expect(g('250 г', P.passata)).toBe(250);
    expect(g('0,5 кг', P.passata)).toBe(500);
    expect(g('200 мл', P.oil)).toBe(200);
    expect(g('1 л', P.oil)).toBe(1000);
  });
  it('штуки × вага штуки з Комори; ½ і діапазони', () => {
    expect(g('4 шт.', P.egg)).toBe(220);
    expect(g('½ шт.', P.egg)).toBe(27.5);
    expect(g('2–3 шт.', P.egg)).toBe(137.5);
    expect(g('2', P.egg)).toBe(110);
  });
  it('примітка «~150 г» точніша за штуки', () => expect(g('1 шт.', P.pepper, { note: '~150 г' })).toBe(150));
  it('штуки без ваги штуки — не вгадуємо', () => {
    expect(ingredientGrams({ qty: '1 шт.' }, P.tortilla)).toEqual({ grams: null, problem: 'piece' });
  });
  it('ложки: олія легша, мед важчий', () => {
    expect(g('1 ст. л.', P.oil)).toBe(13);
    expect(g('1 ч. л.', P.honey)).toBe(7);
    expect(g('2 ст. л.', P.passata)).toBe(30);
    expect(g('½ ч. л.', P.passata)).toBe(2.5);
  });
  it('зубчик, жменя, дрібка', () => {
    expect(g('1 зуб.', P.passata)).toBe(5);
    expect(g('жменя', P.passata)).toBe(30);
    expect(g('дрібка', P.passata)).toBe(0);
  });
  it('капсули й чашка кави — штуками з Комори', () => {
    const coffee = { id: 'coffee', name: 'Кава в капсулах', gramsPerPiece: '5.5' };
    expect(g('1 чашка', coffee)).toBe(5.5);
    expect(g('2 капсули', coffee)).toBe(11);
    expect(g('1 чашка', P.passata)).toBe(250);
  });
  it('незрозуміле — проблема qty', () => {
    expect(ingredientGrams({ qty: 'порція' }, P.passata)).toEqual({ grams: null, problem: 'qty' });
    expect(ingredientGrams({ qty: '' }, P.passata)).toEqual({ grams: null, problem: 'qty' });
  });
});

describe('калорії страви', () => {
  const dish = {
    ingredients: [
      { key: '0', productId: 'egg', name: 'Яйця', qty: '4 шт.' },
      { key: '1', productId: 'passata', name: 'Passata', qty: '250 г' },
      { key: '2', productId: 'oil', name: 'Оливкова олія', qty: '1 ст. л.' },
      { key: '3', productId: 'honey', name: 'Мед', qty: '1 ч. л.', optional: true },
      { key: '4', productId: '', name: 'Сіль', qty: '', small: true },
      { key: '5', productId: 'cheese', name: 'Edam', qty: '30 г' },
      { key: '6', productId: '', name: 'Ягоди', qty: 'жменя' },
    ],
  };
  it('сума, «за бажанням» не рахується, сіль ігнорується, прогалини названо', () => {
    const n = dishNutrition(dish, Object.values(P));
    // яйця 220 г × 1,43 = 314.6; пасата 80; олія 13 × 8,84 = 114.9 → 509.5
    expect(n.kcal).toBe(510);
    expect(n.protein).toBe(31); // 27.72 + 3.75
    expect(n.complete).toBe(false);
    expect(n.gaps).toEqual([{ name: 'Edam', reason: 'label', productId: 'cheese' }, { name: 'Ягоди', reason: 'link' }]);
    expect(kcalLabel(n)).toBe('≈ 510+ ккал · 31 г білка');
  });
  it('skip: «Немає вдома» прибирає продукт', () => {
    const n = dishNutrition(dish, Object.values(P), { skip: (x) => x.key === '0' || x.optional });
    expect(n.kcal).toBe(195);
  });
});

describe('журнал готування', () => {
  it('калорії страви йдуть у cooklog; «Немає вдома» й необране «за бажанням» — ні', () => {
    const rows = seedRows();
    rows.ingredients = rows.ingredients.map((r) => (r.recipeId === 'shakshuka' && r.name === 'Яйця' ? { ...r, productId: 'egg' }
      : r.recipeId === 'shakshuka' && r.name === 'Оливкова олія' ? { ...r, productId: 'oil' }
        : r.recipeId === 'shakshuka' && r.name === 'Мед' ? { ...r, productId: 'honey', optional: 'true' } : r));
    const card = buildLibrary(rows).find((c) => c.recipeId === 'shakshuka');
    let s = S.newSession([card], 0);
    const key = (name) => card.ingredients.find((x) => x.name === name).key;
    s = S.toggleProduct(s, 0, key('Яйця'));
    let [e] = S.cooklogEntries(s, 0, Object.values(P));
    expect(e.kcal).toBe(Math.round(220 * 1.43 + 13 * 8.84));
    expect(e.protein).toBe(28);
    s = S.toggleMissing(s, 0, key('Яйця'));
    s = S.toggleProduct(s, 0, key('Мед'));
    [e] = S.cooklogEntries(s, 0, Object.values(P));
    expect(e.kcal).toBe(Math.round(13 * 8.84 + 7 * 3.04));
  });
  it('без етикеток — порожньо, а не нуль', () => {
    const card = buildLibrary(seedRows()).find((c) => c.recipeId === 'shakshuka');
    const [e] = S.cooklogEntries(S.newSession([card], 0), 0, []);
    expect(e.kcal).toBe('');
  });
});

describe('журнал: грами без поля рецепта (ревю 10 грудня)', () => {
  it('«½ шт.» і «1 ч. л.» списуються за оцінкою, як рахує генератор', () => {
    const card = { key: 'x/', recipeId: 'x', name: 'X', stages: [], steps: [], ingredients: [
      { key: 'a', productId: 'lemon', name: 'Лимон', qty: '½ шт.', note: '', grams: undefined },
      { key: 'b', productId: 'cumin', name: 'Кмин', qty: '1 ч. л.', note: '', grams: undefined },
      { key: 'c', productId: 'egg', name: 'Яйця', qty: '3 шт.', note: '', grams: 165 },
      { key: 'd', productId: 'pars', name: 'Петрушка', qty: '', note: '', grams: undefined },
    ] };
    let s = S.newSession([card], 0);
    for (const k of ['a', 'b', 'c', 'd']) s = S.toggleProduct(s, 0, k);
    const [e] = S.cooklogEntries(s, 0, [{ id: 'lemon', gramsPerPiece: '100' }, { id: 'cumin' }, { id: 'egg' }, { id: 'pars' }]);
    expect(e.used).toBe('lemon=50;cumin=5;egg=165');
  });
});

describe('«Немає вдома» одразу в запасах Печі (ревю 10 грудня)', async () => {
  const { stockState } = await import('../src/core/stock.js');
  it('закінчилось з журналу, без події Комори, і без дубля, коли подія вже є', () => {
    const products = [{ id: 'egg', unit: 'pcs', packSize: '10', gramsPerPiece: '55' }];
    const events = [{ id: 'a', date: '2026-12-01', productId: 'egg', type: 'added' }, { id: 'b', date: '2026-12-12', productId: 'egg', type: 'bought', value: '1' }];
    const cooklog = [{ id: 's1-0', at: '2026-12-13T08:00:00Z', recipeId: 'x', used: '', missing: 'egg' }];
    const opts = { cooklog, inRecipes: new Set(['egg']) };
    expect(stockState(products, events, '2026-12-13', opts).get('egg').stock).toBe(0);
    const withKomora = [...events, { id: 'cook-s1-0-egg', date: '2026-12-13', productId: 'egg', type: 'ranOut' }];
    expect(stockState(products, withKomora, '2026-12-13', opts).get('egg').stock).toBe(0);
  });
});
