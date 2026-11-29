/**
 * Komora + Книга рецептів — синхронізація з Google Sheets.
 * Один скрипт і одна таблиця для обох застосунків.
 *
 * Як встановити (детально — у README репозиторію):
 *  1. Створіть порожню таблицю Google, відкрийте Розширення → Apps Script.
 *  2. Замініть увесь код цим файлом і збережіть.
 *  3. Виберіть функцію `setup` і натисніть «Виконати». Дозвольте доступ.
 *     У журналі виконання з'явиться ключ — скопіюйте його.
 *  4. Розгортання → Нове розгортання → тип «Веб-додаток»:
 *     виконувати від імені «Я», доступ «Усі». Скопіюйте URL веб-додатка.
 *  5. У Komora: Налаштування → Синхронізація → вставте URL і ключ.
 */

const SHEETS = {
  products: ['id', 'name', 'icon', 'packType', 'packSize', 'unit', 'daysPerPack', 'perWeek', 'storage', 'shelfLifeDays', 'archived', 'deleted', 'updatedAt'],
  events: ['id', 'date', 'productId', 'type', 'value', 'createdAt', 'seq'],
  // Книга рецептів (заповнюєте ви; застосунок лише читає)
  recipes: ['id', 'name', 'category', 'icon', 'stages', 'active', 'updatedAt'],
  ingredients: ['recipeId', 'stage', 'order', 'productId', 'name', 'qty', 'note', 'grams', 'optional'],
  steps: ['recipeId', 'stage', 'order', 'text', 'tip', 'group', 'timerSec', 'timerLabel', 'kind', 'items'],
};

/** Аркуші Комори, які стирає clearData (рецепти не чіпаємо). */
const KOMORA_SHEETS = ['products', 'events'];

/** Створює аркуші й ключ. Безпечно запускати повторно: дані не стираються, ключ не змінюється. */
function setup() {
  const ss = SpreadsheetApp.getActive();
  Object.keys(SHEETS).forEach(function (name) {
    const cols = SHEETS[name];
    const existed = !!ss.getSheetByName(name);
    const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
    if (existed && KOMORA_SHEETS.indexOf(name) < 0) return; // аркуш рецептів уже є — нічого не переписуємо
    sheet.getRange(1, 1, sheet.getMaxRows(), cols.length).setNumberFormat('@'); // усе як текст: дати не перетворюються
    sheet.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  });
  const blank = ss.getSheetByName('Sheet1') || ss.getSheetByName('Аркуш1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 2) ss.deleteSheet(blank);
  const r = ss.getSheetByName('recipes');
  if (r) r.getRange(1, 1, r.getMaxRows(), 1).setNumberFormat('@');

  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('KEY');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '').slice(0, 24);
    props.setProperty('KEY', key);
  }
  Logger.log('Ключ для Komora: ' + key);
}

/** Стирає всі товари й події (заголовки лишаються). Запускайте вручну з редактора. */
function clearData() {
  const ss = SpreadsheetApp.getActive();
  KOMORA_SHEETS.forEach(function (name) {
    const sheet = ss.getSheetByName(name);
    if (sheet && sheet.getLastRow() > 1) sheet.deleteRows(2, sheet.getLastRow() - 1);
  });
  Logger.log('Товари й події Комори очищено (рецепти лишились)');
}

/** Коли ви правите товар у таблиці вручну, оновлюємо updatedAt, щоб правка дійшла до телефона. */
function onEdit(e) {
  const sheet = e.range.getSheet();
  if (sheet.getName() === 'recipes') return touchRecipe(e);
  if (sheet.getName() !== 'products' || e.range.getRow() < 2) return;
  const col = SHEETS.products.indexOf('updatedAt') + 1;
  if (e.range.getColumn() === col) return;
  for (let r = e.range.getRow(); r <= e.range.getLastRow(); r++) {
    sheet.getRange(r, col).setValue(new Date().toISOString());
  }
}

/** Правка рецепта вручну → його updatedAt. */
function touchRecipe(e) {
  const sheet = e.range.getSheet();
  if (e.range.getRow() < 2) return;
  const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  const col = head.indexOf('updatedAt') + 1;
  if (!col || e.range.getColumn() === col) return;
  for (let r = e.range.getRow(); r <= e.range.getLastRow(); r++) {
    sheet.getRange(r, col).setValue(new Date().toISOString());
  }
}

/** Читає аркуш за заголовками першого рядка: колонки можна переставляти. */
function readByHeader(sheet) {
  if (!sheet || sheet.getLastRow() < 2 || sheet.getLastColumn() < 1) return [];
  const values = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getDisplayValues();
  const head = values[0].map(function (h) { return String(h).trim(); });
  return values.slice(1).map(function (r) {
    const o = {};
    head.forEach(function (h, i) { if (h) o[h] = r[i]; });
    return o;
  }).filter(function (o) {
    return Object.keys(o).some(function (k) { return String(o[k]).trim() !== ''; });
  });
}

/** Усе для Книги рецептів одним запитом: рецепти, продукти, кроки і довідник Комори (для іконок). */
function recipesPayload() {
  const ss = SpreadsheetApp.getActive();
  const pr = ss.getSheetByName('products');
  const products = pr ? readRows(pr, SHEETS.products, 2)
    .filter(function (p) { return p.id && String(p.deleted).toLowerCase() !== 'true'; })
    .map(function (p) { return { id: p.id, name: p.name, icon: p.icon }; }) : [];
  return {
    ok: true,
    recipes: readByHeader(ss.getSheetByName('recipes')),
    ingredients: readByHeader(ss.getSheetByName('ingredients')),
    steps: readByHeader(ss.getSheetByName('steps')),
    products: products,
  };
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function keyOk(key) {
  const real = PropertiesService.getScriptProperties().getProperty('KEY');
  return !!real && key === real;
}

function readRows(sheet, cols, fromRow) {
  const last = sheet.getLastRow();
  if (last < fromRow) return [];
  const values = sheet.getRange(fromRow, 1, last - fromRow + 1, cols.length).getDisplayValues();
  return values.map(function (r) {
    const o = {};
    cols.forEach(function (c, i) { o[c] = r[i]; });
    return o;
  });
}

/** GET: action=ping | action=recipes | action=pull&eventsFrom=N&productsSince=ISO */
function doGet(e) {
  const p = e.parameter || {};
  if (!keyOk(p.key)) return json({ ok: false, error: 'key' });
  if (p.action === 'ping') return json({ ok: true, recipes: !!SpreadsheetApp.getActive().getSheetByName('recipes') });
  if (p.action === 'recipes') {
    if (!SpreadsheetApp.getActive().getSheetByName('recipes')) return json({ ok: false, error: 'setup' });
    return json(recipesPayload());
  }

  const ss = SpreadsheetApp.getActive();
  const ev = ss.getSheetByName('events');
  const pr = ss.getSheetByName('products');
  if (!ev || !pr) return json({ ok: false, error: 'setup' });

  const from = Math.max(0, Number(p.eventsFrom || 0)) + 2;
  const since = String(p.productsSince || '');
  const events = readRows(ev, SHEETS.events, from);
  const products = readRows(pr, SHEETS.products, 2).filter(function (r) { return r.id && String(r.updatedAt) > since; });
  return json({ ok: true, events: events, eventsTotal: Math.max(0, ev.getLastRow() - 1), products: products });
}

/** POST (text/plain): { key, events: [...], products: [...] } */
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, error: 'json' }); }
  if (!keyOk(body.key)) return json({ ok: false, error: 'key' });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActive();
    const ev = ss.getSheetByName('events');
    const pr = ss.getSheetByName('products');
    if (!ev || !pr) return json({ ok: false, error: 'setup' });
    const cell = function (v) { return v === null || v === undefined ? '' : String(v); };

    // Події: лише дописуємо, дублікати за id пропускаємо.
    const have = {};
    readRows(ev, ['id'], 2).forEach(function (r) { have[r.id] = true; });
    const evRows = (body.events || [])
      .filter(function (x) { return x && x.id && !have[x.id]; })
      .map(function (x) { have[x.id] = true; return SHEETS.events.map(function (c) { return cell(x[c]); }); });
    if (evRows.length) {
      ev.getRange(ev.getLastRow() + 1, 1, evRows.length, SHEETS.events.length).setNumberFormat('@').setValues(evRows);
    }

    // Товари: новіший updatedAt перемагає.
    const rows = readRows(pr, SHEETS.products, 2);
    const index = {};
    rows.forEach(function (r, i) { index[r.id] = { row: i + 2, updatedAt: String(r.updatedAt) }; });
    let upserted = 0;
    (body.products || []).forEach(function (p) {
      if (!p || !p.id) return;
      const values = [SHEETS.products.map(function (c) { return cell(p[c]); })];
      const hit = index[p.id];
      if (hit) {
        if (hit.updatedAt >= String(p.updatedAt)) return;
        pr.getRange(hit.row, 1, 1, SHEETS.products.length).setNumberFormat('@').setValues(values);
      } else {
        const row = pr.getLastRow() + 1;
        pr.getRange(row, 1, 1, SHEETS.products.length).setNumberFormat('@').setValues(values);
        index[p.id] = { row: row, updatedAt: String(p.updatedAt) };
      }
      upserted++;
    });

    return json({ ok: true, eventsAdded: evRows.length, productsUpserted: upserted });
  } finally {
    lock.releaseLock();
  }
}

/**
 * Додає чотири рецепти-приклади (Індичка з бурим рисом, Боул із булгуром, Суп-пюре з сочевиці, Сирники).
 * Запускайте вручну з редактора один раз. Рецепти з такими id, що вже є, пропускаються.
 */
function seedRecipes() {
  setup();
  const ss = SpreadsheetApp.getActive();
  // Кожен аркуш перевіряємо окремо: якщо попередній запуск обірвався на півдорозі, повторний допише решту.
  const add = function (name, rows, idOf) {
    const sheet = ss.getSheetByName(name);
    const cols = SHEETS[name];
    const have = {};
    readByHeader(sheet).forEach(function (r) { have[idOf(r)] = true; });
    const values = rows.filter(function (r) { return !have[idOf(r)]; })
      .map(function (r) { return cols.map(function (c) { return safeText(r[c]); }); });
    if (values.length) sheet.getRange(sheet.getLastRow() + 1, 1, values.length, cols.length).setNumberFormat('@').setValues(values);
    return values.length;
  };
  const n = add('recipes', SEED.recipes, function (r) { return r.id; });
  const i = add('ingredients', SEED.ingredients, function (r) { return r.recipeId; });
  const s = add('steps', SEED.steps, function (r) { return r.recipeId; });
  Logger.log('Додано: рецептів ' + n + ', продуктів ' + i + ', кроків ' + s);
}

/** Текст, що починається з = + - @, таблиця прийняла б за формулу — ставимо апостроф. */
function safeText(v) {
  const s = v === undefined || v === null ? '' : String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

// SEED:BEGIN — згенеровано з src/core/seed.js (npm run seed:gs), не правте вручну
const SEED = {
 "recipes": [
  {
   "id": "turkey-rice",
   "name": "Індичка з бурим рисом",
   "category": "lunchbox",
   "icon": "turkey_brown_rice",
   "stages": "",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "bulgur-bowl",
   "name": "Боул із булгуром і кабачком",
   "category": "lunchbox",
   "icon": "lamb_bulgur_bowl",
   "stages": "",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "lentil-soup",
   "name": "Суп-пюре з сочевиці",
   "category": "breakfast",
   "icon": "lentil_soup",
   "stages": "Заготовка|Зранку",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "syrnyky",
   "name": "Сирники з йогуртом",
   "category": "breakfast",
   "icon": "syrnyky",
   "stages": "",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  }
 ],
 "ingredients": [
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "1",
   "productId": "",
   "name": "Філе індички",
   "qty": "250 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "2",
   "productId": "",
   "name": "Бурий рис",
   "qty": "100 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "3",
   "productId": "",
   "name": "Броколі",
   "qty": "200 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "4",
   "productId": "",
   "name": "Морква",
   "qty": "1 шт.",
   "note": "~100 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "5",
   "productId": "",
   "name": "Цибуля",
   "qty": "0,5 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Часник",
   "qty": "1 зуб.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "7",
   "productId": "",
   "name": "Імбир",
   "qty": "2 см",
   "note": "",
   "grams": "",
   "optional": "true"
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Соєвий соус",
   "qty": "1,5 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "9",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1,5 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "10",
   "productId": "",
   "name": "Лимонний сік",
   "qty": "1 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "1",
   "productId": "",
   "name": "Баранячий фарш",
   "qty": "150 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "2",
   "productId": "",
   "name": "Курячий фарш",
   "qty": "150 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "3",
   "productId": "",
   "name": "Булгур",
   "qty": "90 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "4",
   "productId": "",
   "name": "Кабачок",
   "qty": "1 шт.",
   "note": "~200 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "5",
   "productId": "",
   "name": "Цибуля",
   "qty": "0,5 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Часник",
   "qty": "2,5 зуб.",
   "note": "2 у фарш + 0,5 у соус",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "7",
   "productId": "",
   "name": "Грецький йогурт 2%",
   "qty": "100 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "9",
   "productId": "",
   "name": "Кмин",
   "qty": "1 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "10",
   "productId": "",
   "name": "Паприка",
   "qty": "0,5 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "11",
   "productId": "",
   "name": "Сіль",
   "qty": "0,5 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "12",
   "productId": "",
   "name": "Кріп",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "13",
   "productId": "",
   "name": "Петрушка",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "1",
   "productId": "",
   "name": "Червона сочевиця",
   "qty": "80 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "2",
   "productId": "",
   "name": "Морква",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "3",
   "productId": "",
   "name": "Цибуля",
   "qty": "0,5 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "4",
   "productId": "",
   "name": "Часник",
   "qty": "1 зуб.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "5",
   "productId": "",
   "name": "Пасата",
   "qty": "3 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "6",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "7",
   "productId": "",
   "name": "Лимонний сік",
   "qty": "1 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "8",
   "productId": "",
   "name": "Кмин",
   "qty": "1 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "9",
   "productId": "",
   "name": "Сіль",
   "qty": "0,5 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Зранку",
   "order": "1",
   "productId": "",
   "name": "Суп-пюре з сочевиці",
   "qty": "1 порція",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Зранку",
   "order": "2",
   "productId": "",
   "name": "Грецький йогурт 2%",
   "qty": "1 ст. л.",
   "note": "",
   "grams": "",
   "optional": "true"
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "1",
   "productId": "",
   "name": "Кисломолочний сир",
   "qty": "250 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "2",
   "productId": "",
   "name": "Яйце",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "3",
   "productId": "",
   "name": "Вівсяні пластівці",
   "qty": "4 ст. л.",
   "note": "ще 1 ст. л., якщо липне",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "4",
   "productId": "",
   "name": "Мед",
   "qty": "1 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "5",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Грецький йогурт 2%",
   "qty": "150 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "7",
   "productId": "",
   "name": "Ягоди",
   "qty": "жменя",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Банан",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "9",
   "productId": "",
   "name": "Сіль",
   "qty": "дрібка",
   "note": "",
   "grams": "",
   "optional": ""
  }
 ],
 "steps": [
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "1",
   "text": "Рис промий, залий **250 мл води** й вари **30–35 хв** під кришкою.",
   "tip": "",
   "group": "",
   "timerSec": "1800",
   "timerLabel": "Рис",
   "kind": "parallel",
   "items": "Бурий рис=100 г"
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "2",
   "text": "Індичку наріж смужками й змішай з **0,5 ст. л. соєвого соусу**.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Філе індички=250 г; Соєвий соус=0,5 ст. л."
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "3",
   "text": "На сильному вогні обсмаж індичку на олії **4–5 хв** і виклади.",
   "tip": "",
   "group": "",
   "timerSec": "240",
   "timerLabel": "Індичка",
   "kind": "wait",
   "items": "Філе індички; Оливкова олія=1,5 ст. л. на все смаження"
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "4",
   "text": "На тій самій сковороді обсмаж цибулю й моркву **3 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Цибуля й морква",
   "kind": "wait",
   "items": "Цибуля=0,5 шт.; Морква=1 шт."
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "5",
   "text": "Додай броколі, часник та імбир і смаж ще **3–4 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Броколі",
   "kind": "wait",
   "items": "Броколі=200 г; Часник=1 зуб.; Імбир=2 см"
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "6",
   "text": "Поверни індичку, влий решту соєвого соусу й лимонний сік, прогрій **1 хв**.",
   "tip": "Не досолюй: соєвий соус уже солоний.",
   "group": "",
   "timerSec": "60",
   "timerLabel": "Прогріти",
   "kind": "wait",
   "items": "Соєвий соус=1 ст. л.; Лимонний сік=1 ч. л."
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "1",
   "text": "Булгур залий **180 мл окропу** з дрібкою солі, накрий і залиш на **15 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Булгур",
   "kind": "parallel",
   "items": "Булгур=90 г; Сіль=дрібка"
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "2",
   "text": "На сухій сковороді обсмаж обидва фарші з цибулею **8–10 хв**, розбиваючи лопаткою на крихту.",
   "tip": "Олії не треба: баранина дає достатньо жиру.",
   "group": "",
   "timerSec": "480",
   "timerLabel": "Фарш",
   "kind": "wait",
   "items": "Баранячий фарш=150 г; Курячий фарш=150 г; Цибуля=0,5 шт."
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "3",
   "text": "Додай до фаршу часник і спеції та смаж ще **1 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "60",
   "timerLabel": "Спеції",
   "kind": "wait",
   "items": "Часник=2 зуб.; Кмин=1 ч. л.; Паприка=0,5 ч. л.; Сіль=0,5 ч. л."
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "4",
   "text": "Кабачок наріж півкружальцями й обсмаж на олії **5 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "300",
   "timerLabel": "Кабачок",
   "kind": "wait",
   "items": "Кабачок=1 шт.; Оливкова олія=1 ч. л."
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "5",
   "text": "Змішай йогурт з тертим часником, кропом і сіллю.",
   "tip": "",
   "group": "Соус",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Грецький йогурт 2%=100 г; Часник=0,5 зуб.; Кріп; Сіль=дрібка"
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "6",
   "text": "У ланчбокс поклади булгур, кабачок, фарш і петрушку.",
   "tip": "Соус поклади окремо.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Булгур; Кабачок; Баранячий фарш; Петрушка"
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "1",
   "text": "На олії обсмаж нарізані цибулю й моркву **4 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "240",
   "timerLabel": "Засмажка",
   "kind": "wait",
   "items": "Оливкова олія=1 ст. л.; Цибуля=0,5 шт.; Морква=1 шт."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "2",
   "text": "Додай часник і кмин та смаж ще **30 с**, помішуючи.",
   "tip": "",
   "group": "",
   "timerSec": "30",
   "timerLabel": "Часник",
   "kind": "wait",
   "items": "Часник=1 зуб.; Кмин=1 ч. л."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "3",
   "text": "Всип промиту сочевицю, додай пасату й **600 мл води**. Вари **15–18 хв**, поки сочевиця не розвариться.",
   "tip": "",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Суп",
   "kind": "wait",
   "items": "Червона сочевиця=80 г; Пасата=3 ст. л."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "4",
   "text": "Посоли, збий блендером, влий лимонний сік. Остуди й переклади в контейнер.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Сіль=0,5 ч. л.; Лимонний сік=1 ч. л."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Зранку",
   "order": "1",
   "text": "Розігрій порцію супу на середньому вогні **4–5 хв**, помішуючи.",
   "tip": "",
   "group": "",
   "timerSec": "240",
   "timerLabel": "Суп",
   "kind": "wait",
   "items": "Суп-пюре з сочевиці=1 порція"
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Зранку",
   "order": "2",
   "text": "Перелий у тарілку, за бажанням додай ложку йогурту.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Грецький йогурт 2%=1 ст. л."
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "1",
   "text": "Змели **4 ст. л. вівсяних пластівців** у борошно.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Вівсяні пластівці=4 ст. л."
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "2",
   "text": "Розітри сир виделкою, додай яйце, мед, сіль і вівсяне борошно.",
   "tip": "Тісто має бути густим. Якщо липне — додай ще 1 ст. л. пластівців.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Кисломолочний сир=250 г; Яйце=1 шт.; Мед=1 ч. л.; Сіль=дрібка"
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "3",
   "text": "Сформуй **6 сирників** мокрими руками.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "4",
   "text": "Смаж на олії на середньому вогні під кришкою **3–4 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Перший бік",
   "kind": "wait",
   "items": "Оливкова олія=1 ст. л."
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "5",
   "text": "Переверни й смаж ще **3–4 хв** під кришкою.",
   "tip": "",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Другий бік",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "6",
   "text": "Подавай з йогуртом, ягодами й бананом.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Грецький йогурт 2%=150 г; Ягоди=жменя; Банан=1 шт."
  }
 ]
};
// SEED:END
