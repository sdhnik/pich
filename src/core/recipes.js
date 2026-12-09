// Рядки таблиці → рецепти й страви для екранів. Чисті функції.

import { matchIcon, hasIcon, FALLBACK_ICON } from './icons.js';
import { NONE } from './link.js';

export const CATEGORIES = [
  { id: 'breakfast', title: 'Сніданок' },
  { id: 'lunchbox', title: 'Ланч-бокс' },
  { id: 'weekend', title: 'Вихідні' },
];

/** Іконки страв, що лежать у public/icons/dishes. */
export const DISH_ICONS = [
  'afelia', 'apple_oatmeal', 'avocado_toast', 'baked_oatmeal', 'banana_bread', 'bean_veg_soup', 'beef_buckwheat',
  'buckwheat_cottage_honey', 'buckwheat_egg_veg', 'bulgur_egg_tomato', 'cabbage_chicken_buckwheat',
  'chicken_broccoli_pasta', 'chicken_buckwheat_soup', 'chicken_chickpea_tomato', 'chicken_couscous',
  'chicken_couscous_salad', 'chicken_couscous_soup', 'chicken_curry', 'chicken_fried_rice', 'chicken_gyros',
  'chicken_liver_buckwheat', 'chicken_meatballs', 'chicken_plov', 'chicken_quesadilla', 'chicken_schnitzel',
  'chicken_souvlaki', 'chicken_thighs_sweet_potato', 'chili_beans', 'cilbir', 'cocoa_cottage_toast',
  'cottage_casserole', 'cypriot_breakfast', 'dutch_baby', 'egg_muffins', 'eggs_bacon_potatoes', 'falafel',
  'french_toast', 'golubtsi', 'granola_yogurt', 'halloumi_eggs', 'honey_mustard_turkey', 'keftedes',
  'lamb_bulgur_bowl', 'lemon_chicken_potatoes', 'lentil_chicken_stew', 'lentil_soup', 'mackerel_bulgur',
  'makaronia_tou_fournou', 'moussaka', 'mujaddara', 'mushroom_buckwheat_soup', 'mushroom_risotto', 'oat_crepe',
  'oat_pancakes', 'oatmeal_bowl', 'omelette_broccoli', 'omelette_mushroom', 'pad_thai', 'peanut_chicken',
  'potato_frittata', 'potato_pancakes_salmon', 'quinoa_bean_salad', 'quinoa_yogurt_bowl', 'rice_milk_porridge',
  'rice_zucchini_fritters', 'salmon_patties', 'salmon_rice_bowl', 'salmon_sweet_potato', 'shakshuka',
  'shrimp_halloumi', 'shrimp_pasta', 'shrimp_rice', 'smoothie_bowl', 'soy_chicken_spaghetti', 'spinach_feta_scramble',
  'stuffed_peppers', 'stuffed_zucchini', 'teriyaki_chicken', 'tomato_chickpea_soup', 'tortilla_pizza', 'tortilla_roll',
  'tuna_bean_potato_salad', 'tuna_egg_toast', 'tuna_pasta', 'tuna_quinoa_patties', 'tuna_quinoa_salad',
  'turkey_bolognese', 'turkey_brown_rice', 'turkey_buckwheat', 'turkey_burger', 'turkey_cutlets_bulgur',
  'turkey_meatball_soup', 'turkey_potato_stew', 'turkey_yogurt_couscous', 'waffles', 'white_fish_bake',
  'zucchini_soup',
];

/** Своя іконка страви: явна з dishes/, інакше за id страви (omelette-broccoli → omelette_broccoli), інакше як записано. */
export function dishIcon(id, icon) {
  if (DISH_ICONS.includes(icon)) return icon;
  const own = str(id).replace(/-/g, '_');
  return DISH_ICONS.includes(own) ? own : icon;
}

const BASE = () => import.meta.env?.BASE_URL ?? '/';

/** Іконка страви: своя з dishes/, або продуктова з items/, або за назвою. */
export function dishIconUrl(icon, name = '') {
  if (icon && DISH_ICONS.includes(icon)) return `${BASE()}icons/dishes/${icon}.webp`;
  if (icon && /^https?:\/\//.test(icon)) return icon;
  const id = icon && hasIcon(icon) ? icon : matchIcon(name) || FALLBACK_ICON;
  return `${BASE()}icons/items/${id}.webp`;
}

export const itemIconUrl = (id) => `${BASE()}icons/items/${hasIcon(id) ? id : FALLBACK_ICON}.webp`;

/** Дрібне — спеції й зелень: окремим рядком на екрані продуктів. */
const SMALL_ICONS = new Set(['salt', 'spices', 'dried_herbs', 'herbs', 'cinnamon']);
const SMALL_WORDS = /^(сіль|перець(?! солодк)|кмин|паприка|куркума|орегано|базилік|кріп|петрушка|кінза|зелень|спеції|кориця|чорний перець|мускатний горіх|лавровий лист)/i;

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => { const n = Number(str(v).replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const bool = (v) => str(v).toLowerCase() === 'true' || str(v) === '1' || str(v).toLowerCase() === 'так';
const byOrder = (a, b) => num(a.order) - num(b.order);
const low = (s) => str(s).toLowerCase();

/**
 * Рядки таблиці → { recipes: [...], cards: [...] }.
 * Картка бібліотеки = рецепт + етап. Неактивні рецепти (active=false) пропускаються.
 */
export function buildLibrary({ recipes = [], ingredients = [], steps = [], products = [] }) {
  const productById = new Map(products.map((p) => [str(p.id), p]));
  const out = [];
  for (const r of recipes) {
    const id = str(r.id);
    if (!id || !str(r.name)) continue;
    if (str(r.active) !== '' && !bool(r.active)) continue;
    const stageNames = str(r.stages).split('|').map((s) => s.trim()).filter(Boolean);
    const stages = stageNames.length ? stageNames : [''];
    const recipe = {
      id, name: str(r.name), category: CATEGORIES.some((c) => c.id === str(r.category)) ? str(r.category) : 'breakfast',
      icon: dishIcon(id, str(r.icon)), stages, slot: str(r.slot), // slot: breakfast | lunch | both
    };
    const dayParts = str(r.days).split('|');
    for (const [si, stage] of stages.entries()) {
      // «нд|пн» — по частині на етап; одна частина без «|» стосується всіх етапів.
      const days = parseDays(dayParts.length > 1 ? dayParts[si] : dayParts[0]);
      const ing = ingredients.filter((x) => str(x.recipeId) === id && sameStage(x.stage, stage, stages)).sort(byOrder);
      const st = steps.filter((x) => str(x.recipeId) === id && sameStage(x.stage, stage, stages)).sort(byOrder);
      out.push({ ...buildDish(recipe, stage, ing, st, productById), days });
    }
  }
  return out;
}

// Порожній етап у рядку = перший етап (зручно, коли етап один).
const sameStage = (v, stage, stages) => str(v) === stage || (str(v) === '' && stage === stages[0]);

/** productId рядка, якщо він веде на товар Комори ('none' і порожнє — ні). */
const linkedId = (row) => { const id = str(row.productId); return id && id !== NONE ? id : ''; };

function ingredientIcon(row, productById) {
  const p = productById.get(str(row.productId));
  if (p && hasIcon(p.icon)) return p.icon;
  return matchIcon(str(row.name)) || matchIcon(p?.name) || FALLBACK_ICON;
}

/** Одна страва (рецепт + етап) у вигляді, з яким працюють екрани. Знімок кладеться в сесію. */
export function buildDish(recipe, stage, ingRows, stepRows, productById = new Map()) {
  const ingredients = ingRows.map((row, i) => {
    const icon = ingredientIcon(row, productById);
    const productId = linkedId(row);
    const product = productById.get(productId);
    const name = str(row.name) || product?.name || 'Продукт';
    const note = str(row.note);
    const optional = bool(row.optional);
    return {
      key: String(i), productId, name, qty: decimals(str(row.qty)), icon,
      grams: num(row.grams), pantry: !!product && bool(product.pantry), note, optional,
      role: str(row.role), scalable: str(row.scalable), // етап 7: порції під ціль Безміна (portions.js)
      sub: [optional ? 'за бажанням' : '', note].filter(Boolean).join(' · '),
      small: SMALL_ICONS.has(icon) || (SMALL_WORDS.test(name) && !/г$/.test(str(row.qty))),
    };
  });
  const findIng = (key) => {
    const k = low(key);
    return ingredients.find((x) => x.productId && low(x.productId) === k)
      || ingredients.find((x) => low(x.name) === k)
      || ingredients.find((x) => low(x.name).startsWith(k) || k.startsWith(low(x.name)));
  };
  const steps = stepRows.map((row) => {
    const sec = Math.max(0, Math.round(num(row.timerSec)));
    const kind = sec ? (low(row.kind) === 'parallel' ? 'parallel' : 'wait') : '';
    return {
      text: str(row.text), tip: str(row.tip), group: str(row.group),
      sec, label: str(row.timerLabel) || (sec ? 'Таймер' : ''), kind,
      items: parseItems(row.items).map(({ key, qty }) => {
        const ing = findIng(key);
        return { name: ing ? ing.name : key, qty: decimals(qty), icon: ing ? ing.icon : (matchIcon(key) || FALLBACK_ICON) };
      }),
    };
  });
  return {
    key: `${recipe.id}/${stage}`, recipeId: recipe.id, stage, name: recipe.name, category: recipe.category, slot: recipe.slot || '',
    icon: recipe.icon, stages: recipe.stages, ingredients, steps,
  };
}

/**
 * Кількість у тексті кроку, що йде за порцією продукту (вирішено 9 грудня): «Залий {Булгур=160 мл} окропу».
 * На екрані — лише кількість («160 мл»), з порцією ×1,3 — «210 мл» (множник продукту «Булгур»).
 */
export const STEP_TAG = /\{([^{}=]+)=([^{}]+)\}/g;
/** «½», «1½», «¼» → «0,5», «1,5», «0,25» (вирішено 9 грудня: дроби на екрані — десяткові). */
const FRAC = { '½': 5, '¼': 25, '¾': 75 };
export const decimals = (text) => String(text ?? '').replace(/(?:(\d+)\s?)?([½¼¾])/g, (_, w, f) => `${w || '0'},${FRAC[f]}`);
/** Текст кроку для екрана: позначки → кількість, дроби — десяткові. */
export const tagText = (text) => decimals(String(text ?? '').replace(STEP_TAG, (_, __, q) => q.trim()));
/** Продукт за назвою з позначки: та сама назва, інакше назва, що з неї починається (або навпаки). */
export function findByName(list, key) {
  const k = low(key);
  return list.find((x) => low(x.name) === k) || list.find((x) => low(x.name).startsWith(k) || (k.startsWith(low(x.name)) && low(x.name)));
}

/** «Рис=100 г; Сіль» → [{key:'Рис', qty:'100 г'}, {key:'Сіль', qty:''}] */
export function parseItems(v) {
  return str(v).split(';').map((s) => s.trim()).filter(Boolean).map((s) => {
    const i = s.indexOf('=');
    return i < 0 ? { key: s, qty: '' } : { key: s.slice(0, i).trim(), qty: s.slice(i + 1).trim() };
  });
}

/** Чи це не останній етап рецепта (тоді фініш — «Заготовку завершено»). */
export const isPrepStage = (dish) => dish.stages.length > 1 && dish.stage !== dish.stages[dish.stages.length - 1];

const DAY_KEYS = [['нд', 'неділ'], ['пн', 'понеділ'], ['вт', 'вівтор'], ['ср', 'серед'], ['чт', 'четвер'], ['пт', "п'ятниц", 'пʼятниц', 'пятниц'], ['сб', 'субот']];

/** «пн, ср» / «понеділок» → [1, 3] (0 = неділя, як у Date.getDay). */
export function parseDays(v) {
  return [...new Set(low(v).replace(/[’`ʼ]/g, "'").split(/[,;\s]+/).filter(Boolean)
    .map((w) => DAY_KEYS.findIndex((keys) => keys.some((k) => w.startsWith(k))))
    .filter((i) => i >= 0))].sort();
}

const USUAL = ['у неділю', 'у понеділок', 'у вівторок', 'у середу', 'у четвер', "у п'ятницю", 'у суботу'];
export const usualLabel = (date = new Date()) => `Зазвичай ${USUAL[date.getDay()]}`;
export const isUsual = (card, date = new Date()) => (card.days || []).includes(date.getDay());

/** Розділи бібліотеки: у вихідні «Вихідні» першою; усередині — спершу те, що зазвичай готуєш сьогодні. */
export function librarySections(cards, date = new Date()) {
  const weekend = date.getDay() === 0 || date.getDay() === 6;
  const order = weekend ? ['weekend', 'breakfast', 'lunchbox'] : ['breakfast', 'lunchbox', 'weekend'];
  return order
    .map((id) => {
      const all = cards.filter((c) => c.category === id);
      const items = all.filter((c) => isUsual(c, date)).concat(all.filter((c) => !isUsual(c, date)));
      return { id, title: CATEGORIES.find((c) => c.id === id).title, items };
    })
    .filter((s) => s.items.length);
}
