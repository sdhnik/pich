// Читання рецептів з таблиці через спільний з Коморою Apps Script (apps-script/Code.gs).

class SyncError extends Error {}

const MESSAGES = {
  key: 'Невірний ключ',
  setup: 'У таблиці немає аркушів рецептів. Оновіть скрипт і запустіть setup',
  json: 'Таблиця не зрозуміла запит',
};

async function request(url) {
  let res;
  try {
    res = await fetch(url, { redirect: 'follow' });
  } catch {
    throw new SyncError('Немає зв’язку з таблицею');
  }
  let body;
  try {
    body = await res.json();
  } catch {
    throw new SyncError('Таблиця відповіла не так, як очікувалось. Перевірте адресу і доступ «Усі»');
  }
  if (!body.ok) throw new SyncError(MESSAGES[body.error] ?? 'Помилка таблиці');
  return body;
}

const withParams = (url, params) => `${url}${url.includes('?') ? '&' : '?'}${new URLSearchParams(params)}`;

/** Перевірка адреси й ключа. Кидає помилку, якщо скрипт ще старий (без рецептів). */
export async function ping(url, key) {
  const body = await request(withParams(url.trim(), { action: 'ping', key: key.trim() }));
  if (!body.recipes) throw new SyncError('Скрипт відповідає, але він ще без рецептів. Оновіть Code.gs і запустіть setup');
}

/** Рецепти, продукти, кроки й довідник Комори — рядками таблиці. */
export async function pullRecipes({ syncUrl, syncKey }) {
  const body = await request(withParams(syncUrl.trim(), { action: 'recipes', key: syncKey.trim() }));
  return {
    recipes: body.recipes || [],
    ingredients: body.ingredients || [],
    steps: body.steps || [],
    products: body.products || [],
  };
}
