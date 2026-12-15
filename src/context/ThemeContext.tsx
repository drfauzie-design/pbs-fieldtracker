import React, { createContext, useContext, useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export type Theme = 'light' | 'dark';

interface ThemeContextValue {
  theme: Theme;
  isDark: boolean;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const THEME_STORAGE_KEY = 'pbs_field_tracker_theme';

function getStoredTheme(): Theme | null {
  try {
    if (typeof window === 'undefined') return null;
    const item = localStorage.getItem(THEME_STORAGE_KEY);
    if (item === 'light' || item === 'dark') return item;
  } catch {
    // Fallback if localStorage access is restricted (e.g. strict sandboxing)
  }
  return null;
}

function getSystemTheme(): Theme {
  try {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
  } catch {
    // Ignore media query evaluation errors
  }
  return 'light';
}

function applyThemeToDocument(theme: Theme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const isDark = theme === 'dark';

  root.classList.toggle('dark', isDark);
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;

  // Update mobile status bar & theme-color meta tag
  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.setAttribute('content', isDark ? '#0b0f19' : '#EA580C');
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<Theme>(() => {
    const stored = getStoredTheme();
    if (stored) return stored;
    return getSystemTheme();
  });

  const setTheme = (nextTheme: Theme) => {
    setThemeState(nextTheme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      // Ignore storage errors
    }
    applyThemeToDocument(nextTheme);
  };

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  // Sync to DOM on initial render and listen to OS preference changes if no manual preference stored
  useEffect(() => {
    applyThemeToDocument(theme);

    try {
      if (typeof window === 'undefined' || !window.matchMedia) return;
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handleSystemChange = (e: MediaQueryListEvent) => {
        const stored = getStoredTheme();
        // Only adapt to OS change if user hasn't chosen manually
        if (!stored) {
          const next = e.matches ? 'dark' : 'light';
          setThemeState(next);
          applyThemeToDocument(next);
        }
      };

      mediaQuery.addEventListener('change', handleSystemChange);
      return () => mediaQuery.removeEventListener('change', handleSystemChange);
    } catch {
      // Ignore listener errors
    }
  }, [theme]);

  const value: ThemeContextValue = {
    theme,
    isDark: theme === 'dark',
    toggleTheme,
    setTheme,
  };

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}

interface ThemeToggleButtonProps {
  showLabel?: boolean;
  className?: string;
  size?: 'sm' | 'md';
}

export const ThemeToggleButton: React.FC<ThemeToggleButtonProps> = ({
  showLabel = false,
  className = '',
  size = 'md',
}) => {
  const { isDark, toggleTheme } = useTheme();

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Ganti ke Mode Terang' : 'Ganti ke Mode Malam'}
      title={isDark ? 'Mode Terang (Klik untuk ubah)' : 'Mode Malam (Klik untuk ubah)'}
      className={`relative inline-flex items-center justify-center gap-1.5 rounded-lg border font-bold transition select-none shrink-0 ${
        size === 'sm'
          ? 'min-h-[34px] px-2.5 py-1 text-xs'
          : 'min-h-[36px] sm:min-h-[40px] px-2.5 sm:px-3 py-1.5 text-xs'
      } ${
        isDark
          ? 'border-slate-700 bg-slate-800 text-amber-300 hover:bg-slate-700 hover:text-amber-200 hover:border-slate-600 shadow-xs'
          : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-200 hover:text-slate-950 shadow-xs'
      } ${className}`}
    >
      {isDark ? (
        <Sun className="h-4 w-4 text-amber-400 transition-transform duration-300 rotate-0 hover:rotate-90 shrink-0" />
      ) : (
        <Moon className="h-4 w-4 text-slate-700 transition-transform duration-300 shrink-0" />
      )}
      {showLabel && (
        <span className="whitespace-nowrap font-bold">
          {isDark ? 'Mode Terang' : 'Mode Malam'}
        </span>
      )}
    </button>
  );
};
