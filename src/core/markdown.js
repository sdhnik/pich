// Markdown-імпорт рецептів (етап 3 Печі). Формат затверджено на двох зразках 4 грудня 2026:
//
//   # Назва страви
//   - id: shakshuka                       (обов'язково: латиниця, цифри, дефіс)
//   - розділ: сніданок | ланч-бокс | вихідні
//   - іконка: shakshuka   - дні: пн, ср (без поля — лишаються дні наявної страви)   - слот: сніданок | обід | обидва
//   - зусилля: будні | вихідні   - родина: …   - не частіше: раз на 7 днів   - оцінка: 4
//   ## Продукти                           (страва готується за один раз, без заготовок)
//   - Назва — кількість (примітка) · 220 г · білок · фіксовано · за бажанням
//   ## Кроки
//   1. Текст кроку, **жирне** — як у таблиці; {Булгур=140 мл} — кількість, що йде за порцією продукту
//      (етап 7, 9 грудня: на екрані «140 мл», з порцією ×1,3 — «180 мл»)
//      Таймер: 5 хв «Підпис», чекати | паралельно
//      Продукти: Назва=кількість; Назва
//      Порада: …    Група: …
//
// Кілька страв в одному файлі розділяються рядком «---». Етапи («## Етап «…»» з ### Продукти / ### Кроки)
// парсер ще розуміє, бо вони є в старих рецептах, але нові страви пишуться без них (вирішено 4 грудня).

import { STEP_TAG, findByName } from './recipes.js';

const CATEGORY = { 'сніданок': 'breakfast', 'ланч-бокс': 'lunchbox', 'ланчбокс': 'lunchbox', 'обід': 'lunchbox', 'вихідні': 'weekend' };
const SLOT = { 'сніданок': 'breakfast', 'обід': 'lunch', 'обидва': 'both' };
const EFFORT = { 'будні': 'weekday', 'будній': 'weekday', 'вихідні': 'weekend', 'вихідний': 'weekend' };
const ROLE = { 'основа': 'base', 'білок': 'protein', 'овочі': 'veg', 'жир': 'fat', 'інше': 'other' };
const KIND = { 'чекати': 'wait', 'паралельно': 'parallel' };

const low = (s) => String(s ?? '').trim().toLowerCase();

/** «1 год 5 хв 30 с» → секунди. */
export function parseDuration(s) {
  let sec = 0;
  let found = false;
  for (const m of String(s).matchAll(/(\d+(?:[.,]\d+)?)\s*(год|хв|с)(?![а-яіїєґ])/g)) {
    const n = Number(m[1].replace(',', '.'));
    sec += m[2] === 'год' ? n * 3600 : m[2] === 'хв' ? n * 60 : n;
    found = true;
  }
  return found ? Math.round(sec) : null;
}

/** Рядок продукту → поля ingredients (без recipeId, stage, order). */
export function parseIngredient(line) {
  const [head, ...attrs] = line.split(/\s+·\s+/);
  const [rawName, rawQty = ''] = head.split(/\s+[—–]\s+/);
  const nm = rawQty.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  const row = { name: rawName.trim(), qty: (nm ? nm[1] : rawQty).trim(), note: nm ? nm[2].trim() : '', grams: '', optional: '', role: '', scalable: '' };
  const unknown = [];
  for (const a of attrs.map((x) => x.trim()).filter(Boolean)) {
    const g = a.match(/^(\d+(?:[.,]\d+)?)\s*(г|мл)$/);
    if (g) row.grams = g[1].replace(',', '.');
    else if (ROLE[low(a)]) row.role = ROLE[low(a)];
    else if (low(a) === 'фіксовано') row.scalable = 'false';
    else if (low(a) === 'за бажанням') row.optional = 'true';
    else unknown.push(a);
  }
  if (row.grams && !row.scalable) row.scalable = 'true';
  return { row, unknown };
}

/** Рядок таймера: «5 хв «Соус», чекати» → { timerSec, timerLabel, kind }. */
function parseTimer(s) {
  const label = s.match(/[«"“]([^»"”]+)[»"”]/);
  const kind = Object.keys(KIND).find((k) => low(s).includes(k));
  return { timerSec: parseDuration(s), timerLabel: label ? label[1].trim() : '', kind: kind ? KIND[kind] : '' };
}

/** Одна страва. Повертає { recipe, ingredients, steps, errors }. */
function parseOne(text, n) {
  const errors = [];
  const lines = text.split(/\r?\n/);
  const recipe = { id: '', name: '', category: '', icon: '', stages: '', days: '', active: 'true', slot: '', effort: '', family: '', minDaysBetween: '', rating: '' };
  const ingredients = [];
  const steps = [];
  const stages = [];
  let stage = '';
  let section = 'meta';
  let step = null;
  const order = { ing: {}, step: {} };
  const next = (k) => (order[k][stage] = (order[k][stage] || 0) + 1);
  const where = (i) => `страва ${n}, рядок ${i + 1}`;

  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    let m;
    if ((m = line.match(/^#\s+(.+)$/))) { recipe.name = m[1].trim(); return; }
    if ((m = line.match(/^##\s+Етап\s+[«"“]?([^»"”]+)[»"”]?\s*$/i))) {
      stage = m[1].trim(); stages.push(stage); section = 'stage'; step = null; return;
    }
    if ((m = line.match(/^#{2,3}\s+(.+)$/))) {
      const h = low(m[1]);
      if (h === 'продукти') section = 'ing';
      else if (h === 'кроки') section = 'steps';
      else errors.push(`${where(i)}: невідомий розділ «${m[1]}»`);
      step = null;
      return;
    }
    if (section === 'meta') {
      if (!(m = line.match(/^[-*]\s*([^:]+):\s*(.*)$/))) { errors.push(`${where(i)}: очікую «- поле: значення»`); return; }
      const key = low(m[1]);
      const v = m[2].trim();
      if (key === 'id') recipe.id = v;
      else if (key === 'розділ') recipe.category = CATEGORY[low(v)] ?? (errors.push(`${where(i)}: розділ «${v}» — сніданок, ланч-бокс або вихідні`), '');
      else if (key === 'іконка') recipe.icon = v;
      else if (key === 'дні') recipe.days = v;
      else if (key === 'слот') recipe.slot = SLOT[low(v)] ?? (errors.push(`${where(i)}: слот «${v}» — сніданок, обід або обидва`), '');
      else if (key === 'зусилля') recipe.effort = EFFORT[low(v)] ?? (errors.push(`${where(i)}: зусилля «${v}» — будні або вихідні`), '');
      else if (key === 'родина') recipe.family = v;
      else if (key === 'не частіше') recipe.minDaysBetween = (v.match(/\d+/) || [''])[0];
      else if (key === 'оцінка') recipe.rating = (v.match(/\d+/) || [''])[0];
      else errors.push(`${where(i)}: невідоме поле «${m[1]}»`);
      return;
    }
    if (section === 'ing') {
      if (!(m = line.match(/^[-*]\s+(.+)$/))) { errors.push(`${where(i)}: продукт починається з «- »`); return; }
      const { row, unknown } = parseIngredient(m[1]);
      unknown.forEach((a) => errors.push(`${where(i)}: незрозуміле «${a}» (грами, роль, «фіксовано» або «за бажанням»)`));
      ingredients.push({ recipeId: '', stage, order: String(next('ing')), productId: '', ...row });
      return;
    }
    if (section === 'steps') {
      if ((m = line.match(/^\d+[.)]\s+(.+)$/))) {
        step = { recipeId: '', stage, order: String(next('step')), text: m[1].trim(), tip: '', group: '', timerSec: '', timerLabel: '', kind: '', items: '' };
        steps.push(step);
        return;
      }
      if (step && (m = line.match(/^(Таймер|Продукти|Порада|Група):\s*(.*)$/i))) {
        const key = low(m[1]);
        if (key === 'таймер') {
          const t = parseTimer(m[2]);
          if (!t.timerSec) errors.push(`${where(i)}: таймер без тривалості («5 хв», «40 с»)`);
          Object.assign(step, { timerSec: t.timerSec ? String(t.timerSec) : '', timerLabel: t.timerLabel, kind: t.kind });
        } else if (key === 'продукти') step.items = m[2].trim();
        else if (key === 'порада') step.tip = m[2].trim();
        else step.group = m[2].trim();
        return;
      }
      if (step) { step.text += ` ${line}`; return; } // продовження тексту кроку
    }
    errors.push(`${where(i)}: не знаю, куди віднести «${line.slice(0, 40)}»`);
  });

  if (!recipe.name) errors.push(`страва ${n}: немає назви (# Назва)`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(recipe.id)) errors.push(`страва ${n}${recipe.name ? ` «${recipe.name}»` : ''}: id — латиниця, цифри й дефіс`);
  if (!recipe.category) errors.push(`страва ${n}${recipe.name ? ` «${recipe.name}»` : ''}: немає розділу`);
  if (!steps.length) errors.push(`страва ${n}${recipe.name ? ` «${recipe.name}»` : ''}: немає кроків`);
  // {Продукт=кількість} у тексті кроку має вказувати на продукт страви (за ним рахується порція).
  for (const st of steps) {
    for (const m of st.text.matchAll(STEP_TAG)) {
      if (!findByName(ingredients, m[1].trim())) errors.push(`страва ${n}${recipe.name ? ` «${recipe.name}»` : ''}, крок ${st.order}: у позначці {${m[1]}=…} немає такого продукту`);
    }
    if (/[{}]/.test(st.text.replace(STEP_TAG, ''))) errors.push(`страва ${n}${recipe.name ? ` «${recipe.name}»` : ''}, крок ${st.order}: позначка — {Продукт=кількість}`);
  }
  recipe.stages = stages.join('|');
  for (const r of [...ingredients, ...steps]) r.recipeId = recipe.id;
  return { recipe, ingredients, steps, errors };
}

/** Текст файлу → { dishes: [{ recipe, ingredients, steps }], errors: [...] }. Дублікати id — помилка. */
export function parseRecipesMd(text) {
  const parts = String(text).split(/^\s*---\s*$/m).filter((p) => p.trim());
  const dishes = [];
  const errors = [];
  const seen = new Set();
  parts.forEach((p, i) => {
    const d = parseOne(p, i + 1);
    errors.push(...d.errors);
    if (d.recipe.id && seen.has(d.recipe.id)) errors.push(`страва ${i + 1}: id «${d.recipe.id}» уже є в цьому файлі`);
    seen.add(d.recipe.id);
    dishes.push(d);
  });
  return { dishes, errors };
}

/**
 * Що переходить від наявної страви до імпортованої з тим самим id:
 * дні й оцінка, якщо в Markdown їх немає (дні міняються на екрані «Тиждень»),
 * і зв'язки продуктів з Коморою (productId) за назвою продукту.
 */
export function keepFromOld(dishes, old = {}) {
  const recipes = new Map((old.recipes || []).map((r) => [String(r.id), r]));
  const links = new Map();
  for (const r of old.ingredients || []) {
    const pid = String(r.productId ?? '').trim();
    if (pid) links.set(`${r.recipeId}\u0000${low(r.name)}`, pid);
  }
  return dishes.map((d) => {
    const was = recipes.get(String(d.recipe.id));
    if (!was) return d;
    const recipe = { ...d.recipe };
    if (!recipe.days) recipe.days = String(was.days ?? '');
    if (!recipe.rating) recipe.rating = String(was.rating ?? '');
    const ingredients = d.ingredients.map((r) => (r.productId ? r : { ...r, productId: links.get(`${recipe.id}\u0000${low(r.name)}`) || '' }));
    return { ...d, recipe, ingredients };
  });
}

/** Записати страви в «Господу»: рецепт оновлюється, його інгредієнти й кроки замінюються. old — наявні рядки (keepFromOld). */
export async function importDishes(h, dishes, old) {
  const now = new Date().toISOString();
  for (const d of keepFromOld(dishes, old)) {
    await h.upsert('recipes', { ...d.recipe, updatedAt: now });
    await h.remove('ingredients', { recipeId: d.recipe.id });
    await h.remove('steps', { recipeId: d.recipe.id });
    for (const r of d.ingredients) await h.append('ingredients', r);
    for (const r of d.steps) await h.append('steps', r);
  }
  await h.sync();
}
