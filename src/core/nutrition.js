// Калорії й білок страви з етикеток Комори (products: kcal100, protein100, gramsPerPiece).
// Грами продукту: поле grams рецепта, а якщо його немає — оцінка з кількості:
// «250 г», «1 кг», «200 мл» — як є; «(~150 г)» у примітці; «2 шт.» × вага штуки з Комори;
// ложки, зубчики, жменя — за таблицею нижче. Сіль і спеції без цифр не рахуються (≈ 0).

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => { const s = str(v).replace(',', '.'); if (!s) return undefined; const n = Number(s); return Number.isFinite(n) ? n : undefined; };
const low = (s) => str(s).toLowerCase();

const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };

/** «1½», «½», «1/2», «1,5», «2–3» → число (діапазон — середнє). */
function amount(s) {
  const t = str(s).replace(',', '.');
  let m = t.match(/^(\d+(?:\.\d+)?)\s*[–—-]\s*(\d+(?:\.\d+)?)/);
  if (m) return (Number(m[1]) + Number(m[2])) / 2;
  m = t.match(/^(\d+)\s*\/\s*(\d+)/);
  if (m) return Number(m[2]) ? Number(m[1]) / Number(m[2]) : undefined;
  m = t.match(/^(\d+(?:\.\d+)?)?\s*([½¼¾⅓⅔])?/);
  if (!m || (!m[1] && !m[2])) return undefined;
  return (m[1] ? Number(m[1]) : 0) + (m[2] ? FRACTIONS[m[2]] : 0);
}

// Грами на одиницю для «кухонних» мір. Олія й мед важчі/легші за воду — за назвою чи іконкою.
const OILY = /олі[яї]|масло|oil/i;
const SYRUP = /мед|сироп|honey|syrup/i;
function spoonGrams(kind, name, icon) {
  const oil = OILY.test(name) || icon === 'oil' || icon === 'olive_oil' || icon === 'butter';
  const syrup = SYRUP.test(name) || icon === 'honey' || icon === 'maple_syrup';
  if (kind === 'tbsp') return oil ? 13 : syrup ? 21 : 15;
  return oil ? 4.5 : syrup ? 7 : 5;
}

const MEASURES = [
  { re: /^кг\b/, grams: () => 1000 },
  { re: /^(г|гр|грам\S*)(?![а-яіїєґ])/, grams: () => 1 },
  { re: /^(мл)(?![а-яіїєґ])/, grams: () => 1 },
  { re: /^л(?![а-яіїєґ])/, grams: () => 1000 },
  { re: /^ст\.?\s*л\.?|^столов\S*\s+ложк/, grams: (n, ic) => spoonGrams('tbsp', n, ic) },
  { re: /^ч\.?\s*л\.?|^чайн\S*\s+ложк/, grams: (n, ic) => spoonGrams('tsp', n, ic) },
  { re: /^зуб/, grams: () => 5 },
  { re: /^жмен/, grams: () => 30 },
  { re: /^склянк/, grams: () => 200 },
  { re: /^скибк/, grams: () => 30 },
  { re: /^пуч/, grams: () => 30 },
  { re: /^(дрібк|щіпк)/, grams: () => 0 },
];

/** Вага з тексту «~150 г», «150 г», «0,5 кг» (примітка або кількість). */
function gramsInText(s) {
  const m = low(s).replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(кг|г|гр|мл|л)(?![а-яіїєґ])/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return m[2] === 'кг' || m[2] === 'л' ? n * 1000 : n;
}

/**
 * Скільки грамів продукту в рецепті: { grams, how } або { grams: null, problem }.
 * how: 'grams' (поле рецепта) | 'qty' | 'note' | 'piece' | 'measure'.
 * problem: 'piece' — штуки без ваги штуки в Коморі; 'qty' — кількість не зрозуміла.
 */
export function ingredientGrams(ing, product) {
  const g = num(ing.grams);
  if (g > 0) return { grams: g, how: 'grams' };
  const qty = low(ing.qty);
  const direct = gramsInText(qty.match(/^[~≈]?\s*[\d½¼¾⅓⅔]/) ? qty : '');
  if (direct !== undefined) return { grams: direct, how: 'qty' };
  const fromNote = gramsInText(ing.note);
  if (fromNote !== undefined) return { grams: fromNote, how: 'note' };
  const n = amount(qty) ?? (qty && /^[а-яіїєґ]/.test(qty) ? 1 : undefined); // «жменя» = 1 жменя
  const unit = qty.replace(/^[~≈]?\s*[\d.,\s½¼¾⅓⅔/–—-]*/, '').trim();
  const piece = num(product?.gramsPerPiece);
  // «1 чашка» кави = одна капсула, якщо в Коморі є вага штуки; інакше чашка — це 250 мл.
  if (n !== undefined && /^чашк/.test(unit)) return { grams: n * (piece > 0 ? piece : 250), how: piece > 0 ? 'piece' : 'measure' };
  if (n !== undefined && /^(шт|капсул|пакетик|кубик|скибк|упаков|банк|пляшк)/.test(unit || 'шт')) {
    if (piece > 0) return { grams: n * piece, how: 'piece' };
    // Поштучний товар у Коморі без ваги штуки, або кількість без одиниць («2») — не вгадуємо.
    return { grams: null, problem: 'piece' };
  }
  if (n !== undefined) {
    const m = MEASURES.find((x) => x.re.test(unit));
    if (m) return { grams: n * m.grams(str(ing.name), product?.icon), how: 'measure' };
  }
  return { grams: null, problem: 'qty' };
}

const round = (x) => Math.round(x);

/**
 * Калорії й білок страви.
 * dish.ingredients: { key, productId, name, qty, note, grams, optional, small } (як у buildDish).
 * products: рядки Комори. skip(x) → true — продукт не йде в страву («Немає вдома», необране «за бажанням»).
 * Повертає { kcal, protein, complete, items: [{ name, grams, kcal, protein }], gaps: [{ name, reason }] }.
 * reason: 'link' — не зв'язаний з Коморою; 'label' — у Коморі немає калорійності; 'piece' — немає ваги штуки;
 * 'qty' — незрозуміла кількість.
 */
export function dishNutrition(dish, products = [], { skip = (x) => x.optional } = {}) {
  const byId = products instanceof Map ? products : new Map(products.map((p) => [str(p.id), p]));
  let kcal = 0;
  let protein = 0;
  const items = [];
  const gaps = [];
  for (const x of dish.ingredients || []) {
    if (skip(x)) continue;
    const product = x.productId ? byId.get(x.productId) : undefined;
    const g = ingredientGrams(x, product);
    if (g.grams === 0) continue;
    // Сіль, спеції, зелень «за смаком» — без цифр їх не рахуємо, це кілька калорій.
    if (x.small && (g.grams === null || !product || num(product.kcal100) === undefined)) continue;
    if (!product) { gaps.push({ name: x.name, reason: 'link' }); continue; }
    const k100 = num(product.kcal100);
    if (k100 === undefined) { gaps.push({ name: x.name, reason: 'label', productId: x.productId }); continue; }
    if (g.grams === null) { gaps.push({ name: x.name, reason: g.problem, productId: x.productId }); continue; }
    const k = (k100 * g.grams) / 100;
    const p = ((num(product.protein100) || 0) * g.grams) / 100;
    kcal += k;
    protein += p;
    items.push({ name: x.name, grams: round(g.grams), kcal: round(k), protein: Math.round(p * 10) / 10, how: g.how });
  }
  return { kcal: round(kcal), protein: round(protein), complete: gaps.length === 0, items, gaps };
}

export const GAP_TEXT = {
  link: "не зв'язано з товаром Комори",
  label: 'у Коморі немає калорійності',
  piece: 'невідома вага штуки',
  qty: 'незрозуміла кількість',
};

/** «≈ 620 ккал · 45 г білка»; неповне — «≈ 540+ ккал». */
export function kcalLabel(n) {
  if (!n || (!n.kcal && !n.items.length)) return '';
  return `≈ ${n.kcal}${n.complete ? '' : '+'} ккал · ${n.protein} г білка`;
}
