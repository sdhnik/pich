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
// Обидві страви дня отримують однаковий множник. Штучне (яйця, тортилья, ложки) округлюється до ½,
// грами — до 5 г. Цілі в Безміні немає — порція ×1.

import { ingredientGrams } from './nutrition.js';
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
const LOW_ROLES = new Set(['base', 'fat']);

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

const yes = (v) => v === true || ['true', '1', 'так'].includes(str(v).toLowerCase());
const no = (v) => v === false || str(v).toLowerCase() === 'false';

/** Чи масштабується інгредієнт: має грами й не «фіксовано». */
export const canScale = (ing) => num(ing.grams) > 0 && !no(ing.scalable);
/** Множник інгредієнта за порції p: більше — усе масштабоване, менше — лише основа й жир. */
export function factorFor(ing, p) {
  if (!canScale(ing) || p === 1) return 1;
  if (p > 1) return p;
  return LOW_ROLES.has(str(ing.role)) ? p : 1;
}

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
    const k = (k100 * grams) / 100;
    if (!canScale(x)) parts.fixed += k;
    else if (LOW_ROLES.has(str(x.role))) parts.low += k;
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

/* ---------- Кількість тексту ---------- */

const FR = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
const WEIGHT = /^(г|гр|мл)(?![а-яіїєґ])/;
const BIG = /^(кг|л)(?![а-яіїєґ])/;

function parseAmount(s) {
  const m = str(s).match(/^([~≈]\s*)?(\d+(?:[.,]\d+)?)?\s*([½¼¾⅓⅔])?(?!\s*[–—-]\s*\d)/);
  if (!m || (!m[2] && !m[3])) return null;
  const n = (m[2] ? Number(m[2].replace(',', '.')) : 0) + (m[3] ? FR[m[3]] : 0);
  return { prefix: m[1] || '', n, rest: str(s).slice(m[0].length).trim() };
}

/** 1.5 → «1,5», 0.5 → «0,5», 2 → «2». */
export function halves(n) {
  const r = Math.round(n * 2) / 2;
  return String(r).replace('.', ',');
}
// Неподільне: штуки, яйця, банки, скибки, зубчики — лише цілі (вирішено 9 грудня). Ложки й склянки — до 0,5.
const WHOLE = /^(шт|яйц|банк|скибк|зуб|кубик|капсул|пакетик|пляшк|упаков|$)/;
const comma = (n) => String(Math.round(n * 10) / 10).replace('.', ',');
const gramsRound = (g) => (g >= 30 ? Math.round(g / 5) * 5 : Math.max(1, Math.round(g)));

/**
 * Кількість «150 г», «3 шт.», «1 ч. л.» × f → { qty, f }: f — справжній множник після округлення
 * (штуки й ложки — до ½, грами — до 5 г). Незрозуміла кількість лишається як є.
 */
export function scaleQty(qty, f) {
  if (f === 1) return { qty: str(qty), f: 1 };
  const a = parseAmount(qty);
  if (!a || !(a.n > 0)) return { qty: str(qty), f, raw: true };
  let n;
  let text;
  if (WEIGHT.test(a.rest)) { n = gramsRound(a.n * f); text = String(n); } else if (BIG.test(a.rest)) { n = Math.round(a.n * f * 10) / 10; text = comma(n); } else if (WHOLE.test(a.rest) && Number.isInteger(a.n)) { n = Math.max(1, Math.round(a.n * f)); text = String(n); } else { n = Math.max(0.5, Math.round(a.n * f * 2) / 2); text = halves(n); }
  return { qty: `${a.prefix}${text}${a.rest ? ` ${a.rest}` : ''}`, f: n / a.n };
}

/**
 * Страва з порцією p: інгредієнти й продукти кроків з перерахованою кількістю, поле portion.
 * Калорії (nutrition.js) і закупи (generator.js) рахуються з нових грамів.
 */
export function scaleDish(dish, p) {
  if (!dish || !(p > 0) || p === 1) return dish;
  const factors = new Map();
  const ingredients = dish.ingredients.map((x) => {
    const f = factorFor(x, p);
    if (f === 1) return x;
    const s = scaleQty(x.qty, f);
    const g = num(x.grams) * s.f;
    factors.set(x.name.toLowerCase(), f);
    // Кількість без числа («жменя») — грамами; примітка «~150 г» — нова вага.
    const qty = s.raw ? `≈ ${gramsRound(g)} г` : s.qty;
    const fix = (t) => str(t).replace(/~\s*\d+(?:[.,]\d+)?\s*г(?![а-яіїєґ])/, `~${gramsRound(g)} г`);
    return { ...x, qty, note: fix(x.note), sub: fix(x.sub), grams: Math.round(g * 10) / 10, scaled: s.f };
  });
  const factorOf = (name) => { const x = findByName(dish.ingredients, name); return x ? factorFor(x, p) : 1; };
  const steps = dish.steps.map((st) => {
    const items = (st.items || []).map((it) => {
      const f = factors.get(str(it.name).toLowerCase());
      return f && it.qty ? { ...it, qty: scaleQty(it.qty, f).qty } : it;
    });
    // Кількості в тексті кроку з позначкою {Продукт=кількість} — за множником цього продукту.
    const text = String(st.text ?? '').replace(STEP_TAG, (all, name, q) => {
      const f = factorOf(name.trim());
      return f === 1 ? all : `{${name}=${scaleQty(q.trim(), f).qty}}`;
    });
    return { ...st, items, text };
  });
  return { ...dish, ingredients, steps, portion: p };
}

/** «×1,2» для позначки на екрані. */
export const portionLabel = (p) => `×${String(p).replace('.', ',')}`;
