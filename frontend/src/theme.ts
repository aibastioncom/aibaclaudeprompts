import { createContext } from 'react';

// Color tokens resolve to CSS variables at render time so a single
// document-root mutation switches the whole UI between dark / light
// without re-creating StyleSheets. RN Web passes `var(--name)` strings
// through to inline styles; the browser does the substitution.

export const theme = {
  colors: {
    bg:           'var(--color-bg)',
    nav:          'var(--color-nav)',
    panel:        'var(--color-panel)',
    panelAlt:     'var(--color-panel-alt)',
    panelHover:   'var(--color-panel-hover)',
    panelPress:   'var(--color-panel-press)',
    border:       'var(--color-border)',
    text:         'var(--color-text)',
    textDim:      'var(--color-text-dim)',
    accent:       'var(--color-accent)',
    accentText:   'var(--color-accent-text)',
    onAccent:     'var(--color-on-accent)',
    accentHover:  'var(--color-accent-hover)',
    accentPress:  'var(--color-accent-press)',
    accentDim:    'var(--color-accent-dim)',
    accentDimHover: 'var(--color-accent-dim-hover)',
    accentDimPress: 'var(--color-accent-dim-press)',
    success:      'var(--color-success)',
    warning:      'var(--color-warning)',
    warningBg:    'var(--color-warning-bg)',
    danger:       'var(--color-danger)',
    onDanger:     'var(--color-on-danger)',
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

const DEFAULT_THEME: ThemeMode = 'dark';
// SVG images can't inherit root CSS variables; their colors follow React state.
export const ThemeModeContext = createContext<ThemeMode>(DEFAULT_THEME);

type Palette = Record<keyof typeof theme.colors, string>;

// Aibastion brand surfaces, cyan ramp and accent washes. Amber is reserved
// for pricing in the design system, so app warnings use muted cyan instead.
const DARK: Palette = {
  bg: '#020b19',
  nav: 'rgba(3, 16, 32, 0.78)',
  panel: 'rgba(11, 39, 64, 0.7)',
  panelAlt: '#061b32',
  panelHover: '#0a3357',
  panelPress: '#07203b',
  border: 'rgba(40, 100, 134, 0.6)',
  text: '#f4f9ff',
  textDim: '#aebdce',
  accent: '#45dcff',
  accentText: '#45dcff',
  onAccent: '#020b19',
  accentHover: '#6fe6ff',
  accentPress: '#06b6d4',
  accentDim: 'rgba(69, 220, 255, 0.08)',
  accentDimHover: 'rgba(69, 220, 255, 0.16)',
  accentDimPress: 'rgba(69, 220, 255, 0.12)',
  success: '#4ade80',
  warning: '#84c8e1',
  warningBg: 'rgba(132, 200, 225, 0.10)',
  danger: '#f87171',
  onDanger: '#020b19',
  dangerHover: '#fca5a5',
  dangerPress: '#ef4444',
  inputBg: '#031327',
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
  bg: '#f4f9ff',
  nav: 'rgba(244, 249, 255, 0.85)',
  panel: 'rgba(255, 255, 255, 0.85)',
  panelAlt: '#e6f0fa',
  panelHover: '#d5e7f5',
  panelPress: '#c5e8f7',
  border: 'rgba(15, 23, 42, 0.12)',
  text: '#0f172a',
  textDim: '#475569',
  accent: '#0891b2',
  // The darker cyan keeps small text readable even on accent washes.
  accentText: '#155e75',
  onAccent: '#020b19',
  accentHover: '#06b6d4',
  accentPress: '#0891b2',
  accentDim: 'rgba(8, 145, 178, 0.10)',
  accentDimHover: 'rgba(8, 145, 178, 0.16)',
  accentDimPress: 'rgba(8, 145, 178, 0.20)',
  success: '#15803d',
  warning: '#164e63',
  warningBg: 'rgba(8, 145, 178, 0.10)',
  danger: '#b91c1c',
  onDanger: '#ffffff',
  dangerHover: '#dc2626',
  dangerPress: '#991b1b',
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

const palettes: Record<ThemeMode, Palette> = { dark: DARK, light: LIGHT };
const colorKeys = Object.keys(theme.colors) as (keyof Palette)[];
const tokenKeys = new Map<string, keyof Palette>(colorKeys.map((key) => [theme.colors[key], key]));

export function resolveThemeColor(color: string, mode: ThemeMode): string {
  const key = tokenKeys.get(color);
  return key ? palettes[mode][key] : color;
}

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
  root.style.backgroundColor = p.bg;
  // Hint native form controls / scrollbars to follow the theme.
  root.style.colorScheme = mode;
}

// Keep the same key so existing explicit choices survive the new default.
const THEME_STORAGE_KEY = 'aibaclaudeprompts:themeMode';

export function loadThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return DEFAULT_THEME;
  try {
    const stored = window.localStorage?.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') return stored;
  } catch {
    // localStorage can throw in some sandboxed contexts; fall
    // through to the default rather than breaking startup.
  }
  return DEFAULT_THEME;
}

export function saveThemeMode(mode: ThemeMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage?.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Same swallowing rationale as loadThemeMode — a storage
    // failure shouldn't break the toggle UX.
  }
}
