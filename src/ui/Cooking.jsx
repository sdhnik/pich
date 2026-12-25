import { portionLabel, quantityOf } from '../core/portions.js';
import { useState } from 'preact/hooks';
import * as S from '../core/session.js';
import { Dish, Item, Ico, ExitDialog, AlarmBanner } from './components.jsx';

export function Cooking({ s, now, ring, on }) {
  const [exit, setExit] = useState(false);
  const n = s.dishes.length;
  const ai = s.active;
  const d = s.dishes[ai];
  const si = s.step[ai];
  const st = d.steps[si] || { text: 'У рецепті немає кроків', items: [] };
  const t = S.timerOf(s, ai, si);
  const left = t ? S.leftSec(t, now) : 0;
  const ns = S.nextState(s, now);
  const hintTo = S.waitHint(s, now);
  const timers = S.barTimers(s, now);
  const flex = n === 1 ? [1, 0] : [65, 35]; // щонайбільше дві страви

  return (
    <div class="screen cooking">
      <header class="cook-head">
        <button class="icon-btn" onClick={() => setExit(true)} aria-label="Вийти з готування"><Ico name="close" color="#3C423E" /></button>
        <h1 class="cook-title">{s.title}</h1>
      </header>

      <div class="cook-main">
        <section class="active" aria-label="Активна страва" style={{ flex: `${flex[0]} 1 0` }}>
          <div class="act-head">
            <Dish dish={d} size={48} img={34} class="soft" />
            <div class="act-name">
              <b>{d.name}{d.stage ? ` · ${d.stage.toLowerCase()}` : ''}</b>
              <small>Крок {si + 1} з {d.steps.length}{d.portion && d.portion !== 1 ? ` · порція ${portionLabel(d.portion)}` : ''}</small>
            </div>
            <div class="dots" aria-hidden="true">
              {d.steps.map((_, i) => <i key={i} class={i < si ? 'past' : i === si ? 'cur' : ''} />)}
            </div>
          </div>

          <div class="act-body">
            {st.group && <span class="pill group">{st.group}</span>}

            {s.resume[ai] > si && (
              <button class="resume" onClick={on.resume}>
                Ти переглядаєш крок таймера · повернутися до кроку {s.resume[ai] + 1}
                <Ico name="arrow" size={18} color="#B8401C" width={2.6} />
              </button>
            )}

            {st.items.length > 0 && (
              <ul class="step-items" aria-label="Продукти цього кроку">
                {st.items.map((x, i) => (
                  <li key={i}>
                    <Item icon={x.icon} size={44} img={32} class="white" />
                    <span><span class="si-name">{x.name}</span>{quantityOf(x) && <b>{quantityOf(x)}</b>}</span>
                  </li>
                ))}
              </ul>
            )}

            <p class="step-text">{S.segments(st.text).map((x, i) => (x.b ? <b key={i}>{x.t}</b> : <span key={i}>{x.t}</span>))}</p>

            {st.tip && <div class="tip"><Ico name="bulb" size={24} color="#3C423E" width={2} />{st.tip}</div>}

            {st.sec > 0 && !t && (
              <button class="timer-start" onClick={on.start}>
                <Ico name="clock" size={24} color="#FF6A3D" width={2.2} /> Запустити таймер · {S.dur(st.sec)}
              </button>
            )}
            {t && (
              <div class="timer-row">
                <div class="timer-run">
                  <Ico name="clock" size={24} color="#3FA374" width={2.2} />
                  {left > 0 ? <>Таймер іде <b>{S.clock(left)}</b></> : <>Таймер <b>готово</b></>}
                </div>
                {left > 0 && (
                  <>
                    <button class="btn soft mid" onClick={() => on.plus(t.id)}>+1 хв</button>
                    <button class="btn soft mid" onClick={() => on.early(t.id)}>Готово раніше</button>
                  </>
                )}
              </div>
            )}

            {st.kind === 'parallel' && (
              <div class="par"><Ico name="arrow" size={26} color="#2E7D57" />
                {t && left > 0 ? `Таймер «${t.label}» іде — переходь до наступного кроку` : 'Таймер стартує сам, коли натиснеш «Далі»'}
              </div>
            )}

            {hintTo !== null && (
              <button class="par hint" onClick={() => on.activate(hintTo)}>
                <Dish dish={s.dishes[hintTo]} size={44} img={30} class="white" />
                <span class="hint-text">
                  Поки чекаєш — перейди до страви «{s.dishes[hintTo].name}»
                  <small>Там крок {s.step[hintTo] + 1} з {s.dishes[hintTo].steps.length}</small>
                </span>
                <Ico name="arrow" size={24} color="#2E7D57" width={2.6} />
              </button>
            )}
          </div>

          <div class="act-foot">
            <button class={`btn back ${si === 0 ? 'off' : ''}`} aria-disabled={si === 0} onClick={on.back}>
              <Ico name="back" color={si === 0 ? '#A3A8A4' : '#141414'} width={2.6} /> Назад
            </button>
            <button class={`btn next ${ns.blocked ? 'idle' : 'accent'}`} aria-disabled={ns.blocked} onClick={on.next}>
              {ns.label}
              <Ico name={ns.wait ? 'clock' : ns.last ? 'check' : 'arrow'} size={24} color={ns.blocked ? '#5B605C' : '#FFFFFF'} width={2.6} />
            </button>
          </div>
        </section>

        {n > 1 && (
          <div class="side" style={{ flex: `${flex[1]} 1 0` }}>
            {s.dishes.map((x, i) => {
              if (i === ai) return null;
              if (s.done[i]) {
                return (
                  <div class="side-done" key={x.key}>
                    <span class="ok"><Ico name="check" size={16} color="#FFFFFF" width={3.2} /></span>
                    <b>{x.name} — готово</b>
                  </div>
                );
              }
              const run = s.timers.filter((tm) => tm.dish === i && S.leftSec(tm, now) > 0).slice(-1)[0];
              const sst = x.steps[s.step[i]];
              return (
                <button class={`side-card ${i === hintTo ? 'next-up' : ''}`} key={x.key} onClick={() => on.activate(i)}>
                  <span class="side-top">
                    <Dish dish={x} size={44} img={30} class="white" />
                    <span><b>{x.name}{x.stage ? ` · ${x.stage.toLowerCase()}` : ''}</b><small>Крок {s.step[i] + 1} з {x.steps.length}</small></span>
                  </span>
                  <span class="side-text">{sst ? S.plain(sst.text) : ''}</span>
                  {run && (
                    <span class="side-timer"><Ico name="clock" size={18} color="#3FA374" width={2.2} />{run.label} <b>{S.clock(S.leftSec(run, now))}</b></span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div class="timerbar" role="region" aria-label="Таймери">
        <Ico name="clock" size={26} color="#5B605C" width={2} />
        {timers.length === 0 && <span class="muted">Таймерів поки немає</span>}
        {timers.map((tm) => {
          const l = S.leftSec(tm, now);
          return (
            <button key={tm.id} class={`tchip ${l === 0 ? 'ready' : ''}`} onClick={() => on.goTimer(tm.id)}>
              <Dish dish={s.dishes[tm.dish]} size={40} img={28} class="white" />
              <span class="tchip-label">{tm.label}</span>
              <b>{l === 0 ? 'Готово!' : S.clock(l)}</b>
            </button>
          );
        })}
      </div>

      {ring && (
        <AlarmBanner title={`${ring.label} — час вийшов`} icon={s.dishes[ring.dish]} onOpen={on.alarmOpen} onMute={on.mute} />
      )}

      {exit && (
        <ExitDialog
          text="Кроки й таймери збережуться і продовжать іти. Повернутися можна з бібліотеки — кнопкою «Продовжити»."
          onStay={() => setExit(false)}
          onExit={on.exit}
        />
      )}
    </div>
  );
}
