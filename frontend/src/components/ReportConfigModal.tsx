import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { theme } from '../theme';
import { Icon, type IconName } from './Icon';
import { ToastKind } from './Toast';
import { api, Project, ReportConfig, ReportPreview } from '../api';

// Section metadata — labels and short hints for the modal's section
// checklist. The `key` is what gets sent to the backend in the
// `sections` dict. Kept in the same order as the backend's
// _REPORT_SECTION_KEYS so the on-screen order matches the sheet order
// the user will see in the downloaded xlsx.
const SECTIONS: { key: string; label: string; hint: string; icon: IconName }[] = [
  {
    key: 'session_overview',
    label: 'Sessions',
    hint: 'Project, session name, modified date, cost — the basics for the short customer PDF',
    icon: 'file',
  },
  {
    key: 'api_costs',
    label: 'API costs',
    hint: 'Consolidated $ per session (segment-summed) + latest /cost raw value',
    icon: 'spreadsheet',
  },
  {
    key: 'subscription_costs',
    label: 'Subscription costs',
    hint: 'Notional $ from /usage captures — the same figure the project totals show',
    icon: 'csv',
  },
  {
    key: 'subscription_usage',
    label: 'Subscription usage %',
    hint: 'Session + week quota % from the latest /usage capture',
    icon: 'csv',
  },
  {
    key: 'cost_history',
    label: 'Cost history',
    hint: 'Every cost capture across every selected session with its raw total + timestamp',
    icon: 'spreadsheet',
  },
  {
    key: 'prompts',
    label: 'Prompts',
    hint: 'Full text of every user prompt — one row per prompt',
    icon: 'file',
  },
  {
    key: 'context',
    label: 'Context window',
    hint: 'Latest /context capture per session (% used + total tokens)',
    icon: 'file',
  },
];

// Short customer PDF by default: only the session_overview section
// is checked. The other sections (api_costs, subscription_*,
// cost_history, prompts, context) are opt-in via the modal's
// section checkboxes for a more detailed report. Mirrors the
// backend's _REPORT_SECTION_DEFAULTS.
function defaultSections(): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const s of SECTIONS) out[s.key] = false;
  out["session_overview"] = true;
  return out;
}

function defaultConfig(projects: Project[]): ReportConfig {
  // "all projects" = empty list, which the backend interprets as
  // "everything on this machine". Storing it as empty (not as the
  // resolved list) means the modal's edits to the project picker
  // round-trip cleanly without us having to diff two arrays.
  // If a single project is passed in, default to scoping the
  // report to just that one (so the Sessions-screen button gets
  // a project-wide report without forcing the user to re-pick
  // the scope in the modal). If multiple projects, default to
  // all (server resolves to the full list).
  const base: ReportConfig = {
    projects: [],
    date_range: 'all',
    from_date: null,
    to_date: null,
    sections: defaultSections(),
    // Generated PDF defaults to LIGHT — print-friendly, looks
    // better on paper and in email clients than the dark UI.
    // The user can flip this to "dark" via the PDF theme radio
    // chip in the modal (added below).
    theme: 'light',
  };
  if (projects.length === 1) {
    return { ...base, projects: [projects[0].name] };
  }
  return base;
}

type Props = {
  visible: boolean;
  // The full project list — we render a checkbox for each so the user
  // can include or exclude by name. Empty projects[] in the resulting
  // config = "all projects" (server-side resolution). If exactly one
  // project is passed, the modal opens pre-scoped to it (the common
  // case from the per-project Sessions screen).
  projects: Project[];
  notify: (kind: ToastKind, text: string) => void;
  // Called after a successful download so the parent can show its
  // own "last export" line in the same shape the existing Excel/CSV
  // buttons already do.
  onDownloaded: (info: { filename: string; bytes: number; when: number }) => void;
  onClose: () => void;
};

export function ReportConfigModal({
  visible,
  projects,
  notify,
  onDownloaded,
  onClose,
}: Props) {
  const [config, setConfig] = useState<ReportConfig>(() => defaultConfig(projects));
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Reset state every time the modal opens. Otherwise the user closes
  // a half-configured modal, reopens it, and sees stale preview data
  // from the last session. Same pattern as FileContentModal's path
  // change effect.
  useEffect(() => {
    if (visible) {
      setConfig(defaultConfig(projects));
      setPreview(null);
      setPreviewError(null);
    }
  }, [visible, projects]);

  // All-project / per-project toggle. The "select all" toggle inverts
  // the resolved state — when every project is currently in the list,
  // clicking it clears the list (= "all projects" sentinel); otherwise
  // it fills the list with every known project. This mirrors the
  // common "select all" affordance in email clients / file pickers.
  const isAllProjects = config.projects.length === 0;
  const selectedProjectSet = useMemo(
    () => new Set(config.projects.map((p) => p)),
    [config.projects],
  );

  const toggleProject = (name: string) => {
    setConfig((c) => {
      const next = new Set(c.projects);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return { ...c, projects: Array.from(next) };
    });
  };

  const toggleAllProjects = () => {
    setConfig((c) => {
      if (c.projects.length === projects.length) {
        // Was fully selected — collapse to "all" sentinel
        return { ...c, projects: [] };
      }
      return { ...c, projects: projects.map((p) => p.name) };
    });
  };

  const toggleSection = (key: string) => {
    setConfig((c) => ({
      ...c,
      sections: { ...c.sections, [key]: !c.sections[key] },
    }));
    // Invalidate the stale preview so the user can't hit "Generate"
  // and download based on old counts.
    setPreview(null);
  };

  const setDateRange = (range: ReportConfig['date_range']) => {
    setConfig((c) => ({
      ...c,
      date_range: range,
      // Clearing from/to when switching away from "custom" prevents
      // a stale 2024-01-01 / 2024-12-31 pair from silently filtering
      // a "last 7 days" selection.
      from_date: range === 'custom' ? c.from_date : null,
      to_date: range === 'custom' ? c.to_date : null,
    }));
    setPreview(null);
  };

  const runPreview = async () => {
    setPreviewing(true);
    setPreviewError(null);
    try {
      const res = await api.reportPreview(config);
      setPreview(res);
    } catch (e) {
      setPreviewError(e instanceof Error ? e.message : String(e));
      setPreview(null);
    } finally {
      setPreviewing(false);
    }
  };

  const runDownload = async () => {
    setDownloading(true);
    try {
      // POST then read the blob. Same fetch+blob pattern as the
      // existing ExportButton so the modal can show the real file
      // size + filename in the success toast.
      // Resolved through api.exportSessionsExcelUrl's API_BASE so the
      // build can be repointed via EXPO_PUBLIC_API_BASE — same path
      // the existing exports use.
      const apiBase = api.exportSessionsExcelUrl().replace(/\/export\/sessions\.xlsx$/, '');
      const res = await fetch(`${apiBase}/report/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`${res.status} ${res.statusText}: ${detail}`);
      }
      const blob = await res.blob();
      const disp =
        res.headers.get('Content-Disposition') ||
        res.headers.get('content-disposition') ||
        '';
      const m = /filename="?([^"]+)"?/.exec(disp);
      // Same fallback filename shape as the existing ExportButton:
      // `aibastion_report_<UTC>.<ext>`, byte-identical to the
      // backend's `_report_filename` so the user never sees a
      // CORS-stripped download.
      const filename =
        m?.[1] ||
        (() => {
          const d = new Date();
          const pad = (n: number) => String(n).padStart(2, '0');
          const stamp =
            `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
            `_${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
          // PDF-only — fallback filename always uses .pdf.
          return `aibastion_report_${stamp}.pdf`;
        })();
      if (typeof window === 'undefined') {
        throw new Error('Download is web-only');
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 0);
      const info = { filename, bytes: blob.size, when: Date.now() };
      onDownloaded(info);
      notify(
        'success',
        `Report downloaded: ${filename} (${formatBytes(blob.size)})`,
      );
      onClose();
    } catch (e) {
      notify('error', `Report failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.panel} onPress={(e: any) => e.stopPropagation?.()}>
          <View style={styles.header}>
            <View style={styles.titleWrap}>
              <Icon name="report" size={20} color={theme.colors.accent} strokeWidth={2} />
              <Text style={styles.title}>Generate report</Text>
            </View>
            <Pressable
              onPress={onClose}
              style={(state: any) => [styles.closeBtn, state.hovered && styles.closeBtnHover]}
            >
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
          </View>
          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            {/* ── scope ── */}
            <SectionLabel>Projects</SectionLabel>
            <View style={styles.scopeRow}>
              <Pressable
                onPress={toggleAllProjects}
                style={(state: any) => [
                  styles.scopeChip,
                  isAllProjects && styles.scopeChipActive,
                  state.hovered && styles.scopeChipHover,
                ]}
              >
                <Icon
                  name={isAllProjects ? 'check' : 'file'}
                  size={14}
                  color={
                    isAllProjects ? theme.colors.accent : theme.colors.textDim
                  }
                />
                <Text
                  style={[
                    styles.scopeChipText,
                    isAllProjects && styles.scopeChipTextActive,
                  ]}
                >
                  {isAllProjects
                    ? `All ${projects.length} projects`
                    : projects.length > 0
                      ? `Select all (${projects.length})`
                      : 'No projects found'}
                </Text>
              </Pressable>
              <Text style={styles.scopeCount}>
                {isAllProjects
                  ? 'every project on this machine'
                  : `${config.projects.length} of ${projects.length} selected`}
              </Text>
            </View>
            {!isAllProjects && (
              // ScrollView with a tall maxHeight so the project list
              // is scrollable when there are more projects than fit
              // in the modal's available space (the modal itself is
              // capped at 90% viewport height; the body inside is a
              // ScrollView, so the list can also scroll). 360px is
              // enough for ~8 fully-rendered project rows + a partial
              // 9th — the user can scroll from there.
              <ScrollView
                style={styles.projectList}
                contentContainerStyle={styles.projectListContent}
                showsVerticalScrollIndicator
                nestedScrollEnabled
              >
                {projects.map((p) => {
                  const selected = selectedProjectSet.has(p.name);
                  return (
                    <Pressable
                      key={p.path}
                      onPress={() => toggleProject(p.name)}
                      style={(state: any) => [
                        styles.projectRow,
                        state.hovered && styles.projectRowHover,
                      ]}
                    >
                      <View
                        style={[
                          styles.projectCheckbox,
                          selected && styles.projectCheckboxChecked,
                        ]}
                      >
                        {selected && (
                          <Icon
                            name="check"
                            size={12}
                            color={theme.colors.onAccent}
                            strokeWidth={3}
                          />
                        )}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.projectName} numberOfLines={1}>
                          {p.display}
                        </Text>
                        {p.session_count != null && (
                          <Text style={styles.projectMeta}>
                            {p.session_count} session{p.session_count === 1 ? '' : 's'}
                            {p.cost != null ? ` · $${p.cost.toFixed(2)}` : ''}
                          </Text>
                        )}
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}

            {/* ── date range ── */}
            <SectionLabel>Date range</SectionLabel>
            <View style={styles.dateRow}>
              {(['all', '7d', '30d', 'custom'] as const).map((r) => {
                const active = config.date_range === r;
                return (
                  <Pressable
                    key={r}
                    onPress={() => setDateRange(r)}
                    style={(state: any) => [
                      styles.dateChip,
                      active && styles.dateChipActive,
                      state.hovered && !active && styles.dateChipHover,
                    ]}
                  >
                    <Text
                      style={[
                        styles.dateChipText,
                        active && styles.dateChipTextActive,
                      ]}
                    >
                      {r === 'all'
                        ? 'All time'
                        : r === '7d'
                          ? 'Last 7 days'
                          : r === '30d'
                            ? 'Last 30 days'
                            : 'Custom'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {config.date_range === 'custom' && (
              <View style={styles.customDateRow}>
                <View style={styles.dateInputWrap}>
                  <Text style={styles.dateInputLabel}>From</Text>
                  <TextInput
                    value={config.from_date ?? ''}
                    onChangeText={(v) => {
                      setConfig((c) => ({ ...c, from_date: v || null }));
                      setPreview(null);
                    }}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={theme.colors.textDim}
                    style={styles.dateInput}
                  />
                </View>
                <View style={styles.dateInputWrap}>
                  <Text style={styles.dateInputLabel}>To</Text>
                  <TextInput
                    value={config.to_date ?? ''}
                    onChangeText={(v) => {
                      setConfig((c) => ({ ...c, to_date: v || null }));
                      setPreview(null);
                    }}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={theme.colors.textDim}
                    style={styles.dateInput}
                  />
                </View>
              </View>
            )}

            {/* ── sections ── */}
            <SectionLabel>Sections to include</SectionLabel>
            <View style={styles.sectionList}>
              {SECTIONS.map((s) => {
                const enabled = !!config.sections[s.key];
                const count = preview?.section_counts?.[s.key];
                return (
                  <View key={s.key} style={styles.sectionRow}>
                    <Pressable
                      onPress={() => toggleSection(s.key)}
                      style={(state: any) => [
                        styles.sectionRowInner,
                        state.hovered && styles.sectionRowInnerHover,
                      ]}
                    >
                      <View
                        style={[
                          styles.sectionCheckbox,
                          enabled && styles.sectionCheckboxChecked,
                        ]}
                      >
                        {enabled && (
                          <Icon
                            name="check"
                            size={12}
                            color={theme.colors.onAccent}
                            strokeWidth={3}
                          />
                        )}
                      </View>
                      <View style={styles.sectionIconWrap}>
                        <Icon
                          name={s.icon}
                          size={16}
                          color={enabled ? theme.colors.accent : theme.colors.textDim}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.sectionLabel,
                            !enabled && styles.sectionLabelDim,
                          ]}
                        >
                          {s.label}
                        </Text>
                        <Text style={styles.sectionHint}>{s.hint}</Text>
                      </View>
                      {preview && count != null && (
                        <Text style={styles.sectionCount}>{count} row{count === 1 ? '' : 's'}</Text>
                      )}
                    </Pressable>
                  </View>
                );
              })}
            </View>

            {/* ── PDF theme (independent of the main UI theme) ──
                "light" = the branded default: purple background, white text
                (per user spec: "light mode means letters in purple
                background white"). "dark" = the original dark gray theme
                for callers who want a more conventional PDF.            */}
            <SectionLabel>PDF theme</SectionLabel>
            <View style={styles.dateRow}>
              {(['light', 'dark'] as const).map((t) => {
                const active = (config.theme ?? 'light') === t;
                return (
                  <Pressable
                    key={t}
                    onPress={() => {
                      setConfig((c) => ({ ...c, theme: t }));
                      setPreview(null);
                    }}
                    style={(state: any) => [
                      styles.dateChip,
                      active && styles.dateChipActive,
                      state.hovered && !active && styles.dateChipHover,
                    ]}
                  >
                    <Text
                      style={[
                        styles.dateChipText,
                        active && styles.dateChipTextActive,
                      ]}
                    >
                      {t === 'light' ? '☀ Light' : '☾ Dark'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* ── preview / totals ── */}
            <SectionLabel>Preview</SectionLabel>
            {previewing ? (
              <View style={styles.previewLoading}>
                <ActivityIndicator color={theme.colors.accent} />
                <Text style={styles.previewHint}>Calculating…</Text>
              </View>
            ) : previewError ? (
              <View style={styles.previewError}>
                <Icon name="x" size={14} color={theme.colors.danger} />
                <Text style={styles.previewErrorText}>{previewError}</Text>
              </View>
            ) : preview ? (
              <View style={styles.previewBox}>
                <View style={styles.previewStatRow}>
                  <Text style={styles.previewStatLabel}>Sessions</Text>
                  <Text style={styles.previewStatValue}>{preview.session_count}</Text>
                </View>
                <View style={styles.previewStatRow}>
                  <Text style={styles.previewStatLabel}>Projects</Text>
                  <Text style={styles.previewStatValue}>{preview.project_count}</Text>
                </View>
                <View style={styles.previewStatRow}>
                  <Text style={styles.previewStatLabel}>Total API $</Text>
                  <Text style={styles.previewStatValue}>
                    {preview.totals.api_cost != null
                      ? `$${preview.totals.api_cost.toFixed(2)}`
                      : '—'}
                  </Text>
                </View>
                <View style={styles.previewStatRow}>
                  <Text style={styles.previewStatLabel}>Total subscription $</Text>
                  <Text style={styles.previewStatValue}>
                    {preview.totals.subscription_cost != null
                      ? `$${preview.totals.subscription_cost.toFixed(2)}`
                      : '—'}
                  </Text>
                </View>
              </View>
            ) : (
              <View style={styles.previewLoading}>
                <Text style={styles.previewHint}>
                  Hit "Refresh preview" to see what the report will contain.
                </Text>
              </View>
            )}
          </ScrollView>

          <View style={styles.footer}>
            <Pressable
              onPress={runPreview}
              disabled={previewing || downloading}
              style={({ hovered, pressed }: any) => [
                styles.footBtn,
                styles.footBtnSecondary,
                (hovered || pressed) && styles.footBtnSecondaryHover,
                (previewing || downloading) && styles.footBtnDisabled,
              ]}
            >
              <Icon name="refresh" size={14} color={theme.colors.text} />
              <Text style={[styles.footBtnText, { marginLeft: 6 }]}>
                Refresh preview
              </Text>
            </Pressable>
            <Pressable
              onPress={runDownload}
              disabled={downloading}
              style={({ hovered, pressed }: any) => [
                styles.footBtn,
                styles.footBtnPrimary,
                (hovered || pressed) && styles.footBtnPrimaryHover,
                downloading && styles.footBtnDisabled,
              ]}
            >
              {downloading ? (
                <ActivityIndicator size="small" color={theme.colors.onAccent} />
              ) : (
                <Icon name="download" size={14} color={theme.colors.onAccent} />
              )}
              <Text style={[styles.footBtnText, styles.footBtnTextPrimary, { marginLeft: 6 }]}>
                {downloading ? 'Generating…' : 'Generate PDF'}
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <Text style={styles.sectionLabel2}>{children}</Text>;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.xl,
  },
  panel: {
    backgroundColor: theme.colors.panel,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius.lg,
    width: '100%',
    maxWidth: 720,
    maxHeight: '90%',
  } as any,
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: theme.spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  } as any,
  titleWrap: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm } as any,
  title: {
    color: theme.colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: theme.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnHover: { backgroundColor: theme.colors.panelHover },
  closeText: { color: theme.colors.textDim, fontSize: 14, fontWeight: '700' },
  body: { flex: 1 },
  bodyContent: { padding: theme.spacing.lg, paddingBottom: theme.spacing.xxl },
  sectionLabel2: {
    color: theme.colors.textDim,
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 1,
    fontWeight: '600',
    marginTop: theme.spacing.lg,
    marginBottom: theme.spacing.sm,
  },
  scopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  } as any,
  scopeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.bg,
  } as any,
  scopeChipActive: {
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.accentDim,
  },
  scopeChipHover: { borderColor: theme.colors.accent },
  scopeChipText: { color: theme.colors.text, fontSize: 12, fontWeight: '600' },
  scopeChipTextActive: { color: theme.colors.text },
  scopeCount: { color: theme.colors.textDim, fontSize: 11, fontFamily: theme.font.mono },
  // ScrollView wrapper — the modal body itself is a ScrollView so
  // this nested ScrollView only kicks in when the user has
  // expanded the project picker ("Select all" toggle off) and
  // there are more projects than fit in the modal's available
  // space. maxHeight bounds it so it never pushes the rest of
  // the modal off-screen on a short viewport; the scrollbar
  // appears once the list exceeds the bound.
  projectList: {
    marginTop: theme.spacing.sm,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.bg,
    maxHeight: 360,
  },
  projectListContent: {
    // Inner padding so the top/bottom rows don't sit flush with
    // the border (ScrollView's contentContainerStyle handles the
    // content box; the View style handles the visible frame).
    paddingVertical: 2,
  },
  projectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  } as any,
  projectRowHover: { backgroundColor: theme.colors.panelAlt },
  projectCheckbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.panel,
    alignItems: 'center',
    justifyContent: 'center',
  },
  projectCheckboxChecked: {
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.accent,
  },
  projectName: { color: theme.colors.text, fontSize: 13, fontWeight: '500' },
  projectMeta: {
    color: theme.colors.textDim,
    fontSize: 11,
    fontFamily: theme.font.mono,
    marginTop: 2,
  },
  dateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  } as any,
  dateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.bg,
  } as any,
  dateChipActive: {
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.accentDim,
  },
  dateChipHover: { borderColor: theme.colors.accent },
  dateChipText: { color: theme.colors.text, fontSize: 12, fontWeight: '500' },
  dateChipTextActive: { color: theme.colors.text, fontWeight: '700' },
  customDateRow: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    marginTop: theme.spacing.sm,
  } as any,
  dateInputWrap: { flex: 1 },
  dateInputLabel: {
    color: theme.colors.textDim,
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 4,
  },
  dateInput: {
    backgroundColor: theme.colors.inputBg,
    color: theme.colors.text,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.border,
    fontSize: 13,
    fontFamily: theme.font.mono,
    outlineStyle: 'none',
  } as any,
  sectionList: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.bg,
    overflow: 'hidden',
  },
  sectionRow: {
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  sectionRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  } as any,
  sectionRowInnerHover: { backgroundColor: theme.colors.panelAlt },
  sectionCheckbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.panel,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionCheckboxChecked: {
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.accent,
  },
  sectionIconWrap: {
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionLabel: { color: theme.colors.text, fontSize: 13, fontWeight: '600' },
  sectionLabelDim: { color: theme.colors.textDim },
  sectionHint: {
    color: theme.colors.textDim,
    fontSize: 11,
    marginTop: 2,
    lineHeight: 15,
  },
  sectionCount: {
    color: theme.colors.textDim,
    fontSize: 11,
    fontFamily: theme.font.mono,
    fontWeight: '600',
  },
  previewLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.md,
  } as any,
  previewHint: { color: theme.colors.textDim, fontSize: 12 },
  previewError: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.bannerBg,
    borderColor: theme.colors.danger,
    borderWidth: 1,
    borderRadius: theme.radius.sm,
  } as any,
  previewErrorText: {
    color: theme.colors.bannerText,
    fontSize: 12,
    fontFamily: theme.font.mono,
    flex: 1,
  },
  previewBox: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.bg,
    padding: theme.spacing.md,
  },
  previewStatRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  previewStatLabel: {
    color: theme.colors.textDim,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  previewStatValue: {
    color: theme.colors.text,
    fontSize: 14,
    fontFamily: theme.font.mono,
    fontWeight: '600',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.md,
    padding: theme.spacing.lg,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  } as any,
  footBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm + 2,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
  } as any,
  footBtnSecondary: {
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.bg,
  },
  footBtnSecondaryHover: { borderColor: theme.colors.accent },
  footBtnPrimary: {
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.accent,
  },
  footBtnPrimaryHover: { backgroundColor: theme.colors.accentHover },
  footBtnDisabled: { opacity: 0.5 },
  footBtnText: { color: theme.colors.text, fontSize: 13, fontWeight: '600' },
  footBtnTextPrimary: { color: theme.colors.onAccent },
});
