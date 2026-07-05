import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { theme } from '../theme';
import { Button } from './Button';

type Crumb = { label: string; onPress?: () => void };

type Props = {
  crumbs: Crumb[];
  left?: React.ReactNode;
  right?: React.ReactNode;
};

export function Header({ crumbs, left, right }: Props) {
  return (
    <View style={styles.bar}>
      {left && <View style={styles.leftSlot}>{left}</View>}
      <View style={styles.left}>
        <Text style={styles.brand}>claudeprompts</Text>
        <Text style={styles.tagline}>Prompts · spend · context — one place</Text>
        <View style={styles.crumbs}>
          {crumbs.map((c, i) => (
            <View key={i} style={styles.crumbItem}>
              {i > 0 && <Text style={styles.sep}>›</Text>}
              {c.onPress ? (
                <Button label={c.label} variant="ghost" size="sm" onPress={c.onPress} />
              ) : (
                <Text style={styles.crumbCurrent}>{c.label}</Text>
              )}
            </View>
          ))}
        </View>
      </View>
      <View style={styles.right}>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.lg,
    paddingHorizontal: theme.spacing.xl,
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.panel,
  },
  leftSlot: { flexDirection: 'row', alignItems: 'center', marginRight: theme.spacing.lg } as any,
  left: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: theme.spacing.lg } as any,
  right: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm } as any,
  brand: {
    color: theme.colors.text,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  tagline: { color: theme.colors.textDim, fontSize: 12 },
  crumbs: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs } as any,
  crumbItem: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs } as any,
  sep: { color: theme.colors.textDim, marginHorizontal: theme.spacing.xs },
  crumbCurrent: {
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '600',
    paddingHorizontal: theme.spacing.sm,
  },
});
