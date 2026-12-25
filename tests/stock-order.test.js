// FAM-061: залишки не залежать від порядку рядків у таблиці. Рядки йдуть через справжній pullRecipes (він має
// передати seq). Числа за спільним журналом звіряє stock-journal.test.js.
import { describe, it, expect } from 'vitest';
import journal from './fixtures/stock-journal.json';
import { pullRecipes } from '../src/sync.js';
import { stockState } from '../src/core/stock.js';

const rng = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const shuffled = (list, seed) => { const R = rng(seed); return list.map((x) => [R(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x); };
const pull = (rows) => pullRecipes({
  status: async () => ({ sheetId: 's', signedIn: true }),
  read: async (tabs) => Object.fromEntries(tabs.map((t) => [t, rows[t] || []])),
});

const stateOf = async (events, date) => {
  const r = await pull({ products: journal.products, events, cooklog: journal.cooklog, freezer: journal.freezer });
  return stockState(r.products, r.events, date, { cooklog: r.cooklog, freezer: r.freezer, inRecipes: new Set(journal.inRecipes) });
};

describe('спільний журнал запасів, рядки не за часом', () => {
  it.each(Object.keys(journal.expected))('на %s: залишки й відкриті упаковки ті самі', async (date) => {
    const want = await stateOf([...journal.events].sort((a, b) => Number(a.seq) - Number(b.seq)), date);
    expect(want.size).toBeGreaterThan(0);
    for (let seed = 0; seed < 20; seed++) {
      expect(await stateOf(seed ? shuffled(journal.events, seed) : [...journal.events].reverse(), date)).toEqual(want);
    }
  });
});
