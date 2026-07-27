import { version as pkgVersion } from '../package.json';

export const API_BASE =
  (typeof process !== 'undefined' && process.env.EXPO_PUBLIC_API_BASE) ||
  'http://127.0.0.1:8765';

// Single source of truth: frontend/package.json. EXPO_PUBLIC_VERSION can
// still override at build time (e.g. CI), but normally we just track the
// package version so the top bar never drifts on a release bump.
export const VERSION =
  (typeof process !== 'undefined' && process.env.EXPO_PUBLIC_VERSION) || pkgVersion;

export type Project = {
  name: string;
  display: string;
  path: string;
  session_count?: number;
  // Cumulative $ across every session's /cost captures.
  cost?: number | null;
  // Cumulative notional $ across every session's /usage captures — same
  // delta/reset accounting as `cost`, summed alongside it wherever a
  // project-level total spend is shown.
  usage_cost?: number | null;
};

export type SessionUsage = {
  // Cumulative notional cost across all /usage captures for this session
  // (same delta/reset accounting as the session's `cost` field) — not the
  // latest capture's raw value.
  total_cost: number | null;
  session_percent: string | null;
  week_percent: string | null;
};

export type Session = {
  session_id: string;
  session_name: string;
  file: string;
  cost?: number | null;
  cost_stale?: boolean;
  cost_missing?: boolean;
  prompts_after_cost?: number;
  mtime?: number;
  // Latest /usage snapshot — foregrounded in subscription mode.
  usage?: SessionUsage | null;
};

export type NameCount = { name: string; count: number };

export type ProjectStats = {
  project: string;
  session_count: number;
  messages: { user: number; assistant: number; total: number };
  turns: { count: number; total_duration_ms: number; avg_duration_ms: number };
  agents: {
    invocations: number;
    by_type: NameCount[];
    task_ops: NameCount[];
  };
  tools: NameCount[];
  tokens: {
    input: number;
    output: number;
    cache_read: number;
    cache_creation: number;
  };
  models: NameCount[];
  activity: {
    first_timestamp: string | null;
    last_timestamp: string | null;
  };
};

export type FileMeta = {
  name: string;
  path: string;
  size: number;
  mtime: number;
};

export type CostFileMeta = FileMeta & {
  total: number | null;
  // Cumulative cost up to and including this capture (sum of segment
  // peaks — see backend _enrich_with_cumulative).
  cumulative: number | null;
  // True when this capture's raw total dropped below the prior peak,
  // meaning Claude's session was reset between captures.
  segment_reset: boolean;
  // True when the user marked this capture as a fresh segment (the
  // "Segment: reset" sidecar header) — counted in full, used for a
  // reset hidden behind an ascending cost.
  forced_reset: boolean;
  // "mcp" when this capture was saved through the MCP server's save_cost
  // tool rather than this web UI's paste box; null otherwise (including
  // every capture saved before this field existed).
  saved_via: string | null;
};

// /usage's "Total cost" line accrues cumulatively within a session exactly
// like /cost's, so it's accounted through the same delta/reset logic —
// identical shape to CostFileMeta.
export type UsageFileMeta = FileMeta & {
  total: number | null;
  cumulative: number | null;
  segment_reset: boolean;
  forced_reset: boolean;
};

export type ContextUsage = {
  used: string;
  total: string;
  percent: string;
  human_readable?: string;
};

export type CombinedSession = {
  session_id: string;
  session_name: string;
  prompts: string[];
  total: number;
  cost_source: string | null;
  context: ContextUsage | null;
  context_source: string | null;
};

// Which usage-tracking mode the UI foregrounds. 'api' = pay-as-you-go
// dollar cost (the /cost flow); 'subscription' = Pro/Max rate-limit quota
// (the /usage flow).
export type TrackingMode = 'api' | 'subscription';
export type Settings = { tracking_mode: TrackingMode };

export type UsageModel = {
  name: string;
  input: string;
  output: string;
  cache_read: string;
  cache_write: string;
  cost: string | null;
};

export type UsageInfo = {
  total_cost: string | null;
  session_percent: string | null;
  session_reset: string | null;
  week_percent: string | null;
  week_reset: string | null;
  models: UsageModel[];
  duration_api: string | null;
  duration_wall: string | null;
  lines_added: number | null;
  lines_removed: number | null;
  human_readable?: string;
};

export type StatusInfo = {
  version: string | null;
  model: string | null;
  mcp: string | null;
  human_readable?: string;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`${res.status} ${res.statusText}: ${detail}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<{ ok: boolean; claude_projects_dir: string }>('/health'),
  projects: () => request<Project[]>('/projects'),
  sessions: (projectName: string) =>
    request<Session[]>(`/projects/${encodeURIComponent(projectName)}/sessions`),
  projectStats: (projectName: string) =>
    request<ProjectStats>(`/projects/${encodeURIComponent(projectName)}/stats`),

  getPrompts: (sid: string) =>
    request<{ session_id: string; prompts: string[]; saved_files: FileMeta[] }>(
      `/sessions/${sid}/prompts`,
    ),
  savePrompts: (sid: string) =>
    request<{ saved: FileMeta }>(`/sessions/${sid}/prompts/save`, { method: 'POST' }),

  getCost: (sid: string) =>
    request<{
      session_id: string;
      // Not run through _enrich_with_cumulative like saved_files below,
      // so only the base fields + saved_via are present here — not
      // total/cumulative/segment_reset/forced_reset.
      latest: (FileMeta & { saved_via: string | null }) | null;
      total: number | null;
      saved_files: CostFileMeta[];
      cost_stale: boolean;
      cost_missing: boolean;
      prompts_after_cost: number;
    }>(`/sessions/${sid}/cost`),
  saveCost: (sid: string, text: string, segmentReset = false) =>
    request<{ saved: FileMeta; parsed_total: number | null }>(
      `/sessions/${sid}/cost/save`,
      {
        method: 'POST',
        body: JSON.stringify({ text, segment_reset: segmentReset }),
      },
    ),

  getContext: (sid: string) =>
    request<{
      session_id: string;
      latest: FileMeta | null;
      usage: ContextUsage | null;
      saved_files: FileMeta[];
    }>(`/sessions/${sid}/context`),
  saveContext: (sid: string, text: string) =>
    request<{ saved: FileMeta; parsed_usage: ContextUsage | null }>(
      `/sessions/${sid}/context/save`,
      { method: 'POST', body: JSON.stringify({ text }) },
    ),

  getCombined: (sid: string) => request<CombinedSession>(`/sessions/${sid}/combined`),

  getSettings: () => request<Settings>('/settings'),
  updateSettings: (trackingMode: TrackingMode) =>
    request<Settings>('/settings', {
      method: 'PUT',
      body: JSON.stringify({ tracking_mode: trackingMode }),
    }),

  getUsage: (sid: string) =>
    request<{
      session_id: string;
      latest: FileMeta | null;
      latest_usage: UsageInfo | null;
      // Cumulative notional cost across all /usage captures — same
      // delta/reset accounting as /cost's `total`.
      total: number | null;
      saved_files: UsageFileMeta[];
    }>(`/sessions/${sid}/usage`),
  saveUsage: (sid: string, text: string, segmentReset = false) =>
    request<{ saved: FileMeta; parsed: UsageInfo | null }>(
      `/sessions/${sid}/usage/save`,
      {
        method: 'POST',
        body: JSON.stringify({ text, segment_reset: segmentReset }),
      },
    ),
  latestUsage: () =>
    request<{ latest: FileMeta | null; usage: UsageInfo | null }>(`/usage/latest`),

  getStatus: (sid: string) =>
    request<{
      session_id: string;
      latest: FileMeta | null;
      latest_status: StatusInfo | null;
      saved_files: FileMeta[];
    }>(`/sessions/${sid}/status`),
  saveStatus: (sid: string, text: string) =>
    request<{ saved: FileMeta; parsed: StatusInfo | null }>(
      `/sessions/${sid}/status/save`,
      { method: 'POST', body: JSON.stringify({ text }) },
    ),

  readFile: (path: string) =>
    request<{ path: string; content: string }>(
      `/files/read?path=${encodeURIComponent(path)}`,
    ),

  // Direct download URLs — the browser/Linking follows the Content-Disposition
  // header, so there's no JSON response to parse here (unlike `request`).
  exportSessionsExcelUrl: () => `${API_BASE}/export/sessions.xlsx`,
  exportSessionsCsvUrl: () => `${API_BASE}/export/sessions.csv`,
};
