// Тиждень за генератором: скласти, переглянути, замінити й закріпити страви, підтвердити план.
import { useState } from 'preact/hooks';
import { weekSlots, fits } from '../core/generator.js';
import { slotTitle } from '../core/plan.js';
import { portionLabel } from '../core/portions.js';
import { Dish, Ico } from './components.jsx';

const DAY_FULL = ['Неділя', 'Понеділок', 'Вівторок', 'Середа', 'Четвер', "П'ятниця", 'Субота'];
const dayOf = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const dateShort = (iso) => `${Number(iso.slice(8, 10))}.${iso.slice(5, 7)}`;
const kcal = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
/** goal — { none } або { other, hard }: ккал на страви дня (без перекусів), звичайний і важкий день. */
const goalText = (g) => (g.none ? 'У Безміні ще немає цілі, тому порції як у рецептах.'
  : `Під ціль Безміна: ${kcal(g.other)} ккал на страви за день${g.hard && g.hard !== g.other ? `, у важкі дні ${kcal(g.hard)}` : ''}.`);
const gramsText = (list) => list.map((x) => `${x.name} ${x.grams} г`).join(', ');

/** Страва слоту: замінити (3 найкращі або будь-яка інша) і закріпити. */
function SlotDialog({ slot, card, locked, alts, all, onSwap, onLock, onClose }) {
  const [more, setMore] = useState(false);
  const pick = (key) => { onSwap(slot.id, key); onClose(); };
  const Card = ({ c }) => (
    <button key={c.key} class="rcard" onClick={() => pick(c.key)}>
      <Dish dish={c} size={72} img={54} class="soft" />
      <span class="rcard-name">{c.name}</span>
    </button>
  );
  return (
    <div class="scrim">
      <div class="dialog other plan-dlg" role="dialog" aria-modal="true" aria-labelledby="slot-h">
        <div class="dialog-top">
          <h2 id="slot-h">{DAY_FULL[dayOf(slot.date)]} · {slotTitle(slot)}</h2>
          <button class="btn soft" onClick={onClose}>Закрити</button>
        </div>
        <div class="other-scroll">
          {card && (
            <div class="plan-current">
              <Dish dish={card} size={72} img={54} class="soft" />
              <b>{card.name}</b>
              <button class={`btn ${locked ? 'accent' : 'soft'}`} aria-pressed={locked} onClick={() => { onLock(slot.id, !locked); onClose(); }}>
                <Ico name="lock" size={20} color={locked ? '#fff' : '#3C423E'} width={2.2} /> {locked ? 'Закріплено' : 'Закріпити'}
              </button>
            </div>
          )}
          {alts.length > 0 && (
            <section class="lib-section">
              <h3>Замінити на</h3>
              <div class="lib-grid">{alts.map((c) => <Card key={c.key} c={c} />)}</div>
            </section>
          )}
          {!more ? (
            <button class="btn soft" onClick={() => setMore(true)}>Інша страва · {all.length}</button>
          ) : (
            <section class="lib-section">
              <h3>Усі страви: {slotTitle(slot).toLowerCase()}</h3>
              <div class="lib-grid">{all.map((c) => <Card key={c.key} c={c} />)}</div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * weeks — [{ weekStart, title, label }], shown — weekStart, view — { plan, locked, draft, summary } або null.
 * past — Set слотів, що вже не міняються.
 */
export function Plan({ weeks, shown, onShow, view, past, today, cards, busy, alternatives, onGenerate, onConfirm, onSaveDays, onDiscard, onSwap, onLock, onDays, onBack, autoMode, onAutoMode, onReset, onUseDays, portions = new Map(), goal = null, portionsOn = true, onPortions }) {
  const [slotOpen, setSlotOpen] = useState(null);
  const [resetAsk, setResetAsk] = useState(false);
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const slots = weekSlots(shown);
  const days = [];
  for (const s of slots) {
    if (!days.length || days[days.length - 1].date !== s.date) days.push({ date: s.date, slots: [] });
    days[days.length - 1].slots.push(s);
  }
  const plan = view?.plan || {};
  const locked = view?.locked || {};
  const open = slotOpen && slots.find((s) => s.id === slotOpen);

  return (
    <div class="screen week">
      <div class="lib-scroll">
        <header class="week-head">
          <button class="icon-btn" onClick={onBack} aria-label="Назад"><Ico name="back" size={26} color="#3C423E" width={2.2} /></button>
          <div>
            <h1>Тиждень</h1>
            <span>{view ? 'Дотик до страви — замінити або закріпити' : 'Генератор складе тиждень з ваших страв'}</span>
          </div>
          <span class="plan-tabs" role="tablist">
            {weeks.map((w) => (
              <button key={w.weekStart} role="tab" aria-selected={w.weekStart === shown} class={w.weekStart === shown ? 'on' : ''} onClick={() => onShow(w.weekStart)}>
                <b>{w.title}</b><small>{w.label}</small>
              </button>
            ))}
          </span>
        </header>

        {!view && (
          <div class="today-empty">
            <b>{shown > today ? 'Меню наступного тижня ще не складено' : 'План на цей тиждень ще не складено'}</b>
            <p>Генератор обере сніданки, ланч-бокси й страви вихідних так, щоб доїсти запаси, а швидкопсувне купити рівно на тиждень. Або оберіть страви самі: дотик до «+» біля дня.</p>
            <div class="plan-empty-row">
              <button class="btn accent big-btn" disabled={busy} onClick={onGenerate}>{busy ? 'Складаю…' : 'Скласти тиждень'}</button>
              {onUseDays && <button class="btn soft big-btn" onClick={onUseDays}>За звичними днями</button>}
            </div>
            <button class="btn idle mid" onClick={onDays}><Ico name="calendar" size={22} color="#3C423E" width={2} /> Звичні дні страв</button>
          </div>
        )}

        {(
          <div class="week-list">
            {days.map(({ date, slots: ds }) => (
              <div key={date} class={`wday ${date === today ? 'today' : ''} ${ds.every((s) => past.has(s.id)) && date !== today ? 'past' : ''}`}>
                <span class="wday-name">
                  <b>{DAY_FULL[dayOf(date)]}</b>
                  <small class="wday-date">{date === today ? 'сьогодні' : dateShort(date)}</small>
                </span>
                <div class="wday-dishes">
                  {ds.map((s) => {
                    const c = byKey.get(plan[s.id]);
                    const fixed = past.has(s.id);
                    return c ? (
                      <button key={s.id} class={`wcard ${locked[s.id] ? 'locked' : ''}`} disabled={fixed} onClick={() => setSlotOpen(s.id)}>
                        <Dish dish={c} size={60} img={44} class="soft" />
                        <span class="wcard-text">
                          <small class="wcard-slot">{slotTitle(s)}{locked[s.id] && <Ico name="lock" size={14} color="#B8401C" width={2.4} />}{portions.get(s.id) && portions.get(s.id) !== 1 && <span class="wcard-portion">{portionLabel(portions.get(s.id))}</span>}</small>
                          <span class="wcard-name">{c.name}</span>
                        </span>
                      </button>
                    ) : (
                      <button key={s.id} class="wadd" disabled={fixed} onClick={() => setSlotOpen(s.id)}>
                        <Ico name="plus" size={24} color="#5B605C" width={2} /> {slotTitle(s)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {view && (
          <div class={`plan-foot ${view.draft ? 'draft' : ''}`}>
            {view.summary.waste.length > 0 && <p class="plan-waste"><b>Зайве:</b> {gramsText(view.summary.waste)}</p>}
            {view.summary.freeze.length > 0 && <p><b>У морозилку:</b> {gramsText(view.summary.freeze)}</p>}
            {view.summary.waste.length === 0 && view.summary.freeze.length === 0 && <p>Усе куплене під план з'їдається вчасно.</p>}
            {goal && <p class="plan-goal">{goalText(goal)}</p>}
            <div class="dialog-row">
              {view.draft ? (
                <>
                  <button class="btn soft" onClick={onDiscard}>Скасувати</button>
                  <button class="btn soft" disabled={busy} onClick={onGenerate}>{busy ? 'Складаю…' : 'Скласти ще раз'}</button>
                  <button class="btn accent" onClick={onConfirm}>Підтвердити тиждень</button>
                </>
              ) : view.fromDays ? (
                <>
                  <span class="plan-ok">Тиждень за звичними днями страв</span>
                  <button class="btn soft" disabled={busy} onClick={onGenerate}>{busy ? 'Складаю…' : 'Скласти заново'}</button>
                  <button class="btn accent" onClick={onSaveDays}>Зберегти як план</button>
                </>
              ) : (
                <>
                  <span class="plan-ok"><Ico name="check" size={22} color="#3FA374" width={2.6} /> План підтверджено</span>
                  {shown > today && (resetAsk
                    ? <button class="btn danger" onClick={() => { setResetAsk(false); onReset(); }}>Точно скинути?</button>
                    : <button class="btn soft" onClick={() => setResetAsk(true)}>Скинути план</button>)}
                  <button class="btn soft" disabled={busy} onClick={onGenerate}>{busy ? 'Складаю…' : 'Скласти заново'}</button>
                </>
              )}
            </div>
            {view.draft && <small class="plan-hint">Закріплені страви лишаються на місці, коли складаєте ще раз.</small>}
            {resetAsk && <small class="plan-hint">План і закупи цього тижня зникнуть.{autoMode ? ' У суботу Піч складе новий сама.' : ''}</small>}
            <button class="btn idle mid plan-days" onClick={onDays}><Ico name="calendar" size={22} color="#3C423E" width={2} /> Звичні дні страв</button>
          </div>
        )}

        <button class="plan-auto" role="switch" aria-checked={!!autoMode} onClick={() => onAutoMode(!autoMode)}>
          <span><b>Складати меню автоматично</b><small>Щосуботи о 9:00 меню наступного тижня складеться й підтвердиться само, навіть коли планшет вимкнений, а Комора отримає закупи. Змінити план можна будь-коли.</small></span>
          <i class={`switch ${autoMode ? 'on' : ''}`} aria-hidden="true" />
        </button>

        {onPortions && (
          <button class="plan-auto" role="switch" aria-checked={!!portionsOn} onClick={() => onPortions(!portionsOn)}>
            <span><b>Порції під ціль</b><small>Піч збільшує чи зменшує порції страв під денну ціль із Безміна. Закупи й калорії в журналі рахуються вже з новими порціями.</small></span>
            <i class={`switch ${portionsOn ? 'on' : ''}`} aria-hidden="true" />
          </button>
        )}
      </div>

      {open && (
        <SlotDialog
          slot={open}
          card={byKey.get(plan[open.id])}
          locked={!!locked[open.id]}
          alts={alternatives(open.id).map((a) => byKey.get(a.key)).filter(Boolean)}
          all={cards.filter((c) => fits(c, open) && c.stages.length <= 1 && c.key !== plan[open.id])}
          onSwap={onSwap}
          onLock={onLock}
          onClose={() => setSlotOpen(null)}
        />
      )}
    </div>
  );
}
