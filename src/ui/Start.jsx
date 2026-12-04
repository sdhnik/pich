import { Logo } from './components.jsx';
import { GoogleButton } from './GoogleButton.jsx';

/** Перший запуск: ще немає ні таблиці, ні прикладів. */
export function Start({ onSignIn, onDemo }) {
  return (
    <div class="screen start">
      <main class="start-card">
        <Logo size={88} />
        <h1>Піч</h1>
        <p class="start-sub">Покрокове готування: продукти на стіл, кроки з таймерами, до двох страв одночасно.</p>
        <GoogleButton onSignIn={onSignIn} />
        <p class="muted">Рецепти лежать у таблиці «Господа» на вашому Google Drive, разом із Коморою. Якщо Комора на цьому планшеті вже ввійшла, Піч знайде таблицю сама.</p>
        <button class="btn soft wide-soft" onClick={onDemo}>Спробувати на прикладах</button>
      </main>
    </div>
  );
}
