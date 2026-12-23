// Ротація страв між тижнями (G1): історія страв і бали за повтори. Чисті функції, спільні для
// ручної генерації, автоменю на планшеті й GitHub Actions.
//
// Історія збирається з двох джерел, які вже об'єднали таблицю й локальні черги:
//  - журнал готування — страву приготовано;
//  - підтверджений план інших тижнів — страву заплановано (скинуті слоти не рахуються, замінена страва
//    в плані вже перезаписана).
// Рахуються дати, а не записи, тож та сама страва в плані, журналі й черзі — одна подія.

import { daysBetween, localDate, mondayOf } from './dates.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Усі коефіцієнти ротації. Бали — в тій самій шкалі, що W у generator.js. */
export const ROTATION = {
  // Страва сусіднього тижня: більше за будь-яку суму м'яких балів, тож повтор — лише коли іншої допустимої немає.
  previousWeek: 1000,
  // Після закупів (перебудова): повтор дешевший за страву, під яку треба кілька докупівель або товар, якого не було.
  previousWeekAfterShop: 12,
  // Використання зіпсованого продукту завжди гірше за повтор.
  spoiledFirst: 10000,
  // Скільки тижнів тому → штраф. Від п'яти тижнів штрафу немає.
  fade: { 2: 8, 3: 4.8, 4: 2.4 },
  // Невеликі обмежені бонуси: давно не було (за кожен тиждень понад чотири, до межі) і ще жодного разу.
  stalePerWeek: 0.5,
  staleMax: 2,
  never: 2,
  // Страва з оцінкою 1–2 бонусу не отримує: ротація не повертає невдалі рецепти.
  minRating: 3,
};

/**
 * Історія страв відносно тижня weekStart.
 * cooklog — рядки журналу; plan — Map слотів з planIndex; today — сьогоднішня місцева дата.
 *
 * Повертає:
 *  cookDates — Map recipeId → [дати], приготовані й ті, що стоять у плані від сьогодні й ще чекають готування
 *    (для жорсткого minDaysBetween: у суботу недільна страва ще не приготована, але вже буде);
 *  weeksAgo — Map recipeId → відстань у тижнях до найближчого тижня, де страва була (1 — сусідній).
 *
 * Страва плану, якої немає в журналі, приготованою не вважається й мінімального інтервалу не вмикає, але для
 * ротації вона в меню була: інакше пропущена страва поверталася б у план щотижня.
 * План самого тижня weekStart не рахується: повторна генерація не штрафує свою ж попередню версію.
 */
export function dishHistory({ weekStart, today, cooklog = [], plan = new Map() }) {
  const cooked = new Map(); // recipeId → Set дат
  const add = (map, id, date) => { if (!map.has(id)) map.set(id, new Set()); map.get(id).add(date); };
  for (const r of cooklog) {
    const id = str(r.recipeId); const date = localDate(r.at);
    if (!id || !date) continue;
    add(cooked, id, date);
  }
  const cookDates = new Map([...cooked].map(([id, set]) => [id, new Set(set)]));
  const used = new Map([...cooked].map(([id, set]) => [id, new Set(set)]));
  for (const r of plan.values()) {
    if (!r.recipeId || r.status === 'dropped' || mondayOf(r.date) === weekStart) continue;
    add(used, r.recipeId, r.date);
    if (r.date >= today) add(cookDates, r.recipeId, r.date);
  }
  const weeksAgo = new Map();
  for (const [id, dates] of used) {
    const weeks = [...dates].map((d) => Math.abs(daysBetween(mondayOf(d), weekStart)) / 7).filter((n) => n > 0);
    if (weeks.length) weeksAgo.set(id, Math.min(...weeks));
  }
  return { cookDates: new Map([...cookDates].map(([id, set]) => [id, [...set].sort()])), weeksAgo };
}

/** Бали ротації страви: мінус за недавній повтор, малий плюс за забуту чи нову. */
export function rotationScore(recipeId, { history, meta, afterShop }) {
  const weeks = history.weeksAgo.get(recipeId);
  if (weeks === 1) return -(afterShop ? ROTATION.previousWeekAfterShop : ROTATION.previousWeek);
  if (ROTATION.fade[weeks]) return -ROTATION.fade[weeks];
  const rating = meta.get(recipeId)?.rating || 0;
  if (rating && rating < ROTATION.minRating) return 0;
  if (weeks === undefined) return history.cookDates.has(recipeId) ? 0 : ROTATION.never;
  return Math.max(0, Math.min(ROTATION.staleMax, ROTATION.stalePerWeek * (weeks - 4)));
}
