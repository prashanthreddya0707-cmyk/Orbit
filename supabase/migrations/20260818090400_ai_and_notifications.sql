-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 0400  ai_reviews (§3.9), ai_chat_messages (§3.10),
--                          notifications (§3.11)
-- ---------------------------------------------------------------------------

-- --- §3.9 ai_reviews --------------------------------------------------------
create table if not exists public.ai_reviews (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  kind         public.ai_review_kind not null,
  period_start date not null,
  period_end   date not null,
  content      text not null check (length(btrim(content)) > 0),
  generated_at timestamptz not null default now(),
  created_at   timestamptz not null default now(),

  constraint ai_reviews_period_ordered check (period_end >= period_start),
  -- A daily review covers exactly one day.
  constraint ai_reviews_daily_is_single_day
    check (kind <> 'daily' or period_end = period_start),
  -- One review per user per period; regeneration is an upsert, not a duplicate.
  constraint ai_reviews_user_kind_period_unique unique (user_id, kind, period_start)
);

create index if not exists ai_reviews_user_generated_idx
  on public.ai_reviews (user_id, generated_at desc);


-- --- §3.10 ai_chat_messages -------------------------------------------------
-- The "Buddy" Q&A thread hanging off a review.
create table if not exists public.ai_chat_messages (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  review_id  uuid references public.ai_reviews (id) on delete cascade,
  role       public.chat_role not null,
  content    text not null check (length(btrim(content)) > 0),
  created_at timestamptz not null default now()
);

create index if not exists ai_chat_messages_thread_idx
  on public.ai_chat_messages (user_id, review_id, created_at);


-- --- §3.11 notifications ----------------------------------------------------
create table if not exists public.notifications (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references public.profiles (id) on delete cascade,
  type                public.notification_type not null,
  title               text not null check (length(btrim(title)) > 0),
  body                text not null check (length(btrim(body))  > 0),
  -- Polymorphic pointer back to whatever triggered this notification. No hard
  -- FK is possible because the target table varies by type; the pair is
  -- validated server-side by the constraint below plus notify_once().
  related_entity_type text,
  related_entity_id   uuid,
  -- Only meaningful for parent_escalation rows.
  escalation_status   public.escalation_status,
  read                boolean not null default false,
  created_at          timestamptz not null default now(),

  constraint notifications_related_pair_complete
    check ((related_entity_type is null     and related_entity_id is null)
        or (related_entity_type is not null and related_entity_id is not null)),
  constraint notifications_related_type_known
    check (related_entity_type is null
           or related_entity_type in ('task', 'routine', 'routine_instance',
                                      'goal', 'parent_alert', 'wellness_entry')),
  constraint notifications_escalation_status_scope
    check (escalation_status is null or type = 'parent_escalation')
);

comment on column public.notifications.related_entity_type is
  'Polymorphic pointer type. No FK is possible (target table varies); the allowed values are constrained instead.';

create index if not exists notifications_user_inbox_idx
  on public.notifications (user_id, read, created_at desc);
-- Lets notify_once() de-duplicate cheaply.
create index if not exists notifications_dedupe_idx
  on public.notifications (user_id, type, related_entity_id, created_at desc);
