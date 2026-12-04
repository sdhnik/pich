import { GoogleButton } from './GoogleButton.jsx';

const BASE = import.meta.env.BASE_URL;

const Dish = ({ name, size, style }) => (
  <div class="float" style={{ ...style, width: `${size}px`, height: `${size}px` }}>
    <img src={`${BASE}icons/dishes/${name}.webp`} alt="" style={{ width: `${size * 0.8}px`, height: `${size * 0.8}px` }} />
  </div>
);

const Svg = ({ children }) => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#FF6A3D" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{children}</svg>
);

/** Перший запуск: ще немає ні таблиці, ні прикладів. Планшет: зображення ліворуч, текст і вхід праворуч. */
export function Start({ onSignIn, onDemo }) {
  return (
    <main class="screen start">
      <div class="start-art" aria-hidden="true">
        <div class="ring" />
        <div class="core"><img src={`${BASE}icons/icon-512.png`} alt="" /></div>
        <Dish name="shakshuka" size={112} style={{ left: '2%', top: '8%', transform: 'rotate(-8deg)' }} />
        <Dish name="lentil_soup" size={104} style={{ right: '2%', top: '4%', transform: 'rotate(7deg)' }} />
        <Dish name="salmon_sweet_potato" size={96} style={{ left: '5%', bottom: '6%', transform: 'rotate(6deg)' }} />
        <Dish name="oatmeal_bowl" size={104} style={{ right: '4%', bottom: '4%', transform: 'rotate(-6deg)' }} />
      </div>

      <div class="start-text">
        <h1 class="start-title">Піч</h1>
        <p class="start-sub">Готуйте за рецептом крок за кроком, не відволікаючись.</p>

        <div class="start-points">
          <div><span><Svg><path d="M9 5h10M9 12h10M9 19h10" /><path d="M4 5l1 1 2-2M4 12l1 1 2-2M4 19l1 1 2-2" /></Svg></span>Спершу всі продукти на стіл, за списком</div>
          <div><span><Svg><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2.5M9 2h6" /></Svg></span>Кроки з таймерами, до двох страв одночасно</div>
          <div><span><Svg><path d="M3 10.5 12 4l9 6.5V20H3z" /><path d="M9 20v-6h6v6" /></Svg></span>Чого не знайшлося вдома, Комора дізнається сама</div>
        </div>

        <div class="start-actions">
          <GoogleButton onSignIn={onSignIn} />
          <p class="start-note">Рецепти лежать у таблиці «Господа» на вашому Google Drive, разом із Коморою</p>
          <button class="btn ghost-start" onClick={onDemo}>Почати без входу</button>
        </div>
      </div>
    </main>
  );
}
