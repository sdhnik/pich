// На весь екран у звичайній вкладці Chrome: браузер дозволяє це лише після дотику,
// тож вмикаємо на першому тапі й після кожного повернення у вкладку (Android виходить з повноекранного режиму).
// Лише на сенсорних екранах і не у встановленому застосунку; вимикається у вікні синхронізації.

const KEY = 'recipes.fullscreen';

export const fullscreenWanted = () => {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
};

export function setFullscreenWanted(on) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* приватний режим */ }
  if (on) enter();
  else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}

const supported = () => !!document.documentElement.requestFullscreen;
const standalone = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
const touch = () => matchMedia('(pointer: coarse)').matches;

function enter() {
  if (!supported() || document.fullscreenElement || standalone()) return;
  document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
}

export function initFullscreen() {
  if (!supported() || !touch()) return;
  window.addEventListener('pointerup', () => { if (fullscreenWanted()) enter(); }, { capture: true });
}
