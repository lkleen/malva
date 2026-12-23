---
name: log-trace-analysis
description: Analysing what happened to one request or background job by following its traceId through the stored logs — finding the traceId from a symptom (error, status code, time, browser traceparent), fetching every line of the trace in time order across services, building a timeline, locating the first failure and its cause, and reporting it. Use when asked why a request or job failed or was slow, to investigate an error, a 5xx, a traceId or traceparent, or to analyse log traces. Running the store is its own skill; the query syntax is the store's query skill (e.g. victorialogs-query).
---

# Log trace analysis

Follows one `traceId` (see the `logging` skill's trace id contract) through the stored logs and
explains what happened. The project's `logging-project` skill says where the logs are stored and
how to reach the store; the store's query skill (e.g. `victorialogs-query`) gives the syntax.
Without a store, the same procedure works on `docker compose logs <service>` piped through `jq`.

## Rules

- **Discover before concluding.** An empty result from a wrong field name, a wrong time range or a
  store that is not running looks exactly like "nothing happened". Before reporting "no lines",
  check that the store has lines for that period at all (`_time:<range>` with `limit=5`) and that
  the field is named as you think (field names query).
- **Always bound the time** of every query; never scan the whole store.
- **Facts from the log, inference labelled.** Every claim in the report quotes or cites a log line
  (time + service + message); a suspected cause that no line shows is marked as a hypothesis.
- **Log content stays local.** Logs carry personal data. Do not send log lines to external
  services, issues or pull requests without the user's say-so, and quote only what the report
  needs.
- Read-only: analysing a trace never changes data, restarts services or edits retention.

## 1. Find the traceId

In order of preference:

1. **Given by the user**: a `traceId` (32 hex) or a full `traceparent` header
   (`00-<traceId>-<spanId>-<flags>`: the traceId is the second field).
2. **From the browser**: the `traceparent` response header of the failed call (DevTools → Network),
   or the frontend logger's console line, which carries `traceId`.
3. **From a symptom**: query the period around the reported time for `level:error` (or `fatal`,
   `warn`), a status code (`res.statusCode:>=500`), a route (`req.url`) or a message word, and
   list the distinct `traceId` values with their first time and message. Ask the user which one
   matches when several do. A group with an **empty** `traceId` holds lines outside any request or
   job: startup and shutdown, connection pools, other services (e.g. a proxy failing to reach a
   service that is still starting). List them with `-traceId:*`; they are context, not a trace.
4. **Background job**: a scheduled run has its own `traceId`; find the job's start line ("sync run
   started" or similar) near the reported time.

## 2. Fetch the whole trace

- Query `traceId:"<id>"` over a range comfortably around the event (e.g. ±1 h; widen if the first
  or last line sits at the edge), all fields, sorted by time ascending.
- Lines **without** a `traceId` can still belong to the story: startup, database or proxy lines of
  other services. Fetch the same time window (a few seconds around the trace's first and last
  line) for the other services (stream field, e.g. `container`) at `warn` and above.
- Frontend console lines are not stored server-side; ask the user for them when the browser side
  matters.

## 3. Analyse

1. **Timeline**: one row per line — time, service, level, message, the key fields (route, status,
   duration, error code). Collapse repeated identical lines into one row with a count.
2. **Outcome**: how did the trace end (status code, "completed", a final error, or no end line,
   which means a hang or a crash)?
3. **First failure**: the earliest `error`/`fatal` line, or the first line that deviates from the
   normal path. Later errors are often consequences of it.
4. **Cause**: the `err` object (type, message, stack top frame, error code) of the first failure,
   plus the concurrent lines from other services (database restart, proxy timeout, out of
   memory).
5. **Timing**: gaps between consecutive lines and the request's duration; a long gap before a line
   points at the slow step.
6. **Compare** (optional): a successful trace of the same route or job shows which step is
   missing or slower.

## With VictoriaLogs

Tested LogsQL for the steps above (send with `--data-urlencode 'query=...'` to
`/select/logsql/query`; see `victorialogs-query`). Nested JSON fields are flattened with dots
(`req.url`, `res.statusCode`). Plain-text lines of other services have no `level`, hence the
regex on the message in the last row.

| Step                   | Query                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Store has data at all  | `_time:1h` with `limit=5`                                                                                           |
| Symptom: server errors | `_time:1h res.statusCode:>=500`                                                                                     |
| Candidate traceIds     | `_time:1h level:error \| stats by (traceId) min(_time) first_seen, count() lines`                                   |
| Whole trace, in order  | `_time:1h traceId:"<id>" \| sort by (_time)`                                                                        |
| Other services, window | `_time:[<start>, <end>] -{container="<app stream>"} (level:(warn OR error OR fatal) OR ~"(?i)error\|fatal\|panic")` |

## 4. Report

```
Trace <traceId> — <route or job>, <start time> to <end time>, <outcome>

Timeline
| Time | Service | Level | Message / key fields |

First failure: <time, service, message>
Cause: <what the lines show>  (or: Hypothesis: <...> — not shown by any line)
Related: <lines from other services in the same window, if any>
Next step: <a concrete check or fix, or the question for the user>
```

Keep the report to what the user asked; offer the full timeline only when it is long.
