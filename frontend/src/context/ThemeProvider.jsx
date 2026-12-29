import { useCallback, useEffect, useMemo, useState } from 'react';
import { ThemeContext, THEME_STORAGE_KEY } from './themeContext';

function readStoredPreference() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Si localStorage está bloqueado, degrada limpiamente a preferencia del sistema
  }
  return null;
}

function getSystemTheme() {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

function applyThemeToDocument(resolvedTheme, storedPreference) {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', resolvedTheme === 'dark');
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', storedPreference ?? 'light dark');
  }
}

export function ThemeProvider({ children }) {
  // null = sigue la preferencia del sistema hasta que la persona elija manualmente
  const [storedPreference, setStoredPreference] = useState(readStoredPreference);
  const [systemTheme, setSystemTheme] = useState(getSystemTheme);

  const theme = storedPreference ?? systemTheme;

  // Aplicar clase .dark y sincronizar <meta name="color-scheme">
  useEffect(() => {
    applyThemeToDocument(theme, storedPreference);
  }, [theme, storedPreference]);

  // Seguir cambios del sistema operativo en vivo mientras no haya elección manual
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event) => {
      setSystemTheme(event.matches ? 'dark' : 'light');
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    mq.addListener(handleChange);
    return () => mq.removeListener(handleChange);
  }, []);

  // Sincronizar cambios hechos desde otra pestaña
  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      if (event.newValue === 'dark' || event.newValue === 'light') {
        setStoredPreference(event.newValue);
      } else if (event.newValue === null) {
        setStoredPreference(null);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const persistManualTheme = useCallback((nextTheme) => {
    const normalized = nextTheme === 'dark' ? 'dark' : 'light';
    setStoredPreference(normalized);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
    } catch {
      // Ignorar si el almacenamiento está restringido; el tema igual queda aplicado en memoria
    }
  }, []);

  const toggleTheme = useCallback(() => {
    persistManualTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, persistManualTheme]);

  const value = useMemo(
    () => ({
      theme,
      isDark: theme === 'dark',
      toggleTheme,
      setTheme: persistManualTheme
    }),
    [theme, toggleTheme, persistManualTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
