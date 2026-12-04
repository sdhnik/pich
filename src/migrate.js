// Перенесення зі старої таблиці (Apps Script) у таблицю «Господа». Копія з sdhnik/komora (src/migrate.js).
// Стара таблиця лише читається. Повторний запуск додає тільки нове: події й журнал не дублюються
// (за id), товари, рецепти й набори оновлюються лише тоді, коли в старій таблиці вони новіші,
// а інгредієнти й кроки переносяться для рецептів, яких у «Господі» ще немає.

import { openDB } from 'idb';

const withParams = (url, params) => `${url}${url.includes('?') ? '&' : '?'}${new URLSearchParams(params)}`;

const MESSAGES = {
  key: 'Невірний ключ старої таблиці',
  setup: 'У старій таблиці не виконано setup',
};

async function get(fetchFn, url, params) {
  let res;
  try {
    res = await fetchFn(withParams(url.trim(), params), { redirect: 'follow' });
  } catch {
    throw new Error('Немає зв’язку зі старою таблицею');
  }
  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error('Стара таблиця відповіла не так, як очікувалось. Перевірте адресу');
  }
  if (!body.ok) throw new Error(MESSAGES[body.error] ?? 'Помилка старої таблиці');
  return body;
}

/** Адреса й ключ старої таблиці з бази старої Книги рецептів або Комори на цьому пристрої (той самий сайт). */
export async function legacyConnection() {
  return (await legacyFrom('recipes')) || legacyFrom('komora');
}

async function legacyFrom(name) {
  try {
    if (typeof indexedDB === 'undefined' || !indexedDB.databases) return null;
    if (!(await indexedDB.databases()).some((d) => d.name === name)) return null;
    const db = await openDB(name);
    try {
      if (!db.objectStoreNames.contains('meta')) return null;
      const s = await db.get('meta', 'settings');
      return s?.syncUrl && s?.syncKey ? { url: s.syncUrl, key: s.syncKey } : null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/** Усе зі старої таблиці: Комора (pull з початку) і Книга рецептів (якщо там є аркуші рецептів). */
export async function fetchLegacy({ url, key }, fetchFn = (...a) => fetch(...a)) {
  key = key.trim();
  await get(fetchFn, url, { action: 'ping', key });
  const pull = await get(fetchFn, url, { action: 'pull', key, eventsFrom: 0, productsSince: '', cooklogFrom: 0 });
  // Рецепти пробуємо завжди: старе розгортання скрипта могло не казати про них у ping.
  // Скрипт без рецептів відповідає помилкою або без поля recipes — тоді позначаємо, що їх немає.
  const rec = await get(fetchFn, url, { action: 'recipes', key }).catch(() => ({}));
  // pantry ставить Піч: у старому скрипті він є лише у відповіді для рецептів
  const pantry = new Map((rec.products || []).map((p) => [String(p.id), p.pantry]));
  return {
    products: (pull.products || []).filter((r) => r.id).map((p) => ({ ...p, pantry: p.pantry ?? pantry.get(String(p.id)) ?? '' })),
    events: (pull.events || []).filter((r) => r.id),
    cooklog: (pull.cooklog || []).filter((r) => r.id),
    recipes: (rec.recipes || []).filter((r) => r.id),
    ingredients: (rec.ingredients || []).filter((r) => r.recipeId),
    steps: (rec.steps || []).filter((r) => r.recipeId),
    sets: (rec.sets || []).filter((r) => r.id),
    noRecipes: !Array.isArray(rec.recipes),
  };
}

const clean = ({ _row, ...row }) => row;

/** Перенести в «Господу». Повертає кількість рядків за вкладками (скільки поставлено у відправку). */
export async function migrate(h, connection, fetchFn) {
  const old = await fetchLegacy(connection, fetchFn);
  const have = await h.read(['products', 'events', 'cooklog', 'recipes', 'ingredients', 'steps', 'sets']);
  const ids = (tab) => new Set(have[tab].map((r) => String(r.id)));
  const stamp = (tab) => new Map(have[tab].map((r) => [String(r.id), String(r.updatedAt || '')]));
  const counts = {};
  const add = (tab) => { counts[tab] = (counts[tab] || 0) + 1; };

  const appendNew = async (tab) => {
    const seen = ids(tab);
    for (const r of old[tab]) if (!seen.has(String(r.id))) { await h.append(tab, clean(r)); add(tab); }
  };
  const upsertNewer = async (tab) => {
    const at = stamp(tab);
    for (const r of old[tab]) {
      const id = String(r.id);
      if (at.has(id) && at.get(id) >= String(r.updatedAt || '')) continue;
      await h.upsert(tab, { ...clean(r), updatedAt: String(r.updatedAt || '') || new Date(0).toISOString() });
      add(tab);
    }
  };

  await upsertNewer('products');
  await appendNew('events');
  await appendNew('cooklog');
  await upsertNewer('recipes');
  await upsertNewer('sets');
  for (const tab of ['ingredients', 'steps']) {
    const present = new Set(have[tab].map((r) => String(r.recipeId)));
    for (const r of old[tab]) if (!present.has(String(r.recipeId))) { await h.append(tab, clean(r)); add(tab); }
  }

  await h.sync();
  if (old.noRecipes) counts.noRecipes = true;
  return counts;
}
