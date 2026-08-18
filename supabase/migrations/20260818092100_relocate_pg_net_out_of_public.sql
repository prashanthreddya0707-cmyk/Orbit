-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 2100  Keep pg_net out of the public schema.
-- ---------------------------------------------------------------------------
-- pg_net is not relocatable with ALTER EXTENSION ... SET SCHEMA, so an install
-- that landed in public has to be recreated. Migration 1900 now creates it in
-- `extensions` directly; this migration repairs a database that already ran the
-- earlier version. Its functions live in the `net` schema either way, so
-- net.http_post() references are unaffected.
--
-- Kept as a separate migration rather than folded into 1900 so that databases
-- already provisioned from the earlier version converge on replay.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_extension e
    join pg_namespace n on n.oid = e.extnamespace
    where e.extname = 'pg_net' and n.nspname = 'public'
  ) then
    drop extension pg_net cascade;
    create extension pg_net with schema extensions;
  end if;
end $$;
