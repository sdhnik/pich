// «З того, що є»: що вдома на дату й яким стравам чогось бракує. Чисті функції.
// Залишки — зі stockState (списання приготованого, морозилка): точні лише для товарів страв (mode).

import { NEVER } from './stock.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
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
    if (x.eatNow) { out.set(pid, { g: Infinity, exact: false, soon: false }); continue; }
    if (x.stock === null) continue;
    // Штуки без ваги штуки: грамів не знаємо, але чи є вдома — знаємо.
    if (!x.perGram) { out.set(pid, { g: x.stock > 0 ? Infinity : 0, exact: false, soon: false }); continue; }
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
 * Чого страві немає вдома (для автозаміни): точно бракує, або залишок невідомий чи нульовий
 * (12 грудня: «невідомо» — це не «є»; товари, що чекають закупів, відсіює виклик).
 */
export function missingOf(needs, avail) {
  const out = [];
  for (const [pid, g] of needs || []) {
    const a = avail.get(pid);
    if (!(a && a.g > 0) || (a.exact && lacks(g, a))) out.push(pid);
  }
  return out;
}

/** Удома є все для страви: кожен продукт має відомий ненульовий залишок, якого вистачає (як «З того, що є»). */
export function allAtHome(needs, avail) {
  for (const [pid, g] of needs || []) {
    const a = avail.get(pid);
    if (!(a && a.g > 0 && !lacks(g, a))) return false;
  }
  return true;
}

/**
 * Страви з того, що є (10 грудня: лише ті, для яких удома є все): { ready: [{ card, soon }], oneShort: [] }.
 * Страва не йде, якщо хоч одного продукту бракує, або його залишок невідомий чи нульовий. «Запас» (pantry:
 * банка, пляшка, спеції) — не «завжди є вдома»: він теж має бути куплений у Коморі. Вище — ті, що доїдають
 * швидкопсувне й заморожене.
 * needsOf(card) → Map productId → грами.
 */
export function fromHome(cards, avail, productRows, needsOf) {
  const ready = [];
  for (const card of cards) {
    if ((card.stages || ['']).length > 1) continue;
    const needs = needsOf(card);
    if (!needs?.size) continue;
    if (!allAtHome(needs, avail)) continue;
    let soon = 0;
    for (const [pid] of needs) if (avail.get(pid)?.soon) soon += 1;
    ready.push({ card, soon });
  }
  return { ready: ready.sort((a, b) => b.soon - a.soon || a.card.name.localeCompare(b.card.name, 'uk')), oneShort: [] };
}
