// Страви дня, тиждень і перенесення наборів у дні страв.
import { describe, it, expect } from 'vitest';
import { buildLibrary } from '../src/core/recipes.js';
import { todayCards, weekPlan, noDayCards, recipeDays, applyDays, setDishDays, foldSets, slotLabel } from '../src/core/today.js';
import { seedRows } from '../src/core/seed.js';

const ROWS = {
  recipes: [
    { id: 'lunch', name: 'Лосось', category: 'lunchbox', days: 'пн' },
    { id: 'bf', name: 'Шакшука', category: 'breakfast', days: 'пн, ср' },
    { id: 'two', name: 'Курка', category: 'weekend', stages: 'Заготовка|Готування', days: 'сб|нд' },
    { id: 'free', name: 'Сирники', category: 'breakfast' },
  ],
  ingredients: [], steps: [], products: [],
};
const lib = buildLibrary(ROWS);
const card = (key) => lib.find((c) => c.key === key);
const MON = new Date(2026, 10, 30);

describe('Страви дня', () => {
  it('лише ті, в чиїх днях є сьогодні; сніданок перед ланч-боксом', () => {
    expect(todayCards(lib, MON).map((c) => c.recipeId)).toEqual(['bf', 'lunch']);
    expect(todayCards(lib, new Date(2026, 11, 5)).map((c) => c.key)).toEqual(['two/Заготовка']);
    expect(todayCards(lib, new Date(2026, 11, 3))).toEqual([]); // четвер
    expect(slotLabel(card('lunch/'))).toBe('Ланч-бокс');
  });

  it('приклади: щодня дві страви', () => {
    const seed = buildLibrary(seedRows());
    for (let d = 0; d < 7; d += 1) expect(weekPlan(seed).find((x) => x.day === d).cards).toHaveLength(2);
  });

  it('тиждень з понеділка і страви без дня', () => {
    const w = weekPlan(lib);
    expect(w.map((x) => x.day)).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(w[0].cards.map((c) => c.recipeId)).toEqual(['bf', 'lunch']);
    expect(noDayCards(lib).map((c) => c.recipeId)).toEqual(['free']);
  });
});

describe('Дні страви → recipes.days', () => {
  it('один етап — просто дні; кілька етапів — частина свого етапу', () => {
    expect(recipeDays(ROWS.recipes[1], '', [3, 1, 5])).toBe('пн,ср,пт');
    expect(recipeDays(ROWS.recipes[2], 'Готування', [0, 6])).toBe('сб|сб,нд');
    expect(recipeDays({ stages: 'А|Б', days: 'пт' }, 'А', [])).toBe('|пт');
  });

  it('зміна днів з «Тижня» видна в бібліотеці', () => {
    const op = setDishDays(ROWS.recipes, card('free/'), [4]);
    expect(op).toEqual({ recipeId: 'free', days: 'чт' });
    const next = buildLibrary({ ...ROWS, recipes: applyDays(ROWS.recipes, [op]) });
    expect(todayCards(next, new Date(2026, 11, 3)).map((c) => c.recipeId)).toEqual(['free']);
  });
});

describe('Набори → дні страв', () => {
  const now = new Date('2026-12-05T16:00:00Z');
  it('дні набору додаються до днів його страв, набори видаляються', () => {
    const sets = [
      { id: 's1', name: 'Четвер', items: 'free/;lunch/', days: 'чт' },
      { id: 's2', name: 'Без днів', items: 'bf/', days: '' },
      { id: 's3', name: 'Вихідні', items: 'two/Готування', days: 'сб' },
    ];
    const r = foldSets(sets, lib, ROWS.recipes, now);
    expect(r.days).toEqual([
      { recipeId: 'free', days: 'чт' },
      { recipeId: 'lunch', days: 'пн,чт' },
      { recipeId: 'two', days: 'сб|сб,нд' },
    ]);
    expect(r.drop.map((s) => [s.id, s.deletedAt])).toEqual([['s1', now.toISOString()], ['s2', now.toISOString()], ['s3', now.toISOString()]]);
  });

  it('видалені набори не чіпає; без наборів нічого не робить', () => {
    expect(foldSets([{ id: 'x', items: 'free/', days: 'пт', deletedAt: '2026-12-01' }], lib, ROWS.recipes)).toEqual({ days: [], drop: [] });
    expect(foldSets([], lib, ROWS.recipes)).toEqual({ days: [], drop: [] });
  });
});
