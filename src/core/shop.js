// Дата закупів для Печі й автоменю. Саме правило спільне з Коморою — у ядрі (hospoda-core/shopping).

import { shopSettings, tripFor, usualTrip, shopDatesOf } from 'hospoda-core/shopping';
import { addDays, mondayOf } from './dates.js';

/** Рядки settings (і невідправлені зміни pending) → правило закупів. */
export const shopOf = (settings = [], pending = []) => shopSettings([...settings, ...pending]);

/** Закупи тижня для генератора: { shopDate, nextShop }. */
export const shopDates = (weekStart, shop) => ({ shopDate: tripFor(weekStart, shop), nextShop: tripFor(addDays(weekStart, 7), shop) });

/** О котрій за Кіпром автоменю складає тиждень. */
export const MENU_HOUR = 9;

/** Година за Кіпром, хоч який часовий пояс пристрою чи сервера; літній і зимовий час — за календарем. */
export const cyprusHour = (now) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Nicosia', hour: '2-digit', hourCycle: 'h23' }).format(now));

/** Раніше цієї години автоменю нічого не робить: запуск GitHub, що запізнився на ніч, чекає ранку. */
export const MENU_FROM = 6;

/** Плановий день меню: за день до закупів, найпізніше в суботу перед тижнем. */
export function menuDay(weekStart, shop) {
  const before = addDays(tripFor(weekStart, shop), -1); const saturday = addDays(weekStart, -2);
  return before < saturday ? before : saturday;
}

/**
 * Чи пора складати меню тижня самому. Планово — за день до закупів о 9:00 за Кіпром, найпізніше в суботу перед
 * тижнем. Якщо цей день уже минув (запуск пропущено або закупи перенесли на сьогодні) — одразу, від 6:00.
 * hour — година за Кіпром; без неї дивимося лише на день.
 */
export function menuDue(weekStart, today, shop, hour = 24) {
  const planned = menuDay(weekStart, shop);
  return today === planned ? hour >= MENU_HOUR : today > planned && hour >= MENU_FROM;
}

/**
 * Для якого тижня автоменю складає меню: для наступного, а в понеділок, коли закупи саме сьогодні й меню ще немає, —
 * для цього. hasPlan(week) — чи вже є меню тижня.
 */
export function menuWeek(today, shop, hasPlan) {
  const next = addDays(mondayOf(today), 7); const cur = addDays(next, -7);
  return tripFor(cur, shop) >= today && !hasPlan(cur) ? cur : next;
}

/** Що показати на «Тижні»: { trip, usual, options: [дати від сьогодні] } або null, коли закупи вже минули. */
export function shopChoice(weekStart, today, shop) {
  const trip = tripFor(weekStart, shop);
  const options = shopDatesOf(weekStart).filter((d) => d >= today);
  // Перенесли раніше й не поїхали: доки є з чого обирати, дату можна повернути.
  if (!options.length || (trip < today && usualTrip(weekStart, shop.day) < today)) return null;
  return { trip, usual: usualTrip(weekStart, shop.day), options };
}

/**
 * Два тижні для календаря дати закупів: тиждень перед планом і сам тиждень плану (week — понеділок).
 * Клітинка: { date, day, ok — можна обрати, on — обрана дата, today, usual — звичний день }.
 */
export function shopCalendar(week, today, { trip, usual, options }) {
  const can = new Set(options);
  const row = (from) => Array.from({ length: 7 }, (_, i) => {
    const date = addDays(from, i);
    return { date, day: Number(date.slice(8)), ok: can.has(date), on: date === trip, today: date === today, usual: date === usual };
  });
  return [row(addDays(week, -7)), row(week)];
}
