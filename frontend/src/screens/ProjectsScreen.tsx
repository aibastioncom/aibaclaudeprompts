import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { theme } from '../theme';
import { Card } from '../components/Card';
import { Icon, type IconName } from '../components/Icon';
import { ReportConfigModal } from '../components/ReportConfigModal';
import { ToastKind } from '../components/Toast';
import { api, Project } from '../api';

type Props = {
  onPick: (project: Project) => void;
  onStats: (project: Project) => void;
  notify: (kind: ToastKind, text: string) => void;
};

// Per-format export metadata. Tracked in component state so the UI can
// show "last export: 1.2 KB, 2 min ago" without re-hitting the backend.
type ExportFormat = 'xlsx' | 'csv';
type ExportStatus = 'idle' | 'downloading' | 'done' | 'error';
type ExportState = {
  status: ExportStatus;
  filename: string | null;
  bytes: number | null;
  when: number | null;
};

function emptyExportState(): ExportState {
  return { status: 'idle', filename: null, bytes: null, when: null };
}

function formatBytes(n: number | null): string {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function timeAgo(ts: number | null): string {
  if (ts == null) return '';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function ProjectsScreen({ onPick, onStats, notify }: Props) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [exports, setExports] = useState<Record<ExportFormat, ExportState>>({
    xlsx: emptyExportState(),
    csv: emptyExportState(),
  });
  // "Generate report" modal — opens from the header button, closes on
  // success or dismiss. Lives on ProjectsScreen (not the modal) so the
  // "last report" metadata line can share the same tick-driven
  // relative-time render path as the existing Excel/CSV buttons.
  const [reportOpen, setReportOpen] = useState(false);
  const [lastReport, setLastReport] = useState<ExportState>(emptyExportState());
  const [tick, setTick] = useState(0);

  useEffect(() => {
    api
      .projects()
      .then(setProjects)
      .catch((e) => setError(String(e)));
  }, []);

  // Lightweight ticker so the "last export: 12s ago" relative time stays
  // current without each ExportButton owning its own setInterval. 15s is
  // fine granularity — humans don't notice <15s drift on a passive label.
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 15000);
    return () => clearInterval(id);
  }, []);

  const filtered = useMemo(() => {
    if (!projects) return [];
    const f = filter.trim().toLowerCase();
    if (!f) return projects;
    return projects.filter((p) => p.name.toLowerCase().includes(f));
  }, [projects, filter]);

  // Roll up totals from the same /projects payload the list is rendered
  // from. Mirrors the per-project rollup in the backend (segment-summed
  // across all cost/usage sidecars per session) so the aggregate equals the
  // simple sum of each row's spend. API cost and subscription notional cost
  // are summed together — never shown as one-or-the-other — since a project
  // can have sessions captured under both. Reflects the active filter so
  // the bar always answers "what am I currently looking at".
  const totals = useMemo(() => {
    let totalSpend = 0;
    let hasAnySpend = false;
    let totalSessions = 0;
    const source = filtered.length > 0 || !projects ? filtered : projects;
    for (const p of source) {
      if (p.cost != null) {
        totalSpend += p.cost;
        hasAnySpend = true;
      }
      if (p.usage_cost != null) {
        totalSpend += p.usage_cost;
        hasAnySpend = true;
      }
      totalSessions += p.session_count ?? 0;
    }
    return {
      totalSpend: hasAnySpend ? totalSpend : null,
      totalSessions,
      projectCount: source.length,
    };
  }, [filtered, projects]);

  return (
    <View style={styles.wrap}>
      <Card
        title="Claude projects"
        subtitle="Pick a project to see its sessions"
        style={styles.card}
        bodyStyle={styles.cardBody}
        right={
          <View style={styles.headerActions}>
            <View style={styles.searchWrap}>
              <TextInput
                value={filter}
                onChangeText={setFilter}
                placeholder="Filter projects…"
                placeholderTextColor={theme.colors.textDim}
                style={styles.input}
              />
            </View>
            <View style={styles.exportGroup}>
              <Pressable
                onPress={() => setReportOpen(true)}
                style={({ hovered, pressed }: any) => [
                  styles.reportBtn,
                  hovered && styles.reportBtnHover,
                  pressed && styles.reportBtnPress,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Generate report"
                accessibilityHint="Open the report configuration dialog (PDF output)"
              >
                <View style={styles.reportBtnInner}>
                  <Icon
                    name="report"
                    size={18}
                    color={theme.colors.accent}
                    strokeWidth={2}
                  />
                  <View style={styles.exportBtnTextWrap}>
                    <Text style={styles.reportBtnText}>Generate report</Text>
                    <Text style={styles.exportBtnSub}>.pdf</Text>
                  </View>
                </View>
              </Pressable>
              <ExportButton
                format="xlsx"
                icon="spreadsheet"
                label="Excel"
                url={api.exportSessionsExcelUrl()}
                state={exports.xlsx}
                onUpdate={(s) =>
                  setExports((prev) => ({ ...prev, xlsx: s }))
                }
                notify={notify}
              />
              <ExportButton
                format="csv"
                icon="csv"
                label="CSV"
                url={api.exportSessionsCsvUrl()}
                state={exports.csv}
                onUpdate={(s) => setExports((prev) => ({ ...prev, csv: s }))}
                notify={notify}
              />
            </View>
          </View>
        }
      >
        {projects && (
          <View style={styles.summaryBar}>
            <View style={styles.summaryTile}>
              <Text style={styles.summaryLabel}>Total spend</Text>
              <Text
                style={[
                  styles.summaryValue,
                  totals.totalSpend != null && styles.summaryValueAccent,
                  totals.totalSpend == null && styles.summaryValueDim,
                ]}
              >
                {totals.totalSpend != null
                  ? `$${totals.totalSpend.toFixed(2)}`
                  : '—'}
              </Text>
            </View>
            <View style={styles.summaryDivider} />
            <View style={styles.summaryTile}>
              <Text style={styles.summaryLabel}>Sessions</Text>
              <Text style={styles.summaryValue}>{totals.totalSessions}</Text>
            </View>
            <View style={styles.summaryDivider} />
            <View style={styles.summaryTile}>
              <Text style={styles.summaryLabel}>
                {filter.trim() ? 'Matching projects' : 'Projects'}
              </Text>
              <Text style={styles.summaryValue}>{totals.projectCount}</Text>
            </View>
          </View>
        )}
        {error && <Text style={styles.error}>{error}</Text>}
        {!projects && !error && (
          <View style={styles.center}>
            <ActivityIndicator color={theme.colors.accent} />
          </View>
        )}
        {projects && (
          <FlatList
            data={filtered}
            style={styles.list}
            keyExtractor={(p) => p.path}
            ItemSeparatorComponent={() => <View style={styles.sep} />}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => onPick(item)}
                style={({ hovered, pressed }: any) => [
                  styles.row,
                  hovered && styles.rowHover,
                  pressed && styles.rowPress,
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{cleanName(item.name)}</Text>
                  <Text style={styles.path}>{item.path}</Text>
                </View>
                {(() => {
                  // One merged box — sum API $ and subscription notional $
                  // rather than showing one or the other.
                  const apiVal = item.cost ?? null;
                  const subVal = item.usage_cost ?? null;
                  const hasAny = apiVal != null || subVal != null;
                  const rowTotal = (apiVal ?? 0) + (subVal ?? 0);
                  return (
                    <View
                      style={[
                        styles.costBox,
                        hasAny && rowTotal > 0 && styles.costBoxActive,
                      ]}
                    >
                      <Text style={styles.costLabel}>
                        {item.session_count != null
                          ? `${item.session_count} session(s)`
                          : 'spend'}
                      </Text>
                      <Text
                        style={[
                          styles.costValue,
                          hasAny && rowTotal > 0 && styles.costValueActive,
                          !hasAny && styles.costValueDim,
                        ]}
                      >
                        {hasAny ? `$${rowTotal.toFixed(4)}` : '—'}
                      </Text>
                      {apiVal != null && subVal != null && (
                        <Text style={styles.usageSub}>
                          api ${apiVal.toFixed(2)} + sub ${subVal.toFixed(2)}
                        </Text>
                      )}
                    </View>
                  );
                })()}
                <Pressable
                  onPress={(e: any) => {
                    // Don't let the press bubble to the row (which opens
                    // sessions) — this is a distinct nav target.
                    e?.stopPropagation?.();
                    onStats(item);
                  }}
                  style={({ hovered, pressed }: any) => [
                    styles.statsBtn,
                    hovered && styles.statsBtnHover,
                    pressed && styles.statsBtnPress,
                  ]}
                >
                  <Text style={styles.statsBtnText}>Stats</Text>
                </Pressable>
                <Text style={styles.chev}>›</Text>
              </Pressable>
            )}
            ListEmptyComponent={
              <Text style={styles.empty}>
                No projects matching “{filter}”.
              </Text>
            }
          />
        )}
      </Card>
      <ReportConfigModal
        visible={reportOpen}
        projects={projects ?? []}
        notify={notify}
        onDownloaded={(info) => setLastReport({
          status: 'done',
          filename: info.filename,
          bytes: info.bytes,
          when: info.when,
        })}
        onClose={() => setReportOpen(false)}
      />
      {lastReport.filename && (
        <View style={styles.lastReportMeta}>
          <Text style={styles.lastReportCheck}>✓ </Text>
          <Text style={styles.lastReportText}>
            Last report: {lastReport.filename} · {formatBytes(lastReport.bytes)}
            {lastReport.when && ` · ${timeAgo(lastReport.when)}`}
          </Text>
        </View>
      )}
    </View>
  );
}

// --- ExportButton ----------------------------------------------------------

type ExportButtonProps = {
  format: ExportFormat;
  icon: IconName;
  label: string;
  url: string;
  state: ExportState;
  onUpdate: (s: ExportState) => void;
  notify: (kind: ToastKind, text: string) => void;
};

// One themed, stateful export button per format. Pulls its accent color
// from theme.colors (excel/csv) so the green/blue brand cue is always
// present and the icon + border visibly react to hover. The download
// itself fetches the blob so we can surface the real file size in the
// "last export" line below — window.open() gave no feedback past "did a
// browser dialog appear?", which was the UX gap this whole change closes.
function ExportButton({
  format,
  icon,
  label,
  url,
  state,
  onUpdate,
  notify,
}: ExportButtonProps) {
  const accent = format === 'xlsx' ? theme.colors.excel : theme.colors.csv;
  const accentDim =
    format === 'xlsx' ? theme.colors.excelDim : theme.colors.csvDim;

  const handlePress = async () => {
    if (state.status === 'downloading') return; // ignore double-clicks
    onUpdate({ status: 'downloading', filename: null, bytes: null, when: null });
    try {
      // Web: fetch the blob so we can read Content-Length and trigger a
      // download via an <a download> click. This gives us real file size
      // for the "last export" label and a programmatic anchor so popup
      // blockers don't eat window.open(). Native: hand off to Linking so
      // the OS handles the file natively.
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        // Backend sends Content-Disposition: attachment; filename="…". The
        // anchor's download attribute is the fallback if the header is
        // missing (e.g. older browsers / CORS-stripped proxies / cached
        // frontend with a backend that predates the CORS expose_headers
        // fix). Build the same `aibastion_sessions_<UTC>.<ext>` shape
        // locally so the fallback filename still matches the server's
        // contract — the user should never see a stray `${format}_sessions`
        // download. UTC mirrors the backend's `_export_filename`:
        // `datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")`.
        const disp =
          res.headers.get('Content-Disposition') ||
          res.headers.get('content-disposition') ||
          '';
        const m = /filename="?([^"]+)"?/.exec(disp);
        const filename =
          m?.[1] ||
          (() => {
            // `YYYYMMDD_HHMMSS` in UTC — same shape as the backend's
            // `datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")` so
            // the fallback filename is byte-identical to the server's
            // when the CORS header round-trip works.
            const d = new Date();
            const pad = (n: number) => String(n).padStart(2, '0');
            const stamp =
              `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
              `_${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
            return `aibastion_sessions_${stamp}.${format}`;
          })();
        const url2 = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url2;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        // Free the blob URL on the next tick so the click has a chance to
        // fire first; revoking synchronously cancels some browsers' save
        // dialog before it opens.
        setTimeout(() => URL.revokeObjectURL(url2), 0);
        onUpdate({
          status: 'done',
          filename,
          bytes: blob.size,
          when: Date.now(),
        });
        notify(
          'success',
          `${label} downloaded: ${filename} (${formatBytes(blob.size)})`,
        );
      } else {
        Linking.openURL(url);
        onUpdate({
          status: 'done',
          filename: null,
          bytes: null,
          when: Date.now(),
        });
        notify('info', `${label} download started`);
      }
    } catch (e) {
      onUpdate({
        status: 'error',
        filename: state.filename,
        bytes: state.bytes,
        when: state.when,
      });
      notify('error', `${label} export failed: ${String(e)}`);
    }
  };

  const isDownloading = state.status === 'downloading';
  const isError = state.status === 'error';

  return (
    <View style={styles.exportBtnWrap}>
      <Pressable
        onPress={handlePress}
        disabled={isDownloading}
        accessibilityRole="button"
        accessibilityLabel={`Export to ${label}`}
        accessibilityHint={
          state.filename
            ? `Last export: ${state.filename}, ${formatBytes(state.bytes)}`
            : `Download all sessions as a ${label} file`
        }
        style={({ hovered, pressed }: any) => [
          styles.exportBtn,
          { borderColor: isError ? theme.colors.danger : accent },
          hovered && [
            styles.exportBtnHover,
            { backgroundColor: accentDim, borderColor: accent },
          ],
          pressed && styles.exportBtnPress,
          isDownloading && styles.exportBtnBusy,
        ]}
      >
        <View style={styles.exportBtnInner}>
          {isDownloading ? (
            <ActivityIndicator size="small" color={accent} style={styles.exportIcon} />
          ) : (
            <View style={styles.exportIcon}>
              <Icon name={icon} size={18} color={accent} strokeWidth={2} />
            </View>
          )}
          <View style={styles.exportBtnTextWrap}>
            <Text
              style={[
                styles.exportBtnText,
                { color: isError ? theme.colors.danger : theme.colors.text },
              ]}
            >
              {label}
            </Text>
            <Text style={styles.exportBtnSub}>
              .{format}
            </Text>
          </View>
        </View>
      </Pressable>
      {state.filename && (
        <Text style={styles.exportMeta} numberOfLines={1}>
          <Text style={styles.exportMetaCheck}>✓ </Text>
          {state.filename} · {formatBytes(state.bytes)}
          {state.when && ` · ${timeAgo(state.when)}`}
        </Text>
      )}
    </View>
  );
}

function cleanName(name: string): string {
  // ~/.claude/projects encodes paths with leading dashes; show a friendlier
  // version while keeping the raw path visible underneath.
  return name.replace(/^-+/, '').replace(/-/g, '/');
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: theme.spacing.xl },
  card: { flex: 1 },
  cardBody: { flex: 1 },
  list: { flex: 1 },
  center: { padding: theme.spacing.xl, alignItems: 'center' },
  error: { color: theme.colors.danger, fontFamily: theme.font.mono },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm } as any,
  searchWrap: { width: 220 },
  exportGroup: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing.sm } as any,
  exportBtnWrap: { minWidth: 0 },
  exportBtn: {
    borderWidth: 1,
    borderRadius: theme.radius.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    backgroundColor: theme.colors.panel,
    transitionDuration: '120ms',
  } as any,
  exportBtnHover: {
    // Color injected by the state-merged style object above so the hover
    // hue matches the per-format brand color.
  },
  exportBtnPress: { transform: [{ scale: 0.98 }] } as any,
  exportBtnBusy: { opacity: 0.65 },
  exportBtnInner: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm } as any,
  exportIcon: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center' },
  exportBtnTextWrap: { flexDirection: 'row', alignItems: 'baseline', gap: 2 } as any,
  exportBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  exportBtnSub: {
    color: theme.colors.textDim,
    fontSize: 11,
    fontFamily: theme.font.mono,
    fontWeight: '500',
  },
  exportMeta: {
    color: theme.colors.textDim,
    fontSize: 10,
    fontFamily: theme.font.mono,
    marginTop: 4,
    maxWidth: 180,
  },
  exportMetaCheck: { color: theme.colors.success, fontWeight: '700' },
  // "Generate report" button — sits alongside the Excel/CSV exports in
  // the header but uses a different affordance (no download, opens a
  // config modal) so the border + icon color signal "this one is
  // different". Same dimensions + hover behavior as the export
  // buttons so the header row doesn't jump when the cursor crosses.
  reportBtn: {
    borderWidth: 1,
    borderRadius: theme.radius.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    backgroundColor: theme.colors.panel,
    borderColor: theme.colors.accent,
    transitionDuration: '120ms',
  } as any,
  reportBtnHover: { backgroundColor: theme.colors.accentDim },
  reportBtnPress: { transform: [{ scale: 0.98 }] } as any,
  reportBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  } as any,
  reportBtnText: {
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  // "Last report" line — sits below the Card, not below the button
  // itself, so the header row's buttons stay horizontally aligned even
  // when the report button has its meta line and the export buttons
  // have theirs (each below their own button). A single status line at
  // the bottom of the page avoids stacking 3 separate meta lines.
  lastReportMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.sm,
  } as any,
  lastReportCheck: { color: theme.colors.success, fontWeight: '700' },
  lastReportText: {
    color: theme.colors.textDim,
    fontSize: 11,
    fontFamily: theme.font.mono,
  },
  input: {
    backgroundColor: theme.colors.inputBg,
    color: theme.colors.text,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.border,
    fontSize: 13,
    outlineStyle: 'none',
  } as any,
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radius.sm,
    gap: theme.spacing.md,
  } as any,
  rowHover: { backgroundColor: theme.colors.panelAlt },
  rowPress: { backgroundColor: theme.colors.bg },
  name: { color: theme.colors.text, fontSize: 14, fontWeight: '600' },
  path: {
    color: theme.colors.textDim,
    fontSize: 11,
    fontFamily: theme.font.mono,
    marginTop: 2,
  },
  costBox: {
    backgroundColor: theme.colors.bg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.sm,
    alignItems: 'flex-end',
    minWidth: 110,
  },
  costBoxActive: { borderColor: theme.colors.accent },
  costLabel: {
    color: theme.colors.textDim,
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 2,
  },
  costValue: {
    fontSize: 13,
    fontFamily: theme.font.mono,
    fontWeight: '600',
    color: theme.colors.text,
  },
  costValueActive: { color: theme.colors.accentText },
  costValueDim: { color: theme.colors.textDim },
  usageSub: {
    color: theme.colors.textDim,
    fontSize: 10,
    fontFamily: theme.font.mono,
    marginTop: 2,
  },
  statsBtn: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  statsBtnHover: { borderColor: theme.colors.accent },
  statsBtnPress: { backgroundColor: theme.colors.bg },
  statsBtnText: {
    color: theme.colors.textDim,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 1,
    fontWeight: '600',
  },
  chev: { color: theme.colors.textDim, fontSize: 22, paddingHorizontal: theme.spacing.sm },
  sep: { height: 1, backgroundColor: theme.colors.border, marginVertical: 2 },
  empty: { color: theme.colors.textDim, padding: theme.spacing.lg },
  summaryBar: {
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: theme.colors.panelAlt,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
    marginBottom: theme.spacing.md,
  } as any,
  summaryTile: {
    flex: 1,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  summaryDivider: {
    width: 1,
    backgroundColor: theme.colors.border,
    marginHorizontal: theme.spacing.lg,
    marginVertical: theme.spacing.xs,
  },
  summaryLabel: {
    color: theme.colors.textDim,
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 4,
  },
  summaryValue: {
    color: theme.colors.text,
    fontFamily: theme.font.mono,
    fontSize: 20,
    fontWeight: '600',
  },
  summaryValueAccent: { color: theme.colors.accentText },
  summaryValueDim: { color: theme.colors.textDim },
});