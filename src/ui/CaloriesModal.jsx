import { GAP_TEXT } from '../core/nutrition.js';
import { Dish, Ico } from './components.jsx';

const HOW = { grams: '', qty: '', note: 'з примітки', piece: 'штуки × вага штуки', measure: 'оцінка' };

/**
 * Калорії страв: сума, розклад по продуктах і що не пораховано.
 * Етикетки заповнюються в Коморі (Запаси → Етикетки), зв'язки продуктів — тут же, «Продукти й Комора».
 */
export function CaloriesModal({ cards, nutrition, onLinks, onClose }) {
  const list = cards.filter((c) => nutrition.get(c.key))
    .sort((a, b) => Number(nutrition.get(a.key).complete) - Number(nutrition.get(b.key).complete));
  const labels = [...new Set(list.flatMap((c) => nutrition.get(c.key).gaps.filter((g) => g.reason === 'label' || g.reason === 'piece').map((g) => g.name)))];
  const unlinked = list.some((c) => nutrition.get(c.key).gaps.some((g) => g.reason === 'link'));
  return (
    <div class="scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="dialog sync" role="dialog" aria-modal="true" aria-labelledby="kcal-h">
        <div class="dialog-top">
          <h2 id="kcal-h">Калорії страв</h2>
          <button class="icon-btn soft" onClick={onClose} aria-label="Закрити"><Ico name="close" size={20} color="#3C423E" /></button>
        </div>
        <p class="muted">Рахується з етикеток Комори на одну порцію. Після готування калорії йдуть у журнал, і Безмін бачить, скільки ви з'їли. «+» — частину продуктів ще не пораховано.</p>
        {labels.length > 0 && (
          <div class="note-card warn">
            <span>У Коморі бракує калорійності або ваги штуки: {labels.join(', ').toLowerCase()}. Заповніть у Коморі: Запаси → Етикетки.</span>
          </div>
        )}
        {unlinked && onLinks && (
          <div class="note-card">
            <span>Деякі продукти не зв'язані з товарами Комори.</span>
            <button class="btn soft small" onClick={onLinks}><Ico name="link" size={20} color="#3C423E" /> Зв'язати</button>
          </div>
        )}
        <div class="kcal-list">
          {list.map((c) => {
            const n = nutrition.get(c.key);
            return (
              <details class="kcal-dish" key={c.key}>
                <summary>
                  <Dish dish={c} size={44} img={32} class="soft" />
                  <b>{c.name}{c.stage ? ` · ${c.stage.toLowerCase()}` : ''}</b>
                  <span class={n.complete ? 'kcal-sum' : 'kcal-sum part'}>{n.kcal}{n.complete ? '' : '+'} ккал · {n.protein} г білка</span>
                </summary>
                <ul>
                  {n.items.map((x) => (
                    <li key={x.name}><span>{x.name} <small>{x.grams} г{HOW[x.how] ? ` (${HOW[x.how]})` : ''}</small></span><span>{x.kcal} ккал</span></li>
                  ))}
                  {n.gaps.map((g) => (
                    <li key={g.name} class="gap"><span>{g.name}</span><span>{GAP_TEXT[g.reason]}</span></li>
                  ))}
                </ul>
              </details>
            );
          })}
        </div>
      </div>
    </div>
  );
}
