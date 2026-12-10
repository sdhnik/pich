import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getMeta, setMeta, delMeta } from '../db.js';
import { pullRecipes, pushOutbox } from '../sync.js';
import { hospoda, AuthNeeded } from '../hospoda.js';
import { legacyConnection, migrate } from '../migrate.js';
import { buildLibrary } from '../core/recipes.js';
import { planLinks, applyLinks } from '../core/link.js';
import { outOfStock, todayISO, stockState, inRecipesOf } from '../core/stock.js';
import { freezeToday, thawTomorrow, freezerRow } from '../core/freezer.js';
import { mergeSets } from '../core/sets.js';
import { applyDays, foldSets, setDishDays } from '../core/today.js';
import { seedRows } from '../core/seed.js';
import * as S from '../core/session.js';
import { startAlarm, stopAlarm } from '../alarm.js';
import { keepAwake } from '../wakelock.js';
import { Library } from './Library.jsx';
import { Week } from './Week.jsx';
import { Plan } from './Plan.jsx';
import { makeContext, generateWeek, alternatives as altOf, planSummary, homeGrams, slotsToRebuild, rebuildWeek, homeSwaps, dishNeeds } from '../core/generator.js';
import { availableAt, shortOf, fromHome } from '../core/fromHome.js';
import { planIndex, weekFromIndex, rowsOf, planToday, pastSlots, lastBought, daysWeek, requestsOf, mondayOf, weekLabel, keyOf, plannedUses } from '../core/plan.js';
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
import { AlarmBanner } from './components.jsx';

const AUTH = 'Вхід у Google минув';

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

/** Стан запасів → { home: грами свіжого, frozen: Map productId → { grams, since } } для генератора. */
function homeAndFrozen(products, state) {
  const fresh = new Map(); const frozenU = new Map();
  for (const [id, x] of state) {
    if (x.stock !== null && x.stock - x.frozen > 1e-9) fresh.set(id, x.stock - x.frozen);
    if (x.frozen > 1e-9) frozenU.set(id, x);
  }
  const frozen = new Map();
  const g = homeGrams(products, new Map([...frozenU].map(([id, x]) => [id, x.frozen])));
  for (const [id, grams] of g) frozen.set(id, { grams, since: frozenU.get(id).frozenSince });
  return { home: homeGrams(products, fresh), frozen };
}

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
  const rowsRef = useRef(null);
  rowsRef.current = rows;
  const pushing = useRef(null);

  // Завантаження з IndexedDB, потім синхронізація при відкритті.
  useEffect(() => {
    (async () => {
      const [r, sy, se, ob, dr, acc, nt] = await Promise.all([getMeta('rows'), getMeta('sync'), getMeta('session'), getMeta('outbox'), getMeta('draft'), hospoda.init().catch(() => hospoda.status()), getMeta('notice')]);
      if (r) setRows(r);
      if (nt) setNoticeState(nt);
      if (dr) setDraftState(dr);
      if (ob?.length) { outboxRef.current = ob; setOutboxState(ob); }
      setAccount(acc);
      if (sy) setSync((x) => ({ ...x, lastSync: sy.lastSync }));
      if (se && se.phase !== 'finish') { sessionRef.current = se; setSessionState(se); }
      setReady(true);
      // Комора на цьому пристрої вже ввійшла й знайшла таблицю — Піч бачить її одразу.
      if (acc.sheetId) runSync();
      // Токен Google живе годину: перший дотик після паузи сам продовжує вхід, без кнопки «Увійти».
      hospoda.keepSignedIn(() => runSync());
      legacyConnection().then(setLegacy);
    })();
  }, []);

  /* ---------- Черга змін для таблиці ---------- */

  function saveOutbox(list) {
    outboxRef.current = list;
    setOutboxState(list);
    return setMeta('outbox', list);
  }
  const enqueue = (ops) => saveOutbox(outboxRef.current.concat(ops));

  /**
   * Відправити чергу. Відправлене прибирається лише після успіху; додане тим часом піде наступним заходом.
   * Помилку видно в бібліотеці й у вікні синхронізації — черга лишається до наступної спроби.
   */
  async function flush() {
    if (!(await hospoda.status()).sheetId) return true;
    while (pushing.current) await pushing.current;
    if (!outboxRef.current.length) return true;
    const ok = await flushOnce();
    if (ok && outboxRef.current.length) return flush();
    return ok;
  }

  function flushOnce() {
    const sent = outboxRef.current;
    pushing.current = pushOutbox(hospoda, sent)
      .then(async () => {
        // Відправлене вже в таблиці: кладемо його в локальну копію, щоб не зникло до наступного читання.
        const links = sent.filter((o) => o.kind === 'link').map((o) => o.data);
        const sets = sent.filter((o) => o.kind === 'set').map((o) => o.data);
        const days = sent.filter((o) => o.kind === 'days').map((o) => o.data);
        const planRows = sent.filter((o) => o.kind === 'plan').map((o) => o.data);
        const buyRows = sent.filter((o) => o.kind === 'buy').map((o) => o.data);
        const settingRows = sent.filter((o) => o.kind === 'setting').map((o) => o.data);
        // журнал готування (грами для списання) і морозилка — теж, щоб залишки не стрибали до наступного читання
        const cookRowsSent = sent.filter((o) => o.kind === 'cooklog').map((o) => ({ id: o.data.id, at: o.data.at, recipeId: o.data.recipeId, used: o.data.used, missing: o.data.missing }));
        const freezerSent = sent.filter((o) => o.kind === 'freezer').map((o) => o.data);
        if (rowsRef.current && (links.length || sets.length || days.length || planRows.length || buyRows.length || settingRows.length || cookRowsSent.length || freezerSent.length)) {
          const r = rowsRef.current;
          const next = { ...r, ingredients: applyLinks(r.ingredients || [], links), sets: mergeSets(r.sets || [], sets), recipes: applyDays(r.recipes || [], days), mealPlan: mergePlan(r.mealPlan || [], planRows), buyRequests: mergePlan(r.buyRequests || [], buyRows), settings: mergePlan(r.settings || [], settingRows),
            cooklog: mergeById(r.cooklog || [], cookRowsSent), freezer: mergeById(r.freezer || [], freezerSent) };
          rowsRef.current = next;
          setRows(next);
          await setMeta('rows', next);
        }
        await saveOutbox(outboxRef.current.filter((o) => !sent.includes(o)));
        setPushError('');
        return true;
      })
      .catch((e) => {
        if (e instanceof AuthNeeded) setSync((x) => ({ ...x, status: 'auth', error: AUTH }));
        setPushError(e instanceof AuthNeeded ? AUTH : e.message || 'Не вдалося записати в таблицю');
        return false;
      })
      .finally(() => { pushing.current = null; hospoda.status().then(setAccount); });
    return pushing.current;
  }

  async function runSync() {
    const acc = await hospoda.status();
    setAccount(acc);
    if (!acc.sheetId) return false;
    if (!acc.signedIn) { setSync((x) => ({ ...x, status: 'auth', error: AUTH })); return false; }
    setSync((x) => ({ ...x, status: 'busy', error: '' }));
    try {
      await flush();
      const data = await pullRecipes(hospoda);
      const lastSync = new Date().toISOString();
      await Promise.all([setMeta('rows', { ...data, demo: false }), setMeta('sync', { lastSync })]);
      setRows({ ...data, demo: false });
      setSync({ lastSync, status: 'ok', error: '' });
      synced.current = true;
      // Упевнені збіги з товарами Комори дописуємо в таблицю самі.
      const queued = new Set(outboxRef.current.filter((o) => o.kind === 'link').map((o) => o.data.name.toLowerCase()));
      const auto = planLinks(data.ingredients, data.products).auto.filter((l) => !queued.has(l.name.toLowerCase()));
      if (auto.length) { await enqueue(auto.map((data) => ({ kind: 'link', data }))); flush(); }
      // Наборів більше немає: їхні дні один раз переходять у дні страв, набори — видалені.
      const queuedSets = new Set(outboxRef.current.filter((o) => o.kind === 'set').map((o) => o.data.id));
      const liveSets = (data.sets || []).filter((x) => !queuedSets.has(x.id));
      if (liveSets.length) {
        const fold = foldSets(liveSets, buildLibrary(data), data.recipes);
        await enqueue([...fold.days.map((d) => ({ kind: 'days', data: d })), ...fold.drop.map((d) => ({ kind: 'set', data: d }))]);
        flush();
      }
      return true;
    } catch (e) {
      const auth = e instanceof AuthNeeded;
      setSync((x) => ({ ...x, status: auth ? 'auth' : 'error', error: auth ? AUTH : e.message || 'Помилка синхронізації' }));
      return false;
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
  const pending = (kind) => outbox.filter((o) => o.kind === kind).map((o) => o.data);
  const view = useMemo(() => {
    if (!rows) return null;
    const links = pending('link');
    const ingredients = applyLinks(rows.ingredients || [], links.concat(planLinks(applyLinks(rows.ingredients || [], links), rows.products || []).auto));
    return { ...rows, ingredients, sets: mergeSets(rows.sets || [], pending('set')), recipes: applyDays(rows.recipes || [], pending('days')) };
  }, [rows, outbox]);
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
  const cookRows = useMemo(() => {
    if (!rows) return [];
    const seen = new Set((rows.cooklog || []).map((r) => String(r.id || '')));
    return [...(rows.cooklog || []), ...pending('cooklog').filter((r) => !seen.has(String(r.id)))];
  }, [rows, outbox]);
  const freezerRows = useMemo(() => (rows ? mergeById(rows.freezer || [], pending('freezer')) : []), [rows, outbox]);
  const stockOpts = useMemo(() => (view ? { cooklog: cookRows, freezer: freezerRows, inRecipes: inRecipesOf(view.recipes || [], view.ingredients || []) } : {}), [view, cookRows, freezerRows]);
  const maybeOut = useMemo(() => (rows && !rows.demo ? outOfStock(rows.products, rows.events, today, stockOpts) : new Set()), [rows, today, stockOpts]);
  const linksAsk = useMemo(() => (view && !rows.demo && (rows.products || []).length ? planLinks(view.ingredients, rows.products).ask : []), [view]);

  /* ---------- План тижня (генератор) ---------- */

  const planIdx = useMemo(() => planIndex(rows?.mealPlan || [], pending('plan')), [rows, outbox]);
  const thisWeek = mondayOf(today);

  /* ---------- Порції під ціль Безміна (етап 7) ---------- */

  const settingOf = (id, def) => pending('setting').filter((x) => x.id === id).pop()?.value
    ?? (rows?.settings || []).find((x) => String(x.id) === id)?.value ?? def;
  const portionsOn = String(settingOf('portionsMode', 'goal') || 'goal') !== 'off';
  const productsById = useMemo(() => new Map((rows && !rows.demo ? rows.products || [] : []).map((p) => [String(p.id), p])), [rows]);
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
  const libCards = useMemo(() => (todayPortions.size ? cards.map((c) => (todayPortions.has(c.key) ? scaleDish(c, todayPortions.get(c.key)) : c)) : cards), [cards, todayPortions]);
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
    const shop = weekStart > today ? addDays(weekStart, -1) : today; // запаси на день закупів (або на сьогодні)
    return makeContext({
      weekStart, dishes: cards, recipes: view.recipes || [], products,
      // Запас на день закупів — уже без страв плану, які ще приготуємо до нього; заморожене окремо.
      ...homeAndFrozen(products, stockState(products, rows.events || [], shop, { ...stockOpts, planned: plannedUses(planIdx, cards, productsById, today, shop, cookRows) })),
      bought: lastBought(rows.events || []), cooklog: rows.cooklog || [], seed,
    });
  };
  const genCtx = useMemo(() => (view && screen === 'week' ? ctxFor(shown, draft?.seed || 0) : null), [view, cards, shown, today, screen, draft?.seed]);

  // План наступного тижня без закупів для Комори (підтверджений до Печі 0.10) або із закупами без need
  // (до 0.10.2): дораховуємо раз, самі.
  const autoBuy = useRef('');
  useEffect(() => {
    if (!view || rows.demo || !account.sheetId) return;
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
  }, [view, planIdx, cards, thisWeek, account.sheetId]);
  function setNotice(n) {
    setNoticeState(n);
    return n ? setMeta('notice', n) : delMeta('notice');
  }

  // Крок 5. «Не було в магазині» (Комора): страви, яким бракує цих товарів, міняємо на те, що є вдома.
  // Минулі й сьогоднішні слоти не чіпаються. Спроба на той самий набір — раз (meta 'rebuilt').
  const rebuilding = useRef(false);
  useEffect(() => {
    if (!view || rows.demo || !account.sheetId || !synced.current || rebuilding.current) return;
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

  // Автозаміна (10 грудня): страві сьогодні чи завтра точно бракує продукту (залишок зі списанням) —
  // ставимо страву того ж слоту, для якої все є вдома, без докупівель. Той самий випадок — раз (meta 'swapped').
  const swapping = useRef(false);
  useEffect(() => {
    if (!view || rows.demo || !account.sheetId || !synced.current || swapping.current || sessionRef.current) return;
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
          const short = shortOf(u.uses, avail).filter((pid) => !toBuy.has(`${mondayOf(u.date)}/${pid}`));
          const key = `${u.id}|${u.recipeId}|${short.sort().join(',')}`;
          if (!short.length || done.includes(key)) { take(u.uses); continue; }
          await setMeta('swapped', [...done.slice(-40), key]);
          const week = mondayOf(u.date);
          const plan = weekFromIndex(planIdx, week, cards);
          if (!plan) { take(u.uses); continue; }
          const ctx = ctxFor(week);
          const needsOf = (k) => { const c = dishByKey.get(k); return c ? dishNeeds(u.portion !== 1 ? scaleDish(c, u.portion) : c, productsById) : new Map(); };
          const best = homeSwaps(plan.plan, u.id, ctx, (k) => !shortOf(needsOf(k), avail).length)[0];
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
    return fromHome(cards, avail, homeList.products, (c) => dishNeeds(c, productsById));
  };

  // «Складати меню автоматично» (settings.generatorMode = auto): у суботу й неділю, якщо на наступний
  // тиждень плану ще немає, Піч складає й підтверджує його сама — Комора одразу бачить закупи.
  const generatorMode = String((rows?.settings || []).find((x) => String(x.id) === 'generatorMode')?.value || 'manual');
  const pendingMode = pending('setting').filter((x) => x.id === 'generatorMode').pop()?.value;
  const autoMode = (pendingMode ?? generatorMode) === 'auto';
  const autoGen = useRef('');
  useEffect(() => {
    if (!autoMode || !view || rows.demo || !account.sheetId || !synced.current) return;
    const wd = new Date(`${today}T12:00:00Z`).getUTCDay();
    const week = addWeek(thisWeek);
    if (![6, 0].includes(wd) || autoGen.current === week || draft?.weekStart === week || weekFromIndex(planIdx, week, cards)) return;
    autoGen.current = week;
    const ctx = ctxFor(week, Date.now() % 100000 + 1);
    const { plan } = generateWeek(ctx);
    if (!Object.keys(plan).length) return;
    writePlan(rowsOf(week, plan, {}, cards), plan, week, ctx)
      .then(() => setNotice({ weekStart: week, text: `Меню на ${weekLabel(week)} складено автоматично. Закупи вже в Коморі.` }));
  }, [autoMode, view, planIdx, cards, account.sheetId, sync.lastSync, today]);

  // Порції в mealPlan — як рахує Піч зараз: після нової цілі в Безміні (щопонеділка), заміни страви
  // чи перемикача. Минулі дні не чіпаються. Наступний тиждень до дня закупів — ще й закупи для Комори.
  const reconciled = useRef('');
  useEffect(() => {
    if (!view || rows.demo || !account.sheetId || !synced.current) return;
    const toWrite = []; const buys = [];
    for (const week of [thisWeek, addWeek(thisWeek)]) {
      const wk = weekFromIndex(planIdx, week, cards);
      if (!wk) continue;
      const ps = portionsFor(wk.plan);
      const changed = Object.keys(wk.plan).filter((id) => id.slice(0, 10) >= today
        && Math.abs(Number(planIdx.get(id)?.portion || 1) - (ps.get(id) ?? 1)) > 1e-6);
      if (!changed.length) continue;
      toWrite.push(...rowsOf(week, Object.fromEntries(changed.map((id) => [id, wk.plan[id]])), wk.locked, cards, ps));
      if (today < addDays(week, -1)) {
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
  // Без підтвердженого плану тиждень — це звичні дні страв (так Піч працювала до генератора).
  const fromDays = useMemo(() => daysWeek(shown, cards), [shown, cards]);
  const planView = useMemo(() => {
    if (!genCtx) return null;
    const base = draft?.weekStart === shown ? { ...draft, draft: true } : confirmed ? { ...confirmed, draft: false }
      : fromDays ? { plan: fromDays, locked: {}, draft: false, fromDays: true } : null;
    if (!base) return null;
    const portions = portionsFor(base.plan);
    return { ...base, portions, summary: planSummary(base.plan, { ...genCtx, portions }) };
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
        const seed = Date.now() % 100000 + 1;
        const ctx = { ...genCtx, jitter: makeContext({ weekStart: shown, seed }).jitter };
        const cur = planView || { plan: {}, locked: {} };
        const locked = {};
        for (const id of Object.keys(cur.locked || {})) if (cur.plan[id]) locked[id] = cur.plan[id];
        for (const id of past) if (cur.plan[id]) locked[id] = cur.plan[id]; // минуле не міняється
        const skip = [...past].filter((id) => !cur.plan[id]);
        const { plan } = generateWeek(ctx, { locked, skip });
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

  // Дні страв (екран «Тиждень»). На прикладах — лише в копії на планшеті, у таблицю не йде.
  async function changeDays(card, days) {
    const op = setDishDays(view?.recipes || [], card, days);
    if (rowsRef.current?.demo) {
      const next = { ...rowsRef.current, recipes: applyDays(rowsRef.current.recipes || [], [op]) };
      rowsRef.current = next;
      setRows(next);
      await setMeta('rows', next);
      return;
    }
    await enqueue([{ kind: 'days', data: op }]);
    flush();
  }

  // Зв'язки продуктів, вибрані вручну
  const saveLinks = (links) => enqueue(links.map((data) => ({ kind: 'link', data }))).then(() => flush());

  // Новий день і свіжі дані (ревю 10 грудня): планшет може тримати Піч відкритою добу. Раз на хвилину
  // оновлюємо дату; повернулись до вкладки — дата й синхронізація (не частіше ніж раз на 2 хвилини).
  const lastWake = useRef(0);
  useEffect(() => {
    const tick = setInterval(() => { if (!sessionRef.current) setNow(Date.now()); }, 60000);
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

  if (!ready) return <div class="boot" />;

  // Стартовий екран: ще немає ні таблиці, ні прикладів.
  if (preview || (!connected && !rows && !session)) {
    const leave = () => { if (preview) { history.replaceState(null, '', location.pathname); setPreview(false); } };
    return <Start onSignIn={() => signIn().finally(leave)} onDemo={() => { leave(); return rows || connected ? null : useDemo(); }} />;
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
    const log = !logged.length ? null : outbox.some((o) => o.kind === 'cooklog' && logged.includes(o.data.id)) ? 'pending' : 'sent';
    body = <Finish s={session} log={log} onDone={finishDone} />;
  } else if (screen === 'week') {
    body = (
      <Plan
        weeks={weeks} shown={shown} onShow={setShownWeek} view={planView} past={past} today={today} cards={cards} busy={genBusy}
        alternatives={(id) => (planView && genCtx ? altOf(planView.plan, id, genCtx) : [])}
        onGenerate={generate} onConfirm={confirmPlan} onSaveDays={() => writePlan(rowsOf(shown, fromDays, {}, cards), fromDays)} onDiscard={() => setDraft(null)} onSwap={swapDish} onLock={lockDish}
        onDays={() => setScreen('days')} onBack={() => setScreen('library')}
        autoMode={autoMode} onAutoMode={setGeneratorMode} onReset={resetPlan}
        portions={planView?.portions} goal={goal} portionsOn={portionsOn} onPortions={rows?.demo ? null : setPortionsMode}
      />
    );
  } else if (screen === 'days') {
    body = <Week cards={cards} onDays={changeDays} onBack={() => setScreen('week')} />;
  } else {
    body = (
      <Library
        cards={libCards}
        todayPlan={todayPlan}
        unsent={connected && pushError ? { count: outbox.length, error: pushError } : null}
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
  return (
    <>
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
          unsent={outbox.length}
          pushError={pushError}
        />
      )}
    </>
  );
}
