// Автоматичне меню на наступний тиждень без планшета (10 грудня): те саме, що робить Піч у режимі
// «Складати меню автоматично» в суботу, але з рядків таблиці — для завдання GitHub Actions за розкладом
// (scripts/auto-menu.js). Чисті функції: рядки таблиці + сьогоднішня дата → рядки mealPlan і buyRequests.

import { buildLibrary } from './recipes.js';
import { planLinks, applyLinks } from './link.js';
import { stockState, inRecipesOf } from './stock.js';
import { makeContext, generateWeek, alternatives, addDays } from './generator.js';
import { availableAt } from './fromHome.js';
import { dishUses } from 'hospoda-core/portions';
import { planIndex, weekFromIndex, rowsOf, requestsOf, plannedUses, lastBought, mondayOf } from './plan.js';
import { shopOf, shopDates, menuDue, menuWeek } from './shop.js';
import { dietOf, weekPortions } from './portions.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

/**
 * Стан запасів (stockState) → { home, lots, frozen } для генератора, у грамах: home — свіже разом, lots — ті самі
 * грами партіями з термінами й позначкою відкритого, frozen — Map productId → { grams, since }.
 */
export function homeStock(state) {
  const home = new Map(); const lots = new Map(); const frozen = new Map();
  for (const [id, x] of state) {
    if (!x.perGram) continue;
    const g = (u) => u / x.perGram;
    if (x.stock !== null && x.stock - x.frozen > 1e-9) home.set(id, g(x.stock - x.frozen));
    if (x.frozen > 1e-9) frozen.set(id, { grams: g(x.frozen), since: x.frozenSince });
    const fresh = x.mode && x.lots ? x.lots.filter((l) => !l.frozen && l.u > 1e-9) : [];
    if (fresh.length) lots.set(id, fresh.map((l) => ({ g: g(l.u), exp: l.exp, opened: !!l.opened, touched: !!l.touched, loose: !!l.loose })));
  }
  return { home, lots, frozen };
}

/** Початкове число тижня: автоменю на планшеті й у GitHub Actions за тих самих даних складає те саме меню. */
export const weekSeed = (weekStart) => (Date.parse(`${weekStart}T00:00:00Z`) / 86400000) % 99991 + 1;

/** Порції для будь-якого набору страв тижня під ціль Безміна; дні рахуються окремо й запам'ятовуються. */
function portionsFor(cards, productsById, diet, today) {
  if (!diet?.targets?.length) return null;
  const dishes = new Map(cards.map((c) => [c.key, c]));
  const memo = new Map();
  return (plan) => {
    const days = new Map();
    for (const [id, key] of Object.entries(plan)) {
      const date = id.split('/')[0];
      if (key) days.set(date, { ...days.get(date), [id]: key });
    }
    const out = new Map();
    for (const day of days.values()) {
      const k = Object.entries(day).sort().join();
      if (!memo.has(k)) memo.set(k, weekPortions(day, dishes, productsById, diet, today));
      for (const [id, p] of memo.get(k)) out.set(id, p);
    }
    return out;
  };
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
export function weekContext({
  weekStart, today, cards, recipes = [], ingredients = [], products = [], events = [], planIdx = new Map(), cooklog = [], freezer = [], seed = 0,
  diet = null, shopDate = addDays(weekStart, -1), nextShop = addDays(weekStart, 6),
}) {
  const productsById = new Map(products.map((p) => [String(p.id), p]));
  // Запаси на день закупів (для тижня, що вже йде, — на сьогодні) — уже без страв плану, які ще приготуємо
  // до нього; заморожене окремо.
  const at = shopDate > today ? shopDate : today;
  const planned = plannedUses(planIdx, cards, productsById, today, weekStart > today ? addDays(weekStart, -1) : at, cooklog);
  const stock = stockState(products, events, at, {
    cooklog, freezer, inRecipes: inRecipesOf(recipes, ingredients), planned: weekStart > today ? planned.filter((u) => u.date <= at) : [],
  });
  // Закупи в суботу: недільні страви ще попереду й беруть продукти з цих закупів.
  const before = new Map();
  for (const u of planned) {
    if (u.date <= at || u.date >= weekStart) continue;
    for (const [pid, grams] of u.uses) before.set(pid, [...(before.get(pid) || []), { date: u.date, grams }]);
  }
  return makeContext({
    weekStart, today, dishes: cards, recipes, products, ...homeStock(stock), bought: lastBought(events), cooklog, plan: planIdx, seed,
    shopDate, nextShop, before, portionsOf: portionsFor(cards, productsById, diet, today),
  });
}

/**
 * Заміни для страви слоту: [{ key, score, missing: [productId] }]. До закупів тижня все ще можна купити, тож missing
 * порожній. Після них спершу йдуть страви, для яких до цього дня все буде вдома (решта страв плану своє вже взяла,
 * відкриті пачки дожили), а в інших missing каже, що перевірити чи докупити.
 */
export function swapOptions(plan, slotId, ctx, { today, cards, recipes = [], ingredients = [], products = [], events = [], planIdx = new Map(), cooklog = [], freezer = [] }, n = 3) {
  const date = slotId.split('/')[0];
  const all = alternatives(plan, slotId, ctx, Infinity);
  if (today <= ctx.shopDate || date > ctx.nextShop) return all.slice(0, n).map((a) => ({ ...a, missing: [] }));
  const byId = new Map(products.map((p) => [String(p.id), p])); const byKey = new Map(cards.map((c) => [c.key, c]));
  const usesOf = (key, portion) => dishUses(byKey.get(key)?.ingredients || [], portion ?? 1, byId);
  const portions = ctx.portionsOf?.(plan);
  const others = plannedUses(planIdx, cards, byId, today, addDays(ctx.weekStart, -1), cooklog);
  for (const s of ctx.slots) {
    if (s.id === slotId || !plan[s.id] || s.date < today || ctx.gone(s, plan[s.id])) continue;
    others.push({ id: s.id, date: s.date, uses: usesOf(plan[s.id], portions?.get(s.id)) });
  }
  const state = stockState(products, events, date, { cooklog, freezer, inRecipes: inRecipesOf(recipes, ingredients), planned: others.filter((u) => u.date <= date) });
  const later = new Map();
  for (const u of others) if (u.date > date && u.date < ctx.nextShop) for (const [pid, g] of u.uses) later.set(pid, (later.get(pid) || 0) + g);
  const avail = availableAt(state, date, later);
  const missing = (key) => [...usesOf(key, ctx.portionsOf?.({ ...plan, [slotId]: key })?.get(slotId))]
    .filter(([pid, g]) => !(avail.get(pid)?.g >= g - 0.5)).map(([pid]) => pid);
  return all.map((a) => ({ ...a, missing: missing(a.key) }))
    .sort((a, b) => !!a.missing.length - !!b.missing.length || b.score - a.score).slice(0, n);
}

/**
 * «Скласти ще раз»: меню, інше за нинішнє (current), поки є з чого обрати. Перебирає кілька початкових чисел від seed;
 * однакове щоразу — інших дозволених страв немає. Повертає { plan, seed }.
 */
export function generateOther(ctx, opts, current, seed, tries = 6) {
  let out = null;
  for (let i = 0; i < tries; i += 1) {
    const s = seed + i;
    out = { ...generateWeek({ ...ctx, jitter: makeContext({ weekStart: ctx.weekStart, seed: s }).jitter }, opts), seed: s };
    if (Object.keys(out.plan).some((id) => out.plan[id] !== current[id])) break;
  }
  return out;
}

const setting = (rows, id, def) => str((rows.settings || []).find((x) => str(x.id) === id)?.value) || def;

/**
 * Скласти й підтвердити меню наступного тижня, як планшет.
 * rows — те, що повертає pullRecipes (вкладки таблиці). today — 'YYYY-MM-DD' за Кіпром.
 * hour — година за Кіпром (для планового часу 9:00).
 * force — не дивитися на перемикач «Складати меню автоматично» й на день.
 * Дата закупів — з рядків settings, спільна з Коморою; shopDate, nextShop — інша (для симуляцій).
 * Повертає { week, skip } (причина, чому нічого не робимо) або { week, plan, mealPlan, buyRequests, cards }.
 */
export function autoWeek(rows, today, { seed, force = false, hour, now = new Date().toISOString(), ...dates } = {}) {
  const shop = shopOf(rows.settings);
  const products = rows.products || [];
  // Як у Печі: упевнені зв'язки продуктів страв з товарами Комори, яких ще немає в таблиці.
  const ingredients = applyLinks(rows.ingredients || [], planLinks(rows.ingredients || [], products).auto);
  const view = { ...rows, ingredients };
  const cards = buildLibrary(view);
  const planIdx = planIndex(rows.mealPlan || []);
  const hasPlan = (w) => !!weekFromIndex(planIdx, w, cards);
  const week = menuWeek(today, shop, hasPlan);
  if (!force && setting(rows, 'generatorMode', 'manual') !== 'auto') return { week, skip: 'вимкнено «Складати меню автоматично»' };

  if (!force && !menuDue(week, today, shop, hour)) return { week, skip: 'ще не час: меню складається за день до закупів, найпізніше в суботу' };
  const { shopDate, nextShop } = { ...shopDates(week, shop), ...dates };

  if (hasPlan(week)) return { week, skip: 'план на цей тиждень уже є' };

  // Порції під ціль Безміна (етап 7), якщо не вимкнено.
  const diet = setting(rows, 'portionsMode', 'goal') !== 'off' ? dietOf(rows) : null;
  const ctx = weekContext({
    weekStart: week, today, cards, recipes: view.recipes || [], ingredients, products, events: rows.events || [],
    planIdx, cooklog: rows.cooklog || [], freezer: rows.freezer || [], seed: seed ?? weekSeed(week), diet, shopDate, nextShop,
  });
  const { plan } = generateWeek(ctx);
  if (!Object.keys(plan).length) return { week, skip: 'генератор не знайшов страв' };

  const portions = ctx.portionsOf?.(plan) ?? new Map();
  const mealPlan = rowsOf(week, plan, {}, cards).map((r) => ({ ...r, portion: String(portions.get(r.id) ?? 1), updatedAt: now }));
  const buyRequests = requestsOf(week, plan, { ...ctx, portions }, { old: rows.buyRequests || [], now });
  return { week, plan, mealPlan, buyRequests, cards, portions, ctx: { ...ctx, portions } };
}
