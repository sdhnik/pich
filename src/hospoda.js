// Ядро Господи: вхід через Google і таблиця «Господа» (спільна з Коморою й Безміном).
import { createHospoda, TABS } from 'hospoda-core';

export { AuthNeeded } from 'hospoda-core';

// Вкладка freezer (ядро 1.12): поки застосунок на ядрі 1.11, додаємо її самі.
const FREEZER = ['id', 'productId', 'grams', 'date', 'status', 'createdAt', 'updatedAt'];
export const PICH_TABS = TABS.freezer ? TABS : { ...TABS, freezer: FREEZER };
export const hospoda = createHospoda({ app: 'recipes', tabs: PICH_TABS });
