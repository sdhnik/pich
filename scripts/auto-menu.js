// Меню на наступний тиждень без планшета: завдання GitHub Actions (.github/workflows/auto-menu.yml).
// Входить у Google службовим акаунтом (секрет GOOGLE_SERVICE_ACCOUNT_KEY — увесь JSON-ключ), читає таблицю
// «Господа», складає тиждень тим самим генератором, що й Піч (src/core/autoWeek.js), і пише mealPlan
// і buyRequests. Підтверджений тиждень не чіпає.
//
// Змінні середовища:
//   GOOGLE_SERVICE_ACCOUNT_KEY — JSON ключа (обов'язково)
//   HOSPODA_SHEET_ID — id таблиці (необов'язково; інакше шукаємо таблицю «Господа», до якої дали доступ)
//   DRY_RUN=1 — лише показати меню й закупи, нічого не писати
//   FORCE=1 — складати, навіть якщо «Складати меню автоматично» вимкнено
//   SCHEDULED=1 — запуск за розкладом: працюємо лише від 9:00 за місцевим часом (TZ=Asia/Nicosia)

import { createSign } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { sheetsApi, SPREADSHEET_TITLE } from 'hospoda-core';
import { pullRecipes } from '../src/sync.js';
import { autoWeek } from '../src/core/autoWeek.js';
import { todayISO } from '../src/core/stock.js';
import { weekLabel, slotTitle } from '../src/core/plan.js';
import { weekSlots } from '../src/core/generator.js';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive.metadata.readonly'];
const env = process.env;
const on = (v) => ['1', 'true', 'yes'].includes(String(v || '').toLowerCase());

const b64url = (s) => Buffer.from(s).toString('base64url');

/** Токен доступу службового акаунта (JWT, RS256). scopes — опційно (check-dish бере лише readonly). */
export async function serviceToken(key, fetchFn = fetch, scopes = SCOPES) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({ iss: key.client_email, scope: scopes.join(' '), aud: key.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = createSign('RSA-SHA256').update(`${head}.${claim}`).sign(key.private_key).toString('base64url');
  const res = await fetchFn(key.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`Google не видав токен службовому акаунту: ${j.error_description || j.error || res.status}`);
  return j.access_token;
}

/** Таблиця «Господа», до якої службовому акаунту дали доступ (найстаріша, якщо їх кілька). */
async function findSheet(token) {
  const q = `name='${SPREADSHEET_TITLE}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q, fields: 'files(id,name)', orderBy: 'createdTime' })}`, { headers: { Authorization: `Bearer ${token}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google Drive відповів помилкою ${res.status}: ${j.error?.message || ''} (чи увімкнено Google Drive API?)`);
  if (!j.files?.length) throw new Error(`Службовий акаунт не бачить таблиці «${SPREADSHEET_TITLE}»: поділіться нею з ним як з редактором`);
  if (j.files.length > 1) console.log(`Таблиць «${SPREADSHEET_TITLE}» кілька (${j.files.length}), беру найстарішу.`);
  return j.files[0].id;
}

/**
 * Записати рядки, як черга ядра (upsert за id): наявний рядок переписується, новий дописується.
 * Рядок, який у таблиці новіший (updatedAt більший), не чіпаємо — його змінили на пристрої.
 */
async function upsertRows(api, id, tab, objects) {
  if (!objects.length) return 0;
  const { [tab]: { header, rows } } = await api.read(id, [tab]);
  if (!header.length) throw new Error(`У таблиці немає вкладки «${tab}»`);
  const updates = []; const fresh = [];
  for (const o of objects) {
    const ex = rows.find((r) => r.id === String(o.id));
    if (!ex) fresh.push(o);
    else if (!(ex.updatedAt && o.updatedAt && String(ex.updatedAt) > String(o.updatedAt))) updates.push({ row: ex._row, obj: { ...ex, ...o } });
  }
  await api.update(id, tab, header, updates);
  await api.append(id, tab, header, fresh);
  return updates.length + fresh.length;
}

async function main() {
  if (!env.GOOGLE_SERVICE_ACCOUNT_KEY) throw new Error('Немає секрету GOOGLE_SERVICE_ACCOUNT_KEY');
  let key;
  try { key = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_KEY); } catch { throw new Error('GOOGLE_SERVICE_ACCOUNT_KEY — не JSON: вставте весь вміст файлу ключа'); }

  const now = new Date();
  const today = todayISO(now);
  console.log(`Сьогодні ${today}, ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`);
  // Розклад стоїть на 6:00 і 7:00 UTC, бо Кіпр то +2, то +3: працює той запуск, що вже після 9:00.
  if (on(env.SCHEDULED) && now.getHours() < 9) { console.log('Ще немає 9:00 за Кіпром — працює наступний запуск.'); return; }

  const token = await serviceToken(key);
  const sheetId = env.HOSPODA_SHEET_ID || (await findSheet(token));
  const api = sheetsApi(token);
  const h = { status: async () => ({ sheetId, signedIn: true }), read: async (names) => Object.fromEntries(Object.entries(await api.read(sheetId, names)).map(([k, v]) => [k, v.rows])) };
  const rows = await pullRecipes(h);
  console.log(`Таблиця прочитана: ${rows.recipes.length} страв, ${rows.products.length} товарів.`);
  const mode = String((rows.settings || []).find((x) => String(x.id) === 'generatorMode')?.value || 'manual');
  console.log(`«Складати меню автоматично» в Печі: ${mode === 'auto' ? 'увімкнено' : 'вимкнено — у суботу меню не складатиметься'}.`);

  const r = autoWeek(rows, today, { force: on(env.FORCE) || on(env.DRY_RUN), now: now.toISOString() });
  if (r.skip) { console.log(`Тиждень ${weekLabel(r.week)}: нічого не роблю — ${r.skip}.`); return; }

  const byKey = new Map(r.cards.map((c) => [c.key, c]));
  const names = new Map(rows.products.map((p) => [String(p.id), p.name]));
  console.log(`\nМеню на ${weekLabel(r.week)}:`);
  for (const s of weekSlots(r.week)) {
    if (!r.plan[s.id]) continue;
    const p = r.portions.get(s.id) ?? 1;
    console.log(`  ${s.date} ${slotTitle({ ...s, weekend: s.slot === 'weekend' || [0, 6].includes(new Date(`${s.date}T12:00:00Z`).getUTCDay()) })}: ${byKey.get(r.plan[s.id])?.name}${p !== 1 ? ` (порція ×${p})` : ''}`);
  }
  const buys = r.buyRequests.filter((b) => b.status !== 'dropped' && Number(b.qty) > 0);
  console.log(`\nЗакупи для Комори (${buys.length}):`);
  for (const b of buys) console.log(`  ${names.get(String(b.productId)) || b.productId}: ${b.qty}`);

  if (on(env.DRY_RUN)) { console.log('\nПеревірка: у таблицю нічого не записано.'); return; }

  // Поки складали, план міг з'явитися з планшета — перевіряємо ще раз перед записом.
  const again = autoWeek(await pullRecipes(h), today, { force: true });
  if (again.skip) { console.log(`\nНе записую: ${again.skip}.`); return; }
  const n1 = await upsertRows(api, sheetId, 'mealPlan', r.mealPlan);
  const n2 = await upsertRows(api, sheetId, 'buyRequests', r.buyRequests);
  console.log(`\nЗаписано: план ${n1} рядків, закупи ${n2} рядків. Комора й Піч візьмуть їх при наступній синхронізації.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => { console.error(`Помилка: ${e.message}`); process.exit(1); });
}
