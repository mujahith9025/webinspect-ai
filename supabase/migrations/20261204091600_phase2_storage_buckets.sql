-- Phase 2: Private Supabase Storage buckets for screenshots and reports with user-scoped RLS

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'audit-screenshots',
    'audit-screenshots',
    false,
    2097152,
    array['image/webp', 'image/png', 'image/jpeg']
  ),
  (
    'audit-reports',
    'audit-reports',
    false,
    10485760,
    array['application/pdf', 'application/json', 'text/markdown', 'text/plain']
  )
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Storage objects require SELECT + INSERT + UPDATE for upsert parity (supabase skill checklist)
create policy "audit_storage_select_own"
on storage.objects
for select
to authenticated
using (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "audit_storage_insert_own"
on storage.objects
for insert
to authenticated
with check (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "audit_storage_update_own"
on storage.objects
for update
to authenticated
using (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and (storage.foldername(name))[1] = (select auth.uid()::text)
)
with check (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "audit_storage_delete_own"
on storage.objects
for delete
to authenticated
using (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);
