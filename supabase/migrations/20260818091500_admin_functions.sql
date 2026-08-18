-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 1500  Admin surface: API key handling, legal publishing,
--                          login lockout, aggregate views (§3.17, §3.19, §4,
--                          Super Admin flow)
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- API key encryption at rest (§3.17, §7.1)
-- ---------------------------------------------------------------------------
-- The provider secret is encrypted with pgcrypto before it is ever written, and
-- the encryption key lives outside the database (ORBIT_ENCRYPTION_KEY, held as
-- an Edge Function secret). Encrypt is exposed to admins so the key can be
-- added through the dashboard; decrypt is exposed to nobody but the service
-- role, so a compromised admin session still cannot read back a stored secret.
-- ---------------------------------------------------------------------------
create or replace function public.encrypt_api_key(p_plaintext text, p_encryption_key text)
returns text
language sql
volatile
as $$
  select encode(
    extensions.pgp_sym_encrypt(p_plaintext, p_encryption_key, 'cipher-algo=aes256'),
    'base64'
  );
$$;

create or replace function public.decrypt_api_key(p_ciphertext text, p_encryption_key text)
returns text
language sql
volatile
as $$
  select extensions.pgp_sym_decrypt(decode(p_ciphertext, 'base64'), p_encryption_key);
$$;

revoke all on function public.encrypt_api_key(text, text) from public, anon, authenticated;
revoke all on function public.decrypt_api_key(text, text) from public, anon, authenticated;
grant execute on function public.encrypt_api_key(text, text) to service_role;
grant execute on function public.decrypt_api_key(text, text) to service_role;


-- --- add_api_key(): the admin-facing create path ----------------------------
-- Takes the plaintext exactly once, stores the ciphertext plus the last four
-- characters, and returns only the redacted row. The plaintext is never
-- readable again through any client-reachable path.
create or replace function public.add_api_key(
  p_name           text,
  p_provider       text,
  p_plaintext_key  text,
  p_encryption_key text,
  p_status         public.api_key_status default 'standby'
)
returns table (id uuid, name text, provider text, last_four text, status public.api_key_status, created_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if not public.is_admin_session() then
    raise exception 'admin privileges required' using errcode = '42501';
  end if;
  if p_plaintext_key is null or length(p_plaintext_key) < 8 then
    raise exception 'api key looks invalid' using errcode = '22023';
  end if;

  insert into public.admin_api_keys (name, provider, encrypted_key, last_four, status, created_by)
  values (
    p_name, p_provider,
    public.encrypt_api_key(p_plaintext_key, p_encryption_key),
    right(p_plaintext_key, 4),
    p_status,
    auth.uid()
  )
  returning admin_api_keys.id into v_id;

  return query
    select k.id, k.name, k.provider, k.last_four, k.status, k.created_at
    from public.admin_api_keys k where k.id = v_id;
end;
$$;

grant execute on function public.add_api_key(text, text, text, text, public.api_key_status)
  to authenticated, service_role;


-- --- admin_api_keys_public: the only key listing any client ever sees -------
-- The base table has every grant revoked from anon and authenticated, so this
-- view is the sole read path. It is intentionally NOT security_invoker: it runs
-- as its owner (which can read the base table) and does its own authorisation
-- with the is_admin_session() predicate in the WHERE clause. encrypted_key is
-- simply not in the projection, so there is no way to select it.
create or replace view public.admin_api_keys_public as
select
  k.id, k.name, k.provider, k.last_four, k.status,
  k.last_called_at, k.last_call_ms, k.failure_count,
  k.created_by, k.created_at, k.updated_at
from public.admin_api_keys k
where public.is_admin_session();

comment on view public.admin_api_keys_public is
  'Redacted admin_api_keys projection. encrypted_key is absent by construction; admins read this, never the table.';

grant select on public.admin_api_keys_public to authenticated;


-- ---------------------------------------------------------------------------
-- Legal document publishing (§3.19)
-- ---------------------------------------------------------------------------
-- Publishing inserts a new version and demotes every earlier one of that type
-- in a single statement pair inside one transaction, so there is never a moment
-- where two versions are live or none is.
-- ---------------------------------------------------------------------------
create or replace function public.publish_legal_document(
  p_doc_type public.legal_doc_type,
  p_body     text
)
returns public.legal_documents
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_version integer;
  v_row     public.legal_documents;
begin
  if not public.is_admin_session() then
    raise exception 'admin privileges required' using errcode = '42501';
  end if;
  if p_body is null or length(btrim(p_body)) = 0 then
    raise exception 'document body cannot be empty' using errcode = '22023';
  end if;

  -- Archive first: the partial unique index allows only one published row per
  -- doc_type, so the demotion has to happen before the insert.
  update public.legal_documents
    set is_published = false
    where doc_type = p_doc_type and is_published;

  select coalesce(max(version), 0) + 1 into v_version
  from public.legal_documents where doc_type = p_doc_type;

  insert into public.legal_documents
    (doc_type, version, body, is_published, published_at, published_by)
  values
    (p_doc_type, v_version, p_body, true, now(), auth.uid())
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.publish_legal_document(public.legal_doc_type, text)
  to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- Admin login lockout (§4)
-- ---------------------------------------------------------------------------
-- Five failed attempts inside the window lock the email out for 15 minutes,
-- which is what produces the handoff's "one attempt left before a 15-minute
-- lockout" copy at four failures.
--
-- These run as SECURITY DEFINER and are callable by anon, because they have to
-- work before a session exists. Two properties matter for safety:
--   * they answer only about the email passed in, and answer identically
--     whether or not that account exists — no enumeration oracle;
--   * the counter lives in the database, so clearing browser state or calling
--     PostgREST directly does not reset it.
--
-- This gates password attempts. The actual security boundary for admin access
-- is the aal2 requirement in is_admin_session(): even an attacker who guesses
-- the password cannot read a single admin row without the TOTP factor.
-- ---------------------------------------------------------------------------
create or replace function public.admin_login_status(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_max_attempts constant integer  := 5;
  v_window       constant interval := interval '15 minutes';
  v_failures     integer;
  v_last_failure timestamptz;
begin
  select count(*), max(created_at)
    into v_failures, v_last_failure
  from public.admin_login_attempts
  where lower(email) = lower(btrim(p_email))
    and not succeeded
    and created_at > now() - v_window;

  return jsonb_build_object(
    'locked',             v_failures >= v_max_attempts,
    'attempts_remaining', greatest(v_max_attempts - v_failures, 0),
    'locked_until',       case when v_failures >= v_max_attempts
                               then v_last_failure + v_window else null end
  );
end;
$$;

create or replace function public.record_admin_login_failure(p_email text, p_stage text default 'password')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_stage not in ('password', 'mfa') then
    raise exception 'invalid stage' using errcode = '22023';
  end if;

  insert into public.admin_login_attempts (email, succeeded, failure_stage)
  values (btrim(p_email), false, p_stage);

  return public.admin_login_status(p_email);
end;
$$;

create or replace function public.clear_admin_login_failures(p_email text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.admin_login_attempts (email, succeeded)
  values (btrim(p_email), true);

  delete from public.admin_login_attempts
  where lower(email) = lower(btrim(p_email)) and not succeeded;
end;
$$;

grant execute on function public.admin_login_status(text)                to anon, authenticated, service_role;
grant execute on function public.record_admin_login_failure(text, text)  to anon, authenticated, service_role;
-- Clearing the ledger is a post-success action, so it requires a real session.
grant execute on function public.clear_admin_login_failures(text)        to authenticated, service_role;
