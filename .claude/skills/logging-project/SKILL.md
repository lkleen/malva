---
name: logging-project
description: Malva logging configuration — storage location, retention and size cap per run mode (server container, auth demo, launcher, dev server), LOG_LEVEL, the redact list for banking data, and the log consumer (none yet). Use when changing log storage, retention, levels, redaction or the log consumer of Malva.
---

# Logging — Malva

Generic rules: `logging` skill, implemented with the `pino` skill. This file holds only project
configuration.

## Run modes

| Run mode                                   | Storage location                            | Retention                       | Size cap    | Configured in                                      | Who may change       |
| ------------------------------------------ | ------------------------------------------- | ------------------------------- | ----------- | -------------------------------------------------- | -------------------- |
| Server container                           | Docker `json-file` logs on the host         | until rotated out, no day limit | 5 × 10 MB   | `logging:` of the app service (README.md, Compose) | operator of the host |
| Auth demo (`docker-compose.auth-demo.yml`) | Docker `json-file` logs                     | until rotated out, no day limit | 5 × 10 MB   | `logging:` of the `app` service                    | maintainer, by PR    |
| Launcher (release archive)                 | none: terminal output only, nothing on disk | while the terminal is open      | none stored | —                                                  | maintainer, by PR    |
| Dev server (`pnpm start:local`)            | none: terminal output through `pino-pretty` | while the terminal is open      | none stored | `packages/backend/package.json`                    | maintainer, by PR    |

## Retention reasoning

Docker's rotation limits size, not age. That is accepted for now because the logs hold no user names,
no request bodies and no transaction data (see below). A limit in days needs a log store or a cleanup
on the host; decide it together with the log consumer.

## Level and redaction

- `LOG_LEVEL` is required and validated in `packages/backend/src/config/config.ts`. Production runs
  at `info`. The launcher sets `info` itself.
- The redact list lives in `packages/backend/src/logging/logger.ts`: PIN, TAN, passwords,
  `CREDENTIALS_KEY`, the proxy secret, the FinTS product ID.
- Request lines carry method, path, status and duration only: no query string, no headers, no bodies.
- User names are never logged; the trace id is enough to find a request.
- Database errors are logged without `detail`, `where` and parameters: PostgreSQL puts row values
  there.

## Log consumer

None. Logs only go to stdout plus the size cap. Choosing one starts with the `log-consumer` skill.
