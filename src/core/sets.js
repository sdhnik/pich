// Набори (до 0.7.0): збережений вибір до двох страв з днями тижня. На екрані їх більше немає:
// при синхронізації їхні дні переходять у дні страв (core/today.js, foldSets), а набори позначаються видаленими.

import { parseDays } from './recipes.js';
import { MAX_DISHES } from './session.js';

const SEP = ';';
export const DAY_SHORT = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
/** Порядок днів у виборі: з понеділка. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];

export const itemsOf = (set) => String(set.items ?? '').split(SEP).map((x) => x.trim()).filter(Boolean).slice(0, MAX_DISHES);
export const daysOf = (set) => parseDays(set.days);
export const daysText = (days) => WEEK.filter((d) => days.includes(d)).map((d) => DAY_SHORT[d]).join(',');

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
