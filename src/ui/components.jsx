import { useRef } from 'preact/hooks';
import { dishIconUrl, itemIconUrl } from '../core/recipes.js';

/**
 * Тап і довгий тап (~0,55 с) на одній кнопці. Після довгого тапу звичайний click ігнорується.
 * Повертає пропси для <button>.
 */
export function useLongPress(onLong, onTap, ms = 550) {
  const t = useRef(null);
  const fired = useRef(false);
  const start = useRef(null);
  const cancel = () => { clearTimeout(t.current); t.current = null; };
  return {
    onPointerDown: (e) => {
      fired.current = false;
      start.current = [e.clientX, e.clientY];
      cancel();
      t.current = setTimeout(() => { fired.current = true; t.current = null; navigator.vibrate?.(30); onLong(); }, ms);
    },
    onPointerMove: (e) => {
      // прокрутка пальцем — не довгий тап
      if (t.current && start.current && Math.hypot(e.clientX - start.current[0], e.clientY - start.current[1]) > 12) cancel();
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e) => e.preventDefault(),
    onClick: () => { if (fired.current) { fired.current = false; return; } onTap(); },
  };
}

const P = {
  close: <path d="M6 6l12 12M18 6L6 18" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  back: <path d="M19 12H5M11 6l-6 6 6 6" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  clock: <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M10 2h4" /></>,
  bulb: <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" />,
  mute: <path d="M11 5L6 9H3v6h3l5 4zM17 9l4 6M21 9l-4 6" />,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  cloud: <path d="M7 18.5h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.1 4.75 4.75 0 0 0 7 18.5z" />,
  cloudOk: <><path d="M7 18.5h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.1 4.75 4.75 0 0 0 7 18.5z" /><path d="M9.5 13.6l2 2 3.8-3.9" /></>,
  cloudErr: <><path d="M7 18.5h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.1 4.75 4.75 0 0 0 7 18.5z" /><path d="M12 10.5v3.5M12 16.4v.1" /></>,
  refresh: <path d="M20 12a8 8 0 0 1-14.3 4.9M4 12a8 8 0 0 1 14.3-4.9M18 3v4h-4M6 21v-4h4" />,
  bookmark: <path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z" />,
  warn: <><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.1" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  swap: <path d="M4 7h13l-3-3M20 17H7l3 3" />,
  home: <path d="M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5" />,
  chevron: <path d="M6 9l6 6 6-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
};

export function Ico({ name, size = 22, color = 'currentColor', width = 2.4 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} stroke-width={width} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {P[name]}
    </svg>
  );
}

/** Кругла іконка страви. */
export function Dish({ dish, size = 48, img = Math.round(size * 0.7), class: cls = '' }) {
  return (
    <span class={`ico-round ${cls}`} style={{ width: size, height: size }}>
      <img src={dishIconUrl(dish.icon, dish.name)} alt="" style={{ width: img, height: img }} />
    </span>
  );
}

export function Item({ icon, size = 44, img = Math.round(size * 0.72), class: cls = '' }) {
  return (
    <span class={`ico-round ${cls}`} style={{ width: size, height: size }}>
      <img src={itemIconUrl(icon)} alt="" style={{ width: img, height: img }} />
    </span>
  );
}

export function Logo({ size = 52 }) {
  return (
    <svg role="img" aria-label="Піч" width={size} height={size} viewBox="0 0 64 64">
      <defs><linearGradient id="lg" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#E4EFEA" /><stop offset="0.45" stop-color="#EEF2E8" /><stop offset="1" stop-color="#F7F1E3" /></linearGradient></defs>
      <rect width="64" height="64" rx="15" fill="url(#lg)" />
      <path d="M24 17c-2 2.5 2 4.5 0 7M32 15c-2 2.5 2 4.5 0 7M40 17c-2 2.5 2 4.5 0 7" fill="none" stroke="#B9C7BF" stroke-width="2.4" stroke-linecap="round" />
      <rect x="11" y="35" width="7" height="5" rx="2.5" fill="#E0532A" />
      <rect x="46" y="35" width="7" height="5" rx="2.5" fill="#E0532A" />
      <path d="M15 33h34v14a7 7 0 0 1-7 7H22a7 7 0 0 1-7-7z" fill="#FFFFFF" />
      <path d="M15 40h34v7a7 7 0 0 1-7 7H22a7 7 0 0 1-7-7z" fill="#F4BE55" />
      <circle cx="24" cy="46" r="1.3" fill="#D99A2B" /><circle cx="31" cy="49" r="1.3" fill="#D99A2B" /><circle cx="39" cy="45" r="1.3" fill="#D99A2B" />
      <rect x="12" y="27" width="40" height="7" rx="3.5" fill="#FF6A3D" />
      <rect x="28.5" y="23.5" width="7" height="4.5" rx="2" fill="#E0532A" />
    </svg>
  );
}

export function Dialog({ title, children, width = 520, labelId = 'dlg-h' }) {
  return (
    <div class="scrim">
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby={labelId} style={{ width }}>
        {title && <h2 id={labelId}>{title}</h2>}
        {children}
      </div>
    </div>
  );
}

export function ExitDialog({ text, onStay, onExit }) {
  return (
    <Dialog title="Вийти з готування?" labelId="exit-h">
      <p class="dialog-text">{text}</p>
      <div class="dialog-row">
        <button class="btn accent" onClick={onStay}>Залишитися</button>
        <button class="btn soft" onClick={onExit}>Вийти</button>
      </div>
    </Dialog>
  );
}

/** Плашка про оновлення й сумісність (PK-04). Дія — лише з дотику. */
export function Notice({ notice, onAction }) {
  if (!notice) return null;
  return (
    <div class="compat-notice" role="status">
      <span><b>{notice.text}</b><small>{notice.small}</small></span>
      {notice.action && <button class="btn accent small" onClick={onAction}>{notice.button}</button>}
    </div>
  );
}

export function AlarmBanner({ title, icon, onOpen, onMute }) {
  return (
    <>
      <div class="alarm-frame" aria-hidden="true" />
      <div class="alarm" role="alert">
        <Dish dish={icon} size={52} img={36} class="white" />
        <span class="alarm-text">
          <b>{title}</b>
          <small>Сигнал повторюватиметься, поки не тапнеш</small>
        </span>
        <button class="alarm-open" onClick={onOpen}>Відкрити крок</button>
        <button class="alarm-mute" onClick={onMute} aria-label="Вимкнути сигнал"><Ico name="mute" color="#FFFFFF" width={2.2} size={24} /></button>
      </div>
    </>
  );
}
