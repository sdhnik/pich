// План тижня (вкладка mealPlan) і чернетка генератора: перетворення між рядками таблиці,
// слотами генератора й картками страв. Чисті функції.

import { addDays, daysBetween, localDate, mondayOf } from './dates.js';
import { dishUses, storeNumber } from 'hospoda-core/portions';
import { weekSlots, fits, planProducts } from './generator.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const bool = (v) => ['true', '1', 'так'].includes(str(v).toLowerCase());

export const SLOT_TITLE = { breakfast: 'Сніданок', lunchbox: 'Ланч-бокс', weekend: 'Обід' };
/** Назва слоту для екрана. У вихідні обидві страви з розділу «Вихідні»: сніданок і обід. */
export const slotTitle = (s) => (s.weekend ? (s.slot === 'breakfast' ? 'Сніданок' : 'Обід') : SLOT_TITLE[s.slot]);

export { mondayOf };

const MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
/** «14–20 грудня» / «28 грудня – 3 січня». */
export function weekLabel(weekStart) {
  const end = addDays(weekStart, 6);
  const [, m1, d1] = weekStart.split('-').map(Number);
  const [, m2, d2] = end.split('-').map(Number);
  return m1 === m2 ? `${d1}–${d2} ${MONTHS[m2 - 1]}` : `${d1} ${MONTHS[m1 - 1]} – ${d2} ${MONTHS[m2 - 1]}`;
}

/** Ключ картки страви за recipeId (страва без заготовок: етап порожній). */
export const keyOf = (recipeId, cards) => {
  const own = cards.find((c) => c.recipeId === recipeId && c.stages.length <= 1);
  return own ? own.key : `${recipeId}/`;
};

/** Рядки mealPlan (+ ще не відправлені) → Map slotId → { recipeId, locked, status, date, slot }. */
export function planIndex(rows = [], pending = []) {
  const out = new Map();
  for (const r of [...rows, ...pending]) {
    const id = str(r.id) || `${str(r.date)}/${str(r.slot)}`;
    if (!str(r.date) || !str(r.slot)) continue;
    out.set(id, { id, date: str(r.date), slot: str(r.slot), recipeId: str(r.recipeId), locked: bool(r.locked), status: str(r.status) || 'planned', portion: str(r.portion) });
  }
  return out;
}

/** Менше — звичайна затримка мережі, а не робота без зв'язку. */
const LATE_MS = 2 * 60000;

/** Тижні, меню яких чекає в черзі довше за LATE_MS (підтверджене без зв'язку). ops — записи черги. */
export function latePlanWeeks(ops, now) {
  return [...new Set(ops.filter((o) => o.kind === 'plan' && now - Date.parse(o.data.updatedAt) > LATE_MS)
    .map((o) => mondayOf(o.data.date || o.data.id.slice(0, 10))))];
}

/** Підтверджений план тижня: { plan: { slotId: key }, locked: { slotId: true } } або null, якщо рядків немає. */
export function weekFromIndex(index, weekStart, cards) {
  const plan = {}; const locked = {};
  let any = false;
  for (const s of weekSlots(weekStart)) {
    const r = index.get(s.id);
    if (!r || !r.recipeId || r.status === 'dropped') continue;
    any = true;
    plan[s.id] = keyOf(r.recipeId, cards);
    if (r.locked) locked[s.id] = true;
  }
  return any ? { plan, locked } : null;
}

/** Рядки для запису в mealPlan: усі слоти тижня з планом. portions — Map slotId → множник порції (етап 7). */
export function rowsOf(weekStart, plan, locked = {}, cards = [], portions = null) {
  const byKey = new Map(cards.map((c) => [c.key, c]));
  return weekSlots(weekStart).filter((s) => plan[s.id]).map((s) => ({
    id: s.id, date: s.date, slot: s.slot,
    recipeId: byKey.get(plan[s.id])?.recipeId ?? plan[s.id].split('/')[0],
    portion: String(portions?.get(s.id) ?? 1), status: 'planned', locked: locked[s.id] ? 'true' : '',
  }));
}

/**
 * Страви на сьогодні з плану: картки в порядку слотів, або null — на сьогодні плану немає
 * (тоді головний екран бере страви з поля «дні», як раніше).
 */
export function planToday(index, today, cards) {
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const out = [];
  for (const slot of ['breakfast', 'lunchbox', 'weekend']) {
    const r = index.get(`${today}/${slot}`);
    if (!r || !r.recipeId || r.status === 'dropped') continue;
    const card = byKey.get(keyOf(r.recipeId, cards));
    if (card) out.push(card);
  }
  return out.length ? out : null;
}

/** Слоти, які вже не міняються: дні до сьогодні (сьогоднішні теж — їх уже могли почати готувати). */
export const pastSlots = (weekStart, today) => weekSlots(weekStart).filter((s) => daysBetween(today, s.date) <= 0).map((s) => s.id);

/** Остання покупка кожного товару за журналом Комори: Map productId → дата. */
export function lastBought(events = []) {
  const undone = new Set(events.filter((e) => e.type === 'undone').map((e) => str(e.value)));
  const out = new Map();
  for (const e of events) {
    if (e.type !== 'bought' || undone.has(str(e.id))) continue;
    const pid = str(e.productId); const d = str(e.date);
    if (pid && d && (!out.has(pid) || out.get(pid) < d)) out.set(pid, d);
  }
  return out;
}

/**
 * Тиждень за звичними днями страв (поле «дні»), як його показував екран до генератора:
 * { slotId: key } або null, якщо в цьому тижні жодна страва не стоїть на своєму дні.
 * Страва йде в слот свого розділу; зайві страви одного розділу в той самий день пропускаються.
 */
export function daysWeek(weekStart, cards) {
  const plan = {};
  for (const s of weekSlots(weekStart)) {
    const wd = new Date(`${s.date}T12:00:00Z`).getUTCDay();
    const c = cards.find((x) => fits(x, s) && x.stages.length <= 1 && (x.days || []).includes(wd));
    if (c) plan[s.id] = c.key;
  }
  return Object.keys(plan).length ? plan : null;
}

/**
 * «За звичними днями» (10 грудня): у кожен слот — страва, що найчастіше стояла в цей день тижня й цей слот
 * у минулих планах (mealPlan до weekStart, без dropped); при рівності — та, що була пізніше.
 * Слот без історії бере страву з поля «дні» (як daysWeek). { slotId: key } або null.
 */
export function habitWeek(weekStart, index, cards) {
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const stats = new Map(); // `${weekday}/${slot}` → Map recipeId → { n, last }
  for (const r of index.values()) {
    if (!r.recipeId || r.status === 'dropped' || r.date >= weekStart) continue;
    const k = `${new Date(`${r.date}T12:00:00Z`).getUTCDay()}/${r.slot}`;
    if (!stats.has(k)) stats.set(k, new Map());
    const m = stats.get(k); const cur = m.get(r.recipeId) || { n: 0, last: '' };
    m.set(r.recipeId, { n: cur.n + 1, last: r.date > cur.last ? r.date : cur.last });
  }
  const days = daysWeek(weekStart, cards) || {};
  const plan = {};
  for (const s of weekSlots(weekStart)) {
    const m = stats.get(`${new Date(`${s.date}T12:00:00Z`).getUTCDay()}/${s.slot}`);
    const best = m && [...m.entries()]
      .map(([recipeId, v]) => ({ key: keyOf(recipeId, cards), ...v }))
      .filter((x) => byKey.has(x.key) && fits(byKey.get(x.key), s))
      .sort((a, b) => b.n - a.n || (b.last > a.last ? 1 : b.last < a.last ? -1 : 0))[0];
    if (best) plan[s.id] = best.key;
    else if (days[s.id]) plan[s.id] = days[s.id];
  }
  return Object.keys(plan).length ? plan : null;
}

/**
 * Запити на покупку (вкладка buyRequests) під план тижня: скільки кожного товару треба докупити
 * до того, що вже вдома, в одиницях Комори (без округлення: цілі упаковки й марку обирає Комора).
 * Минулі слоти (skip) не рахуються. Товари, яких у новому плані вже не треба, отримують status dropped.
 * old — наявні рядки buyRequests. Повертає рядки для upsert.
 */
export function requestsOf(weekStart, plan, ctx, { skip = [], old = [], now = new Date().toISOString(), keepSince = false } = {}) {
  const future = Object.fromEntries(Object.entries(plan).filter(([id]) => !skip.includes(id)));
  const out = [];
  const seen = new Set();
  for (const [pid, r] of planProducts(future, ctx)) {
    const p = ctx.products.get(pid);
    // Не порахували (немає ваги штуки чи грамів) — рядка немає: Комора купує такий товар за звичним споживанням.
    if (!p?.perUnit || r.unknown) continue;
    // Відкрита упаковка до наступної страви може не дожити: грамів вистачило б на одну, а потрібно дві.
    // Комора округлює qty до цілих упаковок сама, тож у такому разі просимо стільки, скільки їх справді треба.
    const packs = Math.ceil(r.fromBuyG / p.packG - 1e-6) < r.packs;
    const qty = Number(storeNumber(packs ? r.packs * p.packSize : Math.max(0, r.fromBuyG) / p.perUnit));
    seen.add(pid);
    // need — уся потреба цього тижня: Комора порівнює її зі своїм живим запасом (товари довгого зберігання).
    // Страви між закупами й понеділком (beforeG) — потреба минулого тижня: у need їх немає, у qty — те, чого їм бракує.
    const need = Number(storeNumber((r.need - r.beforeG) / p.perUnit));
    // qty 0 (reason stock) — вистачає того, що вдома: Комора не купує, але знає, що товар пораховано.
    const prev = old.find((x) => str(x.id) === `${weekStart}/${pid}`);
    // Той самий запит без змін зберігає дату створення: покупка до неї вже не рахується виконанням (ревю, п. 6).
    const same = prev && str(prev.status) !== 'dropped' && Math.abs(Number(str(prev.qty).replace(',', '.')) - qty) < 0.0051 && str(prev.createdAt);
    // keepSince — змінилася лише дата закупів: куплене раніше так само виконує запит, вдруге його не просимо.
    const createdAt = same || (keepSince && prev && str(prev.status) !== 'dropped' && str(prev.createdAt)) ? str(prev.createdAt) : now;
    // Статус наявного запиту — Комори («Не було в магазині» / «Повернути»): Піч його не пише, тож позначка,
    // зроблена в Коморі, поки Піч перераховувала закупи, не губиться. Новий рядок і повернений зі dropped — open.
    const row = { id: `${weekStart}/${pid}`, productId: pid, qty: storeNumber(qty), need: storeNumber(need), reason: qty > 0 ? 'plan' : 'stock', forWeek: weekStart, createdAt, updatedAt: now };
    if (!prev || str(prev.status) === 'dropped') row.status = 'open';
    out.push(row);
  }
  for (const r of old) {
    if (str(r.forWeek) !== weekStart || ['dropped', 'missing'].includes(str(r.status)) || seen.has(str(r.productId))) continue;
    out.push({ ...r, id: str(r.id), status: 'dropped', updatedAt: now });
  }
  return out;
}

/**
 * Страви плану, що ще не приготовані, від сьогодні до дати to (день закупів — включно, якщо він пізніше за сьогодні):
 * [{ date, recipeId, uses: Map productId → грами з порцією }]. Залишок на день закупів рахується вже без них.
 * Страва вважається приготованою, якщо в журналі є той самий recipeId того ж дня.
 */
export function plannedUses(index, cards, productsById, today, to, cooklog = []) {
  if (to < today) return [];
  const cooked = new Set(cooklog.map((r) => `${localDate(r.at)}/${str(r.recipeId)}`));
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const out = [];
  for (const r of index.values()) {
    if (!r.recipeId || r.status === 'dropped' || r.date < today || r.date > to) continue;
    if (cooked.has(`${r.date}/${r.recipeId}`)) continue;
    const card = byKey.get(keyOf(r.recipeId, cards));
    if (!card) continue;
    const p = Number(String(r.portion || '').replace(',', '.'));
    out.push({ id: r.id, date: r.date, slot: r.slot, key: card.key, portion: p > 0 ? p : 1, recipeId: r.recipeId, uses: dishUses(card.ingredients, p > 0 ? p : 1, productsById) });
  }
  const SLOT_ORDER = { breakfast: 0, lunchbox: 1, weekend: 1 };
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (SLOT_ORDER[a.slot] ?? 2) - (SLOT_ORDER[b.slot] ?? 2)));
}

const DAY_SHORT = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
/** «нд, 3.01». */
export const dayLabel = (iso) => `${DAY_SHORT[new Date(`${iso}T12:00:00Z`).getUTCDay()]}, ${Number(iso.slice(8, 10))}.${iso.slice(5, 7)}`;

/**
 * Страви плану, до яких не доживе продукт із цих закупів (planSummary.short), за днями:
 * [{ slotId, date, dish, products: [{ name, until }] }]. Меню від цього не міняється — лише показуємо й пропонуємо заміну.
 */
export function planRisks(plan, summary, cards) {
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const bySlot = new Map();
  for (const x of summary?.short || []) {
    for (const id of x.slots) {
      if (!byKey.has(plan[id])) continue;
      if (!bySlot.has(id)) bySlot.set(id, { slotId: id, date: id.split('/')[0], dish: byKey.get(plan[id]).name, products: [] });
      bySlot.get(id).products.push({ name: x.name, until: x.until });
    }
  }
  return [...bySlot.values()].sort((a, b) => (a.slotId < b.slotId ? -1 : 1));
}

/** Причина словами: «Огірки: куплене 26.12 придатне до 2.01». */
export const riskWhy = (risk, shopDate) => risk.products
  .map((x) => `${x.name}: куплене ${dayLabel(shopDate).slice(4)} ${x.until ? `придатне до ${dayLabel(x.until).slice(4)}` : 'не доживе'}`).join('; ');

/** «Салат» (нд, 3.01) — Огірки: куплене 26.12 придатне до 2.01. */
export const riskText = (risk, shopDate) => `«${risk.dish}» (${dayLabel(risk.date)}) — ${riskWhy(risk, shopDate)}.`;
