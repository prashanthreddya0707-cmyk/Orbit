#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Local Supabase-compatible stack for the Phase 3 integration suite.
# ---------------------------------------------------------------------------
# LOCAL TEST HARNESS ONLY. This is not a deployment tool and never touches the
# hosted project.
#
# WHY THIS EXISTS: Phase 3 §6 requires integration tests that run against a real
# Supabase API with nothing mocked. This build environment's egress policy
# refuses CONNECT to the hosted project host (403), and the Docker registry is
# refused too, so neither the hosted project nor `supabase start` is reachable
# from here. What this script does instead is run the *actual* Supabase server
# components — GoTrue (Auth) and PostgREST — against the local Postgres cluster
# that already has all of the project's migrations applied. Nothing is
# simulated: real HTTP, real JWT verification, real RLS, real Postgres.
#
# What it is NOT: it has no Storage API, no Realtime server and no Edge Function
# runtime, because those are separate services that are not available here. The
# Phase 3 handoff states exactly which tests that limits.
#
#   ./scripts/local-stack.sh up     build the db, migrate auth, start services
#   ./scripts/local-stack.sh down   stop the services
#   ./scripts/local-stack.sh env    print the client env for the test suite
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STACK_BIN="${STACK_BIN:-/tmp/claude-0/-home-user-Orbit/9005155c-772f-5fba-bfc4-1ba94010021b/scratchpad/stack}"
RUN_DIR="${RUN_DIR:-${TMPDIR:-/tmp}/orbit-stack}"

PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PGDATA="${PGDATA:-${TMPDIR:-/tmp}/orbit-pgdata}"
PGPORT="${PGPORT:-55432}"
PGDB="${PGDB:-orbit_stack}"

GOTRUE_PORT="${GOTRUE_PORT:-59999}"
POSTGREST_PORT="${POSTGREST_PORT:-53000}"
GATEWAY_PORT="${GATEWAY_PORT:-54321}"
# Test-only secret. Not a credential for anything that exists outside this box.
JWT_SECRET="${JWT_SECRET:-orbit-local-stack-jwt-secret-value-32b}"

PSQL="psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p ${PGPORT} -U postgres --quiet"
DB_URL="postgres://postgres@127.0.0.1:${PGPORT}/${PGDB}"

start_cluster() {
  if "${PGBIN}/pg_isready" -h 127.0.0.1 -p "${PGPORT}" >/dev/null 2>&1; then return; fi
  if [ ! -s "${PGDATA}/PG_VERSION" ]; then
    mkdir -p "${PGDATA}"
    chown postgres:postgres "${PGDATA}" 2>/dev/null || true
    chmod 700 "${PGDATA}"
    su postgres -c "${PGBIN}/initdb -D ${PGDATA} -U postgres --auth=trust -E UTF8" >/dev/null
    # Realtime consumes a logical replication slot on the supabase_realtime
    # publication, so the WAL has to carry row images. Without this the
    # publication exists but emits nothing, which is the quiet failure mode.
    echo "wal_level = logical" >> "${PGDATA}/postgresql.conf"
  fi
  su postgres -c "${PGBIN}/pg_ctl -D ${PGDATA} -o '-p ${PGPORT} -k /tmp' -l ${PGDATA}/server.log start" >/dev/null
  for _ in $(seq 1 30); do
    "${PGBIN}/pg_isready" -h 127.0.0.1 -p "${PGPORT}" >/dev/null 2>&1 && break
    sleep 1
  done
}

# Roles and schemas GoTrue expects to find before it migrates.
prepare_db() {
  ${PSQL} -d postgres -c "drop database if exists ${PGDB} with (force);" >/dev/null
  ${PSQL} -d postgres -c "create database ${PGDB};" >/dev/null
  ${PSQL} -d "${PGDB}" >/dev/null <<'SQL'
create schema if not exists auth;
create schema if not exists extensions;
create extension if not exists "pgcrypto" with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
do $$ begin create role anon               nologin noinherit; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated      nologin noinherit; exception when duplicate_object then null; end $$;
do $$ begin create role service_role       nologin noinherit bypassrls; exception when duplicate_object then null; end $$;
do $$ begin create role supabase_auth_admin login noinherit createrole; exception when duplicate_object then null; end $$;
grant all on schema auth to supabase_auth_admin;
grant usage on schema extensions to public;
alter role supabase_auth_admin set search_path = auth, extensions, public;
SQL
}

# GoTrue owns the auth schema: it runs its own migrations on boot, creating the
# real auth.users (and identities, sessions, mfa_factors, ...). Running it BEFORE
# the shim matters — the shim's `create table if not exists auth.users` then
# correctly does nothing rather than shadowing GoTrue's table with a stub.
migrate_auth() {
  mkdir -p "${RUN_DIR}"
  gotrue_env > "${RUN_DIR}/gotrue.env"
  ( set -a; . "${RUN_DIR}/gotrue.env"; set +a
    cd "${STACK_BIN}" && ./gotrue migrate ) >"${RUN_DIR}/gotrue-migrate.log" 2>&1
}

apply_project_migrations() {
  ${PSQL} -d "${PGDB}" -f "${ROOT}/scripts/supabase-shim.sql" >/dev/null
  for f in "${ROOT}"/supabase/migrations/*.sql; do
    ${PSQL} -d "${PGDB}" -f "$f" >/dev/null
  done
  # PostgREST authenticates as one role and switches to the JWT's role per
  # request, exactly as the hosted project does.
  ${PSQL} -d "${PGDB}" >/dev/null <<'SQL'
do $$ begin create role authenticator login noinherit; exception when duplicate_object then null; end $$;
grant anon, authenticated, service_role to authenticator;
grant usage on schema public to anon, authenticated, service_role;
SQL
}

gotrue_env() {
  cat <<ENV
GOTRUE_DB_DRIVER=postgres
GOTRUE_DB_DATABASE_URL="${DB_URL}?search_path=auth&sslmode=disable"
DATABASE_URL="${DB_URL}?search_path=auth&sslmode=disable"
GOTRUE_DB_NAMESPACE=auth
GOTRUE_API_HOST=127.0.0.1
GOTRUE_API_PORT=${GOTRUE_PORT}
GOTRUE_SITE_URL=http://127.0.0.1:3000
GOTRUE_URI_ALLOW_LIST=*
GOTRUE_JWT_SECRET=${JWT_SECRET}
GOTRUE_JWT_EXP=3600
GOTRUE_JWT_AUD=authenticated
GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated
GOTRUE_JWT_ADMIN_ROLES=service_role
GOTRUE_DISABLE_SIGNUP=false
GOTRUE_MAILER_AUTOCONFIRM=true
GOTRUE_SMS_AUTOCONFIRM=true
GOTRUE_EXTERNAL_EMAIL_ENABLED=true
GOTRUE_EXTERNAL_PHONE_ENABLED=false
GOTRUE_MFA_ENABLED=true
GOTRUE_MFA_MAX_ENROLLED_FACTORS=10
GOTRUE_LOG_LEVEL=warn
API_EXTERNAL_URL=http://127.0.0.1:${GOTRUE_PORT}
ENV
}

start_services() {
  mkdir -p "${RUN_DIR}"
  gotrue_env > "${RUN_DIR}/gotrue.env"

  ( set -a; . "${RUN_DIR}/gotrue.env"; set +a
    cd "${STACK_BIN}" && nohup ./gotrue serve >"${RUN_DIR}/gotrue.log" 2>&1 </dev/null &
    echo $! > "${RUN_DIR}/gotrue.pid" )

  PGRST_DB_URI="${DB_URL}" \
  PGRST_DB_SCHEMAS="public" \
  PGRST_DB_ANON_ROLE="anon" \
  PGRST_JWT_SECRET="${JWT_SECRET}" \
  PGRST_SERVER_PORT="${POSTGREST_PORT}" \
  PGRST_DB_USE_LEGACY_GUCS="false" \
  PGRST_LOG_LEVEL="error" \
  nohup "${STACK_BIN}/postgrest" >"${RUN_DIR}/postgrest.log" 2>&1 </dev/null &
  echo $! > "${RUN_DIR}/postgrest.pid"

  GATEWAY_PORT="${GATEWAY_PORT}" \
  GOTRUE_URL="http://127.0.0.1:${GOTRUE_PORT}" \
  POSTGREST_URL="http://127.0.0.1:${POSTGREST_PORT}" \
  nohup node "${ROOT}/scripts/local-gateway.mjs" >"${RUN_DIR}/gateway.log" 2>&1 </dev/null &
  echo $! > "${RUN_DIR}/gateway.pid"

  for _ in $(seq 1 40); do
    if curl -s -o /dev/null "http://127.0.0.1:${GOTRUE_PORT}/settings" \
       && curl -s -o /dev/null "http://127.0.0.1:${POSTGREST_PORT}/" \
       && curl -s -o /dev/null "http://127.0.0.1:${GATEWAY_PORT}/auth/v1/settings"; then
      return 0
    fi
    sleep 0.5
  done
  echo "services did not come up; see ${RUN_DIR}/*.log" >&2
  return 1
}

stop_services() {
  for name in gotrue postgrest gateway; do
    if [ -f "${RUN_DIR}/${name}.pid" ]; then
      kill "$(cat "${RUN_DIR}/${name}.pid")" 2>/dev/null || true
      rm -f "${RUN_DIR}/${name}.pid"
    fi
  done
  # A previous run that died without writing a pid file would otherwise leave a
  # process behind. GoTrue is launched as `./gotrue serve` from its own
  # directory, so it has to be matched by process name rather than by path —
  # matching on the path left four copies running and holding stale connections
  # through a Postgres restart, which surfaced as intermittent 500s.
  pkill -x gotrue 2>/dev/null || true
  pkill -x postgrest 2>/dev/null || true
  pkill -f "local-gateway.mjs" 2>/dev/null || true
  sleep 1
}

case "${1:-up}" in
  up)
    start_cluster
    prepare_db
    migrate_auth
    apply_project_migrations
    stop_services
    start_services
    echo "stack up: gateway :${GATEWAY_PORT}  gotrue :${GOTRUE_PORT}  postgrest :${POSTGREST_PORT}  db ${PGDB}"
    ;;
  down) stop_services; echo "stack down" ;;
  env)
    echo "ORBIT_STACK_URL=http://127.0.0.1:${GATEWAY_PORT}"
    echo "ORBIT_STACK_GOTRUE_URL=http://127.0.0.1:${GOTRUE_PORT}"
    echo "ORBIT_STACK_REST_URL=http://127.0.0.1:${POSTGREST_PORT}"
    echo "ORBIT_STACK_JWT_SECRET=${JWT_SECRET}"
    echo "ORBIT_STACK_DB_URL=${DB_URL}"
    ;;
  *) echo "usage: $0 {up|down|env}" >&2; exit 1 ;;
esac
