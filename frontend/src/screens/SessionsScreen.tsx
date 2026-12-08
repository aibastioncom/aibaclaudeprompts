import React, { useEffect, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { theme } from '../theme';
import { Card } from '../components/Card';
import { Icon } from '../components/Icon';
import { ReportConfigModal } from '../components/ReportConfigModal';
import { ToastKind } from '../components/Toast';
import { api, Project, Session } from '../api';
import { copyToClipboard } from '../clipboard';
import { SessionLinkPill, sessionLinks } from '../components/SessionLinkPill';

type Props = {
  project: Project;
  onPick: (session: Session) => void;
  notify: (kind: ToastKind, text: string) => void;
};

export function SessionsScreen({ project, onPick, notify }: Props) {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // "Generate report" modal — opens from the header button, pre-scoped
  // to the current project so the user gets a project-wide PDF without
  // the per-row button that was removed in 0.14.x (one button per
  // row made the list too cluttered once the per-session ReportButton
  // turned out to be a duplicate of the project-wide action).
  const [reportOpen, setReportOpen] = useState(false);

  useEffect(() => {
    setSessions(null);
    setError(null);
    api
      .sessions(project.name)
      .then(setSessions)
      .catch((e) => setError(String(e)));
  }, [project.name]);

  const copyResume = async (sid: string) => {
    const cmd = `claude --resume ${sid}`;
    const ok = await copyToClipboard(cmd);
    if (ok) {
      setCopiedId(sid);
      setTimeout(
        () => setCopiedId((x) => (x === sid ? null : x)),
        1500,
      );
    }
  };

  const filtered = useMemo(() => {
    if (!sessions) return [];
    const f = filter.trim().toLowerCase();
    const matched = f
      ? sessions.filter(
          (s) =>
            s.session_name.toLowerCase().includes(f) ||
            s.session_id.toLowerCase().includes(f),
        )
      : sessions.slice();
    matched.sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0));
    return matched;
  }, [sessions, filter]);

  const summary = useMemo(() => {
    if (!sessions) return null;
    const source = filter.trim() ? filtered : sessions;
    // Both metrics are summed independently and always shown, so the user
    // can track API $ (from /cost) and subscription notional $ (from /usage)
    // at once — they are separate signals.
    let apiSum = 0;
    let apiCount = 0;
    let subSum = 0;
    let subCount = 0;
    for (const s of source) {
      if (s.cost != null) {
        apiSum += s.cost;
        apiCount += 1;
      }
      if (s.usage?.total_cost != null) {
        subSum += s.usage.total_cost;
        subCount += 1;
      }
    }
    // Weekly quota is account-wide, so surface the freshest capture's value
    // rather than summing it.
    const withWeek = source
      .filter((s) => s.usage?.week_percent != null)
      .sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0));
    const weekPct = withWeek[0]?.usage?.week_percent ?? null;
    // Combined grand total across both signals — API $ + subscription
    // notional $ — so the top-right shows a single summed figure.
    const totalSum = apiSum + subSum;
    const anyCount = apiCount + subCount;
    return {
      apiSum,
      apiCount,
      subSum,
      subCount,
      totalSum,
      anyCount,
      count: source.length,
      weekPct,
    };
  }, [sessions, filtered, filter]);

  return (
    <View style={styles.wrap}>
      <Card
        title={`Sessions · ${project.name}`}
        style={styles.card}
        bodyStyle={styles.cardBody}
        subtitle={
          summary
            ? `${summary.count} session(s)` +
              (summary.anyCount > 0
                ? ` · total $${summary.totalSum.toFixed(4)}` +
                  (summary.apiCount > 0 && summary.subCount > 0
                    ? ` (API $${summary.apiSum.toFixed(4)} + sub $${summary.subSum.toFixed(4)})`
                    : summary.apiCount > 0
                      ? ` across ${summary.apiCount} with /cost`
                      : ` across ${summary.subCount} with /usage`) +
                  (summary.weekPct != null ? ` · week ${summary.weekPct}% used` : '')
                : ' · no cost/usage captures yet')
            : 'Loading…'
        }
        right={
          <View style={styles.headerRight}>
            <Pressable
              onPress={() => setReportOpen(true)}
              style={({ hovered, pressed }: any) => [
                styles.reportBtn,
                hovered && styles.reportBtnHover,
                pressed && styles.reportBtnPress,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Generate report"
              accessibilityHint="Open the report configuration dialog (PDF output, scoped to this project)"
            >
              <View style={styles.reportBtnInner}>
                <Icon
                  name="report"
                  size={16}
                  color={theme.colors.accent}
                  strokeWidth={2}
                />
                <Text style={styles.reportBtnText}>Generate report</Text>
              </View>
            </Pressable>
            {summary && summary.anyCount > 0 && (
              <View
                style={[styles.costBox, summary.totalSum > 0 && styles.costBoxActive]}
              >
                <Text style={styles.costLabel}>
                  {filter.trim() ? 'filtered total' : 'project total'}
                </Text>
                <Text
                  style={[
                    styles.costValue,
                    summary.totalSum > 0 && styles.costValueActive,
                  ]}
                >
                  ${summary.totalSum.toFixed(4)}
                </Text>
                {summary.apiCount > 0 && summary.subCount > 0 && (
                  <Text style={styles.usageSub}>
                    API ${summary.apiSum.toFixed(2)} + sub ${summary.subSum.toFixed(2)}
                  </Text>
                )}
              </View>
            )}
            <TextInput
              value={filter}
              onChangeText={setFilter}
              placeholder="Filter by name or ID…"
              placeholderTextColor={theme.colors.textDim}
              style={styles.input}
            />
          </View>
        }
      >
        {error && <Text style={styles.error}>{error}</Text>}
        {!sessions && !error && (
          <View style={styles.center}>
            <ActivityIndicator color={theme.colors.accent} />
          </View>
        )}
        {sessions && (
          <FlatList
            data={filtered}
            style={styles.list}
            keyExtractor={(s) => s.session_id}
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
                  <View style={styles.nameRow}>
                    {(item.cost_stale || item.cost_missing) && (
                      <View style={styles.stalePill}>
                        <Text style={styles.stalePillIcon}>⚠</Text>
                        <Text style={styles.stalePillText}>
                          {item.cost_missing
                            ? `no /cost saved · ${item.prompts_after_cost ?? '?'} prompt(s)`
                            : `${item.prompts_after_cost ?? '?'} new prompt(s) since /cost`}
                        </Text>
                      </View>
                    )}
                    <Text
                      style={[
                        styles.name,
                        item.session_name === '<no session name>' && styles.nameDim,
                      ]}
                    >
                      {item.session_name}
                    </Text>
                    {sessionLinks(item).map((l) => {
                      const target = sessions?.find((x) => x.session_id === l.id);
                      return (
                        <SessionLinkPill
                          key={l.kind}
                          label={l.label}
                          onPress={target ? () => onPick(target) : undefined}
                        />
                      );
                    })}
                    {item.is_stub && (item.shares_cost_with?.length ?? 0) > 0 && (
                      <SessionLinkPill label="title-only stub" />
                    )}
                  </View>
                  <Text style={styles.id}>{item.session_id}</Text>
                </View>
                {(() => {
                  // One merged box — never switch between API $ and
                  // subscription notional $ by mode, always sum whatever
                  // exists (a session can have both /cost and /usage
                  // captures).
                  const apiVal = item.cost ?? null;
                  const usageVal = item.usage?.total_cost ?? null;
                  const hasAny = apiVal != null || usageVal != null;
                  const rowTotal = (apiVal ?? 0) + (usageVal ?? 0);
                  return (
                    <View
                      style={[
                        styles.costBox,
                        hasAny && rowTotal > 0 && styles.costBoxActive,
                        (item.cost_stale || item.cost_missing) && styles.costBoxStale,
                      ]}
                    >
                      <View style={styles.costLabelRow}>
                        {(item.cost_stale || item.cost_missing) && (
                          <Text
                            style={styles.staleIcon}
                            accessibilityLabel={
                              item.cost_missing
                                ? `no /cost saved yet for ${item.prompts_after_cost ?? '?'} prompt(s) — run /cost in Claude Code`
                                : item.prompts_after_cost != null
                                  ? `${item.prompts_after_cost} new prompt(s) since /cost was captured — re-run /cost`
                                  : 'cost capture is out of date — re-run /cost'
                            }
                          >
                            ⚠
                          </Text>
                        )}
                        <Text style={styles.costLabel}>
                          {item.cost_counted_in
                            ? `counted in ${item.cost_counted_in.slice(0, 8)}`
                            : item.cost_missing
                              ? 'no cost'
                              : item.cost_stale
                                ? 'stale cost'
                                : 'total'}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.costValue,
                          hasAny && rowTotal > 0 && styles.costValueActive,
                          !hasAny && styles.costValueDim,
                          (item.cost_stale || item.cost_missing) && styles.costValueStale,
                        ]}
                      >
                        {hasAny ? `$${rowTotal.toFixed(4)}` : '—'}
                      </Text>
                      {apiVal != null && usageVal != null && (
                        <Text style={styles.usageSub}>
                          api ${apiVal.toFixed(2)} + sub ${usageVal.toFixed(2)}
                        </Text>
                      )}
                    </View>
                  );
                })()}
                <View style={styles.resumeBox}>
                  <Text style={styles.resumeLabel}>resume</Text>
                  <Text style={styles.resumeCmd} selectable>
                    claude --resume {item.session_id}
                  </Text>
                </View>
                <Pressable
                  onPress={() => copyResume(item.session_id)}
                  style={({ hovered, pressed }: any) => [
                    styles.copyBtn,
                    hovered && styles.copyBtnHover,
                    pressed && styles.copyBtnPress,
                    copiedId === item.session_id && styles.copyBtnCopied,
                  ]}
                >
                  <Text
                    style={[
                      styles.copyBtnText,
                      copiedId === item.session_id && styles.copyBtnTextCopied,
                    ]}
                  >
                    {copiedId === item.session_id ? 'Copied!' : 'Copy'}
                  </Text>
                </Pressable>
                <Text style={styles.chev}>›</Text>
              </Pressable>
            )}
            ListEmptyComponent={
              <Text style={styles.empty}>No sessions matching the filter.</Text>
            }
          />
        )}
      </Card>
      <ReportConfigModal
        visible={reportOpen}
        // Pass just this project — the modal's defaultConfig
        // detects the single-project case and pre-scopes the
        // selection to it (the user can still widen via the
        // "Select all" toggle in the modal if they want).
        projects={[project]}
        notify={notify}
        onDownloaded={() => {
          // No-op: the modal's own success toast is enough — the
          // "last report" line is the Projects screen's concern.
        }}
        onClose={() => setReportOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: theme.spacing.xl },
  card: { flex: 1 },
  cardBody: { flex: 1 },
  list: { flex: 1 },
  center: { padding: theme.spacing.xl, alignItems: 'center' },
  error: { color: theme.colors.danger, fontFamily: theme.font.mono },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  } as any,
  // "Generate report" button — teal-bordered, matches the same
  // visual vocabulary as the Projects screen's button. Slightly
  // smaller padding than the Projects screen's version because
  // this header is taller (cost box + filter input compete for
  // vertical space) so the button needs to read as a compact
  // affordance rather than a primary action.
  reportBtn: {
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
  reportBtnHover: { backgroundColor: theme.colors.accentDim },
  reportBtnPress: { transform: [{ scale: 0.98 }] } as any,
  reportBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  } as any,
  reportBtnText: {
    color: theme.colors.accent,
    fontSize: 12,
    fontWeight: '600',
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
    width: 240,
    outlineStyle: 'none',
  } as any,
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radius.sm,
    gap: theme.spacing.lg,
  } as any,
  rowHover: { backgroundColor: theme.colors.panelAlt },
  rowPress: { backgroundColor: theme.colors.bg },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  } as any,
  stalePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.warning + '22',
    borderWidth: 1,
    borderColor: theme.colors.warning,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
    borderRadius: theme.radius.sm,
  } as any,
  stalePillIcon: { color: theme.colors.warning, fontSize: 12 },
  stalePillText: {
    color: theme.colors.warning,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  name: { color: theme.colors.text, fontSize: 14, fontWeight: '600' },
  nameDim: { color: theme.colors.textDim, fontStyle: 'italic' },
  id: {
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
    minWidth: 92,
  },
  costBoxActive: { borderColor: theme.colors.accent },
  costBoxStale: { borderColor: theme.colors.warning },
  costLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 2,
  } as any,
  costLabel: {
    color: theme.colors.textDim,
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  staleIcon: {
    color: theme.colors.warning,
    fontSize: 11,
    lineHeight: 12,
  },
  costValue: {
    fontSize: 13,
    fontFamily: theme.font.mono,
    fontWeight: '600',
    color: theme.colors.text,
  },
  costValueActive: { color: theme.colors.accent },
  costValueDim: { color: theme.colors.textDim },
  costValueStale: { color: theme.colors.warning },
  usageSub: {
    color: theme.colors.textDim,
    fontSize: 10,
    fontFamily: theme.font.mono,
    marginTop: 2,
  },
  resumeBox: {
    backgroundColor: theme.colors.bg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.sm,
    maxWidth: 360,
  },
  resumeLabel: {
    color: theme.colors.textDim,
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 2,
  },
  resumeCmd: { color: theme.colors.text, fontSize: 12, fontFamily: theme.font.mono },
  copyBtn: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.accent,
    minWidth: 64,
    alignItems: 'center',
  },
  copyBtnHover: { backgroundColor: theme.colors.accentHover },
  copyBtnPress: { backgroundColor: theme.colors.accentPress },
  copyBtnCopied: { backgroundColor: theme.colors.accentPress },
  copyBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '600' },
  copyBtnTextCopied: { color: '#ffffff' },
  chev: { color: theme.colors.textDim, fontSize: 22, paddingHorizontal: theme.spacing.sm },
  sep: { height: 1, backgroundColor: theme.colors.border, marginVertical: 2 },
  empty: { color: theme.colors.textDim, padding: theme.spacing.lg },
});
