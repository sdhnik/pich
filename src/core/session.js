// Сесія готування: продукти → кроки з таймерами → фініш. Чисті функції: (сесія, …) → нова сесія.
// Таймер зберігає абсолютний час завершення (endsAt), тож переживає сон і перезавантаження вкладки.

import { isPrepStage, tagText } from './recipes.js';
import { ingredientGrams, storeNumber } from 'hospoda-core/portions';
import { dishNutrition } from './nutrition.js';

export const MAX_DISHES = 2; // готуємо щонайбільше дві страви за раз
export const MIN_SWITCH_SEC = 60; // чекати лишилось від хвилини — є сенс перейти до іншої страви
const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
const set = (arr, i, v) => { const a = arr.slice(); a[i] = v; return a; };

const WD = ['неділя', 'понеділок', 'вівторок', 'середа', 'четвер', "п'ятниця", 'субота'];
export function sessionTitle(dishes, date = new Date()) {
  if (dishes.length === 1) return dishes[0].stage ? `${dishes[0].name} · ${dishes[0].stage.toLowerCase()}` : dishes[0].name;
  const h = date.getHours();
  const part = h < 12 ? 'ранок' : h < 17 ? 'день' : 'вечір';
  const wd = WD[date.getDay()];
  return `${wd[0].toUpperCase()}${wd.slice(1)} · ${part}`;
}

export function newSession(dishes, now = Date.now(), setId = '') {
  const n = dishes.length;
  return {
    id: uid(), startedAt: now, title: sessionTitle(dishes, new Date(now)), setId,
    dishes, phase: 'products', cur: 0, checked: {}, missing: {},
    active: 0, step: Array(n).fill(0), resume: Array(n).fill(0), done: Array(n).fill(false),
    timers: [],
  };
}

/* ---------- Продукти ---------- */

export const productKey = (di, key) => `${di}:${key}`;
export const isChecked = (s, di, key) => !!s.checked[productKey(di, key)];
export const isMissing = (s, di, key) => !!s.missing?.[productKey(di, key)];
/** Продукт оброблено: на столі або позначено «Немає вдома». */
const handled = (s, di, key) => isChecked(s, di, key) || isMissing(s, di, key);
export const leftCount = (s, di) => s.dishes[di].ingredients.filter((x) => !handled(s, di, x.key)).length;
export const isLocked = (s, di) => s.dishes.slice(0, di).some((_, j) => leftCount(s, j) > 0);

/** Той самий товар Комори в усіх стравах сесії: [[di, key], …]. Без productId — лише сам продукт. */
function sameProduct(s, di, key) {
  const x = s.dishes[di].ingredients.find((i) => i.key === key);
  if (!x?.productId) return [[di, key]];
  const out = [];
  s.dishes.forEach((d, j) => d.ingredients.forEach((i) => { if (i.productId === x.productId) out.push([j, i.key]); }));
  return out;
}

/** Тап: продукт на столі (або знову ні). Запас (pantry) відмічається одразу в усіх стравах — дістаєш один раз. */
export function toggleProduct(s, di, key) {
  const k = productKey(di, key);
  const x = s.dishes[di].ingredients.find((i) => i.key === key);
  const missing = { ...(s.missing || {}) };
  if (missing[k]) { // тап по «Немає вдома» знімає позначку
    for (const [j, kk] of sameProduct(s, di, key)) delete missing[productKey(j, kk)];
    return { ...s, missing };
  }
  const on = !s.checked[k];
  const targets = x?.pantry ? sameProduct(s, di, key) : [[di, key]];
  const checked = { ...s.checked };
  for (const [j, kk] of targets) checked[productKey(j, kk)] = on;
  return { ...s, checked };
}

/** Довгий тап: «Немає вдома» (або зняти). Стосується цього товару в усіх стравах сесії. */
export function toggleMissing(s, di, key) {
  const on = !isMissing(s, di, key);
  const missing = { ...(s.missing || {}) };
  const checked = { ...s.checked };
  for (const [j, kk] of sameProduct(s, di, key)) {
    const k = productKey(j, kk);
    if (on) { missing[k] = true; delete checked[k]; } else delete missing[k];
  }
  return { ...s, missing, checked };
}

/** Запас, відмічений у попередній страві: показуємо «Уже на столі». */
export function alreadyOut(s, di, key) {
  const x = s.dishes[di].ingredients.find((i) => i.key === key);
  if (!x?.pantry || !isChecked(s, di, key)) return false;
  return s.dishes.slice(0, di).some((d) => d.ingredients.some((i) => i.productId === x.productId));
}

export function goProducts(s, di) {
  if (di < 0 || di >= s.dishes.length || isLocked(s, di)) return s;
  return { ...s, cur: di };
}

export function productsNext(s) {
  if (leftCount(s, s.cur) > 0) return s;
  if (s.cur < s.dishes.length - 1) return { ...s, cur: s.cur + 1 };
  return { ...s, phase: 'cooking', active: 0 };
}

/* ---------- Таймери ---------- */

export const leftSec = (t, now) => Math.max(0, Math.ceil((t.endsAt - now) / 1000));
export const timerOf = (s, di, si) => s.timers.find((t) => t.dish === di && t.step === si);
const runningOf = (s, di, now) => s.timers.filter((t) => t.dish === di && leftSec(t, now) > 0);

export function startTimer(s, now = Date.now(), di = s.active, si = s.step[di]) {
  const st = s.dishes[di].steps[si];
  if (!st?.sec || timerOf(s, di, si)) return s;
  const t = { id: uid(), dish: di, step: si, label: st.label, sec: st.sec, endsAt: now + st.sec * 1000, ack: false };
  return { ...s, timers: s.timers.concat(t) };
}

export const plusMinute = (s, id) => ({ ...s, timers: s.timers.map((t) => (t.id === id ? { ...t, endsAt: t.endsAt + 60000 } : t)) });
export const doneEarly = (s, id, now = Date.now()) => ({ ...s, timers: s.timers.map((t) => (t.id === id ? { ...t, endsAt: Math.min(t.endsAt, now), ack: true } : t)) });
export const ackTimer = (s, id) => ({ ...s, timers: s.timers.map((t) => (t.id === id ? { ...t, ack: true } : t)) });

/** Таймер, що дзвонить: час вийшов, сигнал не вимкнено, страва не завершена. */
export const ringing = (s, now = Date.now()) => s.timers.find((t) => !t.ack && !s.done[t.dish] && leftSec(t, now) === 0);

/** Таймери для смуги внизу: ідуть або завершились, поки страва ще на їхньому кроці. */
export const barTimers = (s, now = Date.now()) =>
  s.timers.filter((t) => !s.done[t.dish] && (leftSec(t, now) > 0 || s.step[t.dish] === t.step));

/* ---------- Кроки ---------- */

/** Стан кнопки «Далі» для активного кроку. */
export function nextState(s, now = Date.now()) {
  const di = s.active;
  const d = s.dishes[di];
  const si = s.step[di];
  const st = d.steps[si];
  const last = si >= d.steps.length - 1;
  const t = timerOf(s, di, si);
  if (st?.kind === 'wait' && !t) return { blocked: true, label: 'Спершу запусти таймер', wait: true };
  if (st?.kind === 'wait' && leftSec(t, now) > 0) return { blocked: true, label: `Чекаємо · ${clock(leftSec(t, now))}`, wait: true };
  if (last) {
    const pending = runningOf(s, di, now)[0];
    if (pending) return { blocked: true, label: `Чекаємо: ${pending.label.toLowerCase()} · ${clock(leftSec(pending, now))}`, wait: true };
    return { blocked: false, label: 'Страва готова', last: true };
  }
  return { blocked: false, label: 'Далі' };
}

/** «Далі»: наступний крок; паралельний таймер стартує сам, якщо його не запустили. На останньому кроці — страва готова. */
export function next(s, now = Date.now()) {
  if (nextState(s, now).blocked) return s;
  const di = s.active;
  const si = s.step[di];
  const d = s.dishes[di];
  let out = s;
  if (d.steps[si]?.kind === 'parallel') out = startTimer(out, now, di, si);
  if (si < d.steps.length - 1) {
    const resume = si + 1 >= out.resume[di] ? set(out.resume, di, 0) : out.resume;
    return { ...out, step: set(out.step, di, si + 1), resume };
  }
  const done = set(out.done, di, true);
  const timers = out.timers.map((t) => (t.dish === di ? { ...t, ack: true } : t));
  const to = nextOpen(done, di);
  if (to < 0) return { ...out, done, timers, phase: 'finish', finishedAt: now };
  return { ...out, done, timers, active: to };
}

export function back(s) {
  const di = s.active;
  const si = s.step[di];
  if (si <= 0) return s;
  return { ...s, step: set(s.step, di, si - 1) };
}

/** Наступна незавершена страва після from (по колу), або -1. */
export function nextOpen(done, from) {
  for (let k = 1; k < done.length; k++) {
    const j = (from + k) % done.length;
    if (!done[j]) return j;
  }
  return -1;
}

export const activate = (s, di) => (s.done[di] ? s : { ...s, active: di });

/** Перейти до кроку таймера (зі смуги чи сигналу). Якщо це назад — запам'ятати, куди повернутися. */
export function goTimer(s, id) {
  const t = s.timers.find((x) => x.id === id);
  if (!t || s.done[t.dish]) return s;
  const cur = s.step[t.dish];
  const resume = t.step < cur ? set(s.resume, t.dish, Math.max(s.resume[t.dish], cur)) : s.resume;
  return { ...s, active: t.dish, step: set(s.step, t.dish, t.step), resume };
}

export function resumeGo(s) {
  const di = s.active;
  const to = s.resume[di];
  if (!(to > s.step[di])) return s;
  return { ...s, step: set(s.step, di, to), resume: set(s.resume, di, 0) };
}

/** Скільки секунд страва di ще чекає на свій таймер, щоб піти далі (0 — не чекає). */
export function waitingSec(s, di, now = Date.now()) {
  if (s.done[di]) return 0;
  const si = s.step[di];
  const d = s.dishes[di];
  const st = d.steps[si];
  const t = timerOf(s, di, si);
  if (st?.kind === 'wait' && t) return leftSec(t, now);
  if (si >= d.steps.length - 1) return Math.max(0, ...runningOf(s, di, now).map((x) => leftSec(x, now)));
  return 0;
}

/** Чи можна зараз щось робити в страві di: не завершена й не стоїть в очікуванні таймера. */
export const canAct = (s, di, now = Date.now()) => !s.done[di] && waitingSec(s, di, now) === 0;

/**
 * Підказка «Поки чекаєш — перейди до страви …»: активна страва стоїть на таймері (від хвилини),
 * а інша страва зараз має що робити. Працює в обидва боки; страву, що теж чекає, не пропонуємо.
 */
export function waitHint(s, now = Date.now()) {
  const di = s.active;
  if (waitingSec(s, di, now) < MIN_SWITCH_SEC) return null;
  for (let k = 1; k < s.dishes.length; k++) {
    const j = (di + k) % s.dishes.length;
    if (canAct(s, j, now)) return j;
  }
  return null;
}

/* ---------- Журнал ---------- */

/**
 * Записи cooklog для таблиці: по одному на страву.
 * missing — товари Комори, яких не було вдома; used — скільки грамів пішло (productId=грами; …);
 * kcal, protein — калорії й білок страви з етикеток Комори (без «Немає вдома» й необраного «за бажанням»).
 */
export function cooklogEntries(s, now = Date.now(), products = []) {
  const at = new Date(s.finishedAt ?? now).toISOString();
  const byId = new Map((products || []).map((p) => [String(p.id), p]));
  return s.dishes.map((d, di) => {
    const missing = new Set();
    const used = new Map();
    for (const x of d.ingredients) {
      if (!x.productId) continue;
      if (isMissing(s, di, x.key)) { missing.add(x.productId); continue; }
      if (!isChecked(s, di, x.key)) continue;
      // Грами — точні, як рахує генератор (dishUses): поле рецепта, а без нього оцінка з кількості («½ шт.», «1 ч. л.»).
      // Інакше товар без грамів у рецепті ніколи не списувався б, а план вважав би його витраченим.
      const { grams: g } = ingredientGrams(x, byId.get(x.productId));
      if (g > 0) used.set(x.productId, (used.get(x.productId) || 0) + g);
    }
    const n = dishNutrition(d, products, { skip: (x) => isMissing(s, di, x.key) || (x.optional && !isChecked(s, di, x.key)) });
    const counted = n.items.length > 0;
    return {
      id: `${s.id}-${di}`, at, recipeId: d.recipeId, setId: s.setId || '',
      missing: [...missing].join(','),
      used: [...used].map(([id, g]) => `${id}=${storeNumber(g)}`).join(';'),
      kcal: counted ? n.kcal : '', protein: counted ? n.protein : '',
      portion: d.portion ? String(d.portion) : '', // етап 7: множник порції під ціль Безміна (калорії вже з ним)
    };
  });
}

/** Фініш: заготовка, якщо хоч одна страва — не останній етап рецепта. */
export const finishKind = (s) => (s.dishes.some(isPrepStage) ? 'prep' : 'meal');

/* ---------- Формат ---------- */

export const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
export const dur = (sec) => (sec < 60 ? `${sec} с` : sec % 60 ? `${Math.floor(sec / 60)} хв ${sec % 60} с` : `${sec / 60} хв`);
/** «Вари **15 хв**» → [{t:'Вари ', b:false}, {t:'15 хв', b:true}] */
export const segments = (text) => tagText(text).split('**').map((t, i) => ({ t, b: i % 2 === 1 })).filter((x) => x.t);
export const plain = (text) => tagText(text).replace(/\*\*/g, '');

export function plural(n, [one, few, many]) {
  const a = n % 10;
  const b = n % 100;
  if (a === 1 && b !== 11) return one;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
  return many;
}
