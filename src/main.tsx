import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { installDiagLog } from './lib/diagLog';

// Settings > Diagnostics: record viewport and keyboard events from launch, so a report covers the moment it went wrong.
installDiagLog();

// Staging (the Amplify preview environment, where fix branches are tested before they ship) names itself
// differently, so its home-screen icon and pages can't be mistaken for the real app.
if (/^preview-[^.]*\.amplify\.app$/.test(location.hostname)) {
  document.title = 'Stonks β';
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', 'Stonks β');
  const tag = document.createElement('div');
  tag.textContent = 'STAGING';
  tag.setAttribute('aria-hidden', 'true');
  tag.style.cssText =
    'position:fixed;left:50%;top:calc(var(--safe-top) - 13px);transform:translateX(-50%);z-index:90;pointer-events:none;' +
    'font:700 9px/12px system-ui;letter-spacing:.08em;padding:0 6px;border-radius:4px;background:#f59e0b;color:#000';
  document.body.appendChild(tag);
}

// Launched from the home screen: behave like a native app rather than a web page.
const standalone =
  matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

// iOS terminates a backgrounded home-screen app freely and relaunches it at the start URL. Coming back soon after
// leaving should land where the user was, as a native app would (App.tsx records the page as it changes).
if (standalone && location.pathname === '/' && !location.search) {
  try {
    // Opt-in (Settings > Mobile & layout): iOS can't tell a swipe-closed app from one it closed in the background.
    const settings = JSON.parse(localStorage.getItem('sv-settings') ?? 'null') as { state?: { resumeLastPage?: boolean } } | null;
    if (!settings?.state?.resumeLastPage) throw 0;
    const last = JSON.parse(localStorage.getItem('sv-last-route') ?? 'null') as { path?: string; t?: number } | null;
    if (last?.path && last.path !== '/' && last.path.startsWith('/') && !last.path.startsWith('//') && Date.now() - (last.t ?? 0) < 30 * 60_000)
      history.replaceState(null, '', last.path);
  } catch {
    /* storage unavailable */
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (standalone) {
  document.documentElement.classList.add('standalone');
  // Safari ignores maximum-scale for pinch, so zooming the page would shift the whole app shell. In-app pinch
  // gestures (charts) are driven by touch events and are unaffected by cancelling Safari's gesture events.
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  if (isIOS) {
    document.documentElement.classList.add('standalone-ios');
    // WebKit bug 301994 (iOS 26.5+ / 27.x): in home-screen mode innerHeight, 100% and 100dvh come up about one
    // status-bar height short of the screen, leaving a dead band under the tab bar. Size the shell to the full
    // screen instead. screen.width/height are portrait values on iOS, so pick the one matching the orientation.
    const fitShell = () => {
      const landscape = matchMedia('(orientation: landscape)').matches;
      const screenH = landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
      document.documentElement.style.setProperty('--app-h', `${Math.max(innerHeight, screenH)}px`);
    };
    fitShell();
    addEventListener('resize', fitShell);
    addEventListener('orientationchange', () => setTimeout(fitShell, 300));
  }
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
