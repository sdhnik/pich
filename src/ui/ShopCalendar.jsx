import { shopCalendar } from '../core/shop.js';
import { dayLabel } from '../core/plan.js';

const DAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд'];

/** Календар дати закупів: дні перед тижнем плану й сам тиждень, на який купуємо. Такий самий у Коморі. */
export function ShopCalendar({ week, today, choice, onPick }) {
  const Row = ({ days }) => (
    <div class="shopcal-row">
      {days.map((d) => (
        <button
          key={d.date}
          class={`shopcal-day ${d.on ? 'on' : ''} ${d.today ? 'today' : ''} ${d.usual ? 'usual' : ''}`}
          disabled={!d.ok}
          aria-pressed={d.on}
          aria-label={`${dayLabel(d.date)}${d.today ? ', сьогодні' : ''}${d.usual ? ', звичний день' : ''}`}
          onClick={() => onPick(d.date)}
        >{d.day}</button>
      ))}
    </div>
  );
  const [before, plan] = shopCalendar(week, today, choice);
  return (
    <div class="shopcal">
      <div class="shopcal-row shopcal-names" aria-hidden="true">{DAYS.map((d) => <span key={d}>{d}</span>)}</div>
      <Row days={before} />
      <div class="shopcal-plan">
        <Row days={plan} />
        <small>на цей тиждень купуємо</small>
      </div>
      <div class="shopcal-legend" aria-hidden="true">{[...before, ...plan].some((d) => d.today) && <span><i class="today" />сьогодні</span>}<span><i class="usual" />звичний день</span></div>
    </div>
  );
}
