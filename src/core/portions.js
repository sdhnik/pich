// Порції під ціль Безміна (етап 7, план погоджено 8 грудня 2026). Чисті функції.
//
// Норма дня = ціль тижня з Безміна (dietTarget.targetKcalDay); важкий день (тренування) отримує
// loadBonus за рахунок інших днів тижня — так само, як рахує сам Безмін (dayTargets). З норми
// віднімаються звичні перекуси: середнє ранкових відповідей у Безміні за 14 днів (без відповідей — 300).
// Решта ділиться на страви дня (сніданок і ланч-бокс / обід).
//
// Масштабуються лише інгредієнти з грамами й без «фіксовано» (scalable):
//  • більше — уся страва пропорційно, щонайбільше ×1,5;
//  • менше — лише основа й жир (role base / fat), щонайменше ×0,6; білок і решта — як у рецепті.
// Обидві страви дня отримують однаковий множник. Грами рахує ядро (hospoda-core/portions) без округлення, одні
// й ті самі для меню, закупів, списання й калорій; цілими лишаються яйця та інше неподільне. Округлення — лише
// в тексті на екрані (scaleDish → show). Цілі в Безміні немає — порція ×1.

import { canScale, factorFor, ingredientGrams, isLowRole, parseQty, scaledGrams, showQty } from 'hospoda-core/portions';
import { PERISHABLE_DAYS, mlPerGram } from 'hospoda-core/stock';
import { STEP_TAG, findByName } from './recipes.js';

export const PORTION = { max: 1.5, min: 0.6, step: 0.05, snackDefault: 300, snackDays: 14, loadBonus: 350 };
// Відповіді Безміна про вчорашні перекуси (SNACK_KCAL у sdhnik/bezmin src/core/model.js).
// Старі коди (до Безміна 0.3.0) і новий «t3o1»: 3 порції ласощів по 250 ккал + 1 раз поза домом по 800.
export const SNACK_KCAL = { none: 0, small: 150, medium: 300, large: 600, out: 800 };
export function snackCodeKcal(code) {
  const c = str(code);
  if (c in SNACK_KCAL) return SNACK_KCAL[c];
  const m = /^t(\d+)(?:o(\d+))?$/.exec(c);
  return m ? Number(m[1]) * 250 + Number(m[2] || 0) * 800 : null;
}
// Звичайний тиждень тренувань Безміна, поки його не змінено (DEFAULT_WEEK), 1 = понеділок.
const DEFAULT_WEEK = { 1: 'easy', 2: 'rest', 3: 'hard', 4: 'rest', 5: 'hard', 6: 'easy', 7: 'rest' };
const LOADS = ['rest', 'easy', 'hard'];

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => { const s = str(v).replace(',', '.'); if (!s) return undefined; const n = Number(s); return Number.isFinite(n) ? n : undefined; };
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const day = (v) => str(v).slice(0, 10);
const isoWeekday = (iso) => { const d = new Date(`${iso}T12:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; };
const mondayOf = (iso) => addDays(iso, 1 - isoWeekday(iso));

/* ---------- Дані Безміна ---------- */

/**
 * Рядки таблиці (dietTarget, trainingWeek, trainingOverrides, weights) → { targets, week, overrides, snacks }.
 * snacks — [{ date, kcal }]: перекуси дня date (відповідь із зважування наступного ранку).
 */
export function dietOf({ dietTarget = [], trainingWeek = [], trainingOverrides = [], weights = [] } = {}) {
  const targets = dietTarget
    .map((t) => ({ weekStart: day(t.weekStart || t.id), kcal: num(t.targetKcalDay), loadBonus: num(t.loadBonus) }))
    .filter((t) => t.weekStart && t.kcal > 0)
    .sort((a, b) => (a.weekStart < b.weekStart ? -1 : 1));
  const week = { ...DEFAULT_WEEK };
  for (const t of trainingWeek) {
    const wd = num(t.weekday ?? t.id);
    if (wd >= 1 && wd <= 7 && LOADS.includes(str(t.load))) week[wd] = str(t.load);
  }
  const overrides = new Map(trainingOverrides.map((o) => [day(o.date || o.id), str(o.load)]).filter(([d, l]) => d && LOADS.includes(l)));
  const snacks = weights
    .filter((w) => day(w.date) && snackCodeKcal(w.snackYesterday) !== null)
    .map((w) => ({ date: addDays(day(w.date), -1), kcal: snackCodeKcal(w.snackYesterday) }));
  return { targets, week, overrides, snacks };
}

/** Ціль тижня, до якого належить дата: рядок цього тижня, інакше останній до нього, інакше найновіший. */
export function targetRow(diet, date) {
  const ws = mondayOf(date);
  const own = diet.targets.find((t) => t.weekStart === ws);
  if (own) return own;
  const before = diet.targets.filter((t) => t.weekStart <= ws);
  return before[before.length - 1] || diet.targets[diet.targets.length - 1] || null;
}

const loadOn = (diet, date) => diet.overrides.get(date) || diet.week[isoWeekday(date)] || 'rest';

/** Звичні перекуси, ккал на день: середнє відповідей за 14 днів до сьогодні. */
export function snackKcal(diet, today) {
  const from = addDays(today, -PORTION.snackDays);
  const xs = diet.snacks.filter((s) => s.date >= from && s.date < today);
  if (!xs.length) return PORTION.snackDefault;
  return Math.round(xs.reduce((a, s) => a + s.kcal, 0) / xs.length / 10) * 10;
}

/**
 * Норма дня: { target, load, snack, budget } або null (у Безміні цілі немає).
 * target — ціль дня з бонусом важких днів; budget — на страви Печі (target − перекуси).
 */
export function dayBudget(diet, date, today) {
  const row = diet && targetRow(diet, date);
  if (!row) return null;
  const bonus = row.loadBonus > 0 ? row.loadBonus : PORTION.loadBonus;
  const ws = mondayOf(date);
  const loads = Array.from({ length: 7 }, (_, i) => loadOn(diet, addDays(ws, i)));
  const hard = loads.filter((l) => l === 'hard').length;
  const load = loadOn(diet, date);
  let target = row.kcal;
  if (hard && hard < 7) target = load === 'hard' ? row.kcal + bonus : row.kcal - (hard * bonus) / (7 - hard);
  target = Math.round(target / 10) * 10;
  const snack = snackKcal(diet, today);
  return { target, load, snack, budget: target - snack };
}

/* ---------- Масштаб страви ---------- */

/**
 * Калорії страви за частинами: { fixed, low, up } — незмінне, основа й жир, решта масштабованого.
 * Необов'язкові продукти не рахуються (як у журналі за замовчуванням).
 */
export function dishParts(dish, productsById) {
  const parts = { fixed: 0, low: 0, up: 0 };
  for (const x of dish.ingredients || []) {
    if (x.optional || !x.productId) continue;
    const p = productsById.get(x.productId);
    const k100 = num(p?.kcal100);
    if (k100 === undefined) continue;
    const { grams } = ingredientGrams(x, p);
    if (!(grams > 0)) continue;
    const k = (k100 * grams * mlPerGram(p)) / 100;
    if (!canScale(x)) parts.fixed += k;
    else if (isLowRole(x)) parts.low += k;
    else parts.up += k;
  }
  return parts;
}

const roundP = (p) => Math.round(p / PORTION.step) * PORTION.step;

/** Множник порцій, за якого страви дня дають budget ккал (у межах ×0,6…×1,5). */
export function solvePortion(partsList, budget) {
  const F = partsList.reduce((a, x) => a + x.fixed, 0);
  const L = partsList.reduce((a, x) => a + x.low, 0);
  const U = partsList.reduce((a, x) => a + x.up, 0);
  const base = F + L + U;
  if (!(budget > 0) || !(base > 0)) return 1;
  let p = 1;
  if (budget > base && L + U > 0) p = Math.min((budget - F) / (L + U), PORTION.max);
  else if (budget < base && L > 0) p = Math.max((budget - F - U) / L, PORTION.min);
  return Number(roundP(Math.min(Math.max(p, PORTION.min), PORTION.max)).toFixed(2));
}

/**
 * Порції тижня: Map slotId → множник. plan — { slotId: dishKey }; dishes — Map key → страва (картка);
 * products — Map id → рядок Комори. Без цілі в Безміні — порожня Map (усе ×1).
 */
export function weekPortions(plan, dishes, products, diet, today) {
  const out = new Map();
  if (!diet?.targets?.length) return out;
  const byDate = new Map();
  for (const [id, key] of Object.entries(plan || {})) {
    if (!key || !dishes.get(key)) continue;
    const date = id.split('/')[0];
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push(id);
  }
  for (const [date, ids] of byDate) {
    const b = dayBudget(diet, date, today);
    if (!b) continue;
    // Норма — на дві страви дня; якщо страва одна, їй половина.
    const p = solvePortion(ids.map((id) => dishParts(dishes.get(plan[id]), products)), (b.budget * ids.length) / 2);
    for (const id of ids) out.set(id, p);
  }
  return out;
}

/* ---------- Екран ---------- */

const OIL = /олі[яї]|\boil\b/i;
/** Товар для показу: олію відміряють вагами, тож вона завжди в грамах, хоч у Коморі й у літрах. */
const forShow = (ing, product) => (product && (OIL.test(`${ing.name} ${product.name}`)) ? { ...product, unit: 'g' } : product);
/** У дужках — лише штуки: ложка чи жменя поруч із грамами заважає (на вагах видно грами). */
const noSpoons = (t) => t.replace(/ \([^()]*(?:ст\.?\s*л|ч\.?\s*л|жмен)[^()]*\)$/, '');
/** Хліб купують цілим і ріжуть самі: «2 скибки» — не міра, лишаються грами. */
const isBread = (ing, product) => /^хліб/i.test(str(product?.name || ing.name));
const noSlices = (t) => t.replace(/ \([^()]*скиб[^()]*\)$/, '');

/** Кількість інгредієнта за порції p для екрана: «173 г», «84 г (1,4 шт.)», «200 мл», «3 шт.»; qty — частина для кроку. */
export const quantityText = (ing, p, product, qty = ing.qty) => {
  if (!str(qty)) return '';
  const t = noSpoons(showQty(ing, p, forShow(ing, product), qty));
  return isBread(ing, product) ? noSlices(t) : t;
};

/**
 * Страва з порцією p для екранів і готування: у продуктів точні grams (їх списують і з них рахують калорії)
 * і show — текст кількості; у кроках show і кількості в тексті — за тим самим правилом. qty лишається рецептурною.
 * products — Map id → рядок Комори (вага штуки, мілілітри); порція ×1 теж проходить тут, щоб показ був однаковий.
 */
export function scaleDish(dish, p = 1, products = new Map()) {
  if (!dish || dish.shown) return dish; // уже перераховано
  const k = p > 0 ? p : 1;
  const productOf = (x) => products.get(x.productId);
  const ingredients = dish.ingredients.map((x) => {
    const { grams } = scaledGrams(x, k, productOf(x));
    const show = quantityText(x, k, productOf(x));
    // Вага вже в кількості — у примітці «~150 г» зайва (і з порцією була б неправильна).
    const weighed = /(^|\s)(<\s)?\d+ (г|мл)(\s|$)/.test(show);
    const sub = weighed ? str(x.sub).replace(/~\s*\d+(?:[.,]\d+)?\s*г(?![а-яіїєґ])\s*/g, '').replace(/^[\s·,;]+|[\s·,;]+$/g, '') : x.sub;
    return { ...x, sub, show, ...(canScale(x) ? { grams } : {}), ...(checkFresh(x, productOf(x)) ? { check: true } : {}) };
  });
  const text = (name, qty) => {
    const x = findByName(dish.ingredients, name);
    // «{Вівсяні пластівці=250 мл} води»: рідина йде за множником продукту, але це не його вага.
    return x ? quantityText(x, k, productOf(x), qty) : qty;
  };
  const steps = dish.steps.map((st) => ({
    ...st,
    items: (st.items || []).map((it) => (it.qty ? { ...it, show: text(it.name, it.qty) } : it)),
    text: String(st.text ?? '').replace(STEP_TAG, (all, name, q) => `{${name}=${text(name.trim(), q.trim())}}`),
  }));
  return { ...dish, ingredients, steps, shown: true, ...(k !== 1 ? { portion: k } : {}) };
}

/**
 * «Перевір свіжість»: швидкопсувне без грамів у рецепті (кріп, петрушка). Кількість невідома, тож ні запас, ні
 * термін до цієї страви не порахувати; генератор її не блокує.
 */
export function checkFresh(ing, product) {
  const shelf = num(product?.shelfLifeDays);
  return shelf > 0 && shelf <= PERISHABLE_DAYS && str(product.storage) !== 'freezer' && !(ingredientGrams(ing, product).grams > 0);
}

/** Кількість продукту картки чи кроку: перерахована для екрана, а в початій до оновлення сесії — як у рецепті. */
export const quantityOf = (x) => x.show ?? x.qty;

/** «×1,2» для позначки на екрані. */
export const portionLabel = (p) => `×${String(p).replace('.', ',')}`;
