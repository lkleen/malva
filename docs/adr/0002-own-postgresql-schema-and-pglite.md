# 0002. Own PostgreSQL schema, embedded PGlite on one machine

## Status

Accepted

## Context

Malva began as a web frontend for an existing Hibiscus MariaDB database. It read and wrote the
Hibiscus tables (`konto`, `umsatz`, `umsatztyp`) one-to-one with their German column names, added
its own `hf_*` tables next to them, and its bank sync imitated Hibiscus's checksums and tables so
the desktop Hibiscus could keep working on the same rows.

That tied Malva's data model to another application's schema and its quirks (fixed-width purpose
lines, bitfield flags, columns Malva never uses). On 2026-12-05 Malva stopped following Hibiscus
and took its own schema. It also needs to run for a single person on one machine (the release
launcher and the demo) without installing a database server.

## Decision Drivers

1. Malva owns its data model, so it can change through its own migrations.
2. One repository implementation and one SQL dialect for every way Malva runs: multi-user server,
   single machine, demo, and the repository specs.
3. No database server to install for the single-machine launcher and the demo.
4. One finance database per installation, shared by all its users with roles (see
   [ADR 0007](0007-roles-and-shared-database.md)); earlier every user had their own database.
5. Previously the Hibiscus MariaDB schema itself, read and written in place; walked back from
   because it bound Malva to Hibiscus's tables, names and bank-sync checksums.

## Considered Options

- **Keep using the Hibiscus MariaDB schema** — no import step, but Malva can never change its
  own data model, and keeping the desktop Hibiscus compatible constrains every write.
- **Own schema on MariaDB/MySQL** — stays close to the source, but has no embedded variant for
  the single machine, so demo and launcher would need a second implementation (the former demo
  emulated MariaDB in memory).
- **Own schema on PostgreSQL, with PGlite for one machine** — the same SQL runs on a server
  (`pg`) and embedded in the process (`@electric-sql/pglite`, also used in-memory for the demo
  and for tests).
- **Own schema on SQLite for one machine, PostgreSQL on a server** — two dialects and two
  repository implementations.

## Decision

Malva keeps its data in **its own PostgreSQL schema** with English column names and only the
columns it uses, accessed through `pg` on a server and **PGlite** on a single machine and in the
demo, because one dialect then serves every way Malva runs.

- `DATA_SOURCE` (`postgres` | `local` | `demo`) chooses the database; all of them go through one
  `Db` interface and one set of repositories.
- Malva creates its tables in an **empty** existing database; it never runs `CREATE DATABASE` and
  refuses a database holding other tables.
- Schema changes are TypeScript migration modules in `packages/backend/src/db/migrations/`,
  recorded in `schema_migrations`; an applied migration is never edited.
- Hibiscus is only an import source (MariaDB now, Jameica's export format for H2 later).
- No ORM.

## Consequences

- **Positive:** Malva's schema can evolve freely; demo and repository specs run the real
  repositories against a real database, with no hand-written emulation; the launcher needs
  nothing installed.
- **Negative:** existing Hibiscus users must import once, and the desktop Hibiscus no longer sees
  changes made in Malva; Malva writes no data back to Hibiscus.
- **Neutral:** the `409` concurrency guards remain, now per installation; MariaDB access (`mysql2`)
  remains, for the importer only.

## Related

- `docs/plans/20261205-own-postgres-database-done.md`
- `docs/architecture.md#data-sources`, `docs/architecture.md#data-model`,
  `docs/architecture.md#hibiscus-import`
- [0004. Read-only bank sync, rebuilt on CAMT](0004-read-only-bank-sync-on-camt.md)
- [0007. Roles and one shared finance database](0007-roles-and-shared-database.md)
