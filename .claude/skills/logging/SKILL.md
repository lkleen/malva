---
name: logging
description: Framework-agnostic logging rules — mandatory structured fields (time, level, traceId, msg), a decision table for log levels (fatal/error/warn/info/debug/trace) and who acts on each, expected failures vs. errors, log an error once at the top level, the W3C traceparent trace id contract between frontend, backend and background jobs, redaction of secrets and PII, no console.* in app code, a frontend logger, and the mandatory per-run-mode storage, retention and size-cap decision recorded in the project skill logging-project. Use whenever adding or changing log statements, a logger, request tracing, trace or correlation ids, log levels, error logging, or log storage and rotation.
---

# Logging

Framework-agnostic logging rules. `core.md` (error handling, config and secrets, strict typing)
applies on top. Library specifics live in the framework skill (e.g. `pino` for Node). Choosing or
changing a log collector, store or UI is the `log-consumer` skill, not this one.

## 1. Format and fields

- Every line carries `time` (ISO-8601 UTC), `level`, `traceId` and `msg`. More fields are
  structured key/values, never interpolated into `msg`.
- Deployed environments write structured JSON, one object per line, to stdout.
- Pretty output is for local development only and is achieved by piping the JSON through a
  formatter, never by a code switch or an environment-dependent logger configuration.
- The log level is configuration (`core.md`, Config and secrets): validated at startup, no silent
  default for a required value.

## 2. Levels

| Level   | Use when                                                                                  | Who acts                          | Examples                                                                               |
| ------- | ----------------------------------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------- |
| `fatal` | The process cannot continue and is about to exit                                          | Operator, immediately             | Invalid config at startup, port in use, uncaught exception before exit                 |
| `error` | An operation failed unexpectedly and the user or job did not get its result; needs a look | Developer or operator, soon       | Unhandled error leading to a 500, a scheduled job failed, DB pool error                |
| `warn`  | Unexpected but handled; the app degrades or recovers; repeated warns hint at a problem    | Watch trends, no immediate action | Retry succeeded, fallback used, invalid incoming `traceparent`, rate limit hit         |
| `info`  | A significant business or lifecycle event, one line per event, not per loop iteration     | Nobody; reading and audit trail   | Server listening, shutdown, migration applied, request completed, job started or ended |
| `debug` | Detail a developer needs to diagnose a problem; off in production by default              | Developer while debugging         | Chosen branch, non-sensitive query parameters, cache hit or miss                       |
| `trace` | Very fine-grained flow, high volume                                                       | Developer, rarely                 | Entering or leaving functions, per-row processing                                      |

Rules that go with the table:

- **Expected failures are not `error`.** Client mistakes (4xx: validation, not found, auth refused)
  are `info`, or `warn` when suspicious (e.g. repeated auth failures). A known external failure the
  app handles by design (a remote service rejects a credential, the user cancels a prompt) is
  `info` or `warn` with an error code, not a stack trace.
- **Log an error once**, at the top-level handler that decides the outcome (`core.md`, Error
  Handling). Code mid-stack throws; it does not log and rethrow. When a request logger writes a
  completion line, the error handler hands the error to it instead of logging a second line.
- **Log only what someone reads.** Successful requests for static files and the app shell are not
  logged; their failures are.
- `error` and `fatal` carry the error object under `err` (with stack). `warn` and below carry an
  error code or reason, not necessarily a stack.
- Production runs at `info`. `debug` and `trace` must be safe to switch on, so the redaction rules
  of section 4 hold at every level.
- Do not use the level to express feature importance. An "important" event is still `info`.

## 3. Trace id contract

- The frontend creates a W3C `traceparent` header per outgoing HTTP request:
  `00-<32 hex trace-id>-<16 hex span-id>-01`.
- The backend parses it. When it is absent or invalid, the backend generates a fresh trace id,
  logs that fact at `warn`, and does not reject the request.
- The trace id is echoed back in a `traceparent` response header.
- Background jobs (schedulers, CLIs) create their own trace id per run.
- Propagate the trace id through async context (e.g. `AsyncLocalStorage` in Node), never by
  threading it through function parameters. Every log line of the unit of work picks it up
  automatically.

## 4. Never log secrets or PII

- Configure a redact list (authorization and cookie headers, tokens, passwords, keys, and
  personal or financial identifiers the project handles).
- Never log raw request or response bodies or headers wholesale. Log selected fields.
- Log error objects through the logger's error serializer, not by spreading or stringifying them.
- A new field that may hold a secret or PII is added to the redact list in the same change.

## 5. No `console.*`

Once a logger exists, application code does not call `console.*` (ESLint `no-console`). The only
exception is the bootstrap fatal fallback, for the case that the logger itself cannot be created.

## 6. Frontend

A logger service uses the same field names as the backend, writes to the browser console, and
uses the trace id of the request an entry relates to. Components and services use it instead of
`console.*`. The same redaction rules apply.

A failed HTTP call is logged once, by the HTTP interceptor that knows its trace id and status
(4xx as `info`, the rest as `error`). Code that reacts to the failure does not log it again; it
logs only failures that are not HTTP errors.

## 7. Storage, retention and size cap

Mandatory for every project, values not prescribed here.

- For **every way the app runs** (container, local launcher, dev server, ...) the project defines
  where logs are stored, a **retention period**, and a **size cap** on stored logs. "Unbounded"
  or "until the container is removed" is not acceptable.
- This skill is neutral on the values and the mechanism (container log driver options, logrotate,
  platform settings, aggregator retention, an in-app rotating file, ...).
- The decisions live in a project-owned skill at the fixed path
  `.claude/skills/logging-project/SKILL.md`. It is never copied from `claude-config`. It states,
  per run mode: storage location, retention period, size cap, where and how each value is
  configured (file, env var, Compose key), and who may change it.
- **If that skill does not exist**, say so and suggest creating it before adding or changing log
  storage. Ask the user for the values; do not invent them.
- Personal data: retention is as short as the debugging need allows (GDPR data minimisation).
  The project skill records the reasoning for its chosen period.

Template for `.claude/skills/logging-project/SKILL.md`:

```markdown
---
name: logging-project
description: <Project> logging configuration — storage location, retention and size cap per run mode, log level, redact list, and the log-consumer setup. Use when changing log storage, retention, levels or the log consumer of <project>.
---

# Logging — <project>

Generic rules: `logging` skill. This file holds only project configuration and refers to other
skills by name.

## Run modes

| Run mode         | Storage location | Retention | Size cap | Configured in (file / env var / key) | Who may change |
| ---------------- | ---------------- | --------- | -------- | ------------------------------------ | -------------- |
| <container>      |                  |           |          |                                      |                |
| <local launcher> |                  |           |          |                                      |                |
| <dev server>     |                  |           |          |                                      |                |

## Retention reasoning

<Why this period, with regard to personal data.>

## Level and redaction

<Default level per environment, redact list, where they are set.>

## Log consumer (optional)

<Chosen stack, services, where they are configured, proxy route for the UI, referenced skills by
name. "None" when logs only go to stdout plus the size cap.>
```

## 8. Consuming logs

Apps always write structured JSON to stdout and never ship logs from inside the process.
Collecting, storing and searching logs is a deployment concern and optional. Choosing or changing
a log consumer is the `log-consumer` skill.

## 9. Framework specifics

Library setup, serializers, redaction syntax and request-context wiring are in the framework
skill: `pino` for Node.
