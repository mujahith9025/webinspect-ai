-- Phase 6: Finding status workflow (open / fixed / ignored), single-finding verification, and reviewer comments

alter table public.findings
  add column if not exists status text not null default 'open' check (status in ('open','fixed','ignored')),
  add column if not exists status_reason text,
  add column if not exists status_updated_at timestamptz,
  add column if not exists verified_at timestamptz,
  add column if not exists verify_outcome text check (verify_outcome is null or verify_outcome in ('passed','still_failing','not_measured','error')),
  add column if not exists verify_detail text,
  add column if not exists comment_count integer not null default 0;

create index if not exists findings_audit_status_idx
  on public.findings (audit_id, status);

create table if not exists public.finding_comments (
  id uuid primary key default gen_random_uuid(),
  finding_id uuid not null references public.findings(id) on delete cascade,
  audit_id uuid not null references public.audits(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  guest_token_hash text,
  author_label text not null default 'Reviewer',
  body text not null check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default timezone('utc', now()),
  constraint finding_comments_owner_or_guest check (
    (user_id is not null) or (guest_token_hash is not null)
  )
);

create index if not exists finding_comments_finding_created_idx
  on public.finding_comments (finding_id, created_at asc);

create index if not exists finding_comments_audit_idx
  on public.finding_comments (audit_id);

create index if not exists finding_comments_user_id_idx
  on public.finding_comments (user_id);

create index if not exists finding_comments_guest_hash_idx
  on public.finding_comments (guest_token_hash)
  where guest_token_hash is not null;

alter table public.finding_comments enable row level security;

create policy "finding_comments_select_own" on public.finding_comments
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "finding_comments_insert_own" on public.finding_comments
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "finding_comments_update_own" on public.finding_comments
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "finding_comments_delete_own" on public.finding_comments
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Grant Realtime for collaborative finding status & comment updates
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.finding_comments;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
