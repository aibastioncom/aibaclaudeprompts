import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { theme } from '../theme';
import { Card } from '../components/Card';
import { Stat, StatRow } from '../components/Stat';
import { api, NameCount, Project, ProjectStats } from '../api';

type Props = { project: Project };

export function ProjectStatsScreen({ project }: Props) {
  const [stats, setStats] = useState<ProjectStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setStats(null);
    setError(null);
    api
      .projectStats(project.name)
      .then(setStats)
      .catch((e) => setError(String(e)));
  }, [project.name]);

  if (error) {
    return (
      <View style={styles.wrap}>
        <Card title="Failed to load stats">
          <Text style={styles.error}>{error}</Text>
        </Card>
      </View>
    );
  }

  if (!stats) {
    return (
      <View style={styles.wrap}>
        <Card title="Crunching transcripts…">
          <View style={styles.center}>
            <ActivityIndicator color={theme.colors.accent} />
          </View>
        </Card>
      </View>
    );
  }

  return (
    <ScrollView style={styles.wrap} contentContainerStyle={styles.content}>
      <Card title="At a glance" subtitle="Aggregated across every session in this project">
        <StatRow>
          <Stat label="Sessions" value={String(stats.session_count)} tone="accent" />
          <Stat
            label="Messages"
            value={fmt(stats.messages.total)}
            hint={`${fmt(stats.messages.user)} user · ${fmt(stats.messages.assistant)} assistant`}
          />
          <Stat
            label="Turns"
            value={fmt(stats.turns.count)}
            hint={stats.turns.count ? `avg ${fmtDuration(stats.turns.avg_duration_ms)}` : undefined}
          />
          <Stat
            label="Agent calls"
            value={fmt(stats.agents.invocations)}
            tone={stats.agents.invocations > 0 ? 'accent' : 'dim'}
            hint="Task/subagent invocations"
          />
        </StatRow>
      </Card>

      <Card title="Agents" subtitle="Subagent usage via the Agent tool">
        <StatRow>
          <Stat
            label="Total invocations"
            value={fmt(stats.agents.invocations)}
            tone={stats.agents.invocations > 0 ? 'accent' : 'dim'}
          />
        </StatRow>
        <Breakdown title="By subagent type" rows={stats.agents.by_type} />
        <Breakdown title="Task operations" rows={stats.agents.task_ops} />
      </Card>

      <Card title="Tokens" subtitle="Summed over assistant messages">
        <StatRow>
          <Stat label="Input" value={fmt(stats.tokens.input)} />
          <Stat label="Output" value={fmt(stats.tokens.output)} tone="accent" />
          <Stat label="Cache read" value={fmt(stats.tokens.cache_read)} />
          <Stat label="Cache write" value={fmt(stats.tokens.cache_creation)} />
        </StatRow>
      </Card>

      <Card title="Tools" subtitle="tool_use invocations across the project">
        <Breakdown title="" rows={stats.tools} emptyLabel="No tool calls recorded." />
      </Card>

      <Card title="Models">
        <Breakdown
          title=""
          rows={stats.models}
          emptyLabel="No model recorded."
        />
      </Card>

      <Card title="Activity span">
        <KV k="First message" v={fmtTs(stats.activity.first_timestamp)} />
        <KV k="Last message" v={fmtTs(stats.activity.last_timestamp)} />
        <KV k="Total turn time" v={fmtDuration(stats.turns.total_duration_ms)} />
      </Card>
    </ScrollView>
  );
}

function Breakdown({
  title,
  rows,
  emptyLabel = '— none —',
}: {
  title: string;
  rows: NameCount[];
  emptyLabel?: string;
}) {
  return (
    <View style={styles.breakdown}>
      {title ? <Text style={styles.breakdownTitle}>{title}</Text> : null}
      {rows.length === 0 ? (
        <Text style={styles.empty}>{emptyLabel}</Text>
      ) : (
        rows.map((r) => (
          <View key={r.name} style={styles.barRow}>
            <Text style={styles.barName} numberOfLines={1}>
              {r.name}
            </Text>
            <Text style={styles.barCount}>{fmt(r.count)}</Text>
          </View>
        ))
      )}
    </View>
  );
}

function KV({ k, v }: { k: string; v: string }) {
  return (
    <View style={styles.kvRow}>
      <Text style={styles.kvKey}>{k}</Text>
      <Text style={styles.kvVal} selectable>
        {v}
      </Text>
    </View>
  );
}

function fmt(n: number): string {
  return (n ?? 0).toLocaleString('en-US');
}

function fmtDuration(ms: number): string {
  if (!ms) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}m ${rem}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function fmtTs(ts: string | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return ts;
  return d.toLocaleString();
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: theme.spacing.xl },
  content: { gap: theme.spacing.lg, paddingBottom: theme.spacing.xl } as any,
  center: { padding: theme.spacing.xl, alignItems: 'center' },
  error: { color: theme.colors.danger, fontFamily: theme.font.mono },
  empty: { color: theme.colors.textDim, fontSize: 13, paddingVertical: theme.spacing.sm },
  breakdown: { marginTop: theme.spacing.md },
  breakdownTitle: {
    color: theme.colors.textDim,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: theme.spacing.sm,
    marginTop: theme.spacing.md,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  barName: {
    color: theme.colors.text,
    fontSize: 13,
    fontFamily: theme.font.mono,
    flex: 1,
    marginRight: theme.spacing.md,
  },
  barCount: { color: theme.colors.accentText, fontSize: 13, fontWeight: '600' },
  kvRow: {
    flexDirection: 'row',
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.md,
  } as any,
  kvKey: { color: theme.colors.textDim, fontSize: 13, width: 140 },
  kvVal: { color: theme.colors.text, fontSize: 13, flex: 1 },
});
