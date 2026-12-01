'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  resolveTheme,
  type ResolvedTheme,
  type ThemePreference,
} from './theme';

type ThemeContextValue = {
  /** What the user chose: light, dark or system. */
  theme: ThemePreference;
  /** What is actually applied after resolving `system`. */
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: ThemePreference) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * Three-mode appearance: light, dark, and system.
 * The pre-hydration boot script (layout) already applied the stored theme to
 * avoid a flash; this provider syncs React state with it and keeps following
 * OS changes while the preference is `system`.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference>('system');
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>('dark');

  useEffect(() => {
    let stored: ThemePreference = 'system';
    try {
      const raw = localStorage.getItem(THEME_STORAGE_KEY);
      if (raw === 'light' || raw === 'dark' || raw === 'system') stored = raw;
    } catch { /* ignore */ }
    const resolved = resolveTheme(stored);
    setThemeState(stored);
    setResolvedTheme(resolved);
  }, []);

  // While on `system`, live-follow OS changes.
  useEffect(() => {
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => {
      const resolved = resolveTheme('system');
      setResolvedTheme(resolved);
      applyTheme(resolved);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  const setTheme = useCallback((next: ThemePreference) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch { /* ignore */ }
    setThemeState(next);
    const resolved = resolveTheme(next);
    setResolvedTheme(resolved);
    applyTheme(resolved);
  }, []);

  const value = useMemo(() => ({ theme, resolvedTheme, setTheme }), [theme, resolvedTheme, setTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  // Safe fallback for surfaces rendered outside the provider (e.g. isolated
  // tests): still functional — reads the applied attribute and persists
  // through the same storage key.
  if (!ctx) {
    const fallback = useMemo<ThemeContextValue>(() => ({
      theme: 'system',
      resolvedTheme: typeof document !== 'undefined'
        ? (document.documentElement.getAttribute('data-theme') as ResolvedTheme) || 'dark'
        : 'dark',
      setTheme: (next) => {
        try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* ignore */ }
        if (typeof document !== 'undefined') applyTheme(resolveTheme(next));
      },
    }), []);
    return fallback;
  }
  return ctx;
}
