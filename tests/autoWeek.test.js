// Меню наступного тижня без планшета (scripts/auto-menu.js): ті самі правила, що в режимі «автоматично».
import { describe, it, expect } from 'vitest';
import { seedRows } from '../src/core/seed.js';
import { autoWeek } from '../src/core/autoWeek.js';

const rows = (extra = {}) => ({ ...seedRows(), settings: [{ id: 'generatorMode', value: 'auto' }], ...extra });

describe('автоматичне меню наступного тижня', () => {
  it('у суботу складає тиждень з понеділка', () => {
    const r = autoWeek(rows(), '2026-12-12', { seed: 7, now: '2026-12-12T07:00:00.000Z' });
    expect(r.skip).toBeUndefined();
    expect(r.week).toBe('2026-12-14');
    expect(r.mealPlan.length).toBeGreaterThan(0);
    for (const m of r.mealPlan) {
      expect(m.date >= '2026-12-14' && m.date <= '2026-12-20').toBe(true);
      expect(m).toMatchObject({ status: 'planned', portion: '1', updatedAt: '2026-12-12T07:00:00.000Z' });
    }
  });
  it('перемикач вимкнено — нічого не робить (крім force)', () => {
    const off = rows({ settings: [{ id: 'generatorMode', value: 'manual' }] });
    expect(autoWeek(off, '2026-12-12').skip).toMatch(/вимкнено/);
    expect(autoWeek(off, '2026-12-12', { force: true }).skip).toBeUndefined();
  });
  it('підтверджений тиждень не чіпає', () => {
    const first = autoWeek(rows(), '2026-12-12', { seed: 3 });
    const again = autoWeek(rows({ mealPlan: first.mealPlan }), '2026-12-12', { seed: 4 });
    expect(again.skip).toMatch(/уже є/);
  });
  it('скинутий план (dropped) складає заново', () => {
    const first = autoWeek(rows(), '2026-12-12', { seed: 3 });
    const dropped = first.mealPlan.map((m) => ({ ...m, recipeId: '', status: 'dropped' }));
    expect(autoWeek(rows({ mealPlan: dropped }), '2026-12-12').skip).toBeUndefined();
  });
});
