-- PHASE 11: GITHUB INTEGRATION, REPO MAPPINGS, ISSUE LINKS, WEBHOOK EVENTS & RLS

do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.findings'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%open%'
      and pg_get_constraintdef(oid) ilike '%ignored%'
  loop
    execute format('alter table public.findings drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.findings
  add constraint findings_status_check
  check (status in ('open', 'fixed', 'ignored', 'awaiting_verification'));

create table if not exists public.integrations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('github')),
  account_login text not null,
  account_id text,
  installation_id text,
  auth_mode text not null default 'oauth' check (auth_mode in ('oauth', 'app', 'connector')),
  scopes text[] not null default array[]::text[],
  encrypted_access_token text,
  encrypted_refresh_token text,
  webhook_secret_encrypted text,
  status text not null default 'connected' check (status in ('connected', 'revoked', 'error')),
  last_error text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists integrations_user_provider_unique_idx
  on public.integrations (user_id, provider);

drop trigger if exists integrations_set_updated_at on public.integrations;
create trigger integrations_set_updated_at
  before update on public.integrations
  for each row execute function public.set_updated_at();

create table if not exists public.repo_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  integration_id uuid not null references public.integrations(id) on delete cascade,
  repo_owner text not null,
  repo_name text not null,
  full_name text not null,
  is_private boolean not null default false,
  default_labels text[] not null default array['webinspect-ai']::text[],
  warn_public_confirmed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists repo_links_project_unique_idx
  on public.repo_links (project_id);

create index if not exists repo_links_user_full_name_idx
  on public.repo_links (user_id, full_name);

drop trigger if exists repo_links_set_updated_at on public.repo_links;
create trigger repo_links_set_updated_at
  before update on public.repo_links
  for each row execute function public.set_updated_at();

create table if not exists public.issue_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  repo_link_id uuid not null references public.repo_links(id) on delete cascade,
  finding_id uuid references public.findings(id) on delete set null,
  rule_id text not null,
  fingerprint text not null,
  github_issue_number integer not null,
  github_issue_id bigint,
  github_issue_url text not null,
  issue_title text not null,
  issue_state text not null default 'open' check (issue_state in ('open', 'closed')),
  sync_status text not null default 'linked'
    check (sync_status in ('linked', 'awaiting_verification', 'fixed', 'repo_deleted', 'access_revoked')),
  ai_rewritten boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists issue_links_project_fingerprint_unique_idx
  on public.issue_links (project_id, fingerprint);

create index if not exists issue_links_repo_issue_idx
  on public.issue_links (repo_link_id, github_issue_number);

create index if not exists issue_links_finding_idx
  on public.issue_links (finding_id)
  where finding_id is not null;

drop trigger if exists issue_links_set_updated_at on public.issue_links;
create trigger issue_links_set_updated_at
  before update on public.issue_links
  for each row execute function public.set_updated_at();

create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  delivery_id text,
  user_id uuid references auth.users(id) on delete cascade,
  integration_id uuid references public.integrations(id) on delete set null,
  repo_full_name text,
  event_type text not null,
  action text,
  issue_number integer,
  verified boolean not null default false,
  signature_valid boolean not null default false,
  processing_status text not null
    check (processing_status in ('processed', 'ignored', 'rejected_forged', 'error')),
  payload_summary jsonb not null default '{}'::jsonb,
  error_message text,
  received_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists webhook_events_delivery_unique_idx
  on public.webhook_events (delivery_id)
  where delivery_id is not null;

create index if not exists webhook_events_user_received_idx
  on public.webhook_events (user_id, received_at desc);

alter table public.integrations enable row level security;
alter table public.repo_links enable row level security;
alter table public.issue_links enable row level security;
alter table public.webhook_events enable row level security;

revoke all on
  public.integrations,
  public.repo_links,
  public.issue_links,
  public.webhook_events
from anon;

grant select, insert, update, delete on
  public.integrations,
  public.repo_links,
  public.issue_links,
  public.webhook_events
to authenticated;

create policy "integrations_select_own" on public.integrations
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "integrations_insert_own" on public.integrations
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "integrations_update_own" on public.integrations
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "integrations_delete_own" on public.integrations
  for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "repo_links_select_own" on public.repo_links
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "repo_links_insert_own" on public.repo_links
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "repo_links_update_own" on public.repo_links
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "repo_links_delete_own" on public.repo_links
  for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "issue_links_select_own" on public.issue_links
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "issue_links_insert_own" on public.issue_links
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "issue_links_update_own" on public.issue_links
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "issue_links_delete_own" on public.issue_links
  for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "webhook_events_select_own" on public.webhook_events
  for select to authenticated
  using ((select auth.uid()) = user_id);
