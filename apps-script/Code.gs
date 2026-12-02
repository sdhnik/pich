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
  products: ['id', 'name', 'icon', 'packType', 'packSize', 'unit', 'daysPerPack', 'perWeek', 'storage', 'shelfLifeDays', 'archived', 'deleted', 'updatedAt', 'pantry'],
  events: ['id', 'date', 'productId', 'type', 'value', 'createdAt', 'seq'],
  // Книга рецептів (заповнюєте ви; застосунок лише читає)
  recipes: ['id', 'name', 'category', 'icon', 'stages', 'days', 'active', 'updatedAt'],
  ingredients: ['recipeId', 'stage', 'order', 'productId', 'name', 'qty', 'note', 'grams', 'optional'],
  steps: ['recipeId', 'stage', 'order', 'text', 'tip', 'group', 'timerSec', 'timerLabel', 'kind', 'items'],
  // Пише Книга рецептів
  sets: ['id', 'name', 'items', 'days', 'createdAt', 'updatedAt', 'deletedAt'],
  cooklog: ['id', 'at', 'recipeId', 'setId', 'missing', 'used'],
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
    .map(function (p) {
      return { id: p.id, name: p.name, icon: p.icon, packType: p.packType, packSize: p.packSize, unit: p.unit,
        daysPerPack: p.daysPerPack, perWeek: p.perWeek, archived: p.archived, pantry: p.pantry };
    }) : [];
  // Журнал Комори — щоб Книга рецептів сама порахувала, чого вдома може не бути.
  const ev = ss.getSheetByName('events');
  const events = ev ? readRows(ev, ['id', 'date', 'productId', 'type', 'value'], 2).filter(function (e) { return e.id; }) : [];
  return {
    ok: true,
    recipes: readByHeader(ss.getSheetByName('recipes')),
    ingredients: readByHeader(ss.getSheetByName('ingredients')),
    steps: readByHeader(ss.getSheetByName('steps')),
    sets: readByHeader(ss.getSheetByName('sets')).filter(function (x) { return x.id && !x.deletedAt; }),
    products: products,
    events: events,
  };
}

/** Дописує рядки за заголовками аркуша; рядки з id, що вже є, пропускаються. */
function appendNew(sheet, rows) {
  const cols = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  const have = {};
  readByHeader(sheet).forEach(function (r) { have[r.id] = true; });
  const values = rows.filter(function (r) { return r && r.id && !have[r.id] && (have[r.id] = true); })
    .map(function (r) { return cols.map(function (c) { return safeText(r[c]); }); });
  if (values.length) sheet.getRange(sheet.getLastRow() + 1, 1, values.length, cols.length).setNumberFormat('@').setValues(values);
  return values.length;
}

/** Створює або оновлює рядки за id (новіший updatedAt перемагає). */
function upsertById(sheet, rows) {
  const cols = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  const idCol = cols.indexOf('id');
  const upd = cols.indexOf('updatedAt');
  const index = {};
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, cols.length).getDisplayValues().forEach(function (r, i) {
      index[r[idCol]] = { row: i + 2, updatedAt: upd >= 0 ? String(r[upd]) : '' };
    });
  }
  let n = 0;
  rows.forEach(function (x) {
    if (!x || !x.id) return;
    const values = [cols.map(function (c) { return safeText(x[c]); })];
    const hit = index[x.id];
    if (hit && hit.updatedAt > String(x.updatedAt || '')) return;
    const row = hit ? hit.row : sheet.getLastRow() + 1;
    sheet.getRange(row, 1, 1, cols.length).setNumberFormat('@').setValues(values);
    index[x.id] = { row: row, updatedAt: String(x.updatedAt || '') };
    n++;
  });
  return n;
}

/** Зв'язки продуктів рецептів з Коморою: { name, productId } → productId в усіх рядках ingredients з цією назвою. */
function applyLinks(sheet, links) {
  if (!sheet || sheet.getLastRow() < 2 || !links.length) return 0;
  const cols = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  const nameCol = cols.indexOf('name');
  const pidCol = cols.indexOf('productId');
  if (nameCol < 0 || pidCol < 0) return 0;
  const by = {};
  links.forEach(function (l) { if (l && l.name) by[String(l.name).trim().toLowerCase()] = String(l.productId || ''); });
  const range = sheet.getRange(2, 1, sheet.getLastRow() - 1, cols.length);
  const names = range.getDisplayValues();
  let n = 0;
  names.forEach(function (r, i) {
    const pid = by[String(r[nameCol]).trim().toLowerCase()];
    if (pid === undefined || String(r[pidCol]) === pid) return;
    sheet.getRange(i + 2, pidCol + 1).setNumberFormat('@').setValue(pid);
    n++;
  });
  return n;
}

/** POST від Книги рецептів: { key, recipesApp: true, cooklog, sets, links }. */
function recipesPost(body) {
  const ss = SpreadsheetApp.getActive();
  const log = ss.getSheetByName('cooklog');
  const sets = ss.getSheetByName('sets');
  if (!log || !sets) return json({ ok: false, error: 'setup' });
  return json({
    ok: true,
    cooklogAdded: appendNew(log, body.cooklog || []),
    setsUpserted: upsertById(sets, body.sets || []),
    linksApplied: applyLinks(ss.getSheetByName('ingredients'), body.links || []),
  });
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

/** GET: action=ping | action=recipes | action=pull&eventsFrom=N&productsSince=ISO&cooklogFrom=N */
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
  // Журнал готування Книги рецептів — Комора уточнює з нього швидкість споживання.
  const log = ss.getSheetByName('cooklog');
  const cooklog = log ? readByHeader(log).slice(Math.max(0, Number(p.cooklogFrom || 0))) : [];
  return json({
    ok: true, events: events, eventsTotal: Math.max(0, ev.getLastRow() - 1), products: products,
    cooklog: cooklog, cooklogTotal: log ? Math.max(0, log.getLastRow() - 1) : 0,
  });
}

/** POST (text/plain): { key, events: [...], products: [...] } */
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, error: 'json' }); }
  if (!keyOk(body.key)) return json({ ok: false, error: 'key' });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (body.recipesApp) return recipesPost(body);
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
   "name": "Курячий суп із гречкою + яйця й тортилья",
   "category": "breakfast",
   "icon": "chicken_buckwheat_soup",
   "stages": "",
   "days": "ср",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "syrnyky",
   "name": "Сирники + йогурт із ягодами",
   "category": "breakfast",
   "icon": "syrnyky",
   "stages": "",
   "days": "чт",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "lentil-soup",
   "name": "Суп-пюре з сочевиці + яйця й тортилья",
   "category": "breakfast",
   "icon": "lentil_soup",
   "stages": "",
   "days": "пт",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "salmon",
   "name": "Лосось із бататом, броколі й морквою",
   "category": "lunchbox",
   "icon": "salmon_sweet_potato",
   "stages": "",
   "days": "пн",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "meatballs",
   "name": "Курячі тефтелі в томатному соусі з макаронами",
   "category": "lunchbox",
   "icon": "chicken_meatballs",
   "stages": "",
   "days": "вт",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "tuna-quinoa",
   "name": "Салат із тунцем, нутом і кіноа",
   "category": "lunchbox",
   "icon": "tuna_quinoa_salad",
   "stages": "",
   "days": "ср",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "turkey-rice",
   "name": "Індичка з бурим рисом і овочами",
   "category": "lunchbox",
   "icon": "turkey_brown_rice",
   "stages": "",
   "days": "чт",
   "active": "true",
   "updatedAt": "2026-11-29T00:00:00.000Z"
  },
  {
   "id": "bulgur-bowl",
   "name": "Боул із баранини й курки з булгуром",
   "category": "lunchbox",
   "icon": "lamb_bulgur_bowl",
   "stages": "",
   "days": "пт",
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
   "name": "Курка з печерицями й кус-кус із лимоном",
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
   "stages": "",
   "days": "нд",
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
   "qty": "½ шт.",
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
   "qty": "½ ч. л.",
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
   "stage": "",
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
   "stage": "",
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
   "stage": "",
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
   "stage": "",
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
   "stage": "",
   "order": "5",
   "productId": "",
   "name": "Цибуля",
   "qty": "½ шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Яйця",
   "qty": "2 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "7",
   "productId": "",
   "name": "Тортилья цільнозернова",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Edam Light",
   "qty": "30 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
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
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "10",
   "productId": "",
   "name": "Лавровий лист",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "11",
   "productId": "",
   "name": "Сіль",
   "qty": "½ ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "12",
   "productId": "",
   "name": "Перець мелений",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-soup",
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
   "stage": "",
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
   "stage": "",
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
   "stage": "",
   "order": "3",
   "productId": "",
   "name": "Цибуля",
   "qty": "½ шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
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
   "stage": "",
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
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Яйця",
   "qty": "2 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "7",
   "productId": "",
   "name": "Тортилья цільнозернова",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Грецький йогурт 2%",
   "qty": "2 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "9",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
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
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "11",
   "productId": "",
   "name": "Кмин",
   "qty": "1 ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "12",
   "productId": "",
   "name": "Сіль",
   "qty": "½ ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "13",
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
   "qty": "½ шт.",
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
   "stage": "",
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
   "stage": "",
   "order": "2",
   "productId": "",
   "name": "Цибуля",
   "qty": "½ шт.",
   "note": "~50 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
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
   "stage": "",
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
   "stage": "",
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
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Макарони Melissa Whole-Wheat",
   "qty": "120 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "7",
   "productId": "",
   "name": "Edam Light",
   "qty": "20 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Огірок",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "9",
   "productId": "",
   "name": "Помідор",
   "qty": "1 шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "10",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1 ст. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "11",
   "productId": "",
   "name": "Сіль",
   "qty": "½ ч. л.",
   "note": "і трохи в соус",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "12",
   "productId": "",
   "name": "Орегано",
   "qty": "½ ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "13",
   "productId": "",
   "name": "Перець мелений",
   "qty": "",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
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
   "stage": "",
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
   "stage": "",
   "order": "3",
   "productId": "",
   "name": "Нут консервований",
   "qty": "½ банки",
   "note": "~120 г",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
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
   "stage": "",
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
   "stage": "",
   "order": "6",
   "productId": "",
   "name": "Авокадо",
   "qty": "½ шт.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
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
   "stage": "",
   "order": "8",
   "productId": "",
   "name": "Лимон",
   "qty": "½ шт.",
   "note": "сік",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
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
   "stage": "",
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
   "stage": "",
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
   "qty": "½ шт.",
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
   "qty": "½ шт.",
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
   "note": "2 у фарш + ½ у соус",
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
   "qty": "½ ч. л.",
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
   "qty": "½ ч. л.",
   "note": "і дрібка в булгур і соус",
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
   "name": "Кава",
   "qty": "1 чашка",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "5",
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
   "qty": "½ шт.",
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
   "qty": "½ шт.",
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
   "name": "Кус-кус",
   "qty": "110 г",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "7",
   "productId": "",
   "name": "Лимон",
   "qty": "½ шт.",
   "note": "цедра й сік",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "8",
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
   "order": "9",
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
   "order": "10",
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
   "order": "11",
   "productId": "",
   "name": "Оливкова олія",
   "qty": "1,5 ст. л.",
   "note": "½ у кус-кус + 1 для курки",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "12",
   "productId": "",
   "name": "Паприка",
   "qty": "½ ч. л.",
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
   "recipeId": "baked-oatmeal",
   "stage": "",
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
   "stage": "",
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
   "stage": "",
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
   "stage": "",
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
   "stage": "",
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
   "stage": "",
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
   "stage": "",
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
   "stage": "",
   "order": "9",
   "productId": "",
   "name": "Кориця",
   "qty": "½ ч. л.",
   "note": "",
   "grams": "",
   "optional": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "",
   "order": "10",
   "productId": "",
   "name": "Сіль",
   "qty": "дрібка",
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
   "qty": "6–7 шт.",
   "note": "тонкі, без начинки",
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
   "text": "Помий перець, видали насіння й наріж кубиками ~1 см. Цибулю наріж дрібними кубиками, часник подрібни.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Перець солодкий=1 шт.; Цибуля=½ шт.; Часник=1 зуб."
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "2",
   "text": "Розігрій широку сковороду з кришкою на середньому вогні. Додай **1 ст. л. олії**.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Оливкова олія=1 ст. л."
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "3",
   "text": "Обсмаж цибулю й перець **5 хв**, періодично помішуючи. Наприкінці додай часник і **½ ч. л. кмину або паприки**.",
   "tip": "",
   "group": "",
   "timerSec": "300",
   "timerLabel": "Цибуля й перець",
   "kind": "wait",
   "items": "Кмин або паприка=½ ч. л."
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "4",
   "text": "Влий пасату, посоли й поперчи. Готуй без кришки **3–4 хв**, поки соус трохи не загусне.",
   "tip": "",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Соус",
   "kind": "wait",
   "items": "Passata Mitsides=250 г; Сіль; Перець мелений"
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "5",
   "text": "Ложкою зроби в соусі 4 заглибини й по одному розбий у них яйця, не пошкодивши жовтки.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Яйця=4 шт."
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "6",
   "text": "Зменш вогонь до слабкого, накрий кришкою й готуй **5–6 хв**.",
   "tip": "Білки мають схопитися, жовтки — лишитися м’якими.",
   "group": "",
   "timerSec": "300",
   "timerLabel": "Яйця",
   "kind": "parallel",
   "items": ""
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "7",
   "text": "Натри Edam. На сухій сковороді прогрій тортилью **20–30 с з кожного боку**.",
   "tip": "",
   "group": "",
   "timerSec": "40",
   "timerLabel": "Тортилья",
   "kind": "wait",
   "items": "Edam Light=30 г; Тортилья цільнозернова=1 шт."
  },
  {
   "recipeId": "shakshuka",
   "stage": "",
   "order": "8",
   "text": "Перемішай кисломолочний сир, ягоди й **1 ч. л. меду**.",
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
   "order": "9",
   "text": "Зніми шакшуку з вогню, посип тертим Edam і подавай із теплою тортильєю. Сир із ягодами — окремо.",
   "tip": "Білок біля жовтка ще прозорий — потримай під кришкою ще трохи.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "1",
   "text": "Перебери й промий ізюм. Почисть банан і наріж кружальцями, горіхи подрібни, великі грудочки сиру розімни виделкою.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Ізюм=жменя; Банан=1 шт.; Горіхи=жменя; Кисломолочний сир 5%"
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "2",
   "text": "У каструлі з’єднай пластівці, ізюм, **250 мл води** й дрібку солі. Доведи до кипіння на середньому вогні.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Вівсяні пластівці=100 г; Сіль=дрібка"
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "3",
   "text": "Зменш вогонь і вари **4–5 хв**, регулярно помішуючи біля дна.",
   "tip": "",
   "group": "",
   "timerSec": "240",
   "timerLabel": "Каша",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "4",
   "text": "Зніми кашу з вогню й залиш на **2 хв**, щоб трохи охолола й загусла.",
   "tip": "",
   "group": "",
   "timerSec": "120",
   "timerLabel": "Пауза",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "oatmeal-bowl",
   "stage": "",
   "order": "5",
   "text": "Вмішай кисломолочний сир у теплу кашу.",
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
   "order": "6",
   "text": "Переклади в миску. Зверху — йогурт, банан і горіхи, полий **1 ст. л. меду**.",
   "tip": "Після сиру й йогурту кашу не кип’яти.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Грецький йогурт 2%=250 г; Мед=1 ст. л."
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "1",
   "text": "Поклади куряче філе в каструлю, залий **800 мл холодної води** й доведи до кипіння.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Куряче філе=150 г"
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "2",
   "text": "Зніми піну, зменш вогонь до слабкого кипіння й вари курку **15 хв**.",
   "tip": "Бульйон має ледь кипіти, а не вирувати.",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Курка",
   "kind": "parallel",
   "items": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "3",
   "text": "Цибулю наріж дрібними кубиками, моркву натри або наріж соломкою.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Цибуля=½ шт.; Морква=1 шт."
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "4",
   "text": "Тонко нашаткуй капусту. Гречку промий у ситі, кріп подрібни.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Капуста білокачанна=150 г; Гречка=50 г; Кріп"
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "5",
   "text": "На **1 ч. л. олії** обсмаж цибулю й моркву **3 хв**, помішуючи.",
   "tip": "",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Засмажка",
   "kind": "wait",
   "items": "Оливкова олія=1 ч. л."
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "6",
   "text": "Коли продзвенить таймер «Курка», вийми її на дошку й наріж кубиками. Засмажку переклади в бульйон.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "7",
   "text": "Яйця залий холодною водою, доведи до кипіння й вари **9 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "540",
   "timerLabel": "Яйця",
   "kind": "parallel",
   "items": "Яйця=2 шт."
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "8",
   "text": "Додай у бульйон гречку й лавровий лист і вари на слабкому вогні **10 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "600",
   "timerLabel": "Гречка",
   "kind": "wait",
   "items": "Гречка=50 г; Лавровий лист=1 шт."
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "9",
   "text": "Додай капусту й вари ще **7–8 хв**, поки капуста й гречка не стануть м’якими.",
   "tip": "",
   "group": "",
   "timerSec": "420",
   "timerLabel": "Капуста",
   "kind": "parallel",
   "items": "Капуста білокачанна=150 г"
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "10",
   "text": "Злий гарячу воду з яєць, охолоди їх холодною й почисть.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Яйця=2 шт."
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "11",
   "text": "Натри Edam на половину тортильї, склади навпіл і прогрій на сухій сковороді **1–2 хв з кожного боку**.",
   "tip": "",
   "group": "",
   "timerSec": "120",
   "timerLabel": "Тортилья",
   "kind": "wait",
   "items": "Edam Light=30 г; Тортилья цільнозернова=1 шт."
  },
  {
   "recipeId": "chicken-soup",
   "stage": "",
   "order": "12",
   "text": "Поверни курку, додай **½ ч. л. солі**, перець і кріп. Прогрій, вимкни вогонь, вийми лавровий лист. Налий у миску, яйця й тортилью — окремо.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Сіль=½ ч. л.; Перець мелений; Кріп"
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "1",
   "text": "Змели вівсяні пластівці в блендері чи кавомолці в борошно.",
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
   "text": "Злий сироватку, якщо є. Розітри сир виделкою.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Кисломолочний сир 5%=250 г"
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "3",
   "text": "Додай яйце, **1 ч. л. меду**, дрібку солі, за бажанням ваніль чи корицю. Перемішай і всип вівсяне борошно.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Яйце=1 шт.; Мед=1 ч. л.; Сіль=дрібка; Ваніль або кориця"
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "4",
   "text": "Вимішай до густої маси. Якщо липне й не тримає форму, додай ще **1 ст. л. пластівців**.",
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
   "order": "5",
   "text": "Розділи на 6 частин. Мокрими руками сформуй кульки й приплюсни до 1,5–2 см.",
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
   "order": "6",
   "text": "Розігрій сковороду на середньому вогні, розподіли **1 ст. л. олії** й виклади сирники з проміжками.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Оливкова олія=1 ст. л."
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "7",
   "text": "Накрий кришкою й смаж **3–4 хв** з першого боку. Не рухай, поки низ не схопиться.",
   "tip": "",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Перший бік",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "8",
   "text": "Переверни широкою лопаткою й смаж під кришкою ще **3–4 хв**.",
   "tip": "Темніють швидше, ніж прогріваються, — зменш вогонь.",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Другий бік",
   "kind": "parallel",
   "items": ""
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "9",
   "text": "Помий ягоди, наріж банан, виклади йогурт у миску.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Грецький йогурт 2%=150 г; Ягоди=жменя; Банан=1 шт."
  },
  {
   "recipeId": "syrnyky",
   "stage": "",
   "order": "10",
   "text": "Переклади сирники на тарілку й подавай із йогуртом, ягодами й бананом.",
   "tip": "Не притискай сирники лопаткою.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "1",
   "text": "Почисть моркву, цибулю й часник. Моркву наріж дрібно, цибулю — кубиками, часник подрібни.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Морква=1 шт.; Цибуля=½ шт.; Часник=1 зуб."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "2",
   "text": "Перебери сочевицю, промий у ситі й дай стекти.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Червона сочевиця=80 г"
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "3",
   "text": "У каструлі з товстим дном розігрій **1 ст. л. олії**. Обсмаж цибулю й моркву **4 хв**, помішуючи.",
   "tip": "",
   "group": "",
   "timerSec": "240",
   "timerLabel": "Засмажка",
   "kind": "wait",
   "items": "Оливкова олія=1 ст. л."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "4",
   "text": "Додай часник і **1 ч. л. кмину**, смаж ще **30 с**, постійно помішуючи.",
   "tip": "",
   "group": "",
   "timerSec": "30",
   "timerLabel": "Часник",
   "kind": "wait",
   "items": "Кмин=1 ч. л."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "5",
   "text": "Всип сочевицю, додай **3 ст. л. пасати** й **600 мл води**, доведи до кипіння.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Passata Mitsides=3 ст. л."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "6",
   "text": "Зменш вогонь і вари **15–18 хв**, періодично помішуючи, поки сочевиця не розвариться.",
   "tip": "",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Суп",
   "kind": "parallel",
   "items": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "7",
   "text": "Яйця залий холодною водою, доведи до кипіння й вари **9 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "540",
   "timerLabel": "Яйця",
   "kind": "parallel",
   "items": "Яйця=2 шт."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "8",
   "text": "Вичави лимонний сік і підготуй занурювальний блендер.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Лимон=1 ч. л. соку"
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "9",
   "text": "Прогрій тортилью на сухій сковороді **20–30 с з кожного боку**.",
   "tip": "",
   "group": "",
   "timerSec": "40",
   "timerLabel": "Тортилья",
   "kind": "wait",
   "items": "Тортилья цільнозернова=1 шт."
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "10",
   "text": "Коли продзвенить таймер «Яйця», охолоди їх у холодній воді й почисть.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "11",
   "text": "Коли суп готовий, вимкни вогонь, додай **½ ч. л. солі** й перець і збий блендером. Влий **1 ч. л. лимонного соку**.",
   "tip": "Стаціонарним блендером гарячий суп у закритій чаші не збивай.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Сіль=½ ч. л.; Перець мелений"
  },
  {
   "recipeId": "lentil-soup",
   "stage": "",
   "order": "12",
   "text": "Налий суп у миску, зверху **2 ст. л. йогурту**. Подавай з яйцями й тортильєю.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Грецький йогурт 2%=2 ст. л."
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "1",
   "text": "Увімкни духовку на **200 °C**, застели деко пергаментом.",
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
   "text": "Батат і моркву помий, почисть і наріж однаковими брусками ~1,5 см.",
   "tip": "Однаковий розмір — однакова готовність.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Батат=350 г; Морква=1 шт."
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "3",
   "text": "Змішай батат і моркву з **1 ст. л. олії**, сіллю й травами. Розклади одним шаром, лишивши місце для риби й броколі.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Оливкова олія=1 ст. л.; Сухі трави=1 ч. л.; Сіль"
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "4",
   "text": "Броколі помий, розбери на суцвіття й обсуши. Заморожену розділи й прибери лід.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Броколі=200 г"
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "5",
   "text": "Лосось промокни рушником і перевір на кісточки. Вичави лимон, відклади **1 ч. л. соку** для соусу. Посоли й поперчи рибу.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Лосось=150 г; Лимон=½ шт.; Перець мелений"
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "6",
   "text": "Постав деко в духовку й запікай **15 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Батат",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "7",
   "text": "Переверни батат і моркву, додай броколі й лосось (шкіркою вниз). Збризни рибу лимоном і **½ ст. л. олії**.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Оливкова олія=½ ст. л."
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "8",
   "text": "Запікай ще **12–15 хв** при **200 °C**.",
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
   "order": "9",
   "text": "Кріп подрібни, змішай з йогуртом і відкладеною **1 ч. л. лимонного соку**.",
   "tip": "",
   "group": "Соус",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Грецький йогурт 2%=100 г; Кріп"
  },
  {
   "recipeId": "salmon",
   "stage": "",
   "order": "10",
   "text": "Перевір готовність: батат проколюється виделкою, лосось розділяється на шари (**63 °C**). Виклади в ланчбокс, соус — окремо.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "1",
   "text": "Цибулю натри на тертці, часник подрібни.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Цибуля=½ шт.; Часник=1 зуб."
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "2",
   "text": "Змішай фарш, цибулю, часник, пластівці, **½ ч. л. солі**, перець і орегано.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Курячий фарш=250 г; Вівсяні пластівці=2 ст. л.; Сіль=½ ч. л.; Перець мелений; Орегано=½ ч. л."
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "3",
   "text": "Відміряй пасату, підготуй широку сковороду з кришкою й тарілку для тефтель.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Passata Mitsides=300 г"
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "4",
   "text": "Залиш фарш на **10 хв**, щоб пластівці набухли.",
   "tip": "",
   "group": "",
   "timerSec": "600",
   "timerLabel": "Фарш",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "5",
   "text": "Мокрими руками сформуй 10–12 однакових кульок.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "6",
   "text": "Розігрій **1 ст. л. олії** й обсмаж тефтелі одним шаром **по 2 хв з кожного боку**.",
   "tip": "Не перевертай одразу — дай схопитися.",
   "group": "",
   "timerSec": "240",
   "timerLabel": "Тефтелі",
   "kind": "wait",
   "items": "Оливкова олія=1 ст. л."
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "7",
   "text": "Влий пасату й **50 мл води**, посоли. Доведи до легкого кипіння й зменш вогонь.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Сіль"
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "8",
   "text": "Тушкуй під кришкою **15 хв**, за потреби обережно перемішай.",
   "tip": "",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Соус",
   "kind": "parallel",
   "items": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "9",
   "text": "Натри Edam, наріж огірок і помідор.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Edam Light=20 г; Огірок=1 шт.; Помідор=1 шт."
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "10",
   "text": "Закип’яти воду, всип макарони й вари за інструкцією, **~10 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "600",
   "timerLabel": "Макарони",
   "kind": "wait",
   "items": "Макарони Melissa Whole-Wheat=120 г"
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "11",
   "text": "Відкинь макарони на друшляк.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "meatballs",
   "stage": "",
   "order": "12",
   "text": "Перевір найбільшу тефтелю (**74 °C**). Виклади макарони й тефтелі із соусом, посип Edam. Овочі — окремо.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
   "order": "1",
   "text": "Промий кіноа в дрібному ситі, залий **180 мл води** й доведи до кипіння.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Кіноа=90 г"
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
   "order": "2",
   "text": "Зменш вогонь, накрий і вари **15 хв**, поки вода не вбереться.",
   "tip": "",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Кіноа",
   "kind": "parallel",
   "items": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
   "order": "3",
   "text": "Відкрий тунець, злий рідину й розділи виделкою. Нут промий і дай стекти.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Тунець у власному соку=2 банки; Нут консервований=½ банки"
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
   "order": "4",
   "text": "Перець і огірок наріж кубиками, петрушку подрібни.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Перець солодкий=1 шт.; Огірок=1 шт.; Петрушка=пучечок"
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
   "order": "5",
   "text": "Вичави сік із лимона, трохи відклади для авокадо. Змішай **1,5 ст. л. олії** з рештою соку, сіллю й перцем.",
   "tip": "",
   "group": "Заправка",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Лимон=½ шт.; Оливкова олія=1,5 ст. л.; Сіль; Перець мелений"
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
   "order": "6",
   "text": "Коли кіноа звариться, розпуш її виделкою, переклади в миску й охолоди.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
   "order": "7",
   "text": "Змішай кіноа, нут, перець, огірок, петрушку, тунець і заправку.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "tuna-quinoa",
   "stage": "",
   "order": "8",
   "text": "Авокадо наріж кубиками, полий відкладеним соком і обережно вмішай останнім.",
   "tip": "Тримай ланчбокс охолодженим до обіду.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Авокадо=½ шт."
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "1",
   "text": "Промий рис, залий **250 мл води** й доведи до кипіння.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Бурий рис=100 г"
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "2",
   "text": "Зменш вогонь, накрий і вари **30–35 хв**. Кришку не відкривай.",
   "tip": "",
   "group": "",
   "timerSec": "1800",
   "timerLabel": "Рис",
   "kind": "parallel",
   "items": ""
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "3",
   "text": "Броколі розбери на суцвіття, моркву наріж соломкою, цибулю — півкільцями, часник подрібни, імбир натри.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Броколі=200 г; Морква=1 шт.; Цибуля=½ шт.; Часник=1 зуб.; Імбир=2 см"
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "4",
   "text": "Індичку промокни й наріж тонкими смужками. Змішай з **½ ст. л. соєвого соусу**.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Філе індички=250 г; Соєвий соус=½ ст. л."
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "5",
   "text": "На сильному вогні розігрій **1,5 ст. л. олії** й обсмаж індичку одним шаром **4–5 хв**, перевертаючи. Переклади на тарілку.",
   "tip": "Широка сковорода — індичка смажиться, а не тушкується.",
   "group": "",
   "timerSec": "240",
   "timerLabel": "Індичка",
   "kind": "wait",
   "items": "Оливкова олія=1,5 ст. л."
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "6",
   "text": "На тій самій сковороді обсмаж цибулю й моркву **3 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Цибуля й морква",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "7",
   "text": "Додай броколі, часник та імбир і готуй ще **3–4 хв**, помішуючи.",
   "tip": "",
   "group": "",
   "timerSec": "180",
   "timerLabel": "Броколі",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "8",
   "text": "Поверни індичку, влий **1 ст. л. соєвого соусу** й **1 ч. л. лимонного соку**, прогрій **1 хв**.",
   "tip": "Не досолюй. Індичка — до 74 °C.",
   "group": "",
   "timerSec": "60",
   "timerLabel": "Прогріти",
   "kind": "wait",
   "items": "Соєвий соус=1 ст. л.; Лимон=1 ч. л. соку"
  },
  {
   "recipeId": "turkey-rice",
   "stage": "",
   "order": "9",
   "text": "Перевір рис: м’який, але не розварений. Розпуш виделкою й виклади з індичкою та овочами.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "1",
   "text": "Закип’яти воду. Залий булгур **180 мл окропу** з дрібкою солі й перемішай.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Булгур=90 г; Сіль=дрібка"
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "2",
   "text": "Накрий і залиш на **15 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "900",
   "timerLabel": "Булгур",
   "kind": "parallel",
   "items": ""
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "3",
   "text": "Цибулю й 2 зубчики часнику дрібно наріж. Кабачок наріж півкружальцями 5–7 мм.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Цибуля=½ шт.; Часник=2 зуб.; Кабачок=1 шт."
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "4",
   "text": "На сухій сковороді обсмаж обидва фарші з цибулею **8–10 хв**, розбиваючи лопаткою.",
   "tip": "Олії не треба: жир дасть баранина.",
   "group": "",
   "timerSec": "480",
   "timerLabel": "Фарш",
   "kind": "wait",
   "items": "Баранячий фарш=150 г; Курячий фарш=150 г"
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "5",
   "text": "Додай часник, **1 ч. л. кмину**, **½ ч. л. паприки** й **½ ч. л. солі**, смаж ще **1 хв**. Переклади на тарілку.",
   "tip": "Фарш — до 74 °C: у ньому курка.",
   "group": "",
   "timerSec": "60",
   "timerLabel": "Спеції",
   "kind": "wait",
   "items": "Кмин=1 ч. л.; Паприка=½ ч. л.; Сіль=½ ч. л."
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "6",
   "text": "Розігрій **1 ч. л. олії** й обсмаж кабачок **5 хв** до легкої рум’яності.",
   "tip": "",
   "group": "",
   "timerSec": "300",
   "timerLabel": "Кабачок",
   "kind": "parallel",
   "items": "Оливкова олія=1 ч. л."
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "7",
   "text": "Подрібни кріп, натри ½ зубчика часнику, змішай з йогуртом і дрібкою солі.",
   "tip": "",
   "group": "Соус",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Грецький йогурт 2%=100 г; Часник=½ зуб.; Кріп"
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "8",
   "text": "Розпуш булгур виделкою. Подрібни петрушку, відміряй квашену капусту й дай розсолу стекти.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Петрушка; Квашена капуста=3–4 ст. л."
  },
  {
   "recipeId": "bulgur-bowl",
   "stage": "",
   "order": "9",
   "text": "Виклади булгур, фарш і кабачок, посип петрушкою. Соус і капусту — окремо.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "1",
   "text": "Помідор наріж невеликими кубиками, зайвий сік злий.",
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
   "order": "2",
   "text": "Збий яйця з дрібкою солі виделкою.",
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
   "order": "3",
   "text": "Розігрій антипригарну сковороду на слабкому вогні з **1 ч. л. олії**.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Оливкова олія=1 ч. л."
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "4",
   "text": "Влий яйця й готуй **2–3 хв**, повільно зсуваючи лопаткою від країв до центру.",
   "tip": "На сильному вогні скрембл пересихає.",
   "group": "",
   "timerSec": "120",
   "timerLabel": "Скрембл",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "5",
   "text": "Додай помідор, обережно перемішай і зніми з вогню, коли яйця схопляться.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "cinnabon",
   "stage": "",
   "order": "6",
   "text": "Приготуй каву й подавай скрембл із сінабоном.",
   "tip": "",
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
   "text": "Натри цедру з половини лимона й вичави сік. Петрушку подрібни.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Лимон=½ шт.; Петрушка"
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "2",
   "text": "Закип’яти воду. Кус-кус із дрібкою солі й **½ ст. л. олії** залий **160 мл окропу**, перемішай і накрий.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Кус-кус=110 г; Оливкова олія=½ ст. л.; Сіль"
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "3",
   "text": "Залиш кус-кус на **5 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "300",
   "timerLabel": "Кус-кус",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "4",
   "text": "Розпуш кус-кус виделкою, додай цедру, сік і петрушку, накрий.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "5",
   "text": "Печериці наріж пластинками, кабачок — півкружальцями, цибулю — півкільцями, часник подрібни.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Печериці=150 г; Кабачок=½ шт.; Цибуля=½ шт.; Часник=1 зуб."
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "6",
   "text": "Курку промокни, наріж кубиками ~2 см, посоли, поперчи й посип **½ ч. л. паприки**.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Куряче філе=200 г; Паприка=½ ч. л.; Перець мелений"
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "7",
   "text": "Розігрій **1 ст. л. олії** на середньо-сильному вогні й обсмаж курку **5 хв**. Переклади на тарілку.",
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
   "order": "8",
   "text": "На тій самій сковороді обсмаж цибулю **2 хв**.",
   "tip": "",
   "group": "",
   "timerSec": "120",
   "timerLabel": "Цибуля",
   "kind": "wait",
   "items": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "9",
   "text": "Додай печериці й кабачок і готуй **6 хв**, поки рідина не випарується. Наприкінці — часник.",
   "tip": "Не переповнюй сковороду печерицями.",
   "group": "",
   "timerSec": "360",
   "timerLabel": "Печериці",
   "kind": "parallel",
   "items": ""
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "10",
   "text": "Наріж огірок і помідор, порви салат і змішай без олії.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Огірок=1 шт.; Помідор=1 шт.; Листя салату=порція"
  },
  {
   "recipeId": "chicken-couscous",
   "stage": "",
   "order": "11",
   "text": "Поверни курку, прогрій до готовності (**74 °C**) і подавай із кус-кусом. Салат — окремо.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "",
   "order": "1",
   "text": "Увімкни духовку на **180 °C**. Підготуй невелику форму, за потреби з пергаментом.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "",
   "order": "2",
   "text": "Промий ізюм і дай стекти. Горіхи подрібни.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Ізюм=жменя; Горіхи=жменя"
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "",
   "order": "3",
   "text": "Розімни банан виделкою. Додай яйце, **150 мл молока**, **1 ст. л. меду**, **½ ч. л. кориці** й дрібку солі, перемішай.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Банан=1 шт.; Яйце=1 шт.; Молоко 1,5%=150 мл; Мед=1 ст. л.; Кориця=½ ч. л.; Сіль=дрібка"
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "",
   "order": "4",
   "text": "Вмішай пластівці, кисломолочний сир та ізюм без сухих грудочок.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Вівсяні пластівці=100 г; Кисломолочний сир 5%=150 г"
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "",
   "order": "5",
   "text": "Переклади у форму, розрівняй і посип горіхами.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "",
   "order": "6",
   "text": "Запікай **25 хв**, поки верх не зарум’яниться, а середина не схопиться.",
   "tip": "",
   "group": "",
   "timerSec": "1500",
   "timerLabel": "Вівсянка",
   "kind": "parallel",
   "items": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "",
   "order": "7",
   "text": "Підготуй тарілку й прибери робочу поверхню.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "baked-oatmeal",
   "stage": "",
   "order": "8",
   "text": "Перевір центр (**71 °C**): якщо рідкий — допечи ще трохи. Дістань і дай постояти **3–5 хв**.",
   "tip": "Рум’яний верх ще не означає готову середину.",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "crepes",
   "stage": "",
   "order": "1",
   "text": "Помий і обсуши ягоди, великі розріж навпіл. Перемішай skyr до однорідності.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Ягоди=жменя; Skyr або грецький йогурт=200 г"
  },
  {
   "recipeId": "crepes",
   "stage": "",
   "order": "2",
   "text": "Прогрій млинці на сухій сковороді **30–60 с з кожного боку**.",
   "tip": "Не перегрівай — мають лишитися м’якими.",
   "group": "",
   "timerSec": "60",
   "timerLabel": "Млинці",
   "kind": "wait",
   "items": "Млинці готові=6–7 шт."
  },
  {
   "recipeId": "crepes",
   "stage": "",
   "order": "3",
   "text": "Склади кожен млинець двічі навпіл трикутником і виклади віялом.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "crepes",
   "stage": "",
   "order": "4",
   "text": "Поруч виклади **200 г skyr**, ягоди — на млинці й skyr.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": ""
  },
  {
   "recipeId": "crepes",
   "stage": "",
   "order": "5",
   "text": "Полий млинці **2 ст. л. кленового сиропу**.",
   "tip": "",
   "group": "",
   "timerSec": "",
   "timerLabel": "",
   "kind": "",
   "items": "Кленовий сироп=2 ст. л."
  }
 ]
};
// SEED:END
