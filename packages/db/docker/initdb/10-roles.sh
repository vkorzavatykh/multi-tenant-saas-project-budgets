#!/bin/sh
# Creates the two database roles (ADR-007, docs/security.md §3). Roles belong to the whole server and
# need passwords, and app_owner can't create roles, so they come from here rather than from a migration.
# The postgres image runs this once, when the data directory is initialised; the Testcontainers harness
# copies the same file into its container.
set -eu

: "${APP_OWNER_PASSWORD:?must be set}"
: "${APP_RUNTIME_PASSWORD:?must be set}"

psql --set ON_ERROR_STOP=1 --no-psqlrc --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set database="$POSTGRES_DB" \
  --set owner_password="$APP_OWNER_PASSWORD" \
  --set runtime_password="$APP_RUNTIME_PASSWORD" <<'SQL'
-- Owns the schemas, tables and policies; runs migrations only.
CREATE ROLE app_owner LOGIN PASSWORD :'owner_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- The API and the worker: owns nothing and can't bypass RLS, so RLS always applies.
CREATE ROLE app_runtime LOGIN PASSWORD :'runtime_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

REVOKE ALL ON DATABASE :"database" FROM PUBLIC;
-- CREATE lets app_owner create the schemas, including drizzle's migration journal.
GRANT CONNECT, CREATE ON DATABASE :"database" TO app_owner;
GRANT CONNECT ON DATABASE :"database" TO app_runtime;
SQL
