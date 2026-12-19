import { useState } from 'preact/hooks';
import { VERSION as CORE_VERSION } from 'hospoda-core';
import { testBeep } from '../alarm.js';
import { fullscreenWanted, setFullscreenWanted } from '../fullscreen.js';
import { Ico } from './components.jsx';
import { GoogleButton } from './GoogleButton.jsx';

const fmtTime = (iso) => {
  if (!iso) return 'ще не було';
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return today ? `сьогодні, ${hm}` : `${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')}, ${hm}`;
};

export function SyncModal({ account, sync, onClose, onSignIn, onSyncNow, onSignOut, onImport, onLinks, onKcal, linksLeft = 0, unsent = 0, pushError = '' }) {
  const [confirmOff, setConfirmOff] = useState(false);
  const [full, setFull] = useState(fullscreenWanted());
  const connected = !!account.sheetId;

  return (
    <div class="scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="dialog sync" role="dialog" aria-modal="true" aria-labelledby="sync-h">
        <div class="dialog-top">
          <h2 id="sync-h">Синхронізація</h2>
          <button class="icon-btn soft" onClick={onClose} aria-label="Закрити"><Ico name="close" size={20} color="#3C423E" /></button>
        </div>
        <dl class="facts">
          <dt>Google</dt><dd>{account.email ? `${account.email}${account.signedIn ? '' : ' · вхід минув'}` : 'не ввійшли'}</dd>
          <dt>Таблиця</dt><dd>{connected ? <a href={`https://docs.google.com/spreadsheets/d/${account.sheetId}/edit`} target="_blank" rel="noopener" class="sheet-link">«Господа»<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8" /></svg></a> : 'не підключено'}</dd>
          <dt>Остання синхронізація</dt><dd>{fmtTime(sync.lastSync)}</dd>
          {sync.status === 'error' && <><dt>Помилка</dt><dd class="err">{sync.error}</dd></>}
          <dt>Версія</dt><dd>Піч {__APP_VERSION__} · ядро {CORE_VERSION}</dd>
          {unsent > 0 && <><dt>Чекає запису в таблицю</dt><dd class={pushError ? 'err' : ''}>{unsent}{pushError && pushError !== sync.error ? ` · ${pushError}` : ''}</dd></>}
        </dl>
        {!connected || !account.signedIn ? (
          <>
            <GoogleButton onSignIn={onSignIn} cta={connected ? 'Увійти ще раз' : 'Увійти через Google'} />
            <p class="muted center">{connected ? 'Google пускає на годину. Після входу все, що чекає, запишеться в таблицю.' : 'Та сама таблиця «Господа», що й у Коморі.'}</p>
          </>
        ) : (
          <>
            <button class="btn accent wide" onClick={onSyncNow} disabled={sync.status === 'busy'}>
              <Ico name="refresh" size={22} color="#FFFFFF" />
              {sync.status === 'busy' ? 'Синхронізую…' : 'Синхронізувати зараз'}
            </button>
            <p class="muted center">Автоматично — щоразу при відкритті й після завершення готування.</p>
          </>
        )}
        {onLinks && (
          <button class="btn soft wide-soft" onClick={onLinks}>
            <Ico name="link" size={20} color="#3C423E" /> Продукти й Комора{linksLeft ? ` · ще ${linksLeft} без зв'язку` : ' · усе зв\'язано'}
          </button>
        )}
        {onKcal && (
          <button class="btn soft wide-soft" onClick={onKcal}>Калорії страв</button>
        )}
        {onImport && (
          <button class="btn soft wide-soft" onClick={onImport}>Імпорт рецептів з Markdown</button>
        )}
        <div class="dialog-row between">
          <span>
            <button class="link" onClick={testBeep}>Перевірити звук таймера</button>
            <button class="link" onClick={() => { setFull(!full); setFullscreenWanted(!full); }}>{full ? 'Не розгортати на весь екран' : 'Розгортати на весь екран'}</button>
          </span>
          {account.email && (confirmOff
            ? <button class="link danger" onClick={() => { setConfirmOff(false); onSignOut(); }}>Так, вийти</button>
            : <button class="link danger" onClick={() => setConfirmOff(true)}>Вийти з Google</button>)}
        </div>
      </div>
    </div>
  );
}
