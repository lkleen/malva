# 0007. Roles and one shared finance database

## Status

Accepted

## Context

Until 1.0.0 every user brought their own PostgreSQL database, and a list of usernames in the environment decided who could
use the app. People in one household cannot work on the same accounts this way, and adding a person
needs an environment change and a restart.

Malva's identity is still only the username the proxy asserts (ADR 0003). The app therefore needs
its own record of who may do what, and one database that all of them work on.

## Decision Drivers

1. People in one installation work on the same accounts, transactions and bank connections.
2. Adding a user needs no environment change and no restart.
3. A user without a role gets no financial data, as ADR 0003 requires for every request.
4. One database to back up and migrate per installation.
5. Previously each user had their own database, which kept users apart but not households; walked
   back from for the reason in driver 1.

## Considered Options

- **Own database per user (previous model)** — each user is separate, but accounts cannot be shared
  without copying them, and every new user needs a database and a restart.
- **One shared database with a user column and row filters** — one database, but the access rules
  live in every query rather than in one place.
- **One shared database with roles stored in Malva** — owner, editor and viewer in the app database;
  the user named in `INITIAL_OWNER` sets the installation up, and an owner grants roles.
- **Roles from identity provider groups** — no role table in Malva, but every identity provider
  would have to send group claims, and Malva's contract only has the username.

## Decision

Malva uses **one finance database per installation**, shared by all its users, and a **role per
user** (owner, editor or viewer) stored in the app database, because it shares accounts within a
household while the username stays the only identity.

- `INITIAL_OWNER` names the user who sets the installation up. Until the database connection is
  saved, only that user is owner; the first save makes them an owner. After that the variable has
  no effect.
- Anyone else who signs in asks for access in the UI. An owner grants a role or declines the request.
- The role is read on every request, so a change applies at once. The backend enforces the minimum
  role of every route.
- Several owners are possible, but never none.
- A bank sync belongs to its connection, whoever starts it; editors may start it and answer its TAN.

## Consequences

- **Positive:** a household shares one set of accounts and bank connections; a new user requests
  access and is granted a role without a restart; one database to back up.
- **Negative:** anyone who can sign in at the identity provider can ask for access, so sign-in there
  must be restricted; an owner sees and controls everything; access cannot be limited to single
  accounts; the installation's busy and reconfiguring state lives in one process, so only one backend
  process is supported; an installation upgraded from 0.1.x loses its per-user database connections
  and saved date presets and table densities.
- **Neutral:** roles live in Malva's app database, not in the identity provider; the username from the
  proxy is still the only identity.

## Related

- [0003. Authentication through a forward-auth proxy with a shared secret](0003-forward-auth-contract.md)
- [0002. Own PostgreSQL schema, embedded PGlite on one machine](0002-own-postgresql-schema-and-pglite.md)
- `docs/architecture.md#multi-user`, `docs/architecture.md#authentication`
