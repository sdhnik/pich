import * as S from '../core/session.js';
import { Dish, Ico } from './components.jsx';

export function Finish({ s, log, onDone }) {
  const prep = S.finishKind(s) === 'prep';
  const sub = prep
    ? 'Можна розкладати по контейнерах'
    : s.dishes.length === 1 ? `${s.dishes[0].name} — готово. Смачного!` : 'Усе готово — їж, поки тепле';
  return (
    <div class="screen finish">
      <main class="finish-card">
        <div class="finish-hero">
          <span class="big-ok"><Ico name="check" size={48} color="#FFFFFF" width={2.8} /></span>
          <h1>{prep ? 'Заготовку завершено' : 'Смачного!'}</h1>
          <p>{sub}</p>
        </div>
        <ul class="finish-list">
          {s.dishes.map((d, di) => (
            <li key={d.key}>
              <Dish dish={d} size={56} img={40} class="white" />
              <b>{d.name}</b>
              {d.stage && <span class="pill">{d.stage}</span>}
              {s.kcal?.[di] ? <span class="finish-kcal">≈ {s.kcal[di]} ккал</span> : null}
            </li>
          ))}
        </ul>
        {log === 'sent' && <p class="finish-log"><Ico name="check" size={20} color="#2E7D57" width={3} />Записано в журнал</p>}
        {log === 'pending' && <p class="finish-log pending">Запишеться в журнал, щойно буде зв'язок з таблицею</p>}
        <button class="btn accent wide" onClick={onDone}>До бібліотеки <Ico name="arrow" size={24} color="#FFFFFF" width={2.6} /></button>
      </main>
    </div>
  );
}
