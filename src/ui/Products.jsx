import { portionLabel, quantityOf } from '../core/portions.js';
import { useState } from 'preact/hooks';
import * as S from '../core/session.js';
import { Dish, Item, Ico, ExitDialog, useLongPress } from './components.jsx';

const PRODUCTS = ['продукт', 'продукти', 'продуктів'];

/** Підпис під кількістю: «Немає вдома» / «Уже на столі» / «За Коморою може не бути». */
function status(s, di, x, maybeOut) {
  if (S.isMissing(s, di, x.key)) return { cls: 'missing', text: 'Немає вдома' };
  if (S.alreadyOut(s, di, x.key)) return { cls: 'shared', text: 'Уже на столі' };
  if (!S.isChecked(s, di, x.key) && x.productId && maybeOut.has(x.productId)) return { cls: 'maybe', text: 'За Коморою може не бути' };
  return null;
}

function ProductCard({ s, di, x, maybeOut, onToggle, onMissing }) {
  const press = useLongPress(() => onMissing(di, x.key), () => onToggle(di, x.key));
  const done = S.isChecked(s, di, x.key);
  const miss = S.isMissing(s, di, x.key);
  const st = status(s, di, x, maybeOut);
  return (
    <button class={`pcard ${done ? 'done' : ''} ${miss ? 'missing' : ''} ${st?.cls === 'maybe' ? 'maybe' : ''}`} aria-pressed={done} aria-label={`${x.name}, ${quantityOf(x)}${st ? `. ${st.text}` : ''}`} {...press}>
      <span class="pcard-ico">
        <Item icon={x.icon} size={76} img={56} class="square" />
        {done && <i class="tick"><Ico name="check" size={15} color="#FFFFFF" width={3.2} /></i>}
        {miss && <i class="tick warn"><Ico name="close" size={14} color="#FFFFFF" width={3.2} /></i>}
      </span>
      <span class="pcard-text">
        <span class="pcard-name">{x.name}</span>
        {quantityOf(x) && <span class="pcard-qty">{quantityOf(x)}</span>}
        {x.sub && <small class="pcard-sub">{x.sub}</small>}
        {x.check && !st && <small class="pcard-sub fresh">Перевір свіжість</small>}
        {st && <span class={`pcard-status ${st.cls}`}>{st.cls === 'maybe' && <Ico name="warn" size={15} color="#8A5A00" width={2.4} />}{st.text}</span>}
      </span>
    </button>
  );
}

function SmallChip({ s, di, x, onToggle, onMissing }) {
  const press = useLongPress(() => onMissing(di, x.key), () => onToggle(di, x.key));
  const done = S.isChecked(s, di, x.key);
  const miss = S.isMissing(s, di, x.key);
  return (
    <button class={`chip ${done ? 'done' : ''} ${miss ? 'missing' : ''}`} aria-pressed={done} aria-label={`${x.name}${miss ? ', немає вдома' : ''}`} {...press}>
      {done && <Ico name="check" size={16} color="#3FA374" width={3.2} />}
      {miss && <Ico name="close" size={16} color="#8A5A00" width={3.2} />}
      {x.name} {quantityOf(x) && <b>{quantityOf(x)}</b>}{x.check && !done && !miss && <small class="chip-fresh">Перевір свіжість</small>}
    </button>
  );
}

export function Products({ s, maybeOut, onToggle, onMissing, onTab, onNext, onExit }) {
  const [exit, setExit] = useState(false);
  const di = s.cur;
  const d = s.dishes[di];
  const left = S.leftCount(s, di);
  const last = di === s.dishes.length - 1;
  const ready = left === 0;
  const big = d.ingredients.filter((x) => !x.small);
  const small = d.ingredients.filter((x) => x.small);
  const label = !ready ? `Ще ${left} ${S.plural(left, PRODUCTS)}` : last ? 'Готувати' : `Далі: страва ${di + 2}`;

  return (
    <div class="screen products">
      <header class="cook-head">
        <button class="icon-btn" onClick={() => setExit(true)} aria-label="Вийти з готування"><Ico name="close" color="#3C423E" /></button>
        {s.dishes.length > 1 ? (
          <nav class="dish-tabs" aria-label="Страви сесії">
            {s.dishes.map((x, i) => {
              const locked = S.isLocked(s, i);
              const l = S.leftCount(s, i);
              const on = i === di;
              return (
                <button key={x.key} class={`dish-tab ${on ? 'on' : ''} ${locked ? 'locked' : ''}`} aria-current={on ? 'step' : undefined} aria-disabled={locked} onClick={() => onTab(i)}>
                  <span class="dish-tab-ico">
                    <Dish dish={x} size={42} img={28} class="soft" />
                    {locked
                      ? <i class="badge lock"><Ico name="lock" size={10} color="#FFFFFF" width={3} /></i>
                      : <i class={`badge ${l === 0 ? 'ok' : on ? 'cur' : ''}`}>{l === 0 ? '✓' : i + 1}</i>}
                  </span>
                  <span class="dish-tab-text">
                    <b>{x.name}{x.stage ? ` · ${x.stage.toLowerCase()}` : ''}</b>
                    <small>{locked ? 'Спершу попередня страва' : l === 0 ? 'Усе на столі' : `Ще ${l}`}</small>
                  </span>
                </button>
              );
            })}
          </nav>
        ) : <h1 class="cook-title">{s.title}</h1>}
      </header>

      <div class="prod-head">
        <Dish dish={d} size={64} img={44} class="white" />
        <h1>{d.name}{d.stage ? <span class="pill big">{d.stage}</span> : null}{d.portion && d.portion !== 1 ? <span class="pill big portion">порція {portionLabel(d.portion)}</span> : null}</h1>
        <button class={`btn big-next ${ready ? 'accent' : 'idle'}`} aria-disabled={!ready} onClick={onNext}>
          {label} <Ico name="arrow" color={ready ? '#FFFFFF' : '#5B605C'} />
        </button>
      </div>

      <div class="prod-scroll">
        <div class="prod-grid">
          {big.map((x) => <ProductCard key={x.key} s={s} di={di} x={x} maybeOut={maybeOut} onToggle={onToggle} onMissing={onMissing} />)}
        </div>

        {small.length > 0 && (
          <div class="small-row">
            <span class="small-label">Спеції й зелень</span>
            {small.map((x) => <SmallChip key={x.key} s={s} di={di} x={x} onToggle={onToggle} onMissing={onMissing} />)}
          </div>
        )}
      </div>

      <p class="hint-line">Тап — продукт на столі. Довгий тап — «Немає вдома».</p>

      {exit && (
        <ExitDialog
          text="Усе відмічене збережеться. Продовжити можна з бібліотеки — там буде кнопка «Продовжити»."
          onStay={() => setExit(false)}
          onExit={onExit}
        />
      )}
    </div>
  );
}
