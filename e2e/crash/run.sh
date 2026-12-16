#!/bin/bash
# Crash loop: kill -9 the daemon many times while it ingests, then check that nothing was lost or duplicated.
#
#   RUNS=50 MESSAGES=600000 e2e/crash/run.sh
#
# Uses a synthetic home directory and a temporary data directory; it never touches ~/.vigil or real agent data.
set -euo pipefail

RUNS="${RUNS:-50}"
MESSAGES="${MESSAGES:-600000}"
PORT="${PORT:-17931}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/vigil-crash.XXXXXX")"
PID=""

cleanup() {
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then kill -9 "$PID" 2>/dev/null || true; fi
  if [ "${KEEP:-0}" = "1" ]; then
    echo "kept $WORK"
  elif [ -n "$WORK" ] && [ -d "$WORK/home" ]; then # only ever the directory this script made
    rm -r "$WORK"
  fi
}
trap cleanup EXIT

echo "building into $WORK"
(cd "$ROOT" && go build -o "$WORK/vigil" ./cmd/vigil && go build -o "$WORK/vigil-gen" ./cmd/vigil-gen)
"$WORK/vigil-gen" -home "$WORK/home" -messages "$MESSAGES" -seed 42

start() { # start <data dir>
  env -u CLAUDE_CONFIG_DIR -u CODEX_HOME -u XDG_CONFIG_HOME HOME="$WORK/home" VIGIL_HOME="$1" VIGIL_ADDR="127.0.0.1:$PORT" "$WORK/vigil" serve >>"$1.log" 2>&1 &
  PID=$!
}

api() { # api <data dir> <path>; prints the JSON body, fails when the daemon is not answering
  curl -sf --max-time 2 -H "Authorization: Bearer $(cat "$1/token" 2>/dev/null)" "http://127.0.0.1:$PORT/api/v1$2"
}

state() { # state <data dir>: "down", "backfilling" or "idle"
  local body
  if ! body="$(api "$1" /health 2>/dev/null)"; then echo down; return; fi
  if echo "$body" | grep -q '"backfilling":true'; then echo backfilling; else echo idle; fi
}

wait_idle() { # wait until the backfill has finished and the record count has stopped moving
  local last="" now="" calm=0
  for _ in $(seq 1 3600); do
    if [ "$(state "$1")" = "idle" ]; then
      now="$(api "$1" /health | grep -oE '"vault_records":[0-9]+')"
      if [ "$now" = "$last" ]; then calm=$((calm + 1)); else calm=0; fi
      last="$now"
      if [ "$calm" -ge 3 ]; then return 0; fi
    fi
    if ! kill -0 "$PID" 2>/dev/null; then echo "daemon exited; see $1.log" >&2; return 1; fi
    sleep 0.5
  done
  echo "timed out waiting for the backfill" >&2
  return 1
}

summary() { # summary <data dir>: everything that must match between the clean and the crashed run
  api "$1" /health | grep -oE '"(vault_records|sessions|messages)":[0-9]+' | sort | tr '\n' ' '
  echo
  api "$1" /analytics/overview | sed -E 's/.*"current":(\{[^}]*\}).*/totals=\1/'
}

stop() {
  kill -TERM "$PID"
  wait "$PID" 2>/dev/null || true
  PID=""
}

echo "== clean run"
start "$WORK/clean"
wait_idle "$WORK/clean"
summary "$WORK/clean" | tee "$WORK/clean.summary"
stop
env -u CLAUDE_CONFIG_DIR -u CODEX_HOME -u XDG_CONFIG_HOME HOME="$WORK/home" VIGIL_HOME="$WORK/clean" "$WORK/vigil" verify

echo "== $RUNS kills"
killed_backfilling=0 killed_starting=0 killed_idle=0
for i in $(seq 1 "$RUNS"); do
  start "$WORK/crash"
  # A random moment between 0.05 s and 0.85 s after start.
  sleep "$(awk -v r="$RANDOM" 'BEGIN { printf "%.3f", 0.05 + (r % 800) / 1000 }')"
  case "$(state "$WORK/crash")" in
    backfilling) killed_backfilling=$((killed_backfilling + 1)) ;;
    down) killed_starting=$((killed_starting + 1)) ;;
    idle) killed_idle=$((killed_idle + 1)) ;;
  esac
  kill -9 "$PID"
  wait "$PID" 2>/dev/null || true
  PID=""
done
echo "killed while backfilling=$killed_backfilling, while starting or recovering=$killed_starting, while idle=$killed_idle"

echo "== final run after the kills"
start "$WORK/crash"
wait_idle "$WORK/crash"
summary "$WORK/crash" | tee "$WORK/crash.summary"
stop
env -u CLAUDE_CONFIG_DIR -u CODEX_HOME -u XDG_CONFIG_HOME HOME="$WORK/home" VIGIL_HOME="$WORK/crash" "$WORK/vigil" verify

if ! diff "$WORK/clean.summary" "$WORK/crash.summary"; then
  echo "FAIL: the crashed run differs from the clean run" >&2
  exit 1
fi
if [ "$killed_idle" -gt $((RUNS / 2)) ]; then
  echo "FAIL: most kills landed after the backfill had finished; raise MESSAGES" >&2
  exit 1
fi
echo "PASS: $RUNS kills, same records, sessions, messages and totals as the clean run; verify clean"
