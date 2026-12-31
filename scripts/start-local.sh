#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$SCRIPT_DIR/.."
ENV_FILE="$ROOT_DIR/.env.dev.local"

# macOS/BSD sed requires -i '' ; GNU sed requires -i without an argument. Try BSD form first.
sed_inplace() {
  if sed --version >/dev/null 2>&1; then
    sed -i "$1" "$2" # GNU sed
  else
    sed -i '' "$1" "$2" # BSD sed (macOS)
  fi
}

# Generates new Postgres values: DB_HOST, DB_PORT, DB_NAME, DB_USER, random DB_PASSWORD.
set_postgres_values() {
  local file="$1"
  local password
  password="$(openssl rand -hex 24)"
  sed_inplace "s|^DB_HOST=.*|DB_HOST=127.0.0.1|" "$file"
  sed_inplace "s|^DB_PORT=.*|DB_PORT=5432|" "$file"
  sed_inplace "s|^DB_NAME=.*|DB_NAME=malva_app|" "$file"
  sed_inplace "s|^DB_USER=.*|DB_USER=malva|" "$file"
  sed_inplace "s|^DB_PASSWORD=.*|DB_PASSWORD=$password|" "$file"
}

# Credentials key for postgres mode: freshly random.
set_credentials_key() {
  local file="$1"
  local key
  key="$(openssl rand -base64 32)"
  sed_inplace "s|^CREDENTIALS_KEY=.*|CREDENTIALS_KEY=$key|" "$file"
}

# Migrate an existing MariaDB env file to Postgres ONCE, idempotently.
migrate_env_file() {
  local file="$1"

  # Check if already migrated: DATA_SOURCE=postgres and no DB_ROOT_PASSWORD.
  if grep -q '^DATA_SOURCE=postgres' "$file" && ! grep -q '^DB_ROOT_PASSWORD=' "$file"; then
    return 0 # Already migrated
  fi

  # Check if this is an old MariaDB env file: DATA_SOURCE=mariadb OR DB_ROOT_PASSWORD exists.
  if ! grep -q '^DATA_SOURCE=mariadb' "$file" && ! grep -q '^DB_ROOT_PASSWORD=' "$file"; then
    return 0 # Not an old MariaDB file, nothing to migrate
  fi

  echo "Migrating $file from MariaDB to Postgres..."

  # Backup before migrating
  local backup="${file}.bak-$(date +%Y%m%d-%H%M%S)"
  cp "$file" "$backup"
  echo "Backup created at $backup"

  # Copy DB_* to HIBISCUS_DB_* (if they don't already exist)
  if ! grep -q '^HIBISCUS_DB_NAME=' "$file"; then
    local db_name db_user db_password db_root_password
    db_name="$(grep '^DB_NAME=' "$file" | cut -d= -f2- || echo 'hibiscus')"
    db_user="$(grep '^DB_USER=' "$file" | cut -d= -f2- || echo 'hibiscus')"
    db_password="$(grep '^DB_PASSWORD=' "$file" | cut -d= -f2- || echo '')"
    db_root_password="$(grep '^DB_ROOT_PASSWORD=' "$file" | cut -d= -f2- || echo '')"

    printf '\n# Old Hibiscus MariaDB (for import)\n' >> "$file"
    printf 'HIBISCUS_DB_HOST=127.0.0.1\n' >> "$file"
    printf 'HIBISCUS_DB_PORT=3306\n' >> "$file"
    printf 'HIBISCUS_DB_NAME=%s\n' "$db_name" >> "$file"
    printf 'HIBISCUS_DB_USER=%s\n' "$db_user" >> "$file"
    printf 'HIBISCUS_DB_PASSWORD=%s\n' "$db_password" >> "$file"
    printf 'HIBISCUS_DB_ROOT_PASSWORD=%s\n' "$db_root_password" >> "$file"
  fi

  # Set new Postgres DB_* values
  set_postgres_values "$file"

  # Remove DB_ROOT_PASSWORD (not used in Postgres mode)
  sed_inplace '/^DB_ROOT_PASSWORD=/d' "$file"

  # Set DATA_SOURCE=postgres
  if grep -q '^DATA_SOURCE=' "$file"; then
    sed_inplace 's|^DATA_SOURCE=.*|DATA_SOURCE=postgres|' "$file"
  else
    printf '\nDATA_SOURCE=postgres\n' >> "$file"
  fi

  # Rename BANK_CREDENTIALS_KEY to CREDENTIALS_KEY
  if grep -q '^BANK_CREDENTIALS_KEY=' "$file"; then
    sed_inplace 's|^BANK_CREDENTIALS_KEY=|CREDENTIALS_KEY=|' "$file"
  elif ! grep -q '^CREDENTIALS_KEY=' "$file"; then
    printf '\nCREDENTIALS_KEY=\n' >> "$file"
    set_credentials_key "$file"
  fi

  # Ensure ALLOWED_DB_HOSTS contains 127.0.0.1
  if grep -q '^ALLOWED_DB_HOSTS=' "$file"; then
    local hosts
    hosts="$(grep '^ALLOWED_DB_HOSTS=' "$file" | cut -d= -f2-)"
    if ! echo "$hosts" | grep -qE '(^|,)127\.0\.0\.1(,|$)'; then
      sed_inplace "s|^ALLOWED_DB_HOSTS=.*|ALLOWED_DB_HOSTS=127.0.0.1${hosts:+,$hosts}|" "$file"
    fi
  else
    printf '\nALLOWED_DB_HOSTS=127.0.0.1\n' >> "$file"
  fi

  echo "Migration completed. Original backed up to $backup"
}

# LOG_LEVEL became required later: add it to an env file that lacks it (idempotent).
ensure_log_level() {
  local file="$1"
  if grep -q '^LOG_LEVEL=' "$file"; then
    return 0
  fi
  printf '\nLOG_LEVEL=debug\n' >> "$file"
  echo "Added LOG_LEVEL=debug to $file (the backend requires it now)."
}

# ALLOWED_USERS was replaced by INITIAL_OWNER: add the owner line and drop the old list (idempotent).
ensure_initial_owner() {
  local file="$1"
  if grep -q '^INITIAL_OWNER=' "$file"; then
    return 0
  fi
  sed_inplace '/^ALLOWED_USERS=/d' "$file"
  printf '\nINITIAL_OWNER=local-dev@example.com\n' >> "$file"
  echo "Set INITIAL_OWNER=local-dev@example.com in $file (replaces ALLOWED_USERS)."
}

# First run: generate a local-only env file from the example, with real random secrets instead
# of placeholders. This is dev convenience only — it does not weaken the auth contract, which
# the backend enforces unconditionally regardless of where the values come from (see
# docs/architecture.md#authentication).
if [ ! -f "$ENV_FILE" ]; then
  echo "No .env.dev.local found — generating one for local development."
  cp "$ROOT_DIR/.env.example" "$ENV_FILE"

  DB_PASSWORD="$(openssl rand -hex 24)"
  INTERNAL_PROXY_SECRET="$(openssl rand -hex 32)"
  CREDENTIALS_KEY="$(openssl rand -base64 32)"

  sed_inplace "s/^DB_PASSWORD=.*/DB_PASSWORD=$DB_PASSWORD/" "$ENV_FILE"
  sed_inplace "s/^INTERNAL_PROXY_SECRET=.*/INTERNAL_PROXY_SECRET=$INTERNAL_PROXY_SECRET/" "$ENV_FILE"
  sed_inplace "s/^CREDENTIALS_KEY=.*/CREDENTIALS_KEY=$CREDENTIALS_KEY/" "$ENV_FILE"
  sed_inplace "s/^LOG_LEVEL=.*/LOG_LEVEL=debug/" "$ENV_FILE"
  # Match the fixed dev identity that packages/frontend/proxy.config.mjs injects.
  sed_inplace "s/^INITIAL_OWNER=.*/INITIAL_OWNER=local-dev@example.com/" "$ENV_FILE"

  echo "Generated $ENV_FILE with fresh random secrets."
  echo "The PostgreSQL database will be created empty — Malva creates its tables on first use."
  echo ""
fi

# Migrate existing MariaDB env files to Postgres (once, idempotently)
migrate_env_file "$ENV_FILE"
ensure_log_level "$ENV_FILE"
ensure_initial_owner "$ENV_FILE"

export $(grep -v '^#' "$ENV_FILE" | xargs)

# Determine which services to start
COMPOSE_PROFILES=""
if [ -n "${HIBISCUS_DB_PASSWORD:-}" ]; then
  COMPOSE_PROFILES="--profile hibiscus"
  echo "Starting PostgreSQL and Hibiscus MariaDB (hibiscus profile)..."
else
  echo "Starting PostgreSQL only (no Hibiscus MariaDB)..."
fi

docker compose -f "$ROOT_DIR/docker-compose.dev.yml" --env-file "$ENV_FILE" $COMPOSE_PROFILES up -d
docker compose -f "$ROOT_DIR/docker-compose.dev.yml" --env-file "$ENV_FILE" $COMPOSE_PROFILES ps

cleanup() {
  # Runs once, from the EXIT trap. Ctrl-C reaches this script more than once (the terminal's
  # SIGINT plus the one pnpm forwards), so ignore further signals while the prompt is open.
  trap '' INT TERM
  echo ""
  echo "Shutting down..."
  kill "$BACKEND_PID" "$FRONTEND_PID" 2>/dev/null || true
  wait "$BACKEND_PID" "$FRONTEND_PID" 2>/dev/null || true

  read -r -p "Also stop the database container(s)? [y/N] " stop_db
  if [ "$stop_db" = "y" ] || [ "$stop_db" = "Y" ]; then
    docker compose -f "$ROOT_DIR/docker-compose.dev.yml" --env-file "$ENV_FILE" $COMPOSE_PROFILES down
  else
    echo "Leaving the database container(s) running (data persists in volumes either way)."
  fi
  echo "Done."
}
# INT/TERM only leave the script; the EXIT trap then runs cleanup exactly once.
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo "Starting backend..."
(cd "$ROOT_DIR/packages/backend" && pnpm start:local) &
BACKEND_PID=$!

echo "Starting frontend..."
(cd "$ROOT_DIR/packages/frontend" && pnpm start:local) &
FRONTEND_PID=$!

echo ""
echo "Malva running:"
echo "  Frontend: http://localhost:4200"
echo "  Backend:  http://localhost:$PORT"
echo ""
if [ -n "$COMPOSE_PROFILES" ]; then
  echo "Services: PostgreSQL (port 5432), Hibiscus MariaDB (port 3306)"
else
  echo "Services: PostgreSQL (port 5432)"
fi
echo ""
echo "Press Ctrl+C to stop the frontend and backend (you'll be asked about the database)."

wait
