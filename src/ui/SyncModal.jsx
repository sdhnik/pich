import { useState } from 'preact/hooks';
import { ping } from '../sync.js';
import { testBeep } from '../alarm.js';
import { fullscreenWanted, setFullscreenWanted } from '../fullscreen.js';
import { Ico } from './components.jsx';

const fmtTime = (iso) => {
  if (!iso) return 'ще не було';
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return today ? `сьогодні, ${hm}` : `${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')}, ${hm}`;
};

export function SyncModal({ settings, sync, onClose, onSave, onSyncNow, onDisconnect, onLinks, linksLeft = 0, unsent = 0, pushError = '' }) {
  const [url, setUrl] = useState(settings.syncUrl);
  const [key, setKey] = useState(settings.syncKey);
  const [check, setCheck] = useState({ state: 'idle', msg: '' });
  const [confirmOff, setConfirmOff] = useState(false);
  const [full, setFull] = useState(fullscreenWanted());
  const connected = !!(settings.syncUrl && settings.syncKey);
  const changed = url.trim() !== settings.syncUrl || key.trim() !== settings.syncKey;

  async function verify() {
    setCheck({ state: 'busy', msg: 'Перевіряю…' });
    try {
      await ping(url, key);
      setCheck({ state: 'ok', msg: 'Таблиця відповідає' });
      return true;
    } catch (e) {
      setCheck({ state: 'error', msg: e.message });
      return false;
    }
  }

  async function connectOrSync() {
    if (changed || !connected) {
      if (!(await verify())) return;
      await onSave({ syncUrl: url.trim(), syncKey: key.trim() });
    } else {
      await onSyncNow();
    }
  }

  return (
    <div class="scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="dialog sync" role="dialog" aria-modal="true" aria-labelledby="sync-h">
        <div class="dialog-top">
          <h2 id="sync-h">Синхронізація</h2>
          <button class="icon-btn soft" onClick={onClose} aria-label="Закрити"><Ico name="close" size={20} color="#3C423E" /></button>
        </div>
        <label class="field">Адреса веб-додатка
          <input type="url" value={url} onInput={(e) => setUrl(e.currentTarget.value)} placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off" />
        </label>
        <label class="field">Ключ
          <input type="password" value={key} onInput={(e) => setKey(e.currentTarget.value)} autocomplete="off" />
        </label>
        <p class="muted">Ті самі адреса й ключ, що в Коморі: один скрипт і одна таблиця для обох застосунків.</p>
        <div class="check-row">
          <button class="btn soft" onClick={verify} disabled={!url || !key}>Перевірити з'єднання</button>
          {check.state !== 'idle' && (
            <span class={`check ${check.state}`}>{check.state === 'ok' && <Ico name="check" size={20} color="#2E7D57" width={3} />}{check.msg}</span>
          )}
        </div>
        <div class="sep" />
        <dl class="facts">
          <dt>Остання синхронізація</dt><dd>{fmtTime(sync.lastSync)}</dd>
          {sync.status === 'error' && <><dt>Помилка</dt><dd class="err">{sync.error}</dd></>}
          {unsent > 0 && <><dt>Чекає запису в таблицю</dt><dd class={pushError ? 'err' : ''}>{unsent}{pushError && pushError !== sync.error ? ` · ${pushError}` : ''}</dd></>}
        </dl>
        <button class="btn accent wide" onClick={connectOrSync} disabled={!url || !key || sync.status === 'busy'}>
          <Ico name="refresh" size={22} color="#FFFFFF" />
          {sync.status === 'busy' ? 'Синхронізую…' : changed || !connected ? 'Підключити таблицю' : 'Синхронізувати зараз'}
        </button>
        <p class="muted center">Автоматично — щоразу при відкритті й після завершення готування.</p>
        {onLinks && (
          <button class="btn soft wide-soft" onClick={onLinks}>
            <Ico name="link" size={20} color="#3C423E" /> Продукти й Комора{linksLeft ? ` · ще ${linksLeft} без зв'язку` : ' · усе зв\'язано'}
          </button>
        )}
        <div class="dialog-row between">
          <span>
            <button class="link" onClick={testBeep}>Перевірити звук таймера</button>
            <button class="link" onClick={() => { setFull(!full); setFullscreenWanted(!full); }}>{full ? 'Не розгортати на весь екран' : 'Розгортати на весь екран'}</button>
          </span>
          {connected && (confirmOff
            ? <button class="link danger" onClick={() => { setConfirmOff(false); onDisconnect(); setUrl(''); setKey(''); }}>Так, відключити й стерти копію</button>
            : <button class="link danger" onClick={() => setConfirmOff(true)}>Відключити таблицю</button>)}
        </div>
      </div>
    </div>
  );
}
