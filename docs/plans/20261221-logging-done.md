# Logging skills + traced logging

Status: done (accepted 2026-12-21, started 2026-12-21 21:12, finished 2026-12-21 21:32).


## Context

Malva logs with ~30 ad-hoc `console.*` calls (`[malva-backend]` prefixes, no timestamp, no level
field, no way to tie a log line to the request that caused it). Goal: a reusable logging standard
where **every log line carries a timestamp, a log level and a trace id**, and the trace id follows
each request from the Angular frontend to the Express backend.

Decisions (from the user): framework **pino + pino-http**; trace id travels in the **W3C
`traceparent`** header; the frontend gets its **own console logger** with the same fields; this
task writes the skills **and** implements them in Malva.

Per `core.md`, the generic skills (`logging`, `pino`, `log-consumer`) live in
`claude-config/skills/` and Malva receives copies via `copy-skills`; Malva's own values live in the
project-owned `logging-project` skill. Choosing a log consumer (collector/store/UI) for Malva's
Docker setup is **out of scope** — a follow-up driven by the `log-consumer` skill.

## Part 1 — Skills in `../claude-config/skills/`

### `logging/SKILL.md` (framework-agnostic)
Frontmatter `description`: triggers on adding/changing log statements, loggers, request tracing,
trace/correlation ids, log levels, error logging.
Content:
- **Mandatory fields** on every line: `time` (ISO-8601 UTC), `level`, `traceId`, `msg`; structured
  JSON in deployed environments, pretty output only in local dev (by piping, never by code switch).
- **When to use which level** — a decision table in the skill, each row with a rule, a
  "who acts on it" column and Malva-neutral examples:

  | Level   | Use when                                                                                   | Who acts                           | Examples                                                                 |
  | ------- | ------------------------------------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------ |
  | `fatal` | The process cannot continue and is about to exit                                           | Operator, immediately              | Invalid config at startup, port in use, uncaught exception before exit  |
  | `error` | An operation failed unexpectedly and the user/job did not get its result; needs a look     | Developer/operator, soon           | Unhandled error → 500, a scheduled job failed, DB pool error            |
  | `warn`  | Something unexpected but handled; the app degrades or recovers; repeated warns hint at a problem | Watch trends, no immediate action | Retry succeeded, fallback used, invalid incoming `traceparent`, refused DB host, rate limit hit |
  | `info`  | A significant business or lifecycle event — the "story" of what the system did, one line per event, not per loop iteration | Nobody; audit/reading trail        | Server listening, shutdown, migration applied, request completed, sync run started/ended |
  | `debug` | Detail a developer needs to diagnose a problem; off in production by default               | Developer while debugging          | Chosen branch/decision, query parameters (non-sensitive), cache hit/miss |
  | `trace` | Very fine-grained flow, high volume                                                        | Developer, rarely                  | Entering/leaving functions, per-row processing                          |

  Rules that go with the table:
  - **Expected failures are not `error`**: client mistakes (4xx: validation, not found, auth
    refused) are `info` (or `warn` when suspicious, e.g. repeated auth failures); a known
    external failure the app handles by design (bank rejects a PIN, user cancels a TAN) is
    `info`/`warn` with an error code, not a stack trace.
  - **Log an error once** — at the top-level handler that decides the outcome (core.md "catch at
    the highest level"); code mid-stack throws instead of logging and rethrowing.
  - `error`/`fatal` always carry the error under `err` (stack); `warn` and below carry an error code
    or reason, not necessarily a stack.
  - Production runs at `info`; `debug`/`trace` must be safe to switch on (same redaction rules).
  - Don't use level to express importance to a feature ("important info" is still `info`).
- **Trace id contract**: frontend creates a W3C `traceparent` (`00-<32 hex trace-id>-<16 hex
  span-id>-01`) per outgoing HTTP request; backend parses it, falls back to a freshly generated
  trace id when absent/invalid (logged as such, not rejected); trace id echoed back in a
  `traceparent` response header; background jobs (schedulers, CLIs) create their own trace id per
  run. Propagate via async context (AsyncLocalStorage in Node), never by threading it through
  function parameters.
- **Never log secrets/PII**: redact lists, never log raw request bodies or headers wholesale,
  log error objects through the logger's serializer.
- **No `console.*`** in app code once a logger exists (ESLint `no-console`), except bootstrap
  fatal fallback.
- Frontend: a logger service with the same field names, writes to the browser console, uses the
  trace id of the request it relates to.
- **Storage, retention and size cap (mandatory, values not prescribed)**:
  - Every project must define, for **every way the app runs** (container, local launcher, dev
    server, …): where logs are stored, a **retention period**, and a **size cap** on stored logs.
    "Unbounded" or "until the container is removed" is not acceptable.
  - The generic skill stays neutral on the values and on the mechanism (Docker log driver
    options, logrotate, platform settings, aggregator retention, an in-app rotating file …).
  - Those decisions live in a **project-specific skill** at a fixed path:
    `.claude/skills/logging-project/SKILL.md` (project-owned, never copied from claude-config).
    It must state per run mode: storage location, retention period, size cap, where/how each
    value is configured (file, env var, Compose key), and who may change it.
  - **If that skill does not exist**, Claude must say so and suggest creating it — asking the
    user for the values rather than inventing them — before adding or changing log storage.
  - The skill includes a short template for `logging-project/SKILL.md` (frontmatter + the
    required sections) so the suggestion is actionable.
  - Note on personal data: retention should be as short as the debugging need allows (GDPR data
    minimisation); the project skill records the reasoning for its chosen period.
- **Consuming logs (short)**: apps always write structured JSON to stdout and never ship logs from
  inside the process; collecting, storing and searching them is a deployment concern and
  optional. Choosing or changing a log consumer → `log-consumer` skill.
- Pointer: framework specifics in the framework skill (`pino`).

### `log-consumer/SKILL.md` (generic, new)
Frontmatter `description`: invoked **only** when a project's log-consumer setup is created or
changed (the consumer section of `logging-project`, a collector/store/UI service in Compose or
infra) — not for ordinary log statements.
Content:
1. **Requirements first** — the skill walks the user through, one question set, and records the
   answers in the project's `logging-project` skill: retention period; storage size cap; expected
   volume per day (helper: requests/day × lines/request × ~bytes/line, + jobs); weight budget
   (RAM/CPU/containers the host can spare); licence constraints; UI required (search only /
   dashboards / alerting); auth for the UI (must sit behind the project's proxy, no own published
   port where the project forbids it); host-access constraints (no Docker socket mount);
   later needs (traces/metrics, OpenTelemetry).
2. **Knowledge of the options**, as a capability table (role, licence, weight, retention by age
   and/or size, UI, ingest methods, socket needed?, OTel): stores — VictoriaLogs, Grafana Loki,
   OpenObserve, OpenSearch/Elastic, SigNoz; collectors — Vector, Fluent Bit, Grafana Alloy;
   UI — Grafana, built-in UIs; viewers only — Dozzle (no retention → never alone). Plus the
   fallback without a consumer: Docker `json-file` size cap + host-side age limit. Table is dated
   and must be re-checked (versions/licences change) before a suggestion is made.
3. **Suggestion**: map requirements → the lightest stack meeting all of them; present one
   recommendation with the reasons and the rejected alternatives in one line each; the user decides.
4. **After the stack is chosen**, for each framework/service:
   - If `claude-config/skills/<service>` exists → copy it into the project (`copy-skills`).
   - Else **search for a published skill first** (e.g. TerminalSkills `skills` repo, vendor or
     Anthropic skill repos); read it fully, check licence compatibility, adapt it to core.md
     with attribution (same procedure as `pino`); only write one from scratch if nothing fits.
     New skills are created in `claude-config/skills/` (generic), then copied into the project.
   - `logging-project` gets only the project's configuration (services, values, where they are
     set, proxy route) and **references** these skills by name — it does not repeat their content.
5. Consumer integration is optional (e.g. a Compose profile); the stdout + size-cap fallback must
   keep working without it.

### `pino/SKILL.md` (pino-specific) — based on the TerminalSkills `pino` skill
Source: `github.com/TerminalSkills/skills/tree/main/skills/pino` (v1.1.0, **Apache-2.0**, fetched
and read 2026-12-21). Apache-2.0 is compatible with Malva's AGPL-3.0; keep `license: Apache-2.0`
and an attribution line in the frontmatter/top ("Adapted from terminal-skills `pino` v1.1.0,
Apache-2.0; modified"), plus a `LICENSE` file (Apache-2.0 text) in the skill folder.

**Keep from upstream** (good as is): pino 10.x overview; install `pino pino-http` + dev
`pino-pretty`; one shared logger, child loggers per job; data-first/message-second calls; errors
under the key `err` (other keys print `{}`); `redact` paths with `censor`/`remove`; `pino-http`
with `customLogLevel` by status; `isLevelEnabled` before expensive log data; JSON on stdout in
production, synchronous default destination; `formatters.level` not combinable with
`transport.targets`.

**Change to fit `core.md` and the `logging` skill:**
- `level: process.env.LOG_LEVEL ?? "info"` → violates "no silent env defaults". Level comes from
  the project's validated config (or a constant); tests silence the logger via an injected
  destination, not `LOG_LEVEL=silent`.
- `transport: isDev ? pino-pretty : undefined` (code switch on `NODE_ENV`) → no transport in code;
  `start:local` pipes stdout into `pino-pretty`.
- "do not format timestamps in-process" → overridden: the `logging` skill requires an ISO-8601
  timestamp, so `timestamp: pino.stdTimeFunctions.isoTime` (small, deliberate cost).
- Text level via `formatters.level` always (we use a single stdout destination).
- **Add**: trace id — `pino-http` `genReqId` from `traceparent`, `AsyncLocalStorage` + `mixin()` so
  the global `logger` (not only `req.log`) carries `traceId`; jobs wrap their run in the trace
  context; echo `traceparent` response header.
- **Add**: strict typing (no inferred types, `pino.Logger` / `Options` annotations), max 3 params,
  testing with a captured destination stream in Vitest, NestJS note (same root logger, no
  `nestjs-pino` without asking).
- **Drop**: the Next.js/Fastify specifics and the multi-target file transport example (YAGNI;
  one line mention remains).

## Part 2 — Wire skills into Malva

- `cd ../claude-config && pnpm run copy-skills -- ../malva logging pino log-consumer`
- `CLAUDE.md` context table: row "Logging, log levels, trace ids, request tracing, log
  retention" → `logging` skill + `pino` skill + `logging-project` skill
  (`.claude/skills/logging-project`); separate row "Log consumer (collector/store/UI) setup" →
  `log-consumer` skill + `logging-project` skill.
- `logging-project` gets a "Log consumer" section: **none yet** — stdout + size-cap fallback;
  choosing one is a follow-up task driven by the `log-consumer` skill.
- New project-owned `.claude/skills/logging-project/SKILL.md` for Malva, from the template.
  User-chosen values: **retention 14 days, size cap 50 MB** per log store (reason: enough to
  debug a failed sync, short for banking-related personal data).
  - **Docker/Compose** (`docker-compose.dev.yml`, `docker-compose.auth-demo.yml`): stdout →
    `json-file` driver, `logging: { driver: json-file, options: { max-size: 10m, max-file: "5" } }`
    on every service (one YAML anchor per file, so the values are not repeated). Docker's
    drivers only cap size, not age: the 14-day limit is the host's job, so the skill and the README
    say how to enforce it (host logrotate `maxage 14` on the container log files, or journald
    driver + `MaxRetentionSec=14d`). Configured in: the compose files (size), the host (age).
  - **Launcher**: writes the backend's output (still also shown in the terminal) to daily files
    `logs/malva-YYYY-MM-DD.log` in the launcher's data directory; at startup and at each day
    change it deletes files older than 14 days, then the oldest files while the total exceeds
    50 MB. Own small module `packages/launcher/src/log-files.ts` (no new dependency), with specs
    (age pruning, size pruning, day rollover). Values are constants in that module (environment-
    scoped non-secrets, not env vars), named in the project skill.
  - **`start:local`**: terminal only, not stored (developer machine) — stated explicitly.
- README "Logs" section: where logs live per run mode, retention, size cap, host setup for Docker.

## Part 3 — Implement in Malva

### Backend (`packages/backend`)
- Deps (ask confirmed: pino family): `pino`, `pino-http`; dev: `pino-pretty`. All MIT → AGPL-compatible.
- New `src/logging/trace-context.ts`: `AsyncLocalStorage<{ traceId: string }>`,
  `parseTraceparent(header)`, `newTraceId()` (`crypto.randomBytes(16).toString('hex')`),
  `runWithTrace(traceId, fn)`.
- New `src/logging/logger.ts`: root pino logger (ISO time, string level, `mixin` reading the
  trace context, redact e.g. `req.headers.authorization`, `req.headers.cookie`, the
  `X-Internal-Auth-Secret` header, `*.pin`, `*.tan`). Level: constant `info` for now (YAGNI; no new
  env var).
- New `src/middleware/trace.ts`: pino-http instance + trace middleware; registered in
  `server.ts` **first** (before `compression()`), sets `traceparent` response header, runs the
  rest of the chain inside `runWithTrace`. pino-http logs request completion with method, url,
  status, duration — but **no bodies** (bank routes carry PINs).
- Replace every `console.*` in backend `src/` (server.ts, data-source.ts, setup-service.ts,
  scheduler.ts, sync-service.ts, user-pools.ts, migration.ts, demo-database.ts) with `logger.*`;
  error objects via `logger.error({ err }, msg)`; keep the existing "never log the body-parser
  error" rule in the error handler. While replacing, **re-level each call per the level table**
  (e.g. a bank setup failing with a known code → `info`/`warn`, not `error`; startup fatal error
  → `fatal`; refused DB host → `warn`). CLI scripts (`demo/generator/main.ts`,
  `fints/embed-product-id.ts`) may keep `console` (build tools, not app logs) — mark with an
  eslint-disable comment.
- `scheduler.ts`: wrap each scheduled run in `runWithTrace(newTraceId(), …)` so sync logs are
  correlated.
- Error handler 500 response adds `traceId` to the body? → no contract change; the
  `traceparent` response header is enough for the frontend.
- `package.json` `start:local`: `ts-node-dev … src/server.ts | pino-pretty`.
- ESLint: `no-console: error` for backend and frontend `src/` (spec files exempt).
- Tests: `trace-context.spec.ts` (parse valid/invalid traceparent, fallback id),
  `middleware/trace.spec.ts` (header echoed, `traceId` in a captured log line, incoming id reused).

### Frontend (`packages/frontend`)
- New `core/logging/trace-id.ts`: `newTraceparent()` via `crypto.getRandomValues`.
- New `core/interceptors/trace.interceptor.ts` (functional, like
  `database-not-configured.interceptor.ts`): adds `traceparent` to every `/api` request, stores
  the trace id on the request via an `HttpContextToken`; on error logs through the logger with that
  trace id. Register in `app.config.ts` `withInterceptors([traceInterceptor, databaseNotConfiguredInterceptor])`.
- New `core/services/logger.service.ts` (`providedIn: 'root'`): `debug/info/warn/error(msg, ctx?)`
  writing `{ time, level, traceId?, msg, ...ctx }` to `console.*` (the one allowed console user;
  eslint-disable there). Replace `console.error` in `user-setting-channel.ts`; `main.ts` bootstrap
  fallback keeps `console.error` (no DI yet).
- Spec: interceptor adds a valid `traceparent`; logger emits all fields.

### Docs
- `docs/architecture.md`: short "Logging and tracing" section (fields, `traceparent` flow,
  redaction rule) and mention in the bank-sync credentials note that PIN/TAN paths are redacted.
- README: `start:local` output is pretty-printed; production logs are JSON on stdout.

## Critical files
- `../claude-config/skills/logging/SKILL.md`, `../claude-config/skills/pino/SKILL.md` + `LICENSE`,
  `../claude-config/skills/log-consumer/SKILL.md` (new)
- `.claude/skills/logging-project/SKILL.md` (new, project-owned)
- `CLAUDE.md`
- `packages/backend/src/server.ts`, `src/logging/*` (new), `src/middleware/trace.ts` (new),
  `src/bank-connections/scheduler.ts`, `package.json`, ESLint config
- `packages/frontend/src/app/app.config.ts`, `core/interceptors/trace.interceptor.ts` (new),
  `core/services/logger.service.ts` (new)
- `docs/architecture.md`, `README.md`

## Verification
1. `pnpm format:fix && pnpm format:check && pnpm lint && pnpm test && pnpm build` — all green, no warnings.
2. `grep -rn "console\." packages/backend/src packages/frontend/src` → only the allowed exceptions.
3. Run `start:local`, open the app in Chrome, load Transactions: in the network tab the request has
   `traceparent`, the response echoes it; the backend terminal shows the request line with the
   same `traceId`, ISO timestamp and level.
4. `docker compose -f docker-compose.dev.yml config` shows the `logging` block on every service.
5. Launcher: run it, check `logs/malva-<today>.log` gets JSON lines; spec covers pruning.
6. Trigger a failing request (e.g. bank-connection with invalid body): backend logs show no body/PIN;
   browser console shows the frontend logger line with the same `traceId`.

## Phases

### Phase A — Generic skills in claude-config (`logging`, `log-consumer`, `pino`)
- **Status:** done
- **Started:** 2026-12-21 21:12
- **Ended:** 2026-12-21 21:32

### Phase B — Backend logger, trace context, console replacement
- **Status:** done
- **Started:** 2026-12-21 21:12
- **Ended:** 2026-12-21 21:32

### Phase C — Frontend trace interceptor and logger
- **Status:** done
- **Started:** 2026-12-21 21:12
- **Ended:** 2026-12-21 21:32

### Phase D — Log storage: launcher log files, Compose size caps
- **Status:** done
- **Started:** 2026-12-21 21:12
- **Ended:** 2026-12-21 21:32

### Phase E — Wire into Malva: copy skills, `logging-project`, CLAUDE.md, README, architecture
- **Status:** done
- **Started:** 2026-12-21 21:15
- **Ended:** 2026-12-21 21:32

## Execution table

| Step | Agent | Model/effort | Wave | Write set | Reads |
|---|---|---|---|---|---|
| A1 `logging` + `log-consumer` skills | implementer | sonnet/medium | 1 | `claude-config/skills/{logging,log-consumer}/SKILL.md` | this plan, `claude-config/skills/nestjs/SKILL.md` (format) |
| A2 `pino` skill | implementer | sonnet/medium | 1 | `claude-config/skills/pino/{SKILL.md,LICENSE}` | upstream TerminalSkills `pino`, this plan |
| B1 backend logging infra + server.ts + scheduler | implementer | sonnet/medium | 1 | `packages/backend/{package.json,eslint.config.js}`, `pnpm-lock.yaml`, `src/logging/*`, `src/middleware/trace*`, `src/server.ts`, `src/bank-connections/scheduler.ts` | `server.ts`, `scheduler.ts` |
| B2 replace remaining backend `console.*` | implementer | sonnet/medium | 1 | `data-source.ts`, `setup-service.ts`, `sync-service.ts`, `user-pools.ts`, `migration.ts`, `demo-database.ts`, `demo/generator/main.ts`, `fints/embed-product-id.ts` | level table |
| C1 frontend interceptor + logger | implementer | sonnet/medium | 1 | `frontend/src/app/core/{logging,interceptors,services}/*`, `app.config.ts`, `user-setting-channel.ts`, `main.ts`, `frontend/eslint.config.js` | `database-not-configured.interceptor.ts` |
| D1 launcher log files | implementer | sonnet/medium | 1 | `launcher/src/log-files{,.spec}.ts`, `backend-process.ts`, `main.ts` | `backend-process.ts`, `args.ts` |
| D2 Compose logging caps | implementer-light | haiku/low | 1 | `docker-compose.dev.yml`, `docker-compose.auth-demo.yml` | — |
| E1 wiring + docs | main session / implementer-light | — | 2 | `.claude/skills/*`, `CLAUDE.md`, `README.md`, `docs/architecture.md` | all of the above |

## Notes from execution

- Review found two bugs the agents' specs missed, both fixed with specs: `*.pin`-style redact
  paths only match one level down (top-level `pin` was logged in clear), and the request
  completion line carried `traceId` twice (pino-http `customProps` + `mixin`). The `pino` skill
  was corrected accordingly.
- Rule conflict to resolve: ESLint `@typescript-eslint/no-inferrable-types` rejects the explicit
  annotations `core.md` requires on some constants (e.g. regex literals).
- Resolved (user, 2026-12-21): `no-inferrable-types` is wrong for this codebase — types are always
  annotated (core.md). The rule is off everywhere; annotations are enforced with a core
  `no-restricted-syntax` selector (`typedef` is deprecated). Exempt: for…of/for…in variables,
  function expressions, `*Schema` constants and `as const` literals (the source of their own
  type; annotating them would restate every field — user decision). All ~1,200 existing
  declarations were annotated (codemod on the TypeScript checker + manual pass);
  `consistent-generic-constructors` is set to `type-annotation`.
