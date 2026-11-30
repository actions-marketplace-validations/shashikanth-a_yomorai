import { useCallback, useEffect, useState } from 'react';

export type Theme = 'night' | 'paper';
const KEY = 'yomorai.theme';
const listeners = new Set<(t: Theme) => void>();

export const currentTheme = (): Theme => (document.documentElement.dataset.theme === 'paper' ? 'paper' : 'night');

export function setTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // The choice still holds for this page.
  }
  for (const l of listeners) l(theme);
}

export function useTheme(): [Theme, () => void] {
  const [theme, set] = useState<Theme>(currentTheme);
  useEffect(() => {
    listeners.add(set);
    return () => void listeners.delete(set);
  }, []);
  const toggle = useCallback(() => setTheme(currentTheme() === 'night' ? 'paper' : 'night'), []);
  return [theme, toggle];
}
