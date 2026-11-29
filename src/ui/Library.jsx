import { useState } from 'preact/hooks';
import { librarySections, isUsual, usualLabel } from '../core/recipes.js';
import * as S from '../core/session.js';
import { Dish, Ico, Logo, Dialog } from './components.jsx';

const WD = ['Неділя', 'Понеділок', 'Вівторок', 'Середа', 'Четвер', "П'ятниця", 'Субота'];
const MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const dayLabel = (d) => `${WD[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;

function continueText(s, now) {
  if (s.phase === 'products') return `Продукти · страва ${s.cur + 1} з ${s.dishes.length}`;
  const d = s.dishes[s.active];
  const run = s.timers.filter((t) => !s.done[t.dish] && S.leftSec(t, now) > 0);
  const base = `${d.name}: крок ${s.step[s.active] + 1} з ${d.steps.length}`;
  if (!run.length) return base;
  return `${base} · ${run.length === 1 ? `таймер «${run[0].label}» ще йде` : `${run.length} ${S.plural(run.length, ['таймер', 'таймери', 'таймерів'])} ще йдуть`}`;
}

export function Library({ cards, demo, connected, sync, session, now, onCook, onContinue, onDiscard, onSync, onDemo }) {
  const [sel, setSel] = useState([]);
  const [confirm, setConfirm] = useState(null); // 'replace' | 'discard'
  const today = new Date();
  const sections = librarySections(cards, today);
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const picked = sel.map((k) => byKey.get(k)).filter(Boolean);

  const pick = (key) => setSel((cur) => (cur.includes(key) ? cur.filter((x) => x !== key) : cur.length < 3 ? [...cur, key] : cur));
  const cook = () => {
    if (!picked.length) return;
    if (session) { setConfirm('replace'); return; }
    onCook(picked);
  };

  const syncIcon = sync.status === 'error' ? 'cloudErr' : connected ? 'cloudOk' : 'cloud';
  const syncColor = sync.status === 'error' ? '#B8401C' : connected ? '#3FA374' : '#5B605C';

  return (
    <div class="screen library">
      <div class="lib-scroll">
        <header class="lib-head">
          <div class="lib-title">
            <Logo />
            <div>
              <h1>Книга рецептів</h1>
              <span>{dayLabel(new Date())}</span>
            </div>
          </div>
          <button class={`icon-btn ${sync.status === 'busy' ? 'spin' : ''}`} onClick={onSync} aria-label="Синхронізація" title={sync.error || 'Синхронізація'}>
            <Ico name={sync.status === 'busy' ? 'refresh' : syncIcon} size={30} width={2} color={syncColor} />
          </button>
        </header>

        {session && (
          <div class="continue">
            <Ico name="clock" size={28} color="#FF6A3D" width={2.2} />
            <span class="continue-text">
              <b>Незавершене готування · {session.title}</b>
              <small>{continueText(session, now)}</small>
            </span>
            <button class="btn ghost-danger" onClick={() => setConfirm('discard')}>Скинути</button>
            <button class="btn accent" onClick={onContinue}>Продовжити</button>
          </div>
        )}

        {demo && (
          <div class="note-card">
            <span>Це рецепти-приклади з меню. Підключіть таблицю, щоб бачити свої.</span>
            <button class="btn soft small" onClick={onSync}>Підключити таблицю</button>
          </div>
        )}

        {sync.status === 'error' && !demo && (
          <div class="note-card warn">
            <span>{sync.error}. Показано останню збережену копію.</span>
            <button class="btn soft small" onClick={onSync}>Деталі</button>
          </div>
        )}

        {!cards.length && (
          <div class="empty">
            <b>Рецептів поки немає</b>
            <p>{connected ? 'У таблиці ще немає рецептів. Додайте їх в аркуші recipes, ingredients і steps або запустіть у скрипті функцію seedRecipes.' : 'Підключіть ту саму таблицю, що й у Коморі, або спробуйте застосунок на прикладах.'}</p>
            <div class="dialog-row">
              <button class="btn accent" onClick={onSync}>{connected ? 'Синхронізація' : 'Підключити таблицю'}</button>
              {!connected && <button class="btn soft" onClick={onDemo}>Спробувати на прикладах</button>}
            </div>
          </div>
        )}

        {sections.map((s) => (
          <section class="lib-section" key={s.id}>
            <h2>{s.title}</h2>
            <div class="lib-grid">
              {s.items.map((c) => {
                const idx = sel.indexOf(c.key);
                return (
                  <button key={c.key} class={`rcard ${idx >= 0 ? 'on' : ''}`} aria-pressed={idx >= 0} onClick={() => pick(c.key)}>
                    {idx >= 0 && <span class="rcard-num">{idx + 1}</span>}
                    <Dish dish={c} size={72} img={54} class="soft" />
                    <span class="rcard-name">{c.name}</span>
                    {c.stage && <span class="pill">{c.stage}</span>}
                    {isUsual(c, today) && <span class="usual">{usualLabel(today)}</span>}
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {picked.length > 0 && (
        <div class="selbar">
          <span class="selbar-icons">
            {picked.map((c, i) => (
              <span class="selbar-ico" key={c.key} role="img" aria-label={`${i + 1}. ${c.name}${c.stage ? `, ${c.stage.toLowerCase()}` : ''}`}>
                <Dish dish={c} size={48} img={32} class="soft" />
                <i>{i + 1}</i>
              </span>
            ))}
          </span>
          <span class="selbar-count">{picked.length} {S.plural(picked.length, ['страва', 'страви', 'страв'])}</span>
          <button class="round-btn" onClick={() => setSel([])} aria-label="Скинути вибір"><Ico name="close" size={20} color="#5B605C" width={2.2} /></button>
          <button class="btn accent pill-btn" onClick={cook}>Готувати <Ico name="arrow" size={22} color="#FFFFFF" /></button>
        </div>
      )}

      {confirm === 'replace' && (
        <Dialog title="Почати нове готування?" labelId="replace-h">
          <p class="dialog-text">Незавершене готування «{session.title}» буде скинуто разом з його таймерами.</p>
          <div class="dialog-row">
            <button class="btn soft" onClick={() => setConfirm(null)}>Скасувати</button>
            <button class="btn accent" onClick={() => { setConfirm(null); onCook(picked); }}>Почати нове</button>
          </div>
        </Dialog>
      )}
      {confirm === 'discard' && (
        <Dialog title="Скинути незавершене готування?" labelId="discard-h">
          <p class="dialog-text">Відмітки й таймери «{session.title}» зникнуть.</p>
          <div class="dialog-row">
            <button class="btn soft" onClick={() => setConfirm(null)}>Скасувати</button>
            <button class="btn danger" onClick={() => { setConfirm(null); onDiscard(); }}>Скинути</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
