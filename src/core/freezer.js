// Морозилка: коли залишок треба заморозити й коли дістати заморожене. Чисті функції.
// Залишки й партії — зі stockState (списання приготованого), страви — з plannedUses.

import { storeNumber } from 'hospoda-core/portions';
import { NEVER } from './stock.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const bool = (v) => ['true', '1', 'так'].includes(str(v).toLowerCase());
const DAY = 86400000;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** Менше за стільки грамів не нагадуємо. */
export const MIN_FREEZE_G = 20;

/**
 * Що заморозити сьогодні: свіжі партії заморожуваних товарів, яким сьогодні чи завтра останній день,
 * мінус страви плану до цього дня. Товар, що й так зберігається в морозилці, і розморожене вдруге не заморожуємо. → [{ key, productId, name, grams, exp }].
 * state — Map з stockState на сьогодні; planned — plannedUses від сьогодні.
 */
export function freezeToday(state, productRows = [], planned = [], today) {
  const byId = new Map(productRows.map((p) => [str(p.id), p]));
  const out = [];
  for (const [pid, x] of state) {
    const p = byId.get(pid);
    if (!x.mode || !x.perGram || !p || !bool(p.freezable) || str(p.storage) === 'freezer' || !x.lots?.length) continue;
    const fresh = x.lots.filter((l) => !l.frozen && !l.thawed && l.exp !== NEVER).sort((a, b) => (a.exp < b.exp ? -1 : 1));
    const soon = fresh.filter((l) => l.exp >= today && l.exp <= addDays(today, 1));
    if (!soon.length) continue;
    const exp = soon[soon.length - 1].exp;
    // страви до кінця терміну беруть спершу з цих партій (так рахує replay)
    const need = planned.filter((u) => u.date >= today && u.date <= exp).reduce((a, u) => a + (u.uses.get(pid) || 0), 0) * x.perGram;
    const units = soon.reduce((a, l) => a + l.u, 0) - need;
    const grams = Number(storeNumber(units / x.perGram));
    if (grams >= MIN_FREEZE_G) out.push({ key: `${pid}/${exp}`, productId: pid, name: str(p.name), grams, exp });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'uk'));
}

/**
 * Що дістати з морозилки на завтра: страви завтра, яким не вистачає свіжого, а в морозилці є.
 * → [{ key, productId, name, grams, date }].
 */
export function thawTomorrow(state, productRows = [], planned = [], today) {
  const tomorrow = addDays(today, 1);
  const byId = new Map(productRows.map((p) => [str(p.id), p]));
  const out = [];
  for (const [pid, x] of state) {
    if (!x.mode || !x.perGram || !(x.frozen > 0)) continue;
    const needTomorrow = planned.filter((u) => u.date === tomorrow).reduce((a, u) => a + (u.uses.get(pid) || 0), 0) * x.perGram;
    if (!(needTomorrow > 0)) continue;
    const needToday = planned.filter((u) => u.date === today).reduce((a, u) => a + (u.uses.get(pid) || 0), 0) * x.perGram;
    const freshTomorrow = (x.lots || []).filter((l) => !l.frozen && l.exp >= tomorrow).reduce((a, l) => a + l.u, 0);
    const freshToday = (x.lots || []).filter((l) => !l.frozen).reduce((a, l) => a + l.u, 0);
    const left = Math.min(freshTomorrow, Math.max(0, freshToday - needToday));
    const lack = needTomorrow - left;
    if (lack <= 1e-6) continue;
    const grams = Number(storeNumber(Math.min(x.frozen, lack) / x.perGram));
    if (grams > 0) out.push({ key: `thaw/${pid}/${tomorrow}`, productId: pid, name: str(byId.get(pid)?.name), grams, since: x.frozenSince, date: tomorrow });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'uk'));
}

/** Рядок вкладки freezer: «Заморозив». */
export const freezerRow = (f, today, nowIso = new Date().toISOString()) => ({
  id: `${f.productId}/${today}/${Date.parse(nowIso) % 100000}`, productId: f.productId, grams: String(f.grams), date: today,
  status: 'frozen', createdAt: nowIso, updatedAt: nowIso,
});
