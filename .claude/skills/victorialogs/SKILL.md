---
name: victorialogs
description: Running single-node VictoriaLogs in Docker Compose as a log store — image and version pinning, storage volume, retention by age (-retentionPeriod) and disk cap (-retention.maxDiskSpaceUsageBytes), the JSON-lines ingestion endpoint and its query args (_stream_fields, _msg_field, _time_field), keeping it on an internal network, and verifying ingestion. Use when adding, configuring or upgrading a VictoriaLogs service. Querying logs is the victorialogs-query skill; choosing a store is the log-consumer skill.
---

# VictoriaLogs

Rules for running single-node VictoriaLogs as a project's log store. Written from the official
docs (https://docs.victoriametrics.com/victorialogs/) and a verified Compose setup, as of 2026-12
(VictoriaLogs v1.56). The project's values (retention, cap, service name, network) live in its
`logging-project` skill; querying is the `victorialogs-query` skill.

## 1. Service

```yaml
victorialogs:
  image: victoriametrics/victoria-logs:v1.56.0 # pin; never `latest`
  command:
    - -storageDataPath=/vlogs
    - -retentionPeriod=14d # age limit; default 7d
    - -retention.maxDiskSpaceUsageBytes=50MiB # disk cap; default 0 = off
  volumes:
    - vlogs:/vlogs
  networks: [internal] # no `ports:` — see §3
```

- Licence Apache-2.0. Image `victoriametrics/victoria-logs`; skip `-enterprise`/`-fips` tags.
- `-retentionPeriod` takes a unit suffix (`d`, `w`, `M`, `y`); always write it.
- `-retention.maxDiskSpaceUsageBytes` drops the oldest daily partitions once the cap is reached
  (units `MiB`, `GiB`, ...). It is mutually exclusive with `-retention.maxDiskUsagePercent`;
  VictoriaLogs refuses to start with both.
- Retention works on whole days: with a small cap, the newest day can still be kept whole.
- Both values mirror the project's `logging-project` skill (SPOT: the skill names where they are
  set; do not restate them in other docs).

## 2. Ingestion

The JSON-lines endpoint: `POST http://<service>:9428/insert/jsonline` with query args:

- `_stream_fields=<f1,f2>`: fields that identify a stream (low cardinality, e.g. the container
  name). Never a request-level field such as `traceId`.
- `_msg_field=<field>`: the message field (comma-separated list: first non-empty wins).
- `_time_field=<field>`: the timestamp field (RFC3339 or Unix).
- `debug=1`: echo what would be stored instead of storing it — use it when fields look wrong.

Every other top-level field becomes a searchable field, so lift nested app JSON to the top level
in the collector (see the `fluent-bit` skill).

## 3. Access

- The store stays on the project's internal network: no `ports:` entry (it has no auth of its
  own). Where a project allows only its proxy to publish ports, that rule holds here too.
- Query it from a short-lived container on that network instead:

  ```bash
  docker run --rm --network <internal-network> curlimages/curl:8.11.1 -s \
    --data-urlencode 'query=_time:15m traceId:"<id>"' \
    'http://victorialogs:9428/select/logsql/query?limit=50'
  ```

- Health: `GET /health` returns `OK`.

## 4. Verify after a change

1. `docker compose ... up -d`, wait for the collector's flush interval.
2. Query `_time:5m` with `limit=5` (above) and check that the expected fields (`level`, `traceId`,
   the stream field) are top-level and `_msg` is the message.
3. On wrong fields, send one line with `debug=1` to see how VictoriaLogs reads it.
