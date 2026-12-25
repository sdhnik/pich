// Обмін з таблицею «Господа» через ядро (hospoda-core): читання рецептів, наборів і товарів та
// журналу Комори; запис журналу готування, наборів і зв'язків продуктів з товарами Комори.

import { AuthNeeded } from 'hospoda-core';

const BOOL = (v) => v === true || String(v).toLowerCase() === 'true';
const strip = ({ _row, ...row }) => row;

/** Один рядок на id, пізніший за updatedAt: планшет і автоменю, що записали тиждень одночасно, не подвоюють закупів. */
const lastById = (list = []) => {
  const byId = new Map();
  for (const x of list) if (x.id && !(String(byId.get(x.id)?.updatedAt || '') > String(x.updatedAt || ''))) byId.set(x.id, x);
  return [...byId.values()];
};

/** Рецепти, продукти, кроки й довідник Комори — рядками таблиці. Без входу кидає AuthNeeded. */
export async function pullRecipes(h) {
  const st = await h.status();
  if (!st.sheetId) throw new Error('Таблицю ще не підключено');
  if (!st.signedIn) throw new AuthNeeded();
  const r = await h.read(['recipes', 'ingredients', 'steps', 'sets', 'products', 'events', 'mealPlan', 'cooklog', 'buyRequests', 'settings',
    'dietTarget', 'trainingWeek', 'trainingOverrides', 'weights', 'freezer']);
  return {
    recipes: r.recipes.map(strip),
    ingredients: r.ingredients.map(strip),
    steps: r.steps.map(strip),
    sets: r.sets.filter((x) => x.id && !x.deletedAt).map(strip),
    products: r.products.filter((p) => p.id && !BOOL(p.deleted)).map(({ id, name, icon, packType, packSize, unit, daysPerPack, perWeek, archived, pantry, kcal100, protein100, fat100, gramsPerPiece, storage, shelfLifeDays, openDays, freezable, outsideRecipes, buyDays, codeNow, codeLabels }) => ({ id, name, icon, packType, packSize, unit, daysPerPack, perWeek, archived, pantry, kcal100, protein100, fat100, gramsPerPiece, storage, shelfLifeDays, openDays, freezable, outsideRecipes, buyDays, codeNow, codeLabels })),
    // без дублів за id: повторно дописаний рядок не подвоює покупку (ревю 10 грудня)
    events: [...new Map(r.events.filter((e) => e.id).map(({ id, date, productId, type, value, createdAt, seq }) => [String(id), { id, date, productId, type, value, createdAt, seq }])).values()],
    // генератор меню: план тижня й коли яку страву готували востаннє
    mealPlan: lastById(r.mealPlan).map(strip),
    // used — грами з готування: залишок товарів страв = куплене − приготоване (Піч 0.14)
    cooklog: (r.cooklog || []).filter((x) => x.recipeId).map(({ id, at, recipeId, used, missing }) => ({ id, at, recipeId, used, missing })),
    buyRequests: lastById(r.buyRequests).map(strip),
    freezer: (r.freezer || []).filter((x) => x.id).map(strip), // заморожені залишки (пише Піч)
    settings: (r.settings || []).filter((x) => x.id).map(strip), // generatorMode: auto / manual; portionsMode: goal / off
    // етап 7: ціль Безміна для порцій — ціль тижня, тренування й ранкові відповіді про перекуси
    dietTarget: (r.dietTarget || []).filter((x) => x.weekStart || x.id).map(({ id, weekStart, targetKcalDay, loadBonus }) => ({ id, weekStart, targetKcalDay, loadBonus })),
    trainingWeek: (r.trainingWeek || []).map(({ id, weekday, load }) => ({ id, weekday, load })),
    trainingOverrides: (r.trainingOverrides || []).map(({ id, date, load }) => ({ id, date, load })),
    weights: (r.weights || []).filter((w) => w.snackYesterday).map(({ date, snackYesterday }) => ({ date, snackYesterday })),
  };
}

const LOCAL_KINDS = ['cooklog', 'set', 'days', 'plan', 'buy', 'setting', 'freezer', 'link'];
const blank = (v) => String(v ?? '').trim() === '';

// Контракт версій черги Печі (PK-04). Поле v — формат запису:
//  - немає v (усі записи до 0.22.0) або v = 1 — поточний формат, передається як раніше;
//  - будь-яке інше значення — формат новішої Печі: запис і все після нього чекають оновлення
//    ('newer-format'), не перетворюються на поточний формат і не видаляються.
// Ця версія сама пише записи без v (як 0.21.x), щоб їх розуміли й старіші встановлені Печі.
export const LOCAL_FORMAT = 1;
const formatOf = (o) => (o.v === undefined || o.v === null || o.v === '' ? 1 : Number(o.v));

/**
 * Чому запис черги Печі не можна передати ядру: '' — можна (PK-04).
 * 'newer-format' — інший формат (див. контракт вище); 'unknown-kind' — невідомий вид запису;
 * 'bad-shape' — без даних або без id; 'empty-where' — дні страви без id рецепта чи зв'язок без назви
 * продукту (умова з порожнім значенням збіглася б з кожним незаповненим рядком таблиці).
 */
export function localHold(o) {
  if (formatOf(o || {}) !== LOCAL_FORMAT) return 'newer-format';
  if (!LOCAL_KINDS.includes(o?.kind)) return 'unknown-kind';
  const d = o.data;
  if (!d || typeof d !== 'object') return 'bad-shape';
  if (o.kind === 'days') return blank(d.recipeId) ? 'empty-where' : '';
  if (o.kind === 'link') return blank(d.name) ? 'empty-where' : '';
  return blank(d.id) ? 'bad-shape' : '';
}

/**
 * Черга Печі: що передати зараз і що чекає. Передаємо лише безперервний початок черги до першого запису,
 * який передати не можна: пізніші зміни можуть від нього залежати (план → закупи під нього).
 */
export function planLocal(outbox) {
  const i = outbox.findIndex((o) => localHold(o));
  if (i < 0) return { ready: outbox, held: [], reason: '' };
  return { ready: outbox.slice(0, i), held: outbox.slice(i), reason: localHold(outbox[i]) };
}

/**
 * Зміни, що ще не в таблиці, для екрана й обчислень (PK-04), у хронологічному порядку:
 * спершу передане ядру (sent — воно завжди старше), потім черга Печі. Пізніша зміна того самого
 * рядка стоїть далі й перемагає. Записи невідомого формату чи виду й некоректні сюди не потрапляють:
 * вони лишаються в черзі й у лічильнику, але не читаються як записи відомого формату.
 */
export function visibleQueue(outbox = [], sent = []) {
  return [...sent, ...outbox].filter((o) => !localHold(o));
}

/**
 * Крок 1: передати готовий початок черги Печі в чергу ядра (вона живе в базі й переживає перезапуск).
 * Мережі не потребує. Повертає { handed, held, heldReason }: handed — передані записи, їх треба прибрати
 * з черги Печі, щоб наступна спроба не додала їх до ядра ще раз. Якщо передача обірвалась посередині,
 * помилка несе err.handed — те, що вже встигло потрапити до ядра.
 */
export async function handOver(h, outbox) {
  const { ready, held, reason } = planLocal(outbox);
  const handed = [];
  try {
    for (const o of ready) {
      if (o.kind === 'cooklog') await h.append('cooklog', o.data);
      else if (o.kind === 'set') await h.upsert('sets', o.data);
      else if (o.kind === 'days') await h.patch('recipes', { id: o.data.recipeId }, { days: o.data.days });
      else if (o.kind === 'plan') await h.upsert('mealPlan', o.data);
      else if (o.kind === 'buy') await h.upsert('buyRequests', o.data);
      else if (o.kind === 'setting') await h.upsert('settings', o.data);
      else if (o.kind === 'freezer') await h.upsert('freezer', o.data);
      else if (o.kind === 'link') await h.patch('ingredients', { name: o.data.name }, { productId: o.data.productId });
      handed.push(o);
    }
  } catch (err) {
    err.handed = handed;
    throw err;
  }
  return { handed, held: held.length, heldReason: reason };
}

/**
 * Крок 2: відправити чергу ядра в таблицю. Повертає { held, heldReason } — що чекає в черзі ядра
 * (запис від новішого застосунку тощо). Кидає помилку, якщо відправити не вдалося: зміни чекають у ядрі.
 */
export async function sendCore(h) {
  const st = await h.status();
  if (!st.sheetId) return { held: 0, heldReason: '' };
  if (!st.signedIn) throw new AuthNeeded();
  const r = await h.sync();
  return { held: r?.held || 0, heldReason: r?.heldReason || '' };
}

/** Обидва кроки разом (скрипти й тести). Повертає { handed, held, heldReason }. */
export async function pushOutbox(h, outbox) {
  const r = await handOver(h, outbox);
  const core = await sendCore(h);
  return { handed: r.handed, held: r.held + core.held, heldReason: r.heldReason || core.heldReason };
}
