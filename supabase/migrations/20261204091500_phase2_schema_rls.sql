-- Phase 2: Core tables, foreign keys, indexes, cascade rules, triggers, and strict RLS

create extension if not exists pgcrypto with schema extensions;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- 1. profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do update
    set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2. projects
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  origin text not null check (char_length(trim(origin)) between 4 and 500),
  normalized_host text not null check (char_length(trim(normalized_host)) between 1 and 255),
  is_guest boolean not null default false,
  guest_token_hash text,
  last_audited_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint projects_owner_or_guest check (
    (user_id is not null) or (is_guest = true and guest_token_hash is not null)
  )
);

create index if not exists projects_user_id_idx on public.projects (user_id);
create index if not exists projects_guest_hash_idx on public.projects (guest_token_hash) where guest_token_hash is not null;
create unique index if not exists projects_user_origin_uniq on public.projects (user_id, origin) where user_id is not null;

drop trigger if exists projects_set_updated_at on public.projects;
create trigger projects_set_updated_at
  before update on public.projects
  for each row execute function public.set_updated_at();

-- 3. audits
create table if not exists public.audits (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  target_url text not null,
  status text not null default 'queued' check (status in ('queued','validating','crawling','analyzing','completed','partial','failed')),
  progress integer not null default 0 check (progress >= 0 and progress <= 100),
  scoring_version text not null default 'ledger-v1.0.0',
  lighthouse_version text not null default 'psi-v5-pending',
  is_guest boolean not null default false,
  guest_token_hash text,
  max_pages integer not null default 25 check (max_pages between 1 and 500),
  pages_discovered integer not null default 0 check (pages_discovered >= 0),
  pages_crawled integer not null default 0 check (pages_crawled >= 0),
  overall_score integer check (overall_score is null or (overall_score >= 0 and overall_score <= 100)),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint audits_owner_or_guest check (
    (user_id is not null) or (is_guest = true and guest_token_hash is not null)
  )
);

create index if not exists audits_project_id_idx on public.audits (project_id);
create index if not exists audits_user_id_idx on public.audits (user_id);
create index if not exists audits_guest_hash_idx on public.audits (guest_token_hash) where guest_token_hash is not null;
create index if not exists audits_status_idx on public.audits (status, created_at desc);

drop trigger if exists audits_set_updated_at on public.audits;
create trigger audits_set_updated_at
  before update on public.audits
  for each row execute function public.set_updated_at();

-- 4. pages
create table if not exists public.pages (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  url text not null,
  path text not null,
  http_status integer,
  crawl_status text not null default 'queued' check (crawl_status in ('queued','crawling','passed','warnings','critical','not_measured','error')),
  title text,
  load_ms integer check (load_ms is null or load_ms >= 0),
  screenshot_path text,
  measured_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists pages_audit_id_idx on public.pages (audit_id);
create index if not exists pages_user_id_idx on public.pages (user_id);

-- 5. links
create table if not exists public.links (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  page_id uuid references public.pages(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  source_url text not null,
  target_url text not null,
  anchor_text text,
  is_external boolean not null default false,
  http_status integer,
  status text not null default 'not_measured' check (status in ('ok','broken','redirect','not_measured')),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists links_audit_id_idx on public.links (audit_id);
create index if not exists links_page_id_idx on public.links (page_id);
create index if not exists links_user_id_idx on public.links (user_id);

-- 6. images
create table if not exists public.images (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  page_id uuid references public.pages(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  src text not null,
  alt_text text,
  has_alt boolean not null default false,
  width integer,
  height integer,
  byte_size integer,
  status text not null default 'not_measured' check (status in ('ok','missing_alt','broken','oversized','not_measured')),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists images_audit_id_idx on public.images (audit_id);
create index if not exists images_page_id_idx on public.images (page_id);
create index if not exists images_user_id_idx on public.images (user_id);

-- 7. findings
create table if not exists public.findings (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  page_id uuid references public.pages(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  rule_id text not null,
  category text not null check (category in ('seo','performance','accessibility','links','images','content')),
  severity text not null check (severity in ('critical','high','medium','low')),
  confidence text not null check (confidence in ('high','medium','low')),
  effort text not null check (effort in ('quick','moderate','substantial')),
  measurement_status text not null default 'measured' check (measurement_status in ('measured','not_measured')),
  page_url text not null,
  selector text not null,
  snippet text not null check (char_length(snippet) <= 500),
  evidence text not null,
  why_it_matters text not null,
  how_to_fix text not null,
  code_patch jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists findings_audit_id_idx on public.findings (audit_id);
create index if not exists findings_page_id_idx on public.findings (page_id);
create index if not exists findings_user_id_idx on public.findings (user_id);
create index if not exists findings_audit_sev_idx on public.findings (audit_id, severity);

-- 8. scores
create table if not exists public.scores (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  category text not null check (category in ('seo','performance','accessibility','links','images','content')),
  weight integer not null check (weight > 0 and weight <= 100),
  status text not null check (status in ('measured','not_measured')),
  score integer check (score is null or (score >= 0 and score <= 100)),
  not_measured_reason text,
  critical_count integer not null default 0,
  high_count integer not null default 0,
  medium_count integer not null default 0,
  low_count integer not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  unique (audit_id, category)
);

create index if not exists scores_user_id_idx on public.scores (user_id);

-- 9. ai_explanations
create table if not exists public.ai_explanations (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  prompt_version text not null,
  input_digest text not null,
  model_id text,
  status text not null check (status in ('completed','not_measured','failed')),
  summary text,
  grouped_fixes jsonb,
  not_measured_reason text,
  created_at timestamptz not null default timezone('utc', now()),
  unique (audit_id, prompt_version, input_digest)
);

create index if not exists ai_explanations_user_id_idx on public.ai_explanations (user_id);

-- 10. reports
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  format text not null check (format in ('pdf','markdown','json')),
  storage_bucket text not null default 'audit-reports',
  storage_path text not null,
  byte_size integer check (byte_size is null or byte_size >= 0),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists reports_audit_id_idx on public.reports (audit_id);
create index if not exists reports_user_id_idx on public.reports (user_id);

-- 11. schedules
create table if not exists public.schedules (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  cadence text not null check (cadence in ('weekly','biweekly','monthly')),
  is_active boolean not null default true,
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists schedules_project_id_idx on public.schedules (project_id);
create index if not exists schedules_user_id_idx on public.schedules (user_id);

drop trigger if exists schedules_set_updated_at on public.schedules;
create trigger schedules_set_updated_at
  before update on public.schedules
  for each row execute function public.set_updated_at();

-- 12. usage_events
create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  guest_token_hash text,
  event_type text not null,
  audit_id uuid references public.audits(id) on delete cascade,
  ip_hash text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists usage_events_user_id_idx on public.usage_events (user_id);
create index if not exists usage_events_audit_id_idx on public.usage_events (audit_id);
create index if not exists usage_events_guest_hash_idx on public.usage_events (guest_token_hash) where guest_token_hash is not null;

-- Enable RLS on all 12 tables and revoke direct anon access
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.audits enable row level security;
alter table public.pages enable row level security;
alter table public.links enable row level security;
alter table public.images enable row level security;
alter table public.findings enable row level security;
alter table public.scores enable row level security;
alter table public.ai_explanations enable row level security;
alter table public.reports enable row level security;
alter table public.schedules enable row level security;
alter table public.usage_events enable row level security;

revoke all on all tables in schema public from anon;
grant select, insert, update, delete on
  public.profiles,
  public.projects,
  public.audits,
  public.pages,
  public.links,
  public.images,
  public.findings,
  public.scores,
  public.ai_explanations,
  public.reports,
  public.schedules,
  public.usage_events
to authenticated;

-- profiles policies (id = auth.uid())
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check ((select auth.uid()) = id);

create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "profiles_delete_own" on public.profiles
  for delete to authenticated
  using ((select auth.uid()) = id);

-- Helper macro equivalent via explicit per-table owner policies:
-- projects
create policy "projects_select_own" on public.projects
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "projects_insert_own" on public.projects
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "projects_update_own" on public.projects
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "projects_delete_own" on public.projects
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- audits
create policy "audits_select_own" on public.audits
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "audits_insert_own" on public.audits
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "audits_update_own" on public.audits
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "audits_delete_own" on public.audits
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- pages
create policy "pages_select_own" on public.pages
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "pages_insert_own" on public.pages
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "pages_update_own" on public.pages
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "pages_delete_own" on public.pages
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- links
create policy "links_select_own" on public.links
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "links_insert_own" on public.links
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "links_update_own" on public.links
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "links_delete_own" on public.links
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- images
create policy "images_select_own" on public.images
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "images_insert_own" on public.images
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "images_update_own" on public.images
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "images_delete_own" on public.images
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- findings
create policy "findings_select_own" on public.findings
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "findings_insert_own" on public.findings
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "findings_update_own" on public.findings
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "findings_delete_own" on public.findings
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- scores
create policy "scores_select_own" on public.scores
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "scores_insert_own" on public.scores
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "scores_update_own" on public.scores
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "scores_delete_own" on public.scores
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ai_explanations
create policy "ai_explanations_select_own" on public.ai_explanations
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "ai_explanations_insert_own" on public.ai_explanations
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "ai_explanations_update_own" on public.ai_explanations
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "ai_explanations_delete_own" on public.ai_explanations
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- reports
create policy "reports_select_own" on public.reports
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "reports_insert_own" on public.reports
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "reports_update_own" on public.reports
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "reports_delete_own" on public.reports
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- schedules
create policy "schedules_select_own" on public.schedules
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "schedules_insert_own" on public.schedules
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "schedules_update_own" on public.schedules
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "schedules_delete_own" on public.schedules
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- usage_events (read own telemetry only; server inserts/claims via privileged client)
create policy "usage_events_select_own" on public.usage_events
  for select to authenticated
  using ((select auth.uid()) = user_id);
