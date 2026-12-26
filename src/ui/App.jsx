import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getMeta, setMeta, delMeta, changeList, pichStorage, onPichStorage } from '../db.js';
import { pullRecipes, visibleQueue } from '../sync.js';
import { createFlusher } from '../flusher.js';
import { createPuller } from '../puller.js';
import { heldText, noticeOf } from '../notice.js';
import { updateState, onUpdate, applyUpdate } from '../update.js';
import { onStorageEvent, createSyncLoop } from 'hospoda-core';
import { hospoda, AuthNeeded } from '../hospoda.js';
import { legacyConnection, migrate } from '../migrate.js';
import { buildLibrary } from '../core/recipes.js';
import { planLinks, applyLinks } from '../core/link.js';
import { applyOps } from '../core/applyOps.js';
import { outOfStock, todayISO, stockState, inRecipesOf } from '../core/stock.js';
import { freezeToday, thawTomorrow, freezerRow } from '../core/freezer.js';
import { mergeSets } from '../core/sets.js';
import { applyDays, foldSets } from '../core/today.js';
import { seedRows } from '../core/seed.js';
import * as S from '../core/session.js';
import { startAlarm, stopAlarm } from '../alarm.js';
import { keepAwake } from '../wakelock.js';
import { Library } from './Library.jsx';
import { Plan } from './Plan.jsx';
import { generateWeek, planSummary, slotsToRebuild, rebuildWeek, homeSwaps } from '../core/generator.js';
import { dishUses } from 'hospoda-core/portions';
import { availableAt, missingOf, fromHome, allAtHome } from '../core/fromHome.js';
import { planIndex, weekFromIndex, rowsOf, planToday, pastSlots, habitWeek, requestsOf, mondayOf, weekLabel, keyOf, plannedUses, latePlanWeeks, planRisks, riskText, dayLabel } from '../core/plan.js';
import { dietOf, dayBudget, weekPortions, scaleDish } from '../core/portions.js';
import { Products } from './Products.jsx';
import { Cooking } from './Cooking.jsx';
import { Finish } from './Finish.jsx';
import { SyncModal } from './SyncModal.jsx';
import { LinksModal } from './LinksModal.jsx';
import { Start } from './Start.jsx';
import { ImportModal } from './ImportModal.jsx';
import { CaloriesModal } from './CaloriesModal.jsx';
import { dishNutrition } from '../core/nutrition.js';
import { importDishes } from '../core/markdown.js';
import { AlarmBanner, Notice } from './components.jsx';
import { weekContext, weekSeed, generateOther, withQueuedCooking, swapOptions } from '../core/autoWeek.js';
import { shopOf, shopDates, menuDue, menuWeek, shopChoice, cyprusHour } from '../core/shop.js';
import { shopDateRow } from 'hospoda-core/shopping';

const AUTH = 'Вхід у Google минув';
const FRESH_MS = 15 * 60000;    // старішим даним автоматика не довіряє
const REFRESH_MS = 10 * 60000;  // відкрита на планшеті Піч сама перечитує таблицю

const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addWeek = (iso) => addDays(iso, 7);
/** Рядки mealPlan + записані: новий рядок з тим самим id замінює старий. */
function mergePlan(rows, written) {
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  for (const r of written) byId.set(String(r.id), { ...byId.get(String(r.id)), ...r });
  return [...byId.values()];
}

/** Рядки таблиці + ще не відправлені, за id (новіше перемагає). */
const mergeById = (a = [], b = []) => { const m = new Map(); for (const r of [...a, ...b]) m.set(String(r.id), { ...(m.get(String(r.id)) || {}), ...r }); return [...m.values()]; };

export function App() {
  const [ready, setReady] = useState(false);
  const [rows, setRows] = useState(null); // рядки таблиці (або приклади)
  // Обліковий запис Google і таблиця «Господа»: { email, signedIn, sheetId, pending }.
  const [account, setAccount] = useState({ email: '', signedIn: false, sheetId: '', pending: 0 });
  const [legacy, setLegacy] = useState(null); // адреса й ключ старої таблиці на цьому пристрої
  const [sync, setSync] = useState({ lastSync: null, status: 'idle', error: '' });
  const [session, setSessionState] = useState(null);
  const [screen, setScreen] = useState('library');
  const [syncOpen, setSyncOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [kcalOpen, setKcalOpen] = useState(false);
  // ?start показує стартовий екран і після першого запуску — щоб подивитися.
  const [preview, setPreview] = useState(() => new URLSearchParams(location.search).has('start'));
  const [outbox, setOutboxState] = useState([]); // зміни, що ще не дійшли до таблиці
  // Передане ядру, але ще не записане в таблицю (PK-04): показується, як і черга, доки черга ядра не спорожніє.
  const [sent, setSentState] = useState([]);
  const [pushError, setPushError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [draft, setDraftState] = useState(null); // чернетка генератора: { weekStart, plan, locked, seed }
  const [shownWeek, setShownWeek] = useState(null);
  const [genBusy, setGenBusy] = useState(false);
  const [asked, setAsked] = useState([]); // нагадування морозилки, на які вже відповіли (meta 'freezeAsked')
  const [notice, setNoticeState] = useState(null); // { text, weekStart }: перебудова чи автоплан — показати на головному
  const synced = useRef(false); // у цьому запуску таблицю вже прочитано: автоматика працює лише зі свіжими даними
  const sessionRef = useRef(null);
  const outboxRef = useRef([]);
  const sentRef = useRef([]);
  const rowsRef = useRef(null);
  rowsRef.current = rows;
  const [held, setHeld] = useState(0); // зміни, що чекають оновлення чи виправлення (PK-04)
  const [heldReason, setHeldReason] = useState('');
  // Оновлення й сумісність (PK-04): «Є нова версія», база лише для читання, стара вкладка.
  const [compat, setCompat] = useState({ update: updateState(), storageEvent: '' });
  const [fatal, setFatal] = useState(null); // база цього пристрою незнайома цій версії

  // Завантаження з IndexedDB, потім синхронізація при відкритті.
  useEffect(() => {
    const stopUpdate = onUpdate((update) => setCompat((c) => ({ ...c, update })));
    const onStorage = (e) => setCompat((c) => ({ ...c, storageEvent: e.type === 'incompatible' ? c.storageEvent : e.type }));
    const stopCore = onStorageEvent(onStorage);
    const stopLocal = onPichStorage(onStorage);
    (async () => {
      const [r, sy, se, ob, dr, acc, nt, sn] = await Promise.all([getMeta('rows'), getMeta('sync'), getMeta('session'), getMeta('outbox'), getMeta('draft'), hospoda.init().catch(() => hospoda.status()), getMeta('notice'), getMeta('sent')]);
      if (r) setRows(r);
      if (nt) setNoticeState(nt);
      if (dr) setDraftState(dr);
      if (ob?.length) { outboxRef.current = ob; setOutboxState(ob); }
      if (sn?.length) { sentRef.current = sn; setSentState(sn); }
      // Відкриття бази пройшло: «закрийте інші вкладки» більше не актуальне.
      setCompat((c) => (c.storageEvent === 'blocked' ? { ...c, storageEvent: '' } : c));
      setAccount(acc);
      if (sy) setSync((x) => ({ ...x, lastSync: sy.lastSync }));
      if (se && se.phase !== 'finish') { sessionRef.current = se; setSessionState(se); }
      setReady(true);
      // Комора на цьому пристрої вже ввійшла й знайшла таблицю — Піч бачить її одразу.
      if (acc.sheetId) runSync();
      // Токен Google живе годину: перший дотик після паузи сам продовжує вхід, без кнопки «Увійти».
      hospoda.keepSignedIn(() => runSync());
      legacyConnection().then(setLegacy);
    })().catch((err) => {
      // Порожнього екрана не буде: показуємо, що потрібне оновлення.
      if (err?.name === 'UpdateRequired') { setFatal(err); setReady(true); } else throw err;
    });
    return () => { loop.current.stop(); stopUpdate(); stopCore(); stopLocal(); };
  }, []);

  /* ---------- Черга змін для таблиці ---------- */

  // У базу йде лише різниця: інша відкрита вкладка Печі має в тих самих списках свої записи (changeList).
  function saveList(key, ref, setState, list) {
    const prev = ref.current;
    ref.current = list;
    setState(list);
    return changeList(key, { add: list.filter((o) => !prev.includes(o)), drop: prev.filter((o) => !list.includes(o)) });
  }
  const saveOutbox = (list) => saveList('outbox', outboxRef, setOutboxState, list);
  const saveSent = (list) => saveList('sent', sentRef, setSentState, list);
  // Час меню — коли його підтвердили, а не коли відправили: за ним видно, що воно чекало зв'язку.
  const stamped = (o) => (o.kind === 'plan' ? { ...o, data: { updatedAt: new Date().toISOString(), ...o.data } } : o);
  const enqueue = (ops) => saveOutbox(outboxRef.current.concat(ops.map((o) => ({ ...stamped(o), oid: crypto.randomUUID() }))));

  /** Відправлене вже в таблиці: кладемо його в локальну копію, щоб не зникло до наступного читання. */
  async function applySent(sent) {
    puller.current?.note(sent);
    if (!rowsRef.current) return;
    const next = applyOps(rowsRef.current, sent);
    rowsRef.current = next;
    setRows(next);
    await setMeta('rows', next);
  }

  // Черга → ядро → таблиця (src/flusher.js): прибирається лише передане, утримане не крутить синхронізацію.
  const flusher = useRef(null);
  if (!flusher.current) {
    flusher.current = createFlusher({
      h: hospoda,
      get: () => outboxRef.current,
      save: (list) => saveOutbox(list),
      getSent: () => sentRef.current,
      saveSent: (list) => saveSent(list),
      applySent: (sent) => applySent(sent),
      connected: async () => !!(await hospoda.status()).sheetId,
    });
  }

  /**
   * Відправити чергу. Помилку чи зміни, що чекають, видно в бібліотеці й у вікні синхронізації —
   * черга лишається до наступної спроби.
   */
  async function push() {
    // Меню, підтверджене без зв'язку, іде в таблицю із запізненням: тим часом туди міг записати своє меню й закупи хтось інший.
    const late = latePlanWeeks(visibleQueue(outboxRef.current, sentRef.current), Date.now());
    if (late.length) await setMeta('recountBuys', [...new Set([...((await getMeta('recountBuys')) || []), ...late])]);
    const r = await flusher.current.flush();
    if (late.length && r.ok && !r.held) setTimeout(runSync); // рядки таблиці — ще до нашого запису: перечитуємо
    if (r.ok) {
      setHeld(r.held);
      setHeldReason(r.heldReason || '');
      setPushError(r.held ? heldText(r.held, r.heldReason) : '');
    } else {
      const e = r.error;
      if (e instanceof AuthNeeded) setSync((x) => ({ ...x, status: 'auth', error: AUTH }));
      setPushError(e instanceof AuthNeeded ? AUTH : e?.message || 'Не вдалося записати в таблицю');
    }
    hospoda.status().then(setAccount);
    return r;
  }

  /** Відправити чергу одразу після зміни. Не вийшло через зв'язок — синхронізація повторить спробу сама. */
  async function flush() {
    const r = await push();
    if (!r.ok && !(r.error instanceof AuthNeeded)) runSync();
  }

  const puller = useRef(null);
  puller.current ||= createPuller({ flush: () => latest.current.push(), pull: () => pullRecipes(hospoda) });
  const latest = useRef(null);
  latest.current = { push, syncOnce };
  const loop = useRef(null);
  loop.current ||= createSyncLoop({ run: () => latest.current.syncOnce() });
  /** Одночасно йде одна синхронізація; прохання під час неї виконується після, а після помилки спроба повторюється. */
  const runSync = () => loop.current.request();
  const toRecount = useRef([]); // тижні, закупи яких перерахувати після прочитаної таблиці (meta 'recountBuys')

  async function syncOnce() {
    const acc = await hospoda.status();
    setAccount(acc);
    if (!acc.sheetId) return null;
    if (!acc.signedIn) { setSync((x) => ({ ...x, status: 'auth', error: AUTH })); return null; }
    setSync((x) => ({ ...x, status: 'busy', error: '' }));
    try {
      const { pushed, data: read } = await puller.current.run();
      const data = { ...read, demo: false };
      const lastSync = new Date().toISOString();
      // Спершу екран, потім база: зміна, зроблена під час запису в базу, накладеться вже на свіжі рядки.
      rowsRef.current = data;
      setRows(data);
      // Таблицю прочитано, але частину своїх змін не записано: це не «Синхронізовано».
      const all = pushed.ok && !pushed.held;
      if (all) toRecount.current = (await getMeta('recountBuys')) || [];
      setSync({ lastSync, status: all ? 'ok' : 'unsent', error: '' });
      synced.current = true;
      await Promise.all([setMeta('rows', data), setMeta('sync', { lastSync })]);
      // Упевнені збіги з товарами Комори дописуємо в таблицю самі.
      // Передане ядру, але ще не в таблиці, теж рахується: інакше кожна синхронізація ставила б його в чергу знову.
      const queued = new Set(visibleQueue(outboxRef.current, sentRef.current).filter((o) => o.kind === 'link').map((o) => o.data.name.toLowerCase()));
      const auto = planLinks(data.ingredients, data.products).auto.filter((l) => !queued.has(l.name.toLowerCase()));
      if (auto.length) { await enqueue(auto.map((data) => ({ kind: 'link', data }))); flush(); }
      // Наборів більше немає: їхні дні один раз переходять у дні страв, набори — видалені.
      const queuedSets = new Set(visibleQueue(outboxRef.current, sentRef.current).filter((o) => o.kind === 'set').map((o) => o.data.id));
      const liveSets = (data.sets || []).filter((x) => !queuedSets.has(x.id));
      if (liveSets.length) {
        const fold = foldSets(liveSets, buildLibrary(data), data.recipes);
        await enqueue([...fold.days.map((d) => ({ kind: 'days', data: d })), ...fold.drop.map((d) => ({ kind: 'set', data: d }))]);
        flush();
      }
      return pushed.ok;
    } catch (e) {
      const auth = e instanceof AuthNeeded;
      setSync((x) => ({ ...x, status: auth ? 'auth' : 'error', error: auth ? AUTH : e.message || 'Помилка синхронізації' }));
      return auth ? null : false;
    } finally {
      hospoda.status().then(setAccount);
    }
  }

  /** Вхід через Google (лише з дотику) → таблиця «Господа» → рецепти. */
  async function signIn() {
    await hospoda.signIn();
    await hospoda.connect();
    if (rowsRef.current?.demo) { setRows(null); await delMeta('rows'); }
    return runSync();
  }

  /** Перенести все зі старої таблиці (Apps Script) у «Господу», потім перечитати рецепти. */
  async function migrateLegacy() {
    const counts = await migrate(hospoda, legacy);
    await runSync();
    return counts;
  }

  /** Вийти з Google: копія рецептів лишається на планшеті, нові записи чекають наступного входу. */
  async function signOut() {
    await hospoda.signOut();
    setSync({ lastSync: null, status: 'idle', error: '' });
    setAccount(await hospoda.status());
  }

  async function useDemo() {
    const data = { ...seedRows(), demo: true };
    setRows(data);
    await setMeta('rows', data);
  }

  // Сесія: кожна зміна одразу в IndexedDB — переживає перезавантаження вкладки.
  function setSession(next) {
    const s = typeof next === 'function' ? next(sessionRef.current) : next;
    sessionRef.current = s;
    setSessionState(s);
    if (s) setMeta('session', s); else delMeta('session');
  }
  const act = (fn, ...args) => setSession((s) => fn(s, ...args));

  // Рядки таблиці + ще не відправлені зміни: зв'язки продуктів, набори й дні страв видно одразу.
  // Сюди ж — передане ядру, але ще не записане в таблицю (PK-04): після читання таблиці воно не зникає з екрана.
  // waiting — для лічильника «не записано» (усе, разом із незнайомим); visible — для обчислень і екрана:
  // лише записи відомого формату, у хронологічному порядку (передане старше за чергу Печі).
  const waiting = useMemo(() => outbox.concat(sent), [outbox, sent]);
  const visible = useMemo(() => visibleQueue(outbox, sent), [outbox, sent]);
  const pending = (kind) => visible.filter((o) => o.kind === kind).map((o) => o.data);
  const view = useMemo(() => {
    if (!rows) return null;
    const links = pending('link');
    const ingredients = applyLinks(rows.ingredients || [], links.concat(planLinks(applyLinks(rows.ingredients || [], links), rows.products || []).auto));
    return { ...rows, ingredients, sets: mergeSets(rows.sets || [], pending('set')), recipes: applyDays(rows.recipes || [], pending('days')) };
  }, [rows, visible]);
  const cards = useMemo(() => (view ? buildLibrary(view) : []), [view]);
  // Калорії кожної страви з етикеток Комори (на одну порцію, без «за бажанням»).
  const nutrition = useMemo(() => {
    const products = rows && !rows.demo ? rows.products || [] : [];
    if (!products.some((p) => p.kcal100 !== undefined && p.kcal100 !== '')) return new Map();
    const byId = new Map(products.map((p) => [String(p.id), p]));
    return new Map(cards.map((c) => [c.key, dishNutrition(c, byId)]));
  }, [cards, rows]);
  const today = todayISO(new Date(now));
  // Списання приготованого (з 11 грудня): залишок товарів страв = куплене − приготоване, як у Коморі.
  const cookRows = useMemo(() => (rows ? withQueuedCooking(rows.cooklog || [], pending('cooklog')) : []), [rows, visible]);
  const freezerRows = useMemo(() => (rows ? mergeById(rows.freezer || [], pending('freezer')) : []), [rows, visible]);
  const stockOpts = useMemo(() => (view ? { cooklog: cookRows, freezer: freezerRows, inRecipes: inRecipesOf(view.recipes || [], view.ingredients || []) } : {}), [view, cookRows, freezerRows]);
  const maybeOut = useMemo(() => (rows && !rows.demo ? outOfStock(rows.products, rows.events, today, stockOpts) : new Set()), [rows, today, stockOpts]);
  const linksAsk = useMemo(() => (view && !rows.demo && (rows.products || []).length ? planLinks(view.ingredients, rows.products).ask : []), [view]);

  /* ---------- План тижня (генератор) ---------- */

  const planIdx = useMemo(() => planIndex(rows?.mealPlan || [], pending('plan')), [rows, visible]);
  const thisWeek = mondayOf(today);

  /* ---------- Порції під ціль Безміна (етап 7) ---------- */

  const settingOf = (id, def) => pending('setting').filter((x) => x.id === id).pop()?.value
    ?? (rows?.settings || []).find((x) => String(x.id) === id)?.value ?? def;
  const portionsOn = String(settingOf('portionsMode', 'goal') || 'goal') !== 'off';
  const productsById = useMemo(() => new Map((rows && !rows.demo ? rows.products || [] : []).map((p) => [String(p.id), p])), [rows]);
  // Дата закупів: звичний день і разові зміни — спільні з Коморою (вкладка settings).
  const shop = shopOf(rows?.settings || [], pending('setting'));
  const shopKey = JSON.stringify([shop.day, [...shop.dates]]);
  const diet = useMemo(() => (rows && !rows.demo ? dietOf(rows) : null), [rows]);
  const dishByKey = useMemo(() => new Map(cards.map((c) => [c.key, c])), [cards]);
  /** Множники порцій плану: Map slotId → p (вимкнено чи цілі немає — порожня, усе ×1). */
  const portionsFor = (plan) => (portionsOn && diet ? weekPortions(plan || {}, dishByKey, productsById, diet, today) : new Map());
  // Страви сьогоднішнього плану — з перерахованими грамами: їх бачать «Продукти», готування й журнал.
  const todayPortions = useMemo(() => {
    const wk = weekFromIndex(planIdx, thisWeek, cards);
    const plan = Object.fromEntries(Object.entries(wk?.plan || {}).filter(([id]) => id.startsWith(`${today}/`)));
    const ps = portionsFor(plan);
    const byKey = new Map();
    for (const [id, key] of Object.entries(plan)) { const p = ps.get(id); if (p && p !== 1) byKey.set(key, p); }
    return byKey;
  }, [planIdx, today, cards, diet, portionsOn, productsById]);
  // Решта страв — як у рецепті, з тим самим показом кількостей.
  const libCards = useMemo(() => cards.map((c) => scaleDish(c, todayPortions.get(c.key) || 1, productsById)), [cards, todayPortions, productsById]);
  const todayPlan = useMemo(() => planToday(planIdx, today, libCards), [planIdx, today, libCards]);
  const weeks = [
    { weekStart: thisWeek, title: 'Цей тиждень', label: weekLabel(thisWeek) },
    { weekStart: addWeek(thisWeek), title: 'Наступний', label: weekLabel(addWeek(thisWeek)) },
  ];
  // Показуємо: вибраний, інакше тиждень з чернеткою, інакше наступний, якщо на нього вже є план, інакше цей.
  const shown = shownWeek || draft?.weekStart || (weekFromIndex(planIdx, weeks[1].weekStart, cards) ? weeks[1].weekStart : thisWeek);
  /* ---------- Морозилка: заморозити залишок і дістати на завтра ---------- */

  useEffect(() => { getMeta('freezeAsked').then((x) => setAsked(x || [])); }, []);
  const fridge = useMemo(() => {
    if (!rows || rows.demo || !view) return { freeze: [], thaw: [] };
    const products = rows.products || [];
    const st = stockState(products, rows.events || [], today, stockOpts);
    const planned = plannedUses(planIdx, cards, productsById, today, addDays(today, 2), cookRows);
    const fresh = (x) => !asked.includes(x.key);
    return { freeze: freezeToday(st, products, planned, today).filter(fresh), thaw: thawTomorrow(st, products, planned, today).filter(fresh) };
  }, [rows, view, today, stockOpts, planIdx, cards, productsById, cookRows, asked]);
  const answerFridge = async (item, froze = false) => {
    const next = [...asked.slice(-50), item.key];
    setAsked(next);
    await setMeta('freezeAsked', next);
    if (froze === 'gone') {
      // «Його там немає» (викинули чи вже з'їли): заморожене цього товару — status thrown, план його більше не чекає.
      const nowIso = new Date().toISOString();
      const gone = freezerRows.filter((r) => String(r.productId) === item.productId && String(r.status || 'frozen') === 'frozen')
        .map((r) => ({ ...r, status: 'thrown', updatedAt: nowIso }));
      if (gone.length) { await enqueue(gone.map((data) => ({ kind: 'freezer', data }))); flush(); }
    } else if (froze) { await enqueue([{ kind: 'freezer', data: freezerRow(item, today) }]); flush(); }
  };

  const ctxFor = (weekStart, seed = 0) => {
    const products = rows.demo ? [] : rows.products || [];
    return weekContext({
      weekStart, today, cards, recipes: view.recipes || [], ingredients: view.ingredients || [], products, events: rows.events || [],
      planIdx, cooklog: cookRows, freezer: freezerRows, seed, diet: portionsOn ? diet : null, ...shopDates(weekStart, shop),
    });
  };
  const swapsFor = (plan, slotId, ctx, n) => swapOptions(plan, slotId, ctx, {
    today, cards, recipes: view.recipes || [], ingredients: view.ingredients || [], products: rows.demo ? [] : rows.products || [], events: rows.events || [],
    planIdx, cooklog: cookRows, freezer: freezerRows,
  }, n).map((a) => ({ ...a, missing: a.missing.map((pid) => productsById.get(pid)?.name || pid) }));
  const genCtx = useMemo(() => (view && screen === 'week' ? ctxFor(shown, draft?.seed || 0) : null), [view, cards, shown, today, screen, draft?.seed, shopKey, planIdx, cookRows, freezerRows, diet, portionsOn]);

  // Автоматика (меню, заміни, перерахунок закупів і порцій) працює лише зі свіжою таблицею: покупку, меню чи нову
  // дату закупів міг уже записати інший пристрій. Застаріло — спершу синхронізація, а тоді ефекти нижче спрацюють самі.
  const fresh = () => synced.current && Date.now() - Date.parse(sync.lastSync || 0) < FRESH_MS;
  useEffect(() => { if (synced.current && !fresh()) runSync(); }, [today, shopKey, portionsOn]);

  // План наступного тижня без закупів для Комори (підтверджений до Печі 0.10) або із закупами без need
  // (до 0.10.2): дораховуємо раз, самі.
  const autoBuy = useRef('');
  useEffect(() => {
    if (!view || rows.demo || !account.sheetId || !fresh()) return;
    const week = addWeek(thisWeek);
    const plan = weekFromIndex(planIdx, week, cards);
    if (!plan || autoBuy.current === week) return;
    const old = [...(rows.buyRequests || []), ...pending('buy')].filter((r) => String(r.forWeek) === week);
    autoBuy.current = week;
    (async () => {
      // Піч 0.17 (ревю 10 грудня) пише й рядки «вистачає вдома» (qty 0): закупи, пораховані раніше, перераховуємо раз.
      const v2 = (await getMeta('buyV2')) || [];
      if (old.length && v2.includes(week) && old.every((r) => r.need !== undefined && r.need !== '' || r.status === 'dropped')) return;
      await setMeta('buyV2', [...v2.slice(-10), week]);
      const buys = requestsOf(week, plan.plan, { ...ctxFor(week), portions: portionsFor(plan.plan) }, { old });
      if (buys.length) { await enqueue(buys.map((data) => ({ kind: 'buy', data }))); flush(); }
    })();
  }, [view, planIdx, cards, thisWeek, account.sheetId, sync.lastSync]);
  function setNotice(n) {
    setNoticeState(n);
    return n ? setMeta('notice', n) : delMeta('notice');
  }

  // Після запізнілого меню закупи в таблиці можуть бути від двох різних меню. Рахуємо їх ще раз під те, що лишилося:
  // зайві запити отримують dropped, куплене вдруге не проситься. Після дня закупів — уже ні.
  useEffect(() => {
    if (!view || rows.demo || !account.sheetId || !fresh() || !toRecount.current.length || outbox.length || sent.length) return;
    const weeks = toRecount.current;
    toRecount.current = [];
    (async () => {
      const buys = weeks.flatMap((week) => {
        const plan = weekFromIndex(planIdx, week, cards);
        if (!plan || today > shopDates(week, shop).shopDate) return [];
        return requestsOf(week, plan.plan, { ...ctxFor(week), portions: portionsFor(plan.plan) }, { old: rows.buyRequests || [], keepSince: true });
      });
      await enqueue(buys.map((data) => ({ kind: 'buy', data })));
      await setMeta('recountBuys', []);
      flush();
    })();
  }, [view, planIdx, cards, account.sheetId, sync.lastSync, outbox, sent]);

  // Крок 5. «Не було в магазині» (Комора): страви, яким бракує цих товарів, міняємо на те, що є вдома.
  // Минулі й сьогоднішні слоти не чіпаються. Спроба на той самий набір — раз (meta 'rebuilt').
  const rebuilding = useRef(false);
  useEffect(() => {
    if (!view || rows.demo || !account.sheetId || !fresh() || rebuilding.current) return;
    const reqs = mergePlan(rows.buyRequests || [], pending('buy'));
    (async () => {
      rebuilding.current = true;
      try {
        const done = (await getMeta('rebuilt')) || [];
        for (const week of [thisWeek, addWeek(thisWeek)]) {
          const plan = weekFromIndex(planIdx, week, cards);
          const noBuy = new Set(reqs.filter((r) => String(r.forWeek) === week && r.status === 'missing').map((r) => String(r.productId)));
          if (!plan || !noBuy.size) continue;
          const ctx = { ...ctxFor(week), noBuy, afterShop: true };
          const ids = slotsToRebuild(plan.plan, ctx, today);
          const key = `${week}|${[...noBuy].sort().join(',')}|${ids.sort().join(',')}`;
          if (!ids.length || done.includes(key)) continue;
          await setMeta('rebuilt', [...done.slice(-20), key]);
          const next = rebuildWeek(plan.plan, ids, ctx);
          const changed = next.changed.filter((id) => next.plan[id]); // без заміни — страва лишається
          if (!changed.length) continue;
          const full = { ...plan.plan, ...Object.fromEntries(changed.map((id) => [id, next.plan[id]])) };
          await writePlan(rowsOf(week, Object.fromEntries(changed.map((id) => [id, full[id]])), {}, cards), full, week, ctx);
          const names = [...noBuy].map((pid) => (rows.products || []).find((p) => String(p.id) === pid)?.name || pid);
          await setNotice({ weekStart: week, text: `У магазині не було: ${names.join(', ')}. Замінив ${changed.length} ${changed.length === 1 ? 'страву' : changed.length < 5 ? 'страви' : 'страв'}.` });
        }
      } finally { rebuilding.current = false; }
    })();
  }, [view, planIdx, cards, account.sheetId, sync.lastSync, today]);

  // Автозаміна (10 грудня): страві сьогодні чи завтра бракує продукту (точно, або залишок невідомий чи нуль, і не чекає закупів) —
  // ставимо страву того ж слоту, для якої все є вдома, без докупівель. Той самий випадок — раз (meta 'swapped').
  const swapping = useRef(false);
  useEffect(() => {
    if (!view || rows.demo || !account.sheetId || !fresh() || swapping.current || sessionRef.current) return;
    (async () => {
      swapping.current = true;
      try {
        const done = (await getMeta('swapped')) || [];
        const products = rows.products || [];
        const st = stockState(products, rows.events || [], today, stockOpts);
        const planned = plannedUses(planIdx, cards, productsById, today, addDays(today, 1), cookRows);
        // Ще не куплене під план (запит open, покупки після нього немає) — чекаємо закупів, а не міняємо страву.
        // Покупка виконує запит, лише якщо записана після нього (час, а без часу — кінець дня), як у Коморі.
        const lastBuy = new Map();
        for (const e of rows.events || []) {
          if (e.type !== 'bought') continue;
          const at = e.createdAt || `${e.date}T23:59:59.999Z`;
          if (!(lastBuy.get(e.productId) >= at)) lastBuy.set(e.productId, at);
        }
        const toBuy = new Set(mergePlan(rows.buyRequests || [], pending('buy'))
          .filter((r) => String(r.status || 'open') === 'open' && Number(String(r.qty).replace(',', '.')) > 0 && !(lastBuy.get(String(r.productId)) >= String(r.createdAt || '')))
          .map((r) => `${r.forWeek}/${r.productId}`));
        const minus = new Map();
        const take = (uses) => { for (const [pid, g] of uses) minus.set(pid, (minus.get(pid) || 0) + g); };
        for (const u of planned) {
          const avail = availableAt(st, u.date, minus);
          const short = missingOf(u.uses, avail).filter((pid) => !toBuy.has(`${mondayOf(u.date)}/${pid}`));
          const key = `${u.id}|${u.recipeId}|${short.sort().join(',')}`;
          if (!short.length || done.includes(key)) { take(u.uses); continue; }
          await setMeta('swapped', [...done.slice(-40), key]);
          const week = mondayOf(u.date);
          const plan = weekFromIndex(planIdx, week, cards);
          if (!plan) { take(u.uses); continue; }
          const ctx = ctxFor(week);
          const needsOf = (k) => { const c = dishByKey.get(k); return c ? dishUses(c.ingredients, u.portion, productsById) : new Map(); };
          // Заміна — лише страва, для якої вдома є все (12 грудня: невідомий залишок, як у картоплі, не пускає).
          const best = homeSwaps(plan.plan, u.id, ctx, (k) => { const n = needsOf(k); return n.size > 0 && allAtHome(n, avail); })[0];
          const names = short.map((pid) => productsById.get(pid)?.name || pid).join(', ');
          const oldName = dishByKey.get(u.key)?.name || '';
          if (!best) {
            await setNotice({ weekStart: week, text: `Для «${oldName}» бракує: ${names}. Заміни з того, що є вдома, немає.` });
            take(u.uses);
            continue;
          }
          const full = { ...plan.plan, [u.id]: best.key };
          await writePlan(rowsOf(week, { [u.id]: best.key }, plan.locked, cards), full, week, ctx);
          take(needsOf(best.key));
          const when = u.date === today ? 'Сьогодні' : 'Завтра';
          await setNotice({ weekStart: week, text: `${when} замість «${oldName}» — «${dishByKey.get(best.key)?.name}»: бракувало ${names}.`, undo: { week, slotId: u.id, key: u.key } });
        }
      } finally { swapping.current = false; }
    })();
  }, [view, planIdx, cards, account.sheetId, sync.lastSync, today]);

  // «Повернути» з повідомлення автозаміни: стара страва назад (повторно її не міняємо — ключ уже в 'swapped').
  async function undoSwap(u) {
    const plan = weekFromIndex(planIdx, u.week, cards);
    if (!plan) return;
    await writePlan(rowsOf(u.week, { [u.slotId]: u.key }, plan.locked, cards), { ...plan.plan, [u.slotId]: u.key }, u.week, ctxFor(u.week));
    setNotice(null);
  }

  // «З того, що є» (вибір на головному): страви, для яких усе вдома, і ті, яким бракує одного.
  const homeList = useMemo(() => {
    if (!rows || rows.demo || !view) return null;
    const products = rows.products || [];
    const st = stockState(products, rows.events || [], today, stockOpts);
    return { st, products };
  }, [rows, view, today, stockOpts]);
  const fromHomeNow = () => {
    if (!homeList) return null;
    // Що вдома зараз: людина обирає замість запланованого, тож страви плану не віднімаємо.
    const avail = availableAt(homeList.st, today);
    return fromHome(cards, avail, homeList.products, (c) => dishUses(c.ingredients, 1, productsById));
  };

  // «Складати меню автоматично» (settings.generatorMode = auto): за день до закупів о 9:00, найпізніше в суботу, якщо на наступний
  // тиждень плану ще немає, Піч складає й підтверджує його сама — Комора одразу бачить закупи.
  const generatorMode = String((rows?.settings || []).find((x) => String(x.id) === 'generatorMode')?.value || 'manual');
  const pendingMode = pending('setting').filter((x) => x.id === 'generatorMode').pop()?.value;
  const autoMode = (pendingMode ?? generatorMode) === 'auto';
  const autoGen = useRef('');
  const hour = cyprusHour(new Date(now));
  useEffect(() => {
    if (!autoMode || !view || rows.demo || !account.sheetId || !fresh()) return;
    const week = menuWeek(today, shop, (w) => !!weekFromIndex(planIdx, w, cards));
    if (!menuDue(week, today, shop, hour) || autoGen.current === week || draft?.weekStart === week || weekFromIndex(planIdx, week, cards)) return;
    autoGen.current = week;
    const ctx = ctxFor(week, weekSeed(week));
    const { plan } = generateWeek(ctx);
    if (!Object.keys(plan).length) return;
    writePlan(rowsOf(week, plan, {}, cards), plan, week, ctx)
      .then(() => setNotice({ weekStart: week, text: `Меню на ${weekLabel(week)} складено автоматично. Закупи вже в Коморі.` }));
  }, [autoMode, view, planIdx, cards, account.sheetId, sync.lastSync, today, hour, shopKey]);

  // Дату закупів підтвердженого тижня змінили (тут, у Коморі чи звичний день): меню лишається, перераховуються
  // лише закупи — що й скільки купувати, залежить від дати. Раз на кожну дату (meta 'shopCounted').
  const recounting = useRef(false);
  useEffect(() => {
    if (!view || rows.demo || !account.sheetId || !fresh() || recounting.current) return;
    const week = addWeek(thisWeek);
    const { shopDate, nextShop } = shopDates(week, shop);
    const plan = weekFromIndex(planIdx, week, cards);
    if (!plan || today > shopDate) return;
    (async () => {
      recounting.current = true;
      try {
        const key = `${week}|${shopDate}|${nextShop}`;
        const usual = shopDates(week, shopOf());
        const last = (await getMeta('shopCounted')) || `${week}|${usual.shopDate}|${usual.nextShop}`;
        if (last === key) return;
        const old = mergePlan(rows.buyRequests || [], pending('buy'));
        const buys = requestsOf(week, plan.plan, { ...ctxFor(week), portions: portionsFor(plan.plan) }, { old, keepSince: true });
        await setMeta('shopCounted', key);
        await enqueue(buys.map((data) => ({ kind: 'buy', data })));
        flush();
        // Меню без згоди не міняємо, але про страви, до яких щось не доживе, кажемо одразу.
        const risks = planRisks(plan.plan, planSummary(plan.plan, { ...ctxFor(week), portions: portionsFor(plan.plan) }), cards);
        if (risks.length) await setNotice({ weekStart: week, text: `Закупи тепер ${dayLabel(shopDate)}. Не доживе продукт до страви ${riskText(risks[0], shopDate)}${risks.length > 1 ? ` І ще страв: ${risks.length - 1}.` : ''} Заміни — на «Тижні».` });
      } finally { recounting.current = false; }
    })();
  }, [view, planIdx, cards, account.sheetId, sync.lastSync, today, shopKey]);

  // Наступні закупи перенесли пізніше: недільна страва цього тижня могла чекати на свіже з них. Меню не міняємо,
  // лише кажемо, чого бракуватиме. Раз на кожну дату (meta 'nextShopSeen').
  useEffect(() => {
    if (!view || rows.demo || !account.sheetId || !fresh()) return;
    const plan = weekFromIndex(planIdx, thisWeek, cards);
    if (!plan) return;
    (async () => {
      const { shopDate, nextShop } = shopDates(thisWeek, shop);
      const seen = await getMeta('nextShopSeen');
      if (seen === `${thisWeek}|${nextShop}`) return;
      await setMeta('nextShopSeen', `${thisWeek}|${nextShop}`);
      if (!seen?.startsWith(thisWeek) || seen > `${thisWeek}|${nextShop}`) return; // перша поява тижня або закупи раніше
      const risks = planRisks(plan.plan, planSummary(plan.plan, { ...ctxFor(thisWeek), portions: portionsFor(plan.plan) }), cards).filter((x) => x.date >= today);
      if (risks.length) await setNotice({ weekStart: thisWeek, text: `Наступні закупи тепер ${dayLabel(nextShop)}. Не доживе продукт до страви ${riskText(risks[0], shopDate)}${risks.length > 1 ? ` І ще страв: ${risks.length - 1}.` : ''} Заміни — на «Тижні».` });
    })();
  }, [view, planIdx, cards, account.sheetId, sync.lastSync, today, shopKey]);

  async function setShopDate(week, date) {
    await enqueue([{ kind: 'setting', data: shopDateRow(week, date, shop) }]);
    flush();
  }

  // Порції в mealPlan — як рахує Піч зараз: після нової цілі в Безміні (щопонеділка), заміни страви
  // чи перемикача. Минулі дні не чіпаються. Наступний тиждень до дня закупів — ще й закупи для Комори.
  const reconciled = useRef('');
  useEffect(() => {
    if (!view || rows.demo || !account.sheetId || !fresh()) return;
    const toWrite = []; const buys = [];
    for (const week of [thisWeek, addWeek(thisWeek)]) {
      const wk = weekFromIndex(planIdx, week, cards);
      if (!wk) continue;
      const ps = portionsFor(wk.plan);
      const changed = Object.keys(wk.plan).filter((id) => id.slice(0, 10) >= today
        && Math.abs(Number(planIdx.get(id)?.portion || 1) - (ps.get(id) ?? 1)) > 1e-6);
      if (!changed.length) continue;
      toWrite.push(...rowsOf(week, Object.fromEntries(changed.map((id) => [id, wk.plan[id]])), wk.locked, cards, ps));
      if (today < shopDates(week, shop).shopDate) {
        buys.push(...requestsOf(week, wk.plan, { ...ctxFor(week), portions: ps }, { old: mergePlan(rows.buyRequests || [], pending('buy')) }));
      }
    }
    const key = JSON.stringify(toWrite.map((r) => [r.id, r.portion]));
    if (!toWrite.length || reconciled.current === key) return;
    reconciled.current = key;
    enqueue([...toWrite.map((data) => ({ kind: 'plan', data })), ...buys.map((data) => ({ kind: 'buy', data }))]).then(() => flush());
  }, [view, planIdx, cards, account.sheetId, sync.lastSync, today, diet, portionsOn, productsById]);

  async function setPortionsMode(on) {
    await enqueue([{ kind: 'setting', data: { id: 'portionsMode', value: on ? 'goal' : 'off', updatedAt: new Date().toISOString() } }]);
    flush();
  }

  async function setGeneratorMode(on) {
    await enqueue([{ kind: 'setting', data: { id: 'generatorMode', value: on ? 'auto' : 'manual', updatedAt: new Date().toISOString() } }]);
    flush();
  }

  const confirmed = useMemo(() => weekFromIndex(planIdx, shown, cards), [planIdx, shown, cards]);
  const past = useMemo(() => new Set(shown <= today ? pastSlots(shown, today) : []), [shown, today]);
  // Вручну міняти можна й сьогоднішні страви (12 грудня: щоб повернути страву після автозаміни); минулі — ні.
  const fixedSlots = useMemo(() => new Set([...past].filter((id) => id.slice(0, 10) < today)), [past, today]);
  // Без підтвердженого плану цей тиждень — за звичними днями: що найчастіше стояло в цей день (habitWeek).
  // Наступний тиждень порожній, доки його не складе генератор чи не оберуть страви самі (10 грудня).
  const habitual = useMemo(() => habitWeek(shown, planIdx, cards), [shown, planIdx, cards]);
  const fromDays = shown === thisWeek ? habitual : null;
  const planView = useMemo(() => {
    if (!genCtx) return null;
    const base = draft?.weekStart === shown ? { ...draft, draft: true } : confirmed ? { ...confirmed, draft: false }
      : fromDays ? { plan: fromDays, locked: {}, draft: false, fromDays: true } : null;
    if (!base) return null;
    const portions = portionsFor(base.plan);
    const summary = planSummary(base.plan, { ...genCtx, portions });
    // Поруч зі стравою, якій щось не доживе, — чи є чим її замінити.
    const risks = planRisks(base.plan, summary, cards).filter((x) => !pastSlots(shown, today).includes(x.slotId))
      .map((x) => ({ ...x, swap: swapsFor(base.plan, x.slotId, genCtx, 1).some((a) => !a.missing.length) }));
    return { ...base, portions, summary, risks, shopDate: genCtx.shopDate };
  }, [genCtx, draft, confirmed, fromDays, shown, diet, portionsOn, productsById]);
  // Рядок «Під ціль Безміна: …» на «Тижні»: ккал на страви звичайного й важкого дня.
  const goal = useMemo(() => {
    if (!portionsOn || !rows || rows.demo || !diet) return null;
    if (!diet.targets.length) return { none: true };
    const bs = Array.from({ length: 7 }, (_, i) => dayBudget(diet, addDays(shown, i), today));
    const other = bs.find((b) => b.load !== 'hard'); const hard = bs.find((b) => b.load === 'hard');
    return { other: (other || hard).budget, hard: hard?.budget };
  }, [portionsOn, rows, diet, shown, today]);

  function setDraft(d) {
    setDraftState(d);
    return d ? setMeta('draft', d) : delMeta('draft');
  }

  function generate() {
    setGenBusy(true);
    setTimeout(() => {
      try {
        // Перше меню тижня — те саме, що склало б автоменю; «Скласти ще раз» шукає інше.
        const again = !!confirmed || draft?.weekStart === shown;
        const cur = planView || { plan: {}, locked: {} };
        const locked = {};
        for (const id of Object.keys(cur.locked || {})) if (cur.plan[id]) locked[id] = cur.plan[id];
        for (const id of past) if (cur.plan[id]) locked[id] = cur.plan[id]; // минуле не міняється
        const skip = [...past].filter((id) => !cur.plan[id]);
        const { plan, seed } = again ? generateOther(genCtx, { locked, skip }, cur.plan, Date.now() % 100000 + 1)
          : generateOther(genCtx, { locked, skip }, {}, weekSeed(shown), 1);
        setDraft({ weekStart: shown, plan, locked: Object.fromEntries(Object.keys(cur.locked || {}).filter((id) => cur.plan[id]).map((id) => [id, true])), seed });
      } finally { setGenBusy(false); }
    }, 30);
  }

  /** План тижня в таблицю разом із запитами на покупку під нього (Комора купує лише те, чого бракує). */
  async function writePlan(rowsToWrite, fullPlan, week = shown, ctx = genCtx) {
    const skip = week <= today ? pastSlots(week, today) : [];
    // Порції рахуються за всім днем (обидві страви), тож беремо весь план тижня.
    const whole = fullPlan || { ...(weekFromIndex(planIdx, week, cards)?.plan || {}), ...Object.fromEntries(rowsToWrite.filter((r) => r.recipeId && r.status !== 'dropped').map((r) => [r.id, keyOf(r.recipeId, cards)])) };
    const portions = portionsFor(whole);
    rowsToWrite = rowsToWrite.map((r) => (r.recipeId && r.status !== 'dropped' ? { ...r, portion: String(portions.get(r.id) ?? 1) } : r));
    const buys = fullPlan && ctx && !rowsRef.current?.demo
      ? requestsOf(week, fullPlan, { ...ctx, portions }, { skip, old: mergePlan(rowsRef.current?.buyRequests || [], pending('buy')) })
      : [];
    if (rowsRef.current?.demo) {
      const next = { ...rowsRef.current, mealPlan: mergePlan(rowsRef.current.mealPlan || [], rowsToWrite) };
      rowsRef.current = next;
      setRows(next);
      await setMeta('rows', next);
      return;
    }
    await enqueue([...rowsToWrite.map((data) => ({ kind: 'plan', data })), ...buys.map((data) => ({ kind: 'buy', data }))]);
    flush();
  }

  async function confirmPlan() {
    if (!draft) return;
    const toWrite = rowsOf(draft.weekStart, draft.plan, draft.locked, cards);
    // Слоти підтвердженого плану, що в чернетці лишились порожні, прибираємо.
    const old = weekFromIndex(planIdx, draft.weekStart, cards);
    for (const id of Object.keys(old?.plan || {})) {
      if (!draft.plan[id]) { const [date, slot] = id.split('/'); toWrite.push({ id, date, slot, recipeId: '', portion: '', status: 'dropped', locked: '' }); }
    }
    await writePlan(toWrite, draft.plan);
    await setDraft(null);
  }

  /** «Скинути план» майбутнього тижня: слоти й закупи — dropped (автоматика в суботу складе новий). */
  async function resetPlan() {
    const old = weekFromIndex(planIdx, shown, cards);
    if (!old) return;
    const toWrite = Object.keys(old.plan).map((id) => { const [date, slot] = id.split('/'); return { id, date, slot, recipeId: '', portion: '', status: 'dropped', locked: '' }; });
    await writePlan(toWrite, {});
    if (draft?.weekStart === shown) await setDraft(null);
  }

  function swapDish(slotId, key) {
    if (draft?.weekStart === shown) return setDraft({ ...draft, plan: { ...draft.plan, [slotId]: key } });
    if (confirmed) return writePlan(rowsOf(shown, { [slotId]: key }, confirmed.locked, cards), { ...confirmed.plan, [slotId]: key });
    return setDraft({ weekStart: shown, plan: { ...(fromDays || {}), [slotId]: key }, locked: {}, seed: 0 });
  }

  function lockDish(slotId, on) {
    if (draft?.weekStart === shown) {
      const locked = { ...draft.locked }; if (on) locked[slotId] = true; else delete locked[slotId];
      return setDraft({ ...draft, locked });
    }
    if (confirmed) return writePlan(rowsOf(shown, { [slotId]: confirmed.plan[slotId] }, on ? { [slotId]: true } : {}, cards));
    if (fromDays) return setDraft({ weekStart: shown, plan: fromDays, locked: on ? { [slotId]: true } : {}, seed: 0 });
    return null;
  }

  // Зв'язки продуктів, вибрані вручну
  const saveLinks = (links) => enqueue(links.map((data) => ({ kind: 'link', data }))).then(() => flush());

  // Новий день і свіжі дані (ревю 10 грудня): планшет може тримати Піч відкритою добу. Раз на хвилину
  // оновлюємо дату; повернулись до вкладки — дата й синхронізація (не частіше ніж раз на 2 хвилини).
  const lastWake = useRef(0);
  const lastSyncRef = useRef(null);
  lastSyncRef.current = sync.lastSync;
  useEffect(() => {
    const tick = setInterval(() => {
      if (sessionRef.current) return;
      setNow(Date.now());
      if (synced.current && document.visibilityState === 'visible' && Date.now() - Date.parse(lastSyncRef.current || 0) >= REFRESH_MS) runSync();
    }, 60000);
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      setNow(Date.now());
      if (Date.now() - lastWake.current > 120000) { lastWake.current = Date.now(); runSync(); }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => { clearInterval(tick); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onVisible); };
  }, []);

  // Годинник: щосекунди, поки є сесія.
  useEffect(() => {
    if (!session) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    const wake = () => setNow(Date.now());
    document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', wake); };
  }, [!!session]);

  // Екран не гасне на продуктах і готуванні.
  useEffect(() => { keepAwake(screen === 'products' || screen === 'cooking'); }, [screen]);

  const ring = session && session.phase !== 'finish' ? S.ringing(session, now) : null;
  useEffect(() => { if (ring) startAlarm(); else stopAlarm(); }, [ring?.id]);

  function startCooking(dishes) {
    setSession(S.newSession(dishes.slice(0, S.MAX_DISHES), Date.now()));
    setScreen('products');
  }

  function openSession() {
    const s = sessionRef.current;
    if (!s) return;
    setScreen(s.phase === 'products' ? 'products' : s.phase === 'finish' ? 'finish' : 'cooking');
  }

  const connected = !!account.sheetId;
  const logging = connected && !rows?.demo;

  function cookNext() {
    let s = S.next(sessionRef.current, Date.now());
    if (s.phase === 'finish' && !s.logged && logging) {
      // Журнал готування: у чергу одразу, у таблицю — щойно буде зв'язок.
      const entries = S.cooklogEntries(s, Date.now(), rowsRef.current?.products || []);
      s = { ...s, logged: entries.map((e) => e.id), kcal: entries.map((e) => e.kcal) };
      enqueue(entries.map((data) => ({ kind: 'cooklog', data }))).then(() => flush());
    }
    setSession(s);
    if (s.phase === 'finish') setScreen('finish');
  }

  function productsNext() {
    const s = S.productsNext(sessionRef.current);
    setSession(s);
    if (s.phase === 'cooking') setScreen('cooking');
  }

  function finishDone() {
    setSession(null);
    setScreen('library');
    runSync();
  }

  function alarmOpen() {
    setSession((s) => S.ackTimer(S.goTimer(s, ring.id), ring.id));
    setScreen('cooking');
  }

  // Плашка оновлення: ніколи не перериває готування й таймери — під час сесії її немає, оновлення почекає.
  const compatNotice = noticeOf('Піч', { ...compat, localAccess: pichStorage().access, coreAccess: account.storage?.access, writeBlockedBy: account.writeBlockedBy, held, heldReason });
  const onCompat = () => (compatNotice?.action === 'update' ? applyUpdate() : window.location.reload());

  // Поки база відкривається (наприклад, її тримає стара вкладка) — плашка замість порожнього екрана.
  if (!ready) return compatNotice ? <main class="library"><Notice notice={compatNotice} onAction={onCompat} /></main> : <div class="boot" />;
  if (fatal) return <main class="library"><Notice notice={compatNotice || { text: 'Потрібне оновлення', small: fatal.message }} onAction={onCompat} /></main>;

  // Стартовий екран: ще немає ні таблиці, ні прикладів.
  if (preview || (!connected && !rows && !session)) {
    const leave = () => { if (preview) { history.replaceState(null, '', location.pathname); setPreview(false); } };
    return (
      <>
        <Notice notice={compatNotice} onAction={onCompat} />
        <Start onSignIn={() => signIn().finally(leave)} onDemo={() => { leave(); return rows || connected ? null : useDemo(); }} />
      </>
    );
  }

  let body;
  if (screen === 'products' && session?.phase === 'products') {
    body = (
      <Products
        s={session}
        maybeOut={maybeOut}
        onToggle={(di, key) => act(S.toggleProduct, di, key)}
        onMissing={(di, key) => act(S.toggleMissing, di, key)}
        onTab={(di) => act(S.goProducts, di)}
        onNext={productsNext}
        onExit={() => setScreen('library')}
      />
    );
  } else if (screen === 'cooking' && session?.phase === 'cooking') {
    body = (
      <Cooking
        s={session}
        now={now}
        ring={ring}
        on={{
          start: () => act(S.startTimer, Date.now()),
          plus: (id) => act(S.plusMinute, id),
          early: (id) => act(S.doneEarly, id, Date.now()),
          next: cookNext,
          back: () => act(S.back),
          activate: (di) => act(S.activate, di),
          goTimer: (id) => act(S.goTimer, id),
          resume: () => act(S.resumeGo),
          mute: () => act(S.ackTimer, ring.id),
          alarmOpen,
          exit: () => setScreen('library'),
        }}
      />
    );
  } else if (screen === 'finish' && session?.phase === 'finish') {
    const logged = session.logged || [];
    const log = !logged.length ? null : visible.some((o) => o.kind === 'cooklog' && logged.includes(o.data.id)) ? 'pending' : 'sent';
    body = <Finish s={session} log={log} onDone={finishDone} />;
  } else if (screen === 'week') {
    body = (
      <Plan
        weeks={weeks} shown={shown} onShow={setShownWeek} view={planView} past={fixedSlots} today={today} cards={cards} busy={genBusy}
        alternatives={(id) => (planView && genCtx ? swapsFor(planView.plan, id, genCtx) : [])}
        onGenerate={generate} onConfirm={confirmPlan} onSaveDays={() => writePlan(rowsOf(shown, fromDays, {}, cards), fromDays)} onDiscard={() => setDraft(null)} onUseDays={!fromDays && habitual ? () => setDraft({ weekStart: shown, plan: habitual, locked: {}, seed: 0 }) : null} onSwap={swapDish} onLock={lockDish}
        shop={rows?.demo ? null : shopChoice(shown, today, shop)} onShop={(date) => setShopDate(shown, date)}
        onBack={() => setScreen('library')}
        autoMode={autoMode} onAutoMode={setGeneratorMode} onReset={resetPlan}
        portions={planView?.portions} goal={goal} portionsOn={portionsOn} onPortions={rows?.demo ? null : setPortionsMode}
      />
    );
  } else {
    body = (
      <Library
        cards={libCards}
        todayPlan={todayPlan}
        unsent={connected && pushError ? { count: waiting.length || held, error: pushError } : null}
        maybeOut={maybeOut}
        nutrition={nutrition}
        onKcal={() => setKcalOpen(true)}
        linksAsk={connected ? linksAsk.filter((a) => a.candidates.length).length : 0}
        demo={!!rows?.demo}
        connected={connected}
        sync={sync}
        onSignIn={signIn}
        onMigrate={legacy && account.signedIn ? migrateLegacy : null}
        session={session}
        now={now}
        onCook={startCooking}
        onContinue={openSession}
        onDiscard={() => setSession(null)}
        onSync={() => setSyncOpen(true)}
        onLinks={() => setLinksOpen(true)}
        onDemo={useDemo}
        onWeek={(w) => { if (typeof w === 'string') setShownWeek(w); setScreen('week'); }}
        notice={notice}
        onNoticeClose={() => setNotice(null)}
        fridge={fridge}
        onFridge={answerFridge}
        onUndoSwap={undoSwap}
        fromHomeNow={rows && !rows.demo ? fromHomeNow : null}
      />
    );
  }

  const showBanner = ring && screen !== 'cooking';
  const showCompat = screen === 'library' && !session && !ring;
  return (
    <>
      {showCompat && <Notice notice={compatNotice} onAction={onCompat} />}
      {body}
      {showBanner && (
        <AlarmBanner
          title={`${ring.label} — час вийшов`}
          icon={session.dishes[ring.dish]}
          onOpen={alarmOpen}
          onMute={() => act(S.ackTimer, ring.id)}
        />
      )}
      {linksOpen && (
        <LinksModal ask={linksAsk} products={rows?.products || []} onSave={saveLinks} onClose={() => setLinksOpen(false)} />
      )}
      {kcalOpen && (
        <CaloriesModal
          cards={cards}
          nutrition={nutrition}
          onLinks={linksAsk.length ? () => { setKcalOpen(false); setLinksOpen(true); } : null}
          onClose={() => setKcalOpen(false)}
        />
      )}
      {importOpen && (
        <ImportModal
          existing={rows && !rows.demo ? rows.recipes || [] : []}
          onImport={async (dishes) => { await importDishes(hospoda, dishes, view); await runSync(); }}
          onClose={() => setImportOpen(false)}
        />
      )}
      {syncOpen && (
        <SyncModal
          account={account}
          sync={sync}
          onClose={() => setSyncOpen(false)}
          onSignIn={signIn}
          onSyncNow={() => runSync()}
          onSignOut={signOut}
          onImport={account.signedIn ? () => { setSyncOpen(false); setImportOpen(true); } : null}
          onLinks={rows && !rows.demo && (rows.products || []).length ? () => { setSyncOpen(false); setLinksOpen(true); } : null}
          onKcal={nutrition.size ? () => { setSyncOpen(false); setKcalOpen(true); } : null}
          linksLeft={linksAsk.length}
          unsent={waiting.length || held}
          pushError={pushError}
        />
      )}
    </>
  );
}
