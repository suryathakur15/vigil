/** API types. Mirrors docs/api.md exactly. */

export type Session = {
  id: string;
  source: string;
  native_id: string;
  title: string;
  cwd: string;
  git_branch: string;
  model: string;
  parent_id: string;
  relation: string;
  /** Tool call in the parent that started this session; '' when the tool does not record it. */
  spawn_call_id: string;
  started_at: number;
  last_at: number;
  message_count: number;
  user_turns: number;
  tool_calls: number;
  errors: number;
  tokens_in: number;
  tokens_out: number;
  cache_read: number;
  cache_write: number;
  cost_micros: number;
  archived: boolean;
  /** The app the session was run from when that app keeps its own record, e.g. "Claude Desktop"; "" otherwise. */
  client: string;
  /** Archived in that app; separate from `archived`, which is Vigil's own archive. */
  client_archived: boolean;
};

export type PartKind = 'text' | 'thinking' | 'tool_call' | 'tool_result' | 'image';

export type Part = {
  id: number;
  kind: PartKind;
  text: string;
  tool_name?: string;
  tool_call_id?: string;
  tool_input?: string;
  is_error?: boolean;
  bytes: number;
  clipped?: boolean;
};

export type Role = 'user' | 'assistant' | 'system' | 'tool';

/** Token usage the tool reported for one message. `cost_micros` is 0 when the model has no price. */
export type Usage = {
  in: number;
  out: number;
  cache_read: number;
  cache_write: number;
  cost_micros: number;
};

export type Message = {
  seq: number;
  id: string;
  role: Role;
  model: string;
  ts: number;
  vault_seq: number;
  parts: Part[];
  usage?: Usage;
};

/** Prices are US dollars per million tokens. */
export type PriceEntry = {
  match: string;
  provider: string;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
};

export type PriceSettings = { path: string; editable: boolean; overrides: PriceEntry[]; bundled: PriceEntry[] };

export type Totals = {
  sessions: number;
  messages: number;
  user_turns: number;
  tool_calls: number;
  errors: number;
  tokens_in: number;
  tokens_out: number;
  cache_read: number;
  cache_write: number;
  cost_micros: number;
};

export type Bootstrap = { token: string; version: string };

/** This computer. The id is random and fixed; the name is chosen by the user. */
export type Machine = { id: string; name: string };

export type Health = {
  ok: boolean;
  version: string;
  vault_records: number;
  sessions: number;
  messages: number;
  ingest: { backfilling: boolean; last_batch_at: number };
  /** Empty id and name when the daemon is older than the machine API. */
  machine: Machine;
  /** Null for development builds, when update checks are off, or on daemons older than the check. */
  update: UpdateStatus | null;
};

export type UpdateStatus = { enabled: boolean; current: string; latest: string; available: boolean; checked_at: number };

export type SessionDetail = { session: Session; children: Session[] };

export type RawRecord = {
  seq: number;
  source: string;
  locator: string;
  key: string;
  observed_at: number;
  raw: string;
};

export type Hit = {
  session_id: string;
  title: string;
  source: string;
  cwd: string;
  message_seq: number;
  part_id: number;
  kind: string;
  role: string;
  ts: number;
  snippet: string;
};

export type Overview = { current: Totals; previous: Totals };
export type TimePoint = { t: number; group: string } & Totals;
export type BreakdownRow = { key: string } & Totals;
export type ToolStat = { name: string; calls: number; errors: number };
export type HeatDay = { day: string; messages: number; tokens: number; cost_micros: number };
export type HourCell = { weekday: number; hour: number; messages: number };
/** `session_id` is set on facts about one session; the card links to it. */
export type Fact = { id: string; title: string; value: string; detail: string; session_id?: string };

export type Project = {
  path: string;
  sessions: number;
  messages: number;
  tokens: number;
  cost_micros: number;
  last_at: number;
  sources: string;
};

/** An agent tool Vigil can start. `available` needs both the tool and tmux installed. */
export type LaunchTool = { id: string; name: string; prompt: boolean; available: boolean };

export type LaunchRequest = { tool: string; cwd: string; prompt?: string; open_terminal?: boolean };

export type LaunchResult = { tmux_session: string; attach_command: string; terminal_opened: boolean; terminal_error: string };

export type SourceStatus = 'ok' | 'no_data' | 'error';

export type Source = {
  id: string;
  name: string;
  provider: string;
  status: SourceStatus;
  detail: string;
  verified: boolean;
  sessions: number;
  messages: number;
  last_at: number;
  /** transcripts: reads conversations. metadata: only tags sessions another source reads; counts are those sessions. */
  kind: 'transcripts' | 'metadata';
};

export type ModelInfo = { id: string; provider: string; priced: boolean };

export type VaultStatus = {
  dir: string;
  vault: {
    records: number;
    sealed_segments: number;
    sealed_bytes: number;
    plain_bytes: number;
    active_bytes: number;
  };
  index: { sessions: number; messages: number; parts: number; bytes: number };
  last_verify: { at: number; ok: boolean; problems: string[] } | null;
  last_snapshot: { at: number; path: string } | null;
};

export type VerifyResult = {
  at: number;
  ok: boolean;
  segments: number;
  records: number;
  problems: string[];
};

export type SnapshotResult = { at: number; path: string };

export type Page<T> = { items: T[]; nextCursor: string };

export type SessionFilters = {
  source?: string;
  /** App name, or "none" for sessions with no app recorded. */
  client?: string;
  model?: string;
  project?: string;
  q?: string;
  from?: number;
  to?: number;
  archived?: boolean;
  subagents?: boolean;
  errors?: boolean;
};

export type RangeFilters = {
  from?: number;
  to?: number;
  source?: string;
  model?: string;
  project?: string;
};

export type StreamEvent =
  | { type: 'hello'; version: string }
  | { type: 'sessions'; ids: string[]; new_messages: number }
  | { type: 'prices'; overrides: number }
  | { type: 'ingest'; backfilling: boolean; vault_records: number }
  | { type: 'prompt_run'; run: PromptRun; event: PromptEvent | null };

export type PermissionMode = 'plan' | 'default' | 'acceptEdits' | 'auto' | 'bypassPermissions';

export type PromptImage = { media_type: string; data: string };

export type PromptRequest = {
  prompt: string;
  permission_mode: PermissionMode;
  force: boolean;
  model: string;
  effort: string;
  budget_usd: number;
  images: PromptImage[];
};

export type PromptEventKind = 'status' | 'text' | 'thinking' | 'tool_call' | 'tool_result' | 'result' | 'error';

export type PromptEvent = { seq: number; at: number; kind: PromptEventKind; text: string; tool: string; is_error: boolean };

export type PromptOutcome = { text: string; is_error: boolean; cost_usd: number; turns: number; permission_denials: number; denied_tools: string[]; duration_ms: number; stop_reason: string };

/** A tool call the agent is waiting on: the user allows it once, allows it always (saving `rules`), or denies it. */
export type PromptApproval = { id: string; tool: string; input: string; description: string; blocked_path: string; rules: string[]; at: number };

export type PromptDecision = 'allow' | 'allow_always' | 'deny';

/** Where an "always allow" rule is saved: this project's .claude/settings.local.json, or ~/.claude/settings.json. */
export type RuleScope = 'project' | 'user';

/** An answer to a waiting tool call. rule and scope apply to allow_always; no rule saves Claude Code's suggestion. */
export type PromptAnswer = { decision: PromptDecision; rule?: string; scope?: RuleScope };

export type PromptRunStatus = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out';

export type PromptRun = {
  id: string;
  session_id: string;
  prompt: string;
  permission_mode: string;
  model: string;
  effort: string;
  budget_usd: number;
  images: number;
  status: PromptRunStatus;
  started_at: number;
  ended_at: number;
  error: string;
  outcome: PromptOutcome | null;
  events: PromptEvent[];
  event_count: number;
  dropped_events: number;
  /** Tool calls waiting for the user's answer, oldest first. */
  approvals: PromptApproval[];
};
