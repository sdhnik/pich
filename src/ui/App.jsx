import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getMeta, setMeta, delMeta } from '../db.js';
import { pullRecipes, pushOutbox, STALE } from '../sync.js';
import { buildLibrary } from '../core/recipes.js';
import { planLinks, applyLinks } from '../core/link.js';
import { outOfStock, todayISO } from '../core/stock.js';
import { mergeSets, makeSet, editSet, removeSet } from '../core/sets.js';
import { seedRows } from '../core/seed.js';
import * as S from '../core/session.js';
import { startAlarm, stopAlarm } from '../alarm.js';
import { keepAwake } from '../wakelock.js';
import { Library } from './Library.jsx';
import { Products } from './Products.jsx';
import { Cooking } from './Cooking.jsx';
import { Finish } from './Finish.jsx';
import { SyncModal } from './SyncModal.jsx';
import { LinksModal } from './LinksModal.jsx';
import { AlarmBanner } from './components.jsx';

export function App() {
  const [ready, setReady] = useState(false);
  const [rows, setRows] = useState(null); // рядки таблиці (або приклади)
  const [settings, setSettings] = useState({ syncUrl: '', syncKey: '' });
  const [sync, setSync] = useState({ lastSync: null, status: 'idle', error: '' });
  const [session, setSessionState] = useState(null);
  const [screen, setScreen] = useState('library');
  const [syncOpen, setSyncOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);
  const [outbox, setOutboxState] = useState([]); // зміни, що ще не дійшли до таблиці
  const [pushError, setPushError] = useState('');
  const [now, setNow] = useState(Date.now());
  const sessionRef = useRef(null);
  const outboxRef = useRef([]);
  const rowsRef = useRef(null);
  rowsRef.current = rows;
  const pushing = useRef(null);

  // Завантаження з IndexedDB, потім синхронізація при відкритті.
  useEffect(() => {
    (async () => {
      const [r, st, sy, se, ob] = await Promise.all([getMeta('rows'), getMeta('settings'), getMeta('sync'), getMeta('session'), getMeta('outbox')]);
      if (r) setRows(r);
      if (ob?.length) { outboxRef.current = ob; setOutboxState(ob); }
      const s = { syncUrl: '', syncKey: '', ...st };
      setSettings(s);
      if (sy) setSync((x) => ({ ...x, lastSync: sy.lastSync }));
      if (se && se.phase !== 'finish') { sessionRef.current = se; setSessionState(se); }
      setReady(true);
      if (s.syncUrl && s.syncKey) runSync(s);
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
  async function flush(s = settings) {
    if (!s.syncUrl || !s.syncKey) return true;
    while (pushing.current) await pushing.current;
    if (!outboxRef.current.length) return true;
    const ok = await flushOnce(s);
    if (ok && outboxRef.current.length) return flush(s);
    return ok;
  }

  function flushOnce(s) {
    const sent = outboxRef.current;
    pushing.current = pushOutbox(s, sent)
      .then(async () => {
        // Відправлене вже в таблиці: кладемо його в локальну копію, щоб не зникло до наступного читання.
        const links = sent.filter((o) => o.kind === 'link').map((o) => o.data);
        const sets = sent.filter((o) => o.kind === 'set').map((o) => o.data);
        if (rowsRef.current && (links.length || sets.length)) {
          const r = rowsRef.current;
          const next = { ...r, ingredients: applyLinks(r.ingredients || [], links), sets: mergeSets(r.sets || [], sets) };
          rowsRef.current = next;
          setRows(next);
          await setMeta('rows', next);
        }
        await saveOutbox(outboxRef.current.filter((o) => !sent.includes(o)));
        setPushError('');
        return true;
      })
      .catch((e) => { setPushError(e.message || 'Не вдалося записати в таблицю'); return false; })
      .finally(() => { pushing.current = null; });
    return pushing.current;
  }

  async function runSync(s = settings) {
    if (!s.syncUrl || !s.syncKey) return false;
    setSync((x) => ({ ...x, status: 'busy', error: '' }));
    try {
      await flush(s);
      const data = await pullRecipes(s);
      const lastSync = new Date().toISOString();
      await Promise.all([setMeta('rows', { ...data, demo: false }), setMeta('sync', { lastSync })]);
      setRows({ ...data, demo: false });
      setSync(data.stale ? { lastSync, status: 'error', error: STALE } : { lastSync, status: 'ok', error: '' });
      // Упевнені збіги з товарами Комори дописуємо в таблицю самі.
      const queued = new Set(outboxRef.current.filter((o) => o.kind === 'link').map((o) => o.data.name.toLowerCase()));
      const auto = planLinks(data.ingredients, data.products).auto.filter((l) => !queued.has(l.name.toLowerCase()));
      if (auto.length) { await enqueue(auto.map((data) => ({ kind: 'link', data }))); flush(s); }
      return true;
    } catch (e) {
      setSync((x) => ({ ...x, status: 'error', error: e.message || 'Помилка синхронізації' }));
      return false;
    }
  }

  async function saveSettings(s) {
    setSettings(s);
    await setMeta('settings', s);
    return runSync(s);
  }

  async function disconnect() {
    const s = { syncUrl: '', syncKey: '' };
    setSettings(s);
    setRows(null);
    setSync({ lastSync: null, status: 'idle', error: '' });
    await Promise.all([setMeta('settings', s), delMeta('rows'), delMeta('sync'), saveOutbox([])]);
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

  // Рядки таблиці + ще не відправлені зміни: зв'язки продуктів і набори видно одразу.
  const pending = (kind) => outbox.filter((o) => o.kind === kind).map((o) => o.data);
  const view = useMemo(() => {
    if (!rows) return null;
    const links = pending('link');
    const ingredients = applyLinks(rows.ingredients || [], links.concat(planLinks(applyLinks(rows.ingredients || [], links), rows.products || []).auto));
    return { ...rows, ingredients, sets: mergeSets(rows.sets || [], pending('set')) };
  }, [rows, outbox]);
  const cards = useMemo(() => (view ? buildLibrary(view) : []), [view]);
  const today = todayISO(new Date(now));
  const maybeOut = useMemo(() => (rows && !rows.demo ? outOfStock(rows.products, rows.events, today) : new Set()), [rows, today]);
  const linksAsk = useMemo(() => (view && !rows.demo && (rows.products || []).length ? planLinks(view.ingredients, rows.products).ask : []), [view]);

  // Набори
  const saveSet = (draft) => enqueue([{ kind: 'set', data: makeSet(draft) }]).then(() => flush());
  const changeSet = (set, patch) => enqueue([{ kind: 'set', data: editSet(set, patch) }]).then(() => flush());
  const dropSet = (set) => enqueue([{ kind: 'set', data: removeSet(set) }]).then(() => flush());

  // Зв'язки продуктів, вибрані вручну
  const saveLinks = (links) => enqueue(links.map((data) => ({ kind: 'link', data }))).then(() => flush());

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

  function startCooking(dishes, setId = '') {
    setSession(S.newSession(dishes.slice(0, S.MAX_DISHES), Date.now(), setId));
    setScreen('products');
  }

  function openSession() {
    const s = sessionRef.current;
    if (!s) return;
    setScreen(s.phase === 'products' ? 'products' : s.phase === 'finish' ? 'finish' : 'cooking');
  }

  const connected = !!(settings.syncUrl && settings.syncKey);
  const logging = connected && !rows?.demo;

  function cookNext() {
    let s = S.next(sessionRef.current, Date.now());
    if (s.phase === 'finish' && !s.logged && logging) {
      // Журнал готування: у чергу одразу, у таблицю — щойно буде зв'язок.
      s = { ...s, logged: S.cooklogEntries(s).map((e) => e.id) };
      enqueue(S.cooklogEntries(s).map((data) => ({ kind: 'cooklog', data }))).then(() => flush());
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
  } else {
    body = (
      <Library
        cards={cards}
        sets={view?.sets || []}
        unsent={connected && pushError ? { count: outbox.length, error: pushError } : null}
        maybeOut={maybeOut}
        linksAsk={connected ? linksAsk.filter((a) => a.candidates.length).length : 0}
        demo={!!rows?.demo}
        connected={connected}
        sync={sync}
        session={session}
        now={now}
        onCook={startCooking}
        onContinue={openSession}
        onDiscard={() => setSession(null)}
        onSync={() => setSyncOpen(true)}
        onLinks={() => setLinksOpen(true)}
        onDemo={useDemo}
        onSaveSet={saveSet}
        onEditSet={changeSet}
        onDeleteSet={dropSet}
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
      {syncOpen && (
        <SyncModal
          settings={settings}
          sync={sync}
          onClose={() => setSyncOpen(false)}
          onSave={saveSettings}
          onSyncNow={() => runSync()}
          onDisconnect={disconnect}
          onLinks={rows && !rows.demo && (rows.products || []).length ? () => { setSyncOpen(false); setLinksOpen(true); } : null}
          linksLeft={linksAsk.length}
          unsent={outbox.length}
          pushError={pushError}
        />
      )}
    </>
  );
}
