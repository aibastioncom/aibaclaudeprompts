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
import { api, Project, Session } from '../api';
import { copyToClipboard } from '../clipboard';

type Props = {
  project: Project;
  onPick: (session: Session) => void;
};

export function SessionsScreen({ project, onPick }: Props) {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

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
    let sum = 0;
    let withCost = 0;
    for (const s of source) {
      if (s.cost != null) {
        sum += s.cost;
        withCost += 1;
      }
    }
    return { sum, withCost, count: source.length };
  }, [sessions, filtered, filter]);

  return (
    <View style={styles.wrap}>
      <Card
        title={`Sessions · ${project.name}`}
        subtitle={
          summary
            ? `${summary.count} session(s)` +
              (summary.withCost > 0
                ? ` · total $${summary.sum.toFixed(4)} across ${summary.withCost} with /cost saved`
                : ' · no /cost captures yet')
            : 'Loading…'
        }
        right={
          <View style={styles.headerRight}>
            {summary && summary.withCost > 0 && (
              <View
                style={[
                  styles.costBox,
                  summary.sum > 0 && styles.costBoxActive,
                ]}
              >
                <Text style={styles.costLabel}>
                  {filter.trim() ? 'filtered total' : 'project total'}
                </Text>
                <Text
                  style={[
                    styles.costValue,
                    summary.sum > 0 && styles.costValueActive,
                  ]}
                >
                  ${summary.sum.toFixed(4)}
                </Text>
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
                  </View>
                  <Text style={styles.id}>{item.session_id}</Text>
                </View>
                <View
                  style={[
                    styles.costBox,
                    item.cost != null && item.cost > 0 && styles.costBoxActive,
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
                      {item.cost_missing
                        ? 'no cost'
                        : item.cost_stale
                          ? 'stale cost'
                          : 'cost'}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.costValue,
                      item.cost != null && item.cost > 0 && styles.costValueActive,
                      (item.cost == null || item.cost === 0) && styles.costValueDim,
                      (item.cost_stale || item.cost_missing) && styles.costValueStale,
                    ]}
                  >
                    {item.cost != null ? `$${item.cost.toFixed(4)}` : '—'}
                  </Text>
                </View>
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
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: theme.spacing.xl },
  center: { padding: theme.spacing.xl, alignItems: 'center' },
  error: { color: theme.colors.danger, fontFamily: theme.font.mono },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  } as any,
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
