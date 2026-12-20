# Vigil HTTP API (v1)

Base URL: `http://127.0.0.1:7878/api/v1`. The UI is served from `/` on the same origin.

## Conventions

- **Auth.** Every route except `GET /bootstrap` needs `Authorization: Bearer <token>`. The UI gets the token from
  `GET /api/v1/bootstrap` (same origin only). `GET /stream` also accepts `?token=<token>` because `EventSource` cannot
  set headers.
- **Writes** (`POST`, `PATCH`, `PUT`) must also send the header `X-Vigil-Request: 1`.
- **Envelope.** Every JSON response is:

  ```json
  { "data": <payload>, "error": null, "meta": { "next_cursor": "" } }
  ```

  On failure `data` is `null` and `error` is `{ "code": "not_found", "message": "session not found" }`. Codes:
  `bad_request`, `unauthorized`, `forbidden`, `not_found`, `internal`.
- **Time.** All timestamps are unix milliseconds (integers). Range parameters `from` (inclusive) and `to` (exclusive)
  are unix milliseconds. `tz` is an IANA zone name (for example `Asia/Kolkata`); default is the daemon's local zone.
- **Money.** `cost_micros` is estimated cost in millionths of a US dollar.
- **Limits.** `limit` defaults vary per route; the maximum is 500.
- **Pagination.** When `meta.next_cursor` is non-empty, pass it back as `cursor` to get the next page.

## Types

```ts
type Session = {
  id: string;            // "<source>:<native id>", URL-encode it in paths
  source: string;        // "claudecode" | "codex" | "copilot" | "cursor" | "gemini" | …
  native_id: string;
  title: string;         // may be ""
  cwd: string; git_branch: string; model: string;
  parent_id: string;     // "" unless relation is set
  relation: string;      // "" | "subagent" | "resume" | "fork"
  spawn_call_id: string; // tool_call_id of the call in the parent that started this session; "" when the tool does not record it
  started_at: number; last_at: number;
  message_count: number; user_turns: number; tool_calls: number; errors: number;
  tokens_in: number; tokens_out: number; cache_read: number; cache_write: number;
  cost_micros: number; archived: boolean;
  client: string;           // app the session was run from when it keeps its own record ("Claude Desktop"); "" otherwise
  client_archived: boolean; // archived in that app; separate from `archived`, which is Vigil's own archive
};
// title is, in order: the title the user typed in the app, the tool's title, the first prompt.

type Part = {
  id: number;
  kind: "text" | "thinking" | "tool_call" | "tool_result" | "image";
  text: string;            // clipped to 32 KB; see `clipped`
  tool_name?: string; tool_call_id?: string;
  tool_input?: string;     // JSON string for tool_call parts
  is_error?: boolean;
  bytes: number;           // full size of the original text
  clipped?: boolean;       // true when `text` is shorter than the original
};

type Message = {
  seq: number;             // ordering key and pagination cursor
  id: string;
  role: "user" | "assistant" | "system" | "tool";   // "tool" = a message that only carries tool results
  model: string; ts: number;
  vault_seq: number;       // pass to GET /raw/{vault_seq}
  parts: Part[];
  usage?: {                // token usage for this message. Tools that report usage separately (Codex) have it
                           // attached to the latest assistant message before the report
    in: number; out: number; cache_read: number; cache_write: number;
    cost_micros: number;   // estimated; 0 when the model has no price
  };
};

type PriceEntry = {
  match: string;           // lower-case substring of the model id; first match wins, overrides before bundled
  provider: string;
  input: number; output: number; cache_read: number; cache_write: number;   // US dollars per million tokens
};

type Totals = {
  sessions: number; messages: number; user_turns: number; tool_calls: number; errors: number;
  tokens_in: number; tokens_out: number; cache_read: number; cache_write: number; cost_micros: number;
};
```

## Routes

### `GET /bootstrap`
No auth. `data: { token: string, version: string }`.

### `GET /health`
`data: { ok: true, version: string, vault_records: number, sessions: number, messages: number, ingest: { backfilling: boolean, last_batch_at: number }, machine: Machine }`

`Machine` is `{ id: string, name: string }`: this computer. The id is random, made once, and written into every
sealed vault segment, so history stays attributable if vaults from several machines are ever combined. It is not tied
to any account.

### `GET /sessions`
Query: `source`, `client` (app name, or `none` for sessions with no app recorded), `model`, `project` (exact cwd), `q` (the shown title contains it; a first prompt behind a real title is not searched), `from`, `to` (by last activity), `archived=1`
(include archived), `subagents=1` (include subagent sessions), `errors=1` (only sessions with errors), `cursor`,
`limit` (default 100). Ordered by `last_at` descending. `data: Session[]`.

### `GET /sessions/{id}`
`data: { session: Session, children: Session[] }` (children are subagents, resumes and forks).

### `PATCH /sessions/{id}`
Body `{ "archived": boolean }`. `data: Session`. Archiving only hides a session; nothing is deleted.

### `GET /sessions/{id}/messages`
Query: `after` (message `seq`, default 0), `limit` (default 200). Oldest first. `data: Message[]`;
`meta.next_cursor` is the last `seq` when more may exist (pass as `after`).

`tail=N` instead returns the last N messages (still oldest first, maximum 500, no cursor). `tail` and `after` cannot be
combined. Use it for "what is this session doing now" without paging through a long history.

### `GET /raw/{vault_seq}`
The original record exactly as the agent tool wrote it.
`data: { seq: number, source: string, locator: string, key: string, observed_at: number, raw: string }`

### `GET /search`
Query: `q` (required), `source`, `project`, `kind`, `from`, `to`, `limit` (default 50), `sort` (`relevance`, the default, or `newest`). Best match first, with tool output weighted down so a word in a long command listing does not outrank the same word in a prompt or reply; `sort=newest` lists the latest messages first. When a query matches more than 3,000 records, only the 3,000 most recent
matches that pass the filters are ranked.

```ts
type Hit = {
  session_id: string; title: string; source: string; cwd: string;
  message_seq: number; part_id: number; kind: string; role: string; ts: number;
  snippet: string;   // matched terms are wrapped in "\u0001" … "\u0002"; render as text and highlight between markers
};
```

`data: Hit[]`

### `GET /analytics/overview`
Query: `from`, `to`, `source`, `model`, `project`.
`data: { current: Totals, previous: Totals }`; `previous` is the window of equal length just before `from`
(all zeros when `from` is not given).

### `GET /analytics/timeseries`
Query: `bucket` (`day` default, or `hour`), `group` (`""` default, `source`, `model`, `project`), `from`, `to`, `tz`,
plus the overview filters. `data: Array<{ t: number, group: string } & Totals>`, ordered by `t`. Empty buckets are
omitted.

### `GET /analytics/breakdown`
Query: `dim` (`source` | `model` | `project`, required), `from`, `to`, `limit` (default 50).
`data: Array<{ key: string } & Totals>`, largest token count first. Messages, tokens and cost count the work done in
the period, keyed by where it happened. `sessions` counts top-level sessions active in the period (last activity on or
after `from`, started before `to`) whose own `source`, `model` or folder is the key: the same sessions
`GET /sessions?project=…&from=…` lists. A project row can have work but no sessions when the sessions that worked
there have since moved to another folder.

### `GET /analytics/tools`
Query: `from`, `to`, `limit` (default 30). `data: Array<{ name: string, calls: number, errors: number }>`

### `GET /analytics/heatmap`
Query: `from`, `to`, `tz`. One row per local day with activity.
`data: Array<{ day: string /* YYYY-MM-DD */, messages: number, tokens: number, cost_micros: number }>`

### `GET /analytics/hours`
Query: `from`, `to`, `tz`. Activity by weekday and hour.
`data: Array<{ weekday: number /* 0 = Sunday */, hour: number /* 0–23 */, messages: number }>`

### `GET /facts`
Query: `tz`. Fun facts computed from all history.
`data: Array<{ id: string, title: string, value: string, detail: string, session_id?: string }>`. Facts about one session
(`longest`, `most_turns`, `priciest`) carry its `session_id` and name it in `detail` by title and project. Money reads
like `$4,411.42`. The project count leaves out folders used only by subagents, matching `GET /projects`.

### `GET /projects`
`data: Array<{ path: string, sessions: number, messages: number, tokens: number, cost_micros: number, last_at: number, sources: string /* comma separated */ }>`

### `GET /sources`
Every adapter Vigil knows, with or without data.

```ts
type Source = {
  id: string; name: string; provider: string;
  status: "ok" | "no_data" | "error";
  detail: string;          // path watched, or the error
  verified: boolean;       // false = built from documentation, not yet checked against real data on this machine
  sessions: number; messages: number; last_at: number;
  kind: "transcripts" | "metadata";
};
```

`data: Source[]`

`kind: "metadata"` marks an adapter that reads no transcripts of its own but tags sessions another adapter reads
(Claude Desktop tags Claude Code sessions with the app name and its titles). For those, `sessions`, `messages` and
`last_at` count the sessions it tagged, and `status` is `ok` once it has tagged at least one.

### `GET /models`
`data: Array<{ id: string, provider: string, priced: boolean }>`: every model seen, and whether a price is known.

### `GET /launch/tools`
Agents Vigil can start on this machine.
`data: Array<{ id: string, name: string, prompt: boolean, available: boolean }>`. `id` matches the source id;
`prompt` says whether a first prompt can be given; `available` is true when both the tool and tmux are installed.

### `POST /launch`
Starts an agent in a new, detached tmux session.

Body: `{ "tool": string, "cwd": string, "prompt"?: string, "open_terminal"?: boolean }`. `tool` is an `id` from
`GET /launch/tools`; `cwd` is an absolute path to an existing folder; `prompt` (at most 16 KB) only for tools with
`prompt: true`; `open_terminal: true` also opens a Terminal window attached to the session.

`data: { tmux_session: string, attach_command: string, terminal_opened: boolean, terminal_error: string }`.
The session runs even when no window could be opened (`terminal_error` says why); attach with `attach_command`.
The new session shows up in `GET /sessions` once the tool writes its first record, usually within seconds.

Invalid input returns `bad_request` with a message meant for the user (unknown tool, folder missing, tool or tmux not
installed). Only tools on the fixed list can be started, and the prompt is passed to the tool as one argument; it is
never run through a shell.

### `POST /sessions/{id}/prompt`
Sends a new prompt into an existing session and follows the turn live. Claude Code sessions only (including ones
started from Claude Desktop); subagent sessions cannot be resumed.

Vigil resumes the session headless (`claude -p --resume <native id> --output-format stream-json`) in the session's own
folder. The id and folder come from Vigil's index, never from the request; the prompt (with any images) is passed on
stdin as one stream-json user message (`--input-format stream-json`) and never through a shell. The agent appends the turn to the same transcript, so the input and output are also archived like any
other turn and appear in `GET /sessions/{id}/messages`.

Body: `{ "prompt": string, "permission_mode"?: "plan" | "default" | "acceptEdits" | "auto" | "bypassPermissions", "model"?: string, "effort"?: string,
"budget_usd"?: number, "images"?: Array<{ "media_type": string, "data": string }>, "force"?: boolean }`. `prompt` is at
most 32 KB. `model` is empty (keep the session's), an alias (`fable`, `opus`, `sonnet`, `haiku`) or a full Claude model
name. `effort` is empty or one of `low`, `medium`, `high`, `xhigh`, `max`. `budget_usd` is 0 (no cap) or 0.01 to 1000 and
stops the turn once spent (`--max-budget-usd`). `images`: at most 4, base64 without a `data:` prefix, PNG, JPEG, GIF or
WebP, at most 5 MB each; the bytes must match `media_type`. `permission_mode` defaults to `default`. Your Claude Code allow and deny rules apply as in a terminal. A
tool call that still needs approval (in `default` and `plan`, or anything `acceptEdits` does not cover) waits in
`approvals` until it is answered with `POST /prompt-runs/{id}/approve`; denied calls are counted in
`outcome.permission_denials`. `auto` lets Claude Code's safety check approve or block each call; `bypassPermissions`
skips every check (`dontAsk`, which refuses instead of asking, is not accepted).

`data: PromptRun` with `status: "running"`. Progress arrives as `prompt_run` stream events.

Errors: `bad_request` (not a Claude Code session, folder gone, empty or oversized prompt, unknown mode, Claude Code not
installed); `session_active` (409: the session had activity in the last 2 minutes and may be open in another window;
send again with `force: true` to go ahead); `conflict` (409: a run is already going in this session, or 3 runs are
going in total).

`PromptRun`: `{ id, session_id, prompt, permission_mode, model, effort, budget_usd, images (count), status: "running" | "succeeded" | "failed" | "cancelled" |
"timed_out", started_at, ended_at, error, outcome?: { text, is_error, cost_usd, turns, permission_denials,
denied_tools (refused tool names), duration_ms, stop_reason }, events: PromptEvent[], event_count, dropped_events,
approvals?: Approval[] }`.
`Approval` (a tool call the agent is waiting on): `{ id, tool, input (compact JSON), description?, blocked_path?, rules?
(what "always allow" saves, e.g. "Bash(npm test)"), at }`.
`PromptEvent`: `{ seq, at, kind: "status" | "text" | "thinking" | "tool_call" | "tool_result" | "result" | "error",
text?, tool?, is_error? }`. Event text is cut to 4 KB and thinking text is never included; the full turn is in the
transcript. A run stops after 30 minutes. Vigil remembers the last 50 finished runs until it restarts.

### `POST /prompt-runs/{id}/approve`
Answers a tool call the run is waiting on. Body: `{ "request_id": string, "decision": "allow" | "allow_always" |
"deny", "rule"?: string, "scope"?: "project" | "user" }`. `allow_always` also saves a rule so neither Vigil nor the
terminal asks again: without `rule`, Claude Code's own suggestion (`rules`); with one, that rule, written the way
Claude Code writes rules (`Bash`, `Bash(npm test)`, `Bash(git fetch:*)`), for the tool being asked about, on one line
of at most 500 characters. `scope` picks where it is saved: `project` (default, the project's
`.claude/settings.local.json`) or `user` (`~/.claude/settings.json`, every project). `data: PromptRun`. Errors:
`not_found`; `conflict` (the request was already answered, withdrawn, or the run ended); `bad_request` (unknown
decision or scope, or a rule that is malformed or for another tool).

### `GET /prompt-runs`
Every run Vigil remembers, newest first, without events: the page uses it to find runs waiting for an approval in
any session. `data: PromptRun[]`

### `GET /sessions/{id}/prompt-runs`
The runs Vigil remembers for a session, newest first, without events. `data: PromptRun[]`

### `GET /prompt-runs/{id}`
One run with its events (the last 2000; `dropped_events` counts older ones). `data: PromptRun`

### `POST /prompt-runs/{id}/cancel`
Stops a running run and every process it started. Cancelling a finished run does nothing. `data: PromptRun`

### `GET /settings/awake`
Whether Vigil keeps this computer from going to sleep while agents are working.
`data: { enabled: boolean, holding: boolean, supported: boolean, detail: string }`. `enabled` is the setting;
`holding` is true while sleep is being prevented right now (the setting is on and a record arrived in the last
10 minutes); `detail` is one sentence for the user.

### `PUT /settings/awake`
Body `{ "enabled": boolean }`. Saved in `~/.vigil/settings.json` and applied at once. `data` as above.
It prevents idle sleep only (macOS `caffeinate -i`, Linux `systemd-inhibit`, Windows `SetThreadExecutionState`). Closing a laptop lid on battery still sleeps the machine.

### `GET /settings/updates`
The opt-in check for a newer Vigil. `data: { enabled, current, latest, available, checked_at }`. `enabled` is false
by default; while it is off Vigil makes no outbound calls and `latest`/`available` are empty. `not_found` for
development builds and when `VIGIL_NO_UPDATE_CHECK` is set. The same object is in `GET /health` as `update`.

### `PUT /settings/updates`
Body `{ "enabled": boolean }`. Saved in `~/.vigil/update.json`. Turning it on checks at once, then once a day: a GET
to `https://registry.npmjs.org/vigil-dashboard/latest` with `User-Agent: vigil/<version>` and nothing else.
`data` as above.

### `GET /settings/machine`
`data: Machine`.

### `PUT /settings/machine`
Body `{ "name": string }` (1 to 60 characters, one line) renames this machine. The id cannot be changed.
`data: Machine`.

### `GET /settings/prices`
`data: { path: string, editable: boolean, overrides: PriceEntry[], bundled: PriceEntry[] }`. `path` is the override
file (`~/.vigil/prices.json`).

### `PUT /settings/prices`
Body `{ "models": PriceEntry[] }` replaces all overrides (send `[]` to remove them). At most 200 entries; prices must
be between 0 and 100000. The file is saved, then every stored cost is recomputed with the new prices (token counts are
never changed), and a `prices` event is sent on the stream. `data` is the same as `GET /settings/prices`.
Invalid input returns `bad_request` and changes nothing.

### `GET /vault/status`

```ts
data: {
  dir: string;
  vault: { records: number, sealed_segments: number, sealed_bytes: number, plain_bytes: number, active_bytes: number };
  index: { sessions: number, messages: number, parts: number, bytes: number };
  last_verify: { at: number, ok: boolean, problems: string[] } | null;
  last_snapshot: { at: number, path: string } | null;
}
```

### `POST /vault/verify`
Runs a full verification. `data: { at: number, ok: boolean, segments: number, records: number, problems: string[] }`

### `POST /vault/snapshot`
Writes an index snapshot. `data: { at: number, path: string }`

### `GET /stream` (Server-Sent Events)
Events:

| Event | Data | Meaning |
|---|---|---|
| `hello` | `{ "version": "…" }` | Sent once on connect |
| `sessions` | `{ "ids": string[], "new_messages": number }` | These sessions changed; refetch what is on screen |
| `prices` | `{ "overrides": number }` | Prices changed and costs were recomputed; refetch anything that shows cost |
| `ingest` | `{ "backfilling": boolean, "vault_records": number }` | Progress during backfill, sent about once a second |
| `prompt_run` | `{ "run": PromptRun, "event"?: PromptEvent }` | A prompt run changed: a new step (`event`), or its status (no `event`). `run.events` is always empty here |

A comment line (`: ping`) is sent every 20 seconds to keep the connection open.
