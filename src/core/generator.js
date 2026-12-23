// Генератор меню на тиждень (етап 6). Без сервера й AI: чисті функції, що працюють у браузері планшета.
//
// Тиждень — з понеділка по неділю, закупи в неділю перед ним (день 0). Слоти:
// пн–пт — сніданок і ланч-бокс, сб–нд — сніданок і обід вихідних (з розділу «Вихідні», див. fits).
//
// 1. Кандидати слоту: страви його розділу. Закріплені (locked) не міняються.
// 2. Жорсткі фільтри: не частіше за minDaysBetween (з журналом готування), одна родина (family)
//    раз на тиждень, страва не стоїть на дні, коли її швидкопсувний продукт уже зіпсувався.
// 3. Бали: оцінка страви, звичний день (поле «дні»), доїдання запасів; великий штраф за залишок
//    упаковки, що зіпсується (допуск 10% упаковки); заморожений залишок (freezable) — малий штраф.
//    Ротація між тижнями (rotation.js): страви сусіднього тижня — лише коли іншої немає, далі штраф згасає.
// 4. Жадібно слот за слотом; порожній слот заповнюється перестановкою вже вибраних страв; потім проходи заміни й обміну днів, поки сума балів росте.
//
// Продукти рахуються в грамах: товар Комори (unit g/kg/ml/l/pcs, packSize, gramsPerPiece) → грами.

import { ingredientGrams } from './nutrition.js';
import { scaleDish } from './portions.js';
import { addDays, daysBetween, weekday } from './dates.js';
import { ROTATION, dishHistory, rotationScore } from './rotation.js';

export { addDays, daysBetween };

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => { const s = str(v).replace(',', '.'); if (!s) return undefined; const n = Number(s); return Number.isFinite(n) ? n : undefined; };
const bool = (v) => ['true', '1', 'так'].includes(str(v).toLowerCase());

export const WEEKDAY_SLOTS = ['breakfast', 'lunchbox'];
export const WEEKEND_SLOTS = ['breakfast', 'weekend'];
/** Швидкопсувне: живе після покупки не довше за стільки днів. */
export const PERISHABLE_DAYS = 10;
/** Залишок до 10% упаковки — не штрафуємо. */
export const WASTE_TOLERANCE = 0.1;
/** Розморожене живе стільки днів. */
export const DEFROST_DAYS = 2;

export const W = {
  rating: 0.6,     // за кожен бал оцінки понад 3
  usual: 2,        // страва в свій звичний день
  stock: 3,        // доїдає те, що вже вдома (повна частка запасу товару)
  share: 0.5,      // продукт уже куплено для іншої страви тижня (раз на товар)
  similar: 6,      // дві страви тижня з майже тими самими продуктами (за схожість понад 40%)
  waste: 12,       // за повну упаковку, що зіпсується
  freeze: 1.5,     // за упаковку, що піде в морозилку
  frozen: 1,       // м'ясо чи рибу на кінець тижня треба заморозити після закупів
  spoiled: 40,     // страва після того, як продукт зіпсувався (жорсткий фільтр, на випадок закріплених)
  jitter: 2.5,     // різноманітність між запусками («Скласти ще раз»)
  thaw: 6,         // доїдає заморожений залишок (повна частка; понад 3 тижні в морозилці — удвічі більше)
  thawEarly: 2,    // і чим раніше в тижні, тим краще (понеділок — повний бал)
  missing: 30,     // товар, якого не було в магазині, довелося б купувати (перебудова після закупів)
  extra: 4,        // після закупів: за кожен товар, який довелося б докупити
};

/** Понеділок тижня, що настає після дати (неділя → наступний день; понеділок → через тиждень). */
export function nextWeekStart(today) {
  const wd = weekday(today); // 0 = неділя
  return addDays(today, wd === 0 ? 1 : 8 - wd);
}

/** Слоти тижня: [{ id: '2026-12-14/breakfast', date, day: 1..7, slot }]. day — днів від закупів. */
export function weekSlots(weekStart) {
  const out = [];
  for (let i = 0; i < 7; i += 1) {
    const date = addDays(weekStart, i);
    for (const slot of i < 5 ? WEEKDAY_SLOTS : WEEKEND_SLOTS) out.push({ id: `${date}/${slot}`, date, day: i + 1, slot, ...(i >= 5 ? { weekend: true } : {}) });
  }
  return out;
}

/**
 * Чи підходить страва слоту. Будні: розділ страви = слот. Вихідні (вирішено 7 грудня): на сніданок —
 * страви розділу «Вихідні» зі слотом «сніданок», на обід — зі слотом «обід» («обидва» й порожнє — куди завгодно).
 */
export function fits(dish, slot) {
  if (!slot.weekend) return dish.category === slot.slot;
  if (dish.category !== 'weekend') return false;
  const s = dish.slot || 'both';
  return s === 'both' || (slot.slot === 'breakfast' ? s === 'breakfast' : s === 'lunch');
}

// ——— Товари й грами ———

const UNIT_GRAMS = { g: 1, kg: 1000, ml: 1, l: 1000 };

/** Розмір упаковки марки codeNow (codeLabels — JSON { код: { packSize, … } }) або undefined. */
export function nowPackSize(r) {
  const code = str(r.codeNow);
  if (!code || code === '-') return undefined;
  try {
    const m = JSON.parse(str(r.codeLabels) || '{}');
    const size = num(m?.[code]?.packSize);
    return size > 0 ? size : undefined;
  } catch { return undefined; }
}

/** Рядок products → те, що потрібно генератору. */
export function parseGenProduct(r) {
  const unit = str(r.unit) || 'pcs';
  const piece = num(r.gramsPerPiece);
  const perUnit = unit === 'pcs' ? (piece > 0 ? piece : undefined) : UNIT_GRAMS[unit];
  // Упаковка марки, що зараз удома (codeNow з етикеток Комори), інакше звичайна (ревю 10 грудня).
  const packSize = nowPackSize(r) || num(r.packSize) || 1;
  const shelf = num(r.shelfLifeDays);
  const storage = str(r.storage) || 'cupboard';
  return {
    id: str(r.id), name: str(r.name), unit, perUnit, packType: str(r.packType) || 'package', storage,
    packSize, packG: perUnit ? packSize * perUnit : undefined,
    shelf: storage === 'freezer' ? undefined : (shelf > 0 ? shelf : undefined),
    open: num(r.openDays) > 0 ? num(r.openDays) : undefined,
    freezable: bool(r.freezable), pantry: bool(r.pantry), archived: bool(r.archived) || bool(r.deleted),
  };
}

/** Товар на вагу купується скільки треба, без упаковок. */
const byWeight = (p) => p.packType === 'weight';

/**
 * Страва → потреба в грамах по товарах: Map<productId, grams>. Необов'язкові й без грамів — пропускаються.
 * products — Map id → рядок Комори (для ваги штуки).
 */
export function dishNeeds(dish, productRows) {
  const need = new Map();
  for (const ing of dish.ingredients || []) {
    if (!ing.productId || ing.optional) continue;
    const { grams } = ingredientGrams(ing, productRows.get(ing.productId));
    if (!(grams > 0)) continue;
    need.set(ing.productId, (need.get(ing.productId) || 0) + grams);
  }
  return need;
}

// ——— Залишки й закупи ———

/**
 * Один товар за тиждень: uses — [{ day, grams }] (day 1..7 від закупів).
 * home — грами вдома в день закупів, homeExp — день (від закупів), до якого вони придатні
 * (термін від дня покупки в Коморі; Infinity — не псується).
 * Пачки: спершу домашні, потім куплені. Закрита пачка живе до свого терміну, відкрита — ще openDays
 * від першої страви, що її бере. Що не доїдено вчасно — зайве (або в морозилку, якщо freezable).
 * Повертає { packs, buyG, wasteG, freezeG, spoiledUses, leftG, need }.
 */
export function simulateProduct(p, uses, home = 0, homeExp = Infinity, frozenG = 0) {
  const sorted = [...uses].sort((a, b) => a.day - b.day);
  const need = sorted.reduce((s, u) => s + u.grams, 0);
  // thawG — скільки взято з морозилки, thawDay — першого дня; frozenLeftG — лишилось у морозилці.
  const res = { packs: 0, buyG: 0, wasteG: 0, freezeG: 0, spoiledUses: 0, frozenUses: 0, leftG: 0, need, fromBuyG: 0, thawG: 0, thawDay: null, frozenLeftG: 0 };
  if (!p?.packG) return { ...res, unknown: true };
  const shelfEnd = p.shelf ?? Infinity;
  if (byWeight(p)) {
    let homeLeft = home;
    let frozenLeft = frozenG;
    for (const u of sorted) {
      const fresh = u.day <= homeExp ? Math.min(homeLeft, u.grams) : 0;
      homeLeft -= fresh;
      const thaw = Math.min(frozenLeft, u.grams - fresh);
      if (thaw > 0) { frozenLeft -= thaw; res.thawG += thaw; if (res.thawDay === null) res.thawDay = u.day; }
      const got = fresh + thaw;
      if (u.grams > got) { res.buyG += u.grams - got; res.fromBuyG += u.grams - got; if (u.day > shelfEnd) res.spoiledUses += 1; }
    }
    res.frozenLeftG = frozenLeft;
    if (homeLeft > 0 && homeExp < 9) res.wasteG += homeLeft; else res.leftG = homeLeft;
    return res;
  }
  // Домашні пачки: цілі по packG і, можливо, неповна (її беремо першою).
  const lots = [];
  let rest = home;
  while (rest > 1e-6) { const g = Math.min(p.packG, rest - Math.floor((rest - 1e-6) / p.packG) * p.packG); lots.push({ g, exp: homeExp, opened: false }); rest -= g; }
  // Заморожений залишок: після свіжого домашнього, раніше за куплене; розморожений живе DEFROST_DAYS.
  if (frozenG > 1e-6) lots.push({ g: frozenG, exp: Infinity, opened: false, frozen: true, fromFreezer: true });
  // Залишок, що псується: зайве, а якщо можна заморозити — у морозилку, і далі він придатний.
  const drop = (lot, end = false) => {
    if (lot.g <= 0) return;
    if (!p.freezable || (lot.frozen && lot.opened)) { res.wasteG += lot.g; lot.g = 0; return; } // розморожене вдруге не морозимо
    if (end) { res.freezeG += lot.g; lot.g = 0; return; }
    Object.assign(lot, { opened: false, exp: Infinity, frozen: true });
  };
  const expiresOf = (lot) => (lot.opened ? lot.openExp : lot.exp);
  for (const u of sorted) {
    let g = u.grams;
    while (g > 1e-6) {
      for (const lot of lots) if (lot.g > 0 && expiresOf(lot) < u.day) drop(lot);
      let lot = lots.find((x) => x.g > 0 && x.opened) || lots.find((x) => x.g > 0);
      if (!lot) {
        res.packs += 1;
        // Не доживе до цього дня: можна заморозити одразу після закупів (м'ясо, риба, хліб) — інакше порушення.
        const frozen = u.day > shelfEnd && p.freezable;
        if (u.day > shelfEnd) { if (frozen) res.frozenUses += 1; else res.spoiledUses += 1; }
        lot = { g: p.packG, exp: frozen ? Infinity : shelfEnd, opened: false, frozen, bought: true };
        lots.push(lot);
      }
      if (!lot.opened) {
        lot.opened = true;
        // розморожене живе 2 дні (або менше, якщо такий термін товару)
        const life = lot.frozen ? Math.min(DEFROST_DAYS, p.shelf ?? DEFROST_DAYS) : p.open;
        lot.openExp = Math.min(lot.exp, life ? u.day + life - 1 : Infinity);
      }
      const take = Math.min(lot.g, g); lot.g -= take; g -= take;
      if (lot.bought) res.fromBuyG += take;
      if (lot.fromFreezer) { res.thawG += take; if (res.thawDay === null) res.thawDay = u.day; }
    }
  }
  // Після неділі: що не доживе до вівторка наступного тижня — зайве.
  for (const lot of lots) {
    if (lot.g <= 0) continue;
    if (lot.fromFreezer && !lot.opened) res.frozenLeftG += lot.g; // і далі лежить у морозилці
    else if (lot.frozen && !lot.opened) res.freezeG += lot.g;
    else if (expiresOf(lot) < 9) drop(lot, true); else res.leftG += lot.g;
  }
  res.buyG = res.packs * p.packG;
  return res;
}

// ——— Оцінка плану ———

/** Потреба страви з порцією p (етап 7: ctx.portions — Map slotId → множник під ціль Безміна). */
function needsAt(key, p, ctx) {
  if (!(p > 0) || p === 1 || !ctx.productRows) return ctx.needs.get(key);
  const k = `${key}@${p}`;
  ctx.scaled ||= new Map();
  if (!ctx.scaled.has(k)) ctx.scaled.set(k, dishNeeds(scaleDish(ctx.dishes.get(key), p), ctx.productRows));
  return ctx.scaled.get(k);
}

function usesOf(plan, ctx) {
  const uses = new Map(); // productId → [{ day, grams }]
  for (const s of ctx.slots) {
    const key = plan[s.id];
    if (!key) continue;
    for (const [pid, g] of needsAt(key, ctx.portions?.get(s.id), ctx) || []) {
      if (!uses.has(pid)) uses.set(pid, []);
      uses.get(pid).push({ day: s.day, grams: g });
    }
  }
  return uses;
}

/** Підсумок плану по товарах: Map<productId, simulateProduct>. */
export function planProducts(plan, ctx) {
  const out = new Map();
  for (const [pid, uses] of usesOf(plan, ctx)) {
    out.set(pid, simulateProduct(ctx.products.get(pid), uses, ctx.home.get(pid) || 0, ctx.homeExp.get(pid) ?? Infinity, ctx.frozen?.get(pid)?.g || 0));
  }
  return out;
}

function dishScore(key, slot, ctx) {
  const d = ctx.dishes.get(key);
  const meta = ctx.meta.get(d.recipeId) || {};
  let s = 0;
  if (meta.rating) s += W.rating * (meta.rating - 3);
  if ((d.days || []).includes(weekday(slot.date))) s += W.usual;
  s += rotationScore(d.recipeId, ctx);
  s += ctx.jitter(key);
  return s;
}

/** Сума балів плану. Вищий — кращий. */
export function planScore(plan, ctx) {
  let s = 0;
  const keys = [];
  for (const slot of ctx.slots) if (plan[slot.id]) { s += dishScore(plan[slot.id], slot, ctx); keys.push(plan[slot.id]); }
  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) s -= W.similar * Math.max(0, similarity(keys[i], keys[j], ctx) - 0.4);
  }
  for (const [pid, r] of planProducts(plan, ctx)) {
    const p = ctx.products.get(pid);
    if (!p?.packG) continue;
    const home = ctx.home.get(pid) || 0;
    if (home > 0) s += W.stock * Math.min(1, Math.min(r.need, home) / home);
    // Заморожене — у план першим: що довше лежить і що раніше в тижні, то більший бал.
    const fz = ctx.frozen?.get(pid);
    if (fz?.g > 0 && r.thawG > 0) {
      const used = Math.min(1, r.thawG / fz.g);
      s += W.thaw * (fz.days >= 21 ? 2 : 1) * used + W.thawEarly * used * Math.max(0, 7 - (r.thawDay ?? 7)) / 6;
    }
    if (r.packs > 0 && r.need - home > 0 && usesCount(pid, plan, ctx) > 1) s += W.share;
    const waste = r.wasteG / p.packG;
    if (waste > WASTE_TOLERANCE) s -= W.waste * waste;
    if (r.freezeG / p.packG > WASTE_TOLERANCE) s -= W.freeze * (r.freezeG / p.packG);
    s -= (W.spoiled + ROTATION.spoiledFirst) * r.spoiledUses + W.frozen * r.frozenUses;
    // Після закупів (перебудова): чого не було — не купиш, а будь-яка докупівля — зайвий похід.
    if (r.fromBuyG > 1e-6) s -= ctx.noBuy?.has(pid) ? W.missing : ctx.afterShop ? W.extra : 0;
  }
  return s;
}

/** Схожість двох страв за продуктами (частка спільних), 0..1. */
function similarity(a, b, ctx) {
  const A = ctx.needs.get(a); const B = ctx.needs.get(b);
  if (!A?.size || !B?.size) return 0;
  let common = 0;
  for (const pid of A.keys()) if (B.has(pid)) common += 1;
  return common / (A.size + B.size - common);
}

function usesCount(pid, plan, ctx) {
  let n = 0;
  for (const slot of ctx.slots) if (plan[slot.id] && ctx.needs.get(plan[slot.id])?.has(pid)) n += 1;
  return n;
}

// ——— Жорсткі фільтри ———

/** Чи може страва стояти в слоті сама по собі, без огляду на решту тижня: розділ, інтервал від готувань, свіжість. */
function fitsAlone(key, slot, ctx) {
  const d = ctx.dishes.get(key);
  if (!fits(d, slot)) return false;
  const gap = ctx.meta.get(d.recipeId)?.minDaysBetween || 0;
  // Інтервал до кожного готування: і того, що вже було, і запланованого, але ще не приготованого.
  if (gap && (ctx.history.cookDates.get(d.recipeId) || []).some((date) => Math.abs(daysBetween(date, slot.date)) < gap)) return false;
  // Швидкопсувне, якого вдома немає, не доживе до цього дня.
  for (const [pid] of ctx.needs.get(key) || []) {
    const p = ctx.products.get(pid);
    const freshAtHome = ctx.home.get(pid) > 0 && slot.day <= (ctx.homeExp.get(pid) ?? Infinity);
    if (p?.shelf && p.shelf <= PERISHABLE_DAYS && slot.day > p.shelf && !freshAtHome && !p.freezable) return false;
  }
  return true;
}

/** Слоти плану, з якими страва в цьому слоті не вживається: та сама страва зачасто або та сама родина. */
function clashes(key, slot, plan, ctx) {
  const { recipeId } = ctx.dishes.get(key);
  const { minDaysBetween = 0, family = '' } = ctx.meta.get(recipeId) || {};
  return ctx.slots.filter((other) => {
    if (!plan[other.id] || other.id === slot.id) return false;
    const id = ctx.dishes.get(plan[other.id]).recipeId;
    return (id === recipeId && Math.abs(daysBetween(other.date, slot.date)) < Math.max(minDaysBetween, 1))
      || (family && ctx.meta.get(id)?.family === family);
  });
}

const allowed = (key, slot, plan, ctx) => fitsAlone(key, slot, ctx) && !clashes(key, slot, plan, ctx).length;

// ——— Контекст і пошук ———

function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

/**
 * Готує все, що потрібно пошуку.
 * dishes — картки з buildLibrary (лише страви без заготовок: багатоетапні поки не плануються).
 * recipes — рядки recipes (family, minDaysBetween, rating). products — рядки Комори.
 * home — Map<productId, грами вдома на день закупів>; bought — Map<productId, дата останньої покупки>
 * (з неї рахується термін домашнього запасу). cooklog — рядки журналу (at, recipeId), разом з невідправленими.
 * plan — підтверджений план з planIndex (усі тижні), today — сьогоднішня дата: з них і журналу складається
 * історія страв (rotation.js).
 * noBuy — товари, яких не було в магазині; afterShop — закупи вже були (перебудова тижня).
 * frozen — Map<productId, { grams, since }>: заморожені залишки (не входять у home), генератор бере їх першими.
 */
export function makeContext({ weekStart, dishes = [], recipes = [], products = [], home = new Map(), bought = new Map(), cooklog = [], plan = new Map(), today = addDays(weekStart, -1), seed = 0, noBuy = new Set(), afterShop = false, frozen = new Map() }) {
  const productRows = new Map(products.map((r) => [str(r.id), r]));
  const prod = new Map(products.map((r) => [str(r.id), parseGenProduct(r)]));
  const meta = new Map(recipes.map((r) => [str(r.id), {
    family: str(r.family), minDaysBetween: num(r.minDaysBetween) || 0, rating: num(r.rating) || 0,
  }]));
  const plannable = dishes.filter((d) => (d.stages || ['']).length <= 1);
  const shopDate = addDays(weekStart, -1);
  const homeExp = new Map();
  for (const [pid, date] of bought) {
    const p = prod.get(pid);
    if (p?.shelf && date) homeExp.set(pid, daysBetween(shopDate, date) + p.shelf);
  }
  // Заморожене: Map productId → { g, days } — грами й скільки днів лежить на день закупів.
  const frozenCtx = new Map();
  for (const [pid, f] of frozen) if (f?.grams > 0) frozenCtx.set(pid, { g: f.grams, days: f.since ? daysBetween(f.since, shopDate) : 0 });
  return {
    weekStart, slots: weekSlots(weekStart), products: prod, productRows, meta, home, homeExp, noBuy, afterShop, frozen: frozenCtx,
    history: dishHistory({ weekStart, today, cooklog, plan }),
    dishes: new Map(plannable.map((d) => [d.key, d])),
    needs: new Map(plannable.map((d) => [d.key, dishNeeds(d, productRows)])),
    jitter: (key) => (seed ? ((hashStr(`${seed}:${key}`) % 1000) / 1000) * W.jitter : 0),
  };
}

const candidatesFor = (slot, ctx) => [...ctx.dishes.values()].filter((d) => fits(d, slot)).map((d) => d.key);

/**
 * Поставити страву в порожній слот, переставляючи вже вибрані: страва займає слот, а та, що їй заважає,
 * шукає собі інше місце — і так ланцюжком (як у пошуку найбільшого паросполучення). Рухаються лише слоти free.
 * ok(key, slot) — які страви можна ставити. Повертає новий план, де зайняті всі попередні слоти й цей, або null.
 */
function seat(plan, slot, ctx, free, ok, seen = new Set()) {
  const options = candidatesFor(slot, ctx)
    .filter((key) => !seen.has(`${slot.id}|${key}`) && ok(key, slot) && fitsAlone(key, slot, ctx))
    .map((key) => ({ key, out: clashes(key, slot, plan, ctx), score: dishScore(key, slot, ctx) }))
    .filter((x) => x.out.every((s) => free.has(s.id)))
    .sort((a, b) => a.out.length - b.out.length || b.score - a.score);
  for (const { key, out } of options) {
    const step = `${slot.id}|${key}`;
    if (seen.has(step)) continue;
    seen.add(step);
    let next = { ...plan, [slot.id]: key };
    for (const s of out) delete next[s.id];
    for (const s of out) {
      if (!next[s.id]) next = seat(next, s, ctx, free, ok, seen);
      if (!next) break;
    }
    if (next) return next;
  }
  return null;
}

/**
 * Порядок пріоритетів після жадібного вибору: спершу зайняти всі слоти, які можна, потім прибрати зайві повтори
 * сусіднього тижня. М'які бали тут не вирішують — їх далі покращують заміни й обміни, які слотів не звільняють.
 */
function completeWeek(start, freeSlots, ctx) {
  let plan = start;
  const free = new Set(freeSlots.map((s) => s.id));
  const repeats = (key) => ctx.history.weeksAgo.get(ctx.dishes.get(key).recipeId) === 1;
  const spoils = (key, slot) => [...planProducts({ [slot.id]: key }, ctx).values()].some((p) => p.spoiledUses);
  // Нову страву шукаємо спершу серед неповторів, потім серед повторів. Перестановка не ставить страву на день,
  // до якого її продукт не доживе: заради повного меню безпеку продуктів не порушуємо.
  const among = (base, test) => (key, slot) => (base.has(key) || test(key)) && !spoils(key, slot);
  for (const slot of freeSlots) {
    if (plan[slot.id]) continue;
    const base = new Set(Object.values(plan));
    plan = seat(plan, slot, ctx, free, among(base, (key) => !repeats(key)))
      || seat(plan, slot, ctx, free, among(base, () => true)) || plan;
  }
  // Кожна вдала спроба прибирає повтор, тож цикл скінченний.
  for (let again = true; again;) {
    again = false;
    for (const slot of freeSlots) {
      if (!plan[slot.id] || !repeats(plan[slot.id])) continue;
      const { [slot.id]: old, ...rest } = plan;
      const base = new Set(Object.values(rest));
      base.delete(old);
      const next = seat(rest, slot, ctx, free, among(base, (key) => !repeats(key)));
      if (next && planScore(next, ctx) > planScore(plan, ctx)) { plan = next; again = true; }
    }
  }
  return plan;
}

/**
 * Складає тиждень. locked — { slotId: dishKey }, ці слоти не міняються; skip — слоти, що лишаються
 * як є (минулі дні тижня).
 * Повертає { plan: { slotId: dishKey }, score }.
 */
export function generateWeek(ctx, { locked = {}, skip = [], passes = 4 } = {}) {
  let plan = { ...locked };
  const free = ctx.slots.filter((s) => !locked[s.id] && !skip.includes(s.id));
  // Жадібно: спершу слоти з найменшим вибором.
  const order = [...free].sort((a, b) => candidatesFor(a, ctx).length - candidatesFor(b, ctx).length || a.day - b.day);
  for (const slot of order) {
    let best = null; let bestScore = -Infinity;
    for (const key of candidatesFor(slot, ctx)) {
      if (!allowed(key, slot, plan, ctx)) continue;
      const sc = planScore({ ...plan, [slot.id]: key }, ctx);
      if (sc > bestScore) { bestScore = sc; best = key; }
    }
    if (best) plan[slot.id] = best;
  }
  plan = completeWeek(plan, free, ctx);
  let score = planScore(plan, ctx);
  for (let pass = 0; pass < passes; pass += 1) {
    let improved = false;
    // Заміна однієї страви.
    for (const slot of free) {
      for (const key of candidatesFor(slot, ctx)) {
        if (key === plan[slot.id]) continue;
        const trial = { ...plan, [slot.id]: key };
        if (!allowed(key, slot, trial, ctx)) continue;
        const sc = planScore(trial, ctx);
        if (sc > score + 1e-9) { Object.assign(plan, trial); score = sc; improved = true; }
      }
    }
    // Обмін днями двох страв одного слоту.
    for (let i = 0; i < free.length; i += 1) {
      for (let j = i + 1; j < free.length; j += 1) {
        const a = free[i]; const b = free[j];
        if (a.slot !== b.slot || !plan[a.id] || !plan[b.id]) continue;
        const trial = { ...plan, [a.id]: plan[b.id], [b.id]: plan[a.id] };
        if (!allowed(trial[a.id], a, trial, ctx) || !allowed(trial[b.id], b, trial, ctx)) continue;
        const sc = planScore(trial, ctx);
        if (sc > score + 1e-9) { Object.assign(plan, trial); score = sc; improved = true; }
      }
    }
    if (!improved) break;
  }
  return { plan, score };
}

/**
 * Перебудова після закупів: слоти після дня after (дата ISO), чия страва потребує товару з ctx.noBuy,
 * якого вдома не вистачає (за планом його треба було купити). → [slotId]
 */
export function slotsToRebuild(plan, ctx, after) {
  if (!ctx.noBuy?.size) return [];
  const short = [...planProducts(plan, ctx)].filter(([pid, r]) => ctx.noBuy.has(pid) && r.fromBuyG > 1e-6).map(([pid]) => pid);
  if (!short.length) return [];
  return ctx.slots.filter((s) => s.date > after && plan[s.id] && short.some((pid) => ctx.needs.get(plan[s.id])?.has(pid))).map((s) => s.id);
}

/** Замінити страви лише в слотах ids; решта тижня — як є. → { plan, changed: [slotId] } */
export function rebuildWeek(plan, ids, ctx) {
  const locked = {}; const skip = [];
  for (const s of ctx.slots) {
    if (ids.includes(s.id)) continue;
    if (plan[s.id]) locked[s.id] = plan[s.id]; else skip.push(s.id);
  }
  const next = generateWeek(ctx, { locked, skip }).plan;
  return { plan: next, changed: ids.filter((id) => next[id] !== plan[id]) };
}

/** Три найкращі заміни для слоту; решта тижня не змінюється. [{ key, score }] */
export function alternatives(plan, slotId, ctx, n = 3) {
  const slot = ctx.slots.find((s) => s.id === slotId);
  if (!slot) return [];
  const rest = { ...plan }; delete rest[slotId];
  return candidatesFor(slot, ctx)
    .filter((key) => key !== plan[slotId] && allowed(key, slot, rest, ctx))
    .map((key) => ({ key, score: planScore({ ...rest, [slotId]: key }, ctx) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
}

/**
 * Заміни для слоту лише з того, що є вдома (ok(key) — страві нічого не бракує), найкраща перша.
 * Решта тижня не змінюється. [{ key, score }]
 */
export function homeSwaps(plan, slotId, ctx, ok) {
  const slot = ctx.slots.find((s) => s.id === slotId);
  if (!slot) return [];
  const rest = { ...plan }; delete rest[slotId];
  return candidatesFor(slot, ctx)
    .filter((key) => key !== plan[slotId] && allowed(key, slot, rest, ctx) && ok(key))
    .map((key) => ({ key, score: planScore({ ...rest, [slotId]: key }, ctx) }))
    .sort((a, b) => b.score - a.score);
}

/**
 * Що купити й що лишиться: { buy: [{ productId, name, packs, grams, qty, unit }],
 * waste: [{ productId, name, grams }], freeze: [...], unknown: [{ productId, name }] }.
 * qty — в одиницях товару Комори (як packSize), округлено вгору до цілих упаковок.
 */
export function planSummary(plan, ctx) {
  const buy = []; const waste = []; const freeze = []; const unknown = [];
  for (const [pid, r] of planProducts(plan, ctx)) {
    const p = ctx.products.get(pid);
    if (!p || p.archived) continue;
    if (r.unknown) { unknown.push({ productId: pid, name: p.name, grams: Math.round(r.need) }); continue; }
    if (r.buyG > 0) {
      const qty = byWeight(p) ? Math.ceil(r.buyG / p.perUnit) : r.packs * p.packSize;
      buy.push({ productId: pid, name: p.name, packs: byWeight(p) ? 1 : r.packs, grams: Math.round(r.buyG), qty, unit: p.unit });
    }
    if (r.wasteG / p.packG > WASTE_TOLERANCE) waste.push({ productId: pid, name: p.name, grams: Math.round(r.wasteG) });
    if (r.freezeG / p.packG > WASTE_TOLERANCE) freeze.push({ productId: pid, name: p.name, grams: Math.round(r.freezeG) });
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'uk');
  return { buy: buy.sort(byName), waste: waste.sort(byName), freeze: freeze.sort(byName), unknown: unknown.sort(byName) };
}

/** Залишок товару вдома (одиниці Комори) → грами. Невідомо — 0. */
export function homeGrams(productRows = [], stockUnits = new Map()) {
  const out = new Map();
  for (const r of productRows) {
    const p = parseGenProduct(r);
    const s = stockUnits.get(p.id);
    if (p.perUnit && s > 0) out.set(p.id, s * p.perUnit);
  }
  return out;
}
