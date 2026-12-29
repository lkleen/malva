# Malva

Malva is a self-hosted, open-source personal-finance web app: you browse and categorise your
accounts and transactions in the browser. It keeps its data in its own PostgreSQL database (or, on
one machine, in an embedded one).

> **Status:** Malva imports bank statements by CAMT upload and fetches them with a read-only FinTS
> sync from the Accounts view (add a bank connection, "Sync now", or an automatic interval); it
> never sends an order to the bank. An existing [Hibiscus](https://www.willuhn.de/products/hibiscus/)
> database on MariaDB/MySQL can be imported (see [Importing from Hibiscus](#importing-from-hibiscus));
> Hibiscus's built-in H2 database follows later, through Jameica's export.

> **This app is not safe to expose without an authenticating proxy in front of it.** It has no
> login of its own — it trusts identity asserted by an upstream forward-auth proxy (Authentik,
> Keycloak behind `oauth2-proxy`, Traefik forward-auth, …) and refuses every request without a
> matching shared secret, unconditionally, in every environment. See
> [Authentication](docs/architecture.md#authentication) for the full contract. No Compose file in
> this repo publishes the app's own port — only the fronting proxy does — by design: even a
> misconfiguration that republishes the app's port directly still can't be entered without both
> the identity header and the secret.

## Stack

- **Backend** (`packages/backend`): Node 22, Express, TypeScript, PostgreSQL through `pg` or the
  embedded PGlite (no ORM).
- **Frontend** (`packages/frontend`): Angular, `@angular/cdk` (no Angular Material).
- pnpm workspaces + Turborepo.

See [docs/architecture.md](docs/architecture.md) for the data model, API, auth contract and the
[multi-user model](docs/architecture.md#multi-user) in full.

## Try it locally (no Docker)

For trying the app out on one machine, download the archive for your OS from the latest
[GitHub release](../../releases), unpack it and start it:

```bash
./start.sh      # macOS and Linux
start.cmd       # Windows
```

The launcher asks whether to use demo data or a local database, starts the app and opens
http://127.0.0.1:8080 in your browser. Press <kbd>Ctrl+C</kbd> to stop it. The local database is
stored in `~/.malva/data` (change it with `--data-dir <dir>`); it needs no database server. Demo
changes are not saved; they are gone after a restart. Flags: `--demo`, `--local`,
`--data-dir <dir>`, `--port <n>`, `--no-open`, `--help`.

On macOS, remove the quarantine flag once if Gatekeeper blocks the start:
`xattr -dr com.apple.quarantine <folder>`.

The demo data is the invented story of Tobias Testmann from 2014 until today (about 25,000
transactions): flats, jobs, a car, a marriage, a house and a son. Every person and amount is made
up.

This is for one machine only, not for serving other people. Use the [Docker](#docker) setup for
that.

## Setting up Malva

One deployment serves several people. Everyone signs in through your identity provider and
connects **their own PostgreSQL database** in the web UI. The setup has two parts: the operator
runs the app once (1), then every person gets an empty database (2) and goes through the first
login (3).

### 1. Operator setup

**An authenticating proxy is required.** The app has no login of its own. A forward-auth proxy
(Authentik, Keycloak behind `oauth2-proxy`, Traefik forward-auth, …) authenticates the user and
adds two headers to every request it passes on; the app refuses everything else. TLS ends at the
proxy. Never publish the app's own port. See
[Authentication](docs/architecture.md#authentication).

Configuration is entirely environment variables (a missing or invalid value stops the app at
startup):

| Variable                                                  | What it is                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_HEADER_USER`                                        | Name of the header your proxy fills with the signed-in username, e.g. `X-Forwarded-User`. This username is the only identity the app knows; it stores one small record per username.                                                                                                                                                                                             |
| `ALLOWED_USERS`                                           | Comma-separated usernames (or emails) that may use the app, exactly as the proxy asserts them. Anyone else gets `403`.                                                                                                                                                                                                                                                           |
| `INTERNAL_PROXY_SECRET`                                   | Pre-shared secret your proxy must send in the fixed header `X-Internal-Auth-Secret`. Use a long random value: `openssl rand -hex 32`.                                                                                                                                                                                                                                            |
| `DATA_SOURCE`                                             | `postgres` (production: an app database plus one database per user), `local` (one embedded database in `LOCAL_DB_DIR`, exactly one user; what the launcher uses) or `demo` (built-in sample data in memory; for evaluation).                                                                                                                                                     |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | The **app database** (PostgreSQL; `DB_PORT` defaults to 5432). It holds one table, `app_users` (each user's database settings), created at startup. The users' own databases are configured in the web UI. A dedicated database and role are recommended.                                                                                                                        |
| `ALLOWED_DB_HOSTS`                                        | Comma-separated database hosts users may connect to, as `host` or `host:port` (e.g. `db,db.internal:5433`). A host without a port allows every port. Users pick from this list in the UI; the check runs when they test and save and before every connection.                                                                                                                    |
| `CREDENTIALS_KEY`                                         | The **server key**: base64 of exactly 32 bytes, generate it with `openssl rand -base64 32`. Required with `postgres` and `local`. It encrypts the users' database passwords (`postgres`) and the bank PINs (both). The launcher creates it itself in its data folder (`credentials.key`). Keep a copy somewhere safe: losing it means re-entering every stored password and PIN. |
| `LOCAL_DB_DIR`                                            | Only with `DATA_SOURCE=local`: the folder of the embedded database (created if missing).                                                                                                                                                                                                                                                                                         |
| `PORT`                                                    | Port the app listens on inside its container, e.g. `3000`.                                                                                                                                                                                                                                                                                                                       |
| `LOG_LEVEL`                                               | Lowest level that is logged: `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. Use `info` in production, `debug` while looking into a problem. See [Logs](#logs).                                                                                                                                                                                                  |
| `FINTS_PRODUCT_ID`                                        | Optional, and only for builds you make yourself: the product registration number of **your own** FinTS registration. Official images and archives already carry Malva's. See [FinTS product ID](#fints-product-id).                                                                                                                                                              |

`DB_*` and `ALLOWED_DB_HOSTS` are only used with `DATA_SOURCE=postgres`; `CREDENTIALS_KEY` with `postgres` and `local`.
`FINTS_PRODUCT_ID` is the only optional variable.

`.env.example` lists all of them with local-development values.

**Run it.** [`docker-compose.example.yml`](docker-compose.example.yml) is a complete example: Caddy as
the proxy, `oauth2-proxy` for the login, the official image `ghcr.io/lkleen/malva`, a PostgreSQL server
and an optional log collector. Copy it to your server together with the folders `docker/auth/` and
`docker/logs/` (keep the paths), and create an `.env` file next to it with the values its header lists.

_Try it first_ with the built-in demo login. It uses [Dex](https://dexidp.io), a small identity
provider, with a public password, so never use it for real data:

```bash
docker compose -f docker-compose.example.yml --profile demo-idp up -d
```

Open <http://malva.localhost:8080> and sign in as `demo@example.com` with the password `password`. If
your browser does not find the address, add `127.0.0.1 malva.localhost auth.localhost` to your hosts
file.

_Connect your own identity provider_ (anything that speaks OpenID Connect, e.g. Authentik, Keycloak or
Entra ID):

1. Register Malva there as a confidential client with the redirect URL `<MALVA_URL>/oauth2/callback`.
2. Put its issuer URL, client ID and client secret into `.env` (`MALVA_OIDC_*`), set `MALVA_URL` to
   your public address, `MALVA_COOKIE_SECURE=true`, and `MALVA_ALLOWED_USERS` to the emails of the
   people who may use Malva. The provider must confirm those emails as verified.
3. Change the ports of `caddy` to `80:80` and `443:443`; it gets the certificate for an `https` address
   itself.
4. Start it without the demo login: `docker compose -f docker-compose.example.yml up -d`

Already running a forward-auth proxy? Leave out `caddy` and `oauth2-proxy`, attach your proxy to the
network `proxy` and let it forward to `http://malva:3000` with the two headers.

**Upgrading an older deployment?** `LOG_LEVEL` is required now. Set it (`LOG_LEVEL=info`) before you
start the new version, or the app stops at startup.

#### Logs

The app logs one JSON object per line to its standard output. It never logs passwords, PINs, request
bodies, query strings, usernames or the contents of your database.

Every request has a trace id. When a request fails, the UI shows it under the error text. All log lines
of the request carry it as `traceId`, and the response returns it in the `traceparent` header
(`00-<trace id>-<span id>-01`). To find a request:

```bash
docker compose -f docker-compose.example.yml logs malva | grep <trace id>
```

Docker keeps only the last 10 MB of these logs. To keep them longer, start the optional **log
collector** as well. Fluent Bit reads Docker's log files and sends Malva's lines to VictoriaLogs:

```bash
docker compose -f docker-compose.example.yml --profile logs up -d
```

| Variable in `.env`    | Default | What it is                                                                         |
| --------------------- | ------- | ---------------------------------------------------------------------------------- |
| `MALVA_LOG_RETENTION` | `30d`   | Logs older than this are deleted, e.g. `14d`.                                      |
| `MALVA_LOG_MAX_DISK`  | `100MB` | Disk space for the stored logs, e.g. `1GB`. Above it, the oldest days are deleted. |

Copy `scripts/find-trace.sh` to your server too. In the folder of the Compose file, this prints every
stored line of a request:

```bash
COMPOSE_FILE=docker-compose.example.yml scripts/find-trace.sh <trace id>
```

- The log store has no web page, no login and no published port. Keep it that way.
- Fluent Bit gets Docker's folder `/var/lib/docker/containers` read-only, not the Docker socket. The
  folder holds the files of every container on the server; only Malva's lines are collected.
- The collector needs Docker's `json-file` log driver, which the example sets for Malva.
- Malva runs the same without the collector, and keeps running when it is down.

### 2. A database per user

Each person gets an **empty** PostgreSQL database of their own; Malva creates its tables in it at
the first save. Each database belongs to one user of the app. The users' databases need
PostgreSQL 15 or newer.

1. **Create a role and a database** that only this person's Malva uses:

   ```bash
   psql -h <host> -U postgres -c "CREATE ROLE anna LOGIN PASSWORD 'a-strong-password'" \
     -c "CREATE DATABASE malva_anna OWNER anna"
   ```

   With the `db` service of `docker-compose.example.yml`, start the command with
   `docker compose -f docker-compose.example.yml exec db psql -U malva_app` instead of
   `psql -h <host> -U postgres`, and skip steps 2 and 3.

2. **Make the database reachable from the app's container** (`listen_addresses` and
   `pg_hba.conf` on the PostgreSQL server, and the firewall on its port, default `5432`).
3. **Allow the host.** Add the host (or `host:port`) to `ALLOWED_DB_HOSTS` and restart the app.
   Users can only pick hosts from that list.
4. **Hand over the details.** Tell the person host, port, database name, user and password;
   they enter them at their first login.

Back up these databases like any other (`pg_dump`), and never commit a dump (`*.sql` is
gitignored).

### 3. First login per user

A user who signs in without a database lands on the setup page. Pick the host from the allowed
list, enter port, database name, user and password and press "Test connection". It reports whether
the connection works and whether the database is empty (Malva creates its tables when you save),
already a Malva database (used as it is) or holds other tables (refused). Save. Every database can
belong to **one user only**: saving a database another user already uses is refused.

Next, setup offers to import an existing Hibiscus database (see below), or to start empty.
Afterwards Settings → **Database** changes the connection (an empty password keeps the stored
one).

### Importing from Hibiscus

Settings → **Import** (and the second setup step) copies the accounts, transactions and categories
of a Hibiscus database on MariaDB/MySQL into your Malva database, together with the tax sections,
tax tags and settings an earlier version of this app stored there. Malva only reads the Hibiscus
database; it changes nothing in it and does not store its password. The import is available only
while your Malva database is empty, and lands completely or not at all.

Enter host, port (usually 3306), database name, user and password, press "Test connection" to see
what will be imported, then "Import". On a server (`DATA_SOURCE=postgres`) the host must be on
`ALLOWED_DB_HOSTS`, so the operator allows the Hibiscus database's host there too; the launcher's
local database accepts any host. The Hibiscus database user needs only `SELECT`.

## Local development

Prerequisites: Node 22 (`.nvmrc`), pnpm, Docker.

```bash
pnpm install       # installs all workspace deps, wires up git hooks
pnpm start:local   # see below
```

`pnpm start:local` (`scripts/start-local.sh`) handles everything for a first run:

- generates `.env.dev.local` (gitignored) from `.env.example`, with fresh random secrets —
  including `INTERNAL_PROXY_SECRET` — instead of the placeholder values
- starts the local PostgreSQL container (`docker-compose.dev.yml`): the app database `malva_app`
  and, created by `docker/postgres-init/`, the empty user database `malva`
- starts the backend and frontend dev servers, with the frontend's dev proxy
  (`packages/frontend/proxy.config.mjs`) automatically satisfying the auth contract so there's
  no login step to click through locally (see
  [docs/architecture.md#authentication](docs/architecture.md#authentication) for why this
  doesn't weaken the production guarantee — it's the same check, unconditionally, just fed real
  values by the dev tooling instead of a real proxy)

Open the app and complete the setup (see [First login per user](#3-first-login-per-user)) with
host `127.0.0.1`, port `5432`, database `malva` and the `DB_USER`/`DB_PASSWORD` from
`.env.dev.local`. `ALLOWED_DB_HOSTS` already allows `127.0.0.1`.

**Coming from the MariaDB setup?** An older `.env.dev.local` is migrated once (a backup
`.env.dev.local.bak-<timestamp>` is written first): its MariaDB values move to `HIBISCUS_DB_*`,
and new PostgreSQL values are generated. Your old Hibiscus MariaDB then keeps running on its
existing volume, under the compose profile `hibiscus` (port 3306): import it in setup with host
`127.0.0.1`, port `3306` and the `HIBISCUS_DB_*` values.

Press <kbd>Ctrl+C</kbd> to stop the frontend/backend; you'll be asked whether to also stop the
database containers (their data persists in named volumes either way).

### Regenerating the bank directory

The bank search in "Add bank connection" reads `packages/backend/src/banks/bundesbank-banks.json`,
generated from the Bundesbank's BLZ file (the text variant, [download page](https://www.bundesbank.de/de/aufgaben/unbarer-zahlungsverkehr/serviceangebot/bankleitzahlen/download-bankleitzahlen-602592)).
After each Bundesbank release, run `node scripts/generate-bank-directory.mts <BLZ text file>` in
`packages/backend`.

### Testing with a second user

The dev proxy (`packages/frontend/proxy.config.mjs`) signs every request in as
`local-dev@example.com`. To see how a second person's setup behaves, with their own database:

1. Create a second, empty database on the dev PostgreSQL:

   ```bash
   set -a; source .env.dev.local; set +a
   PGPASSWORD="$DB_PASSWORD" psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" \
     -c "CREATE DATABASE malva_user2"
   ```

2. Allow the second user: in `.env.dev.local` set
   `ALLOWED_USERS=local-dev@example.com,second@example.com`.
3. Restart with the second identity, then go through the setup with database `malva_user2`:

   ```bash
   DEV_AUTH_USER=second@example.com pnpm start:local
   ```

   Restart without `DEV_AUTH_USER` to be the first user again. Each user only sees their own
   accounts.

## Docker

Official images are on the GitHub Container Registry, for `linux/amd64` and `linux/arm64`. A release
gets `<version>`, `<major>.<minor>` and `latest`, so `latest` is the newest release. To follow the
newest state of `main` instead, use `edge`.

```bash
docker pull ghcr.io/lkleen/malva:<version>
```

To build one yourself:

```bash
docker build -t malva .
```

A self-built image has no FinTS product ID; see [FinTS product ID](#fints-product-id). Its About page
shows the version as an unreleased build with an unknown commit (`0.1.0+unknown`), unless you pass the
commit and the build state, for example:

```bash
docker build \
  --build-arg BUILD_COMMIT="$(git rev-parse HEAD)" \
  --build-arg BUILD_STATE=commit \
  -t malva .
```

Use `commit` for a clean checkout. The release workflow sets the state `release` on a version tag.

The image serves both the API and the built frontend on a single port (`3000`) and expects to
sit behind a forward-auth proxy on an internal Docker network — see below for a runnable
reference, and `.env.example` for the full list of required configuration.

### Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and every pull request: format check,
lint, typecheck and the frontend, backend and launcher tests (which build first). These are the
checks of the pre-push hook (`.githooks/pre-push`). After they pass, a push to `main` builds the
image (with the FinTS product ID) and pushes it to `ghcr.io/lkleen/malva` as `edge` and
`sha-<commit>`. Pull requests build no image.

### Releases

A release is a tag `x.y.z` without a `v`, for example `0.1.0`. Cut it locally with
`claude --agent create-tag`: it picks the version, writes the release notes in English and German
(`packages/frontend/src/release-notes/`), sets the version in `packages/backend/package.json`, commits,
tags and pushes. It asks before each step. CI never creates tags.

The tag starts `.github/workflows/release.yml`. First it checks that the tag, the backend version and
the newest entry in both notes files agree, and that the commit is on `main`; a bad tag stops there,
before anything is published. Then it runs lint, typecheck, test and build, pushes the image as
`<version>`, `<major>.<minor>` and `latest`, attaches one archive per platform to a GitHub release, and
uses the English notes as its text. Running the workflow by hand is a dry run: it uploads the archives
as workflow artifacts and builds the image without pushing it. Neither carries the FinTS product ID.

To build an archive locally:

```bash
NODE_VERSION=<x> TARGETS=<target> bash scripts/package-release.sh <version>
```

`TARGETS` is optional and takes a subset of `linux-x64 linux-arm64 darwin-x64 darwin-arm64
win-x64`. The result is in `release/`. `RELEASE_BUILD=true` marks the archive as an official release;
only `release.yml` sets it, so leave it unset for your own archives. See
[Release packaging](docs/architecture.md#release-packaging).

### FinTS product ID

A FinTS client must identify itself to the bank with a product registration number from the
Deutsche Kreditwirtschaft (DK), sent in the field "Produktbezeichnung" of the segment HKVVB. Malva
has its own registration, for the product name "Malva". The DK's terms set how it may be used:

- It may be used only in Malva, and it **must not be in the public source code**.
- **Official, unmodified builds may contain it**, as long as it is not openly visible in them.
  Whoever runs such a build needs no registration of their own.
- **Whoever builds Malva from source or develops it further needs a registration of their own.**

So Malva's number is in no file of this repository, and this is how it gets into official builds:

- It is the repository secret `FINTS_PRODUCT_ID`. Only official builds read it: the image built
  on a push to `main` and everything built on a version tag. Pull requests, forks and dry runs
  never get it. The image build lives in `.github/workflows/image.yml`, which both `ci.yml` and
  `release.yml` call.
- The workflow writes it to a file only the runner can read. The Dockerfile receives it as a
  BuildKit secret (`--mount=type=secret,id=fints_product_id`), mounted for the one build step that
  embeds it, so it is in no build arg, image label, `ENV` or `docker history`. The release
  archives get it through `FINTS_PRODUCT_ID_FILE` in `scripts/package-release.sh`.
- `packages/backend/src/fints/embed-product-id.ts` writes it into the built backend as
  `dist/fints/product-id.embedded.json`, XORed with a random key. That is obfuscation, not
  encryption: the app has to read the number to send it to the bank, so anyone who has the image
  can recover it. It meets the "not openly visible" requirement; real secrecy is impossible for
  software that runs on the user's own machine.
- At startup the backend logs where its ID comes from (`FINTS_PRODUCT_ID`, the build, or none),
  never the ID itself.

**Building your own image or archive?** Register your own product with the DK
(registrierung@hbci-zka.de) under **a product name other than "Malva"**, and set your own number
as `FINTS_PRODUCT_ID` when you run the app, or embed it as the `fints_product_id` build secret
(`docker build --secret id=fints_product_id,src=<file> …`). Never use Malva's number, nor
another product's, in your build. Without a number Malva runs as usual, but without a FinTS sync:
statements are then uploaded as CAMT files exported from online banking.

## License

[AGPL-3.0-only](LICENSE). You may use, change and redistribute it, commercially too. If you run a
modified version as a network service, you must offer its users the source code of that version
(AGPL section 13).
