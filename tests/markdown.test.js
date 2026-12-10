import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseRecipesMd, parseIngredient, parseDuration, importDishes, keepFromOld } from '../src/core/markdown.js';
import { buildLibrary } from '../src/core/recipes.js';

const sample = readFileSync(new URL('./fixtures/zrazky.md', import.meta.url), 'utf8');

describe('Markdown-імпорт', () => {
  it('тривалість', () => {
    expect(parseDuration('5 хв «Соус», чекати')).toBe(300);
    expect(parseDuration('1 год 5 хв 30 с')).toBe(3930);
    expect(parseDuration('40 с')).toBe(40);
    expect(parseDuration('довго')).toBeNull();
  });

  it('рядок продукту', () => {
    expect(parseIngredient('Перець солодкий — 1 шт. (~150 г) · 150 г · овочі').row)
      .toMatchObject({ name: 'Перець солодкий', qty: '1 шт.', note: '~150 г', grams: '150', role: 'veg', scalable: 'true', optional: '' });
    expect(parseIngredient('Часник — 1 зуб. · 5 г · овочі · фіксовано').row).toMatchObject({ scalable: 'false' });
    expect(parseIngredient('Сіль').row).toMatchObject({ name: 'Сіль', qty: '', grams: '', scalable: '' });
    expect(parseIngredient('Мед — 1 ч. л. · за бажанням · солодко').unknown).toEqual(['солодко']);
  });

  it('обидва зразки читаються без помилок і стають картками бібліотеки', () => {
    const { dishes, errors } = parseRecipesMd(sample);
    expect(errors).toEqual([]);
    expect(dishes.map((d) => d.recipe.id)).toEqual(['shakshuka', 'lentil-soup']);
    const [shak, soup] = dishes;
    expect(shak.recipe).toMatchObject({ category: 'breakfast', slot: 'breakfast', effort: 'weekday', minDaysBetween: '7', stages: '' });
    expect(shak.ingredients).toHaveLength(14);
    expect(shak.steps[2]).toMatchObject({ order: '3', timerSec: '300', timerLabel: 'Цибуля й перець', kind: 'wait', items: 'Кмин або паприка=½ ч. л.' });
    expect(shak.steps[5]).toMatchObject({ kind: 'parallel', tip: 'Білки мають схопитися, жовтки — лишитися м’якими.' });
    expect(soup.recipe).toMatchObject({ stages: '', slot: 'both' });
    expect(soup.ingredients).toHaveLength(13);
    expect(soup.steps.find((s) => s.order === '7')).toMatchObject({ group: 'Яйця й тортилья', timerSec: '540', kind: 'parallel' });

    const staged = parseRecipesMd('# Т\n\n- id: t\n- розділ: вихідні\n\n## Етап «А»\n\n### Продукти\n\n- Яйця — 2 шт.\n\n### Кроки\n\n1. Зварити\n\n## Етап «Б»\n\n### Кроки\n\n1. Подати');
    expect(staged.errors).toEqual([]);
    expect(staged.dishes[0].recipe.stages).toBe('А|Б');

    const rows = {
      recipes: dishes.map((d) => d.recipe),
      ingredients: dishes.flatMap((d) => d.ingredients),
      steps: dishes.flatMap((d) => d.steps),
      sets: [], products: [], events: [],
    };
    const cards = buildLibrary(rows);
    expect(cards.length).toBe(2);
  });

  it('зрозумілі помилки', () => {
    const { errors } = parseRecipesMd('# Без id\n\n- розділ: обід-вечеря\n- колір: синій\n\n## Кроки\n\n1. Щось\n   Таймер: недовго');
    expect(errors.join('\n')).toMatch(/розділ «обід-вечеря»/);
    expect(errors.join('\n')).toMatch(/невідоме поле «колір»/);
    expect(errors.join('\n')).toMatch(/таймер без тривалості/);
    expect(errors.join('\n')).toMatch(/id — латиниця/);
  });

  it('повторний імпорт замінює інгредієнти й кроки страви, інші не чіпає', async () => {
    const { createHospoda, setToken } = await import('hospoda-core');
    const { fakeGoogle } = await import('./fakeGoogle.js');
    const g = fakeGoogle();
    const { PICH_TABS } = await import('../src/hospoda.js');
    const h = createHospoda({ app: 'recipes', fetchFn: g.fetch, tabs: PICH_TABS });
    await h.init();
    await h.signOut();
    await setToken('t1');
    await h.signIn();
    const { id } = await h.connect();
    await h.append('steps', { recipeId: 'other', order: '1', text: 'Чужий крок' });
    const { dishes } = parseRecipesMd(sample);
    await importDishes(h, dishes);
    await importDishes(h, dishes);
    expect(g.table(id, 'recipes')).toHaveLength(2);
    expect(g.table(id, 'steps').filter((r) => r.recipeId === 'shakshuka')).toHaveLength(9);
    expect(g.table(id, 'steps').filter((r) => r.recipeId === 'other')).toHaveLength(1);
    expect(g.table(id, 'ingredients')).toHaveLength(14 + 13);
  });

  it('переімпорт без днів лишає дні, оцінку й зв\'язки з Коморою', () => {
    const { dishes } = parseRecipesMd(sample);
    const old = {
      recipes: [{ id: 'shakshuka', days: 'пн,чт', rating: '5' }],
      ingredients: [{ recipeId: 'shakshuka', name: 'яйця', productId: 'p-eggs' }, { recipeId: 'other', name: 'Цибуля', productId: 'p-x' }],
    };
    const md = dishes.map((d) => (d.recipe.id === 'shakshuka' ? { ...d, recipe: { ...d.recipe, days: '' } } : d));
    const [sh, lentil] = keepFromOld(md, old);
    expect(sh.recipe.days).toBe('пн,чт');
    expect(sh.recipe.rating).toBe('5');
    expect(sh.ingredients.find((r) => r.name === 'Яйця').productId).toBe('p-eggs');
    expect(sh.ingredients.find((r) => r.name === 'Цибуля').productId).toBe('');
    expect(lentil).toBe(md[1]);
    const explicit = keepFromOld(dishes, old)[0];
    expect(explicit.recipe.days).toBe('пн');
  });
});
