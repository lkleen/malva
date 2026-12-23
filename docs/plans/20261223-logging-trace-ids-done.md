# Malva: structured logging with trace ids

Status: done (2026-12-23)

**Goal:** a failed request shows the user a trace id, and that id finds every backend log line of the request.

**Not in this plan (later, one by one):** a log store and search UI, and a rewrite of the existing error texts.

### Phase A — skills

- **Status:** done
- **Started:** 2026-12-23 09:14
- **Ended:** 2026-12-23 09:14

Steps:

- Copy all seven from `claude-config`: `logging`, `pino`, `log-trace-analysis`, `log-consumer`, `fluent-bit`, `victorialogs`, `victorialogs-query`.
- Add them to the loading table in Malva's `CLAUDE.md`. The last five are only used once we plan the log store.
- Save this plan as `docs/plans/20261223-logging-trace-ids-<status>.md`, with status and timestamps per phase.
- Write the project skill `logging-project` with your answers to the questions below.

### Phase B — backend

- **Status:** done
- **Started:** 2026-12-23 09:14
- **Ended:** 2026-12-23 09:26

Steps:

- Add `pino`, `pino-http` and, for development only, `pino-pretty` (all MIT).
- New `packages/backend/src/logging/`: one root logger (JSON to stdout) and the trace context.
- Trace middleware goes first in `server.ts`: reads `traceparent`, or creates an id if it is missing or invalid, and returns it in the response header. Requests refused by auth get an id too.
- One line per API request. 4xx is `info`, 5xx is `error` with the stack. Successful static files are not logged.
- The catch-all handler passes its error to the request logger, so each error is logged once.
- Replace `console.*` in server code and enforce it with ESLint `no-console`. The build scripts (`embed-product-id`, demo generator) and the fatal startup fallback stay exempt.
- **Banking data:** log only chosen request fields, never bodies or all headers. Redact PINs, TANs, passwords, `CREDENTIALS_KEY`, the proxy secret and the FinTS product ID. Strip `detail`, `where` and parameters from database errors, because PostgreSQL puts row values there.
- `LOG_LEVEL` becomes a required setting: update the launcher, `start-local.sh`, the demo Compose file and the README.

### Phase C — frontend

- **Status:** done
- **Started:** 2026-12-23 09:14
- **Ended:** 2026-12-23 09:26

Steps:

- An HTTP interceptor sends a new `traceparent` per request and logs each failure once, through a small logger service that replaces `console.*`.
- One shared helper reads the id from the failed response, and one shared component shows "Trace ID: …" as selectable text, in English and German.
- Use it wherever a failed request shows an error: overview, accounts, transactions, categories, both imports, database setup, date presets, user menu and dialogs. Browser-only validation shows no id.

### Phase D — proof

- **Status:** done
- **Started:** 2026-12-23 09:26
- **Ended:** 2026-12-23 09:29

Steps:

- Tests: concurrent requests never share an id; an invalid header gets a new id; secrets and row values never reach the log; the UI shows the id when there is one and no line otherwise.
- Force a 500 in the running app and find its log line by the id shown on screen. Also check that the launcher and the Docker image start.
- Update `docs/architecture.md`, then run format, lint, typecheck, tests and build.

**Order:** A, then B, then C, then D. B and C touch different packages, but C needs B's response header for its final check. I commit and push only when you say so.

**Risk:** a server deployment without `LOG_LEVEL` will not start after the update, so set it there first.

## Decisions (2026-12-23)

The user started the plan without changing the suggested answers, so these apply:

1. Server logs: Docker log rotation at 5 × 10 MB; no limit in days yet.
2. Launcher: terminal output only, nothing saved to disk.
3. User names are not logged.

## Execution

| Step | Agent        | Model/effort  | Wave | Write set                                                                                            | Reads                                       |
| ---- | ------------ | ------------- | ---- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| A    | main session | —             | 1    | `.claude/skills/`, `CLAUDE.md`, this plan                                                            | `logging` skill                             |
| B    | implementer  | opus/medium   | 2    | `packages/backend`, `packages/launcher`, `scripts/start-local.sh`, Compose, env example, `README.md` | `logging`, `pino`, `logging-project` skills |
| C    | implementer  | sonnet/medium | 2    | `packages/frontend`                                                                                  | `logging`, `user-error-messages` skills     |
| D    | main session | —             | 3    | `docs/architecture.md`, this plan                                                                    | —                                           |

B starts on opus because a mistake there can put banking data into the logs.
