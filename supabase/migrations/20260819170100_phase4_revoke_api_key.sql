-- ---------------------------------------------------------------------------
-- Orbit — Phase 4 :: defect 2
-- An admin could not revoke an API key.
-- ---------------------------------------------------------------------------
-- THE BUG. Phase 1 ran `revoke all on public.admin_api_keys from anon,
-- authenticated` so `encrypted_key` is unreachable from any client — correct —
-- but shipped `add_api_key()` with no matching revoke. The admin screen offered
-- a Remove action with nothing behind it, and Phase 3 made it report the gap
-- rather than half-work.
--
-- Why this shape and not the alternatives:
--   * widening the table grant would expose the ciphertext column;
--   * doing the UPDATE from a server route with the service-role key would
--     bypass the database's own authorization;
--   * a SECURITY DEFINER RPC gated on `is_admin_session()` mirrors exactly how
--     `add_api_key()` already works. That is this.
--
-- REVIEWED AGAINST THE DEPLOYED SCHEMA (Phase 4 §1.2 — do not apply blind).
-- Phase 3's draft was checked column by column and adjusted in two places:
--
--   1. The draft set `updated_at = now()` by hand. `admin_api_keys` carries an
--      `admin_api_keys_set_updated_at` trigger that already does this, so the
--      manual assignment is dropped — the trigger stays the single owner of
--      that column, as it is for every other table.
--   2. The draft returned `updated_at`; kept, since the caller wants to show
--      when the key was revoked, and the trigger fills it before RETURNING.
--
-- Everything else checked out: all six returned columns exist with the declared
-- types, and 'revoked' is a real `api_key_status` value.
--
-- `add_api_key()` writes no activity event, so this does not either — the two
-- halves of the same admin action should not disagree about being audited.
--
-- `#variable_conflict use_column` is deliberate. The OUT parameters declared by
-- `returns table (id, name, ...)` shadow the table's own columns inside the
-- body, which is the exact class of bug Phase 1 hit in `process_parent_alerts`.
-- ---------------------------------------------------------------------------

create or replace function public.revoke_api_key(p_id uuid)
returns table (
  id         uuid,
  name       text,
  provider   text,
  last_four  text,
  status     public.api_key_status,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  if not public.is_admin_session() then
    raise exception 'admin privileges required' using errcode = '42501';
  end if;

  -- No row for an unknown id is a no-op returning nothing, not an error: the
  -- caller asked for a key to be revoked and it is not there to revoke.
  return query
    update public.admin_api_keys k
       set status = 'revoked'
     where k.id = p_id
    returning k.id, k.name, k.provider, k.last_four, k.status, k.updated_at;
end;
$$;

comment on function public.revoke_api_key(uuid) is
  'Marks one admin_api_keys row revoked and returns the redacted row. Admin-only via is_admin_session() (aal2). Revokes rather than deletes: the call history and failure count are the audit trail.';

-- Same grant discipline as every other admin function, including the explicit
-- anon revoke — the hosted project carries a pg_default_acl that grants EXECUTE
-- on new public functions to anon, and that survives a PUBLIC revoke.
revoke all on function public.revoke_api_key(uuid) from public;
revoke all on function public.revoke_api_key(uuid) from anon;
grant execute on function public.revoke_api_key(uuid) to authenticated, service_role;
