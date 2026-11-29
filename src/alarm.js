// Звук таймера через Web Audio: повторюється, поки його не вимкнуть.
// Браузер дозволяє звук лише після дотику, тож AudioContext «розблоковуємо» першим тапом.

let ctx = null;
let loop = null;

export function unlockAudio() {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch { /* без звуку */ }
}

function beep(at, freq, len = 0.16) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = 'sine';
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(0.6, at + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g).connect(ctx.destination);
  o.start(at);
  o.stop(at + len + 0.02);
}

function ring() {
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume();
  const t = ctx.currentTime + 0.02;
  [0, 0.22, 0.44].forEach((d) => beep(t + d, 988));
  beep(t + 0.7, 1319, 0.3);
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* немає вібрації */ }
}

export function startAlarm() {
  if (loop) return;
  ring();
  loop = setInterval(ring, 2000);
}

export function stopAlarm() {
  clearInterval(loop);
  loop = null;
}

/** Короткий тестовий сигнал (кнопка в налаштуваннях). */
export function testBeep() {
  unlockAudio();
  ring();
}
