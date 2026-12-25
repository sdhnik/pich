// Калорії й білок страви з етикеток Комори (products: kcal100, protein100, gramsPerPiece).
// Грами продукту рахує ядро (hospoda-core/portions): поле grams рецепта, інакше оцінка з кількості.
// Сіль і спеції без цифр не рахуються (≈ 0).

import { ingredientGrams } from 'hospoda-core/portions';
import { mlPerGram } from 'hospoda-core/stock';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => { const s = str(v).replace(',', '.'); if (!s) return undefined; const n = Number(s); return Number.isFinite(n) ? n : undefined; };
const round = (x) => Math.round(x);

/**
 * Калорії й білок страви.
 * dish.ingredients: { key, productId, name, qty, note, grams, optional, small } (як у buildDish).
 * products: рядки Комори. skip(x) → true — продукт не йде в страву («Немає вдома», необране «за бажанням»).
 * Повертає { kcal, protein, complete, items: [{ name, grams, kcal, protein }], gaps: [{ name, reason }] }.
 * reason: 'link' — не зв'язаний з Коморою; 'label' — у Коморі немає калорійності; 'piece' — немає ваги штуки;
 * 'qty' — незрозуміла кількість.
 */
export function dishNutrition(dish, products = [], { skip = (x) => x.optional } = {}) {
  const byId = products instanceof Map ? products : new Map(products.map((p) => [str(p.id), p]));
  let kcal = 0;
  let protein = 0;
  const items = [];
  const gaps = [];
  for (const x of dish.ingredients || []) {
    if (skip(x)) continue;
    const product = x.productId ? byId.get(x.productId) : undefined;
    const g = ingredientGrams(x, product);
    if (g.grams === 0) continue;
    // Сіль, спеції, зелень «за смаком» — без цифр їх не рахуємо, це кілька калорій.
    if (x.small && (g.grams === null || !product || num(product.kcal100) === undefined)) continue;
    if (!product) { gaps.push({ name: x.name, reason: 'link' }); continue; }
    const k100 = num(product.kcal100);
    if (k100 === undefined) { gaps.push({ name: x.name, reason: 'label', productId: x.productId }); continue; }
    if (g.grams === null) { gaps.push({ name: x.name, reason: g.problem, productId: x.productId }); continue; }
    const label = g.grams * mlPerGram(product); // етикетка олії — на 100 мл
    const k = (k100 * label) / 100;
    const p = ((num(product.protein100) || 0) * label) / 100;
    kcal += k;
    protein += p;
    items.push({ name: x.name, grams: round(g.grams), kcal: round(k), protein: Math.round(p * 10) / 10, how: g.how });
  }
  return { kcal: round(kcal), protein: round(protein), complete: gaps.length === 0, items, gaps };
}

export const GAP_TEXT = {
  link: "не зв'язано з товаром Комори",
  label: 'у Коморі немає калорійності',
  piece: 'невідома вага штуки',
  qty: 'незрозуміла кількість',
};

/** «≈ 620 ккал · 45 г білка»; неповне — «≈ 540+ ккал». */
export function kcalLabel(n) {
  if (!n || (!n.kcal && !n.items.length)) return '';
  return `≈ ${n.kcal}${n.complete ? '' : '+'} ккал · ${n.protein} г білка`;
}
