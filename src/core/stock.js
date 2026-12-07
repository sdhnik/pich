// Чого вдома може не бути — за журналом Комори.
// replay — скорочена копія src/core/model.js з репозиторію komora (лише залишок і швидкість).
// Міняєте модель у Коморі — оновіть і тут.

const DAY = 86400000;
const toDays = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY; };
const daysBetween = (a, b) => toDays(b) - toDays(a);
export const todayISO = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

const CHECK_DAYS = { none: 0, week: 4, twoWeeks: 10, more: 21 };
const LEARN = {
  cyclesToKnow: 2, missRatio: 0.3, missesToRelearn: 2, minDays: 3,
  weights: { learning: { cycle: 0.5, check: 0.3 }, known: { cycle: 0.2, check: 0.1 } },
  clamp: [0.25, 4],
};

const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return v === '' || v === null || v === undefined || !Number.isFinite(n) ? undefined : n; };

/** Рядок таблиці products → товар Комори (лише поля, потрібні для залишку). */
export function parseProduct(r) {
  return {
    id: String(r.id), name: String(r.name ?? ''), packType: r.packType || 'package',
    packSize: num(r.packSize) ?? 1, daysPerPack: num(r.daysPerPack), perWeek: num(r.perWeek),
    archived: String(r.archived).toLowerCase() === 'true', pantry: String(r.pantry).toLowerCase() === 'true',
  };
}

function initialRate(p) {
  if (p.packType === 'piece') return (p.perWeek || 7) / 7;
  return p.packSize / (p.daysPerPack || 7);
}

function parseBought(value, product) {
  const [n, size] = String(value ?? '1').split('@');
  return { packs: Number(n) || 1, size: Number(size) || product.packSize };
}

function bucketOf(days) {
  if (days <= 0.5) return 'none';
  if (days < 7) return 'week';
  if (days < 14) return 'twoWeeks';
  return 'more';
}

function activeEvents(own) {
  const undone = new Set(own.filter((e) => e.type === 'undone').map((e) => e.value));
  return own
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.type !== 'undone' && !undone.has(e.id))
    .sort((a, b) => (a.e.date < b.e.date ? -1 : a.e.date > b.e.date ? 1 : a.i - b.i))
    .map(({ e }) => e);
}

/** Залишок (одиниць) і швидкість на дату today; stock = null — невідомо. */
export function replay(product, own, today) {
  let r = initialRate(product);
  let S = null; let t = null; let anchor = null; let cycle = null;
  let status = 'learning'; let cycles = 0; let misses = 0;
  const decay = (to) => { if (S !== null && t !== null) S = Math.max(0, S - r * daysBetween(t, to)); t = to; };
  const clampObs = (obs) => Math.min(r * LEARN.clamp[1], Math.max(r * LEARN.clamp[0], obs));
  const learn = (obs, kind) => { const w = LEARN.weights[status][kind]; r = (1 - w) * r + w * clampObs(obs); };
  const registerMiss = (miss) => {
    misses = miss ? misses + 1 : 0;
    if (status === 'known' && misses >= LEARN.missesToRelearn) { status = 'learning'; cycles = 0; misses = 0; }
  };
  for (const e of activeEvents(own)) {
    if (e.type === 'added') {
      S = null; t = e.date; anchor = null; cycle = null; status = 'learning'; cycles = 0; misses = 0;
    } else if (e.type === 'bought') {
      decay(e.date);
      const b = parseBought(e.value, product);
      S = (S ?? 0) + b.packs * b.size;
      cycle = { S, date: e.date }; anchor = { S, date: e.date };
    } else if (e.type === 'ranOut' || (e.type === 'checked' && e.value === 'none')) {
      decay(e.date);
      if (cycle) {
        const days = daysBetween(cycle.date, e.date);
        if (days >= LEARN.minDays) {
          registerMiss(Math.abs(days - cycle.S / r) / (cycle.S / r) > LEARN.missRatio);
          learn(cycle.S / days, 'cycle');
          cycles += 1;
          if (status === 'learning' && cycles >= LEARN.cyclesToKnow) status = 'known';
        }
        cycle = null;
      }
      S = 0; anchor = { S: 0, date: e.date };
    } else if (e.type === 'checked') {
      if (e.value === 'unknown' || CHECK_DAYS[e.value] === undefined) continue;
      decay(e.date);
      const observed = r * CHECK_DAYS[e.value];
      if (S !== null) registerMiss(bucketOf(S / r) !== e.value);
      if (anchor && daysBetween(anchor.date, e.date) >= LEARN.minDays && anchor.S > observed) {
        learn((anchor.S - observed) / daysBetween(anchor.date, e.date), 'check');
      }
      S = r * CHECK_DAYS[e.value]; anchor = { S, date: e.date };
    }
  }
  if (t !== null && t <= today) decay(today);
  return { rate: r, stock: S };
}

/**
 * id товарів Комори, які за прогнозом закінчились (запасу ≤ пів дня).
 * Немає даних про товар — він у список не потрапляє.
 */
export function outOfStock(productRows = [], events = [], today = todayISO()) {
  const byProduct = new Map();
  for (const e of events) {
    if (!e || !e.productId) continue;
    if (!byProduct.has(e.productId)) byProduct.set(e.productId, []);
    byProduct.get(e.productId).push({ ...e, value: e.value === '' ? null : e.value });
  }
  const out = new Set();
  for (const row of productRows) {
    const p = parseProduct(row);
    if (p.archived || !byProduct.has(p.id)) continue;
    const { rate, stock } = replay(p, byProduct.get(p.id), today);
    if (stock !== null && rate > 0 && stock / rate <= 0.5) out.add(p.id);
  }
  return out;
}

/** Залишок кожного товару (одиниці Комори) на дату; невідоме не потрапляє в Map. Для генератора меню. */
export function stockUnits(productRows = [], events = [], date = todayISO()) {
  const byProduct = new Map();
  for (const e of events) {
    if (!e || !e.productId) continue;
    if (!byProduct.has(e.productId)) byProduct.set(e.productId, []);
    byProduct.get(e.productId).push({ ...e, value: e.value === '' ? null : e.value });
  }
  const out = new Map();
  for (const row of productRows) {
    const p = parseProduct(row);
    if (p.archived || !byProduct.has(p.id)) continue;
    const { stock } = replay(p, byProduct.get(p.id), date);
    if (stock !== null && stock > 0) out.set(p.id, stock);
  }
  return out;
}
