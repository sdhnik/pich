// Плашка про оновлення й сумісність (PK-04): одна за раз, найважливіша. Без мережі.

const plural = (n, forms) => {
  const a = n % 10, b = n % 100;
  return forms[a === 1 && b !== 11 ? 0 : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 1 : 2];
};

// Причини, які усуває оновлення застосунку. Інші (empty-where, bad-shape, where-column) — помилка запису.
const NEEDS_UPDATE = new Set(['unknown-kind', 'newer-format', 'older-format', 'unknown-tab', 'sheet-min-writer']);

/** Текст для місць, де видно стан відправки: «Відправлено не все: 2 зміни чекають оновлення». */
export function heldText(held, reason) {
  const n = `${held} ${plural(held, ['зміна чекає', 'зміни чекають', 'змін чекають'])}`;
  return `Відправлено не все: ${n} ${NEEDS_UPDATE.has(reason) ? 'оновлення застосунку' : 'відправки (одну зміну не вдалося відправити)'}`;
}

/**
 * app — назва застосунку («Комора»), показується в проханні закрити інші вкладки.
 * s: { update: 'none' | 'ready' | 'reload', storageEvent: '' | 'blocked' | 'versionchange' | 'terminated',
 *      localAccess, coreAccess: 'full' | 'read' | 'none' | 'closed', writeBlockedBy, held, heldReason }
 * Повертає { text, small, action: 'update' | 'reload' } або null.
 */
export function noticeOf(app, s) {
  if (s.storageEvent === 'blocked') {
    return { text: `Закрийте інші вкладки: ${app}`, small: 'Стара версія в іншій вкладці не дає оновити дані. Потім натисніть «Повторити»', action: 'reload', button: 'Повторити' };
  }
  if (s.update === 'reload' || s.storageEvent === 'versionchange' || s.storageEvent === 'terminated' || s.localAccess === 'closed') {
    return { text: 'Застосунок оновлено в іншій вкладці', small: 'Перезавантажте сторінку, щоб зберігати зміни', action: 'reload', button: 'Перезавантажити' };
  }
  const ready = s.update === 'ready';
  const updateAction = ready ? { action: 'update', button: 'Оновити' } : {};
  if (s.localAccess === 'read' || s.coreAccess === 'read' || s.localAccess === 'none' || s.coreAccess === 'none') {
    return { text: 'Потрібне оновлення', small: 'Дані на цьому пристрої записала новіша версія. Поки що можна лише переглядати', ...updateAction };
  }
  if (s.writeBlockedBy) {
    return { text: 'Потрібне оновлення', small: `Таблиця приймає зміни від ядра ${s.writeBlockedBy} і новіших. Зміни збережено тут і відправляться після оновлення`, ...updateAction };
  }
  if (s.held > 0) {
    const n = `${s.held} ${plural(s.held, ['зміна чекає', 'зміни чекають', 'змін чекають'])}`;
    if (NEEDS_UPDATE.has(s.heldReason)) return { text: `${n} оновлення`, small: 'Їх записала новіша версія. Вони збережені й відправляться після оновлення', ...updateAction };
    return { text: `${n} відправки`, small: 'Одну зміну не вдалося відправити. Решта збережена й чекає за нею', ...updateAction };
  }
  if (ready) return { text: 'Є нова версія', small: 'Оновлення не зачепить ваших даних', action: 'update', button: 'Оновити' };
  return null;
}
