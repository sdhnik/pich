// Обмін з таблицею «Господа» через ядро (hospoda-core): читання рецептів, наборів і товарів та
// журналу Комори; запис журналу готування, наборів і зв'язків продуктів з товарами Комори.

import { AuthNeeded } from 'hospoda-core';

const BOOL = (v) => v === true || String(v).toLowerCase() === 'true';
const strip = ({ _row, ...row }) => row;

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
    products: r.products.filter((p) => p.id && !BOOL(p.deleted)).map(({ id, name, icon, packType, packSize, unit, daysPerPack, perWeek, archived, pantry, kcal100, protein100, gramsPerPiece, storage, shelfLifeDays, openDays, freezable, outsideRecipes, buyDays, codeNow, codeLabels }) => ({ id, name, icon, packType, packSize, unit, daysPerPack, perWeek, archived, pantry, kcal100, protein100, gramsPerPiece, storage, shelfLifeDays, openDays, freezable, outsideRecipes, buyDays, codeNow, codeLabels })),
    // без дублів за id: повторно дописаний рядок не подвоює покупку (ревю 10 грудня)
    events: [...new Map(r.events.filter((e) => e.id).map(({ id, date, productId, type, value, createdAt }) => [String(id), { id, date, productId, type, value, createdAt }])).values()],
    // генератор меню: план тижня й коли яку страву готували востаннє
    mealPlan: (r.mealPlan || []).filter((x) => x.id).map(strip),
    // used — грами з готування: залишок товарів страв = куплене − приготоване (Піч 0.14)
    cooklog: (r.cooklog || []).filter((x) => x.recipeId).map(({ id, at, recipeId, used, missing }) => ({ id, at, recipeId, used, missing })),
    buyRequests: (r.buyRequests || []).filter((x) => x.id).map(strip),
    freezer: (r.freezer || []).filter((x) => x.id).map(strip), // заморожені залишки (пише Піч)
    settings: (r.settings || []).filter((x) => x.id).map(strip), // generatorMode: auto / manual; portionsMode: goal / off
    // етап 7: ціль Безміна для порцій — ціль тижня, тренування й ранкові відповіді про перекуси
    dietTarget: (r.dietTarget || []).filter((x) => x.weekStart || x.id).map(({ id, weekStart, targetKcalDay, loadBonus }) => ({ id, weekStart, targetKcalDay, loadBonus })),
    trainingWeek: (r.trainingWeek || []).map(({ id, weekday, load }) => ({ id, weekday, load })),
    trainingOverrides: (r.trainingOverrides || []).map(({ id, date, load }) => ({ id, date, load })),
    weights: (r.weights || []).filter((w) => w.snackYesterday).map(({ date, snackYesterday }) => ({ date, snackYesterday })),
  };
}

/**
 * Черга змін → таблиця. outbox: [{ kind: 'cooklog' | 'set' | 'link' | 'days' | 'plan' | 'buy' | 'setting' | 'freezer', data }].
 * Зміни переходять у чергу ядра (вона живе в базі й переживає перезапуск), потім відправляються.
 * Кидає помилку, якщо відправити не вдалося, — тоді вони чекають у черзі ядра.
 */
export async function pushOutbox(h, outbox) {
  for (const o of outbox) {
    if (o.kind === 'cooklog') await h.append('cooklog', o.data);
    else if (o.kind === 'set') await h.upsert('sets', o.data);
    else if (o.kind === 'days') await h.patch('recipes', { id: o.data.recipeId }, { days: o.data.days });
    else if (o.kind === 'plan') await h.upsert('mealPlan', o.data);
    else if (o.kind === 'buy') await h.upsert('buyRequests', o.data);
    else if (o.kind === 'setting') await h.upsert('settings', o.data);
    else if (o.kind === 'freezer') await h.upsert('freezer', o.data);
    else if (o.kind === 'link') await h.patch('ingredients', { name: o.data.name }, { productId: o.data.productId });
  }
  const st = await h.status();
  if (!st.sheetId) return;
  if (!st.signedIn) throw new AuthNeeded();
  await h.sync();
}
