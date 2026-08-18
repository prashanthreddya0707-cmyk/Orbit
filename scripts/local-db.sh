#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Local Postgres harness for the Orbit backend test suite.
#
# Spins up a throwaway PostgreSQL cluster, installs the Supabase compatibility
# shim (scripts/supabase-shim.sql), and applies supabase/migrations/*.sql in
# filename order — the same files, in the same order, that ship to the hosted
# project. That is what makes `npm test` a real check of the migrations rather
# than a check of a hand-written copy of them.
#
#   ./scripts/local-db.sh up      start cluster, create db, apply everything
#   ./scripts/local-db.sh reset   drop and rebuild the database
#   ./scripts/local-db.sh seed    apply supabase/seed.sql
#   ./scripts/local-db.sh down    stop the cluster
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PGDATA="${PGDATA:-${TMPDIR:-/tmp}/orbit-pgdata}"
PGPORT="${PGPORT:-55432}"
PGDB="${PGDB:-orbit_test}"
PSQL="psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p ${PGPORT} -U postgres --quiet"

start_cluster() {
  if "${PGBIN}/pg_isready" -h 127.0.0.1 -p "${PGPORT}" >/dev/null 2>&1; then
    echo "postgres already running on ${PGPORT}"
    return
  fi
  if [ ! -s "${PGDATA}/PG_VERSION" ]; then
    mkdir -p "${PGDATA}"
    chown postgres:postgres "${PGDATA}" 2>/dev/null || true
    chmod 700 "${PGDATA}"
    su postgres -c "${PGBIN}/initdb -D ${PGDATA} -U postgres --auth=trust -E UTF8" >/dev/null
  fi
  su postgres -c "${PGBIN}/pg_ctl -D ${PGDATA} -o '-p ${PGPORT} -k /tmp' -l ${PGDATA}/server.log start" >/dev/null
  for _ in $(seq 1 30); do
    "${PGBIN}/pg_isready" -h 127.0.0.1 -p "${PGPORT}" >/dev/null 2>&1 && break
    sleep 1
  done
}

build_db() {
  ${PSQL} -d postgres -c "drop database if exists ${PGDB} with (force);" >/dev/null
  ${PSQL} -d postgres -c "create database ${PGDB};" >/dev/null
  ${PSQL} -d "${PGDB}" -f "${ROOT}/scripts/supabase-shim.sql" >/dev/null
  for f in "${ROOT}"/supabase/migrations/*.sql; do
    echo "  applying $(basename "$f")"
    ${PSQL} -d "${PGDB}" -f "$f" >/dev/null
  done
  echo "database ${PGDB} ready on port ${PGPORT}"
}

case "${1:-up}" in
  up)    start_cluster; build_db ;;
  reset) start_cluster; build_db ;;
  seed)
    # Local-only default. A hosted environment must pass its own.
    DEV_PW="${ORBIT_DEV_PASSWORD:-orbit-local-dev-password}"
    ${PSQL} -d "${PGDB}" -v seed_dev=1 -v dev_password="${DEV_PW}" -f "${ROOT}/supabase/seed.sql"
    ;;
  down)  su postgres -c "${PGBIN}/pg_ctl -D ${PGDATA} stop" || true ;;
  *)     echo "usage: $0 {up|reset|seed|down}" >&2; exit 2 ;;
esac
