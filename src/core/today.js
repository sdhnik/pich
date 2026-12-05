// Страви дня: головний екран Печі показує лише те, що заплановано на сьогодні.
// Поки генератора немає, план — це поле «дні» рецептів (dish.days). Згодом генератор писатиме
// вкладку mealPlan, і тоді страви дня братимуться спершу звідти. Чисті функції.

import { CATEGORIES, isUsual, parseDays } from './recipes.js';
import { itemsOf, daysOf, removeSet, daysText, WEEK } from './sets.js';

const catIndex = (c) => { const i = CATEGORIES.findIndex((x) => x.id === c.category); return i < 0 ? 99 : i; };
const byCategory = (a, b) => catIndex(a) - catIndex(b);

/** Страви на день: ті, в чиїх днях є цей день; сніданок, потім ланч-бокс, потім вихідні. */
export const todayCards = (cards, date = new Date()) => cards.filter((c) => isUsual(c, date)).sort(byCategory);

/** Страви на день тижня (0 = неділя). */
export const dayCards = (cards, day) => cards.filter((c) => (c.days || []).includes(day)).sort(byCategory);

/** Страви без жодного дня. */
export const noDayCards = (cards) => cards.filter((c) => !(c.days || []).length).sort(byCategory);

/** Тиждень з понеділка: [{ day, cards }]. */
export const weekPlan = (cards) => WEEK.map((day) => ({ day, cards: dayCards(cards, day) }));

/** Підпис над карткою дня. */
export const slotLabel = (card) => (CATEGORIES.find((x) => x.id === card.category) || CATEGORIES[0]).title;

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const stagesOf = (row) => str(row.stages).split('|').map((s) => s.trim()).filter(Boolean);

/**
 * Нове значення recipes.days, коли змінюються дні однієї страви (рецепт + етап).
 * Для рецепта з кількома етапами — «нд|пн», по частині на етап (як читає buildLibrary).
 */
export function recipeDays(row, stage, days) {
  const stages = stagesOf(row);
  if (stages.length <= 1) return daysText(days);
  const old = str(row.days).split('|');
  const parts = stages.map((_, i) => daysText(parseDays(old.length > 1 ? old[i] : old[0])));
  const idx = Math.max(0, stages.indexOf(stage));
  parts[idx] = daysText(days);
  return parts.join('|');
}

/** Застосувати зміни днів { recipeId, days } до рядків recipes. Пізніша зміна перемагає. */
export function applyDays(recipes = [], ops = []) {
  if (!ops.length) return recipes;
  const by = new Map(ops.map((o) => [o.recipeId, o.days]));
  return recipes.map((r) => (by.has(str(r.id)) ? { ...r, days: by.get(str(r.id)) } : r));
}

/**
 * Зміна днів однієї страви → { recipeId, days } для таблиці.
 * cards — усі страви (щоб узяти рецепт), recipes — рядки recipes.
 */
export function setDishDays(recipes, card, days) {
  const row = recipes.find((r) => str(r.id) === card.recipeId) || { id: card.recipeId, stages: '', days: '' };
  return { recipeId: card.recipeId, days: recipeDays(row, card.stage, days) };
}

/**
 * Набори більше не показуються: їхні дні один раз переходять у дні їхніх страв, а самі набори
 * позначаються видаленими (у таблиці лишаються з deletedAt).
 * → { days: [{ recipeId, days }], drop: [набір з deletedAt] }
 */
export function foldSets(sets, cards, recipes, now = new Date()) {
  const live = sets.filter((s) => s?.id && !s.deletedAt);
  if (!live.length) return { days: [], drop: [] };
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const want = new Map(); // key → Set днів
  for (const s of live) {
    const sd = daysOf(s);
    if (!sd.length) continue;
    for (const k of itemsOf(s)) {
      const c = byKey.get(k);
      if (!c) continue;
      if (!want.has(k)) want.set(k, new Set(c.days || []));
      sd.forEach((d) => want.get(k).add(d));
    }
  }
  let rows = recipes;
  const changed = new Set();
  for (const [k, set] of want) {
    const c = byKey.get(k);
    const days = [...set].sort();
    if (days.join() === (c.days || []).join()) continue;
    const op = setDishDays(rows, c, days);
    rows = applyDays(rows, [op]);
    changed.add(c.recipeId);
  }
  const days = [...changed].map((id) => ({ recipeId: id, days: str(rows.find((r) => str(r.id) === id)?.days) }));
  return { days, drop: live.map((s) => removeSet(s, now)) };
}
