// Правила власника від 25 грудня 2026: ціла піта в окремих рецептах, хліб у грамах, олія — не 10 мл.
import { describe, it, expect } from 'vitest';
import { buildLibrary } from '../src/core/recipes.js';
import { dishParts, scaleDish } from '../src/core/portions.js';
import { dishNutrition } from '../src/core/nutrition.js';
import { makeContext, planSummary, weekSlots } from '../src/core/generator.js';
import { planRisks, riskText } from '../src/core/plan.js';
import { dishUses } from 'hospoda-core/portions';

const products = [
  { id: 'pita', name: 'Піта цільнозернова', unit: 'pcs', gramsPerPiece: '140', packSize: '5', packType: 'package', storage: 'fridge', shelfLifeDays: '8', kcal100: '240', protein100: '8.7' },
  { id: 'bread', name: 'Хліб вівсяний', unit: 'g', packSize: '420', packType: 'package', storage: 'fridge', shelfLifeDays: '4', kcal100: '250', protein100: '9' },
  { id: 'oil', name: 'Оливкова олія', unit: 'l', packSize: '0.75', packType: 'package', kcal100: '823', protein100: '0', fat100: '91' },
];
const ing = (recipeId, order, productId, name, qty, grams, scalable = 'true') => ({ recipeId, order, productId, name, qty, grams: String(grams), role: name === 'Оливкова олія' ? 'fat' : 'base', scalable });
const cards = buildLibrary({
  products, steps: [],
  recipes: [{ id: 'gyros', name: 'Гірос', category: 'weekend' }, { id: 'chips', name: 'Чипси з піти', category: 'weekend' }, { id: 'toast', name: 'Тост', category: 'breakfast' }],
  ingredients: [
    ing('gyros', 1, 'pita', 'Піта цільнозернова', '1 шт.', 140, 'false'), ing('gyros', 2, 'oil', 'Оливкова олія', '1 ст. л.', 10),
    ing('chips', 1, 'pita', 'Піта цільнозернова', '1 шт.', 140), ing('toast', 1, 'bread', 'Хліб вівсяний', '2 скибки', 80),
  ],
});
const by = new Map(products.map((p) => [p.id, p]));
const card = (id) => cards.find((c) => c.recipeId === id);

describe('справжні товари', () => {
  it('піта: «фіксовано» в рецепті тримає її цілою за будь-якої порції, в іншому рецепті вона ділиться', () => {
    for (const p of [0.6, 0.85, 1, 1.2, 1.5]) {
      const d = scaleDish(card('gyros'), p, by);
      expect(d.ingredients[0].show).toBe('140 г (1 шт.)');
      expect(dishUses(card('gyros').ingredients, p, by).get('pita')).toBe(140);
    }
    expect(scaleDish(card('gyros'), 1.5, by).ingredients[1].show).toBe('15 г');
    expect(dishUses(card('chips').ingredients, 1.5, by).get('pita')).toBe(210);
  });
  it('хліб — лише грами, без скибок', () => {
    expect(scaleDish(card('toast'), 1, by).ingredients[0].show).toBe('80 г');
    expect(scaleDish(card('toast'), 1.15, by).ingredients[0].show).toBe('92 г');
  });
  it('10 г олії — 10 г на екрані, а калорії з етикетки на 100 мл', () => {
    const oil = { ...card('gyros'), ingredients: [card('gyros').ingredients[1]] };
    expect(scaleDish(oil, 1, by).ingredients[0].show).toBe('10 г');
    expect(dishNutrition(oil, by).kcal).toBe(90); // 10 г = 11 мл; 10 мл були б 82
    expect(dishParts(oil, by).low).toBeCloseTo(90.44, 2);
  });
  it('не доживе після зміни дати — підсумок називає страву, яку замінити', () => {
    const slots = weekSlots('2026-12-28');
    const fri = slots.find((s) => s.date === '2027-01-01' && s.slot === 'breakfast');
    const ctx = makeContext({ weekStart: '2026-12-28', today: '2026-12-26', dishes: cards, products, recipes: [], ingredients: [], events: [], cooklog: [], freezer: [], mealPlan: [] });
    const { short } = planSummary({ [fri.id]: card('toast').key }, ctx);
    expect(short).toEqual([{ productId: 'bread', name: 'Хліб вівсяний', slots: [fri.id], until: '2026-12-31' }]);
    const plan = { [fri.id]: card('toast').key };
    const risks = planRisks(plan, planSummary(plan, ctx), cards);
    expect(risks).toEqual([{ slotId: fri.id, date: '2027-01-01', dish: 'Тост', products: [{ name: 'Хліб вівсяний', until: '2026-12-31' }] }]);
    expect(riskText(risks[0], ctx.shopDate)).toBe('«Тост» (пт, 1.01) — Хліб вівсяний: куплене 27.12 придатне до 31.12.');
  });
});
