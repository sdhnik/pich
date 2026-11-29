// Екран не гасне, поки йде готування. Після повернення у вкладку замок треба взяти знову.

let lock = null;
let wanted = false;

async function acquire() {
  try {
    if (wanted && 'wakeLock' in navigator && document.visibilityState === 'visible' && !lock) {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; });
    }
  } catch { lock = null; }
}

document.addEventListener('visibilitychange', acquire);

export function keepAwake(on) {
  wanted = on;
  if (on) acquire();
  else if (lock) { lock.release().catch(() => {}); lock = null; }
}
