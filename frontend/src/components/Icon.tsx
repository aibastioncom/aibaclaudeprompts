import React from 'react';
import { Image } from 'react-native';
import { palettes, theme } from '../theme';

// Inline SVG icon set. Zero external deps — encoded as base64 data URIs
// and rendered through <Image>. RN Web renders Image as a CSS
// background-image on a sized wrapper, so the SVG scales crisply at any
// size and the stroke color is baked in per render.
//
// All paths drawn against a 24x24 viewBox and normalized to the same
// stroke style so they read as a coherent family. Stroke icons use round
// caps/joins to read as friendly rather than technical at small sizes.
//
// Add a new icon: drop its path into the PATHS map below — keep stroke
// width consistent (default 2) so the family holds together.

export type IconName =
  | 'download'
  | 'spreadsheet'
  | 'csv'
  | 'check'
  | 'x'
  | 'refresh';

// Each entry is the inner SVG markup for a 24x24 viewBox. The outer
// <svg> tag is added by the encoder so the stroke attributes can be
// themed (color + strokeWidth) at render time without re-encoding.
const PATHS: Record<IconName, string> = {
  download:
    '<path d="M12 3v12" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<polyline points="7,10 12,15 17,10" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M5 19h14" stroke-linecap="round"/>',
  spreadsheet:
    '<rect x="4" y="3" width="16" height="18" rx="2" stroke-linejoin="round"/>' +
    '<path d="M4 8h16" stroke-linecap="round"/>' +
    '<path d="M10 3v18M16 3v18" stroke-linecap="round"/>',
  csv:
    '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" stroke-linejoin="round"/>' +
    '<path d="M14 3v6h6" stroke-linejoin="round"/>' +
    '<circle cx="9" cy="15" r="1" fill="currentColor" stroke="none"/>' +
    '<path d="M10 15l-1 3" stroke-linecap="round"/>' +
    '<path d="M15 14v4" stroke-linecap="round"/>',
  check: '<polyline points="5,12 10,17 19,7" stroke-linecap="round" stroke-linejoin="round"/>',
  x: '<path d="M6 6l12 12" stroke-linecap="round"/><path d="M18 6L6 18" stroke-linecap="round"/>',
  refresh:
    '<path d="M21 12a9 9 0 0 1-15 6.7L3 16" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<polyline points="3,21 3,16 8,16" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M3 12a9 9 0 0 1 15-6.7L21 8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<polyline points="21,3 21,8 16,8" stroke-linecap="round" stroke-linejoin="round"/>',
};

type Props = {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
};

// Base64-encode for use inside a data: URI. RN Web's Image accepts
// data: URIs but its CSS background-image URL-encoder chokes on some
// characters in raw SVG (notably `>` and `#`) — base64 sidesteps that
// entirely. Encoding is done at module load (one time per icon/color
// combo) so renders are pure URI lookups.
function toBase64(s: string): string {
  // globalThis.btoa is available in every browser and React Native (Hermes
  // + JSC both polyfill it). Encoding is ASCII-safe; SVG markup is too.
  if (typeof globalThis.btoa === 'function') return globalThis.btoa(s);
  return s;
}

// Resolve a theme color token (which is normally `var(--color-…)`) to a
// real hex string the SVG can embed. SVG <img>s are isolated documents
// that don't inherit the parent's CSS custom properties, so any var()
// reference inside the data URI would render as the literal text "var(...)"
// or fall back to black. Reads the computed value from :root at render
// time so light/dark switching still works. Web-only — native callers
// should pass an already-resolved hex.
function resolveColor(token: string): string {
  if (typeof token !== 'string') return String(token);
  if (!token.startsWith('var(')) return token; // already a hex
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    // Native: fall back to the dark palette. Light mode is web-only today.
    const fallback = palettes.dark as Record<string, string>;
    const m = /var\(--color-([a-z0-9-]+)\)/.exec(token);
    return m ? fallback[m[1]] || '#000' : '#000';
  }
  // Web: read the computed custom property from :root so we honor the
  // active palette, including future palette swaps.
  const name = /var\(--color-([a-z0-9-]+)\)/.exec(token)?.[1];
  if (!name) return token;
  const val = getComputedStyle(document.documentElement)
    .getPropertyValue(`--color-${name}`)
    .trim();
  return val || token;
}

export function Icon({
  name,
  size = 16,
  color = theme.colors.text,
  strokeWidth = 2,
}: Props) {
  // Resolve the theme CSS var to a real hex so the SVG embeds a real
  // color (not `var(--…)` — SVG inside <img> doesn't inherit CSS vars).
  const resolvedColor = resolveColor(color);
  const inner = PATHS[name];
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${resolvedColor}' stroke-width='${strokeWidth}'>` +
    inner +
    `</svg>`;
  const uri = `data:image/svg+xml;base64,${toBase64(svg)}`;

  return (
    <Image
      source={{ uri }}
      style={{ width: size, height: size }}
      accessibilityLabel={name}
    />
  );
}