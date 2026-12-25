// Залишки за спільним синтетичним журналом: той самий файл мають ядро hospoda і Комора. Фіксує поведінку до і після
// переходу на hospoda-core/stock. Події тут за часом запису: рядки в порядку відправки Піч до ядра 1.14 рахує
// інакше, ніж Комора (FAM-061), — цей випадок перевіряють тести ядра.
import { describe, it, expect } from 'vitest';
import journal from './fixtures/stock-journal.json';
import { stockState } from 'hospoda-core/stock';

const events = [...journal.events].sort((a, b) => Number(a.seq) - Number(b.seq));

describe('спільний журнал запасів', () => {
  it.each(Object.keys(journal.expected))('на %s', (date) => {
    const st = stockState(journal.products, events.filter((e) => e.date <= date), date, {
      cooklog: journal.cooklog.filter((c) => c.at.slice(0, 10) <= date), freezer: journal.freezer.filter((f) => f.date <= date), inRecipes: new Set(journal.inRecipes),
    });
    for (const [id, want] of Object.entries(journal.expected[date])) {
      if (want.stock === null) expect(st.get(id).stock).toBe(null); else expect(st.get(id).stock, id).toBeCloseTo(want.stock, 5);
      expect(st.get(id).rate, id).toBeCloseTo(want.rate, 5);
      expect(st.get(id).frozen, id).toBeCloseTo(want.frozen, 5);
    }
  });
});
