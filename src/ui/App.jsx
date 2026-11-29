import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getMeta, setMeta, delMeta } from '../db.js';
import { pullRecipes } from '../sync.js';
import { buildLibrary } from '../core/recipes.js';
import { seedRows } from '../core/seed.js';
import * as S from '../core/session.js';
import { startAlarm, stopAlarm } from '../alarm.js';
import { keepAwake } from '../wakelock.js';
import { Library } from './Library.jsx';
import { Products } from './Products.jsx';
import { Cooking } from './Cooking.jsx';
import { Finish } from './Finish.jsx';
import { SyncModal } from './SyncModal.jsx';
import { AlarmBanner } from './components.jsx';

export function App() {
  const [ready, setReady] = useState(false);
  const [rows, setRows] = useState(null); // рядки таблиці (або приклади)
  const [settings, setSettings] = useState({ syncUrl: '', syncKey: '' });
  const [sync, setSync] = useState({ lastSync: null, status: 'idle', error: '' });
  const [session, setSessionState] = useState(null);
  const [screen, setScreen] = useState('library');
  const [syncOpen, setSyncOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const sessionRef = useRef(null);

  // Завантаження з IndexedDB, потім синхронізація при відкритті.
  useEffect(() => {
    (async () => {
      const [r, st, sy, se] = await Promise.all([getMeta('rows'), getMeta('settings'), getMeta('sync'), getMeta('session')]);
      if (r) setRows(r);
      const s = { syncUrl: '', syncKey: '', ...st };
      setSettings(s);
      if (sy) setSync((x) => ({ ...x, lastSync: sy.lastSync }));
      if (se && se.phase !== 'finish') { sessionRef.current = se; setSessionState(se); }
      setReady(true);
      if (s.syncUrl && s.syncKey) runSync(s);
    })();
  }, []);

  async function runSync(s = settings) {
    if (!s.syncUrl || !s.syncKey) return false;
    setSync((x) => ({ ...x, status: 'busy', error: '' }));
    try {
      const data = await pullRecipes(s);
      const lastSync = new Date().toISOString();
      await Promise.all([setMeta('rows', { ...data, demo: false }), setMeta('sync', { lastSync })]);
      setRows({ ...data, demo: false });
      setSync({ lastSync, status: 'ok', error: '' });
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
    await Promise.all([setMeta('settings', s), delMeta('rows'), delMeta('sync')]);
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

  const cards = useMemo(() => (rows ? buildLibrary(rows) : []), [rows]);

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
    setSession(S.newSession(dishes, Date.now()));
    setScreen('products');
  }

  function openSession() {
    const s = sessionRef.current;
    if (!s) return;
    setScreen(s.phase === 'products' ? 'products' : s.phase === 'finish' ? 'finish' : 'cooking');
  }

  function cookNext() {
    const s = S.next(sessionRef.current, Date.now());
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
        onToggle={(di, key) => act(S.toggleProduct, di, key)}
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
    body = <Finish s={session} onDone={finishDone} />;
  } else {
    body = (
      <Library
        cards={cards}
        demo={!!rows?.demo}
        connected={!!(settings.syncUrl && settings.syncKey)}
        sync={sync}
        session={session}
        now={now}
        onCook={startCooking}
        onContinue={openSession}
        onDiscard={() => setSession(null)}
        onSync={() => setSyncOpen(true)}
        onDemo={useDemo}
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
      {syncOpen && (
        <SyncModal
          settings={settings}
          sync={sync}
          onClose={() => setSyncOpen(false)}
          onSave={saveSettings}
          onSyncNow={() => runSync()}
          onDisconnect={disconnect}
        />
      )}
    </>
  );
}
