---
name: logging-project
description: Malva logging configuration — storage location, retention (14 days) and size cap (50 MB) per run mode (Docker Compose, launcher, start:local), log level, redact list, and the optional log consumer (VictoriaLogs + Fluent Bit, Compose profile `logs`). Use when changing Malva's log storage, retention, levels, redaction or log consumer.
---

# Logging — Malva

Generic rules: `logging` skill; pino specifics: `pino` skill; choosing a log consumer:
`log-consumer` skill. This file holds only Malva's configuration.

## Run modes

| Run mode                                                                  | Storage location                                                                        | Retention                                  | Size cap                                | Configured in                                                                                                 | Who may change                   |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Docker Compose (`docker-compose.auth-demo.yml`, `docker-compose.dev.yml`) | Docker `json-file` driver on the host (`/var/lib/docker/containers/<id>/<id>-json.log`) | 14 days — enforced on the host (see below) | 50 MB per container (5 × 10 MB)         | `x-logging` anchor at the top of each Compose file (`max-size`, `max-file`); age: host config                 | Project owner; operator for host |
| Launcher (`packages/launcher`)                                            | `<dataDir>/logs/malva-YYYY-MM-DD.log` (UTC days), also echoed to the terminal           | 14 days                                    | 50 MB total (today's file never pruned) | Constants `LOG_RETENTION_DAYS`, `LOG_MAX_TOTAL_BYTES`, `LOG_DIR_NAME` in `packages/launcher/src/log-files.ts` | Project owner                    |
| `pnpm start:local` (developer machine)                                    | Terminal only, pretty-printed through `pino-pretty` — **not stored**                    | —                                          | —                                       | `start:local` script in `packages/backend/package.json`                                                       | Project owner                    |

Docker's log drivers cap size only. The 14-day age limit for container logs is the host's job: a
logrotate rule with `maxage 14` on the container log files, or the `journald` driver with
`MaxRetentionSec=14d`. The README ("Logs") documents both for operators.

## Retention reasoning

14 days covers debugging a failed weekly bank sync; logs contain user names, account and sync
activity of a banking app, so anything longer is unnecessary personal data (GDPR data
minimisation). 50 MB is ample for a single-user app at `info` level.

## Level and redaction

- Level: constant `info` in `packages/backend/src/logging/logger.ts` (no env var).
- Redacted (`[Redacted]`): `authorization` and `cookie` headers, the `X-Internal-Auth-Secret`
  header, and every `pin`, `tan`, `password`, `credentialsKey` field. Request bodies are never
  logged (bank routes carry PINs); the body-parser error is never logged as an object.
- The FinTS product ID never appears in logs (CLAUDE.md).

## Log consumer (optional)

Requirements (decided 2026-12-21, `log-consumer` skill §1):

| Requirement | Value                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------- |
| Retention   | 14 days                                                                                  |
| Size cap    | 50 MB                                                                                    |
| Volume      | ~1 MB/day (≈ 2,000 requests × 1 line × ~400 B), so ~14 MB over the retention             |
| Weight      | Minimal: at most 2 extra containers, ~200 MB RAM                                         |
| Licences    | Any OSI licence                                                                          |
| UI          | None: queried over the store's HTTP API (by a person with curl, or a log-analysis skill) |
| Host access | No Docker socket                                                                         |
| Later needs | Logs only                                                                                |

Stack: **VictoriaLogs** (store) + **Fluent Bit** (collector), only in `docker-compose.auth-demo.yml`
behind the Compose profile `logs` (off by default; without it, stdout plus the size caps above
apply unchanged). Skills: `victorialogs`, `victorialogs-query`, `fluent-bit`; analysing a trace:
`log-trace-analysis` (with the store running; otherwise `docker compose logs app` and `jq`).

| What                      | Value                                                                                                       | Set in                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Store retention, disk cap | `-retentionPeriod=14d`, `-retention.maxDiskSpaceUsageBytes=50MiB`                                           | `victorialogs` service `command` in `docker-compose.auth-demo.yml` |
| Store data                | named volume `victorialogs-data`                                                                            | Compose file                                                       |
| Store address             | `http://victorialogs:9428` on network `malva_auth_demo_internal`, no published port                         | Compose file                                                       |
| Collected containers      | those whose log tag starts with `malva/` (`x-logging` anchor); the log services use `x-logging-uncollected` | Compose file; `grep` filter in `docker/fluent-bit/fluent-bit.yaml` |
| Collector config          | tails `/var/lib/docker/containers` read-only; stream field `container`                                      | `docker/fluent-bit/fluent-bit.yaml`                                |

Even with the store, the container logs themselves keep the size caps above; the store does not
replace the host's age limit for them.

Query example (trace of one request):

```bash
docker run --rm --network malva_auth_demo_internal curlimages/curl:8.11.1 -s \
  --data-urlencode 'query=_time:1d traceId:"<traceId>"' \
  'http://victorialogs:9428/select/logsql/query' | jq -c '{_time, container, level, _msg}'
```
