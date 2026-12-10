import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Launched from the home screen: behave like a native app rather than a web page.
const standalone =
  matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
if (standalone) {
  document.documentElement.classList.add('standalone');
  // Safari ignores maximum-scale for pinch, so zooming the page would shift the whole app shell. In-app pinch
  // gestures (charts) are driven by touch events and are unaffected by cancelling Safari's gesture events.
  document.addEventListener('gesturestart', (e) => e.preventDefault());
}

// iOS pans the document to keep a focused field above the keyboard and can leave it offset once the keyboard
// closes, pushing the header off-screen. Snap back once focus has left every text field.
document.addEventListener('focusout', () => {
  setTimeout(() => {
    const el = document.activeElement as HTMLElement | null;
    const editing = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
    if (!editing && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);
  }, 100);
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
