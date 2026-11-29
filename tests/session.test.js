import { describe, it, expect } from 'vitest';
import { buildLibrary, parseItems, librarySections, parseDays, usualLabel } from '../src/core/recipes.js';
import { seedRows } from '../src/core/seed.js';
import * as S from '../src/core/session.js';

const lib = buildLibrary(seedRows());
const card = (key) => lib.find((c) => c.key === key);
const T0 = 1_000_000;

function cookingWith(keys) {
  let s = S.newSession(keys.map(card), T0);
  s.dishes.forEach((d, di) => d.ingredients.forEach((x) => { s = S.toggleProduct(s, di, x.key); }));
  for (let i = 0; i < keys.length; i++) s = S.productsNext(s);
  return s;
}

describe('бібліотека', () => {
  it('картка = рецепт + етап', () => {
    expect(lib).toHaveLength(19);
    expect(lib.filter((c) => c.recipeId === 'meatballs').map((c) => c.key)).toEqual(['meatballs/Тефтелі', 'meatballs/Макарони']);
  });
  it('кожен продукт кроку є серед інгредієнтів', () => {
    for (const c of lib) for (const st of c.steps) for (const it of st.items) expect(c.ingredients.map((x) => x.name), `${c.key}: ${it.name}`).toContain(it.name);
  });
  it('продукти кроку беруться з інгредієнтів за назвою', () => {
    const st = card('turkey-rice/').steps[1];
    expect(st.items.map((x) => [x.name, x.qty, x.icon])).toEqual([['Філе індички', '250 г', 'chicken'], ['Соєвий соус', '0,5 ст. л.', 'soy_sauce']]);
  });
  it('спеції й зелень — окремо', () => {
    const small = card('bulgur-bowl/').ingredients.filter((x) => x.small).map((x) => x.name);
    expect(small).toEqual(['Кмин', 'Паприка', 'Сіль', 'Кріп', 'Петрушка']);
    expect(card('shakshuka/').ingredients.find((x) => x.name === 'Перець солодкий').small).toBe(false);
  });
  it('неактивні рецепти не показуються, порядок за order', () => {
    const rows = seedRows();
    rows.recipes.find((r) => r.id === 'turkey-rice').active = 'false';
    rows.steps.reverse();
    const l = buildLibrary(rows);
    expect(l.find((c) => c.recipeId === 'turkey-rice')).toBeUndefined();
    expect(l.find((c) => c.key === 'syrnyky/').steps[0].text).toMatch(/^Змели/);
  });
  it('items розбираються', () => {
    expect(parseItems('Рис=100 г; Сіль ;')).toEqual([{ key: 'Рис', qty: '100 г' }, { key: 'Сіль', qty: '' }]);
  });
  it('дні тижня: по етапах, сьогоднішні — першими', () => {
    expect(parseDays('пн, ср')).toEqual([1, 3]);
    expect(parseDays("П'ятниця нд")).toEqual([0, 5]);
    expect(card('meatballs/Тефтелі').days).toEqual([0]);
    expect(card('meatballs/Макарони').days).toEqual([1]);
    const mon = new Date(2026, 10, 30);
    const secs = librarySections(lib, mon);
    expect(secs[0].items[0].key).toBe('shakshuka/');
    expect(secs[1].items[0].key).toBe('meatballs/Макарони');
    expect(usualLabel(mon)).toBe('Зазвичай у понеділок');
    const sun = librarySections(lib, new Date(2026, 10, 29));
    expect(sun.find((x) => x.id === 'lunchbox').items.slice(0, 3).map((c) => c.key)).toEqual(['salmon/', 'meatballs/Тефтелі', 'tuna-quinoa/Кіноа']);
  });
  it('у суботу «Вихідні» першою', () => {
    const cards = [{ category: 'weekend' }, { category: 'breakfast' }];
    expect(librarySections(cards, new Date(2026, 10, 28)).map((x) => x.id)).toEqual(['weekend', 'breakfast']);
    expect(librarySections(cards, new Date(2026, 11, 2)).map((x) => x.id)).toEqual(['breakfast', 'weekend']);
  });
});

describe('продукти', () => {
  it('наступна страва заблокована, поки не відмічено все', () => {
    let s = S.newSession([card('turkey-rice/'), card('syrnyky/')], T0);
    expect(S.isLocked(s, 1)).toBe(true);
    expect(S.productsNext(s)).toBe(s);
    s.dishes[0].ingredients.forEach((x) => { s = S.toggleProduct(s, 0, x.key); });
    expect(S.isLocked(s, 1)).toBe(false);
    s = S.productsNext(s);
    expect(s.cur).toBe(1);
    s.dishes[1].ingredients.forEach((x) => { s = S.toggleProduct(s, 1, x.key); });
    s = S.productsNext(s);
    expect(s.phase).toBe('cooking');
  });
});

describe('кроки й таймери', () => {
  it('wait: «Далі» лише після таймера; +1 хв і «Готово раніше»', () => {
    let s = cookingWith(['syrnyky/']);
    s = S.next(S.next(S.next(s, T0), T0), T0); // крок 4 — перший бік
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

  it('parallel: «Далі» одразу, таймер стартує сам', () => {
    let s = cookingWith(['turkey-rice/']);
    expect(S.nextState(s, T0).blocked).toBe(false);
    s = S.next(s, T0);
    expect(s.step[0]).toBe(1);
    expect(s.timers).toHaveLength(1);
    expect(s.timers[0]).toMatchObject({ label: 'Рис', endsAt: T0 + 1_800_000 });
  });

  it('останній крок заблокований, поки йде таймер цієї страви', () => {
    let s = cookingWith(['turkey-rice/']);
    s = S.next(s, T0); // рис пішов
    s = S.next(s, T0);
    for (let i = 2; i < 6; i++) { s = S.startTimer(s, T0); s = S.next(s, T0 + 400_000); }
    expect(s.step[0]).toBe(5);
    s = S.startTimer(s, T0 + 400_000);
    expect(S.nextState(s, T0 + 470_000)).toMatchObject({ blocked: true });
    expect(S.nextState(s, T0 + 470_000).label).toMatch(/^Чекаємо: рис/);
    s = S.next(s, T0 + 1_800_000);
    expect(s.phase).toBe('finish');
  });

  it('дві страви: завершена згортається, активна перемикається; фініш після останньої', () => {
    let s = cookingWith(['syrnyky/', 'crepes/']);
    s = S.activate(s, 1);
    s = S.next(s, T0);
    s = S.next(s, T0);
    expect(s.done).toEqual([false, true]);
    expect(s.active).toBe(0);
    expect(S.finishKind(s)).toBe('meal');
  });

  it('довге очікування підказує іншу страву', () => {
    let s = cookingWith(['lentil-soup/Заготовка', 'syrnyky/']);
    s = S.startTimer(s, T0); s = S.next(s, T0 + 240_000);
    s = S.startTimer(s, T0 + 240_000); s = S.next(s, T0 + 270_000);
    s = S.startTimer(s, T0 + 270_000);
    expect(S.waitHint(s, T0 + 280_000)).toBe(1);
    expect(S.finishKind(s)).toBe('prep');
  });

  it('перехід до кроку таймера і повернення', () => {
    let s = cookingWith(['turkey-rice/']);
    s = S.next(s, T0); s = S.next(s, T0);
    expect(s.step[0]).toBe(2);
    s = S.goTimer(s, s.timers[0].id);
    expect(s.step[0]).toBe(0);
    expect(s.resume[0]).toBe(2);
    s = S.resumeGo(s);
    expect(s.step[0]).toBe(2);
    expect(s.resume[0]).toBe(0);
  });

  it('смуга таймерів: завершений зникає, коли страва пішла далі', () => {
    let s = cookingWith(['syrnyky/']);
    s = S.next(S.next(S.next(s, T0), T0), T0);
    s = S.startTimer(s, T0);
    expect(S.barTimers(s, T0 + 200_000)).toHaveLength(1);
    s = S.next(s, T0 + 200_000);
    expect(S.barTimers(s, T0 + 200_000)).toHaveLength(0);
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
