import { useState } from 'preact/hooks';
import { CATEGORIES } from '../core/recipes.js';
import { DAY_SHORT, WEEK } from '../core/sets.js';
import { weekPlan, noDayCards } from '../core/today.js';
import { kcalLabel } from '../core/nutrition.js';
import { Dish, Ico, Dialog } from './components.jsx';

const DAY_FULL = ['Неділя', 'Понеділок', 'Вівторок', 'Середа', 'Четвер', "П'ятниця", 'Субота'];

/** Дні однієї страви: чипи днів тижня. */
function DaysDialog({ card, onSave, onClose }) {
  const [days, setDays] = useState(card.days || []);
  const toggle = (d) => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]));
  return (
    <Dialog title="Дні страви" labelId="days-h" width={600}>
      <div class="days-dish">
        <Dish dish={card} size={64} img={46} class="soft" />
        <b>{card.name}{card.stage ? ` · ${card.stage.toLowerCase()}` : ''}</b>
      </div>
      <div class="field">Готую
        <div class="day-chips" role="group" aria-label="Дні тижня">
          {WEEK.map((d) => (
            <button key={d} class={`day-chip ${days.includes(d) ? 'on' : ''}`} aria-pressed={days.includes(d)} onClick={() => toggle(d)}>{DAY_SHORT[d]}</button>
          ))}
        </div>
      </div>
      <div class="dialog-row">
        <button class="btn soft" onClick={onClose}>Скасувати</button>
        <button class="btn accent" onClick={() => { onSave(days); onClose(); }}>Зберегти</button>
      </div>
    </Dialog>
  );
}

/** Додати страву в день: усі страви, яких у цей день ще немає. */
function AddDialog({ day, cards, onAdd, onClose }) {
  const free = cards.filter((c) => !(c.days || []).includes(day));
  return (
    <div class="scrim">
      <div class="dialog other" role="dialog" aria-modal="true" aria-labelledby="add-h">
        <div class="dialog-top">
          <h2 id="add-h">{DAY_FULL[day]}: додати страву</h2>
          <button class="btn soft" onClick={onClose}>Закрити</button>
        </div>
        <div class="other-scroll">
          {CATEGORIES.map((cat) => {
            const items = free.filter((c) => c.category === cat.id);
            return items.length > 0 && (
              <section class="lib-section" key={cat.id}>
                <h3>{cat.title}</h3>
                <div class="lib-grid">
                  {items.map((c) => (
                    <button key={c.key} class="rcard" onClick={() => { onAdd(c); onClose(); }}>
                      <Dish dish={c} size={72} img={54} class="soft" />
                      <span class="rcard-name">{c.name}</span>
                      {c.stage && <span class="pill">{c.stage}</span>}
                      {(c.days || []).length > 0 && <span class="kcal">Уже: {WEEK.filter((d) => c.days.includes(d)).map((d) => DAY_SHORT[d]).join(', ')}</span>}
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Тиждень: які страви в який день. Поки генератора немає, це поле «дні» рецептів. */
export function Week({ cards, nutrition = new Map(), onDays, onBack }) {
  const [edit, setEdit] = useState(null); // страва
  const [add, setAdd] = useState(null); // день
  const [open, setOpen] = useState(false); // «Без дня» розгорнуто
  const today = new Date().getDay();
  const week = weekPlan(cards);
  const loose = noDayCards(cards);

  const Mini = ({ c }) => (
    <button class="wcard" onClick={() => setEdit(c)}>
      <Dish dish={c} size={60} img={44} class="soft" />
      <span class="wcard-text">
        <span class="wcard-name">{c.name}{c.stage ? ` · ${c.stage.toLowerCase()}` : ''}</span>
        {kcalLabel(nutrition.get(c.key)) && <span class="kcal">{kcalLabel(nutrition.get(c.key))}</span>}
      </span>
    </button>
  );

  return (
    <div class="screen week">
      <div class="lib-scroll">
        <header class="week-head">
          <button class="icon-btn" onClick={onBack} aria-label="Назад"><Ico name="back" size={26} color="#3C423E" width={2.2} /></button>
          <div>
            <h1>Тиждень</h1>
            <span>Дотик до страви — змінити її дні, «+» — додати страву в день</span>
          </div>
        </header>

        <div class="week-list">
          {week.map(({ day, cards: list }) => (
            <div key={day} class={`wday ${day === today ? 'today' : ''}`}>
              <span class="wday-name">
                <b>{DAY_FULL[day]}</b>
                {day === today && <small>сьогодні</small>}
                {list.length > 2 && <small class="wday-warn">більше двох страв</small>}
              </span>
              <div class="wday-dishes">
                {list.map((c) => <Mini key={c.key} c={c} />)}
                {list.length < 2 && (
                  <button class="wadd" onClick={() => setAdd(day)} aria-label={`Додати страву: ${DAY_FULL[day].toLowerCase()}`}>
                    <Ico name="plus" size={24} color="#5B605C" width={2} /> Додати страву
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {loose.length > 0 && (
          <section class="lib-section">
            <button class="loose-head" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
              <h2>Без дня · {loose.length}</h2>
              <span class={`chev ${open ? 'up' : ''}`}><Ico name="chevron" size={22} color="#3C423E" width={2.2} /></span>
              {!open && <span class="loose-peek">{loose.slice(0, 6).map((c) => <Dish key={c.key} dish={c} size={36} img={26} class="soft" />)}{loose.length > 6 && <small>+{loose.length - 6}</small>}</span>}
            </button>
            {open && CATEGORIES.map((cat) => {
              const items = loose.filter((c) => c.category === cat.id);
              return items.length > 0 && (
                <div class="loose-group" key={cat.id}>
                  <h3>{cat.title} · {items.length}</h3>
                  <div class="loose">
                    {items.map((c) => (
                      <button key={c.key} class="loose-chip" onClick={() => setEdit(c)}>
                        <Dish dish={c} size={36} img={26} class="soft" />
                        {c.name}{c.stage ? ` · ${c.stage.toLowerCase()}` : ''}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>

      {edit && <DaysDialog card={edit} onSave={(days) => onDays(edit, days)} onClose={() => setEdit(null)} />}
      {add !== null && <AddDialog day={add} cards={cards} onAdd={(c) => onDays(c, [...(c.days || []), add])} onClose={() => setAdd(null)} />}
    </div>
  );
}
