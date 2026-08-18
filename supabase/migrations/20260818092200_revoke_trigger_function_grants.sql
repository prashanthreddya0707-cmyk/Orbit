-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 2200  Revoke the default PUBLIC grant on trigger functions
-- ---------------------------------------------------------------------------
-- An earlier revision of migration 2000 skipped functions returning `trigger`,
-- leaving them with PostgreSQL's default EXECUTE-to-PUBLIC grant. Migration 2000
-- now covers them, and this migration brings databases provisioned from the
-- earlier revision to the same state.
--
-- PostgreSQL checks EXECUTE on a trigger function when the trigger is created,
-- not each time it fires, so removing the grant does not stop any trigger from
-- running (verified end to end against a live database) — it only removes them
-- as reachable RPC endpoints.
-- ---------------------------------------------------------------------------
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prorettype = 'trigger'::regtype
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
