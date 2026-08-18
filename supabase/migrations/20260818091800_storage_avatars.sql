-- ---------------------------------------------------------------------------
-- Orbit — Phase 1 :: 1800  Storage: the avatars bucket (§8)
-- ---------------------------------------------------------------------------
-- One bucket, and only one. Wellness icons, the mascot and design-system assets
-- are bundled with the app; they are not user uploads and have no business
-- being served out of object storage.
--
-- Path convention: <auth.uid()>/<filename>. Every write policy pins the first
-- path segment to the caller's own id, which is what stops one student from
-- writing into (or deleting out of) another student's folder.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,                                   -- profile photos are shown in the UI
  5242880,                                -- 5 MB
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do update set
  public             = excluded.public,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;


-- --- Read: public ------------------------------------------------------------
drop policy if exists "avatars_public_read" on storage.objects;
create policy "avatars_public_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'avatars');

-- --- Write: owner's own folder only, and not while blocked -------------------
drop policy if exists "avatars_insert_own_folder" on storage.objects;
create policy "avatars_insert_own_folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_blocked_uid(auth.uid())
  );

drop policy if exists "avatars_update_own_folder" on storage.objects;
create policy "avatars_update_own_folder" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_blocked_uid(auth.uid())
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_delete_own_folder" on storage.objects;
create policy "avatars_delete_own_folder" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_blocked_uid(auth.uid())
  );
