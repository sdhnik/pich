import { useState } from 'preact/hooks';
import { NONE } from '../core/link.js';
import { Ico } from './components.jsx';

/**
 * Продукти рецептів, які не вдалося впевнено зв'язати з товаром Комори.
 * Вибір іде в таблицю (колонка productId аркуша ingredients) для всіх рядків з цією назвою.
 */
export function LinksModal({ ask: all, products, onSave, onClose }) {
  // Спершу ті, для яких є схожі товари
  const ask = all.filter((a) => a.candidates.length).concat(all.filter((a) => !a.candidates.length));
  const lonely = ask.filter((a) => !a.candidates.length);
  const live = products.filter((p) => p.id && String(p.archived).toLowerCase() !== 'true')
    .slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'uk'));
  const nameOf = new Map(live.map((p) => [String(p.id), p.name]));
  // Нічого не вибрано наперед: схожі товари стоять першими в списку, але вирішуєте ви
  const [pick, setPick] = useState(() => Object.fromEntries(ask.map((a) => [a.name, ''])));
  const chosen = ask.filter((a) => pick[a.name]);

  return (
    <div class="scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="dialog sync" role="dialog" aria-modal="true" aria-labelledby="links-h">
        <div class="dialog-top">
          <h2 id="links-h">Продукти й Комора</h2>
          <button class="icon-btn soft" onClick={onClose} aria-label="Закрити"><Ico name="close" size={20} color="#3C423E" /></button>
        </div>
        <p class="muted">Виберіть товар Комори для кожного продукту рецептів. Так Комора знатиме, що йде на готування, а тут з'являться позначки «За Коморою може не бути». Зв'язок запишеться в таблицю для всіх рецептів з цим продуктом.</p>
        {ask.length === 0 && <p class="dialog-text">Усі продукти рецептів уже зв'язані.</p>}
        {lonely.length > 0 && (
          <button class="link" style={{ alignSelf: 'flex-start' }} onClick={() => setPick({ ...pick, ...Object.fromEntries(lonely.map((a) => [a.name, NONE])) })}>
            Усі без схожих товарів ({lonely.length}) — поза Коморою
          </button>
        )}
        <div class="links-list">
          {ask.map((a) => {
            const cands = a.candidates.filter((id) => nameOf.has(id));
            return (
              <label class="link-row" key={a.name}>
                <b>{a.name}</b>
                <select value={pick[a.name]} onChange={(e) => setPick({ ...pick, [a.name]: e.currentTarget.value })}>
                  <option value="">Вирішу пізніше</option>
                  {cands.length > 0 && (
                    <optgroup label="Схожі">
                      {cands.map((id) => <option key={id} value={id}>{nameOf.get(id)}</option>)}
                    </optgroup>
                  )}
                  <optgroup label="Усі товари Комори">
                    {live.filter((p) => !cands.includes(String(p.id))).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </optgroup>
                  <option value={NONE}>Поза Коморою</option>
                </select>
              </label>
            );
          })}
        </div>
        <div class="dialog-row">
          <button class="btn soft" onClick={onClose}>Скасувати</button>
          <button class="btn accent" disabled={!chosen.length} onClick={() => { onSave(chosen.map((a) => ({ name: a.name, productId: pick[a.name] }))); onClose(); }}>
            Зберегти{chosen.length ? ` (${chosen.length})` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}
