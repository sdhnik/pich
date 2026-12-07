import { describe, it, expect } from 'vitest';
import { buildLibrary, dishIcon, parseItems, librarySections, parseDays, usualLabel } from '../src/core/recipes.js';
import { seedRows } from '../src/core/seed.js';
import * as S from '../src/core/session.js';

// Невеликий стабільний набір для логіки; меню перевіряється окремо внизу.
const ROWS = {
  recipes: [
    { id: 'a', name: 'Страва А', category: 'breakfast', icon: 'shakshuka', days: 'пн' },
    { id: 'b', name: 'Страва Б', category: 'breakfast', icon: '' },
    { id: 'c', name: 'Страва В', category: 'lunchbox', icon: 'lentil_soup', stages: 'Заготовка|Зранку', days: 'нд|пн' },
    { id: 'off', name: 'Схована', category: 'weekend', active: 'false' },
  ],
  ingredients: [
    { recipeId: 'a', order: '2', name: 'Сіль', qty: '' },
    { recipeId: 'a', order: '1', name: 'Філе індички', qty: '250 г' },
    { recipeId: 'a', order: '3', name: 'Перець солодкий', qty: '1 шт.' },
    { recipeId: 'b', order: '1', name: 'Яйця', qty: '2 шт.' },
    { recipeId: 'c', stage: 'Заготовка', order: '1', name: 'Червона сочевиця', qty: '80 г' },
    { recipeId: 'c', stage: 'Зранку', order: '1', name: 'Яйця', qty: '2 шт.' },
  ],
  steps: [
    { recipeId: 'a', order: '1', text: 'Наріж **індичку**', items: 'Філе індички=250 г; Сіль' },
    { recipeId: 'a', order: '2', text: 'Смаж 3 хв', timerSec: '180', timerLabel: 'Смаження', kind: 'wait' },
    { recipeId: 'a', order: '3', text: 'Туши 10 хв', timerSec: '600', timerLabel: 'Тушкування', kind: 'parallel' },
    { recipeId: 'a', order: '4', text: 'Подавай' },
    { recipeId: 'b', order: '1', text: 'Крок 1' },
    { recipeId: 'b', order: '2', text: 'Крок 2' },
    { recipeId: 'c', stage: 'Заготовка', order: '1', text: 'Вари 15 хв', timerSec: '900', timerLabel: 'Суп', kind: 'wait' },
    { recipeId: 'c', stage: 'Заготовка', order: '2', text: 'Блендер' },
    { recipeId: 'c', stage: 'Зранку', order: '1', text: 'Розігрій' },
  ],
  products: [],
};
const lib = buildLibrary(ROWS);
const card = (key) => lib.find((c) => c.key === key);
const T0 = 1_000_000;

function cookingWith(keys) {
  let s = S.newSession(keys.map(card), T0);
  s.dishes.forEach((d, di) => d.ingredients.forEach((x) => { s = S.toggleProduct(s, di, x.key); }));
  for (let i = 0; i < keys.length; i++) s = S.productsNext(s);
  return s;
}

describe('бібліотека', () => {
  it('картка = рецепт + етап, неактивні сховані, порядок за order', () => {
    expect(lib.map((c) => c.key)).toEqual(['a/', 'b/', 'c/Заготовка', 'c/Зранку']);
    expect(card('a/').ingredients.map((x) => x.name)).toEqual(['Філе індички', 'Сіль', 'Перець солодкий']);
  });
  it('продукти кроку беруться з інгредієнтів за назвою', () => {
    expect(card('a/').steps[0].items.map((x) => [x.name, x.qty, x.icon])).toEqual([['Філе індички', '250 г', 'turkey'], ['Сіль', '', 'salt']]);
  });
  it('страва бере свою іконку за id, якщо в таблиці продуктова', () => {
    expect(dishIcon('omelette-broccoli', 'egg')).toBe('omelette_broccoli');
    expect(dishIcon('chicken-soup', 'chicken_buckwheat_soup')).toBe('chicken_buckwheat_soup');
    expect(dishIcon('my-dish', 'egg')).toBe('egg');
  });
  it('спеції — окремо, солодкий перець — ні', () => {
    expect(card('a/').ingredients.filter((x) => x.small).map((x) => x.name)).toEqual(['Сіль']);
  });
  it('items розбираються', () => {
    expect(parseItems('Рис=100 г; Сіль ;')).toEqual([{ key: 'Рис', qty: '100 г' }, { key: 'Сіль', qty: '' }]);
  });
  it('дні тижня: по етапах, сьогоднішні — першими', () => {
    expect(parseDays('пн, ср')).toEqual([1, 3]);
    expect(parseDays("П'ятниця нд")).toEqual([0, 5]);
    expect(card('c/Заготовка').days).toEqual([0]);
    expect(card('c/Зранку').days).toEqual([1]);
    const mon = new Date(2026, 10, 30);
    expect(usualLabel(mon)).toBe('Зазвичай у понеділок');
    expect(librarySections([card('b/'), card('a/')], mon)[0].items.map((c) => c.key)).toEqual(['a/', 'b/']);
  });
  it('у суботу «Вихідні» першою', () => {
    const cards = [{ category: 'weekend' }, { category: 'breakfast' }];
    expect(librarySections(cards, new Date(2026, 10, 28)).map((x) => x.id)).toEqual(['weekend', 'breakfast']);
    expect(librarySections(cards, new Date(2026, 11, 2)).map((x) => x.id)).toEqual(['breakfast', 'weekend']);
  });
});

describe('продукти', () => {
  it('наступна страва заблокована, поки не відмічено все', () => {
    let s = S.newSession([card('a/'), card('b/')], T0);
    expect(S.isLocked(s, 1)).toBe(true);
    expect(S.productsNext(s)).toBe(s);
    s.dishes[0].ingredients.forEach((x) => { s = S.toggleProduct(s, 0, x.key); });
    expect(S.isLocked(s, 1)).toBe(false);
    s = S.productsNext(s);
    expect(s.cur).toBe(1);
    s = S.toggleProduct(s, 1, '0');
    s = S.productsNext(s);
    expect(s.phase).toBe('cooking');
  });
});

describe('кроки й таймери', () => {
  it('wait: «Далі» лише після таймера; +1 хв і «Готово раніше»', () => {
    let s = S.next(cookingWith(['a/']), T0);
    expect(S.nextState(s, T0)).toMatchObject({ blocked: true, label: 'Спершу запусти таймер' });
    s = S.startTimer(s, T0);
    expect(S.nextState(s, T0 + 1000).label).toBe('Чекаємо · 2:59');
    const id = s.timers[0].id;
    s = S.plusMinute(s, id);
    expect(S.nextState(s, T0 + 1000).label).toBe('Чекаємо · 3:59');
    expect(S.ringing(s, T0 + 240_000)?.id).toBe(id);
    s = S.doneEarly(s, id, T0 + 5000);
    expect(S.nextState(s, T0 + 5000).blocked).toBe(false);
    expect(S.ringing(s, T0 + 999_999)).toBeUndefined();
  });

  it('parallel: «Далі» одразу, таймер стартує сам; останній крок чекає таймери страви', () => {
    let s = S.next(cookingWith(['a/']), T0);
    s = S.next(S.startTimer(s, T0), T0 + 180_000);
    expect(S.nextState(s, T0 + 180_000).blocked).toBe(false);
    s = S.next(s, T0 + 180_000);
    expect(s.timers.at(-1)).toMatchObject({ label: 'Тушкування', endsAt: T0 + 780_000 });
    expect(S.nextState(s, T0 + 200_000)).toMatchObject({ blocked: true });
    expect(S.nextState(s, T0 + 200_000).label).toMatch(/^Чекаємо: тушкування/);
    s = S.next(s, T0 + 780_000);
    expect(s.phase).toBe('finish');
    expect(S.finishKind(s)).toBe('meal');
  });

  it('дві страви: завершена згортається, активна перемикається', () => {
    let s = cookingWith(['a/', 'b/']);
    s = S.activate(s, 1);
    s = S.next(S.next(s, T0), T0);
    expect(s.done).toEqual([false, true]);
    expect(s.active).toBe(0);
  });

  it('очікування підказує іншу страву; заготовка на фініші', () => {
    let s = cookingWith(['c/Заготовка', 'b/']);
    s = S.startTimer(s, T0);
    expect(S.waitHint(s, T0 + 10_000)).toBe(1);
    expect(S.waitHint(s, T0 + 850_000)).toBe(null); // лишилось менше хвилини
    expect(S.finishKind(s)).toBe('prep');
  });

  it('підказка працює в обидва боки й не веде до страви, що теж чекає', () => {
    let s = cookingWith(['a/', 'c/Заготовка']);
    s = S.next(s, T0);
    s = S.startTimer(s, T0); // А чекає «Смаження» 3 хв
    expect(S.waitHint(s, T0 + 1000)).toBe(1);
    s = S.activate(s, 1);
    expect(S.waitHint(s, T0 + 1000)).toBe(null); // В ще нічого не чекає
    s = S.startTimer(s, T0 + 1000); // тепер і В чекає «Суп»
    expect(S.waitHint(s, T0 + 2000)).toBe(null); // А теж чекає — не пропонуємо
    expect(S.waitHint(s, T0 + 181_000)).toBe(0); // А дочекалась — тепер В пропонує повернутись до А
    s = S.activate(s, 0);
    expect(S.waitHint(s, T0 + 181_000)).toBe(null);
  });

  it('останній крок, що чекає таймери, теж підказує іншу страву', () => {
    let s = cookingWith(['a/', 'b/']);
    s = S.next(s, T0);
    s = S.next(S.startTimer(s, T0), T0 + 180_000);
    s = S.next(s, T0 + 180_000); // паралельне тушкування 10 хв, останній крок
    expect(S.waitHint(s, T0 + 200_000)).toBe(1);
  });

  it('перехід до кроку таймера і повернення', () => {
    let s = S.next(cookingWith(['a/']), T0);
    s = S.next(S.startTimer(s, T0), T0 + 180_000);
    s = S.next(s, T0 + 180_000);
    expect(s.step[0]).toBe(3);
    s = S.goTimer(s, s.timers[0].id);
    expect(s.step[0]).toBe(1);
    expect(s.resume[0]).toBe(3);
    s = S.resumeGo(s);
    expect(s.step[0]).toBe(3);
    expect(s.resume[0]).toBe(0);
  });

  it('смуга таймерів: завершений зникає, коли страва пішла далі', () => {
    let s = S.next(cookingWith(['a/']), T0);
    s = S.startTimer(s, T0);
    expect(S.barTimers(s, T0 + 200_000)).toHaveLength(1);
    s = S.next(s, T0 + 200_000);
    expect(S.barTimers(s, T0 + 200_000)).toHaveLength(0);
  });
});

describe('меню (seed)', () => {
  const menu = buildLibrary(seedRows());
  it('14 страв, по одній на день у кожній категорії', () => {
    expect(menu).toHaveLength(14);
    const mon = librarySections(menu, new Date(2026, 10, 30));
    expect(mon.map((x) => x.items[0].key)).toEqual(['shakshuka/', 'salmon/', 'cinnabon/']);
  });
  it('кожен продукт кроку є серед інгредієнтів, і кожен інгредієнт десь використано', () => {
    for (const c of menu) {
      const names = c.ingredients.map((x) => x.name);
      for (const st of c.steps) for (const it of st.items) expect(names, `${c.key}: ${it.name}`).toContain(it.name);
      for (const n of names) expect(c.steps.some((st) => st.items.some((it) => it.name === n)), `${c.key}: ${n}`).toBe(true);
    }
  });
  it('без води серед продуктів і без порожніх іконок', () => {
    for (const c of menu) for (const x of c.ingredients) {
      expect(x.name).not.toMatch(/^вода/i);
      expect(x.icon, `${c.key}: ${x.name}`).not.toBe('cart');
    }
  });
  it('останній крок кожної страви — без власного таймера', () => {
    for (const c of menu) expect(c.steps.at(-1).sec, c.key).toBe(0);
  });
});

describe('формат', () => {
  it('жирне, тривалість, множина', () => {
    expect(S.segments('Вари **15 хв** далі')).toEqual([{ t: 'Вари ', b: false }, { t: '15 хв', b: true }, { t: ' далі', b: false }]);
    expect(S.dur(30)).toBe('30 с');
    expect(S.dur(240)).toBe('4 хв');
    expect([1, 2, 5, 11, 22].map((n) => S.plural(n, ['продукт', 'продукти', 'продуктів']))).toEqual(['продукт', 'продукти', 'продуктів', 'продуктів', 'продукти']);
  });
});
