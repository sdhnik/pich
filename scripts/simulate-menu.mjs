#!/usr/bin/env node
// Симуляція меню на багато тижнів поспіль: щосуботи складає тиждень справжнім autoWeek, у неділю «купує»
// за buyRequests, щодня «готує» план і накопичує журнал. Мережі й таблиці не торкається.
//
//   node scripts/simulate-menu.mjs --data sheet.json --out result.json [--code <папка Печі>] [--label C]
//        [--weeks 16] [--seeds 7,14,21] [--today 2026-12-23] [--skip 0] [--rotation '{"never":0}']
//
// --data     JSON з вкладками таблиці { recipes: [...], ingredients: [...], … } — копія, не в репозиторії:
//            репозиторій публічний, а в копії й у результатах особисті дані
// --code     яку версію коду перевіряти (папка з src/core); типово — ця. Стара версія:
//            mkdir /tmp/base && git archive <sha> src | tar -x -C /tmp/base
// --today    з якого дня починаються припущення; усе до нього — з копії. Перше меню — найближчої суботи
// --skip     частка страв плану, які не приготували (0…1)
// --rotation заміна окремих коефіцієнтів ROTATION (для порівняння варіантів)
//
// Припущення: у суботу складання йде до готування; купується рівно запитане, цілими пачками, у неділю;
// усе є в магазині; «Заморозь сьогодні» завжди виконується; страви не замінюються вручну.

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: arg } = parseArgs({ options: {
  data: { type: 'string' }, out: { type: 'string' }, code: { type: 'string', default: join(dirname(fileURLToPath(import.meta.url)), '..') },
  label: { type: 'string', default: '' }, weeks: { type: 'string', default: '16' }, seeds: { type: 'string', default: '7,14,21,28,35,42,49,56,63' },
  today: { type: 'string' }, skip: { type: 'string', default: '0' }, rotation: { type: 'string' },
} });
if (!arg.data || !arg.out || !arg.today) { console.error('Потрібні --data, --out і --today'); process.exit(1); }

const load = (name) => import(pathToFileURL(resolve(arg.code, 'src/core', name)).href);
const G = await load('generator.js');
const { autoWeek, homeAndFrozen } = await load('autoWeek.js');
const { stockState, inRecipesOf, replay, parseProduct, cookByProduct, deductMode } = await load('stock.js');
const { planIndex, plannedUses, lastBought, mondayOf } = await load('plan.js');
const { freezeToday, freezerRow } = await load('freezer.js');
const { buildLibrary } = await load('recipes.js');
const { planLinks, applyLinks } = await load('link.js');
const { scaleDish } = await load('portions.js');
if (arg.rotation) {
  const { ROTATION } = await load('rotation.js');
  Object.assign(ROTATION, JSON.parse(arg.rotation));
}

const { addDays, daysBetween } = G;
const sheet = JSON.parse(readFileSync(arg.data, 'utf8'));
const yes = (v) => ['true', '1', 'так'].includes(String(v).toLowerCase());
const products = (sheet.products || []).filter((p) => p.id && !yes(p.deleted));
const ingredients = applyLinks(sheet.ingredients, planLinks(sheet.ingredients, products).auto);
const localDay = (at) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const weekdayOf = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const rng = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;
const GROUPS = ['breakfast', 'lunchbox', 'weekend'];
const groupOf = (id) => ([6, 0].includes(weekdayOf(id.slice(0, 10))) ? 'weekend' : id.split('/')[1]);

function run(seed, weeks, skip) {
  const R = rng(seed);
  const rows = {
    ...sheet, products, ingredients, events: [...(sheet.events || [])], cooklog: [...(sheet.cooklog || [])],
    mealPlan: [...(sheet.mealPlan || [])], buyRequests: [...(sheet.buyRequests || [])], freezer: [...(sheet.freezer || [])],
  };
  const cards = buildLibrary(rows);
  const byKey = new Map(cards.map((c) => [c.key, c]));
  const byId = new Map(cards.map((c) => [c.recipeId, c]));
  const pById = new Map(products.map((p) => [String(p.id), p]));
  const inRecipes = inRecipesOf(rows.recipes, ingredients);
  const minGap = new Map(rows.recipes.map((r) => [String(r.id), Number(r.minDaysBetween) || 0]));
  const family = new Map(rows.recipes.map((r) => [String(r.id), String(r.family || '')]));
  const opts = () => ({ cooklog: rows.cooklog, freezer: rows.freezer, inRecipes });
  const real = new Map(); // понеділок → страви тижня зі справжнього плану
  for (const m of rows.mealPlan) if (m.recipeId && m.status !== 'dropped') { const w = mondayOf(m.date); real.set(w, new Set(real.get(w)).add(m.recipeId)); }
  const menus = []; const made = new Map(real);
  const s = { repeats: 0, forced: 0, familyBreaks: 0, spoiledUses: 0, wrongSlot: 0, empty: 0, wasteG: 0, buys: 0, ms: [], homeUsed: 0, homeAll: 0, cooked: 0 };
  const first = addDays(mondayOf(arg.today), 5) > arg.today ? addDays(mondayOf(arg.today), 5) : addDays(mondayOf(arg.today), 12);
  const last = addDays(first, weeks * 7 + 1);

  for (let d = arg.today; d <= last; d = addDays(d, 1)) {
    if (d >= first && weekdayOf(d) === 6 && menus.length < weeks) {
      const t0 = performance.now();
      const r = autoWeek(rows, d, { seed: Math.floor(R() * 99999) + 1, force: true, now: `${d}T07:00:00.000Z` });
      s.ms.push(performance.now() - t0);
      if (r.skip) throw new Error(r.skip);
      const planIdx = planIndex(rows.mealPlan); const shop = addDays(d, 1);
      const ctx = G.makeContext({
        weekStart: r.week, today: d, plan: planIdx, dishes: cards, recipes: rows.recipes, products, cooklog: rows.cooklog, bought: lastBought(rows.events),
        ...homeAndFrozen(products, stockState(products, rows.events, shop, { ...opts(), planned: plannedUses(planIdx, cards, pById, d, shop, rows.cooklog) })),
      });
      const prev = made.get(addDays(r.week, -7)) || new Set();
      const slots = ctx.slots.filter((x) => r.plan[x.id]).map((x) => ({ id: x.id, slot: x, recipeId: byKey.get(r.plan[x.id]).recipeId, key: r.plan[x.id] }));
      const now = new Set(slots.map((x) => x.recipeId));
      s.empty += ctx.slots.length - slots.length;
      const fams = slots.map((x) => family.get(x.recipeId)).filter(Boolean);
      s.familyBreaks += fams.length - new Set(fams).size;
      const menu = slots.map((x) => {
        if (!G.fits(byKey.get(x.key), x.slot)) s.wrongSlot += 1;
        const back = (n) => Array.from({ length: n }, (_, i) => made.get(addDays(r.week, -7 * (i + 1)))).some((w) => w?.has(x.recipeId));
        const repeat = prev.has(x.recipeId);
        if (repeat) {
          s.repeats += 1;
          const other = G.alternatives(r.plan, x.id, ctx, 999).some((a) => { const id = byKey.get(a.key).recipeId; return !prev.has(id) && !now.has(id); });
          if (!other) s.forced += 1;
        }
        return { id: x.id, recipeId: x.recipeId, name: byKey.get(x.key).name, group: groupOf(x.id), last1: repeat, last2: back(2), last4: back(4) };
      });
      for (const [pid, p] of G.planProducts(r.plan, { ...ctx, portions: r.portions })) {
        s.spoiledUses += p.spoiledUses;
        s.wasteG += p.wasteG;
        if ((ctx.home.get(pid) || 0) > 0) s.homeUsed += 1;
      }
      s.homeAll += [...ctx.home].filter(([pid, g]) => g > 0 && inRecipes.has(pid)).length;
      menus.push({ week: r.week, dishes: menu });
      made.set(r.week, now);
      const ids = new Set(r.buyRequests.map((b) => b.id));
      rows.mealPlan = [...rows.mealPlan, ...r.mealPlan];
      rows.buyRequests = [...rows.buyRequests.filter((b) => !ids.has(b.id)), ...r.buyRequests];
    }
    // Готування плану дня (якщо цього дня цієї страви ще немає в журналі).
    for (const m of rows.mealPlan.filter((x) => x.date === d && x.recipeId && x.status !== 'dropped')) {
      if (rows.cooklog.some((c) => c.recipeId === m.recipeId && localDay(c.at) === d) || R() < skip) continue;
      const p = Number(m.portion) || 1;
      const uses = G.dishNeeds(p !== 1 ? scaleDish(byId.get(m.recipeId), p) : byId.get(m.recipeId), pById);
      rows.cooklog.push({ id: `sim-${m.id}`, at: `${d}T05:30:00.000Z`, recipeId: m.recipeId, used: [...uses].map(([a, b]) => `${a}=${Math.round(b)}`).join(';'), missing: '' });
      s.cooked += 1;
    }
    // Недільні закупи за запитами Печі: довге зберігання — за живим залишком, пачки — цілі.
    if (weekdayOf(d) === 0 && menus.some((m) => m.week === addDays(d, 1))) {
      const st = stockState(products, rows.events, d, opts());
      for (const b of rows.buyRequests.filter((x) => x.forWeek === addDays(d, 1) && x.status !== 'dropped')) {
        const row = pById.get(String(b.productId)); const p = G.parseGenProduct(row);
        const qty = p.shelf <= G.PERISHABLE_DAYS ? Number(b.qty) : Math.max(0, Number(b.need) - (st.get(p.id)?.stock ?? 0));
        if (!(qty > 1e-6) || row.buyDays) continue;
        const packs = Math.ceil(qty / p.packSize - 1e-6);
        rows.events.push({ id: `sim-${b.id}`, date: d, productId: p.id, type: 'bought', value: p.packType === 'weight' ? `1@${qty}` : `${packs}@${p.packSize}`, createdAt: `${d}T16:00:00.000Z` });
        s.buys += 1;
      }
    }
    const st = stockState(products, rows.events, d, opts());
    for (const f of freezeToday(st, products, plannedUses(planIndex(rows.mealPlan), cards, pById, d, addDays(d, 2), rows.cooklog), d)) rows.freezer.push(freezerRow(f, d, `${d}T18:00:00.000Z`));
  }

  // Що справді зіпсувалось за журналом запасів (лише товари страв, від першого складеного тижня).
  let spoiledG = 0;
  const parsed = products.map(parseProduct); const cook = cookByProduct(parsed, rows.cooklog, [], rows.freezer);
  for (const p of parsed) {
    const ev = rows.events.filter((e) => e.productId === p.id); const mode = deductMode(p, inRecipes);
    if (!ev.length || !mode) continue;
    for (const e of replay(p, ev, last, cook.get(p.id) || null, mode).history) if (e.type === 'spoiled' && e.date >= menus[0].week) spoiledG += e.value * G.parseGenProduct(pById.get(p.id)).perUnit;
  }
  // Інтервали між фактичними готуваннями й порушення minDaysBetween (місцеві дати).
  const gaps = []; let shortGaps = 0;
  for (const id of byId.keys()) {
    const dates = [...new Set(rows.cooklog.filter((c) => c.recipeId === id).map((c) => localDay(c.at)))].sort();
    for (let i = 1; i < dates.length; i += 1) {
      if (dates[i] < menus[0].week) continue;
      const g = daysBetween(dates[i - 1], dates[i]);
      gaps.push(g);
      if (g < (minGap.get(id) || 0)) shortGaps += 1;
    }
  }
  const all = menus.flatMap((m) => m.dishes);
  const count = new Map();
  for (const x of all) count.set(x.recipeId, (count.get(x.recipeId) || 0) + 1);
  const share = (list, k) => mean(list.map((x) => (x[k] ? 1 : 0)));
  const poolOf = { breakfast: 0, lunchbox: 0, weekend: 0 };
  for (const c of cards) poolOf[c.category] += 1;
  return {
    seed, menus,
    m: {
      repeatsPerWeek: s.repeats / weeks, repeatsMax: Math.max(...menus.map((m) => m.dishes.filter((x) => x.last1).length)),
      repeat1: share(all, 'last1'), repeat2: share(all, 'last2'), repeat4: share(all, 'last4'),
      forced: s.forced, unforced: s.repeats - s.forced,
      unique: count.size, unused: cards.length - count.size,
      top10: [...count.values()].sort((a, b) => b - a).slice(0, 10).reduce((a, b) => a + b, 0) / all.length,
      gapMin: Math.min(...gaps), gapMean: mean(gaps),
      empty: s.empty, shortGaps, familyBreaks: s.familyBreaks, spoiledUses: s.spoiledUses, wrongSlot: s.wrongSlot,
      buysPerWeek: s.buys / weeks, wastePerWeek: s.wasteG / weeks, spoiledPerWeek: spoiledG / weeks,
      homeUse: s.homeUsed / (s.homeAll || 1), msMedian: median(s.ms), msMax: Math.max(...s.ms),
      ...Object.fromEntries(GROUPS.map((g) => {
        const x = all.filter((y) => y.group === g);
        const u = new Set(x.map((y) => y.recipeId)).size;
        return [g, { repeat1: share(x, 'last1'), repeat2: share(x, 'last2'), repeat4: share(x, 'last4'), unique: u, pool: poolOf[g] }];
      })),
    },
  };
}

const runs = arg.seeds.split(',').map((x) => run(Number(x), Number(arg.weeks), Number(arg.skip)));
const avg = (list) => (typeof list[0] === 'object' ? Object.fromEntries(Object.keys(list[0]).map((k) => [k, avg(list.map((x) => x[k]))])) : mean(list));
const frequency = {};
for (const c of buildLibrary({ ...sheet, products, ingredients })) frequency[c.recipeId] = { name: c.name, group: c.category, perRun: 0 };
for (const r of runs) for (const m of r.menus) for (const x of m.dishes) frequency[x.recipeId].perRun += 1 / runs.length;
const result = {
  label: arg.label, weeks: Number(arg.weeks), seeds: runs.map((r) => r.seed), today: arg.today, skip: Number(arg.skip), rotation: arg.rotation ? JSON.parse(arg.rotation) : null,
  mean: avg(runs.map((r) => r.m)), neverInAnyRun: Object.values(frequency).filter((f) => !f.perRun).length, frequency, runs,
};
writeFileSync(arg.out, `${JSON.stringify(result, null, 1)}\n`);
console.log(arg.label || arg.code, JSON.stringify(result.mean, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)), 'не траплялись у жодному прогоні:', result.neverInAnyRun);
