import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Linking, SafeAreaView, StatusBar, StyleSheet, Text, View } from 'react-native';

import { applyTheme, loadThemeMode, saveThemeMode, theme, ThemeMode, ThemeModeContext } from './src/theme';
import { Header } from './src/components/Header';
import { Toast, ToastKind, ToastState } from './src/components/Toast';
import { Button } from './src/components/Button';

import { ProjectsScreen } from './src/screens/ProjectsScreen';
import { ProjectStatsScreen } from './src/screens/ProjectStatsScreen';
import { SessionsScreen } from './src/screens/SessionsScreen';
import { SessionDetailScreen } from './src/screens/SessionDetailScreen';

import { api, Project, Session, VERSION } from './src/api';
import { SettingsProvider } from './src/settings';
import './src/theme.css';

type ViewState =
  | { name: 'projects' }
  | { name: 'sessions'; project: Project }
  | { name: 'stats'; project: Project }
  | { name: 'detail'; project: Project; session: Session };

export default function App() {
  return (
    <SettingsProvider>
      <AppInner />
    </SettingsProvider>
  );
}

function AppInner() {
  const [view, setView] = useState<ViewState>({ name: 'projects' });
  // Forward-navigation stack — populated when goBack runs, drained by
  // goForward. Any fresh navigation (clicking a project/session/crumb)
  // clears it, mirroring browser history semantics.
  const [forwardStack, setForwardStack] = useState<ViewState[]>([]);
  const [toast, setToast] = useState<ToastState>(null);
  const [healthy, setHealthy] = useState<boolean | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>(loadThemeMode);

  // Apply theme synchronously before paint so the first frame is correct.
  useLayoutEffect(() => {
    applyTheme(themeMode);
  }, [themeMode]);

  useEffect(() => {
    api
      .health()
      .then(() => setHealthy(true))
      .catch(() => setHealthy(false));
  }, []);

  const toggleTheme = useCallback(
    () =>
      setThemeMode((m) => {
        const next = m === 'dark' ? 'light' : 'dark';
        saveThemeMode(next);
        return next;
      }),
    [],
  );

  // Fresh navigation — clears the forward stack like a browser does.
  const navigate = useCallback((next: ViewState) => {
    setView(next);
    setForwardStack([]);
  }, []);

  const goBack = useCallback(() => {
    setView((v) => {
      let prev: ViewState | null = null;
      if (v.name === 'detail') prev = { name: 'sessions', project: v.project };
      else if (v.name === 'stats') prev = { name: 'sessions', project: v.project };
      else if (v.name === 'sessions') prev = { name: 'projects' };
      if (!prev) return v;
      setForwardStack((f) => [...f, v]);
      return prev;
    });
  }, []);

  const goForward = useCallback(() => {
    setForwardStack((f) => {
      if (f.length === 0) return f;
      setView(f[f.length - 1]);
      return f.slice(0, -1);
    });
  }, []);

  // Mouse side buttons — button 3 = back, button 4 = forward. Hook them
  // into the tagged-union router instead of letting the browser navigate
  // away. mousedown is used because some browsers initiate navigation on
  // mousedown for these buttons and don't fire 'click'/'auxclick' reliably.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3) {
        if (view.name === 'projects') return; // nothing to go back to in-app
        e.preventDefault();
        goBack();
      } else if (e.button === 4) {
        if (forwardStack.length === 0) return; // nothing to go forward to
        e.preventDefault();
        goForward();
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    return () => window.removeEventListener('mousedown', onMouseDown);
  }, [view.name, forwardStack.length, goBack, goForward]);

  const notify = useCallback((kind: ToastKind, text: string) => {
    setToast({ kind, text, key: Date.now() });
  }, []);

  const crumbs = (() => {
    const c: { label: string; onPress?: () => void }[] = [
      {
        label: 'Projects',
        onPress: view.name === 'projects' ? undefined : () => navigate({ name: 'projects' }),
      },
    ];
    if (view.name === 'sessions' || view.name === 'detail' || view.name === 'stats') {
      c.push({
        label: view.project.name,
        onPress:
          view.name === 'sessions'
            ? undefined
            : () => navigate({ name: 'sessions', project: view.project }),
      });
    }
    if (view.name === 'detail') {
      c.push({ label: view.session.session_name });
    }
    if (view.name === 'stats') {
      c.push({ label: 'Stats' });
    }
    return c;
  })();

  const screen = (
    <SafeAreaView style={styles.root}>
      <StatusBar
        barStyle={themeMode === 'dark' ? 'light-content' : 'dark-content'}
        backgroundColor={theme.colors.nav}
      />

      <Header
        crumbs={crumbs}
        left={
          view.name !== 'projects' && (
            <Button
              label="‹ Back"
              variant="secondary"
              size="sm"
              onPress={goBack}
            />
          )
        }
        right={
          <View style={styles.headerRight}>
            <Text style={styles.madeBy}>made by</Text>
            <Button
              label="aibastion.com ↗"
              variant="primary"
              size="sm"
              onPress={() => Linking.openURL('https://www.aibastion.com')}
            />
            <Text style={styles.version}>v{VERSION}</Text>
            <HealthDot healthy={healthy} />
            <Button
              label={themeMode === 'dark' ? 'Light mode' : 'Dark mode'}
              variant="secondary"
              size="sm"
              onPress={toggleTheme}
            />
          </View>
        }
      />

      <View style={styles.body}>
        {healthy === false && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>
              Backend not reachable. Start it with{'  '}
              <Text style={styles.bannerCode}>
                cd aibaclaudeprompts/backend && .venv/bin/uvicorn app:app --port 8765
              </Text>
            </Text>
          </View>
        )}

        {view.name === 'projects' && (
          <ProjectsScreen
            onPick={(p) => navigate({ name: 'sessions', project: p })}
            onStats={(p) => navigate({ name: 'stats', project: p })}
            notify={notify}
          />
        )}

        {view.name === 'stats' && <ProjectStatsScreen project={view.project} />}

        {view.name === 'sessions' && (
          <SessionsScreen
            project={view.project}
            onPick={(s) =>
              navigate({ name: 'detail', project: view.project, session: s })
            }
            notify={notify}
          />
        )}

        {view.name === 'detail' && (
          <SessionDetailScreen
            // Remount on session change (fork links jump detail → detail)
            // so per-session tab state doesn't leak across sessions.
            key={view.session.session_id}
            session={view.session}
            notify={notify}
            projectName={view.project.name}
            onOpenSession={(s) =>
              navigate({ name: 'detail', project: view.project, session: s })
            }
          />
        )}
      </View>

      <Toast state={toast} onDone={() => setToast(null)} />
    </SafeAreaView>
  );
  return <ThemeModeContext.Provider value={themeMode}>{screen}</ThemeModeContext.Provider>;
}

function HealthDot({ healthy }: { healthy: boolean | null }) {
  const color =
    healthy === null
      ? theme.colors.textDim
      : healthy
        ? theme.colors.success
        : theme.colors.danger;
  const label =
    healthy === null ? 'connecting…' : healthy ? 'backend up' : 'backend down';
  return (
    <View style={styles.health}>
      <View style={[styles.healthDot, { backgroundColor: color }]} />
      <Text style={styles.healthLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.bg },
  body: { flex: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md } as any,
  madeBy: { color: theme.colors.textDim, fontSize: 12, fontStyle: 'italic' },
  version: { color: theme.colors.textDim, fontSize: 12, fontFamily: theme.font.mono },
  health: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm } as any,
  healthDot: { width: 8, height: 8, borderRadius: 4 },
  healthLabel: { color: theme.colors.textDim, fontSize: 12 },
  banner: {
    backgroundColor: theme.colors.bannerBg,
    borderColor: theme.colors.danger,
    borderWidth: 1,
    padding: theme.spacing.md,
    margin: theme.spacing.lg,
    borderRadius: theme.radius.sm,
  },
  bannerText: { color: theme.colors.bannerText, fontSize: 13, lineHeight: 20 },
  bannerCode: {
    fontFamily: theme.font.mono,
    fontSize: 12,
    backgroundColor: theme.colors.bannerCodeBg,
    paddingHorizontal: 4,
    paddingVertical: 1,
    color: theme.colors.bannerText,
    borderRadius: 3,
  },
});
