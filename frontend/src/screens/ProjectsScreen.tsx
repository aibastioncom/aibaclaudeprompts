import React, { useEffect, useState, useMemo } from 'react';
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
import { api, Project } from '../api';

type Props = {
  onPick: (project: Project) => void;
  onStats: (project: Project) => void;
};

export function ProjectsScreen({ onPick, onStats }: Props) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    api
      .projects()
      .then(setProjects)
      .catch((e) => setError(String(e)));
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
            <Pressable
              onPress={() => downloadExport(api.exportSessionsExcelUrl())}
              style={({ hovered, pressed }: any) => [
                styles.exportBtn,
                hovered && styles.exportBtnHover,
                pressed && styles.exportBtnPress,
              ]}
            >
              <Text style={styles.exportBtnText}>Export to Excel</Text>
            </Pressable>
            <Pressable
              onPress={() => downloadExport(api.exportSessionsCsvUrl())}
              style={({ hovered, pressed }: any) => [
                styles.exportBtn,
                hovered && styles.exportBtnHover,
                pressed && styles.exportBtnPress,
              ]}
            >
              <Text style={styles.exportBtnText}>Export to CSV</Text>
            </Pressable>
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
    </View>
  );
}

function downloadExport(url: string) {
  // Web: window.open triggers the browser's normal download flow
  // (Content-Disposition does the rest). Native: fall back to Linking so
  // the OS handles the file.
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.open(url, '_blank');
  } else {
    Linking.openURL(url);
  }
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
  exportBtn: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  exportBtnHover: { borderColor: theme.colors.accent },
  exportBtnPress: { backgroundColor: theme.colors.bg },
  exportBtnText: {
    color: theme.colors.textDim,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 1,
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
  costValueActive: { color: theme.colors.accent },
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
  summaryValueAccent: { color: theme.colors.accent },
  summaryValueDim: { color: theme.colors.textDim },
});
