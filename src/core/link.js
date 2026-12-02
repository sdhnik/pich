// Зв'язок продуктів рецептів з товарами Комори (productId).
// Упевнений збіг ставиться сам, сумнівний і відсутній — вибираються вручну.
// productId = 'none' — «Поза Коморою»: продукт свідомо не зв'язаний.

export const NONE = 'none';

const norm = (s) => String(s ?? '').toLowerCase().replace(/[’`ʼ']/g, '').replace(/ё/g, 'е').trim();
const words = (s) => norm(s).split(/[^a-zа-яіїєґ0-9]+/i).filter((w) => w.length >= 3);
// Грубий корінь українського слова: відкидаємо закінчення, але не коротше 4 літер.
const stem = (w) => (w.length <= 4 ? w : w.slice(0, Math.max(4, w.length - 2)));
const stems = (s) => [...new Set(words(s).map(stem))];

/** Наскільки назва продукту рецепта схожа на товар: 2 — упевнено, 1 — можливо, 0 — ні. */
export function matchScore(name, productName) {
  if (norm(name) === norm(productName)) return 2;
  const a = stems(name);
  const b = stems(productName);
  if (!a.length || !b.length) return 0;
  const shared = a.filter((x) => b.includes(x));
  if (shared.length === a.length && shared.length === b.length) return 2; // ті самі слова в іншому порядку чи відмінку
  if (shared.length && (shared.includes(a[0]) || shared.includes(b[0]))) return 1;
  return 0;
}

/**
 * Назви продуктів рецептів без productId → що з ними робити.
 * auto: [{ name, productId }] — єдиний упевнений збіг;
 * ask:  [{ name, candidates: [productId…] }] — кілька або лише можливі збіги, або жодного.
 */
export function planLinks(ingredients = [], products = []) {
  const live = products.filter((p) => p.id && String(p.archived).toLowerCase() !== 'true');
  const names = new Map(); // назва в нижньому регістрі → як написано
  const linked = new Set();
  for (const row of ingredients) {
    const name = String(row.name ?? '').trim();
    if (!name) continue;
    if (String(row.productId ?? '').trim()) linked.add(norm(name));
    else if (!names.has(norm(name))) names.set(norm(name), name);
  }
  const auto = [];
  const ask = [];
  for (const [key, name] of names) {
    if (linked.has(key)) continue; // в іншому рядку ця назва вже зв'язана — ставимо так само
    const scored = live.map((p) => ({ id: String(p.id), s: matchScore(name, p.name) })).filter((x) => x.s > 0);
    const sure = scored.filter((x) => x.s === 2);
    if (sure.length === 1) auto.push({ name, productId: sure[0].id });
    else ask.push({ name, candidates: (sure.length ? sure : scored).map((x) => x.id) });
  }
  // назви, що в одному рядку зв'язані, а в іншому ні — дописуємо тим самим id
  for (const row of ingredients) {
    const pid = String(row.productId ?? '').trim();
    if (pid && names.has(norm(row.name)) && !auto.some((a) => norm(a.name) === norm(row.name))) {
      auto.push({ name: names.get(norm(row.name)), productId: pid });
    }
  }
  return { auto, ask };
}

/** Застосувати зв'язки до рядків ingredients локально (поки вони йдуть у таблицю). */
export function applyLinks(ingredients = [], links = []) {
  if (!links.length) return ingredients;
  const by = new Map(links.map((l) => [norm(l.name), l.productId]));
  return ingredients.map((row) => (by.has(norm(row.name)) ? { ...row, productId: by.get(norm(row.name)) } : row));
}
