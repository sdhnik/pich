// Набори: збережений вибір до двох страв з назвою і днями тижня. Аркуш sets пише застосунок.

import { parseDays } from './recipes.js';
import { MAX_DISHES } from './session.js';

const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
const SEP = ';';
export const DAY_SHORT = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
/** Порядок днів у виборі: з понеділка. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];

export const itemsOf = (set) => String(set.items ?? '').split(SEP).map((x) => x.trim()).filter(Boolean).slice(0, MAX_DISHES);
export const daysOf = (set) => parseDays(set.days);
export const daysText = (days) => WEEK.filter((d) => days.includes(d)).map((d) => DAY_SHORT[d]).join(',');

/** «Курячий суп із гречкою + яйця й тортилья», «Шакшука + сир» → «Курячий суп із гречкою + Шакшука». */
export const defaultSetName = (cards) => cards.map((c) => c.name.split(' + ')[0].trim()).join(' + ');

export function makeSet({ name, keys, days = [] }, now = new Date()) {
  const at = now.toISOString();
  return { id: uid(), name: name.trim(), items: keys.slice(0, MAX_DISHES).join(SEP), days: daysText(days), createdAt: at, updatedAt: at, deletedAt: '' };
}

export const editSet = (set, patch, now = new Date()) => ({
  ...set,
  ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
  ...(patch.days !== undefined ? { days: daysText(patch.days) } : {}),
  updatedAt: now.toISOString(),
});

export const removeSet = (set, now = new Date()) => ({ ...set, deletedAt: now.toISOString(), updatedAt: now.toISOString() });

/** Набори з таблиці + ще не відправлені зміни (новіший updatedAt перемагає). Видалені — геть. */
export function mergeSets(remote = [], pending = []) {
  const by = new Map();
  for (const x of [...remote, ...pending]) {
    if (!x?.id) continue;
    const cur = by.get(x.id);
    if (!cur || String(x.updatedAt || '') >= String(cur.updatedAt || '')) by.set(x.id, x);
  }
  return [...by.values()].filter((x) => !x.deletedAt);
}

/**
 * Набори для бібліотеки: лише ті, чиї страви є; спершу ті, що зазвичай сьогодні.
 * → [{ set, cards, usual }]
 */
export function setCards(sets, cards, date = new Date()) {
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const list = sets
    .map((set) => ({ set, cards: itemsOf(set).map((k) => byKey.get(k)).filter(Boolean), usual: daysOf(set).includes(date.getDay()) }))
    .filter((x) => x.cards.length > 0)
    .sort((a, b) => String(a.set.createdAt).localeCompare(String(b.set.createdAt)));
  return list.filter((x) => x.usual).concat(list.filter((x) => !x.usual));
}

/** Набір, що збігається з вибором (той самий склад у тому ж порядку). */
export const setFor = (sets, keys) => sets.find((x) => itemsOf(x).join(SEP) === keys.join(SEP)) || null;
