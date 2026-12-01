import { useCallback, useEffect, useState } from 'react';

export const THEME_KEY = 'smartxsense_theme';
export const THEMES = ['dark', 'light'];
const DEFAULT_THEME = 'dark';

export function readStoredTheme() {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    return THEMES.includes(stored) ? stored : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME; // storage blocked (private mode, etc.)
  }
}

export function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
}

/** Light/dark theme with the choice remembered in localStorage. */
export default function useTheme() {
  const [theme, setTheme] = useState(() => {
    const initial = readStoredTheme();
    applyTheme(initial);
    return initial;
  });

  useEffect(() => {
    applyTheme(theme);
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* ignore: the theme still applies for this session */
    }
  }, [theme]);

  const toggleTheme = useCallback(
    () => setTheme((current) => (current === 'dark' ? 'light' : 'dark')),
    [],
  );

  return { theme, setTheme, toggleTheme };
}
