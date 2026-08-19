#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# LOCAL TEST HARNESS ONLY — runs the deployed Edge Function sources locally.
# ---------------------------------------------------------------------------
# Phase 3 §6.5 asks for each of the six functions to be invoked for real. The
# hosted project is unreachable from this build environment (egress policy 403s
# its host), so this runs the *same source files* under Deno against the local
# stack instead.
#
# One difference, stated plainly because it matters when reading the results:
# jsr.io and deno.land are also blocked here, so the import map redirects
# `jsr:@supabase/supabase-js@2` and the pinned `deno.land/x/zod` to the
# equivalent npm packages already in node_modules. The function source is
# byte-for-byte what is deployed; the library *copies* come from npm rather than
# from JSR. Same libraries, same major versions, different registry.
#
#   ./scripts/local-functions.sh <name> <port>
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STACK_BIN="${STACK_BIN:-/tmp/claude-0/-home-user-Orbit/9005155c-772f-5fba-bfc4-1ba94010021b/scratchpad/stack}"
NAME="${1:?function name required}"
PORT="${2:?port required}"

export DENO_DIR="${STACK_BIN}/deno-cache"
export SUPABASE_URL="${ORBIT_STACK_URL:-http://127.0.0.1:54321}"
export SUPABASE_SERVICE_ROLE_KEY="${ORBIT_STACK_SERVICE_KEY:?service key required}"
export SUPABASE_ANON_KEY="${ORBIT_STACK_ANON_KEY:-$SUPABASE_SERVICE_ROLE_KEY}"

exec "${STACK_BIN}/deno" run \
  --allow-net --allow-env --allow-read \
  --import-map="${STACK_BIN}/import_map.json" \
  --no-check \
  "${ROOT}/supabase/functions/${NAME}/index.ts" &
