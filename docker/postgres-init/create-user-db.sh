#!/bin/bash
# PostgreSQL init script: creates a second database for the developer's own user database.
# The main database (POSTGRES_DB) is the app database that holds app_users; this script
# creates the user database `malva` with the same owner, so local dev can test the full flow.
set -e

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
    CREATE DATABASE malva OWNER "$POSTGRES_USER";
EOSQL
