import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
import {
  api,
  CombinedSession,
  ContextUsage,
  CostFileMeta,
  FileMeta,
  Session,
} from '../api';
import { ToastKind } from '../components/Toast';
import { copyToClipboard } from '../clipboard';

type Notify = (kind: ToastKind, text: string) => void;

type Props = {
  session: Session;
  notify: Notify;
};

type Tab = 'overview' | 'prompts' | 'cost' | 'context' | 'export';

const NO_NAME_SENTINEL = '<no session name>';

export function SessionDetailScreen({ session, notify }: Props) {
  const [tab, setTab] = useState<Tab>('overview');
  const [combined, setCombined] = useState<CombinedSession | null>(null);
  const [combinedErr, setCombinedErr] = useState<string | null>(null);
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

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: theme.spacing.xl }}>
      {!hasName && <NoNameWarning />}
      <Card
        title={session.session_name}
        subtitle={session.session_id}
        right={
          <View style={styles.metaRight}>
            <MetaPill label="prompts" value={combined ? String(combined.prompts.length) : '…'} />
            <MetaPill
              label="cost"
              value={combined ? `$${combined.total.toFixed(4)}` : '…'}
              tone={combined && combined.total > 0 ? 'accent' : 'dim'}
            />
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
        }
      >
        <Tabs current={tab} onPick={setTab} />
      </Card>

      {tab === 'overview' && (
        <OverviewTab combined={combined} error={combinedErr} session={session} />
      )}
      {tab === 'prompts' && (
        <PromptsTab session={session} reloadKey={version} onAfterSave={reload} notify={notify} />
      )}
      {tab === 'cost' && (
        <CostTab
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

function Tabs({ current, onPick }: { current: Tab; onPick: (t: Tab) => void }) {
  const tabs: { key: Tab; label: string }[] = [
    { key: 'overview', label: 'Overview' },
    { key: 'prompts', label: 'Prompts' },
    { key: 'cost', label: 'Cost' },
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
          tone === 'accent' && { color: theme.colors.accent },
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
}: {
  combined: CombinedSession | null;
  error: string | null;
  session: Session;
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

  return (
    <>
      <Card title="At a glance">
        <View style={styles.statRow}>
          <Stat
            label="Prompts"
            value={String(combined.prompts.length)}
            hint="user prompts in .jsonl"
            tone="accent"
          />
          <Stat
            label="Total cost"
            value={`$${combined.total.toFixed(4)}`}
            hint={combined.cost_source ? 'from latest /cost capture' : 'no /cost saved yet'}
            tone={combined.total > 0 ? 'accent' : 'dim'}
          />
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
        </View>
      </Card>

      <Card title="Source files">
        <KV k="Session file" v={session.file} mono />
        <KV
          k="Latest /cost"
          v={combined.cost_source ?? '— none —'}
          mono
          dim={!combined.cost_source}
        />
        <KV
          k="Latest /context"
          v={combined.context_source ?? '— none —'}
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

function Stat({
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
          tone === 'accent' && { color: theme.colors.accent },
        ]}
      >
        {value}
      </Text>
      {hint && <Text style={styles.statHint}>{hint}</Text>}
    </View>
  );
}

function KV({
  k,
  v,
  mono,
  dim,
}: {
  k: string;
  v: string;
  mono?: boolean;
  dim?: boolean;
}) {
  return (
    <View style={styles.kvRow}>
      <Text style={styles.kvKey}>{k}</Text>
      <Text
        selectable
        style={[
          styles.kvVal,
          mono && { fontFamily: theme.font.mono, fontSize: 12 },
          dim && { color: theme.colors.textDim },
        ]}
      >
        {v}
      </Text>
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
              <View key={i} style={styles.promptRow}>
                <Text style={styles.promptIdx}>#{i + 1}</Text>
                <Text style={styles.promptText} selectable>
                  {p}
                </Text>
              </View>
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
  const [latest, setLatest] = useState<FileMeta | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [saved, setSaved] = useState<CostFileMeta[]>([]);
  const [paste, setPaste] = useState('');
  const [saving, setSaving] = useState(false);
  // User-set: mark the pasted capture as a fresh segment (count its full
  // total, not the delta). For a reset hidden behind an ascending cost.
  const [segmentReset, setSegmentReset] = useState(false);
  // Backend hint: the session was resumed (a fresh process) since the
  // latest capture — when /cost can silently restart at $0.
  const [resumedSinceLatest, setResumedSinceLatest] = useState(false);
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
      setResumedSinceLatest(d.resumed_since_latest);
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
  const validationError =
    trimmed.length > 0 && !/Total cost/i.test(trimmed)
      ? "Doesn't look like /cost output — expected a line containing \"Total cost\"."
      : null;

  const onSave = async () => {
    if (!hasName) {
      notify('error', 'Session has no name — run /rename in Claude Code first.');
      return;
    }
    if (!trimmed) {
      notify('error', 'Paste /cost output first.');
      return;
    }
    if (validationError) {
      notify('error', validationError);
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
        title="Latest /cost"
        subtitle={latest ? latest.name : 'No cost capture yet'}
        right={
          <View style={styles.bigNum}>
            <Text style={styles.bigNumLabel}>Total</Text>
            <Text
              style={[
                styles.bigNumValue,
                total != null && total > 0 && { color: theme.colors.accent },
              ]}
            >
              {total != null ? `$${total.toFixed(4)}` : '—'}
            </Text>
          </View>
        }
      >
        <Text style={styles.helper}>
          Run <Mono>/cost</Mono> in Claude Code, copy the output, paste below.
        </Text>
      </Card>

      <Card title="Paste /cost output">
        <TextInput
          value={paste}
          onChangeText={setPaste}
          multiline
          placeholder={'Total cost: $0.1234\nTotal duration (API): …'}
          placeholderTextColor={theme.colors.textDim}
          style={[
            styles.textarea,
            validationError && { borderColor: theme.colors.danger },
          ]}
        />
        {validationError && (
          <Text style={styles.validationError}>{validationError}</Text>
        )}
        {resumedSinceLatest && (
          <View style={styles.resumeHint}>
            <Text style={styles.resumeHintIcon}>⚠</Text>
            <Text style={styles.resumeHintText}>
              A session resume was detected since your last capture. If{' '}
              <Mono>/cost</Mono> restarted at $0, tick "fresh segment" below so
              this capture is counted in full, not as a continuation.
            </Text>
          </View>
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

      <CostHistoryCard files={saved} />
    </>
  );
}

function CostHistoryCard({ files }: { files: CostFileMeta[] }) {
  if (files.length === 0) {
    return (
      <Card title="Saved cost files" subtitle="0 file(s)">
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
      title={showHistory ? 'Cost history' : 'Saved cost files'}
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
                  Claude's <Mono>/cost</Mono> dropped here (${(f.total ?? 0).toFixed(4)}{' '}
                  vs the prior capture) — the session was reset
                  (<Mono>/clear</Mono>, <Mono>/compact</Mono>, or a fresh
                  process). This starts a fresh segment, so its full total
                  is added to the cumulative; continuous captures only add
                  their increase since <Mono>/cost</Mono> is already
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
                  behind a rising <Mono>/cost</Mono> (a resume that restarted
                  the counter at $0 without the total dropping).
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
                </View>
                <Text style={styles.filePath} selectable>
                  {f.name}
                </Text>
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
                      showAmount > 0 && { color: theme.colors.accent },
                  ]}
                >
                  {showAmount != null ? `$${showAmount.toFixed(4)}` : '—'}
                </Text>
                {f.delta != null && (
                  <Text
                    style={[
                      styles.historyDelta,
                      f.delta > 0 && { color: theme.colors.accent },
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
                usage && { color: theme.colors.accent },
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
          onChangeText={setPaste}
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
            <Text style={styles.filePath} selectable>
              {f.path}
            </Text>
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
  metaRight: { flexDirection: 'row', gap: theme.spacing.sm } as any,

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
  tabTextActive: { color: '#ffffff' },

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

  kvRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 4, gap: theme.spacing.lg } as any,
  kvKey: { color: theme.colors.textDim, fontSize: 12, width: 130 },
  kvVal: { color: theme.colors.text, fontSize: 13, flex: 1 },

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
    color: theme.colors.accent,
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

  resumeHint: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    borderWidth: 1,
    borderColor: theme.colors.warning,
    borderLeftWidth: 4,
    borderLeftColor: theme.colors.warning,
    backgroundColor: theme.colors.panel,
    padding: theme.spacing.sm,
    borderRadius: theme.radius.sm,
    marginTop: theme.spacing.sm,
  } as any,
  resumeHintIcon: { color: theme.colors.warning, fontSize: 16, lineHeight: 18 },
  resumeHintText: {
    flex: 1,
    color: theme.colors.text,
    fontSize: 12,
    lineHeight: 17,
  } as any,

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
  checkboxTick: { color: '#fff', fontSize: 12, fontWeight: '700', lineHeight: 14 },
  checkboxLabel: { flex: 1, color: theme.colors.text, fontSize: 12 } as any,
});
