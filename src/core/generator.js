// Генератор меню на тиждень (етап 6). Без сервера й AI: чисті функції, що працюють у браузері планшета.
//
// Тиждень — з понеділка (день 1) по неділю (день 7). День закупів — параметр: неділя перед тижнем (день 0) або
// інша дата, наприклад субота (день −1); наступні закупи теж параметр: якщо вони до неділі, свіже для неділі
// купується саме тоді. Слоти:
// пн–пт — сніданок і ланч-бокс, сб–нд — сніданок і обід вихідних (з розділу «Вихідні», див. fits).
//
// 1. Кандидати слоту: страви його розділу. Закріплені (locked) не міняються.
// 2. Жорсткі фільтри: не частіше за minDaysBetween (з журналом готування), одна родина (family)
//    раз на тиждень, свіжість: на день страви має вистачати всієї кількості придатного продукту разом з іншими
//    стравами тижня. «Купую й одразу з'їдаю» (buyDays) — лише неділя, решту таких страв ставлять вручну.
// 3. Бали: оцінка страви, звичний день (поле «дні»), доїдання запасів і відкритих упаковок; великий штраф за
//    грами, що зіпсуються (допуск 10% упаковки); заморожений залишок (freezable) — малий штраф.
//    Ротація між тижнями (rotation.js): страви сусіднього тижня — лише коли іншої немає, далі штраф згасає.
// 4. Жадібно слот за слотом; порожній слот заповнюється перестановкою вже вибраних страв; потім проходи заміни й обміну днів, поки сума балів росте.
//
// Продукти рахуються в грамах: товар Комори (unit g/kg/ml/l/pcs, packSize, gramsPerPiece) → грами.

import { dishUses, ingredientGrams } from 'hospoda-core/portions';
import { NEVER, parseProduct, perGram } from 'hospoda-core/stock';
import { checkFresh } from './portions.js';
import { addDays, daysBetween, localDate, weekday } from './dates.js';
import { ROTATION, dishHistory, rotationScore } from './rotation.js';

export { addDays, daysBetween };

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => { const s = str(v).replace(',', '.'); if (!s) return undefined; const n = Number(s); return Number.isFinite(n) ? n : undefined; };
const bool = (v) => ['true', '1', 'так'].includes(str(v).toLowerCase());

export const WEEKDAY_SLOTS = ['breakfast', 'lunchbox'];
export const WEEKEND_SLOTS = ['breakfast', 'weekend'];
/** Залишок до 10% упаковки — не штрафуємо. */
export const WASTE_TOLERANCE = 0.1;
/**
 * Залишок рахується від упаковки, але не більшої за стільки грамів: інакше 200 мл з літра молока
 * «коштували» б менше, ніж 100 г печериць з лотка на 250 г.
 */
export const WASTE_PACK_G = 500;
/** До якого дня має дожити залишок, щоб не вважатися зайвим: закрите — до вівторка, відкрите — весь наступний тиждень. */
const KEEP_SEALED = 9;
const KEEP_OPENED = 14;
/** Розморожене живе стільки днів. */
export const DEFROST_DAYS = 2;

export const W = {
  rating: 0.6,     // за кожен бал оцінки понад 3
  usual: 2,        // страва в свій звичний день
  stock: 3,        // доїдає те, що вже вдома (повна частка запасу товару)
  share: 0.5,      // продукт уже куплено для іншої страви тижня (раз на товар)
  similar: 6,      // дві страви тижня з майже тими самими продуктами (за схожість понад 40%)
  waste: 10,       // за повну упаковку (не більшу за WASTE_PACK_G), що зіпсується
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
  const k = perGram(parseProduct(r));
  const perUnit = k ? Number((1 / k).toFixed(6)) : undefined; // грамів в одиниці Комори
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

// ——— Залишки й закупи ———

/** Партія вдома: порядок, як у ядрі, — почате, невідоме (loose), закрите; далі за терміном. */
const begun = (l) => (l.opened || l.touched ? 0 : l.loose ? 1 : 2);
const homeOrder = (a, b) => begun(a) - begun(b) || a.exp - b.exp;

/**
 * Один товар за тиждень: uses — [{ day, grams }] (дні weekSlots; день 0 — неділя перед тижнем).
 * lots — партії вдома на день закупів: [{ g, exp, opened, touched, loose }], exp — останній придатний день (для відкритої —
 * уже з терміном після відкриття); frozenG — у морозилці. shopDay — день закупів; topDay — день наступних закупів,
 * якщо страви після нього мають брати куплене вже тоді (null — не можна).
 * Куплена упаковка живе shelf днів від закупів, відкрита — open днів від першої страви. Що не доїдено вчасно —
 * зайве (або в морозилку, якщо freezable).
 * Повертає { packs, buyG, wasteG, freezeG, spoiledUses, spoiledDays, leftG, need, beforeG, fromBuyG, topG, thawG, … }.
 */
export function simulateProduct(p, uses, { lots: atHome = [], frozenG = 0, shopDay = 0, topDay = null } = {}) {
  const sorted = [...uses].sort((a, b) => a.day - b.day);
  const total = (list) => list.reduce((s, u) => s + u.grams, 0);
  // beforeG — страви до понеділка (закупи в суботу); topG — що купити вже на наступних закупах;
  // thawG — скільки взято з морозилки, thawDay — першого дня; frozenLeftG — лишилось у морозилці.
  const res = {
    packs: 0, buyG: 0, wasteG: 0, freezeG: 0, spoiledUses: 0, spoiledDays: [], frozenUses: 0, leftG: 0, need: total(sorted), beforeG: total(sorted.filter((u) => u.day < 1)),
    fromBuyG: 0, topG: 0, thawG: 0, thawDay: null, frozenLeftG: 0,
  };
  const shelf = p?.shelf ?? Infinity;
  const fromTop = (u) => topDay !== null && u.day > topDay;
  // Не доживе до цього дня: якщо не можна заморозити — порушення.
  const boughtFor = (u) => (fromTop(u) ? topDay : shopDay) + shelf >= u.day;
  if (!p?.packG) {
    // Без ваги штуки кількість невідома, але свіжість перевірити можна.
    if (p && !p.freezable) { res.spoiledDays = sorted.filter((u) => !boughtFor(u)).map((u) => u.day); res.spoiledUses = res.spoiledDays.length; }
    return { ...res, unknown: true };
  }
  const thawed = (g, day) => { res.thawG += g; if (res.thawDay === null) res.thawDay = day; };
  if (byWeight(p)) {
    const lots = atHome.map((l) => ({ ...l })).sort((a, b) => a.exp - b.exp);
    let frozenLeft = frozenG;
    for (const u of sorted) {
      let g = u.grams;
      for (const l of lots) if (l.exp >= u.day) { const k = Math.min(l.g, g); l.g -= k; g -= k; }
      const thaw = Math.min(frozenLeft, g);
      if (thaw > 0) { frozenLeft -= thaw; g -= thaw; thawed(thaw, u.day); }
      if (g <= 1e-6) continue;
      if (fromTop(u)) res.topG += g; else { res.buyG += g; res.fromBuyG += g; }
      if (!boughtFor(u)) { res.spoiledUses += 1; res.spoiledDays.push(u.day); }
    }
    res.frozenLeftG = frozenLeft;
    for (const l of lots) if (l.exp >= KEEP_SEALED) res.leftG += l.g; else if (p.freezable) res.freezeG += l.g; else res.wasteG += l.g;
    return res;
  }
  // Домашні партії, потім заморожений залишок (розморожений живе DEFROST_DAYS), потім куплене.
  const lots = atHome.map((l) => ({ ...l })).sort(homeOrder);
  if (frozenG > 1e-6) lots.push({ g: frozenG, exp: Infinity, frozen: true, fromFreezer: true });
  // Залишок, що псується: зайве, а якщо можна заморозити — у морозилку, і далі він придатний.
  const drop = (lot, end = false) => {
    if (lot.g <= 0) return;
    if (!p.freezable || (lot.frozen && lot.opened)) { res.wasteG += lot.g; lot.g = 0; return; } // розморожене вдруге не морозимо
    if (end) { res.freezeG += lot.g; lot.g = 0; return; }
    Object.assign(lot, { opened: false, exp: Infinity, frozen: true });
  };
  for (const u of sorted) {
    let g = u.grams;
    while (g > 1e-6) {
      for (const lot of lots) if (lot.g > 0 && lot.exp < u.day) drop(lot);
      let lot = lots.find((x) => x.g > 1e-6 && x.opened) || lots.find((x) => x.g > 1e-6);
      if (!lot) {
        const top = fromTop(u);
        // М'ясо, рибу, хліб на кінець тижня можна заморозити одразу після закупів — інакше порушення.
        const frozen = !boughtFor(u) && p.freezable;
        if (frozen) res.frozenUses += 1; else if (!boughtFor(u)) { res.spoiledUses += 1; res.spoiledDays.push(u.day); }
        if (top) res.topG += p.packG; else res.packs += 1;
        // Порушення рахуємо раз: далі вважаємо, що продукт є.
        lot = { g: p.packG, exp: frozen ? Infinity : Math.max(u.day, (top ? topDay : shopDay) + shelf), frozen, bought: !top, topUp: top };
        lots.push(lot);
      }
      // Невідомий залишок, більший за одну упаковку, відкритою не робимо: котра саме, невідомо (як у ядрі).
      const several = lot.loose && lots.reduce((s, l) => s + (l.loose ? l.g : 0), 0) > p.packG + 0.01;
      if (!lot.opened && !several) {
        lot.opened = true; lot.loose = false;
        // розморожене живе 2 дні (або менше, якщо такий термін товару)
        const life = lot.frozen ? Math.min(DEFROST_DAYS, p.shelf ?? DEFROST_DAYS) : p.open;
        lot.exp = Math.min(lot.exp, life ? u.day + life - 1 : Infinity);
      }
      const take = Math.min(lot.g, g); lot.g -= take; g -= take;
      if (lot.bought) res.fromBuyG += take;
      if (lot.fromFreezer) thawed(take, u.day);
    }
  }
  for (const lot of lots) {
    if (lot.g <= 0) continue;
    if (lot.fromFreezer && !lot.opened) res.frozenLeftG += lot.g; // і далі лежить у морозилці
    else if (lot.frozen && !lot.opened) res.freezeG += lot.g;
    else if (lot.exp < (lot.opened || lot.topUp ? KEEP_OPENED : KEEP_SEALED)) drop(lot, true); else res.leftG += lot.g;
  }
  res.buyG = res.packs * p.packG;
  return res;
}

// ——— Оцінка плану ———

/** Потреба страви з порцією p (етап 7: під ціль Безміна): Map productId → грами. */
function needsAt(key, p, ctx) {
  if (!(p > 0) || p === 1) return ctx.needs.get(key);
  const k = `${key}@${p}`;
  if (!ctx.scaled.has(k)) ctx.scaled.set(k, dishUses(ctx.dishes.get(key).ingredients, p, ctx.productRows));
  return ctx.scaled.get(k);
}

/**
 * Потреба плану по товарах: Map productId → [{ day, grams }]. Порції — ctx.portions (уже відомі) або
 * ctx.portionsOf(plan) — під ціль Безміна саме для цього набору страв. Минулі дні тижня й уже приготоване
 * сьогодні не рахуються: запас узято без них.
 */
function usesOf(plan, ctx) {
  const uses = new Map([...ctx.before].map(([pid, list]) => [pid, [...list]]));
  const portions = ctx.portions || ctx.portionsOf?.(plan);
  for (const s of ctx.slots) {
    const key = plan[s.id];
    if (!key || ctx.gone(s, key)) continue;
    for (const [pid, g] of needsAt(key, portions?.get(s.id), ctx) || []) {
      if (!uses.has(pid)) uses.set(pid, []);
      uses.get(pid).push({ day: s.day, grams: g });
    }
  }
  return uses;
}

/** Товар за тиждень з памʼяттю: пошук перевіряє тисячі планів, а більшість товарів між ними не змінюється. */
function simulate(pid, uses, ctx) {
  const k = `${pid}|${uses.map((u) => `${u.day}:${u.grams}`).join()}`;
  let r = ctx.memo.get(k);
  if (r) return r;
  const p = ctx.products.get(pid);
  const opts = { lots: ctx.lots.get(pid), frozenG: ctx.frozen.get(pid)?.g || 0, shopDay: ctx.shopDay };
  r = simulateProduct(p, uses, opts);
  // Не доживе від цих закупів, але наступні — ще до страви (субота перед недільною): свіже купимо тоді.
  if (r.spoiledUses && ctx.nextShopDay < 7) {
    const later = simulateProduct(p, uses, { ...opts, topDay: ctx.nextShopDay });
    if (later.spoiledUses < r.spoiledUses) r = later;
  }
  if (ctx.eatNow.has(pid)) { r.spoiledUses = 0; r.spoiledDays = []; } // купується в день страви
  ctx.memo.set(k, r);
  return r;
}

/** Підсумок плану по товарах: Map<productId, simulateProduct>. */
export function planProducts(plan, ctx) {
  const out = new Map();
  for (const [pid, uses] of usesOf(plan, ctx)) out.set(pid, simulate(pid, uses, ctx));
  return out;
}

/** Скільки разів за тиждень страві не вистачить придатного продукту. */
const spoiledIn = (plan, ctx) => { let n = 0; for (const r of planProducts(plan, ctx).values()) n += r.spoiledUses; return n; };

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
    // Від цілої упаковки: доїсти рештку відкритої — добре, але не так само, як повний запас.
    if (home > 0) s += W.stock * (Math.min(r.need, home) / Math.max(home, p.packG));
    // Заморожене — у план першим: що довше лежить і що раніше в тижні, то більший бал.
    const fz = ctx.frozen.get(pid);
    if (fz?.g > 0 && r.thawG > 0) {
      const used = Math.min(1, r.thawG / fz.g);
      s += W.thaw * (fz.days >= 21 ? 2 : 1) * used + W.thawEarly * used * Math.max(0, 7 - (r.thawDay ?? 7)) / 6;
    }
    if (r.packs > 0 && r.need - home > 0 && usesCount(pid, plan, ctx) > 1) s += W.share;
    // Що пропаде саме через це меню: без домашнього залишку, який зіпсувався б і так (його використання — плюс).
    const waste = (r.wasteG - simulate(pid, ctx.before.get(pid) || [], ctx).wasteG) / Math.min(p.packG, WASTE_PACK_G);
    if (waste < 0 || waste > WASTE_TOLERANCE) s -= W.waste * waste;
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
  // «Купую й одразу з'їдаю»: у будні й суботу спеціально по це не їдемо — такі страви лише вручну.
  for (const pid of ctx.needs.get(key).keys()) if (ctx.eatNow.has(pid) && !(slot.day === 7 && ctx.eatNow.get(pid).includes(7))) return false;
  // Продукту на цей день не вистачить, навіть якщо інших страв з ним немає.
  return spoiledIn({ [slot.id]: key }, ctx) <= spoiledIn({}, ctx);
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

/** Чи не псує страва в цьому слоті свіжість тижня: продукту вистачає на всі страви, як і без неї. */
function keepsFresh(key, slot, plan, ctx) {
  const n = spoiledIn({ ...plan, [slot.id]: key }, ctx);
  if (!n) return true;
  const { [slot.id]: _, ...rest } = plan;
  return n <= spoiledIn(rest, ctx);
}

const allowed = (key, slot, plan, ctx) => fitsAlone(key, slot, ctx) && !clashes(key, slot, plan, ctx).length && keepsFresh(key, slot, plan, ctx);

// ——— Контекст і пошук ———

function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

/**
 * Готує все, що потрібно пошуку.
 * dishes — картки з buildLibrary (лише страви без заготовок: багатоетапні поки не плануються).
 * recipes — рядки recipes (family, minDaysBetween, rating). products — рядки Комори.
 * home — Map<productId, грами вдома на день закупів>; lots — Map<productId, [{ g, exp, opened, touched, loose }]>: ті самі грами
 * партіями з термінами (exp — дата або null), див. homeStock у autoWeek.js. Для товару без партій термін рахується
 * від останньої покупки: bought — Map<productId, дата>. frozen — Map<productId, { grams, since }>: заморожені
 * залишки (не входять у home), генератор бере їх першими.
 * shopDate — день закупів (типово неділя перед тижнем), nextShop — наступних (типово за тиждень після неї).
 * before — Map<productId, [{ date, grams }]>: страви між закупами й понеділком (закупи в суботу — недільні).
 * cooklog — рядки журналу (at, recipeId), разом з невідправленими; plan — підтверджений план з planIndex (усі тижні),
 * today — сьогоднішня дата: з них і журналу складається історія страв (rotation.js).
 * portionsOf(plan) → Map slotId → множник порції під ціль Безміна.
 * noBuy — товари, яких не було в магазині; afterShop — закупи вже були (перебудова тижня).
 */
export function makeContext({
  weekStart, dishes = [], recipes = [], products = [], home = new Map(), lots = new Map(), bought = new Map(), cooklog = [], plan = new Map(),
  today = addDays(weekStart, -1), seed = 0, noBuy = new Set(), afterShop = false, frozen = new Map(),
  shopDate = addDays(weekStart, -1), nextShop = addDays(weekStart, 6), before = new Map(), portionsOf = null,
}) {
  const productRows = new Map(products.map((r) => [str(r.id), r]));
  const prod = new Map(products.map((r) => [str(r.id), parseGenProduct(r)]));
  const meta = new Map(recipes.map((r) => [str(r.id), {
    family: str(r.family), minDaysBetween: num(r.minDaysBetween) || 0, rating: num(r.rating) || 0,
  }]));
  const plannable = dishes.filter((d) => (d.stages || ['']).length <= 1);
  const dayOf = (date) => daysBetween(weekStart, date) + 1;
  const homeLots = new Map();
  for (const [pid, g] of home) {
    if (!(g > 0)) continue;
    const p = prod.get(pid);
    const date = bought.get(pid);
    const own = lots.get(pid);
    homeLots.set(pid, own
      ? own.map((l) => ({ g: l.g, opened: !!l.opened, touched: !!l.touched, loose: !!l.loose, exp: l.exp && l.exp !== NEVER ? dayOf(l.exp) : Infinity }))
      : splitPacks(g, p, p?.shelf && date ? dayOf(date) + p.shelf : Infinity));
  }
  // Заморожене: Map productId → { g, days } — грами й скільки днів лежить на день закупів.
  const frozenCtx = new Map();
  for (const [pid, f] of frozen) if (f?.grams > 0) frozenCtx.set(pid, { g: f.grams, days: f.since ? daysBetween(f.since, shopDate) : 0 });
  const eatNow = new Map(products.map((r) => [str(r.id), str(r.buyDays).split(/[,\s]+/).map(Number).filter((d) => d >= 1 && d <= 7)]).filter(([, days]) => days.length));
  const cookedToday = new Set(cooklog.filter((r) => localDate(r.at) === today).map((r) => str(r.recipeId)));
  const byKey = new Map(plannable.map((d) => [d.key, d]));
  return {
    weekStart, slots: weekSlots(weekStart), products: prod, productRows, meta, home, lots: homeLots, noBuy, afterShop, frozen: frozenCtx, eatNow,
    shopDate, nextShop, shopDay: dayOf(shopDate), nextShopDay: dayOf(nextShop), portionsOf,
    before: new Map([...before].map(([pid, list]) => [pid, list.map((u) => ({ day: dayOf(u.date), grams: u.grams }))])),
    gone: (slot, key) => slot.date < today || (slot.date === today && cookedToday.has(byKey.get(key)?.recipeId)),
    history: dishHistory({ weekStart, today, cooklog, plan }),
    dishes: byKey,
    needs: new Map(plannable.map((d) => [d.key, dishUses(d.ingredients, 1, productRows)])),
    scaled: new Map(), memo: new Map(), // пам'ять розрахунків цього контексту
    jitter: (key) => (seed ? ((hashStr(`${seed}:${key}`) % 1000) / 1000) * W.jitter : 0),
  };
}

/** Залишок без партій → упаковки: цілі й, можливо, неповна; усі з одним терміном, коли відкрито — невідомо. */
function splitPacks(g, p, exp) {
  if (!p?.packG || byWeight(p)) return [{ g, exp }];
  const part = g - Math.floor((g - 1e-6) / p.packG) * p.packG;
  const out = [{ g: part, exp, loose: part < p.packG - 1e-6 }];
  for (let rest = g - part; rest > 1e-6; rest -= p.packG) out.push({ g: p.packG, exp });
  return out;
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
  // Перестановка не залишає страву без придатного продукту: заради повного меню безпеку продуктів не порушуємо.
  const limit = spoiledIn(Object.fromEntries(Object.entries(start).filter(([id]) => !free.has(id))), ctx);
  const fresh = (next) => (next && spoiledIn(next, ctx) <= limit ? next : null);
  // Нову страву шукаємо спершу серед неповторів, потім серед повторів.
  const among = (base, test) => (key) => base.has(key) || test(key);
  for (const slot of freeSlots) {
    if (plan[slot.id]) continue;
    const base = new Set(Object.values(plan));
    plan = fresh(seat(plan, slot, ctx, free, among(base, (key) => !repeats(key))))
      || fresh(seat(plan, slot, ctx, free, among(base, () => true))) || plan;
  }
  // Кожна вдала спроба прибирає повтор, тож цикл скінченний.
  for (let again = true; again;) {
    again = false;
    for (const slot of freeSlots) {
      if (!plan[slot.id] || !repeats(plan[slot.id])) continue;
      const { [slot.id]: old, ...rest } = plan;
      const base = new Set(Object.values(rest));
      base.delete(old);
      const next = fresh(seat(rest, slot, ctx, free, among(base, (key) => !repeats(key))));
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
 * later: [{ productId, name, grams, date }] — свіже, яке купити на наступних закупах; check — «Перевір свіжість»; short: [{ productId, name, slots, until }] —
 * куплене на закупах придатне лише до until, а страви slots пізніше; waste: [{ productId, name, grams }], freeze: [...], unknown: [{ productId, name }] }.
 * qty — в одиницях товару Комори (як packSize), округлено вгору до цілих упаковок.
 */
export function planSummary(plan, ctx) {
  const buy = []; const later = []; const waste = []; const freeze = []; const unknown = []; const short = [];
  for (const [pid, r] of planProducts(plan, ctx)) {
    const p = ctx.products.get(pid);
    if (!p || p.archived) continue;
    if (r.spoiledUses) {
      const slots = ctx.slots.filter((s) => r.spoiledDays.includes(s.day) && plan[s.id] && !ctx.gone(s, plan[s.id]) && ctx.needs.get(plan[s.id])?.has(pid));
      short.push({ productId: pid, name: p.name, slots: slots.map((s) => s.id), until: p.shelf ? addDays(ctx.shopDate, p.shelf) : null });
    }
    if (r.topG > 0) later.push({ productId: pid, name: p.name, grams: Math.round(r.topG), date: ctx.nextShop });
    if (r.unknown) { unknown.push({ productId: pid, name: p.name, grams: Math.round(r.need) }); continue; }
    if (r.buyG > 0) {
      const qty = byWeight(p) ? Math.ceil(r.buyG / p.perUnit) : r.packs * p.packSize;
      buy.push({ productId: pid, name: p.name, packs: byWeight(p) ? 1 : r.packs, grams: Math.round(r.buyG), qty, unit: p.unit });
    }
    if (r.wasteG / p.packG > WASTE_TOLERANCE) waste.push({ productId: pid, name: p.name, grams: Math.round(r.wasteG) });
    if (r.freezeG / p.packG > WASTE_TOLERANCE) freeze.push({ productId: pid, name: p.name, grams: Math.round(r.freezeG) });
  }
  // Швидкопсувне без грамів у рецепті: ні запасу, ні терміну не порахувати — перевірити самим.
  const check = new Map();
  for (const s of ctx.slots) {
    if (!plan[s.id] || ctx.gone(s, plan[s.id])) continue;
    for (const x of ctx.dishes.get(plan[s.id])?.ingredients || []) {
      if (!x.optional && checkFresh(x, ctx.productRows.get(x.productId))) check.set(x.productId, { productId: x.productId, name: ctx.products.get(x.productId).name });
    }
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'uk');
  return { check: [...check.values()].sort(byName), buy: buy.sort(byName), later: later.sort(byName), short: short.sort(byName), waste: waste.sort(byName), freeze: freeze.sort(byName), unknown: unknown.sort(byName) };
}
