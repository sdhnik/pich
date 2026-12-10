import { useState } from 'preact/hooks';
import { librarySections } from '../core/recipes.js';
import * as S from '../core/session.js';
import { todayCards, slotLabel } from '../core/today.js';
import { Dish, Ico, Logo, Dialog } from './components.jsx';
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

/** Велика картка страви дня. */
function TodayCard({ c, idx, maybeOut, extra, onPick }) {
  const out = outNames(c, maybeOut);
  return (
    <button class={`tcard ${idx >= 0 ? 'on' : ''}`} aria-pressed={idx >= 0} onClick={onPick}>
      {idx >= 0 && <span class="tcard-num">{idx + 1}</span>}
      <span class="tcard-slot">{extra ? 'Інша страва' : slotLabel(c)}</span>
      <Dish dish={c} size={184} img={144} class="soft" />
      <span class="tcard-name">{c.name}</span>
      {c.stage && <span class="pill">{c.stage}</span>}
      {out.length > 0 && (
        <span class="maybe-out"><Ico name="warn" size={16} color="#8A5A00" width={2.4} />Може не бути: {out.join(', ').toLowerCase()}</span>
      )}
    </button>
  );
}

/** «З того, що є»: страви, для яких усе вдома (першими — що доїдають швидкопсувне й заморожене), і ті, яким бракує одного. */
function HomeDialog({ data, sel, onPick, onClose }) {
  const card = (x, note) => {
    const c = x.card; const idx = sel.indexOf(c.key);
    return (
      <button key={c.key} class={`rcard ${idx >= 0 ? 'on' : ''}`} aria-pressed={idx >= 0} onClick={() => onPick(c.key)}>
        {idx >= 0 && <span class="rcard-num">{idx + 1}</span>}
        <Dish dish={c} size={72} img={54} class="soft" />
        <span class="rcard-name">{c.name}</span>
        {note && <span class="rcard-note">{note}</span>}
      </button>
    );
  };
  return (
    <div class="scrim">
      <div class="dialog other" role="dialog" aria-modal="true" aria-labelledby="home-h">
        <div class="dialog-top">
          <h2 id="home-h">З того, що є</h2>
          <button class="btn accent" onClick={onClose}>Готово</button>
        </div>
        <div class="other-scroll">
          <section class="lib-section">
            <h3>Усе є вдома</h3>
            {data.ready.length === 0 && <p class="muted">Немає страви, для якої вдома є все.</p>}
            <div class="lib-grid">{data.ready.map((x) => card(x, x.check.length ? `перевір: ${x.check.join(', ')}` : x.soon ? 'доїдає те, що скоро зіпсується' : ''))}</div>
          </section>
          {data.oneShort.length > 0 && (
            <section class="lib-section">
              <h3>Бракує одного</h3>
              <div class="lib-grid">{data.oneShort.map((x) => card(x, `бракує: ${x.short[0]}`))}</div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** Усі страви, щоб узяти іншу замість запланованої. Вибір той самий, що й на головному екрані. */
function OtherDialog({ cards, sel, onPick, onClose }) {
  const sections = librarySections(cards, new Date());
  return (
    <div class="scrim">
      <div class="dialog other" role="dialog" aria-modal="true" aria-labelledby="other-h">
        <div class="dialog-top">
          <h2 id="other-h">Інша страва</h2>
          <button class="btn accent" onClick={onClose}>Готово</button>
        </div>
        <div class="other-scroll">
          {sections.map((s) => (
            <section class="lib-section" key={s.id}>
              <h3>{s.title}</h3>
              <div class="lib-grid">
                {s.items.map((c) => {
                  const idx = sel.indexOf(c.key);
                  return (
                    <button key={c.key} class={`rcard ${idx >= 0 ? 'on' : ''}`} aria-pressed={idx >= 0} onClick={() => onPick(c.key)}>
                      {idx >= 0 && <span class="rcard-num">{idx + 1}</span>}
                      <Dish dish={c} size={72} img={54} class="soft" />
                      <span class="rcard-name">{c.name}</span>
                      {c.stage && <span class="pill">{c.stage}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function Library({ notice, onNoticeClose, fridge, onFridge, onUndoSwap, fromHomeNow, unsent, cards, todayPlan, maybeOut, linksAsk, nutrition = new Map(), onKcal, demo, connected, sync, onSignIn, onMigrate, session, now, onCook, onContinue, onDiscard, onSync, onLinks, onDemo, onWeek }) {
  const [sel, setSel] = useState([]);
  const [confirm, setConfirm] = useState(null); // 'replace' | 'discard'
  const [other, setOther] = useState(false);
  const [home, setHome] = useState(null); // «З того, що є»: { ready, oneShort }
  const today = new Date();
  const planned = todayPlan || todayCards(cards, today); // план генератора, інакше звичні дні
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const picked = sel.map((k) => byKey.get(k)).filter(Boolean);
  // Узяте з «Інша страва» стає в ряд поруч із запланованими.
  const extra = picked.filter((c) => !planned.includes(c));
  const row = planned.concat(extra);

  const pick = (key) => setSel((cur) => (cur.includes(key) ? cur.filter((x) => x !== key) : cur.length < S.MAX_DISHES ? [...cur, key] : cur));
  const cook = () => {
    if (!picked.length) return;
    if (session) { setConfirm('replace'); return; }
    onCook(picked);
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
          <span class="lib-actions">
          <button class="btn idle mid" onClick={onWeek}><Ico name="calendar" size={22} color="#3C423E" width={2} /> Тиждень</button>
          <button class={`icon-btn ${sync.status === 'busy' ? 'spin' : ''}`} onClick={onSync} aria-label="Синхронізація" title={sync.error || 'Синхронізація'}>
            <Ico name={sync.status === 'busy' ? 'refresh' : syncIcon} size={30} width={2} color={syncColor} />
          </button>
          </span>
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

        {notice && !demo && (
          <div class="note-card">
            <span>{notice.text}</span>
            {notice.undo && <button class="btn soft small" onClick={() => onUndoSwap(notice.undo)}>Повернути</button>}
            <button class="btn soft small" onClick={() => { onNoticeClose(); onWeek(notice.weekStart); }}>Тиждень</button>
            <button class="btn soft small" onClick={onNoticeClose}>Добре</button>
          </div>
        )}

        {!demo && fridge?.freeze.map((f) => (
          <div class="note-card" key={f.key}>
            <span><b>Заморозь {f.exp === todayIso() ? 'сьогодні' : 'до завтра'}:</b> {f.name}, {f.grams} г. До кінця терміну його не приготуємо, а заморожене я поставлю в план першим.</span>
            <button class="btn soft small" onClick={() => onFridge(f, true)}>Заморозив</button>
            <button class="btn soft small" onClick={() => onFridge(f)}>Ні</button>
          </div>
        ))}
        {!demo && fridge?.thaw.map((f) => (
          <div class="note-card" key={f.key}>
            <span><b>Дістань з морозилки на завтра:</b> {f.name}, {f.grams} г</span>
            <button class="btn soft small" onClick={() => onFridge(f)}>Добре</button>
            <button class="btn soft small" onClick={() => onFridge(f, 'gone')}>Його там немає</button>
          </div>
        ))}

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

        {cards.length > 0 && (
          <section class="lib-section">
            <div class="today-head">
              <h2>Сьогодні</h2>
            </div>
            {row.length > 0 ? (
              <div class="today-row">
                {row.map((c) => (
                  <TodayCard key={c.key} c={c} idx={sel.indexOf(c.key)} maybeOut={maybeOut} extra={!planned.includes(c)} onPick={() => pick(c.key)} />
                ))}
              </div>
            ) : (
              <div class="today-empty">
                <b>На сьогодні страв не заплановано</b>
                <p>Оберіть страву на сьогодні або розкладіть страви по днях у «Тижні».</p>
                <button class="btn soft" onClick={onWeek}><Ico name="calendar" size={22} color="#3C423E" width={2} /> Тиждень</button>
              </div>
            )}
            <div class="today-more">
              <button class="btn idle mid" onClick={() => setOther(true)}><Ico name="swap" size={22} color="#3C423E" width={2} /> Інша страва</button>
              {fromHomeNow && <button class="btn idle mid" onClick={() => setHome(fromHomeNow())}><Ico name="home" size={22} color="#3C423E" width={2} /> З того, що є</button>}
            </div>
          </section>
        )}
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
          <span class="selbar-count">{`${picked.length} ${S.plural(picked.length, ['страва', 'страви', 'страв'])}`}</span>
          <button class="round-btn" onClick={() => setSel([])} aria-label="Скинути вибір"><Ico name="close" size={20} color="#5B605C" width={2.2} /></button>
          <button class="btn accent pill-btn" onClick={cook}>Готувати <Ico name="arrow" size={22} color="#FFFFFF" /></button>
        </div>
      )}

      {other && <OtherDialog cards={cards} sel={sel} onPick={pick} onClose={() => setOther(false)} />}
      {home && <HomeDialog data={home} sel={sel} onPick={pick} onClose={() => setHome(null)} />}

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
