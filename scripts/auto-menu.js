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
//   SCHEDULED=1 — запуск за розкладом: працюємо лише від 6:00 за Кіпром, а планове меню — від 9:00 (src/core/shop.js, menuDue)
//
// Приватність (FAM-097, PK-03): репозиторій публічний, журнал запуску бачать усі. Тому в журнал ідуть лише
// службові статуси й лічильники: без назв страв і товарів, кількостей, порцій, залишків і текстів відповідей Google.
// Помилки таблиці ядра — власний текст за HTTP-статусом; невідомі помилки — лише тип (e.name), без тексту й стеку.

import { createSign } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { SEED_AT } from 'hospoda-core/shopping';
import { sheetsApi, SPREADSHEET_TITLE, assertCanWrite, VERSION as CORE_VERSION } from 'hospoda-core';
import { pullRecipes } from '../src/sync.js';
import { autoWeek } from '../src/core/autoWeek.js';
import { todayISO } from '../src/core/stock.js';
import { weekLabel } from '../src/core/plan.js';
import { MENU_FROM, MENU_HOUR, cyprusHour, menuDay, shopOf } from '../src/core/shop.js';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive.metadata.readonly'];
const env = process.env;
const on = (v) => ['1', 'true', 'yes'].includes(String(v || '').toLowerCase());

const b64url = (s) => Buffer.from(s).toString('base64url');

/** Помилка з нашим власним текстом без приватних даних — її можна показати в журналі повністю. */
export class SafeError extends Error {
  constructor(message) { super(message); this.name = 'SafeError'; }
}

/** Тексти для помилок таблиці з ядра — за HTTP-статусом, власні, щоб не залежати від тексту помилки ядра. */
const SHEET_ERRORS = {
  0: 'немає зв’язку з Google або в таблиці немає потрібної вкладки',
  401: 'Google не прийняв токен службового акаунта (HTTP 401)',
  403: 'службовий акаунт не має доступу до таблиці (HTTP 403)',
  404: 'таблицю не знайдено (HTTP 404)',
};

/**
 * Рядок журналу для помилки. Повністю — лише наші SafeError (фіксовані тексти без даних).
 * Помилки таблиці ядра (SheetError) — власний текст за статусом. Решта — лише тип помилки.
 */
export function errorLine(e) {
  if (e?.name === 'SafeError') return `Помилка: ${e.message}`;
  if (e?.name === 'SheetError') {
    const status = Number.isInteger(e.status) ? e.status : 0;
    return `Помилка таблиці: ${SHEET_ERRORS[status] || `Google відповів помилкою (HTTP ${status})`}.`;
  }
  return `Помилка (${String(e?.name || 'невідома').replace(/[^\w]/g, '').slice(0, 40) || 'невідома'}): подробиці не виводяться, щоб не розкрити дані в публічному журналі.`;
}

/**
 * Чи можна цій версії ядра писати в таблицю. Ні — SafeError з фіксованим текстом
 * (лише номери версій, без даних таблиці: журнал публічний, правила PK-03).
 */
export async function canWrite(api, sheetId) {
  try {
    await assertCanWrite(api, sheetId);
  } catch (e) {
    if (e?.name !== 'UpdateRequired') throw e;
    throw new SafeError(/^\d+\.\d+\.\d+$/.test(String(e.need))
      ? `таблиця приймає записи лише від ядра ${e.need} або новішого, а автоменю на ядрі ${CORE_VERSION}. Нічого не записано: оновіть Піч`
      : 'у таблиці незрозуміла позначка мінімальної версії ядра. Нічого не записано');
  }
}

/** Токен доступу службового акаунта (JWT, RS256). scopes — опційно (check-dish бере лише readonly). */
export async function serviceToken(key, fetchFn = globalThis.fetch, scopes = SCOPES) {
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
  // Лише код помилки OAuth (наприклад invalid_grant) і HTTP-статус, без опису від Google.
  if (!res.ok || !j.access_token) throw new SafeError(`Google не видав токен службовому акаунту: ${String(j.error || '').replace(/[^\w.-]/g, '').slice(0, 40) || 'без коду'}, HTTP ${res.status}`);
  return j.access_token;
}

/** Таблиця «Господа», до якої службовому акаунту дали доступ (найстаріша, якщо їх кілька). */
async function findSheet(token, fetchFn = globalThis.fetch, log = console.log) {
  const q = `name='${SPREADSHEET_TITLE}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
  const res = await fetchFn(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q, fields: 'files(id,name)', orderBy: 'createdTime' })}`, { headers: { Authorization: `Bearer ${token}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new SafeError(`Google Drive відповів помилкою ${res.status} (чи увімкнено Google Drive API?)`);
  if (!j.files?.length) throw new SafeError(`Службовий акаунт не бачить таблиці «${SPREADSHEET_TITLE}»: поділіться нею з ним як з редактором`);
  if (j.files.length > 1) log(`Таблиць «${SPREADSHEET_TITLE}» кілька (${j.files.length}), беру найстарішу.`);
  return j.files[0].id;
}

/**
 * Записати рядки, як черга ядра (upsert за id): у наявному рядку переписується змінене, новий дописується.
 * Рядок, який у таблиці новіший (updatedAt більший), не чіпаємо — його змінили на пристрої.
 */
export async function upsertRows(api, id, tab, objects) {
  if (!objects.length) return 0;
  const { [tab]: { header, rows } } = await api.read(id, [tab]);
  if (!header.length) throw new SafeError(`У таблиці немає вкладки «${tab}»`);
  const updates = []; const fresh = [];
  for (const o of objects) {
    const ex = rows.find((r) => r.id === String(o.id));
    if (!ex) fresh.push(o);
    else if (!(ex.updatedAt && o.updatedAt && String(ex.updatedAt) > String(o.updatedAt))) {
      // Лише змінені клітинки: статус, який у цю мить поставила Комора, лишається.
      const cols = new Set(Object.keys(o).filter((k) => String(o[k] ?? '') !== String(ex[k] ?? '')));
      if (cols.size) updates.push({ row: ex._row, obj: { ...ex, ...o }, cols });
    }
  }
  await api.update(id, tab, header, updates);
  await api.append(id, tab, header, fresh);
  return updates.length + fresh.length;
}

/**
 * Час рядків меню, складеного тут: найстаріший з можливих (SEED_AT), а для слоту, що вже є в таблиці, — одразу
 * після його останньої зміни. Меню, яке людина підтвердила на планшеті без зв'язку ще до автоменю,
 * дійде пізніше — і за звичайним правилом черги (перемагає новіший рядок) замінить автоматичне, а не загубиться.
 */
export function yieldToPerson(mealPlan, existing = []) {
  const at = new Map(existing.map((r) => [String(r.id), Date.parse(r.updatedAt)]));
  return mealPlan.map((r) => ({ ...r, updatedAt: at.get(r.id) ? new Date(at.get(r.id) + 1).toISOString() : SEED_AT }));
}

/**
 * Скласти й (якщо не DRY_RUN) записати тиждень. Усе виведення — через log, лише статуси й лічильники.
 * fetchFn, now і log — для тестів на синтетичних даних.
 */
export async function main({ env = process.env, fetchFn = globalThis.fetch, now = new Date(), log = console.log } = {}) {
  if (!env.GOOGLE_SERVICE_ACCOUNT_KEY) throw new SafeError('Немає секрету GOOGLE_SERVICE_ACCOUNT_KEY');
  let key;
  try { key = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_KEY); } catch { throw new SafeError('GOOGLE_SERVICE_ACCOUNT_KEY — не JSON: вставте весь вміст файлу ключа'); }

  const today = todayISO(now);
  log(`Сьогодні ${today}, ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`);
  const hour = cyprusHour(now);
  // GitHub може запустити завдання із запізненням на години: уночі нічого не читаємо й не пишемо.
  if (on(env.SCHEDULED) && hour < MENU_FROM) { log('Ще немає 6:00 за Кіпром — працює ранковий запуск.'); return; }

  const token = await serviceToken(key, fetchFn);
  const sheetId = env.HOSPODA_SHEET_ID || (await findSheet(token, fetchFn, log));
  const api = sheetsApi(token, fetchFn);
  const h = { status: async () => ({ sheetId, signedIn: true }), read: async (names) => Object.fromEntries(Object.entries(await api.read(sheetId, names)).map(([k, v]) => [k, v.rows])) };
  const rows = await pullRecipes(h);
  log(`Таблиця прочитана: ${rows.recipes.length} страв, ${rows.products.length} товарів.`);
  const mode = String((rows.settings || []).find((x) => String(x.id) === 'generatorMode')?.value || 'manual');
  log(`«Складати меню автоматично» в Печі: ${mode === 'auto' ? 'увімкнено' : 'вимкнено — меню саме не складатиметься'}.`);

  const r = autoWeek(rows, today, { force: on(env.FORCE) || on(env.DRY_RUN), hour, now: now.toISOString() });
  if (on(env.DRY_RUN)) {
    const own = autoWeek(rows, today, { hour, now: now.toISOString() });
    log(`Плановий день меню ${weekLabel(r.week)}: ${menuDay(r.week, shopOf(rows.settings))}, від ${MENU_HOUR}:00 за Кіпром. Запуск за розкладом зараз ${own.skip ? `нічого не робив би — ${own.skip}` : 'склав би меню'}.`);
  }
  if (r.skip) { log(`Тиждень ${weekLabel(r.week)}: нічого не роблю — ${r.skip}.`); return; }

  // Лише лічильники: що саме в меню й закупах — у Печі й Коморі, не в публічному журналі.
  const slots = Object.keys(r.plan).length;
  const dishes = new Set(Object.values(r.plan)).size;
  const buys = r.buyRequests.filter((b) => b.status !== 'dropped' && Number(b.qty) > 0).length;
  log(`Тиждень ${weekLabel(r.week)}: складено ${slots} прийомів їжі (${dishes} різних страв), закупів для Комори: ${buys}.`);

  if (on(env.DRY_RUN)) { log('Перевірка: у таблицю нічого не записано. Меню видно лише після запису — у Печі.'); return; }

  // PK-04: таблиця може вимагати новішого ядра для запису (позначка hospoda.minWriterCore).
  // Перевіряємо до першого запису; якщо не можна — нічого не пишемо, запуск падає й створює Issue.
  await canWrite(api, sheetId);

  // Поки складали, план міг з'явитися з планшета — перевіряємо ще раз перед записом.
  const latest = await pullRecipes(h);
  const again = autoWeek(latest, today, { force: true });
  if (again.skip) { log(`Не записую: ${again.skip}.`); return; }
  // Закупи — перші: план у таблиці означає «тиждень готовий», тож якщо запис обірветься між вкладками,
  // наступний запуск складе те саме меню ще раз і допише решту (рядки за id, без дублікатів).
  const n2 = await upsertRows(api, sheetId, 'buyRequests', r.buyRequests);
  const n1 = await upsertRows(api, sheetId, 'mealPlan', yieldToPerson(r.mealPlan, latest.mealPlan));
  log(`Записано: план ${n1} рядків, закупи ${n2} рядків. Комора й Піч візьмуть їх при наступній синхронізації.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => { console.error(errorLine(e)); process.exit(1); });
}
