// Обмін з таблицею через спільний з Коморою Apps Script (apps-script/Code.gs):
// читання рецептів, наборів і журналу Комори; запис журналу готування, наборів і зв'язків продуктів.

class SyncError extends Error {}

const MESSAGES = {
  key: 'Невірний ключ',
  setup: 'У таблиці немає аркушів рецептів. Оновіть скрипт і запустіть setup',
  json: 'Таблиця не зрозуміла запит',
};

async function request(url, options) {
  let res;
  try {
    res = await fetch(url, { redirect: 'follow', ...options });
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
    sets: body.sets || [],
    products: body.products || [],
    events: body.events || [],
  };
}

/**
 * Черга змін → таблиця одним запитом. outbox: [{ kind: 'cooklog' | 'set' | 'link', data }].
 * Кидає помилку, якщо не вдалося, — тоді черга лишається як є.
 */
export async function pushOutbox({ syncUrl, syncKey }, outbox) {
  if (!outbox.length) return;
  const pick = (kind) => outbox.filter((o) => o.kind === kind).map((o) => o.data);
  await request(syncUrl.trim(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ key: syncKey.trim(), recipesApp: true, cooklog: pick('cooklog'), sets: pick('set'), links: pick('link') }),
  });
}
