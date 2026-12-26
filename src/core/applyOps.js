// Записати зміни Печі в локальну копію таблиці (ті самі правила, що й у ядра: новіший рядок перемагає).

import { applyLinks } from './link.js';
import { mergeSets } from './sets.js';
import { applyDays } from './today.js';

/** Рядки + записані за id. Рядок, який у таблиці новіший (updatedAt більший), не чіпаємо. */
function mergeRows(rows = [], written) {
  if (!written.length) return rows;
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  for (const w of written) {
    const old = byId.get(String(w.id));
    if (old?.updatedAt && w.updatedAt && String(old.updatedAt) > String(w.updatedAt)) continue;
    byId.set(String(w.id), { ...old, ...w });
  }
  return [...byId.values()];
}

/** rows — знімок таблиці, ops — записи черги Печі. Повертає новий знімок. */
export function applyOps(rows, ops) {
  if (!rows || !ops.length) return rows;
  const of = (kind) => ops.filter((o) => o.kind === kind).map((o) => o.data);
  return {
    ...rows,
    ingredients: applyLinks(rows.ingredients || [], of('link')),
    sets: mergeSets(rows.sets || [], of('set')),
    recipes: applyDays(rows.recipes || [], of('days')),
    mealPlan: mergeRows(rows.mealPlan, of('plan')),
    buyRequests: mergeRows(rows.buyRequests, of('buy')),
    settings: mergeRows(rows.settings, of('setting')),
    cooklog: mergeRows(rows.cooklog, of('cooklog').map(({ id, at, recipeId, used, missing }) => ({ id, at, recipeId, used, missing }))),
    freezer: mergeRows(rows.freezer, of('freezer')),
  };
}
