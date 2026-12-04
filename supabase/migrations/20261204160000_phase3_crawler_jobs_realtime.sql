-- Phase 3: Crawler metadata, idempotent unique keys, durable audit_jobs & audit_logs, and Supabase Realtime

-- 1. Align audits status lifecycle & add crawl metadata
update public.audits set status = 'queued' where status = 'validating';
update public.audits set status = 'done' where status = 'completed';

alter table public.audits drop constraint if exists audits_status_check;
alter table public.audits
  add constraint audits_status_check
  check (status in ('queued','crawling','analyzing','scoring','done','partial','failed','cancelled'));

alter table public.audits
  add column if not exists max_depth integer not null default 5 check (max_depth between 1 and 10),
  add column if not exists pages_blocked integer not null default 0 check (pages_blocked >= 0),
  add column if not exists error_code text,
  add column if not exists blocked_reason text,
  add column if not exists cancel_requested_at timestamptz;

-- 2. Extend pages with extracted metadata
alter table public.pages
  add column if not exists final_url text,
  add column if not exists depth integer not null default 0 check (depth >= 0),
  add column if not exists render_mode text not null default 'static' check (render_mode in ('static','browser')),
  add column if not exists redirect_chain jsonb not null default '[]'::jsonb,
  add column if not exists response_headers jsonb not null default '{}'::jsonb,
  add column if not exists meta_description text,
  add column if not exists meta_tags jsonb not null default '{}'::jsonb,
  add column if not exists canonical_url text,
  add column if not exists robots_meta text,
  add column if not exists x_robots_tag text,
  add column if not exists headings jsonb not null default '[]'::jsonb,
  add column if not exists structured_data jsonb not null default '[]'::jsonb,
  add column if not exists visible_text text,
  add column if not exists word_count integer not null default 0 check (word_count >= 0),
  add column if not exists language text,
  add column if not exists viewport text,
  add column if not exists byte_size integer check (byte_size is null or byte_size >= 0),
  add column if not exists error_reason text;

-- 3. Extend links & images and enforce idempotency keys (no duplicates on resume)
alter table public.links
  add column if not exists rel text[] not null default '{}'::text[],
  add column if not exists nofollow boolean not null default false;

alter table public.images
  add column if not exists loading text;

delete from public.pages a
using public.pages b
where a.ctid < b.ctid
  and a.audit_id = b.audit_id
  and a.url = b.url;

delete from public.links a
using public.links b
where a.ctid < b.ctid
  and a.audit_id = b.audit_id
  and a.source_url = b.source_url
  and a.target_url = b.target_url;

delete from public.images a
using public.images b
where a.ctid < b.ctid
  and a.audit_id = b.audit_id
  and a.page_id is not distinct from b.page_id
  and a.src = b.src;

create unique index if not exists pages_audit_url_uniq
  on public.pages (audit_id, url);

create unique index if not exists links_audit_source_target_uniq
  on public.links (audit_id, source_url, target_url);

create unique index if not exists images_audit_page_src_uniq
  on public.images (audit_id, page_id, src) nulls not distinct;

-- 4. Durable crawl job table with lease + backoff + frontier checkpoint
create table if not exists public.audit_jobs (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null unique references public.audits(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  guest_token_hash text,
  status text not null default 'queued'
    check (status in ('queued','crawling','analyzing','scoring','done','partial','failed','cancelled')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  next_retry_at timestamptz,
  lease_owner text,
  lease_until timestamptz,
  last_error_code text,
  last_error_message text,
  checkpoint jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint audit_jobs_owner_or_guest check (
    (user_id is not null) or (guest_token_hash is not null)
  )
);

create index if not exists audit_jobs_user_id_idx on public.audit_jobs (user_id);
create index if not exists audit_jobs_guest_hash_idx
  on public.audit_jobs (guest_token_hash) where guest_token_hash is not null;
create index if not exists audit_jobs_lease_idx
  on public.audit_jobs (status, lease_until, next_retry_at);

drop trigger if exists audit_jobs_set_updated_at on public.audit_jobs;
create trigger audit_jobs_set_updated_at
  before update on public.audit_jobs
  for each row execute function public.set_updated_at();

-- 5. Monospace activity log table for live Realtime inspection stream
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  guest_token_hash text,
  level text not null default 'info' check (level in ('info','warn','error')),
  stage text not null,
  message text not null,
  url text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists audit_logs_audit_created_idx
  on public.audit_logs (audit_id, created_at desc);
create index if not exists audit_logs_user_id_idx on public.audit_logs (user_id);
create index if not exists audit_logs_guest_hash_idx
  on public.audit_logs (guest_token_hash) where guest_token_hash is not null;

-- 6. Strict RLS on audit_jobs and audit_logs
alter table public.audit_jobs enable row level security;
alter table public.audit_logs enable row level security;

revoke all on public.audit_jobs, public.audit_logs from anon;
grant select, insert, update, delete on public.audit_jobs, public.audit_logs to authenticated;

create policy "audit_jobs_select_own" on public.audit_jobs
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "audit_jobs_insert_own" on public.audit_jobs
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "audit_jobs_update_own" on public.audit_jobs
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "audit_jobs_delete_own" on public.audit_jobs
  for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "audit_logs_select_own" on public.audit_logs
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "audit_logs_insert_own" on public.audit_logs
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "audit_logs_update_own" on public.audit_logs
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "audit_logs_delete_own" on public.audit_logs
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 7. Enable Supabase Realtime publication for live PageField & mono activity log
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.audits;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.pages;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.audit_logs;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
