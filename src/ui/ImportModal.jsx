import { useMemo, useRef, useState } from 'preact/hooks';
import { parseRecipesMd } from '../core/markdown.js';
import { Ico } from './components.jsx';

/** Імпорт рецептів з Markdown: вставити текст або вибрати .md файл → перевірка → запис у «Господу». */
export function ImportModal({ existing = [], onImport, onClose }) {
  const [text, setText] = useState('');
  const [state, setState] = useState({ busy: false, msg: '', err: false });
  const file = useRef(null);
  const parsed = useMemo(() => (text.trim() ? parseRecipesMd(text) : null), [text]);
  const known = new Set(existing.map((r) => String(r.id)));
  const ok = parsed && !parsed.errors.length && parsed.dishes.length > 0;

  const onFile = async (e) => {
    const files = [...(e.currentTarget.files || [])];
    e.currentTarget.value = '';
    const texts = await Promise.all(files.map((f) => f.text()));
    setText(texts.join('\n\n---\n\n'));
    setState({ busy: false, msg: '', err: false });
  };

  const go = async () => {
    setState({ busy: true, msg: '', err: false });
    try {
      await onImport(parsed.dishes);
      setState({ busy: false, msg: `Імпортовано страв: ${parsed.dishes.length}`, err: false });
      setText('');
    } catch (e) {
      setState({ busy: false, msg: e.message || 'Не вдалося записати в таблицю', err: true });
    }
  };

  return (
    <div class="scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="dialog sync" role="dialog" aria-modal="true" aria-labelledby="imp-h">
        <div class="dialog-top">
          <h2 id="imp-h">Імпорт рецептів</h2>
          <button class="icon-btn soft" onClick={onClose} aria-label="Закрити"><Ico name="close" size={20} color="#3C423E" /></button>
        </div>
        <p class="muted">Вставте Markdown або виберіть файли .md. Страва з тим самим id замінюється разом з продуктами й кроками; її дні, оцінка й зв'язки з Коморою лишаються, якщо в тексті їх немає.</p>
        <textarea class="md-input" value={text} onInput={(e) => { setText(e.currentTarget.value); setState({ busy: false, msg: '', err: false }); }} placeholder={'# Назва страви\n\n- id: …\n- розділ: сніданок\n\n## Продукти\n\n- …\n\n## Кроки\n\n1. …'} spellcheck={false} />
        <button class="btn soft wide-soft" onClick={() => file.current?.click()}>Вибрати файли .md</button>
        <input ref={file} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" multiple hidden onChange={onFile} />
        {parsed && parsed.errors.length > 0 && (
          <ul class="md-errors">{parsed.errors.slice(0, 12).map((e) => <li key={e}>{e}</li>)}{parsed.errors.length > 12 && <li>…і ще {parsed.errors.length - 12}</li>}</ul>
        )}
        {ok && (
          <ul class="md-list">
            {parsed.dishes.map((d) => (
              <li key={d.recipe.id}>
                <b>{d.recipe.name}</b>
                <span>{d.recipe.id} · {d.ingredients.length} прод. · {d.steps.length} кроків{d.recipe.stages ? ` · етапи: ${d.recipe.stages.replace(/\|/g, ', ')}` : ''}</span>
                <span class="pill">{known.has(d.recipe.id) ? 'замінить' : 'нова'}</span>
              </li>
            ))}
          </ul>
        )}
        {state.msg && <p class={`muted ${state.err ? 'err-text' : ''}`}>{state.msg}</p>}
        <button class="btn accent wide" disabled={!ok || state.busy} onClick={go}>
          {state.busy ? 'Записую…' : ok ? `Імпортувати ${parsed.dishes.length}` : 'Імпортувати'}
        </button>
      </div>
    </div>
  );
}
