import { describe, it, expect } from 'vitest';
import { stockState, inRecipesOf, deductMode } from '../src/core/stock.js';
import { plannedUses, planIndex } from '../src/core/plan.js';

// Списання приготованого: Піч рахує залишок так само, як Комора 0.25.
const products = [
  { id: 'bulgur', name: 'Булгур', packType: 'pack', packSize: 500, unit: 'g', daysPerPack: 14, storage: 'cupboard' },
  { id: 'eggs', name: 'Яйця', packType: 'piece', packSize: 10, unit: 'pcs', gramsPerPiece: 55, perWeek: 7, storage: 'fridge', outsideRecipes: 'true' },
];
const events = [
  { id: 'b1', productId: 'bulgur', date: '2026-12-13', type: 'bought', value: '1' },
  { id: 'e1', productId: 'eggs', date: '2026-12-13', type: 'bought', value: '1' },
];
const inRecipes = inRecipesOf([{ id: 'tab' }, { id: 'old', active: 'false' }], [
  { recipeId: 'tab', productId: 'bulgur' }, { recipeId: 'tab', productId: 'eggs' }, { recipeId: 'old', productId: 'x' },
]);

describe('Піч: списання', () => {
  it('товари страв і режими', () => {
    expect([...inRecipes].sort()).toEqual(['bulgur', 'eggs']);
    expect(deductMode({ id: 'bulgur', unit: 'g' }, inRecipes)).toBe('recipe');
  });
  it('приготоване зменшує залишок, а товар страв не тане', () => {
    const cooklog = [{ id: 'c1', at: '2026-12-14T08:00:00', recipeId: 'tab', used: 'bulgur=80' }];
    const st = stockState(products, events, '2026-12-25', { cooklog, inRecipes });
    expect(st.get('bulgur').stock).toBeCloseTo(420);
    const legacy = stockState(products, events, '2026-12-25');
    expect(legacy.get('bulgur').stock).toBeLessThan(420);
  });
  it('страви плану до дня закупів віднімаються', () => {
    const cards = [{ key: 'tab/', recipeId: 'tab', stages: [], ingredients: [{ name: 'Булгур', productId: 'bulgur', grams: 100, qty: '100 г' }], steps: [] }];
    const idx = planIndex([
      { id: '2026-12-17/lunchbox', date: '2026-12-17', slot: 'lunchbox', recipeId: 'tab', portion: '1' },
      { id: '2026-12-15/lunchbox', date: '2026-12-15', slot: 'lunchbox', recipeId: 'tab', portion: '1' },
      { id: '2026-12-22/lunchbox', date: '2026-12-22', slot: 'lunchbox', recipeId: 'tab', portion: '1' },
    ]);
    const byId = new Map(products.map((p) => [p.id, p]));
    const cooklog = [{ id: 'c1', at: '2026-12-15T08:00:00', recipeId: 'tab', used: 'bulgur=100' }];
    const planned = plannedUses(idx, cards, byId, '2026-12-15', '2026-12-20', cooklog);
    expect(planned.map((x) => x.date)).toEqual(['2026-12-17']); // 15-те приготовано, 22-ге після закупів
    const st = stockState(products, events, '2026-12-20', { cooklog, inRecipes, planned });
    expect(st.get('bulgur').stock).toBeCloseTo(300);
  });
});
