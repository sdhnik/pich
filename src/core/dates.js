// Календарні дати 'YYYY-MM-DD' — спільні для генератора, плану й історії страв.
// Арифметика днів іде в UTC, тож перехід на літній час її не зсуває; localDate — дата на годиннику пристрою
// (планшет — за місцевим часом, GitHub Actions — TZ=Asia/Nicosia).

const DAY = 86400000;
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

export const toDays = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY; };
const fromDays = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const addDays = (iso, n) => fromDays(toDays(iso) + n);
export const daysBetween = (a, b) => toDays(b) - toDays(a);
/** День тижня, 0 = неділя. */
export const weekday = (iso) => new Date(toDays(iso) * DAY).getUTCDay();
/** Понеділок тижня, в якому лежить дата. */
export const mondayOf = (iso) => addDays(iso, -((weekday(iso) + 6) % 7));

/**
 * Місцева календарна дата запису журналу (FAM-009): час у таблиці — UTC, а готування о 01:00 за Кіпром —
 * це ще попередня доба за UTC. Дата без часу лишається як є; незрозуміле значення — ''.
 */
export function localDate(at) {
  const s = str(at);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (!s || Number.isNaN(d.getTime())) return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
