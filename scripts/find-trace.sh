#!/bin/bash
# Prints every stored log line of one trace id, oldest first. Needs the log collector (Compose
# profile `logs`). Run it in the folder of your Compose file; if that is not called
# docker-compose.yml, name it: COMPOSE_FILE=docker-compose.example.yml scripts/find-trace.sh <id>
set -euo pipefail

TRACE_ID="${1:-}"
if ! [[ "$TRACE_ID" =~ ^[0-9a-f]{32}$ ]]; then
  echo "Usage: $0 <trace id: 32 characters, 0-9 and a-f> [period, default 30d]" >&2
  exit 2
fi
PERIOD="${2:-30d}"
if ! [[ "$PERIOD" =~ ^[0-9]+[mhdwy]$ ]]; then
  echo "The period must look like 15m, 24h, 30d or 1y, got: $PERIOD" >&2
  exit 2
fi

CONTAINER="$(docker compose --profile logs ps -q victorialogs)"
if [ -z "$CONTAINER" ]; then
  echo "The log store is not running. Start it with: docker compose --profile logs up -d" >&2
  exit 1
fi

# The store publishes no port, so the query runs inside its network.
LINES="$(docker run --rm --network "container:$CONTAINER" curlimages/curl:8.11.1 -sS --fail-with-body \
  --data-urlencode "query=_time:$PERIOD traceId:=\"$TRACE_ID\" | sort by (_time)" \
  http://127.0.0.1:9428/select/logsql/query)"
if [ -z "$LINES" ]; then
  echo "No log lines with this trace id in the last $PERIOD." >&2
  exit 1
fi
printf '%s\n' "$LINES"
