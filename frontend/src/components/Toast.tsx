import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';

export type ToastKind = 'success' | 'error' | 'info';

export type ToastState = { kind: ToastKind; text: string; key: number } | null;

type Props = { state: ToastState; onDone: () => void };

export function Toast({ state, onDone }: Props) {
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!state) return;
    Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: 150, useNativeDriver: true }),
      Animated.delay(2400),
      Animated.timing(opacity, { toValue: 0, duration: 250, useNativeDriver: true }),
    ]).start(() => onDone());
  }, [state?.key]);

  if (!state) return null;

  const bg = {
    success: theme.colors.success,
    error: theme.colors.danger,
    info: theme.colors.accent,
  }[state.kind];

  return (
    <Animated.View style={[styles.wrap, { opacity }]}>
      <View style={[styles.toast, { borderColor: bg }]}>
        <View style={[styles.dot, { backgroundColor: bg }]} />
        <Text style={styles.text}>{state.text}</Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    bottom: theme.spacing.xl,
    right: theme.spacing.xl,
    zIndex: 999,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.panel,
    borderWidth: 1,
    borderRadius: theme.radius.md,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
    gap: theme.spacing.md,
    minWidth: 240,
    maxWidth: 480,
  } as any,
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: { color: theme.colors.text, fontSize: 13, flexShrink: 1 },
});
