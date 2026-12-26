import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { theme } from '../theme';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Stat, StatRow } from '../components/Stat';
import { FilePathLink } from '../components/FileContentModal';
import { ReportButton } from '../components/ReportButton';
import { SessionLinkPill } from '../components/SessionLinkPill';
import {
  api,
  CombinedSession,
  ContextUsage,
  CostFileMeta,
  FileMeta,
  Session,
  StatusInfo,
  TrackingMode,
  LiveQuota,
  LiveQuotaWindow,
  UsageFileMeta,
  UsageInfo,
} from '../api';
import { ToastKind } from '../components/Toast';
import { copyToClipboard } from '../clipboard';
import { repairMojibake } from '../textRepair';
import { useSettings } from '../settings';

type Notify = (kind: ToastKind, text: string) => void;

type Props = {
  session: Session;
  notify: Notify;
  // Project dirname, used to look up fork/linked sessions (ForkCard).
  projectName: string;
  // Navigate to another session of the same project (fork links).
  onOpenSession: (s: Session) => void;
};

// A single 'spend' tab covers both /cost and /usage — they're accounted
// identically (same delta/cumulative/reset math), so the tracking-mode
// toggle just decides which paste workflow the tab renders, not its name.
type Tab = 'overview' | 'prompts' | 'spend' | 'context' | 'export';

const NO_NAME_SENTINEL = '<no session name>';

export function SessionDetailScreen({ session, notify, projectName, onOpenSession }: Props) {
  const { trackingMode } = useSettings();
  const [tab, setTab] = useState<Tab>('overview');
  const [combined, setCombined] = useState<CombinedSession | null>(null);
  const [combinedErr, setCombinedErr] = useState<string | null>(null);
  // Latest /usage snapshot (quota % + models) and its cumulative notional
  // cost. Fetched unconditionally regardless of tracking mode — totals
  // always combine both signals, the toggle only picks which paste
  // workflow the Spend tab renders (CostTab vs UsageTab), see combined
  // `spend` below.
  const [usageInfo, setUsageInfo] = useState<UsageInfo | null>(null);
  const [usageTotal, setUsageTotal] = useState<number | null>(null);
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const hasName = session.session_name !== NO_NAME_SENTINEL;

  useEffect(() => {
    setCombined(null);
    setCombinedErr(null);
    api
      .getCombined(session.session_id)
      .then(setCombined)
      .catch((e) => setCombinedErr(String(e)));
  }, [session.session_id, version]);

  const subscription = trackingMode === 'subscription';

  useEffect(() => {
    api
      .getUsage(session.session_id)
      .then((d) => {
        setUsageInfo(d.latest_usage);
        setUsageTotal(d.total);
      })
      .catch(() => {
        setUsageInfo(null);
        setUsageTotal(null);
      });
  }, [session.session_id, version]);

  // Combined spend across both signals — cost cumulative ($) + usage
  // cumulative (notional $) — so no total ever hides a contribution just
  // because the toggle points at the other tab.
  const hasSpend = combined != null || usageTotal != null;
  const spend = (combined?.total ?? 0) + (usageTotal ?? 0);

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: theme.spacing.xl }}>
      {!hasName && <NoNameWarning />}
      <Card
        title={session.session_name}
        subtitle={session.session_id}
        right={
          <View style={styles.metaRight}>
            <ReportButton
              sessionId={session.session_id}
              size="md"
              label="Generate report"
              notify={notify}
            />
            <View style={styles.metaPillsRow}>
              <MetaPill label="prompts" value={combined ? String(combined.prompts.length) : '…'} />
              <MetaPill
                label="spend"
                value={hasSpend ? `$${spend.toFixed(4)}` : '…'}
                tone={hasSpend && spend > 0 ? 'accent' : 'dim'}
              />
              {usageInfo?.week_percent != null && (
                <MetaPill
                  label="week"
                  value={`${usageInfo.week_percent}%`}
                  tone="accent"
                />
              )}
              <MetaPill
                label="context"
                value={
                  combined?.context
                    ? `${combined.context.used}/${combined.context.total} (${combined.context.percent}%)`
                    : '—'
                }
                tone={combined?.context ? 'accent' : 'dim'}
              />
            </View>
          </View>
        }
      >
        <Tabs current={tab} onPick={setTab} />
      </Card>
      <ForkCard session={session} projectName={projectName} onOpenSession={onOpenSession} />

      {tab === 'overview' && (
        <OverviewTab
          combined={combined}
          error={combinedErr}
          session={session}
          usageInfo={usageInfo}
          usageTotal={usageTotal}
          reloadKey={version}
          onAfterSave={reload}
          notify={notify}
          hasName={hasName}
        />
      )}
      {tab === 'prompts' && (
        <PromptsTab session={session} reloadKey={version} onAfterSave={reload} notify={notify} />
      )}
      {tab === 'spend' && <MetricModeToggle />}
      {tab === 'spend' && !subscription && (
        <CostTab
          session={session}
          reloadKey={version}
          onAfterSave={reload}
          notify={notify}
          hasName={hasName}
        />
      )}
      {tab === 'spend' && subscription && (
        <UsageTab
          session={session}
          reloadKey={version}
          onAfterSave={reload}
          notify={notify}
          hasName={hasName}
        />
      )}
      {tab === 'context' && (
        <ContextTab
          session={session}
          reloadKey={version}
          onAfterSave={reload}
          notify={notify}
          hasName={hasName}
        />
      )}
      {tab === 'export' && <ExportTab combined={combined} />}
    </ScrollView>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// tabs strip
// ─────────────────────────────────────────────────────────────────────────

function Tabs({
  current,
  onPick,
}: {
  current: Tab;
  onPick: (t: Tab) => void;
}) {
  // /cost and /usage are accounted identically now, so there's one "Spend"
  // tab regardless of tracking mode — the in-tab MetricModeToggle decides
  // which paste workflow (Cost vs Usage) it renders.
  const tabs: { key: Tab; label: string }[] = [
    { key: 'overview', label: 'Overview' },
    { key: 'prompts', label: 'Prompts' },
    { key: 'spend', label: 'Spend' },
    { key: 'context', label: 'Context' },
    { key: 'export', label: 'Export' },
  ];
  return (
    <View style={styles.tabs}>
      {tabs.map((t) => {
        const active = t.key === current;
        return (
          <Pressable
            key={t.key}
            onPress={() => onPick(t.key)}
            style={({ hovered }: any) => [
              styles.tab,
              active && styles.tabActive,
              !active && hovered && styles.tabHover,
            ]}
          >
            <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// Inline tracking-mode switch shown at the top of the Spend tab so the user
// can flip between API and subscription billing without leaving the
// session. Writes through the global setting (useSettings), shared with
// the sessions list. /cost and /usage are accounted identically — this
// only picks which paste workflow the Spend tab renders.
function MetricModeToggle() {
  const { trackingMode, setTrackingMode, saving } = useSettings();
  const options: {
    key: TrackingMode;
    icon: string;
    title: string;
    description: React.ReactNode;
  }[] = [
    {
      key: 'api',
      icon: '🔑',
      title: 'API',
      description: (
        <>
          Pay-as-you-go billing. Tracks $ spend from <Mono>/cost</Mono> (an alias of <Mono>/usage</Mono>).
        </>
      ),
    },
    {
      key: 'subscription',
      icon: '⭐',
      title: 'Subscription',
      description: (
        <>
          Pro/Max plan. Tracks quota % and notional $ from <Mono>/usage</Mono> (same screen as <Mono>/cost</Mono>, plus plan bars).
        </>
      ),
    },
  ];
  return (
    <View style={styles.modeToggle}>
      <Text style={styles.modeToggleLabel}>Tracking mode</Text>
      <View style={styles.modeCardRow}>
        {options.map((o) => {
          const active = o.key === trackingMode;
          return (
            <Pressable
              key={o.key}
              onPress={() => {
                if (!active) void setTrackingMode(o.key);
              }}
              disabled={saving}
              style={(state: any) => [
                styles.modeCard,
                active && styles.modeCardActive,
                !active && state.hovered && styles.modeCardHover,
              ]}
            >
              <View style={styles.modeCardHead}>
                <Text style={styles.modeCardIcon}>{o.icon}</Text>
                <Text style={[styles.modeCardTitle, active && styles.modeCardTitleActive]}>
                  {o.title}
                </Text>
                <View style={[styles.modeCardDot, active && styles.modeCardDotActive]}>
                  {active && <Text style={styles.modeCardDotTick}>✓</Text>}
                </View>
              </View>
              <Text style={styles.modeCardDesc}>{o.description}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function NoNameWarning() {
  return (
    <Card title="Session has no name" style={styles.warnCard}>
      <Text style={styles.warnText}>
        This session is unnamed (<Mono>{NO_NAME_SENTINEL}</Mono>). Saved prompt /
        cost / context files use the session name in their filename, so saving
        is disabled until you set one.
      </Text>
      <Text style={styles.warnText}>
        In Claude Code, run <Mono>/rename</Mono> to give this session a name,
        then refresh.
      </Text>
    </Card>
  );
}

function MetaPill({
  label,
  value,
  tone = 'dim',
}: {
  label: string;
  value: string;
  tone?: 'accent' | 'dim';
}) {
  return (
    <View
      style={[
        styles.pill,
        { borderColor: tone === 'accent' ? theme.colors.accent : theme.colors.border },
      ]}
    >
      <Text style={styles.pillLabel}>{label}</Text>
      <Text
        style={[
          styles.pillValue,
          tone === 'accent' && { color: theme.colors.accentText },
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Overview
// ─────────────────────────────────────────────────────────────────────────

function OverviewTab({
  combined,
  error,
  session,
  usageInfo,
  usageTotal,
  reloadKey,
  onAfterSave,
  notify,
  hasName,
}: {
  combined: CombinedSession | null;
  error: string | null;
  session: Session;
  usageInfo: UsageInfo | null;
  usageTotal: number | null;
  reloadKey: number;
  onAfterSave: () => void;
  notify: Notify;
  hasName: boolean;
}) {
  if (error) {
    return (
      <Card title="Failed to load combined view">
        <Text style={styles.error}>{error}</Text>
      </Card>
    );
  }
  if (!combined) {
    return (
      <Card title="Loading…">
        <ActivityIndicator color={theme.colors.accent} />
      </Card>
    );
  }

  // Combined spend across both signals — never hide either contribution
  // behind the tracking-mode toggle.
  const spend = combined.total + (usageTotal ?? 0);
  const hasUsageData =
    usageInfo != null &&
    (usageInfo.session_percent != null || usageInfo.week_percent != null);

  return (
    <>
      <Card title="At a glance">
        <StatRow>
          <Stat
            label="Prompts"
            value={String(combined.prompts.length)}
            hint="user prompts in .jsonl"
            tone="accent"
          />
          <Stat
            label="Total spend"
            value={`$${spend.toFixed(4)}`}
            hint={
              combined.cost_source && usageTotal != null
                ? 'cost + usage captures combined'
                : combined.cost_source
                  ? 'from latest /cost capture'
                  : usageTotal != null
                    ? 'from /usage captures (notional)'
                    : 'no /cost or /usage saved yet'
            }
            tone={spend > 0 ? 'accent' : 'dim'}
          />
          {usageInfo?.week_percent != null && (
            <Stat
              label="Weekly limit"
              value={`${usageInfo.week_percent}%`}
              hint={usageInfo.week_reset ? `resets ${usageInfo.week_reset}` : undefined}
              tone="accent"
            />
          )}
          <Stat
            label="Context window"
            value={
              combined.context
                ? `${combined.context.used} / ${combined.context.total}`
                : '—'
            }
            hint={
              combined.context
                ? `${combined.context.percent}% used`
                : 'no /context saved yet'
            }
            tone={combined.context ? 'accent' : 'dim'}
          />
        </StatRow>
      </Card>

      {hasUsageData && (
        <Card title="Subscription usage" subtitle="From the latest /usage capture">
          <QuotaBar
            label="Current session"
            percent={usageInfo!.session_percent}
            reset={usageInfo!.session_reset}
          />
          <QuotaBar
            label="Current week (all models)"
            percent={usageInfo!.week_percent}
            reset={usageInfo!.week_reset}
          />
        </Card>
      )}

      <StatusCard
        session={session}
        reloadKey={reloadKey}
        onAfterSave={onAfterSave}
        notify={notify}
        hasName={hasName}
      />

      <Card title="Source files">
        <KV k="Session file" v={session.file} path={session.file} mono />
        <KV
          k="Latest /cost"
          v={combined.cost_source ?? '— none —'}
          path={combined.cost_source}
          mono
          dim={!combined.cost_source}
        />
        <KV
          k="Latest /context"
          v={combined.context_source ?? '— none —'}
          path={combined.context_source}
          mono
          dim={!combined.context_source}
        />
      </Card>

      {combined.context?.human_readable && (
        <Card
          title="Context breakdown"
          subtitle="Raw /context output as Claude Code printed it"
        >
          <View style={styles.codeBlock}>
            <Text style={styles.code} selectable>
              {combined.context.human_readable}
            </Text>
          </View>
        </Card>
      )}
    </>
  );
}

// Fork / shared-cost info for one session. Claude Code can continue a
// session under a new id (the fork keeps the name and copies history), or
// leave a title-only stub; same-named sessions share one cost sidecar set,
// counted once on the owner (backend _annotate_session_links). Fetches the
// project's session list so the links carry names and fresh fields, and
// renders nothing for an ordinary, unlinked session.
function ForkCard({
  session,
  projectName,
  onOpenSession,
}: {
  session: Session;
  projectName: string;
  onOpenSession: (s: Session) => void;
}) {
  const [all, setAll] = useState<Session[] | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .sessions(projectName)
      .then((list) => alive && setAll(list))
      .catch(() => alive && setAll(null));
    return () => {
      alive = false;
    };
  }, [projectName, session.session_id]);

  // Prefer the freshly fetched entry (it may have been forked since the
  // list that opened this view was loaded).
  const self = all?.find((x) => x.session_id === session.session_id) ?? session;
  const byId = (id: string | null | undefined) =>
    id ? all?.find((x) => x.session_id === id) ?? null : null;
  const parent = byId(self.continued_from);
  const child = byId(self.continued_in);
  const owner = byId(self.cost_counted_in);
  const sharing = (self.shares_cost_with ?? []).map(byId).filter(Boolean) as Session[];

  if (!self.continued_from && !self.continued_in && !self.cost_counted_in && sharing.length === 0) {
    return null;
  }

  const label = (s: Session) =>
    `${s.session_name} · ${s.session_id.slice(0, 8)}${s.is_stub ? ' (stub)' : ''}`;

  return (
    <Card title="Forked session" subtitle="Same conversation under more than one session ID">
      {self.continued_in && (
        <View style={styles.forkRow}>
          <Text style={styles.forkText}>
            ⑂ This session was continued in a new session. Newer work is there.
          </Text>
          {child ? (
            <Button
              label={`Open continuation: ${label(child)} →`}
              size="sm"
              onPress={() => onOpenSession(child)}
            />
          ) : (
            <Text style={styles.forkId}>{self.continued_in}</Text>
          )}
        </View>
      )}
      {self.continued_from && (
        <View style={styles.forkRow}>
          <Text style={styles.forkText}>
            ⑂ This session is a fork of an earlier session. Its history up to the fork was
            copied from there.
          </Text>
          {parent ? (
            <Button
              label={`← Open original: ${label(parent)}`}
              size="sm"
              variant="secondary"
              onPress={() => onOpenSession(parent)}
            />
          ) : (
            <Text style={styles.forkId}>{self.continued_from}</Text>
          )}
        </View>
      )}
      {self.cost_counted_in ? (
        <View style={styles.forkRow}>
          <Text style={styles.forkText}>
            $ This session shares its saved /cost captures with another session (same name). The
            spend shown here is that shared figure. It is counted once in the project total, on
            the other session, not added again here.
          </Text>
          {owner && self.cost_counted_in !== self.continued_in && (
            <Button
              label={`Open cost owner: ${label(owner)} →`}
              size="sm"
              variant="secondary"
              onPress={() => onOpenSession(owner)}
            />
          )}
        </View>
      ) : (
        sharing.length > 0 && (
          <View style={styles.forkRow}>
            <Text style={styles.forkText}>
              $ Project totals count this session's spend once. These other sessions share the
              same name, so they read the same /cost captures:
            </Text>
            <View style={styles.forkLinks}>
              {sharing.map((s) => (
                <SessionLinkPill
                  key={s.session_id}
                  label={label(s)}
                  onPress={() => onOpenSession(s)}
                />
              ))}
            </View>
          </View>
        )
      )}
    </Card>
  );
}

function KV({
  k,
  v,
  mono,
  dim,
  path,
}: {
  k: string;
  v: string;
  mono?: boolean;
  dim?: boolean;
  path?: string | null;
}) {
  const valStyle = [
    styles.kvVal,
    mono && { fontFamily: theme.font.mono, fontSize: 12 },
    dim && { color: theme.colors.textDim },
  ];
  return (
    <View style={styles.kvRow}>
      <Text style={styles.kvKey}>{k}</Text>
      {path ? (
        <FilePathLink path={path} style={valStyle} />
      ) : (
        <Text selectable style={valStyle}>
          {v}
        </Text>
      )}
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Prompts
// ─────────────────────────────────────────────────────────────────────────

function PromptsTab({
  session,
  reloadKey,
  onAfterSave,
  notify,
}: {
  session: Session;
  reloadKey: number;
  onAfterSave: () => void;
  notify: Notify;
}) {
  const [prompts, setPrompts] = useState<string[] | null>(null);
  const [saved, setSaved] = useState<FileMeta[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPrompts(null);
    setError(null);
    api
      .getPrompts(session.session_id)
      .then((d) => {
        setPrompts(d.prompts);
        setSaved(d.saved_files);
      })
      .catch((e) => setError(String(e)));
  }, [session.session_id, reloadKey]);

  const onSave = async () => {
    setSaving(true);
    try {
      const r = await api.savePrompts(session.session_id);
      notify('success', `Saved ${r.saved.name}`);
      onAfterSave();
    } catch (e) {
      notify('error', String(e));
    } finally {
      setSaving(false);
    }
  };

  const totalCount = prompts?.length ?? 0;

  return (
    <>
      <Card
        title="User prompts"
        subtitle={prompts ? `${totalCount} prompt(s) in this session` : 'Loading…'}
        right={
          <View style={styles.actions}>
            <Button
              label="Save prompts to .txt"
              onPress={onSave}
              loading={saving}
            />
          </View>
        }
      >
        {error && <Text style={styles.error}>{error}</Text>}
        {!prompts && !error && <ActivityIndicator color={theme.colors.accent} />}
        {prompts && prompts.length === 0 && (
          <Text style={styles.empty}>No user prompts in this session.</Text>
        )}
        {prompts && prompts.length > 0 && (
          <View>
            {prompts.map((p, i) => (
              <PromptRow key={i} index={i} text={p} />
            ))}
          </View>
        )}
      </Card>

      <SavedFilesCard
        title="Saved prompt files"
        files={saved}
        emptyHint="Press “Save prompts to .txt” above to create one."
      />
    </>
  );
}

// ~10 lines at promptText's fontSize/lineHeight — prompts taller than this
// collapse behind a "Show more" toggle that slides open/closed.
const PROMPT_COLLAPSED_HEIGHT = 200;

function PromptRow({ index, text }: { index: number; text: string }) {
  const [expanded, setExpanded] = useState(false);
  const [fullHeight, setFullHeight] = useState<number | null>(null);
  const anim = useRef(new Animated.Value(PROMPT_COLLAPSED_HEIGHT)).current;

  const overflows = fullHeight != null && fullHeight > PROMPT_COLLAPSED_HEIGHT + 1;

  const onTextLayout = (e: any) => {
    const h = e.nativeEvent.layout.height;
    setFullHeight((prev) => (prev == null ? h : prev));
  };

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    Animated.timing(anim, {
      toValue: next ? fullHeight ?? PROMPT_COLLAPSED_HEIGHT : PROMPT_COLLAPSED_HEIGHT,
      duration: 220,
      useNativeDriver: false,
    }).start();
  };

  return (
    <View style={styles.promptRow}>
      <Text style={styles.promptIdx}>#{index + 1}</Text>
      <View style={{ flex: 1 }}>
        <Animated.View style={{ maxHeight: anim, overflow: 'hidden' }}>
          <Text onLayout={onTextLayout} style={styles.promptText} selectable>
            {text}
          </Text>
        </Animated.View>
        {overflows && (
          <Pressable
            onPress={toggle}
            style={(state: any) => [
              styles.promptToggle,
              state.hovered && styles.promptToggleHover,
            ]}
          >
            <Text style={styles.promptToggleText}>
              {expanded ? '▲ Show less' : '▼ Show more'}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Shared paste classifier. In current Claude Code /cost is just an alias
// for /usage — it's one screen. What differs is the *billing*: API users'
// screen has only the cost line ("Total cost" in older builds, "Estimated
// cost" now), while subscribers' screen adds the plan-quota block
// ("Current session" / "Current week"). So the quota block decides which
// tracking mode a paste belongs to, not which command produced it.
// ─────────────────────────────────────────────────────────────────────────

type PasteIssue =
  | { kind: 'cross'; switchTo: TrackingMode; message: React.ReactNode }
  | { kind: 'unrecognized'; message: string };

const QUOTA_BLOCK_RE = /Current (session|week)/i;
const COST_LINE_RE = /(Total|Estimated) cost/i;

function classifyPaste(trimmed: string, expect: 'cost' | 'usage'): PasteIssue | null {
  if (!trimmed) return null;
  const hasQuota = QUOTA_BLOCK_RE.test(trimmed);
  const hasCostLine = COST_LINE_RE.test(trimmed);

  if (expect === 'cost') {
    if (hasQuota) {
      return {
        kind: 'cross',
        switchTo: 'subscription',
        message: (
          <>
            This looks like subscription output — it has a "Current
            session/week" plan-quota section, which only subscribers' <Mono>/usage</Mono>
            (alias <Mono>/cost</Mono>) screen shows. Save it on the Subscription side instead.
          </>
        ),
      };
    }
    if (!hasCostLine) {
      return {
        kind: 'unrecognized',
        message:
          'Doesn\'t look like /cost or /usage output — expected a "Total cost" or "Estimated cost" line.',
      };
    }
    return null;
  }

  // expect === 'usage'
  if (hasCostLine && !hasQuota) {
    return {
      kind: 'cross',
      switchTo: 'api',
      message: (
        <>
          This looks like API-billing output — it has a cost line but no
          "Current session/week" plan-quota section, which a subscriber's{' '}
          <Mono>/usage</Mono> screen always includes. Save it on the API side instead.
        </>
      ),
    };
  }
  if (!hasQuota) {
    return {
      kind: 'unrecognized',
      message:
        'Doesn\'t look like subscription /usage output — expected a "Current session/week" quota section.',
    };
  }
  return null;
}

function CrossPasteBanner({
  issue,
}: {
  issue: { kind: 'cross'; switchTo: TrackingMode; message: React.ReactNode };
}) {
  const { setTrackingMode } = useSettings();
  const switchLabel = issue.switchTo === 'subscription' ? 'Subscription' : 'API';
  return (
    <View style={styles.crossPasteBanner}>
      <Text style={styles.crossPasteBannerIcon}>⛔</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.crossPasteBannerTitle}>Wrong paste for this tab</Text>
        <Text style={styles.crossPasteBannerBody}>{issue.message}</Text>
        <View style={{ marginTop: theme.spacing.sm, alignSelf: 'flex-start' }}>
          <Button
            label={`Switch to ${switchLabel} mode`}
            variant="secondary"
            size="sm"
            onPress={() => void setTrackingMode(issue.switchTo)}
          />
        </View>
      </View>
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Cost
// ─────────────────────────────────────────────────────────────────────────

function CostTab({
  session,
  reloadKey,
  onAfterSave,
  notify,
  hasName,
}: {
  session: Session;
  reloadKey: number;
  onAfterSave: () => void;
  notify: Notify;
  hasName: boolean;
}) {
  const [latest, setLatest] = useState<(FileMeta & { saved_via: string | null }) | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [saved, setSaved] = useState<CostFileMeta[]>([]);
  const [paste, setPaste] = useState('');
  const [saving, setSaving] = useState(false);
  // User-set: mark the pasted capture as a fresh segment (count its full
  // total, not the delta). For a reset hidden behind an ascending cost.
  const [segmentReset, setSegmentReset] = useState(false);
  // Staleness flags come from /sessions/{sid}/cost so they refresh on
  // reloadKey bumps (e.g. right after a successful save). The session
  // prop's values are a stale snapshot from when the list was fetched —
  // initialize from them so the banner is correct on first paint, then
  // overwrite with fresh values once getCost resolves.
  const [staleFlags, setStaleFlags] = useState({
    cost_stale: !!session.cost_stale,
    cost_missing: !!session.cost_missing,
    prompts_after_cost: session.prompts_after_cost ?? 0,
  });

  useEffect(() => {
    api.getCost(session.session_id).then((d) => {
      setLatest(d.latest);
      setTotal(d.total);
      setSaved(d.saved_files);
      setStaleFlags({
        cost_stale: d.cost_stale,
        cost_missing: d.cost_missing,
        prompts_after_cost: d.prompts_after_cost,
      });
    });
  }, [session.session_id, reloadKey]);

  // Stale = >1 user prompt added to the .jsonl after the latest /cost
  // capture (one trailing "bye"/exit prompt is allowed). Missing = no
  // cost ever saved + >1 real prompts in the .jsonl.
  const staleCost = latest != null && staleFlags.cost_stale;
  const missingCost = latest == null && staleFlags.cost_missing;
  const promptsAfterCost = staleFlags.prompts_after_cost;

  const trimmed = paste.trim();
  const issue = classifyPaste(trimmed, 'cost');

  const onSave = async () => {
    if (!hasName) {
      notify('error', 'Session has no name — run /rename in Claude Code first.');
      return;
    }
    if (!trimmed) {
      notify('error', 'Paste /cost output first.');
      return;
    }
    if (issue) {
      notify('error', issue.kind === 'cross' ? 'This looks like /usage output.' : issue.message);
      return;
    }
    setSaving(true);
    try {
      const r = await api.saveCost(session.session_id, paste, segmentReset);
      notify(
        'success',
        r.parsed_total != null
          ? `Saved $${r.parsed_total.toFixed(4)}`
          : `Saved (cost line not found)`,
      );
      setPaste('');
      setSegmentReset(false);
      onAfterSave();
    } catch (e) {
      notify('error', String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {missingCost && (
        <View style={styles.staleBanner}>
          <Text style={styles.staleBannerIcon}>⚠</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.staleBannerTitle}>
              No /cost saved yet for {promptsAfterCost} prompt(s)
            </Text>
            <Text style={styles.staleBannerBody}>
              This session has user prompts but no <Mono>/cost</Mono>{' '}
              capture. Run <Mono>/cost</Mono> in Claude Code and paste the
              output below so the saved total reflects this work.
            </Text>
          </View>
        </View>
      )}
      {staleCost && latest && (
        <View style={styles.staleBanner}>
          <Text style={styles.staleBannerIcon}>⚠</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.staleBannerTitle}>
              {promptsAfterCost} new prompt(s) since the last /cost capture
            </Text>
            <Text style={styles.staleBannerBody}>
              Latest /cost saved {fmtMtime(latest.mtime)}, but more prompts
              have been sent since. Run <Mono>/cost</Mono> in Claude Code and
              paste the updated output below to refresh.
            </Text>
          </View>
        </View>
      )}
      <Card
        title="Latest spend"
        subtitle={latest ? latest.name : 'No /cost capture yet'}
        right={
          latest?.saved_via === 'mcp' ? (
            <Text style={styles.historyMcpBadge}>MCP</Text>
          ) : undefined
        }
      >
        {latest && <FilePathLink path={latest.path} style={styles.filePath} />}
        <View style={{ marginBottom: theme.spacing.md, marginTop: latest ? theme.spacing.md : 0 }}>
          <StatRow>
            <Stat
              label="Total spend"
              value={total != null ? `$${total.toFixed(4)}` : '—'}
              hint="actual — cumulative across /cost captures"
              tone={total != null && total > 0 ? 'accent' : 'dim'}
            />
          </StatRow>
        </View>
        <Text style={styles.helper}>
          Run <Mono>/cost</Mono> in Claude Code, copy the output, paste below.
        </Text>
      </Card>

      <Card title="Paste /cost output">
        <TextInput
          value={paste}
          onChangeText={(t) => setPaste(repairMojibake(t))}
          multiline
          placeholder={'Estimated cost: $0.1234\nTotal duration (API): …'}
          placeholderTextColor={theme.colors.textDim}
          style={[
            styles.textarea,
            issue && { borderColor: theme.colors.danger },
          ]}
        />
        {issue?.kind === 'cross' && <CrossPasteBanner issue={issue} />}
        {issue?.kind === 'unrecognized' && (
          <Text style={styles.validationError}>{issue.message}</Text>
        )}
        <Checkbox
          checked={segmentReset}
          onToggle={() => setSegmentReset((v) => !v)}
          label="Fresh segment — count full amount (session was reset since last capture)"
        />
        <View style={styles.actions}>
          <Button
            label="Save /cost"
            onPress={onSave}
            loading={saving}
            disabled={!hasName || !trimmed || !!issue}
          />
          <Button
            label="Clear"
            variant="ghost"
            onPress={() => setPaste('')}
            disabled={!paste}
          />
        </View>
      </Card>

      <CostLikeHistoryCard files={saved} command="/cost" />
    </>
  );
}

// Shared by CostTab and UsageTab: both /cost's and /usage's "Total cost"
// line accrue cumulatively within a continuous session, so they're
// accounted — and named — identically as "spend"; `command` (e.g. "/cost"
// or "/usage") only changes which slash command the reset-banner copy
// references.
function CostLikeHistoryCard({
  files,
  command,
}: {
  files: (CostFileMeta | UsageFileMeta)[];
  command: string;
}) {
  if (files.length === 0) {
    return (
      <Card title="Saved spend files" subtitle="0 file(s)">
        <Text style={styles.empty}>Paste and save above to create one.</Text>
      </Card>
    );
  }

  // `files` is oldest→newest (sorted by filename). Backend already added
  // `cumulative` and `segment_reset` per row. Compute the per-row delta
  // from cumulative (always ≥ 0 in a healthy timeline), then reverse for
  // display so the newest capture is on top.
  const chrono = files.map((f, i) => {
    const prevCum = i > 0 ? files[i - 1].cumulative : null;
    const delta =
      f.cumulative != null && prevCum != null ? f.cumulative - prevCum : null;
    return { ...f, delta };
  });
  const rows = [...chrono].reverse();
  const showHistory = files.length > 1;
  const anyReset = files.some((f) => f.segment_reset || f.forced_reset);

  return (
    <Card
      title={showHistory ? 'Spend history' : 'Saved spend files'}
      subtitle={
        `${files.length} capture(s) · newest first` +
        (anyReset ? ' · session reset detected' : '')
      }
    >
      {rows.map((f, i) => {
        const isLatest = i === 0;
        const showAmount = f.cumulative ?? f.total;
        return (
          <React.Fragment key={f.path}>
            {f.segment_reset && (
              <View style={styles.resetBanner}>
                <View style={styles.resetRule} />
                <Text style={styles.resetTitle}>
                  Claude session reset detected
                </Text>
                <Text style={styles.resetBody}>
                  Claude's <Mono>{command}</Mono> dropped here (${(f.total ?? 0).toFixed(4)}{' '}
                  vs the prior capture) — the session was reset
                  (<Mono>/clear</Mono>, <Mono>/compact</Mono>, or a fresh
                  process). This starts a fresh segment, so its full total
                  is added to the cumulative; continuous captures only add
                  their increase since <Mono>{command}</Mono> is already
                  cumulative within a session.
                </Text>
              </View>
            )}
            {f.forced_reset && !f.segment_reset && (
              <View style={styles.resetBanner}>
                <View style={styles.resetRule} />
                <Text style={styles.resetTitle}>
                  Marked as a fresh segment
                </Text>
                <Text style={styles.resetBody}>
                  You marked this capture as a fresh session — its full
                  ${(f.total ?? 0).toFixed(4)} is counted, not the increase
                  over the prior capture. Use this when the session was reset
                  behind a rising <Mono>{command}</Mono> (a resume that
                  restarted the counter at $0 without the total dropping).
                </Text>
              </View>
            )}
            <View style={styles.historyRow}>
              <View style={styles.historyMain}>
                <View style={styles.historyHead}>
                  <Text style={styles.historyWhen}>{fmtMtime(f.mtime)}</Text>
                  {isLatest && showHistory && (
                    <Text style={styles.historyBadge}>LATEST</Text>
                  )}
                  {f.segment_reset && (
                    <Text style={styles.historyResetBadge}>RESET</Text>
                  )}
                  {f.forced_reset && !f.segment_reset && (
                    <Text style={styles.historyResetBadge}>FRESH</Text>
                  )}
                  {'saved_via' in f && f.saved_via === 'mcp' && (
                    <Text style={styles.historyMcpBadge}>MCP</Text>
                  )}
                </View>
                <FilePathLink path={f.path} style={styles.filePath} />
                <Text style={styles.fileMeta}>
                  {fmtBytes(f.size)}
                  {f.cumulative != null && f.total != null &&
                  f.cumulative !== f.total
                    ? `  ·  raw $${f.total.toFixed(4)}`
                    : ''}
                </Text>
              </View>
              <View style={styles.historyAmount}>
                <Text
                  style={[
                    styles.historyTotal,
                    showAmount != null &&
                      showAmount > 0 && { color: theme.colors.accentText },
                  ]}
                >
                  {showAmount != null ? `$${showAmount.toFixed(4)}` : '—'}
                </Text>
                {f.delta != null && (
                  <Text
                    style={[
                      styles.historyDelta,
                      f.delta > 0 && { color: theme.colors.accentText },
                      f.delta < 0 && { color: theme.colors.danger },
                    ]}
                  >
                    {f.delta > 0 ? '+' : ''}
                    {`$${f.delta.toFixed(4)}`}
                  </Text>
                )}
              </View>
            </View>
          </React.Fragment>
        );
      })}
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Usage (subscription /usage)
// ─────────────────────────────────────────────────────────────────────────

function QuotaBar({
  label,
  percent,
  reset,
}: {
  label: string;
  percent: string | null;
  reset: string | null;
}) {
  const pct = percent != null ? Math.max(0, Math.min(100, parseFloat(percent))) : null;
  const near = pct != null && pct >= 80;
  return (
    <View style={styles.quotaRow}>
      <View style={styles.quotaHead}>
        <Text style={styles.quotaLabel}>{label}</Text>
        <Text
          style={[
            styles.quotaPct,
            pct != null && { color: near ? theme.colors.warning : theme.colors.accentText },
          ]}
        >
          {percent != null ? `${percent}% used` : '—'}
        </Text>
      </View>
      <View style={styles.quotaTrack}>
        <View
          style={[
            styles.quotaFill,
            { width: `${pct ?? 0}%` as any },
            near && { backgroundColor: theme.colors.warning },
          ]}
        />
      </View>
      {reset && <Text style={styles.quotaReset}>Resets {reset}</Text>}
    </View>
  );
}

function ModelTable({ models }: { models: UsageInfo['models'] }) {
  if (!models || models.length === 0) return null;
  return (
    <View style={styles.modelTable}>
      <View style={[styles.modelRow, styles.modelHeadRow]}>
        <Text style={[styles.modelCellName, styles.modelHeadCell]}>Model</Text>
        <Text style={[styles.modelCell, styles.modelHeadCell]}>in</Text>
        <Text style={[styles.modelCell, styles.modelHeadCell]}>out</Text>
        <Text style={[styles.modelCell, styles.modelHeadCell]}>cache r</Text>
        <Text style={[styles.modelCell, styles.modelHeadCell]}>cache w</Text>
        <Text style={[styles.modelCell, styles.modelHeadCell]}>cost</Text>
      </View>
      {models.map((m) => (
        <View key={m.name} style={styles.modelRow}>
          <Text style={styles.modelCellName} selectable>
            {m.name}
          </Text>
          <Text style={styles.modelCell}>{m.input}</Text>
          <Text style={styles.modelCell}>{m.output}</Text>
          <Text style={styles.modelCell}>{m.cache_read}</Text>
          <Text style={styles.modelCell}>{m.cache_write}</Text>
          <Text style={styles.modelCell}>{m.cost != null ? `$${m.cost}` : '—'}</Text>
        </View>
      ))}
    </View>
  );
}

function UsageTab({
  session,
  reloadKey,
  onAfterSave,
  notify,
  hasName,
}: {
  session: Session;
  reloadKey: number;
  onAfterSave: () => void;
  notify: Notify;
  hasName: boolean;
}) {
  const [latest, setLatest] = useState<FileMeta | null>(null);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  // Cumulative notional cost across all /usage captures — same delta/reset
  // accounting as the Cost tab's `total` (see backend _enrich_with_cumulative).
  const [total, setTotal] = useState<number | null>(null);
  const [saved, setSaved] = useState<UsageFileMeta[]>([]);
  const [paste, setPaste] = useState('');
  const [saving, setSaving] = useState(false);
  // User-set: mark the pasted capture as a fresh segment (count its full
  // total, not the delta). Mirrors CostTab's checkbox — /usage's "Total
  // cost" line accrues the same way /cost's does.
  const [segmentReset, setSegmentReset] = useState(false);
  const [liveQuota, setLiveQuota] = useState<LiveQuota | null>(null);

  useEffect(() => {
    api.getUsage(session.session_id).then((d) => {
      setLatest(d.latest);
      setUsage(d.latest_usage);
      setLiveQuota(d.live_quota);
      setTotal(d.total);
      setSaved(d.saved_files);
    });
  }, [session.session_id, reloadKey]);

  const trimmed = paste.trim();
  const issue = classifyPaste(trimmed, 'usage');

  const onSave = async () => {
    if (!hasName) {
      notify('error', 'Session has no name — run /rename in Claude Code first.');
      return;
    }
    if (!trimmed) {
      notify('error', 'Paste /usage output first.');
      return;
    }
    if (issue) {
      notify('error', issue.kind === 'cross' ? 'This looks like API-billing output (no plan-quota section).' : issue.message);
      return;
    }
    setSaving(true);
    try {
      const r = await api.saveUsage(session.session_id, paste, segmentReset);
      const p = r.parsed;
      notify(
        'success',
        p && p.week_percent != null
          ? `Saved — week ${p.week_percent}% used`
          : p && p.total_cost != null
            ? `Saved $${p.total_cost}`
            : 'Saved (usage fields not found)',
      );
      setPaste('');
      setSegmentReset(false);
      onAfterSave();
    } catch (e) {
      notify('error', String(e));
    } finally {
      setSaving(false);
    }
  };

  const fmtWindow = (w: LiveQuotaWindow | null) =>
    w?.used_percentage != null ? `${Math.round(w.used_percentage)}%` : '—';
  const fmtReset = (w: LiveQuotaWindow | null) =>
    w?.resets_at ? `resets ${new Date(w.resets_at).toLocaleString()}` : undefined;

  return (
    <>
      {liveQuota && (
        <Card
          title="Live plan quota"
          subtitle={
            liveQuota.updated_at
              ? `From the statusline, updated ${new Date(liveQuota.updated_at).toLocaleString()}`
              : 'From the statusline'
          }
        >
          <StatRow>
            <Stat
              label="5-hour session"
              value={fmtWindow(liveQuota.five_hour)}
              hint={fmtReset(liveQuota.five_hour)}
              tone="accent"
            />
            <Stat
              label="7-day week"
              value={fmtWindow(liveQuota.seven_day)}
              hint={fmtReset(liveQuota.seven_day)}
              tone="accent"
            />
          </StatRow>
        </Card>
      )}
      <Card
        title="Latest spend"
        subtitle={latest ? latest.name : 'No /usage capture yet'}
      >
        {latest && <FilePathLink path={latest.path} style={styles.filePath} />}
        <View style={{ marginBottom: theme.spacing.md, marginTop: latest ? theme.spacing.md : 0 }}>
          <StatRow>
            <Stat
              label="Total spend"
              value={total != null ? `$${total.toFixed(4)}` : '—'}
              hint="notional — cumulative across /usage captures, same accounting as /cost"
              tone={total != null && total > 0 ? 'accent' : 'dim'}
            />
          </StatRow>
        </View>
        {usage ? (
          <>
            <QuotaBar
              label="Current session"
              percent={usage.session_percent}
              reset={usage.session_reset}
            />
            <QuotaBar
              label="Current week (all models)"
              percent={usage.week_percent}
              reset={usage.week_reset}
            />
            {(usage.duration_api || usage.duration_wall) && (
              <Text style={styles.usageMeta}>
                {usage.duration_api ? `API ${usage.duration_api}` : ''}
                {usage.duration_api && usage.duration_wall ? '  ·  ' : ''}
                {usage.duration_wall ? `wall ${usage.duration_wall}` : ''}
                {usage.lines_added != null
                  ? `  ·  +${usage.lines_added}/-${usage.lines_removed ?? 0} lines`
                  : ''}
              </Text>
            )}
            <ModelTable models={usage.models} />
          </>
        ) : (
          <Text style={styles.helper}>
            Run <Mono>/usage</Mono> in Claude Code, copy the full output, paste
            below. This tracks your subscription rate-limit quota (session +
            weekly “% used”) — the dollar figure it shows is notional and is
            summed into your total spend wherever a grand total is shown.
          </Text>
        )}
      </Card>

      <Card title="Paste /usage output">
        <TextInput
          value={paste}
          onChangeText={(t) => setPaste(repairMojibake(t))}
          multiline
          placeholder={'Estimated cost: $0.07\n…\nCurrent week (all models)\n  12% used\nResets …'}
          placeholderTextColor={theme.colors.textDim}
          style={[
            styles.textarea,
            issue && { borderColor: theme.colors.danger },
          ]}
        />
        {issue?.kind === 'cross' && <CrossPasteBanner issue={issue} />}
        {issue?.kind === 'unrecognized' && (
          <Text style={styles.validationError}>{issue.message}</Text>
        )}
        <Checkbox
          checked={segmentReset}
          onToggle={() => setSegmentReset((v) => !v)}
          label="Fresh segment — count full amount (session was reset since last capture)"
        />
        <View style={styles.actions}>
          <Button
            label="Save /usage"
            onPress={onSave}
            loading={saving}
            disabled={!hasName || !trimmed || !!issue}
          />
          <Button
            label="Clear"
            variant="ghost"
            onPress={() => setPaste('')}
            disabled={!paste}
          />
        </View>
      </Card>

      <CostLikeHistoryCard files={saved} command="/usage" />
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Status (/status metadata)
// ─────────────────────────────────────────────────────────────────────────

function StatusCard({
  session,
  reloadKey,
  onAfterSave,
  notify,
  hasName,
}: {
  session: Session;
  reloadKey: number;
  onAfterSave: () => void;
  notify: Notify;
  hasName: boolean;
}) {
  const [status, setStatus] = useState<StatusInfo | null>(null);
  const [paste, setPaste] = useState('');
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api
      .getStatus(session.session_id)
      .then((d) => setStatus(d.latest_status))
      .catch(() => setStatus(null));
  }, [session.session_id, reloadKey]);

  const trimmed = paste.trim();

  const onSave = async () => {
    if (!hasName) {
      notify('error', 'Session has no name — run /rename in Claude Code first.');
      return;
    }
    if (!trimmed) {
      notify('error', 'Paste /status output first.');
      return;
    }
    setSaving(true);
    try {
      const r = await api.saveStatus(session.session_id, paste);
      notify('success', r.parsed?.version ? `Saved — v${r.parsed.version}` : 'Saved /status');
      setPaste('');
      setOpen(false);
      onAfterSave();
    } catch (e) {
      notify('error', String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title="Claude Code /status"
      subtitle={status ? 'Provenance from the latest /status capture' : 'No /status captured yet'}
      right={
        <Button
          label={open ? 'Close' : status ? 'Update' : 'Add /status'}
          variant="secondary"
          size="sm"
          onPress={() => setOpen((v) => !v)}
        />
      }
    >
      {status && (
        <>
          <KV k="Version" v={status.version ?? '—'} mono dim={!status.version} />
          <KV k="Model" v={status.model ?? '—'} dim={!status.model} />
          <KV k="MCP servers" v={status.mcp ?? '—'} dim={!status.mcp} />
        </>
      )}
      {open && (
        <View style={{ marginTop: theme.spacing.md }}>
          <TextInput
            value={paste}
            onChangeText={(t) => setPaste(repairMojibake(t))}
            multiline
            placeholder={'Version:  2.1.185\nModel:  …\nMCP servers:  …'}
            placeholderTextColor={theme.colors.textDim}
            style={styles.textarea}
          />
          <View style={styles.actions}>
            <Button
              label="Save /status"
              onPress={onSave}
              loading={saving}
              disabled={!hasName || !trimmed}
            />
            <Button
              label="Clear"
              variant="ghost"
              onPress={() => setPaste('')}
              disabled={!paste}
            />
          </View>
        </View>
      )}
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Context
// ─────────────────────────────────────────────────────────────────────────

function ContextTab({
  session,
  reloadKey,
  onAfterSave,
  notify,
  hasName,
}: {
  session: Session;
  reloadKey: number;
  onAfterSave: () => void;
  notify: Notify;
  hasName: boolean;
}) {
  const [latest, setLatest] = useState<FileMeta | null>(null);
  const [usage, setUsage] = useState<ContextUsage | null>(null);
  const [saved, setSaved] = useState<FileMeta[]>([]);
  const [paste, setPaste] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.getContext(session.session_id).then((d) => {
      setLatest(d.latest);
      setUsage(d.usage);
      setSaved(d.saved_files);
    });
  }, [session.session_id, reloadKey]);

  const trimmed = paste.trim();
  const validationError =
    trimmed.length > 0 && !/tokens/i.test(trimmed)
      ? "Doesn't look like /context output — expected a line containing \"tokens\"."
      : null;

  const onSave = async () => {
    if (!hasName) {
      notify('error', 'Session has no name — run /rename in Claude Code first.');
      return;
    }
    if (!trimmed) {
      notify('error', 'Paste /context output first.');
      return;
    }
    if (validationError) {
      notify('error', validationError);
      return;
    }
    setSaving(true);
    try {
      const r = await api.saveContext(session.session_id, paste);
      const u = r.parsed_usage;
      notify(
        'success',
        u
          ? `Saved ${u.used}/${u.total} (${u.percent}%)`
          : `Saved (token line not found)`,
      );
      setPaste('');
      onAfterSave();
    } catch (e) {
      notify('error', String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Card
        title="Latest /context"
        subtitle={latest ? latest.name : 'No context capture yet'}
        right={
          <View style={styles.bigNum}>
            <Text style={styles.bigNumLabel}>Window</Text>
            <Text
              style={[
                styles.bigNumValue,
                usage && { color: theme.colors.accentText },
              ]}
            >
              {usage ? `${usage.used} / ${usage.total}` : '—'}
            </Text>
            {usage && (
              <Text style={styles.bigNumHint}>{usage.percent}% used</Text>
            )}
          </View>
        }
      >
        {latest && (
          <FilePathLink
            path={latest.path}
            style={[styles.filePath, { marginBottom: theme.spacing.md }]}
          />
        )}
        {usage?.human_readable ? (
          <View style={styles.codeBlock}>
            <Text style={styles.code} selectable>
              {usage.human_readable}
            </Text>
          </View>
        ) : (
          <Text style={styles.helper}>
            Run <Mono>/context</Mono> in Claude Code, copy the full output, paste
            below.
          </Text>
        )}
      </Card>

      <Card title="Paste /context output">
        <TextInput
          value={paste}
          onChangeText={(t) => setPaste(repairMojibake(t))}
          multiline
          placeholder={'Context Usage\n\n83.7k/1m tokens (8%)\n…'}
          placeholderTextColor={theme.colors.textDim}
          style={[
            styles.textarea,
            validationError && { borderColor: theme.colors.danger },
          ]}
        />
        {validationError && (
          <Text style={styles.validationError}>{validationError}</Text>
        )}
        <View style={styles.actions}>
          <Button
            label="Save /context"
            onPress={onSave}
            loading={saving}
            disabled={!hasName || !trimmed || !!validationError}
          />
          <Button
            label="Clear"
            variant="ghost"
            onPress={() => setPaste('')}
            disabled={!paste}
          />
        </View>
      </Card>

      <SavedFilesCard
        title="Saved context files"
        files={saved}
        emptyHint="Paste and save above to create one."
      />
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Export
// ─────────────────────────────────────────────────────────────────────────

function ExportTab({ combined }: { combined: CombinedSession | null }) {
  const [copied, setCopied] = useState(false);

  if (!combined) {
    return (
      <Card title="Loading…">
        <ActivityIndicator color={theme.colors.accent} />
      </Card>
    );
  }

  const json = JSON.stringify(combined, null, 2);

  const onCopy = async () => {
    const ok = await copyToClipboard(json);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <Card
      title="Combined JSON export"
      subtitle="Same shape as claude_session_propmts_and_cost_and_context.py"
      right={
        <Button
          label={copied ? 'Copied!' : 'Copy JSON'}
          variant={copied ? 'secondary' : 'primary'}
          onPress={onCopy}
        />
      }
    >
      <View style={styles.codeBlock}>
        <Text style={[styles.code, { fontSize: 12 }]} selectable>
          {json}
        </Text>
      </View>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// shared bits
// ─────────────────────────────────────────────────────────────────────────

function SavedFilesCard({
  title,
  files,
  emptyHint,
}: {
  title: string;
  files: FileMeta[];
  emptyHint: string;
}) {
  return (
    <Card title={title} subtitle={`${files.length} file(s)`}>
      {files.length === 0 ? (
        <Text style={styles.empty}>{emptyHint}</Text>
      ) : (
        files.map((f) => (
          <View key={f.path} style={styles.fileRow}>
            <Text style={styles.fileName}>{f.name}</Text>
            <FilePathLink path={f.path} style={styles.filePath} />
            <Text style={styles.fileMeta}>
              {fmtBytes(f.size)} · {fmtMtime(f.mtime)}
            </Text>
          </View>
        ))
      )}
    </Card>
  );
}

function Mono({ children }: { children: React.ReactNode }) {
  return <Text style={styles.inlineMono}>{children}</Text>;
}

function Checkbox({
  checked,
  onToggle,
  label,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <Pressable
      onPress={onToggle}
      style={(state: any) => [
        styles.checkboxRow,
        state.hovered && { borderColor: theme.colors.accent },
      ]}
    >
      <View style={[styles.checkboxBox, checked && styles.checkboxBoxChecked]}>
        {checked && <Text style={styles.checkboxTick}>✓</Text>}
      </View>
      <Text style={styles.checkboxLabel}>{label}</Text>
    </Pressable>
  );
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function fmtMtime(t: number): string {
  return new Date(t * 1000).toLocaleString();
}

// ─────────────────────────────────────────────────────────────────────────
// styles
// ─────────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  metaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  } as any,
  // Pills row sits below the Generate-report button on the cover
  // card so the cover card's right side doesn't blow out vertically
  // when both the report button and the meta pills are present.
  metaPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  } as any,

  pill: {
    borderWidth: 1,
    borderRadius: theme.radius.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs + 2,
    backgroundColor: theme.colors.bg,
  },
  pillLabel: {
    color: theme.colors.textDim,
    fontSize: 9,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  pillValue: {
    color: theme.colors.text,
    fontSize: 12,
    fontFamily: theme.font.mono,
    fontWeight: '600',
  },

  tabs: {
    flexDirection: 'row',
    backgroundColor: theme.colors.bg,
    borderRadius: theme.radius.md,
    padding: 4,
    gap: 2,
    alignSelf: 'flex-start',
  } as any,
  tab: {
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.sm,
  },
  tabActive: { backgroundColor: theme.colors.accent },
  tabHover: { backgroundColor: theme.colors.panelAlt },
  tabText: { color: theme.colors.textDim, fontSize: 13, fontWeight: '600' },
  tabTextActive: { color: theme.colors.onAccent },


  kvRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 4, gap: theme.spacing.lg } as any,
  kvKey: { color: theme.colors.textDim, fontSize: 12, width: 130 },
  kvVal: { color: theme.colors.text, fontSize: 13, flex: 1 },
  forkRow: { gap: theme.spacing.sm, marginBottom: theme.spacing.md, alignItems: 'flex-start' } as any,
  forkText: { color: theme.colors.text, fontSize: 13, lineHeight: 19 },
  forkId: { color: theme.colors.textDim, fontFamily: theme.font.mono, fontSize: 12 },
  forkLinks: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm } as any,

  promptRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    gap: theme.spacing.md,
    borderRadius: theme.radius.sm,
  } as any,
  promptIdx: {
    color: theme.colors.textDim,
    fontSize: 12,
    fontFamily: theme.font.mono,
    width: 32,
    paddingTop: 2,
  },
  promptText: { color: theme.colors.text, fontSize: 13, flex: 1, lineHeight: 20 },
  promptToggle: {
    alignSelf: 'flex-start',
    marginTop: theme.spacing.xs,
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  promptToggleHover: { opacity: 0.75 },
  promptToggleText: {
    color: theme.colors.accentText,
    fontSize: 12,
    fontWeight: '600',
  },

  textarea: {
    minHeight: 180,
    backgroundColor: theme.colors.inputBg,
    color: theme.colors.text,
    padding: theme.spacing.md,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    borderColor: theme.colors.border,
    fontFamily: theme.font.mono,
    fontSize: 12,
    outlineStyle: 'none',
    textAlignVertical: 'top',
  } as any,
  actions: { flexDirection: 'row', gap: theme.spacing.md, marginTop: theme.spacing.md } as any,

  helper: { color: theme.colors.textDim, fontSize: 13, lineHeight: 20 },
  inlineMono: {
    backgroundColor: theme.colors.bg,
    color: theme.colors.text,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    fontFamily: theme.font.mono,
    fontSize: 12,
  },

  bigNum: { alignItems: 'flex-end' },
  bigNumLabel: {
    color: theme.colors.textDim,
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  bigNumValue: {
    color: theme.colors.text,
    fontSize: 22,
    fontWeight: '700',
    fontFamily: theme.font.mono,
  },
  bigNumHint: { color: theme.colors.textDim, fontSize: 11, marginTop: 2 },

  codeBlock: {
    backgroundColor: theme.colors.bg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    padding: theme.spacing.md,
    maxHeight: 480,
    overflow: 'scroll',
  } as any,
  code: {
    color: theme.colors.text,
    fontFamily: theme.font.mono,
    fontSize: 12,
    lineHeight: 18,
  },

  fileRow: {
    paddingVertical: theme.spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    gap: theme.spacing.md,
  } as any,
  historyMain: { flex: 1 },
  historyHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  } as any,
  historyWhen: { color: theme.colors.text, fontSize: 13, fontWeight: '600' },
  historyBadge: {
    color: theme.colors.accentText,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    borderWidth: 1,
    borderColor: theme.colors.accent,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 3,
  },
  historyAmount: { alignItems: 'flex-end' },
  historyTotal: {
    color: theme.colors.text,
    fontSize: 16,
    fontWeight: '700',
    fontFamily: theme.font.mono,
  },
  historyDelta: {
    color: theme.colors.textDim,
    fontSize: 11,
    fontFamily: theme.font.mono,
    marginTop: 2,
  },
  historyResetBadge: {
    color: theme.colors.warning,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    borderWidth: 1,
    borderColor: theme.colors.warning,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 3,
  },
  // Neutral (not accent/warning) — provenance, not a status to react to.
  historyMcpBadge: {
    color: theme.colors.textDim,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    borderWidth: 1,
    borderColor: theme.colors.textDim,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 3,
  },
  resetBanner: {
    paddingTop: theme.spacing.md,
    paddingBottom: theme.spacing.sm,
  },
  resetRule: {
    height: 1,
    backgroundColor: theme.colors.warning,
    marginBottom: theme.spacing.sm,
  },
  resetTitle: {
    color: theme.colors.warning,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  resetBody: {
    color: theme.colors.textDim,
    fontSize: 12,
    lineHeight: 17,
  },
  fileName: { color: theme.colors.text, fontSize: 13, fontWeight: '600' },
  filePath: {
    color: theme.colors.textDim,
    fontSize: 11,
    fontFamily: theme.font.mono,
    marginTop: 2,
  },
  fileMeta: { color: theme.colors.textDim, fontSize: 11, marginTop: 2 },

  error: { color: theme.colors.danger, fontFamily: theme.font.mono },
  warnCard: { borderColor: theme.colors.danger } as any,
  warnText: {
    color: theme.colors.text,
    fontSize: 13,
    lineHeight: 20,
    marginTop: theme.spacing.xs,
  },
  validationError: {
    color: theme.colors.danger,
    fontSize: 12,
    marginTop: theme.spacing.sm,
  },
  empty: { color: theme.colors.textDim, fontStyle: 'italic' },

  staleBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
    borderWidth: 1,
    borderColor: theme.colors.warning,
    borderLeftWidth: 4,
    borderLeftColor: theme.colors.warning,
    backgroundColor: theme.colors.panel,
    padding: theme.spacing.md,
    borderRadius: theme.radius.sm,
    marginBottom: theme.spacing.md,
  } as any,
  staleBannerIcon: {
    color: theme.colors.warning,
    fontSize: 20,
    lineHeight: 22,
  },
  staleBannerTitle: {
    color: theme.colors.warning,
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  staleBannerBody: {
    color: theme.colors.text,
    fontSize: 12,
    lineHeight: 18,
  },

  crossPasteBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
    borderWidth: 1,
    borderColor: theme.colors.danger,
    borderLeftWidth: 4,
    borderLeftColor: theme.colors.danger,
    backgroundColor: theme.colors.panel,
    padding: theme.spacing.md,
    borderRadius: theme.radius.sm,
    marginTop: theme.spacing.sm,
  } as any,
  crossPasteBannerIcon: {
    color: theme.colors.danger,
    fontSize: 20,
    lineHeight: 22,
  },
  crossPasteBannerTitle: {
    color: theme.colors.danger,
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  crossPasteBannerBody: {
    color: theme.colors.text,
    fontSize: 12,
    lineHeight: 18,
  },

  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    marginTop: theme.spacing.sm,
  } as any,
  checkboxBox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.inputBg,
    alignItems: 'center',
    justifyContent: 'center',
  } as any,
  checkboxBoxChecked: {
    backgroundColor: theme.colors.accent,
    borderColor: theme.colors.accent,
  },
  checkboxTick: { color: theme.colors.onAccent, fontSize: 12, fontWeight: '700', lineHeight: 14 },
  checkboxLabel: { flex: 1, color: theme.colors.text, fontSize: 12 } as any,

  modeToggle: {
    marginBottom: theme.spacing.lg,
  },
  modeToggleLabel: {
    color: theme.colors.textDim,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 1,
    fontWeight: '700',
    marginBottom: theme.spacing.sm,
  },
  modeCardRow: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  } as any,
  modeCard: {
    flex: 1,
    minWidth: 220,
    backgroundColor: theme.colors.bg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
  },
  modeCardActive: {
    borderColor: theme.colors.accent,
    backgroundColor: theme.colors.accentDim,
  },
  modeCardHover: { borderColor: theme.colors.textDim },
  modeCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: 4,
  } as any,
  modeCardIcon: { fontSize: 18 },
  modeCardTitle: {
    flex: 1,
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '700',
  } as any,
  modeCardTitleActive: { color: theme.colors.accentText },
  modeCardDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.inputBg,
    alignItems: 'center',
    justifyContent: 'center',
  } as any,
  modeCardDotActive: {
    backgroundColor: theme.colors.accent,
    borderColor: theme.colors.accent,
  },
  modeCardDotTick: { color: theme.colors.onAccent, fontSize: 11, fontWeight: '700', lineHeight: 13 },
  modeCardDesc: { color: theme.colors.textDim, fontSize: 12, lineHeight: 17 },

  quotaRow: { marginBottom: theme.spacing.md },
  quotaHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
  } as any,
  quotaLabel: { color: theme.colors.text, fontSize: 13, fontWeight: '600' },
  quotaPct: {
    color: theme.colors.textDim,
    fontSize: 12,
    fontFamily: theme.font.mono,
    fontWeight: '700',
  },
  quotaTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.bg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: 'hidden',
  },
  quotaFill: {
    height: '100%',
    backgroundColor: theme.colors.accent,
    borderRadius: 4,
  } as any,
  quotaReset: { color: theme.colors.textDim, fontSize: 11, marginTop: 4 },

  usageMeta: {
    color: theme.colors.textDim,
    fontSize: 12,
    fontFamily: theme.font.mono,
    marginBottom: theme.spacing.md,
  },

  modelTable: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    overflow: 'hidden',
  },
  modelRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.sm,
    gap: theme.spacing.sm,
  } as any,
  modelHeadRow: { backgroundColor: theme.colors.bg },
  modelHeadCell: { color: theme.colors.textDim, fontWeight: '700' },
  modelCellName: {
    flex: 2,
    color: theme.colors.text,
    fontSize: 12,
    fontFamily: theme.font.mono,
  },
  modelCell: {
    flex: 1,
    color: theme.colors.text,
    fontSize: 12,
    fontFamily: theme.font.mono,
    textAlign: 'right',
  } as any,
});
