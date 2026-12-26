import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleProp, StyleSheet, Text, TextStyle, View } from 'react-native';
import { theme } from '../theme';
import { api } from '../api';

// Self-contained: renders a clickable path and owns the modal that shows
// its content, so any screen can drop this in without lifting state.
export function FilePathLink({ path, style }: { path: string; style?: StyleProp<TextStyle> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable onPress={() => setOpen(true)}>
        {(state: any) => (
          <Text
            style={[style, linkStyles.link, state.hovered && linkStyles.linkHover]}
            selectable
          >
            {path}
          </Text>
        )}
      </Pressable>
      <FileContentModal path={open ? path : null} onClose={() => setOpen(false)} />
    </>
  );
}

const linkStyles = StyleSheet.create({
  link: { textDecorationLine: 'underline' },
  linkHover: { color: theme.colors.accentText },
});

type Props = {
  path: string | null;
  onClose: () => void;
};

export function FileContentModal({ path, onClose }: Props) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    setContent(null);
    setError(null);
    setLoading(true);
    api
      .readFile(path)
      .then((res) => {
        if (!cancelled) setContent(res.content);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  return (
    <Modal visible={path != null} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.panel} onPress={(e: any) => e.stopPropagation?.()}>
          <View style={styles.header}>
            <Text style={styles.path} selectable numberOfLines={1}>
              {path}
            </Text>
            <Pressable
              onPress={onClose}
              style={(state: any) => [styles.closeBtn, state.hovered && styles.closeBtnHover]}
            >
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
          </View>
          <ScrollView style={styles.body}>
            {loading && <ActivityIndicator color={theme.colors.accent} />}
            {error && <Text style={styles.error}>{error}</Text>}
            {content != null && (
              <Text style={styles.content} selectable>
                {content}
              </Text>
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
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
    maxWidth: 900,
    maxHeight: '85%',
  } as any,
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    padding: theme.spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  } as any,
  path: {
    flex: 1,
    color: theme.colors.text,
    fontFamily: theme.font.mono,
    fontSize: 12,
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
  body: {
    padding: theme.spacing.lg,
  },
  content: {
    color: theme.colors.text,
    fontFamily: theme.font.mono,
    fontSize: 12,
    lineHeight: 18,
  },
  error: { color: theme.colors.danger, fontFamily: theme.font.mono },
});
