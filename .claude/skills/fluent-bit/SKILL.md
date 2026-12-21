---
name: fluent-bit
description: Configuring Fluent Bit as a log collector for Docker Compose — tailing the json-file container logs from a read-only mount without the Docker socket, selecting only the project's containers via a log tag, lifting the app's JSON fields to the top level, plain-text lines, the state DB, avoiding a feedback loop on its own logs, and shipping JSON lines over HTTP to a store such as VictoriaLogs. Use when adding or changing a Fluent Bit service or its config file. Choosing a collector is the log-consumer skill.
---

# Fluent Bit

Rules for running Fluent Bit as a Docker Compose log collector. Written from the official docs
(https://docs.fluentbit.io/manual) and a verified setup with Fluent Bit 5.2 on Docker Desktop and
Linux, as of 2026-12. Project values (paths, tag prefix, store address) live in the project's
`logging-project` skill. Not to be confused with the Fluent Bit repository's own `fluent-bit`
skill, which is for developing Fluent Bit itself.

## 1. Collect files, not the socket

- Mount `/var/lib/docker/containers:/var/lib/docker/containers:ro` and tail
  `*/*-json.log`. This needs the `json-file` log driver (the `local` driver's files are not
  plain JSON) and no Docker socket; the socket would give root-equivalent host access. Works on Linux and on
  Docker Desktop (the path resolves inside its VM).
- The mount shows **every** container of the host. Select the project's own lines with a log
  tag: set `tag: '<project>/{{.Name}}'` in the containers' `logging.options` (Docker writes it as
  `attrs.tag` into each line) and keep only matching lines with a `grep` filter.
- Fluent Bit's own containers (and the store's) use a logging config **without** that tag.
  Otherwise Fluent Bit collects its own output, and an error message causes more error messages.

## 2. Config (YAML)

```yaml
service:
  flush: 1
  log_level: warn
parsers:
  - name: app_json # the app writes one JSON object per line
    format: json
  - name: plain_text # anything else: the line without its trailing newline
    format: regex
    regex: '^(?<msg>.*?)\s*$'
pipeline:
  inputs:
    - name: tail
      path: /var/lib/docker/containers/*/*-json.log
      multiline.parser: docker # joins lines Docker split at 16 KiB
      db: /fluent-bit/state/tail.db # resume position; on a volume
      read_from_head: true
      refresh_interval: 10 # new containers' files are found only at this interval (default 60 s)
      tag: docker
  filters:
    - name: grep # only the project's containers
      match: docker
      regex: $attrs['tag'] ^<project>/
    - name: nest # attrs.tag → tag
      match: docker
      operation: lift
      nested_under: attrs
    - name: modify
      match: docker
      rename: tag container
    - name: parser # app JSON → top-level fields; `log` is removed on success
      match: docker
      key_name: log
      parser: app_json
      reserve_data: on
    - name: parser # lines that were not JSON
      match: docker
      key_name: log
      parser: plain_text
      reserve_data: on
  outputs:
    - name: http
      match: docker
      host: victorialogs
      port: 9428
      uri: /insert/jsonline?_stream_fields=container&_msg_field=msg&_time_field=time
      format: json_lines
      json_date_key: false # Docker's own `time` is the timestamp
```

- `reserve_data: on` keeps Docker's `stream` and `time` next to the parsed fields.
- Do not combine `multiline.parser docker` with the old `docker_mode`.
- Keep the state DB on a named volume, so a restart neither re-sends nor skips lines.

## 3. Compose

```yaml
fluent-bit:
  image: cr.fluentbit.io/fluent/fluent-bit:5.2.2 # pin
  command: ["-c", "/fluent-bit/etc/fluent-bit.yaml"]
  volumes:
    - ./docker/fluent-bit/fluent-bit.yaml:/fluent-bit/etc/fluent-bit.yaml:ro
    - /var/lib/docker/containers:/var/lib/docker/containers:ro
    - fluent-bit-state:/fluent-bit/state
  depends_on: [victorialogs]
```

No `ports:`; it only sends. Licence Apache-2.0.

## 4. Verify after a change

Query the store (e.g. the `victorialogs` skill, §3) for the last few minutes: each line has
`container`, the app's fields at the top level (`level`, `traceId`), `_msg` without a trailing
newline, and no lines from Fluent Bit itself or from foreign containers.
