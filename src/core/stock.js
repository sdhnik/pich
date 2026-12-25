// Залишки товарів для Печі. Рахує ядро (hospoda-core/stock) — той самий код, що й у Коморі, з обліком відкритих
// упаковок; власної копії розрахунку тут немає (FAM-061).

import { stockState as coreState, todayISO } from 'hospoda-core/stock';

export { NEVER, todayISO, inRecipesOf, deductMode } from 'hospoda-core/stock';

/**
 * Залишки всіх товарів на дату: Map productId → { stock, rate, mode, exact, frozen, frozenSince, lots, perGram, packs }.
 * opts: cooklog, freezer — рядки таблиці, inRecipes — Set id товарів у стравах, planned — страви плану від сьогодні
 * до дати, ще не приготовані (plannedUses): залишок на день закупів уже без них.
 */
export const stockState = (products = [], events = [], date = todayISO(), opts = {}) => coreState(products, events, date, { ...opts, packs: true });

/**
 * id товарів Комори, які за прогнозом закінчились (запасу ≤ пів дня).
 * Немає даних про товар — він у список не потрапляє.
 */
export function outOfStock(products = [], events = [], today = todayISO(), opts = {}) {
  const out = new Set();
  for (const [id, { rate, stock }] of stockState(products, events, today, opts)) {
    if (stock !== null && rate > 0 && stock / rate <= 0.5) out.add(id);
  }
  return out;
}
