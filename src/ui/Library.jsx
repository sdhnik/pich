import { useState } from 'preact/hooks';
import { librarySections, isUsual, usualLabel } from '../core/recipes.js';
import * as S from '../core/session.js';
import { setCards, setFor, daysOf, defaultSetName, DAY_SHORT, WEEK } from '../core/sets.js';
import { Dish, Ico, Logo, Dialog, useLongPress } from './components.jsx';
import { kcalLabel } from '../core/nutrition.js';
import { GoogleButton } from './GoogleButton.jsx';

const NAMES = { products: 'товари', events: 'події', cooklog: 'журнал', recipes: 'рецепти', ingredients: 'інгредієнти', steps: 'кроки', sets: 'набори' };

/** Перенесення зі старої таблиці: кнопка, хід і результат. */
function MigrateButton({ onMigrate }) {
  const [state, setState] = useState({ busy: false, msg: '', err: false });
  const go = async () => {
    setState({ busy: true, msg: '', err: false });
    try {
      const counts = await onMigrate();
      const parts = Object.entries(counts).filter(([t]) => t !== 'noRecipes').map(([t, n]) => `${NAMES[t] || t}: ${n}`);
      setState({ busy: false, msg: counts.noRecipes ? 'Стара таблиця не віддає рецептів. Оновіть у ній Code.gs і розгорніть нову версію, потім спробуйте ще раз' : parts.length ? `Перенесено — ${parts.join(' · ')}` : 'Нового в старій таблиці немає', err: counts.noRecipes });
    } catch (e) {
      setState({ busy: false, msg: e.message || 'Не вдалося перенести', err: true });
    }
  };
  return (
    <div class="migrate">
      <button class="btn accent" disabled={state.busy} onClick={go}>{state.busy ? 'Переношу…' : 'Перенести зі старої таблиці'}</button>
      {state.msg && <p class={`muted ${state.err ? 'err-text' : ''}`}>{state.msg}</p>}
    </div>
  );
}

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

/** Продукти страви, яких за Коморою може не бути вдома. */
const outNames = (card, maybeOut) => [...new Set(card.ingredients.filter((x) => x.productId && maybeOut.has(x.productId)).map((x) => x.name))];

function SetCard({ item, on, today, onTap, onLong }) {
  const press = useLongPress(onLong, onTap);
  const { set, cards } = item;
  return (
    <button class={`rcard set ${on ? 'on' : ''}`} aria-pressed={on} aria-label={`Набір «${set.name}». Довгий тап — змінити`} {...press}>
      <span class="set-icons">
        {cards.map((c) => <Dish key={c.key} dish={c} size={64} img={46} class="soft" />)}
      </span>
      <span class="rcard-name">{set.name}</span>
      {item.usual && <span class="usual">{usualLabel(today)}</span>}
    </button>
  );
}

function SetDialog({ title, set, cards, onSave, onDelete, onClose }) {
  const [name, setName] = useState(set ? set.name : defaultSetName(cards));
  const [days, setDays] = useState(set ? daysOf(set) : []);
  const [del, setDel] = useState(false);
  const toggle = (d) => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]));
  if (del) {
    return (
      <Dialog title="Видалити набір?" labelId="setdel-h">
        <p class="dialog-text">Набір «{set.name}» зникне. Самі рецепти лишаться.</p>
        <div class="dialog-row">
          <button class="btn soft" onClick={() => setDel(false)}>Скасувати</button>
          <button class="btn danger" onClick={() => { onDelete(set); onClose(); }}>Видалити</button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title={title} labelId="set-h" width={600}>
      <span class="set-icons left">
        {cards.map((c) => <Dish key={c.key} dish={c} size={52} img={38} class="soft" />)}
      </span>
      <label class="field">Назва
        <input value={name} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} />
      </label>
      <div class="field">Зазвичай готую
        <div class="day-chips" role="group" aria-label="Дні тижня">
          {WEEK.map((d) => (
            <button key={d} class={`day-chip ${days.includes(d) ? 'on' : ''}`} aria-pressed={days.includes(d)} onClick={() => toggle(d)}>{DAY_SHORT[d]}</button>
          ))}
        </div>
      </div>
      <div class="dialog-row">
        {set && <button class="btn ghost-danger" onClick={() => setDel(true)}>Видалити</button>}
        <button class="btn soft" onClick={onClose}>Скасувати</button>
        <button class="btn accent" disabled={!name.trim()} onClick={() => { onSave(name, days); onClose(); }}>Зберегти</button>
      </div>
    </Dialog>
  );
}

export function Library({ unsent, cards, sets, maybeOut, linksAsk, nutrition = new Map(), onKcal, demo, connected, sync, onSignIn, onMigrate, session, now, onCook, onContinue, onDiscard, onSync, onLinks, onDemo, onSaveSet, onEditSet, onDeleteSet }) {
  const [sel, setSel] = useState([]);
  const [confirm, setConfirm] = useState(null); // 'replace' | 'discard'
  const [setDlg, setSetDlg] = useState(null); // { mode: 'new' } | { mode: 'edit', set }
  const today = new Date();
  const sections = librarySections(cards, today);
  const setList = setCards(sets, cards, today);
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const picked = sel.map((k) => byKey.get(k)).filter(Boolean);
  const pickedSet = setFor(sets, picked.map((c) => c.key));

  const pick = (key) => setSel((cur) => (cur.includes(key) ? cur.filter((x) => x !== key) : cur.length < S.MAX_DISHES ? [...cur, key] : cur));
  const pickSet = (item) => {
    const keys = item.cards.map((c) => c.key);
    setSel((cur) => (cur.join() === keys.join() ? [] : keys));
  };
  const cook = () => {
    if (!picked.length) return;
    if (session) { setConfirm('replace'); return; }
    onCook(picked, pickedSet?.id || '');
  };

  const bad = sync.status === 'error' || sync.status === 'auth';
  const syncIcon = bad ? 'cloudErr' : connected ? 'cloudOk' : 'cloud';
  const syncColor = bad ? '#B8401C' : connected ? '#3FA374' : '#5B605C';

  return (
    <div class="screen library">
      <div class="lib-scroll">
        <header class="lib-head">
          <div class="lib-title">
            <Logo />
            <div>
              <h1>Піч</h1>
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
            <span>Це рецепти-приклади з меню. Увійдіть через Google, щоб бачити свої.</span>
            <GoogleButton onSignIn={onSignIn} class="small" />
          </div>
        )}

        {linksAsk > 0 && !demo && (
          <div class="note-card">
            <span>{linksAsk} {S.plural(linksAsk, ['продукт рецептів можна', 'продукти рецептів можна', 'продуктів рецептів можна'])} зв'язати з товарами Комори</span>
            <button class="btn soft small" onClick={onLinks}><Ico name="link" size={20} color="#3C423E" /> Зв'язати</button>
          </div>
        )}

        {nutrition.size > 0 && !demo && (() => {
          const part = cards.filter((c) => nutrition.get(c.key) && !nutrition.get(c.key).complete).length;
          return part > 0 && (
            <div class="note-card">
              <span>Калорії пораховано не повністю для {part} {S.plural(part, ['страви', 'страв', 'страв'])}</span>
              <button class="btn soft small" onClick={onKcal}>Деталі</button>
            </div>
          );
        })()}

        {sync.status === 'auth' && !demo && (
          <div class="note-card warn">
            <span>Вхід у Google минув{unsent?.count ? `, ${unsent.count} ${S.plural(unsent.count, ['запис чекає', 'записи чекають', 'записів чекають'])}` : ''}. Готувати можна й так, з останньої копії.</span>
            <GoogleButton onSignIn={onSignIn} cta="Увійти" class="small" />
          </div>
        )}

        {unsent && unsent.count > 0 && sync.status !== 'error' && sync.status !== 'auth' && (
          <div class="note-card warn">
            <span>Не записано в таблицю ({unsent.count}): {unsent.error}. Спробую ще при наступній синхронізації.</span>
            <button class="btn soft small" onClick={onSync}>Деталі</button>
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
            <p>{!connected ? 'Увійдіть через Google, щоб бачити рецепти з таблиці «Господа», або спробуйте застосунок на прикладах.'
              : onMigrate ? 'У таблиці «Господа» ще немає рецептів. На цьому пристрої є підключення до старої таблиці — перенесіть усе звідти. Стара таблиця не зміниться.'
                : 'У таблиці «Господа» ще немає рецептів. Перенесіть їх зі старої таблиці: Комора → ⚙ Налаштування → «Стара таблиця» (на телефоні, де стоїть стара Комора), або відкрийте Піч на планшеті зі старою Книгою рецептів.'}</p>
            <div class="dialog-row">
              {connected && onMigrate ? <MigrateButton onMigrate={onMigrate} /> : connected ? <button class="btn accent" onClick={onSync}>Синхронізація</button> : <GoogleButton onSignIn={onSignIn} class="" />}
              {!connected && <button class="btn soft" onClick={onDemo}>Спробувати на прикладах</button>}
            </div>
          </div>
        )}

        {setList.length > 0 && (
          <section class="lib-section">
            <h2>Набори</h2>
            <div class="lib-grid">
              {setList.map((item) => (
                <SetCard
                  key={item.set.id}
                  item={item}
                  today={today}
                  on={sel.length > 0 && sel.join() === item.cards.map((c) => c.key).join()}
                  onTap={() => pickSet(item)}
                  onLong={() => setSetDlg({ mode: 'edit', set: item.set, cards: item.cards })}
                />
              ))}
            </div>
          </section>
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
                    {kcalLabel(nutrition.get(c.key)) && <span class="kcal">{kcalLabel(nutrition.get(c.key))}</span>}
                    {outNames(c, maybeOut).length > 0 && (
                      <span class="maybe-out"><Ico name="warn" size={15} color="#8A5A00" width={2.4} />Може не бути: {outNames(c, maybeOut).join(', ').toLowerCase()}</span>
                    )}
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
          <span class="selbar-count">{pickedSet ? `Набір «${pickedSet.name}»` : `${picked.length} ${S.plural(picked.length, ['страва', 'страви', 'страв'])}`}</span>
          {picked.length === S.MAX_DISHES && !pickedSet && connected && !demo && (
            <button class="btn soft small" onClick={() => setSetDlg({ mode: 'new', cards: picked })}><Ico name="bookmark" size={20} color="#3C423E" /> Зберегти набір</button>
          )}
          <button class="round-btn" onClick={() => setSel([])} aria-label="Скинути вибір"><Ico name="close" size={20} color="#5B605C" width={2.2} /></button>
          <button class="btn accent pill-btn" onClick={cook}>Готувати <Ico name="arrow" size={22} color="#FFFFFF" /></button>
        </div>
      )}

      {setDlg && (
        <SetDialog
          title={setDlg.mode === 'new' ? 'Новий набір' : 'Набір'}
          set={setDlg.set}
          cards={setDlg.cards}
          onSave={(name, days) => (setDlg.mode === 'new'
            ? onSaveSet({ name, keys: setDlg.cards.map((c) => c.key), days })
            : onEditSet(setDlg.set, { name, days }))}
          onDelete={onDeleteSet}
          onClose={() => setSetDlg(null)}
        />
      )}

      {confirm === 'replace' && (
        <Dialog title="Почати нове готування?" labelId="replace-h">
          <p class="dialog-text">Незавершене готування «{session.title}» буде скинуто разом з його таймерами.</p>
          <div class="dialog-row">
            <button class="btn soft" onClick={() => setConfirm(null)}>Скасувати</button>
            <button class="btn accent" onClick={() => { setConfirm(null); onCook(picked, pickedSet?.id || ''); }}>Почати нове</button>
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
