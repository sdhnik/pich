import { describe, it, expect } from 'vitest';
import { stockState } from '../src/core/stock.js';
import { availableAt, shortOf, fromHome } from '../src/core/fromHome.js';

const products = [
  { id: 'feta', name: 'Фета', packType: 'pack', packSize: '200', unit: 'g', storage: 'fridge', shelfLifeDays: '7', daysPerPack: '7' },
  { id: 'bulgur', name: 'Булгур', packType: 'pack', packSize: '500', unit: 'g', storage: 'cupboard', daysPerPack: '14' },
  { id: 'salt', name: 'Сіль', packType: 'pack', packSize: '1000', unit: 'g', pantry: 'true' },
];
const events = [
  { id: 'f1', productId: 'feta', date: '2026-12-13', type: 'bought', value: '1' },
  { id: 'b1', productId: 'bulgur', date: '2026-12-13', type: 'bought', value: '1' },
];
const inRecipes = new Set(['feta', 'bulgur', 'salt']);

describe('з того, що є', () => {
  const cooklog = [{ id: 'c1', at: '2026-12-14T08:00:00', recipeId: 'x', used: 'feta=150' }];
  const st = stockState(products, events, '2026-12-16', { cooklog, inRecipes });
  it('бракує фети після готування', () => {
    const avail = availableAt(st, '2026-12-16');
    expect(avail.get('feta')).toMatchObject({ g: 50, exact: true });
    expect(shortOf(new Map([['feta', 100], ['bulgur', 80]]), avail)).toEqual(['feta']);
    expect(shortOf(new Map([['feta', 50]]), avail)).toEqual([]);
    // інші страви плану до цього вже заберуть
    expect(shortOf(new Map([['bulgur', 80]]), availableAt(st, '2026-12-16', new Map([['bulgur', 450]])))).toEqual(['bulgur']);
  });
  it('список: лише страви, для яких усе вдома', () => {
    const cards = [
      { key: 'a/', name: 'Табуле', stages: [], n: new Map([['bulgur', 80], ['salt', 2]]) },
      { key: 'b/', name: 'Салат з фетою', stages: [], n: new Map([['feta', 120], ['bulgur', 50]]) },
      { key: 'd/', name: 'Булгур', stages: [], n: new Map([['bulgur', 80]]) },
      { key: 'c/', name: 'Невідоме', stages: [], n: new Map([['bulgur', 50], ['tahini', 30]]) },
    ];
    const r = fromHome(cards, availableAt(st, '2026-12-16'), products.concat([{ id: 'tahini', name: 'Тахіні' }]), (c) => c.n);
    // фети бракує, тахіні невідоме, сіль (запас) не куплена — жодна не йде
    expect(r.ready.map((x) => x.card.name)).toEqual(['Булгур']);
    expect(r.oneShort).toEqual([]);
  });
});

describe('автозаміна: лише страва, для якої є все', async () => {
  const { allAtHome } = await import('../src/core/fromHome.js');
  it('невідомий залишок (картопля) не пускає', () => {
    const avail = new Map([['eggs', { g: 345, exact: true }], ['tomato', { g: 0, exact: true }]]);
    expect(allAtHome(new Map([['eggs', 165], ['potato', 300]]), avail)).toBe(false);
    expect(allAtHome(new Map([['eggs', 165], ['tomato', 120]]), avail)).toBe(false);
    expect(allAtHome(new Map([['eggs', 165]]), avail)).toBe(true);
  });
});

describe('автозаміна: чого немає вдома', async () => {
  const { missingOf } = await import('../src/core/fromHome.js');
  it('невідомий і нульовий залишок — немає', () => {
    const avail = new Map([['eggs', { g: 345, exact: true }], ['tomato', { g: 0, exact: true }], ['oil', { g: 198, exact: false }]]);
    expect(missingOf(new Map([['eggs', 165], ['potato', 300], ['tomato', 120], ['oil', 10]]), avail)).toEqual(['potato', 'tomato']);
  });
});
