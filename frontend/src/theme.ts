// Color tokens resolve to CSS variables at render time so a single
// document-root mutation switches the whole UI between dark / light
// without re-creating StyleSheets. RN Web passes `var(--name)` strings
// through to inline styles; the browser does the substitution.

export const theme = {
  colors: {
    bg:           'var(--color-bg)',
    panel:        'var(--color-panel)',
    panelAlt:     'var(--color-panel-alt)',
    panelHover:   'var(--color-panel-hover)',
    panelPress:   'var(--color-panel-press)',
    border:       'var(--color-border)',
    text:         'var(--color-text)',
    textDim:      'var(--color-text-dim)',
    accent:       'var(--color-accent)',
    accentHover:  'var(--color-accent-hover)',
    accentPress:  'var(--color-accent-press)',
    accentDim:    'var(--color-accent-dim)',
    accentDimHover: 'var(--color-accent-dim-hover)',
    accentDimPress: 'var(--color-accent-dim-press)',
    success:      'var(--color-success)',
    warning:      'var(--color-warning)',
    danger:       'var(--color-danger)',
    dangerHover:  'var(--color-danger-hover)',
    dangerPress:  'var(--color-danger-press)',
    inputBg:      'var(--color-input-bg)',
    bannerBg:     'var(--color-banner-bg)',
    bannerText:   'var(--color-banner-text)',
    bannerCodeBg: 'var(--color-banner-code-bg)',
    // Format-branded accents for the export buttons. Excel = Microsoft's
    // green (the X glyph's color, near-universally recognized), CSV = a
    // neutral blue (no formal brand, but distinguishes from "spreadsheet"
    // without competing with the primary accent). Used as border + icon
    // color only; button backgrounds stay on theme.colors.* so light/dark
    // modes both render predictably.
    excel:        'var(--color-excel)',
    excelDim:     'var(--color-excel-dim)',
    csv:          'var(--color-csv)',
    csvDim:       'var(--color-csv-dim)',
  },
  spacing: {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 24,
    xxl: 32,
  },
  radius: {
    sm: 6,
    md: 10,
    lg: 14,
  },
  font: {
    mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
} as const;

export type ThemeMode = 'dark' | 'light';

type Palette = Record<keyof typeof theme.colors, string>;

const DARK: Palette = {
  bg: '#0e1116',
  panel: '#161b22',
  panelAlt: '#1c232c',
  panelHover: '#252c36',
  panelPress: '#1a2029',
  border: '#2a313c',
  text: '#e6edf3',
  textDim: '#8b949e',
  accent: '#7c5cff',
  accentHover: '#9275ff',
  accentPress: '#6446ff',
  accentDim: '#2a2255',
  accentDimHover: '#372e6e',
  accentDimPress: '#1f1942',
  success: '#3fb950',
  warning: '#d29922',
  danger: '#f85149',
  dangerHover: '#ff6b62',
  dangerPress: '#cf3a32',
  inputBg: '#0b0f14',
  bannerBg: '#3a1d1d',
  bannerText: '#fbbcbc',
  bannerCodeBg: '#1a0d0d',
  // Excel's brand-green and a dim version for hover/press states. The dim
  // variant is the same hue but desaturated so the button never strobes
  // between bright green and pure white on hover.
  excel: '#1d6f42',
  excelDim: '#1a5c38',
  csv: '#2563eb',
  csvDim: '#1d4ed8',
};

const LIGHT: Palette = {
  bg: '#ffffff',
  panel: '#f6f8fa',
  panelAlt: '#eaeef2',
  panelHover: '#dfe3e8',
  panelPress: '#d0d7de',
  border: '#d0d7de',
  text: '#1f2328',
  textDim: '#656d76',
  accent: '#7c5cff',
  accentHover: '#9275ff',
  accentPress: '#6446ff',
  accentDim: '#e7e1ff',
  accentDimHover: '#d8ceff',
  accentDimPress: '#c7b8ff',
  success: '#1f883d',
  warning: '#9a6700',
  danger: '#cf222e',
  dangerHover: '#e5534b',
  dangerPress: '#a40e26',
  inputBg: '#ffffff',
  bannerBg: '#ffebe9',
  bannerText: '#82071e',
  bannerCodeBg: '#ffd8d3',
  // Slightly darker variants for the light theme so the colored border +
  // icon read crisply against the white panel without going neon.
  excel: '#1a5c38',
  excelDim: '#14472a',
  csv: '#1d4ed8',
  csvDim: '#1e40af',
};

export const palettes: Record<ThemeMode, Palette> = { dark: DARK, light: LIGHT };

function cssVarName(key: string): string {
  return '--color-' + key.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
}

export function applyTheme(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const p = palettes[mode];
  const root = document.documentElement;
  for (const [k, v] of Object.entries(p)) {
    root.style.setProperty(cssVarName(k), v);
  }
  // Hint native form controls / scrollbars to follow the theme.
  (root.style as any).colorScheme = mode;
}

// Theme persistence key. Kept short and namespaced under the
// app's own key so a future tenanting concern (e.g. multiple
// backends on the same domain) doesn't conflict.
const THEME_STORAGE_KEY = 'aibaclaudeprompts:themeMode';

export function loadThemeMode(): ThemeMode {
  // Default to LIGHT — the main page (web UI) defaults to light
  // per user spec (overrides the original dark default). The
  // choice persists in localStorage; the toggle in the top-right
  // header switches to dark. Web-only; falls back to 'light' when
  // localStorage isn't available (SSR, privacy-mode).
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return 'light';
  }
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') return stored;
  } catch {
    // localStorage can throw in some sandboxed contexts; fall
    // through to the default rather than breaking startup.
  }
  return 'light';
}

export function saveThemeMode(mode: ThemeMode): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Same swallowing rationale as loadThemeMode — a storage
    // failure shouldn't break the toggle UX.
  }
}
