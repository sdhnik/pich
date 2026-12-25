import { describe, it, expect } from 'vitest';
import { stockState } from '../src/core/stock.js';
import { freezeToday, thawTomorrow, freezerRow } from '../src/core/freezer.js';

const products = [{ id: 'mince', name: 'Фарш', packType: 'pack', packSize: '500', unit: 'g', storage: 'fridge', shelfLifeDays: '2', freezable: 'true', daysPerPack: '7' }];
const events = [{ id: 'm1', productId: 'mince', date: '2026-12-13', type: 'bought', value: '1' }];
const inRecipes = new Set(['mince']);
const uses = (date, g) => ({ date, recipeId: 'kofta', uses: new Map([['mince', g]]) });

describe('морозилка', () => {
  it('нагадує заморозити те, що не з’їдять до кінця терміну', () => {
    const cooklog = [{ id: 'c1', at: '2026-12-14T08:00:00', recipeId: 'kofta', used: 'mince=200' }];
    const st = stockState(products, events, '2026-12-15', { cooklog, inRecipes });
    expect(freezeToday(st, products, [uses('2026-12-15', 100)], '2026-12-15')).toEqual([
      { key: 'mince/2026-12-15', productId: 'mince', name: 'Фарш', grams: 200, exp: '2026-12-15' },
    ]);
    // усе з’їдять — не нагадує
    expect(freezeToday(st, products, [uses('2026-12-15', 300)], '2026-12-15')).toEqual([]);
  });
  it('після «Заморозив» нагадує дістати на завтра', () => {
    const cooklog = [{ id: 'c1', at: '2026-12-14T08:00:00', recipeId: 'kofta', used: 'mince=200' }];
    const freezer = [freezerRow({ productId: 'mince', grams: 300 }, '2026-12-15', '2026-12-15T20:00:00Z')];
    const st = stockState(products, events, '2026-12-19', { cooklog, freezer, inRecipes });
    expect(st.get('mince')).toMatchObject({ stock: 300, frozen: 300 });
    expect(freezeToday(st, products, [], '2026-12-19')).toEqual([]);
    expect(thawTomorrow(st, products, [uses('2026-12-20', 250)], '2026-12-19')).toEqual([
      { key: 'thaw/mince/2026-12-20', productId: 'mince', name: 'Фарш', grams: 250, since: '2026-12-15', date: '2026-12-20' },
    ]);
  });
  it('розморожене вдруге не заморожуємо, а те, що й так лежить у морозилці, — ніколи', () => {
    const cooklog = [{ id: 'c1', at: '2026-12-14T08:00:00', recipeId: 'kofta', used: 'mince=200' }, { id: 'c2', at: '2026-12-19T08:00:00', recipeId: 'kofta', used: 'mince=200' }];
    const freezer = [freezerRow({ productId: 'mince', grams: 300 }, '2026-12-15', '2026-12-15T20:00:00Z')];
    const st = stockState(products, events, '2026-12-19', { cooklog, freezer, inRecipes });
    expect(st.get('mince')).toMatchObject({ stock: 100, frozen: 0 }); // решта розмороженого
    expect(freezeToday(st, products, [], '2026-12-19')).toEqual([]);
    const berries = [{ id: 'mince', name: 'Ягоди', unit: 'g', packSize: 500, storage: 'freezer', shelfLifeDays: 90, freezable: 'true' }];
    const old = [{ id: 'b', date: '2026-12-13', productId: 'mince', type: 'bought', value: '1' }];
    const last = stockState(berries, old, '2027-03-13', { cooklog: [], freezer: [], inRecipes });
    expect(last.get('mince').stock).toBe(500);
    expect(freezeToday(last, berries, [], '2027-03-13')).toEqual([]);
  });
  it('грами точні: рештка скибки 25 г теж у морозилку', () => {
    const state = new Map([['mince', { mode: 'recipe', perGram: 1, lots: [{ u: 24.75, exp: '2026-12-20' }], frozen: 0 }]]);
    expect(freezeToday(state, products, [], '2026-12-19')[0].grams).toBe(24.75);
  });
});
