export type ThemeId = 'spring' | 'summer' | 'autumn' | 'winter' | 'night';

export const THEME_STORAGE_KEY = 'woodland:theme';
export const THEME_CHANGED_EVENT = 'woodland:theme-changed';

export const THEME_OPTIONS: Array<{ id: ThemeId; label: string; hint: string }> = [
  { id: 'spring', label: '春', hint: '春 · 新芽与浅草' },
  { id: 'summer', label: '夏', hint: '夏 · 浓荫与日光' },
  { id: 'autumn', label: '秋', hint: '秋 · 落叶与暖金' },
  { id: 'winter', label: '冬', hint: '冬 · 霜蓝与静雪' },
  { id: 'night', label: '夜', hint: '夜间 · 深林与灯火' },
];

export function readTheme(): ThemeId {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (THEME_OPTIONS.some((option) => option.id === saved)) return saved as ThemeId;
  } catch {
    /* storage can be unavailable in private mode */
  }
  return 'spring';
}

export function paintTheme(theme: ThemeId) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme === 'night' ? 'dark' : 'light';
}

export function applyTheme(theme: ThemeId) {
  paintTheme(theme);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* the theme is still applied for this page */
  }
  window.dispatchEvent(new CustomEvent(THEME_CHANGED_EVENT, { detail: theme }));
}

export function initTheme() {
  paintTheme(readTheme());
}
