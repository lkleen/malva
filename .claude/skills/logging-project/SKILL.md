---
name: logging-project
description: Malva logging configuration — storage location, retention and size cap per run mode (server container, launcher, dev server), LOG_LEVEL, the redact list for banking data, and the optional log collector (Fluent Bit and VictoriaLogs). Use when changing log storage, retention, levels, redaction or the log consumer of Malva.
---

# Logging — Malva

Generic rules: `logging` skill, implemented with the `pino` skill. This file holds only project
configuration.

## Run modes

| Run mode                        | Storage location                            | Retention                                                      | Size cap                                                      | Configured in                              | Who may change       |
| ------------------------------- | ------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------ | -------------------- |
| Server container                | Docker `json-file` logs on the host         | until rotated out, no day limit                                | 2 × 5 MB                                                      | `logging:` in `docker-compose.example.yml` | operator of the host |
| Server with the log collector   | additionally VictoriaLogs, volume `logs`    | `MALVA_LOG_RETENTION`, default in `docker-compose.example.yml` | `MALVA_LOG_MAX_DISK`, default in `docker-compose.example.yml` | `.env` next to the Compose file            | operator of the host |
| Launcher (release archive)      | none: terminal output only, nothing on disk | while the terminal is open                                     | none stored                                                   | —                                          | maintainer, by PR    |
| Dev server (`pnpm start:local`) | none: terminal output through `pino-pretty` | while the terminal is open                                     | none stored                                                   | `packages/backend/package.json`            | maintainer, by PR    |

## Retention reasoning

30 days are long enough to look into a problem that is reported weeks later. The logs hold no user
names, no request bodies and no transaction data (see below). The store deletes by age and by size,
whichever comes first, in whole days; a single very busy day can exceed the cap. Docker's own files
are limited by size only, so with little traffic they can hold lines older than the retention. They
are kept small for that reason.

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

Optional, off by default (Compose profile `logs`). Decided with the user on 2026-12-23: Fluent Bit
(`fluent-bit` skill) and VictoriaLogs (`victorialogs`, `victorialogs-query` skills), defined in
`docker-compose.example.yml` and `docker/logs/fluent-bit.yaml`.

- No UI and no published port. The store has no login: only the internal network may reach it, never
  the network shared with the proxy.
- Host access: `/var/lib/docker/containers` read-only, agreed with the user. No Docker socket.
- Only containers tagged `<compose project>/...` are collected, and only the app has the tag. Never tag
  the database: PostgreSQL quotes row values in its messages.
- Find a request: `scripts/find-trace.sh <trace id> [period]`. For other queries, run `curl` in the
  store's network the way that script does.
