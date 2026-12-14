import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type PortalThemeMode = 'system' | 'light' | 'dark';
export type PortalEffectiveTheme = 'light' | 'dark';

interface ThemeContextValue {
  themeMode: PortalThemeMode;
  effectiveTheme: PortalEffectiveTheme;
  setThemeMode: (mode: PortalThemeMode) => void;
}

const THEME_STORAGE_KEY = 'admin_portal_theme';

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const getSystemTheme = (): PortalEffectiveTheme => {
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

const readStoredTheme = (): PortalThemeMode => {
  if (typeof window === 'undefined') return 'system';
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
};

export const ThemeProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const [themeMode, setThemeModeState] = useState<PortalThemeMode>(() => readStoredTheme());
  const [systemTheme, setSystemTheme] = useState<PortalEffectiveTheme>(() => getSystemTheme());

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => setSystemTheme(media.matches ? 'dark' : 'light');
    handleChange();
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  const setThemeMode = (mode: PortalThemeMode) => {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    setThemeModeState(mode);
  };

  const effectiveTheme = themeMode === 'system' ? systemTheme : themeMode;

  useEffect(() => {
    document.documentElement.dataset.portalTheme = effectiveTheme;
  }, [effectiveTheme]);

  const value = useMemo(() => ({
    themeMode,
    effectiveTheme,
    setThemeMode,
  }), [effectiveTheme, themeMode]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const usePortalTheme = (): ThemeContextValue => {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('usePortalTheme must be used within a ThemeProvider');
  }
  return ctx;
};
