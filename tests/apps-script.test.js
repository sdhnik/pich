// Code.gs у пісочниці з імітацією Google Sheets: setup → seedRecipes → doGet(action=recipes).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildLibrary } from '../src/core/recipes.js';
import { seedRows } from '../src/core/seed.js';

function fakeSheets() {
  const sheets = new Map();
  const mk = (name) => {
    const rows = [];
    const sheet = {
      getName: () => name,
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      getMaxRows: () => 1000,
      setFrozenRows() {},
      getRange(r, c, nr = 1, nc = 1) {
        const range = {
          setNumberFormat: () => range, setFontWeight: () => range,
          setValues(v) { v.forEach((row, i) => { rows[r - 1 + i] = rows[r - 1 + i] || []; row.forEach((x, j) => { rows[r - 1 + i][c - 1 + j] = x; }); }); return range; },
          setValue(x) { return range.setValues([[x]]); },
          getDisplayValues() { return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => String(rows[r - 1 + i]?.[c - 1 + j] ?? ''))); },
        };
        return range;
      },
      deleteRows(start, n) { rows.splice(start - 1, n); },
    };
    sheets.set(name, sheet);
    return sheet;
  };
  const ss = {
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: mk,
    getSheets: () => [...sheets.values()],
    deleteSheet: (s) => sheets.delete(s.getName()),
  };
  return ss;
}

function load() {
  const ss = fakeSheets();
  const props = {};
  const ctx = {
    SpreadsheetApp: { getActive: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    Utilities: { getUuid: () => '12345678-1234-1234-1234-123456789abc' },
    Logger: { log() {} },
    ContentService: { createTextOutput: (t) => ({ setMimeType: () => ({ text: t }) }), MimeType: { JSON: 'json' } },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'), ctx);
  return { ctx, ss, key: () => props.KEY };
}

describe('Apps Script', () => {
  it('приклади записуються й читаються так само, як у застосунку', () => {
    const { ctx, key } = load();
    ctx.seedRecipes();
    ctx.seedRecipes(); // повторний запуск не дублює
    const res = JSON.parse(ctx.doGet({ parameter: { action: 'recipes', key: key() } }).text);
    expect(res.ok).toBe(true);
    expect(res.recipes).toHaveLength(4);
    const fromSheet = buildLibrary(res);
    const fromSeed = buildLibrary(seedRows());
    expect(fromSheet).toEqual(fromSeed);
  });

  it('без ключа — помилка; ping каже, чи є аркуші рецептів', () => {
    const { ctx, key } = load();
    expect(JSON.parse(ctx.doGet({ parameter: { action: 'recipes', key: 'x' } }).text)).toMatchObject({ ok: false, error: 'key' });
    ctx.setup();
    expect(JSON.parse(ctx.doGet({ parameter: { action: 'ping', key: key() } }).text)).toEqual({ ok: true, recipes: true });
  });

  it('обірваний запуск seedRecipes дописується повторним', () => {
    const { ctx, ss, key } = load();
    ctx.seedRecipes();
    const ing = ss.getSheetByName('ingredients');
    ing.deleteRows(2, ing.getLastRow() - 1);
    ctx.seedRecipes();
    const res = JSON.parse(ctx.doGet({ parameter: { action: 'recipes', key: key() } }).text);
    expect(res.recipes).toHaveLength(4);
    expect(res.ingredients).toHaveLength(43);
    expect(res.steps).toHaveLength(24);
  });

  it('жоден текст прикладів не схожий на формулу', () => {
    const { ctx } = load();
    expect(ctx.safeText('+1 ложка')).toBe("'+1 ложка");
    const cells = [...seedRows().ingredients, ...seedRows().steps].flatMap((r) => Object.values(r));
    expect(cells.filter((v) => /^[=+\-@]/.test(v))).toEqual([]);
  });

  it('clearData не чіпає рецепти', () => {
    const { ctx, ss } = load();
    ctx.seedRecipes();
    ctx.clearData();
    expect(ss.getSheetByName('recipes').getLastRow()).toBe(5);
  });
});
