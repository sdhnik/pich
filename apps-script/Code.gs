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
  recipes: ['id', 'name', 'category', 'icon', 'stages', 'days', 'active', 'updatedAt'],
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
    if (existed && KOMORA_SHEETS.indexOf(name) < 0) { addMissingColumns(sheet, cols); return; } // аркуш рецептів уже є — лише дописуємо нові колонки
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

/** Нові колонки (наприклад, days) дописуються праворуч, наявні не рухаються. */
function addMissingColumns(sheet, cols) {
  const last = Math.max(1, sheet.getLastColumn());
  const head = sheet.getRange(1, 1, 1, last).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  let at = head.length;
  while (at > 0 && !head[at - 1]) at--;
  cols.forEach(function (c) {
    if (head.indexOf(c) >= 0) return;
    at++;
    sheet.getRange(1, at, sheet.getMaxRows(), 1).setNumberFormat('@');
    sheet.getRange(1, at).setValue(c).setFontWeight('bold');
    head[at - 1] = c;
  });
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
 * Додає рецепти тижневого меню (14 страв). Запускайте вручну з редактора.
 * Рецепти з такими id, що вже є, пропускаються — повторний запуск дописує лише відсутнє.
 */
function seedRecipes() {
  setup();
  const ss = SpreadsheetApp.getActive();
  // Кожен аркуш перевіряємо окремо: якщо попередній запуск обірвався на півдорозі, повторний допише решту.
  const add = function (name, rows, idOf) {
    const sheet = ss.getSheetByName(name);
    // пишемо за заголовками аркуша: колонки могли переставити або дописати
    const cols = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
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

/**
 * Переписує рецепти-приклади наново: видаляє рядки з їхніми id і додає свіжі.
 * Ваші власні рецепти (з іншими id) не чіпає. Правки, зроблені в рядках прикладів, зникнуть.
 */
function resetSeedRecipes() {
  setup();
  const ss = SpreadsheetApp.getActive();
  const ids = {};
  SEED.recipes.forEach(function (r) { ids[r.id] = true; });
  ['recipes', 'ingredients', 'steps'].forEach(function (name) {
    const sheet = ss.getSheetByName(name);
    if (!sheet || sheet.getLastRow() < 2) return;
    const head = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
    const col = head.indexOf(name === 'recipes' ? 'id' : 'recipeId');
    if (col < 0) return;
    const vals = sheet.getRange(2, col + 1, sheet.getLastRow() - 1, 1).getDisplayValues();
    for (let i = vals.length - 1; i >= 0; i--) if (ids[vals[i][0]]) sheet.deleteRow(i + 2);
  });
  seedRecipes();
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
   "id": "shakshuka",
   "name": "Шакшука + сир із ягодами",
   "category": "breakfast",
   "icon": "shakshuka",
   "stages": "",
   "days": "пн",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "oatmeal-bowl",
   "name": "Вівсяна каша з сиром, йогуртом і бананом",
   "category": "breakfast",
   "icon": "oatmeal_bowl",
   "stages": "",
   "days": "вт",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "chicken-soup",
   "name": "Курячий суп із гречкою й капустою",
   "category": "breakfast",
   "icon": "chicken_buckwheat_soup",
   "stages": "Заготовка|Зранку",
   "days": "вт|ср",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "syrnyky",
   "name": "Сирники з йогуртом і ягодами",
   "category": "breakfast",
   "icon": "syrnyky",
   "stages": "",
   "days": "чт",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "lentil-soup",
   "name": "Суп-пюре з сочевиці",
   "category": "breakfast",
   "icon": "lentil_soup",
   "stages": "Заготовка|Зранку",
   "days": "ср|пт",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "salmon",
   "name": "Лосось із бататом, броколі й морквою",
   "category": "lunchbox",
   "icon": "salmon_sweet_potato",
   "stages": "",
   "days": "нд",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "meatballs",
   "name": "Курячі тефтелі з макаронами",
   "category": "lunchbox",
   "icon": "chicken_meatballs",
   "stages": "Тефтелі|Макарони",
   "days": "нд|пн",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "tuna-quinoa",
   "name": "Салат із тунцем, нутом і кіноа",
   "category": "lunchbox",
   "icon": "tuna_quinoa_salad",
   "stages": "Кіноа|Зібрати",
   "days": "нд|ср",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "turkey-rice",
   "name": "Індичка з бурим рисом",
   "category": "lunchbox",
   "icon": "turkey_brown_rice",
   "stages": "",
   "days": "ср",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "bulgur-bowl",
   "name": "Боул із булгуром і кабачком",
   "category": "lunchbox",
   "icon": "lamb_bulgur_bowl",
   "stages": "",
   "days": "ср",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "cinnabon",
   "name": "Сінабон + скрембл із помідорами",
   "category": "weekend",
   "icon": "cinnamon_roll",
   "stages": "",
   "days": "сб",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "chicken-couscous",
   "name": "Курка з печерицями й кус-кусом",
   "category": "weekend",
   "icon": "chicken_couscous",
   "stages": "",
   "days": "сб",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "baked-oatmeal",
   "name": "Запечена вівсянка з бананом і сиром",
   "category": "weekend",
   "icon": "baked_oatmeal",
   "stages": "Змішати|Запекти",
   "days": "сб|нд",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "crepes",
   "name": "Млинці з кленовим сиропом і skyr",
   "category": "weekend",
   "icon": "crepes",
   "stages": "",
   "days": "нд",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  }
 ],
 "ingredients": [
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "1",
   "productId": "",
   "name": "Яйця",
   "qty": "4 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "2",
   "productId": "",
   "name": "Passata Mitsides",
   "qty": "250 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "3",
   "productId": "",
   "name": "Перець солодкий",
   "qty": "1 шт.",
   "note": "~150 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "4",
   "productId": "",
   "name": "Цибуля",
   "qty": "0,5 шт.",
   "note": "~60 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "5",
   "productId": "",
   "name": "Часник",
   "qty": "1 зуб.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "7",
   "productId": "",
   "name": "Edam Light",
   "qty": "30 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Тортилья цільнозернова",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "9",
   "productId": "",
   "name": "Кисломолочний сир 5%",
   "qty": "150 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "10",
   "productId": "",
   "name": "Ягоди",
   "qty": "жменя",
   "note": "~100 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "11",
   "productId": "",
   "name": "Мед",
   "qty": "1 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "12",
   "productId": "",
   "name": "Кмин або паприка",
   "qty": "0,5 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "13",
   "productId": "",
   "name": "Сіль",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "14",
   "productId": "",
   "name": "Перець мелений",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "1",
   "productId": "",
   "name": "Вівсяні пластівці",
   "qty": "100 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "2",
   "productId": "",
   "name": "Кисломолочний сир 5%",
   "qty": "150 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "3",
   "productId": "",
   "name": "Грецький йогурт 2%",
   "qty": "250 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "4",
   "productId": "",
   "name": "Банан",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "5",
   "productId": "",
   "name": "Мед",
   "qty": "1 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Ізюм",
   "qty": "жменя",
   "note": "~25 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "7",
   "productId": "",
   "name": "Горіхи",
   "qty": "жменя",
   "note": "~25 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Сіль",
   "qty": "дрібка",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "1",
   "productId": "",
   "name": "Куряче філе",
   "qty": "150 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "2",
   "productId": "",
   "name": "Гречка",
   "qty": "50 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "3",
   "productId": "",
   "name": "Капуста білокачанна",
   "qty": "150 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "4",
   "productId": "",
   "name": "Морква",
   "qty": "1 шт.",
   "note": "~80 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "5",
   "productId": "",
   "name": "Цибуля",
   "qty": "0,5 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "6",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "7",
   "productId": "",
   "name": "Лавровий лист",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "8",
   "productId": "",
   "name": "Сіль",
   "qty": "0,5 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "9",
   "productId": "",
   "name": "Перець мелений",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "10",
   "productId": "",
   "name": "Кріп",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Зранку",
   "order": "1",
   "productId": "",
   "name": "Суп із гречкою",
   "qty": "1 порція",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Зранку",
   "order": "2",
   "productId": "",
   "name": "Яйця",
   "qty": "2 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Зранку",
   "order": "3",
   "productId": "",
   "name": "Тортилья цільнозернова",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Зранку",
   "order": "4",
   "productId": "",
   "name": "Edam Light",
   "qty": "30 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "1",
   "productId": "",
   "name": "Кисломолочний сир 5%",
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
   "note": "~40 г",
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
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "10",
   "productId": "",
   "name": "Ваніль або кориця",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": "true"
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
   "name": "Passata Mitsides",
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
   "name": "Лимон",
   "qty": "1 ч. л. соку",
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
   "stage": "Заготовка",
   "order": "10",
   "productId": "",
   "name": "Перець мелений",
   "qty": "",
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
   "name": "Яйця",
   "qty": "2 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Зранку",
   "order": "3",
   "productId": "",
   "name": "Тортилья цільнозернова",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Зранку",
   "order": "4",
   "productId": "",
   "name": "Грецький йогурт 2%",
   "qty": "2 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "1",
   "productId": "",
   "name": "Лосось",
   "qty": "150 г",
   "note": "філе, розморожене",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "2",
   "productId": "",
   "name": "Батат",
   "qty": "350 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "3",
   "productId": "",
   "name": "Броколі",
   "qty": "200 г",
   "note": "можна заморожену",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "4",
   "productId": "",
   "name": "Морква",
   "qty": "1 шт.",
   "note": "велика, ~100 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "5",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1,5 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Лимон",
   "qty": "0,5 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "7",
   "productId": "",
   "name": "Грецький йогурт 2%",
   "qty": "100 г",
   "note": "для соусу",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Сухі трави",
   "qty": "1 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "9",
   "productId": "",
   "name": "Сіль",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "10",
   "productId": "",
   "name": "Перець мелений",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "11",
   "productId": "",
   "name": "Кріп",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "1",
   "productId": "",
   "name": "Курячий фарш",
   "qty": "250 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "2",
   "productId": "",
   "name": "Цибуля",
   "qty": "0,5 шт.",
   "note": "~50 г, натерта",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "3",
   "productId": "",
   "name": "Часник",
   "qty": "1 зуб.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "4",
   "productId": "",
   "name": "Вівсяні пластівці",
   "qty": "2 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "5",
   "productId": "",
   "name": "Passata Mitsides",
   "qty": "300 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "6",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "7",
   "productId": "",
   "name": "Сіль",
   "qty": "0,5 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "8",
   "productId": "",
   "name": "Орегано",
   "qty": "0,5 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "9",
   "productId": "",
   "name": "Перець мелений",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Макарони",
   "order": "1",
   "productId": "",
   "name": "Макарони Melissa Whole-Wheat",
   "qty": "120 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Макарони",
   "order": "2",
   "productId": "",
   "name": "Курячі тефтелі в соусі",
   "qty": "1 контейнер",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Макарони",
   "order": "3",
   "productId": "",
   "name": "Edam Light",
   "qty": "20 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Макарони",
   "order": "4",
   "productId": "",
   "name": "Огірок",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Макарони",
   "order": "5",
   "productId": "",
   "name": "Помідор",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Кіноа",
   "order": "1",
   "productId": "",
   "name": "Кіноа",
   "qty": "90 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "1",
   "productId": "",
   "name": "Кіноа варена",
   "qty": "уся",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "2",
   "productId": "",
   "name": "Тунець у власному соку",
   "qty": "2 банки",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "3",
   "productId": "",
   "name": "Нут консервований",
   "qty": "0,5 банки",
   "note": "~120 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "4",
   "productId": "",
   "name": "Перець солодкий",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "5",
   "productId": "",
   "name": "Огірок",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "6",
   "productId": "",
   "name": "Авокадо",
   "qty": "0,5 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "7",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1,5 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "8",
   "productId": "",
   "name": "Лимон",
   "qty": "0,5 шт.",
   "note": "сік",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "9",
   "productId": "",
   "name": "Петрушка",
   "qty": "пучечок",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "10",
   "productId": "",
   "name": "Сіль",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "11",
   "productId": "",
   "name": "Перець мелений",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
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
   "note": "",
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
   "name": "Лимон",
   "qty": "1 ч. л. соку",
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
   "note": "для соусу",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Квашена капуста",
   "qty": "3–4 ст. л.",
   "note": "~100 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "9",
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
   "order": "10",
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
   "order": "11",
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
   "order": "12",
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
   "order": "13",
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
   "order": "14",
   "productId": "",
   "name": "Петрушка",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "1",
   "productId": "",
   "name": "Сінабон",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "2",
   "productId": "",
   "name": "Яйця",
   "qty": "3 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "3",
   "productId": "",
   "name": "Помідор",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "4",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "5",
   "productId": "",
   "name": "Кава",
   "qty": "1 чашка",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Сіль",
   "qty": "дрібка",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "1",
   "productId": "",
   "name": "Куряче філе",
   "qty": "200 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "2",
   "productId": "",
   "name": "Печериці",
   "qty": "150 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "3",
   "productId": "",
   "name": "Кабачок",
   "qty": "0,5 шт.",
   "note": "~150 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "4",
   "productId": "",
   "name": "Цибуля",
   "qty": "0,5 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "5",
   "productId": "",
   "name": "Часник",
   "qty": "1 зуб.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1,5 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "7",
   "productId": "",
   "name": "Кус-кус",
   "qty": "110 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Лимон",
   "qty": "0,5 шт.",
   "note": "цедра й сік",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "9",
   "productId": "",
   "name": "Листя салату",
   "qty": "порція",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "10",
   "productId": "",
   "name": "Огірок",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "11",
   "productId": "",
   "name": "Помідор",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "12",
   "productId": "",
   "name": "Паприка",
   "qty": "0,5 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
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
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "14",
   "productId": "",
   "name": "Сіль",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "15",
   "productId": "",
   "name": "Перець мелений",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "1",
   "productId": "",
   "name": "Вівсяні пластівці",
   "qty": "100 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "2",
   "productId": "",
   "name": "Банан",
   "qty": "1 шт.",
   "note": "стиглий",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "3",
   "productId": "",
   "name": "Яйце",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "4",
   "productId": "",
   "name": "Молоко 1,5%",
   "qty": "150 мл",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "5",
   "productId": "",
   "name": "Кисломолочний сир 5%",
   "qty": "150 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "6",
   "productId": "",
   "name": "Мед",
   "qty": "1 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "7",
   "productId": "",
   "name": "Ізюм",
   "qty": "жменя",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "8",
   "productId": "",
   "name": "Горіхи",
   "qty": "жменя",
   "note": "~20 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "9",
   "productId": "",
   "name": "Кориця",
   "qty": "0,5 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "10",
   "productId": "",
   "name": "Сіль",
   "qty": "дрібка",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Запекти",
   "order": "1",
   "productId": "",
   "name": "Вівсянка у формі",
   "qty": "1 форма",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "crepes",
   "stage": "",
   "order": "1",
   "productId": "",
   "name": "Млинці готові",
   "qty": "порція",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "crepes",
   "stage": "",
   "order": "2",
   "productId": "",
   "name": "Skyr або грецький йогурт",
   "qty": "200 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "crepes",
   "stage": "",
   "order": "3",
   "productId": "",
   "name": "Ягоди",
   "qty": "жменя",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "crepes",
   "stage": "",
   "order": "4",
   "productId": "",
   "name": "Кленовий сироп",
   "qty": "2 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  }
 ],
 "steps": [
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "1",
   "text": "На олії обсмаж нарізані цибулю й перець **5 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "300",
   "timerLabel": "Цибуля й перець",
   "kind": "wait",
   "items": "Оливкова олія=1 ст. л.; Цибуля=0,5 шт.; Перець солодкий=1 шт."
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "2",
   "text": "Додай часник і спеції, перемішай.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Часник=1 зуб.; Кмин або паприка=0,5 ч. л.; Перець мелений"
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "3",
   "text": "Влий пасату, посоли й прогрій **3–4 хв**, поки трохи не загусне.",
   "tip": "",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Соус",
   "kind": "wait",
   "items": "Passata Mitsides=250 г; Сіль"
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "4",
   "text": "Зроби ложкою **4 заглибини** й вбий у них яйця. Накрий кришкою і готуй **5–6 хв** на слабкому вогні.",
   "tip": "Білок має схопитися, а жовток лишитися м'яким.",
   "group": "",
   "timerSec": "300",
   "timerLabel": "Яйця",
   "kind": "parallel",
   "items": "Яйця=4 шт."
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "5",
   "text": "Сир перемішай з ягодами й медом.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Кисломолочний сир 5%=150 г; Ягоди=жменя; Мед=1 ч. л."
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "6",
   "text": "Прогрій тортилью. Шакшуку посип тертим Edam — і до столу.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Тортилья цільнозернова=1 шт.; Edam Light=30 г"
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "1",
   "text": "Пластівці з ізюмом і сіллю залий **250 мл води** й вари **4–5 хв**, помішуючи.",
   "tip": "",
   "group": "",
   "timerSec": "240",
   "timerLabel": "Каша",
   "kind": "wait",
   "items": "Вівсяні пластівці=100 г; Ізюм=жменя; Сіль=дрібка"
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "2",
   "text": "Зніми з вогню й дай постояти **2 хв**.",
   "tip": "Пауза потрібна, щоб сир не звернувся.",
   "group": "",
   "timerSec": "120",
   "timerLabel": "Пауза",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "3",
   "text": "Вмішай сир.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Кисломолочний сир 5%=150 г"
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "4",
   "text": "Зверху поклади йогурт, нарізаний банан, мед і подрібнені горіхи.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Грецький йогурт 2%=250 г; Банан=1 шт.; Мед=1 ст. л.; Горіхи=жменя"
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "1",
   "text": "Курку залий **800 мл холодної води**, доведи до кипіння й зніми піну.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Куряче філе=150 г"
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "2",
   "text": "Вари курку **15 хв**.",
   "tip": "Поки вариться — наріж цибулю й моркву, нашаткуй капусту.",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Курка",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "3",
   "text": "Вийми курку й поріж кубиками.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "4",
   "text": "На олії обсмаж цибулю й моркву **3 хв** і переклади в бульйон.",
   "tip": "",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Засмажка",
   "kind": "wait",
   "items": "Оливкова олія=1 ч. л.; Цибуля=0,5 шт.; Морква=1 шт."
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "5",
   "text": "Додай промиту гречку й лавровий лист і вари **10 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "600",
   "timerLabel": "Гречка",
   "kind": "wait",
   "items": "Гречка=50 г; Лавровий лист=1 шт."
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "6",
   "text": "Кинь нашатковану капусту й вари ще **7–8 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "420",
   "timerLabel": "Капуста",
   "kind": "wait",
   "items": "Капуста білокачанна=150 г"
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Заготовка",
   "order": "7",
   "text": "Поверни курку, посоли, поперчи й додай кріп.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Сіль=0,5 ч. л.; Перець мелений; Кріп"
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Зранку",
   "order": "1",
   "text": "Постав варитися **2 яйця** — **9 хв** після закипання.",
   "tip": "",
   "group": "",
   "timerSec": "540",
   "timerLabel": "Яйця",
   "kind": "parallel",
   "items": "Яйця=2 шт."
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Зранку",
   "order": "2",
   "text": "Розігрій суп на середньому вогні **5 хв**, помішуючи.",
   "tip": "",
   "group": "",
   "timerSec": "300",
   "timerLabel": "Суп",
   "kind": "wait",
   "items": "Суп із гречкою=1 порція"
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Зранку",
   "order": "3",
   "text": "Тортилью з Edam прогрій на сухій сковороді **2 хв**, поки сир не розплавиться.",
   "tip": "",
   "group": "",
   "timerSec": "120",
   "timerLabel": "Тортилья",
   "kind": "wait",
   "items": "Тортилья цільнозернова=1 шт.; Edam Light=30 г"
  },
  {
   "recipeId": "chicken-soup",
   "stage": "Зранку",
   "order": "4",
   "text": "Злий окріп, залий яйця холодною водою й очисть.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Яйця=2 шт."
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
   "items": "Кисломолочний сир 5%=250 г; Яйце=1 шт.; Мед=1 ч. л.; Сіль=дрібка; Ваніль або кориця"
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
   "items": "Червона сочевиця=80 г; Passata Mitsides=3 ст. л."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Заготовка",
   "order": "4",
   "text": "Посоли, поперчи, збий блендером і влий лимонний сік.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Сіль=0,5 ч. л.; Перець мелений; Лимон=1 ч. л. соку"
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Зранку",
   "order": "1",
   "text": "Постав варитися **2 яйця** — **9 хв** після закипання.",
   "tip": "",
   "group": "",
   "timerSec": "540",
   "timerLabel": "Яйця",
   "kind": "parallel",
   "items": "Яйця=2 шт."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Зранку",
   "order": "2",
   "text": "Розігрій суп на середньому вогні **4–5 хв**, помішуючи.",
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
   "order": "3",
   "text": "Перелий у тарілку й поклади зверху йогурт.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Грецький йогурт 2%=2 ст. л."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "Зранку",
   "order": "4",
   "text": "Злий окріп, залий яйця холодною водою й очисть. Поруч — тортилья.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Яйця=2 шт.; Тортилья цільнозернова=1 шт."
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "1",
   "text": "Розігрій духовку до **200 °C**.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "2",
   "text": "Батат і моркву наріж брусками **1,5 см**, змішай з **1 ст. л. олії**, сіллю й травами.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Батат=350 г; Морква=1 шт.; Оливкова олія=1 ст. л.; Сухі трави=1 ч. л.; Сіль"
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "3",
   "text": "Запікай **15 хв**.",
   "tip": "Поки запікається — зроби соус (наступний крок можна відкрити й повернутися).",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Батат",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "4",
   "text": "Поклади на деко броколі й лосось. Рибу посоли, збризни лимоном і рештою олії.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Броколі=200 г; Лосось=150 г; Лимон; Оливкова олія=0,5 ст. л."
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "5",
   "text": "Запікай ще **12–15 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "720",
   "timerLabel": "Лосось",
   "kind": "parallel",
   "items": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "6",
   "text": "Для соусу змішай йогурт із кропом і **1 ч. л. лимонного соку**.",
   "tip": "",
   "group": "Соус",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Грецький йогурт 2%=100 г; Кріп; Лимон=1 ч. л. соку"
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "7",
   "text": "У ланчбокс поклади батат, овочі й лосось, соус — в окремий контейнер.",
   "tip": "В офісі розігрій 1,5–2 хв.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "1",
   "text": "Змішай фарш з цибулею, часником, пластівцями, сіллю, перцем і орегано. Залиш на **10 хв**, щоб пластівці набухли.",
   "tip": "",
   "group": "",
   "timerSec": "600",
   "timerLabel": "Фарш",
   "kind": "wait",
   "items": "Курячий фарш=250 г; Цибуля=0,5 шт.; Часник=1 зуб.; Вівсяні пластівці=2 ст. л.; Сіль=0,5 ч. л.; Орегано=0,5 ч. л.; Перець мелений"
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "2",
   "text": "Зліпи **10–12 кульок**.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "3",
   "text": "На олії обсмаж тефтелі по **2 хв** з кожного боку.",
   "tip": "Переверни, коли таймер покаже половину.",
   "group": "",
   "timerSec": "240",
   "timerLabel": "Тефтелі",
   "kind": "wait",
   "items": "Оливкова олія=1 ст. л."
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "4",
   "text": "Влий пасату й **50 мл води**, посоли. Туши під кришкою **15 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Соус",
   "kind": "wait",
   "items": "Passata Mitsides=300 г"
  },
  {
   "recipeId": "meatballs",
   "stage": "Тефтелі",
   "order": "5",
   "text": "Остуди й переклади в контейнер.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "Макарони",
   "order": "1",
   "text": "Звари макарони за інструкцією, **~10 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "600",
   "timerLabel": "Макарони",
   "kind": "wait",
   "items": "Макарони Melissa Whole-Wheat=120 г"
  },
  {
   "recipeId": "meatballs",
   "stage": "Макарони",
   "order": "2",
   "text": "У ланчбокс: макарони, тефтелі із соусом, зверху тертий Edam.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Курячі тефтелі в соусі; Edam Light=20 г"
  },
  {
   "recipeId": "meatballs",
   "stage": "Макарони",
   "order": "3",
   "text": "Огірок і помідор поклади окремо, свіжими.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Огірок=1 шт.; Помідор=1 шт."
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Кіноа",
   "order": "1",
   "text": "Кіноа промий, залий **180 мл води** й вари **15 хв** під кришкою.",
   "tip": "",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Кіноа",
   "kind": "wait",
   "items": "Кіноа=90 г"
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Кіноа",
   "order": "2",
   "text": "Охолоди й переклади в контейнер.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "1",
   "text": "Наріж перець, огірок і петрушку.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Перець солодкий=1 шт.; Огірок=1 шт.; Петрушка=пучечок"
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "2",
   "text": "Змішай олію з лимонним соком, сіллю й перцем.",
   "tip": "",
   "group": "Заправка",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Оливкова олія=1,5 ст. л.; Лимон=0,5 шт.; Сіль; Перець мелений"
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "3",
   "text": "Збери салат: кіноа, нут, овочі й тунець. Полий заправкою.",
   "tip": "Нут промий, тунець злий.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Кіноа варена; Нут консервований=0,5 банки; Тунець у власному соку=2 банки"
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "Зібрати",
   "order": "4",
   "text": "Авокадо наріж і полий лимоном.",
   "tip": "Авокадо ріж зранку, щоб не потемніло.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Авокадо=0,5 шт."
  },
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
   "items": "Соєвий соус=1 ст. л.; Лимон=1 ч. л. соку"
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
   "tip": "Соус і квашену капусту поклади окремо.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Булгур; Кабачок; Баранячий фарш; Петрушка; Квашена капуста=3–4 ст. л."
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "1",
   "text": "Яйця збий із сіллю.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Яйця=3 шт.; Сіль=дрібка"
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "2",
   "text": "На олії помішуй яйця **2–3 хв** на слабкому вогні.",
   "tip": "",
   "group": "",
   "timerSec": "120",
   "timerLabel": "Скрембл",
   "kind": "wait",
   "items": "Оливкова олія=1 ч. л."
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "3",
   "text": "Наприкінці додай нарізаний помідор.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Помідор=1 шт."
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "4",
   "text": "Їж разом із сінабоном і кавою.",
   "tip": "Без яєць сніданок із самого цукру швидко закінчиться різким голодом.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Сінабон=1 шт.; Кава"
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "1",
   "text": "Кус-кус залий **160 мл окропу** з дрібкою солі й **1 ч. л. олії**. Накрий на **5 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "300",
   "timerLabel": "Кус-кус",
   "kind": "parallel",
   "items": "Кус-кус=110 г; Оливкова олія=1 ч. л.; Сіль=дрібка"
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "2",
   "text": "Курку наріж кубиками, посоли, посип паприкою.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Куряче філе=200 г; Паприка=0,5 ч. л.; Сіль"
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "3",
   "text": "Обсмаж курку на **1 ст. л. олії** **5 хв** і виклади.",
   "tip": "",
   "group": "",
   "timerSec": "300",
   "timerLabel": "Курка",
   "kind": "wait",
   "items": "Оливкова олія=1 ст. л."
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "4",
   "text": "Кус-кус розпуш виделкою, додай цедру й сік лимона та петрушку.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Лимон=0,5 шт.; Петрушка"
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "5",
   "text": "На тій самій сковороді обсмаж цибулю **2 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "120",
   "timerLabel": "Цибуля",
   "kind": "wait",
   "items": "Цибуля=0,5 шт."
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "6",
   "text": "Додай печериці й кабачок і смаж **6 хв**, наприкінці — часник.",
   "tip": "",
   "group": "",
   "timerSec": "360",
   "timerLabel": "Печериці",
   "kind": "wait",
   "items": "Печериці=150 г; Кабачок=0,5 шт.; Часник=1 зуб."
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "7",
   "text": "Поверни курку й прогрій. Подавай із кус-кусом і салатом без олії.",
   "tip": "Це обід перед недільною довгою пробіжкою, тому кус-кусу трохи більше звичайного.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Листя салату=порція; Огірок=1 шт.; Помідор=1 шт."
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "1",
   "text": "Розімни банан виделкою, додай яйце, молоко, мед, корицю й сіль і перемішай.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Банан=1 шт.; Яйце=1 шт.; Молоко 1,5%=150 мл; Мед=1 ст. л.; Кориця=0,5 ч. л.; Сіль=дрібка"
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "2",
   "text": "Вмішай пластівці, сир та ізюм і переклади у форму. Зверху посип горіхами.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Вівсяні пластівці=100 г; Кисломолочний сир 5%=150 г; Ізюм=жменя; Горіхи=жменя"
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Змішати",
   "order": "3",
   "text": "Накрий і постав у холодильник на ніч.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Запекти",
   "order": "1",
   "text": "Розігрій духовку до **180 °C**.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "Запекти",
   "order": "2",
   "text": "Запікай **25 хв**, поки верх не зарум'яниться.",
   "tip": "Поки запікається, прийми душ.",
   "group": "",
   "timerSec": "1500",
   "timerLabel": "Вівсянка",
   "kind": "wait",
   "items": "Вівсянка у формі=1 форма"
  },
  {
   "recipeId": "crepes",
   "stage": "",
   "order": "1",
   "text": "Виклади млинці, поруч поклади skyr і ягоди.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Млинці готові; Skyr або грецький йогурт=200 г; Ягоди=жменя"
  },
  {
   "recipeId": "crepes",
   "stage": "",
   "order": "2",
   "text": "Полий кленовим сиропом.",
   "tip": "Сироп відміряй ложкою, а не лий з пляшки.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Кленовий сироп=2 ст. л."
  }
 ]
};
// SEED:END
