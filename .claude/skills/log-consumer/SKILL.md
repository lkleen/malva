---
name: log-consumer
description: Choosing and setting up a log consumer (collector, store, UI) for container-based projects — requirements questions (retention, size cap, volume per day, weight, licences, UI, auth, Docker socket, OpenTelemetry), a dated capability table of VictoriaLogs, Grafana Loki, OpenObserve, OpenSearch, SigNoz, Vector, Fluent Bit, Grafana Alloy, Grafana and Dozzle, the Docker json-file fallback, a stack suggestion procedure, and how to obtain per-service skills. Invoke ONLY when a project's log-consumer setup is created or changed (the consumer section of logging-project, a collector, store or UI service in Compose or infra) — not for ordinary log statements, which are the logging skill.
---

# Log consumer

Used only when a project's log-consumer setup is created or changed. Ordinary log statements,
levels and fields are the `logging` skill. `core.md` applies (ask before adding libraries or
tools, SPOT: values live in `logging-project`).

Apps write structured JSON to stdout. The consumer is optional and must never be a prerequisite
for running the app.

## 1. Requirements first

Ask these as one question set. Record the answers in the project's
`.claude/skills/logging-project/SKILL.md` (see the `logging` skill; suggest creating it if
missing). Do not invent values.

1. **Retention period** (by age).
2. **Storage size cap.**
3. **Volume per day** (helper below).
4. **Weight budget**: RAM, CPU and number of containers the host can spare.
5. **Licence constraints** (e.g. no AGPL, OSI-approved only).
6. **UI needed**: none, search only, dashboards, alerting. "None" is a valid answer: the store is
   then queried through its HTTP API or CLI, e.g. by a log-analysis skill that follows a
   `traceId` across services. The store must then offer a documented query API, and the UI
   authentication question does not apply.
7. **UI authentication**: it must sit behind the project's auth proxy; no own published port
   where the project forbids it.
8. **Host access**: is mounting the Docker socket acceptable (default: no)?
9. **Later needs**: traces, metrics, OpenTelemetry.

Volume estimate helper:

```
bytes/day = requests/day x log lines/request x ~bytes/line  +  jobs/day x lines/job x ~bytes/line
```

Use roughly 300 to 500 bytes per JSON line unless measured. Multiply by the retention in days and
compare with the size cap. Stores compress well, so this is an upper bound.

## 2. Options

As of 2026-12 - re-check versions and licences before suggesting.

| Option               | Role        | Licence                 | Weight               | Retention by age / size                     | UI                    | Ingest methods                                      | Needs Docker socket?  | OTel             |
| -------------------- | ----------- | ----------------------- | -------------------- | ------------------------------------------- | --------------------- | --------------------------------------------------- | --------------------- | ---------------- |
| VictoriaLogs         | Store       | Apache-2.0              | Light, single binary | Age (`-retentionPeriod`) and disk cap       | Built-in vmui         | HTTP (JSON lines, Loki, Elasticsearch APIs), syslog | No (collector may)    | Yes (OTLP)       |
| Grafana Loki         | Store       | AGPL-3.0                | Medium               | Age (compactor retention); size via storage | Needs Grafana         | Loki push API (Alloy, Fluent Bit, Vector)           | No (collector may)    | Yes (OTLP)       |
| OpenObserve          | Store + UI  | AGPL-3.0                | Light, single binary | Age; size via storage                       | Own UI                | HTTP, Elasticsearch-compatible, OTLP                | No (collector may)    | Yes              |
| OpenSearch / Elastic | Store       | Apache-2.0 (OpenSearch) | Heavy, JVM           | Age and size via ISM policies               | OpenSearch Dashboards | Bulk API (Fluent Bit, Vector)                       | No (collector may)    | Via collector    |
| SigNoz               | Store + UI  | MIT core, EE parts      | Heavy, ClickHouse    | Age per signal                              | Own UI                | OTLP                                                | No (collector may)    | Native           |
| Vector               | Collector   | MPL-2.0                 | Light                | n/a                                         | None                  | Docker logs, files, syslog, many sinks              | Docker source: yes    | Yes              |
| Fluent Bit           | Collector   | Apache-2.0              | Very light           | n/a                                         | None                  | Docker log files, forward, many outputs             | Via log files: no     | Yes              |
| Grafana Alloy        | Collector   | Apache-2.0              | Light to medium      | n/a                                         | Own debug UI only     | Docker discovery, files, OTLP                       | Docker discovery: yes | Yes              |
| Grafana              | UI          | AGPL-3.0                | Medium               | n/a                                         | Dashboards, alerting  | Queries stores via data sources                     | No                    | Via data sources |
| Dozzle               | Viewer only | MIT                     | Very light           | None; live view of container logs           | Own UI                | Docker socket                                       | Yes                   | No               |

Notes:

- **Dozzle has no retention. Never use it alone** as the answer to a retention requirement.
- Collectors that read the container log files from a read-only volume need no Docker socket.
  Collectors that use Docker discovery or the Docker API need the socket, which gives root-equivalent
  access to the host. Prefer file-based collection.
- AGPL components are fine to run unmodified as a separate service, but check the licence
  constraint from the requirements.

**Fallback without a consumer**: the Docker `json-file` driver with `max-size` and `max-file`
(size cap only, no age) plus a host-side age limit: logrotate with `maxage`, or the `journald`
driver with `MaxRetentionSec`. Retention by age must still be met, so the fallback is complete only
with both parts.

## 3. Suggestion

1. Map the requirements to the **lightest** stack that meets all of them. Cover retention by age
   and by size, the UI need, auth, and licence.
2. Present **one recommendation** with its reasons, and one line per rejected alternative saying
   why it was rejected.
3. The user decides. Do not install or configure anything before that.

## 4. After the stack is chosen

For each framework or service of the chosen stack:

1. If `claude-config/skills/<service>` exists, copy it into the project:
   `pnpm run copy-skills -- <project> <skill>` (run in `claude-config`).
2. Otherwise **search for a published skill first** (e.g. github.com/TerminalSkills/skills, the
   vendor's own repository, Anthropic skill repositories). Read it fully, check that its licence
   is compatible with the project's licence, adapt it to `core.md`, and keep attribution to the
   source. Only when nothing fits, write one from scratch.
3. New generic skills are created in `claude-config/skills/` first, then copied into the project.
   Project copies are never edited in place.
4. `logging-project` holds only project configuration (services, values, where they are set, proxy
   route for the UI) and **references** these skills by name. It does not repeat their content.

## 5. Integration rules

- The consumer is optional, e.g. behind a Compose profile that is off by default.
- Stdout plus the size-cap fallback must keep working without it.
- The UI is reachable only through the project's auth proxy. No new published port where the
  project forbids it.
- No Docker socket mount by default. If the chosen collector needs it, state that explicitly in
  `logging-project` and get the user's agreement.
- Store retention and size cap are set explicitly in the store's configuration and mirror the
  values in `logging-project`. Secrets (store credentials) are env vars per `core.md`, never
  committed.
