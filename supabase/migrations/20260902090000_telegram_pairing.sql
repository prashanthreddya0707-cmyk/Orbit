-- ---------------------------------------------------------------------------
-- Orbit — Telegram account pairing
-- ---------------------------------------------------------------------------
-- THE GAP THIS CLOSES. Every Telegram command already works against the same
-- tables the app writes to — but nothing could ever create the
-- `telegram_links` row that connects a Telegram account to an Orbit one. The
-- webhook answered an unrecognised sender with "follow the connect
-- instructions in the app", and the app's Telegram screen said "the bot
-- completes the connection". Neither side had the other half, so in practice
-- no student could ever use the bot at all.
--
-- WHY PAIRING HAS TO BE SERVER-SIDE. Phase 2 had the browser write the link
-- row directly. That is unsafe: `telegram_user_id` is just a string the client
-- would choose, so anyone could claim (or squat) somebody else's Telegram id,
-- and the victim's `/done` and `/wellness` commands would then act on the
-- squatter's account. The only party that knows a Telegram id is genuinely
-- yours is Telegram itself, and it says so by delivering a message from that
-- id to our webhook. So the link row is created exactly once, inside
-- `redeem_telegram_pairing_code()`, from the webhook's service-role context —
-- and the client's INSERT path onto `telegram_links` is revoked below.
--
-- THE SHAPE. The app asks for a short-lived code, the student sends it to the
-- bot (by hand, or via a t.me deep link that types it for them), and the
-- webhook redeems it. The code proves "the human holding this Telegram
-- account is signed in to that Orbit account", which is exactly the claim the
-- link row makes.
-- ---------------------------------------------------------------------------

-- --- The codes themselves ---------------------------------------------------
create table if not exists public.telegram_pairing_codes (
  code        text primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  consumed_at timestamptz,
  -- Which Telegram account redeemed it, kept for support ("I paired the wrong
  -- account") rather than for any lookup the flow itself performs.
  consumed_by_telegram_user_id text,

  constraint telegram_pairing_codes_code_shape check (code ~ '^[A-Z0-9]{8}$')
);

comment on table public.telegram_pairing_codes is
  'Short-lived one-time codes that prove a Telegram account belongs to an Orbit user. Issued to the browser, redeemed by the telegram-webhook Edge Function.';

create index if not exists telegram_pairing_codes_user_idx
  on public.telegram_pairing_codes (user_id);
-- The sweep in issue_telegram_pairing_code() looks up live codes by user.
create index if not exists telegram_pairing_codes_live_idx
  on public.telegram_pairing_codes (user_id, expires_at) where consumed_at is null;

alter table public.telegram_pairing_codes enable row level security;

-- No client role touches this table directly, in either direction: the code is
-- handed back by the issuing RPC's return value, and redeemed by another RPC.
-- Leaving a SELECT policy off means a stolen anon key still cannot enumerate
-- live codes.
revoke all on public.telegram_pairing_codes from anon, authenticated;
grant all on public.telegram_pairing_codes to service_role;


-- ---------------------------------------------------------------------------
-- issue_telegram_pairing_code() — called by the signed-in student's browser.
-- ---------------------------------------------------------------------------
-- Returns the same live code when one is already outstanding rather than
-- minting a new one per render: the screen polls, and a code that changed
-- underneath the student while they were typing it into Telegram would fail
-- for no reason they could see.
--
-- Depends on auth.uid() deliberately, and fails closed without it. This is a
-- browser-only entry point — a service-role caller has no business issuing a
-- pairing code for someone, and `tests/integration/service-role-audit.test.ts`
-- holds that line.
-- ---------------------------------------------------------------------------
create or replace function public.issue_telegram_pairing_code()
returns table (code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_uid     uuid := auth.uid();
  v_ttl     constant interval := interval '15 minutes';
  -- No 0/O/1/I/L: these are read off a screen and retyped into a phone.
  v_alpha   constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code    text;
  v_live    public.telegram_pairing_codes;
  i         integer;
begin
  if v_uid is null then
    raise exception 'a signed-in session is required to issue a pairing code'
      using errcode = '42501';
  end if;

  if public.is_blocked_uid(v_uid) then
    raise exception 'this account cannot connect Telegram' using errcode = '42501';
  end if;

  if exists (select 1 from public.telegram_links l where l.user_id = v_uid) then
    raise exception 'this account is already connected to Telegram' using errcode = '23505';
  end if;

  select * into v_live
  from public.telegram_pairing_codes c
  where c.user_id = v_uid and c.consumed_at is null and c.expires_at > now()
  order by c.created_at desc
  limit 1;

  if found then
    code := v_live.code;
    expires_at := v_live.expires_at;
    return next;
    return;
  end if;

  -- Anything older is dead weight; a student only ever has one live code.
  delete from public.telegram_pairing_codes c
   where c.user_id = v_uid and c.consumed_at is null;

  -- Retry on the (vanishingly unlikely) primary-key collision rather than
  -- letting a duplicate code surface as an opaque error.
  for i in 1..5 loop
    v_code := '';
    for _ in 1..8 loop
      v_code := v_code || substr(v_alpha, 1 + floor(random() * length(v_alpha))::int, 1);
    end loop;

    begin
      insert into public.telegram_pairing_codes (code, user_id, expires_at)
      values (v_code, v_uid, now() + v_ttl);

      code := v_code;
      expires_at := now() + v_ttl;
      return next;
      return;
    exception when unique_violation then
      -- try again
    end;
  end loop;

  raise exception 'could not allocate a pairing code, please try again' using errcode = '55000';
end;
$$;

comment on function public.issue_telegram_pairing_code() is
  'Issues (or returns the outstanding) short-lived Telegram pairing code for the signed-in student.';


-- ---------------------------------------------------------------------------
-- redeem_telegram_pairing_code() — called by the telegram-webhook function.
-- ---------------------------------------------------------------------------
-- The whole redemption is one function, not several webhook round trips, so
-- that "this code is used exactly once" is enforced by a row lock rather than
-- by the Edge Function's own sequencing. Two Telegram messages carrying the
-- same code a millisecond apart cannot both win.
--
-- Returns a status rather than raising, because every outcome here is a
-- sentence the bot needs to say back to a person; an exception would collapse
-- them all into one unhelpful failure.
-- ---------------------------------------------------------------------------
create or replace function public.redeem_telegram_pairing_code(
  p_code             text,
  p_telegram_user_id text,
  p_telegram_username text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code   text := upper(regexp_replace(coalesce(p_code, ''), '[^a-zA-Z0-9]', '', 'g'));
  v_row    public.telegram_pairing_codes;
  v_name   text;
  v_blocked boolean;
begin
  if not public.is_service_role() then
    raise exception 'only the Telegram webhook may redeem a pairing code'
      using errcode = '42501';
  end if;

  if p_telegram_user_id is null or btrim(p_telegram_user_id) = '' then
    raise exception 'a telegram user id is required' using errcode = '22023';
  end if;

  -- Someone else's Telegram account already holds this Orbit account's slot,
  -- or vice versa. Checked before the code is consumed so a valid code is not
  -- burned by an attempt that could never have succeeded.
  if exists (
    select 1 from public.telegram_links l
     where l.telegram_user_id = p_telegram_user_id
  ) then
    return jsonb_build_object('status', 'telegram_already_linked');
  end if;

  select * into v_row
  from public.telegram_pairing_codes c
  where c.code = v_code
  for update;

  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_row.consumed_at is not null then
    return jsonb_build_object('status', 'already_used');
  end if;
  if v_row.expires_at <= now() then
    return jsonb_build_object('status', 'expired');
  end if;

  select p.full_name, p.is_blocked into v_name, v_blocked
  from public.profiles p where p.id = v_row.user_id;

  if v_blocked then
    return jsonb_build_object('status', 'blocked');
  end if;

  if exists (select 1 from public.telegram_links l where l.user_id = v_row.user_id) then
    return jsonb_build_object('status', 'account_already_linked');
  end if;

  insert into public.telegram_links (user_id, telegram_user_id, telegram_username)
  values (v_row.user_id, p_telegram_user_id, nullif(btrim(coalesce(p_telegram_username, '')), ''));

  update public.telegram_pairing_codes
     set consumed_at = now(),
         consumed_by_telegram_user_id = p_telegram_user_id
   where code = v_row.code;

  insert into public.activity_events (event_type, user_id, summary, detail)
  values ('telegram_command', v_row.user_id, 'Connected Telegram', 'pairing code redeemed');

  return jsonb_build_object('status', 'linked', 'full_name', v_name, 'user_id', v_row.user_id);
end;
$$;

comment on function public.redeem_telegram_pairing_code(text, text, text) is
  'Service-role only. Consumes a pairing code under a row lock and creates the telegram_links row. Returns a status the bot turns into a reply.';


-- --- Grants -----------------------------------------------------------------
revoke all on function public.issue_telegram_pairing_code() from public, anon;
grant execute on function public.issue_telegram_pairing_code() to authenticated, service_role;

revoke all on function public.redeem_telegram_pairing_code(text, text, text) from public, anon, authenticated;
grant execute on function public.redeem_telegram_pairing_code(text, text, text) to service_role;


-- ---------------------------------------------------------------------------
-- Close the client's write path onto telegram_links.
-- ---------------------------------------------------------------------------
-- Phase 1 generated the standard owner-scoped four policies for this table.
-- SELECT and DELETE are right — a student should see their connection and be
-- able to disconnect it. INSERT and UPDATE are not: with them, the browser can
-- assert "this Telegram id is mine", which is the exact claim only Telegram
-- can make. Pairing now creates the row, so nothing legitimate needs them.
-- ---------------------------------------------------------------------------
drop policy if exists telegram_links_insert_own on public.telegram_links;
drop policy if exists telegram_links_update_own on public.telegram_links;
revoke insert, update on public.telegram_links from authenticated;
