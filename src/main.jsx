import { render } from 'preact';
import '@fontsource/onest/cyrillic-500.css';
import '@fontsource/onest/cyrillic-600.css';
import '@fontsource/onest/cyrillic-700.css';
import '@fontsource/onest/cyrillic-800.css';
import '@fontsource/onest/latin-500.css';
import '@fontsource/onest/latin-600.css';
import '@fontsource/onest/latin-700.css';
import '@fontsource/onest/latin-800.css';
import { App } from './ui/App.jsx';
import { requestPersistence } from './db.js';
import { unlockAudio } from './alarm.js';
import { initFullscreen } from './fullscreen.js';
import './styles.css';

requestPersistence();
window.addEventListener('pointerdown', unlockAudio, { capture: true });
initFullscreen();
render(<App />, document.getElementById('app'));
