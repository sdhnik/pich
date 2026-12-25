// Діагностика «З того, що є» для однієї страви: для кожного продукту страви — з яким товаром Комори він
// зв'язаний, скільки треба й скільки вдома за Піччю. Нічого не пише в таблицю. DISH — частина назви страви.
//
// Лише для локального запуску на своєму комп'ютері (PK-03, FAM-097): виводить назви, кількості й залишки,
// тож НЕ запускайте його в GitHub Actions — журнали публічного репозиторію бачать усі. Workflow прибрано.
//   GOOGLE_SERVICE_ACCOUNT_KEY="$(cat key.json)" DISH='частина назви' node scripts/check-dish.js
import { sheetsApi } from 'hospoda-core';
import { pullRecipes } from '../src/sync.js';
import { serviceToken } from './auto-menu.js';
import { buildLibrary } from '../src/core/recipes.js';
import { planLinks, applyLinks } from '../src/core/link.js';
import { stockState, inRecipesOf, todayISO } from '../src/core/stock.js';
import { dishUses } from 'hospoda-core/portions';
import { availableAt, fromHome } from '../src/core/fromHome.js';
import { ingredientGrams } from '../src/core/nutrition.js';

const env = process.env;
const key = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_KEY);
// Лише читання: spreadsheets.readonly (+ Drive metadata, щоб знайти таблицю). Auto-menu лишає write-scope.
const READ_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
];
const token = await serviceToken(key, fetch, READ_SCOPES);
const q = `name='Господа' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
const sheetId = env.HOSPODA_SHEET_ID || (await (await fetch(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q, fields: 'files(id)', orderBy: 'createdTime' })}`, { headers: { Authorization: `Bearer ${token}` } })).json()).files[0].id;
const api = sheetsApi(token);
const h = { status: async () => ({ sheetId, signedIn: true }), read: async (names) => Object.fromEntries(Object.entries(await api.read(sheetId, names)).map(([k, v]) => [k, v.rows])) };
const rows = await pullRecipes(h);
const today = todayISO(new Date());
const products = rows.products || [];
const ingredients = applyLinks(rows.ingredients || [], planLinks(rows.ingredients || [], products).auto);
const view = { ...rows, ingredients };
const cards = buildLibrary(view);
const byId = new Map(products.map((p) => [String(p.id), p]));
const st = stockState(products, rows.events || [], today, { cooklog: rows.cooklog || [], freezer: rows.freezer || [], inRecipes: inRecipesOf(view.recipes || [], ingredients) });
const avail = availableAt(st, today);
const ready = new Set(fromHome(cards, avail, products, (c) => dishUses(c.ingredients, 1, byId)).ready.map((x) => x.card.key));
const want = String(env.DISH || '').toLowerCase();
if (want === '*') {
  // Підсумок: скільки страв зараз у «З того, що є» і які товари найчастіше не пускають решту.
  console.log(`У «З того, що є»: ${ready.size} страв: ${cards.filter((c) => ready.has(c.key)).map((c) => c.name).join('; ')}`);
  const block = new Map();
  for (const c of cards) {
    if (ready.has(c.key) || (c.stages || ['']).length > 1) continue;
    for (const [pid] of dishUses(c.ingredients, 1, byId)) { const a = avail.get(pid); if (!(a && a.g > 0)) block.set(pid, (block.get(pid) || 0) + 1); }
  }
  console.log('Чого немає вдома (товар: у скількох стравах):');
  for (const [pid, n] of [...block].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`  ${byId.get(pid)?.name || pid}: ${n}`);
}
for (const c of want === '*' ? [] : cards.filter((x) => x.name.toLowerCase().includes(want))) {
  console.log(`\n${c.name}${c.stage ? ` (${c.stage})` : ''}: ${ready.has(c.key) ? 'Є в «З того, що є»' : 'немає в «З того, що є»'}`);
  for (const ing of c.ingredients || []) {
    const p = byId.get(String(ing.productId || ''));
    const s = st.get(String(ing.productId || ''));
    const a = avail.get(String(ing.productId || ''));
    const g = ingredientGrams(ing, p).grams;
    console.log(`  • ${ing.name}${ing.optional ? ' (необов\'язково)' : ''}: ${p ? `товар «${p.name}»${String(p.pantry) === 'true' ? ', завжди є вдома' : ''}` : 'НЕ зв\'язано з товаром Комори'}; треба ${g ?? '?'} г; вдома ${a ? `${a.g === Infinity ? 'є (штук без ваги)' : `${Math.round(a.g)} г`}${a.exact ? ' (точно)' : ' (оцінка)'}` : s ? `залишок ${s.stock}` : 'невідомо'}`);
  }
}
