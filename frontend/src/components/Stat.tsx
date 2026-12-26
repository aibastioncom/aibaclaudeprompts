import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';

// A single big-number stat tile. Extracted from SessionDetailScreen so the
// ProjectStatsScreen can reuse it.
export function Stat({
  label,
  value,
  hint,
  tone = 'dim',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'accent' | 'dim';
}) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text
        style={[
          styles.statValue,
          tone === 'accent' && { color: theme.colors.accentText },
        ]}
      >
        {value}
      </Text>
      {hint && <Text style={styles.statHint}>{hint}</Text>}
    </View>
  );
}

// Flex-wrap row of Stat tiles.
export function StatRow({ children }: { children: React.ReactNode }) {
  return <View style={styles.statRow}>{children}</View>;
}

const styles = StyleSheet.create({
  statRow: { flexDirection: 'row', gap: theme.spacing.lg, flexWrap: 'wrap' } as any,
  stat: {
    flex: 1,
    minWidth: 180,
    backgroundColor: theme.colors.bg,
    borderRadius: theme.radius.md,
    padding: theme.spacing.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  statLabel: {
    color: theme.colors.textDim,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: theme.spacing.sm,
  },
  statValue: { color: theme.colors.text, fontSize: 26, fontWeight: '700' },
  statHint: { color: theme.colors.textDim, fontSize: 11, marginTop: theme.spacing.xs },
});
