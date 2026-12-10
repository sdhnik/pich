// План тижня: рядки mealPlan ↔ слоти й картки.
import { describe, it, expect } from 'vitest';
import { buildLibrary } from '../src/core/recipes.js';
import { mondayOf, weekLabel, planIndex, weekFromIndex, rowsOf, planToday, pastSlots, lastBought, habitWeek } from '../src/core/plan.js';

const cards = buildLibrary({
  recipes: [{ id: 'oat', name: 'Вівсянка', category: 'breakfast' }, { id: 'rice', name: 'Рис', category: 'lunchbox' }, { id: 'pan', name: 'Млинці', category: 'weekend' }],
  ingredients: [], steps: [], products: [],
});

describe('план тижня', () => {
  it('понеділок і підпис тижня', () => {
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
    expect(mondayOf('2026-12-13')).toBe('2026-12-07');
    expect(weekLabel('2026-12-14')).toBe('14–20 грудня');
    expect(weekLabel('2026-12-28')).toBe('28 грудня – 3 січня');
  });
  it('рядки → план → рядки', () => {
    const rows = rowsOf('2026-12-14', { '2026-12-14/breakfast': 'oat/', '2026-12-19/weekend': 'pan/' }, { '2026-12-19/weekend': true }, cards);
    expect(rows).toEqual([
      { id: '2026-12-14/breakfast', date: '2026-12-14', slot: 'breakfast', recipeId: 'oat', portion: '1', status: 'planned', locked: '' },
      { id: '2026-12-19/weekend', date: '2026-12-19', slot: 'weekend', recipeId: 'pan', portion: '1', status: 'planned', locked: 'true' },
    ]);
    const idx = planIndex(rows);
    expect(weekFromIndex(idx, '2026-12-14', cards)).toEqual({ plan: { '2026-12-14/breakfast': 'oat/', '2026-12-19/weekend': 'pan/' }, locked: { '2026-12-19/weekend': true } });
    expect(weekFromIndex(idx, '2026-12-07', cards)).toBeNull();
  });
  it('не відправлене перекриває рядок таблиці; dropped — порожній слот', () => {
    const idx = planIndex(
      [{ id: '2026-12-14/breakfast', date: '2026-12-14', slot: 'breakfast', recipeId: 'oat' }],
      [{ id: '2026-12-14/breakfast', date: '2026-12-14', slot: 'breakfast', recipeId: '', status: 'dropped' }],
    );
    expect(weekFromIndex(idx, '2026-12-14', cards)).toBeNull();
  });
  it('страви на сьогодні з плану, інакше null', () => {
    const idx = planIndex(rowsOf('2026-12-14', { '2026-12-14/lunchbox': 'rice/', '2026-12-14/breakfast': 'oat/' }, {}, cards));
    expect(planToday(idx, '2026-12-14', cards).map((c) => c.recipeId)).toEqual(['oat', 'rice']);
    expect(planToday(idx, '2026-12-15', cards)).toBeNull();
  });
  it('минулі й сьогоднішні слоти не міняються', () => {
    expect(pastSlots('2026-12-14', '2026-12-15')).toEqual(['2026-12-14/breakfast', '2026-12-14/lunchbox', '2026-12-15/breakfast', '2026-12-15/lunchbox']);
  });
  it('остання покупка, скасовані не рахуються', () => {
    const m = lastBought([
      { id: 'a', productId: 'q', type: 'bought', date: '2026-12-01' },
      { id: 'b', productId: 'q', type: 'bought', date: '2026-12-07' },
      { id: 'c', productId: 'q', type: 'undone', value: 'b', date: '2026-12-07' },
    ]);
    expect(m.get('q')).toBe('2026-12-01');
  });
  it('«За звичними днями»: найчастіша страва дня й слоту з минулих планів', () => {
    const cards2 = buildLibrary({
      recipes: [{ id: 'oat', name: 'Вівсянка', category: 'breakfast' }, { id: 'egg', name: 'Яйця', category: 'breakfast' }, { id: 'rice', name: 'Рис', category: 'lunchbox' }],
      ingredients: [], steps: [], products: [],
    });
    const idx = planIndex([
      { date: '2026-11-30', slot: 'breakfast', recipeId: 'oat' },
      { date: '2026-12-07', slot: 'breakfast', recipeId: 'egg' },
      { date: '2026-11-23', slot: 'breakfast', recipeId: 'egg' },
      { date: '2026-12-01', slot: 'breakfast', recipeId: 'oat' },
      { date: '2026-12-08', slot: 'breakfast', recipeId: 'egg' },
      { date: '2026-12-08', slot: 'lunchbox', recipeId: 'rice', status: 'dropped' },
      { date: '2026-12-14', slot: 'breakfast', recipeId: 'oat' }, // той самий тиждень — не рахується
    ]);
    const plan = habitWeek('2026-12-14', idx, cards2);
    expect(plan['2026-12-14/breakfast']).toBe('egg/'); // 2 проти 1
    expect(plan['2026-12-15/breakfast']).toBe('egg/'); // 1:1, пізніша
    expect(plan['2026-12-15/lunchbox']).toBeUndefined();
    expect(habitWeek('2026-12-14', planIndex([]), cards2)).toBeNull();
  });
});
