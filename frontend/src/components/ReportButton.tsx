import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';
import { Icon } from './Icon';
import { ToastKind } from './Toast';
import { api } from '../api';

// One-click "Generate report" button for a single session. Renders
// an inline teal-bordered button that POSTs to
// /sessions/{id}/report, downloads the resulting PDF via the
// fetch+blob pattern, and fires the success toast with filename +
// size. Used by:
//   - The Sessions-screen row button (per-session quick action)
//   - The Session-Detail screen header (top-right of the cover card)
//
// Kept separate from the full ReportConfigModal (Projects screen)
// because the single-session use-case doesn't need the project /
// date-range / sections UI — the user already knows they want
// "this session as a PDF" before they click.

type Props = {
  sessionId: string;
  size?: 'sm' | 'md';
  // Optional label override. Default is the icon + "PDF" so the
  // affordance reads as "get a PDF of this session" without a
  // long label. Pass "Generate report" for a fuller label.
  label?: string;
  // Optional callback fired after a successful download so the
  // parent can render its own "last report" line / badge.
  onDownloaded?: (info: { filename: string; bytes: number; when: number }) => void;
  notify: (kind: ToastKind, text: string) => void;
};

export function ReportButton({
  sessionId,
  size = 'sm',
  label = 'PDF',
  onDownloaded,
  notify,
}: Props) {
  const [busy, setBusy] = useState(false);
  const handlePress = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const url = api.reportSessionUrl(sessionId);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sections: {} }),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`${res.status} ${res.statusText}: ${detail}`);
      }
      const blob = await res.blob();
      // Same Content-Disposition parse + UTC fallback filename the
      // existing ExportButton uses. The fallback shape mirrors the
      // backend's `_report_filename` so a CORS-stripped proxy still
      // produces a recognizable filename rather than something
      // generic.
      const disp =
        res.headers.get('Content-Disposition') ||
        res.headers.get('content-disposition') ||
        '';
      const m = /filename="?([^"]+)"?/.exec(disp);
      const filename =
        m?.[1] ||
        (() => {
          const d = new Date();
          const pad = (n: number) => String(n).padStart(2, '0');
          const stamp =
            `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
            `_${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
          return `aibastion_report_${stamp}.pdf`;
        })();
      if (typeof window === 'undefined') {
        throw new Error('PDF download is web-only');
      }
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      // Revoke on the next tick — synchronous revoke cancels some
      // browsers' save dialogs.
      setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
      const info = { filename, bytes: blob.size, when: Date.now() };
      onDownloaded?.(info);
      notify(
        'success',
        `Report downloaded: ${filename} (${formatBytes(blob.size)})`,
      );
    } catch (e) {
      notify('error', `Report failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Pressable
      onPress={handlePress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel="Generate report PDF for this session"
      accessibilityHint="Download a comprehensive PDF of this session"
      style={({ hovered, pressed }: any) => [
        styles.btn,
        size === 'md' && styles.btnMd,
        hovered && styles.btnHover,
        pressed && styles.btnPress,
        busy && styles.btnBusy,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={theme.colors.accent} style={styles.spinner} />
      ) : (
        <Icon name="report" size={size === 'md' ? 16 : 14} color={theme.colors.accent} />
      )}
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: theme.colors.accent,
    borderRadius: theme.radius.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    backgroundColor: 'transparent',
  } as any,
  btnMd: {
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm + 2,
  },
  btnHover: { backgroundColor: theme.colors.accentDim },
  btnPress: { transform: [{ scale: 0.98 }] } as any,
  btnBusy: { opacity: 0.65 },
  spinner: { marginRight: 2 },
  label: {
    color: theme.colors.accentText,
    fontSize: 12,
    fontWeight: '600',
  },
});
