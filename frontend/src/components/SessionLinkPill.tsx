import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';
import { Session } from '../api';

// Small accent pill marking a fork / shared-cost link between sessions
// (see Session.continued_in etc. in api.ts). Clickable when onPress is
// given — used both in the sessions list and the session detail view.
export function SessionLinkPill({
  label,
  onPress,
}: {
  label: string;
  onPress?: () => void;
}) {
  if (!onPress) {
    return (
      <View style={styles.pill}>
        <Text style={styles.text}>{label}</Text>
      </View>
    );
  }
  return (
    <Pressable
      onPress={(e: any) => {
        // Pills sit inside a clickable session row — don't also open
        // the row's own session.
        e?.stopPropagation?.();
        onPress();
      }}
      accessibilityRole="link"
      style={(state: any) => [
        styles.pill,
        styles.pillLink,
        state.hovered && styles.pillHover,
        state.pressed && styles.pillPress,
      ]}
    >
      <Text style={[styles.text, styles.textLink]}>{label} ›</Text>
    </Pressable>
  );
}

export type SessionLink = { kind: 'from' | 'in' | 'cost'; id: string; label: string };

// The links worth showing for a session, in reading order: where it was
// forked from, where it continues, and (if it differs from the fork
// target) which session its shared cost is counted in.
export function sessionLinks(s: Session): SessionLink[] {
  const out: SessionLink[] = [];
  const short = (id: string) => id.slice(0, 8);
  if (s.continued_from) {
    out.push({ kind: 'from', id: s.continued_from, label: `⑂ fork of ${short(s.continued_from)}` });
  }
  if (s.continued_in) {
    out.push({ kind: 'in', id: s.continued_in, label: `⑂ continued in ${short(s.continued_in)}` });
  }
  if (s.cost_counted_in && s.cost_counted_in !== s.continued_in) {
    out.push({ kind: 'cost', id: s.cost_counted_in, label: `$ counted in ${short(s.cost_counted_in)}` });
  }
  return out;
}

const styles = StyleSheet.create({
  pill: {
    backgroundColor: theme.colors.accentDim,
    borderWidth: 1,
    borderColor: theme.colors.accent,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
    borderRadius: theme.radius.sm,
  } as any,
  pillLink: { cursor: 'pointer' } as any,
  pillHover: { backgroundColor: theme.colors.accentDimHover },
  pillPress: { opacity: 0.7 },
  text: {
    color: theme.colors.accentText,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  textLink: { textDecorationLine: 'underline' },
});
