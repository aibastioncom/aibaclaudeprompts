import React from 'react';
import { Pressable, Text, StyleSheet, ActivityIndicator, View } from 'react-native';
import { theme } from '../theme';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

type Props = {
  label: string;
  onPress: () => void;
  variant?: Variant;
  loading?: boolean;
  disabled?: boolean;
  size?: 'sm' | 'md';
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  size = 'md',
}: Props) {
  const v = variantStyles[variant];
  const isDisabled = disabled || loading;

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      style={(state: any) => [
        styles.base,
        size === 'sm' && styles.sm,
        v.bg,
        state.hovered && v.hoverBg,
        state.pressed && v.pressBg,
        isDisabled && styles.disabled,
      ]}
    >
      <View style={styles.row}>
        {loading && (
          <ActivityIndicator
            size="small"
            color={isDisabled ? theme.colors.textDim : v.text.color}
            style={styles.spinner}
          />
        )}
        <Text
          style={[
            styles.text,
            size === 'sm' && styles.textSm,
            v.text,
            isDisabled && styles.textDisabled,
          ]}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md - 2,
    borderRadius: theme.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 38,
    transitionDuration: '120ms',
  } as any,
  sm: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm - 2,
    minHeight: 30,
  },
  row: { flexDirection: 'row', alignItems: 'center' },
  spinner: { marginRight: theme.spacing.sm },
  text: { fontSize: 14, fontWeight: '600' },
  textSm: { fontSize: 12 },
  disabled: {
    backgroundColor: theme.colors.accentDim,
    borderColor: 'transparent',
    borderWidth: 0,
  },
  textDisabled: { color: theme.colors.textDim },
});

const variantStyles: Record<Variant, { bg: any; hoverBg: any; pressBg: any; text: any }> = {
  primary: {
    bg: { backgroundColor: theme.colors.accent },
    hoverBg: { backgroundColor: theme.colors.accentHover },
    pressBg: { backgroundColor: theme.colors.accentPress },
    text: { color: theme.colors.onAccent },
  },
  secondary: {
    bg: { backgroundColor: theme.colors.accentDim, borderWidth: 0 },
    hoverBg: { backgroundColor: theme.colors.accentDimHover },
    pressBg: { backgroundColor: theme.colors.accentDimPress },
    text: { color: theme.colors.accentText },
  },
  ghost: {
    bg: { backgroundColor: 'transparent' },
    hoverBg: { backgroundColor: theme.colors.panelAlt },
    pressBg: { backgroundColor: theme.colors.panel },
    text: { color: theme.colors.textDim },
  },
  danger: {
    bg: { backgroundColor: theme.colors.danger },
    hoverBg: { backgroundColor: theme.colors.dangerHover },
    pressBg: { backgroundColor: theme.colors.dangerPress },
    text: { color: theme.colors.onDanger },
  },
};
