import { useSyncExternalStore, type MouseEvent } from 'react';

const key = 'workspace.theme';
const isDark = () => document.documentElement.dataset.theme === 'dark';
const serverSnapshot = () => false;

function subscribe(notify: () => void) {
  window.addEventListener('workspace-theme-change', notify);
  return () => window.removeEventListener('workspace-theme-change', notify);
}

export function useDarkTheme() {
  return useSyncExternalStore(subscribe, isDark, serverSnapshot);
}

function applyTheme() {
  const theme = isDark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(key, theme); } catch { /* Keep the in-page choice when storage is blocked. */ }
  window.dispatchEvent(new Event('workspace-theme-change'));
}

let activeTransition: ViewTransition | undefined;

export function toggleTheme(event: MouseEvent<HTMLButtonElement>) {
  if (!document.startViewTransition || !window.CSS?.registerProperty ||
      !CSS.supports('mask-image', 'radial-gradient(black, transparent)') ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    applyTheme();
    return;
  }

  activeTransition?.skipTransition();
  const root = document.documentElement;
  const rect = event.currentTarget.getBoundingClientRect();
  root.style.setProperty('--theme-origin', `${rect.left + rect.width / 2}px ${rect.top + rect.height / 2}px`);
  root.dataset.themeTransition = '';
  const transition = document.startViewTransition(applyTheme);
  activeTransition = transition;
  const cleanup = () => {
    if (activeTransition !== transition) return;
    activeTransition = undefined;
    delete root.dataset.themeTransition;
    root.style.removeProperty('--theme-origin');
  };
  transition.finished.then(cleanup, cleanup);
}
