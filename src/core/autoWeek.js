// Автоматичне меню на наступний тиждень без планшета (10 грудня): те саме, що робить Піч у режимі
// «Складати меню автоматично» в суботу, але з рядків таблиці — для завдання GitHub Actions за розкладом
// (scripts/auto-menu.js). Чисті функції: рядки таблиці + сьогоднішня дата → рядки mealPlan і buyRequests.

import { buildLibrary } from './recipes.js';
import { planLinks, applyLinks } from './link.js';
import { stockState, inRecipesOf } from './stock.js';
import { makeContext, generateWeek, homeGrams, addDays } from './generator.js';
import { planIndex, weekFromIndex, rowsOf, requestsOf, plannedUses, lastBought, mondayOf } from './plan.js';
import { dietOf, weekPortions } from './portions.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Стан запасів → { home: грами свіжого, frozen: Map productId → { grams, since } } для генератора. */
export function homeAndFrozen(products, state) {
  const fresh = new Map(); const frozenU = new Map();
  for (const [id, x] of state) {
    if (x.stock !== null && x.stock - x.frozen > 1e-9) fresh.set(id, x.stock - x.frozen);
    if (x.frozen > 1e-9) frozenU.set(id, x);
  }
  const frozen = new Map();
  const g = homeGrams(products, new Map([...frozenU].map(([id, x]) => [id, x.frozen])));
  for (const [id, grams] of g) frozen.set(id, { grams, since: frozenU.get(id).frozenSince });
  return { home: homeGrams(products, fresh), frozen };
}

/**
 * Журнал готування для екрана й генератора: рядки таблиці + невідправлені (queued — дані записів cooklog
 * з visibleQueue: передані ядру й ті, що чекають у черзі Печі; невідомі формати туди не потрапляють).
 * Той самий запис (id) — раз.
 */
export function withQueuedCooking(cooklog = [], queued = []) {
  const seen = new Set(cooklog.map((r) => str(r.id)).filter(Boolean));
  const out = [...cooklog];
  for (const r of queued) {
    if (seen.has(str(r.id))) continue;
    seen.add(str(r.id));
    out.push(r);
  }
  return out;
}

/**
 * Контекст генератора на тиждень — один для ручної генерації, автоменю на планшеті й GitHub Actions.
 * planIdx — planIndex (з невідправленими змінами плану), cooklog і freezer — теж уже з невідправленими.
 */
export function weekContext({ weekStart, today, cards, recipes = [], ingredients = [], products = [], events = [], planIdx = new Map(), cooklog = [], freezer = [], seed = 0 }) {
  const productsById = new Map(products.map((p) => [String(p.id), p]));
  // Запаси на день закупів (неділя перед тижнем; для поточного тижня — сьогодні) — уже без страв плану,
  // які ще приготуємо до нього; заморожене окремо.
  const shop = weekStart > today ? addDays(weekStart, -1) : today;
  const stock = stockState(products, events, shop, {
    cooklog, freezer, inRecipes: inRecipesOf(recipes, ingredients),
    planned: plannedUses(planIdx, cards, productsById, today, shop, cooklog),
  });
  return makeContext({
    weekStart, today, dishes: cards, recipes, products, ...homeAndFrozen(products, stock),
    bought: lastBought(events), cooklog, plan: planIdx, seed,
  });
}

const setting = (rows, id, def) => str((rows.settings || []).find((x) => str(x.id) === id)?.value) || def;

/**
 * Скласти й підтвердити меню наступного тижня, як планшет.
 * rows — те, що повертає pullRecipes (вкладки таблиці). today — 'YYYY-MM-DD' за Кіпром.
 * force — не дивитися на перемикач «Складати меню автоматично».
 * Повертає { week, skip } (причина, чому нічого не робимо) або { week, plan, mealPlan, buyRequests, cards }.
 */
export function autoWeek(rows, today, { seed = Date.now() % 100000 + 1, force = false, now = new Date().toISOString() } = {}) {
  const week = addDays(mondayOf(today), 7);
  if (!force && setting(rows, 'generatorMode', 'manual') !== 'auto') return { week, skip: 'вимкнено «Складати меню автоматично»' };

  const products = rows.products || [];
  // Як у Печі: упевнені зв'язки продуктів страв з товарами Комори, яких ще немає в таблиці.
  const ingredients = applyLinks(rows.ingredients || [], planLinks(rows.ingredients || [], products).auto);
  const view = { ...rows, ingredients };
  const cards = buildLibrary(view);
  const planIdx = planIndex(rows.mealPlan || []);
  if (weekFromIndex(planIdx, week, cards)) return { week, skip: 'план на цей тиждень уже є' };

  const productsById = new Map(products.map((p) => [String(p.id), p]));
  const ctx = weekContext({
    weekStart: week, today, cards, recipes: view.recipes || [], ingredients, products, events: rows.events || [],
    planIdx, cooklog: rows.cooklog || [], freezer: rows.freezer || [], seed,
  });
  const { plan } = generateWeek(ctx);
  if (!Object.keys(plan).length) return { week, skip: 'генератор не знайшов страв' };

  // Порції під ціль Безміна (етап 7), якщо не вимкнено.
  const diet = setting(rows, 'portionsMode', 'goal') !== 'off' ? dietOf(rows) : null;
  const dishByKey = new Map(cards.map((c) => [c.key, c]));
  const portions = diet ? weekPortions(plan, dishByKey, productsById, diet, today) : new Map();
  const mealPlan = rowsOf(week, plan, {}, cards).map((r) => ({ ...r, portion: String(portions.get(r.id) ?? 1), updatedAt: now }));
  const buyRequests = requestsOf(week, plan, { ...ctx, portions }, { old: rows.buyRequests || [], now });
  return { week, plan, mealPlan, buyRequests, cards, portions };
}
