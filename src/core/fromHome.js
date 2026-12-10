// «З того, що є»: що вдома на дату й яким стравам чогось бракує. Чисті функції.
// Залишки — зі stockState (списання приготованого, морозилка): точні лише для товарів страв (mode).

import { NEVER } from './stock.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const bool = (v) => ['true', '1', 'так'].includes(str(v).toLowerCase());
const DAY = 86400000;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/**
 * Грами вдома на дату: Map productId → { g, exact, soon }. exact — залишок рахується зі списанням (точно);
 * soon — частина зіпсується за 2 дні або лежить у морозилці (такі страви — першими).
 * minus — Map productId → грами, які до цього заберуть інші страви плану.
 */
export function availableAt(state, date, minus = new Map()) {
  const out = new Map();
  for (const [pid, x] of state) {
    if (!x.perGram || x.stock === null) continue;
    let units; let soon = false;
    if (x.mode && x.lots) {
      const live = x.lots.filter((l) => l.frozen || l.exp >= date);
      units = live.reduce((a, l) => a + l.u, 0);
      soon = live.some((l) => l.frozen || (l.exp !== NEVER && l.exp <= addDays(date, 2)));
    } else units = x.stock;
    const g = Math.max(0, units / x.perGram - (minus.get(pid) || 0));
    out.set(pid, { g, exact: x.exact ?? !!x.mode, soon: soon && g > 0 });
  }
  return out;
}

/** Бракує: точно відомий залишок менший за потребу (допуск 15% чи 10 г). */
const lacks = (need, a) => need - a.g > Math.max(10, 0.15 * need);

/** Товари, яких страві точно бракує (лише з точним залишком). needs — Map productId → грами. */
export function shortOf(needs, avail) {
  const out = [];
  for (const [pid, g] of needs || []) {
    const a = avail.get(pid);
    if (a?.exact && lacks(g, a)) out.push(pid);
  }
  return out;
}

/**
 * Страви з того, що є: { ready: [{ card, check, soon }], oneShort: [{ card, short, soon }] }.
 * ready — нічого не бракує (check — товари без відомого залишку, «перевір»); oneShort — бракує одного.
 * Вище — ті, що доїдають швидкопсувне й заморожене. needsOf(card) → Map productId → грами.
 */
export function fromHome(cards, avail, productRows, needsOf) {
  const byId = new Map(productRows.map((p) => [str(p.id), p]));
  const name = (pid) => str(byId.get(pid)?.name) || pid;
  const ready = []; const oneShort = [];
  for (const card of cards) {
    if ((card.stages || ['']).length > 1) continue;
    const needs = needsOf(card);
    if (!needs?.size) continue;
    const short = []; const check = []; let soon = 0;
    for (const [pid, g] of needs) {
      const a = avail.get(pid);
      if (a && (a.exact || a.g > 0) ? lacks(g, a) : false) short.push(pid);
      else if (!a || (!a.exact && !(a.g > 0))) { if (!bool(byId.get(pid)?.pantry)) check.push(pid); }
      if (a?.soon) soon += 1;
    }
    if (!short.length) ready.push({ card, check: check.map(name), soon });
    else if (short.length === 1) oneShort.push({ card, short: short.map(name), soon });
  }
  const order = (a, b) => b.soon - a.soon || a.check?.length - b.check?.length || a.card.name.localeCompare(b.card.name, 'uk');
  return { ready: ready.sort(order), oneShort: oneShort.sort((a, b) => b.soon - a.soon || a.card.name.localeCompare(b.card.name, 'uk')) };
}
