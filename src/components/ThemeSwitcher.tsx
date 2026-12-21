import { useEffect, useState } from 'react';
import { THEME_CHANGED_EVENT, THEME_OPTIONS, applyTheme, readTheme, type ThemeId } from '../theme';

export function ThemeSwitcher() {
  const [theme, setTheme] = useState<ThemeId>(() => readTheme());
  useEffect(() => {
    const sync = () => setTheme(readTheme());
    window.addEventListener(THEME_CHANGED_EVENT, sync);
    return () => window.removeEventListener(THEME_CHANGED_EVENT, sync);
  }, []);

  function choose(next: ThemeId) {
    setTheme(next);
    applyTheme(next);
  }

  return (
    <div className="theme-switcher" role="group" aria-label="四时主题">
      <span className="theme-switcher-label">四时</span>
      {THEME_OPTIONS.map((option) => (
        <button
          key={option.id}
          type="button"
          className={theme === option.id ? 'is-active' : ''}
          aria-pressed={theme === option.id}
          aria-label={`${option.label}季主题`}
          title={option.hint}
          onClick={() => choose(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
