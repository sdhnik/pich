// Ядро Господи: вхід через Google і таблиця «Господа» (спільна з Коморою й Безміном).
import { createHospoda, TABS } from 'hospoda-core';

export { AuthNeeded } from 'hospoda-core';
// Колонки, яких ще немає в схемі ядра 1.10.0 (need — з ядра 1.11.0): додаються в кінець, повтори відкидаються.
function withCols(tabs, extra) {
  const out = { ...tabs };
  for (const [tab, cols] of Object.entries(extra)) out[tab] = [...tabs[tab], ...cols.filter((c) => !tabs[tab].includes(c))];
  return out;
}

export const hospoda = createHospoda({ app: 'recipes', tabs: withCols(TABS, { buyRequests: ['need'] }) });
