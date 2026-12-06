-- Phase 16: Organizations, Roles, Invitations, Client Folders, Tasks, Activity Logs, Quotas & Multi-Tenant RLS

-- 1. Core multi-tenant organization & portfolio tables
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  plan_tier text not null default 'free' check (plan_tier in ('free', 'team', 'agency')),
  monthly_audit_limit integer not null default 40 check (monthly_audit_limit between 1 and 10000),
  monthly_ai_enquiry_limit integer not null default 100 check (monthly_ai_enquiry_limit between 1 and 50000),
  max_members integer not null default 5 check (max_members between 1 and 500),
  max_websites integer not null default 10 check (max_websites between 1 and 5000),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists organizations_set_updated_at on public.organizations;
create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

create table if not exists public.organization_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'analyst', 'client_viewer')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (org_id, user_id)
);

create index if not exists org_members_user_idx on public.organization_members (user_id, org_id);

drop trigger if exists organization_members_set_updated_at on public.organization_members;
create trigger organization_members_set_updated_at
  before update on public.organization_members
  for each row execute function public.set_updated_at();

create table if not exists public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  email text not null check (char_length(trim(email)) between 3 and 254),
  role text not null check (role in ('admin', 'analyst', 'client_viewer')),
  token_hash text not null unique,
  invited_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists org_invites_org_idx on public.organization_invitations (org_id, created_at desc);
create index if not exists org_invites_email_idx on public.organization_invitations (lower(email));

create table if not exists public.client_folders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$'),
  tags text[] not null default '{}'::text[],
  contact_name text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (org_id, slug)
);

create index if not exists client_folders_org_idx on public.client_folders (org_id, name);

drop trigger if exists client_folders_set_updated_at on public.client_folders;
create trigger client_folders_set_updated_at
  before update on public.client_folders
  for each row execute function public.set_updated_at();

create table if not exists public.client_folder_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  folder_id uuid not null references public.client_folders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  assigned_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  unique (folder_id, user_id)
);

create index if not exists client_folder_members_lookup_idx
  on public.client_folder_members (org_id, user_id, folder_id);

-- 2. Extend existing workspace tables with optional org_id / folder_id / tags
alter table public.projects
  add column if not exists org_id uuid references public.organizations(id) on delete cascade,
  add column if not exists folder_id uuid references public.client_folders(id) on delete set null,
  add column if not exists tags text[] not null default '{}'::text[];

drop index if exists public.projects_user_origin_uniq;
create unique index if not exists projects_personal_user_origin_uniq
  on public.projects (user_id, origin)
  where user_id is not null and org_id is null;
create unique index if not exists projects_org_origin_uniq
  on public.projects (org_id, origin)
  where org_id is not null;
create index if not exists projects_org_folder_idx
  on public.projects (org_id, folder_id)
  where org_id is not null;

alter table public.audits add column if not exists org_id uuid references public.organizations(id) on delete cascade;
create index if not exists audits_org_created_idx on public.audits (org_id, created_at desc) where org_id is not null;

alter table public.pages add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.links add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.images add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.findings add column if not exists org_id uuid references public.organizations(id) on delete cascade;
create index if not exists findings_org_audit_idx on public.findings (org_id, audit_id) where org_id is not null;
alter table public.scores add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.performance_metrics add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.finding_comments add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.ai_explanations add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.reports add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.report_shares add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.schedules add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.schedule_runs add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.alert_rules add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.alert_events add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.notification_channels add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.deliveries add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.repo_links add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.issue_links add column if not exists org_id uuid references public.organizations(id) on delete cascade;
alter table public.audit_enquiries add column if not exists org_id uuid references public.organizations(id) on delete cascade;
create index if not exists audit_enquiries_org_idx on public.audit_enquiries (org_id, created_at desc) where org_id is not null;
alter table public.usage_events add column if not exists org_id uuid references public.organizations(id) on delete cascade;
create index if not exists usage_events_org_created_idx on public.usage_events (org_id, created_at desc) where org_id is not null;

-- 3. Task assignments & activity log tables
create table if not exists public.project_tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  folder_id uuid references public.client_folders(id) on delete set null,
  project_id uuid references public.projects(id) on delete cascade,
  audit_id uuid references public.audits(id) on delete set null,
  finding_id uuid references public.findings(id) on delete set null,
  rule_id text,
  title text not null check (char_length(trim(title)) between 2 and 200),
  description text,
  assignee_user_id uuid references auth.users(id) on delete set null,
  created_by uuid not null references auth.users(id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'in_progress', 'done')),
  due_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists project_tasks_org_status_idx on public.project_tasks (org_id, status, due_at);
create index if not exists project_tasks_assignee_idx on public.project_tasks (assignee_user_id) where assignee_user_id is not null;

drop trigger if exists project_tasks_set_updated_at on public.project_tasks;
create trigger project_tasks_set_updated_at
  before update on public.project_tasks
  for each row execute function public.set_updated_at();

create table if not exists public.organization_activity_logs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  folder_id uuid references public.client_folders(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null check (char_length(trim(action)) between 2 and 80),
  target_label text not null check (char_length(trim(target_label)) between 1 and 240),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists org_activity_org_created_idx
  on public.organization_activity_logs (org_id, created_at desc);

-- 4. Private non-exposed RLS authorization helpers (avoid recursive queries & keep off Data API)
create schema if not exists private_rls;
revoke all on schema private_rls from public, anon, authenticated;
grant usage on schema private_rls to authenticated;

create or replace function private_rls.my_org_role(p_org_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select om.role
  from public.organization_members om
  where om.org_id = p_org_id
    and om.user_id = (select auth.uid())
  limit 1;
$$;

create or replace function private_rls.is_org_admin(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members om
    where om.org_id = p_org_id
      and om.user_id = (select auth.uid())
      and om.role in ('owner', 'admin')
  );
$$;

create or replace function private_rls.is_org_writer(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members om
    where om.org_id = p_org_id
      and om.user_id = (select auth.uid())
      and om.role in ('owner', 'admin', 'analyst')
  );
$$;

create or replace function private_rls.can_read_org_folder(p_org_id uuid, p_folder_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
begin
  if p_org_id is null or (select auth.uid()) is null then
    return false;
  end if;

  select om.role into v_role
  from public.organization_members om
  where om.org_id = p_org_id
    and om.user_id = (select auth.uid())
  limit 1;

  if v_role is null then
    return false;
  end if;

  if v_role in ('owner', 'admin', 'analyst') then
    return true;
  end if;

  if v_role = 'client_viewer' and p_folder_id is not null then
    return exists (
      select 1
      from public.client_folder_members cfm
      where cfm.org_id = p_org_id
        and cfm.folder_id = p_folder_id
        and cfm.user_id = (select auth.uid())
    );
  end if;

  return false;
end;
$$;

create or replace function private_rls.can_read_project(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.projects p
    where p.id = p_project_id
      and (
        (p.org_id is null and p.user_id = (select auth.uid()))
        or (p.org_id is not null and private_rls.can_read_org_folder(p.org_id, p.folder_id))
      )
  );
$$;

create or replace function private_rls.can_read_audit(p_audit_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_audit_user uuid;
  v_org_id uuid;
  v_project_id uuid;
  v_folder_id uuid;
begin
  if v_uid is null or p_audit_id is null then
    return false;
  end if;

  select a.user_id, a.org_id, a.project_id
    into v_audit_user, v_org_id, v_project_id
  from public.audits a
  where a.id = p_audit_id
  limit 1;

  if not found then
    return false;
  end if;

  if v_org_id is null then
    return v_audit_user = v_uid;
  end if;

  if v_project_id is not null then
    select p.folder_id into v_folder_id
    from public.projects p
    where p.id = v_project_id
    limit 1;
  end if;

  return private_rls.can_read_org_folder(v_org_id, v_folder_id);
end;
$$;

create or replace function private_rls.shares_org_with_user(p_target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members me
    join public.organization_members them on me.org_id = them.org_id
    where me.user_id = (select auth.uid())
      and them.user_id = p_target_user_id
  );
$$;

create or replace function private_rls.can_access_storage_object(p_name text, p_write boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_parts text[];
  v_org_id uuid;
  v_folder_id uuid;
begin
  if v_uid is null or p_name is null then
    return false;
  end if;

  v_parts := storage.foldername(p_name);
  if array_length(v_parts, 1) is null then
    return false;
  end if;

  -- Personal path prefix: <user_uuid>/...
  if v_parts[1] = v_uid::text then
    return true;
  end if;

  -- Org path prefix: org/<org_uuid>/<folder_uuid_or_root>/...
  if v_parts[1] = 'org' and array_length(v_parts, 1) >= 3 then
    begin
      v_org_id := v_parts[2]::uuid;
    exception when others then
      return false;
    end;

    if p_write then
      return private_rls.is_org_writer(v_org_id);
    end if;

    if v_parts[3] = 'root' then
      v_folder_id := null;
    else
      begin
        v_folder_id := v_parts[3]::uuid;
      exception when others then
        return false;
      end;
    end if;

    return private_rls.can_read_org_folder(v_org_id, v_folder_id);
  end if;

  return false;
end;
$$;

revoke all on all functions in schema private_rls from public, anon;
grant execute on all functions in schema private_rls to authenticated;

-- 5. Enable RLS & Grants on Phase 16 tables
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.organization_invitations enable row level security;
alter table public.client_folders enable row level security;
alter table public.client_folder_members enable row level security;
alter table public.project_tasks enable row level security;
alter table public.organization_activity_logs enable row level security;

revoke all on
  public.organizations,
  public.organization_members,
  public.organization_invitations,
  public.client_folders,
  public.client_folder_members,
  public.project_tasks,
  public.organization_activity_logs
from anon;

grant select, insert, update, delete on
  public.organizations,
  public.organization_members,
  public.organization_invitations,
  public.client_folders,
  public.client_folder_members,
  public.project_tasks,
  public.organization_activity_logs
to authenticated;

-- 6. Policies for Phase 16 tables
create policy "orgs_select_member" on public.organizations
  for select to authenticated
  using (private_rls.my_org_role(id) is not null);
create policy "orgs_insert_owner" on public.organizations
  for insert to authenticated
  with check ((select auth.uid()) = owner_user_id);
create policy "orgs_update_admin" on public.organizations
  for update to authenticated
  using (private_rls.is_org_admin(id))
  with check (private_rls.is_org_admin(id));
create policy "orgs_delete_owner" on public.organizations
  for delete to authenticated
  using (private_rls.my_org_role(id) = 'owner');

create policy "org_members_select_member" on public.organization_members
  for select to authenticated
  using (private_rls.my_org_role(org_id) is not null);
create policy "org_members_insert_admin_or_bootstrap" on public.organization_members
  for insert to authenticated
  with check (
    private_rls.is_org_admin(org_id)
    or (
      role = 'owner'
      and user_id = (select auth.uid())
      and exists (
        select 1 from public.organizations o
        where o.id = org_id and o.owner_user_id = (select auth.uid())
      )
    )
  );
create policy "org_members_update_admin" on public.organization_members
  for update to authenticated
  using (private_rls.is_org_admin(org_id))
  with check (private_rls.is_org_admin(org_id));
create policy "org_members_delete_admin_or_self" on public.organization_members
  for delete to authenticated
  using (
    private_rls.is_org_admin(org_id)
    or (user_id = (select auth.uid()) and role <> 'owner')
  );

create policy "org_invites_select" on public.organization_invitations
  for select to authenticated
  using (
    private_rls.is_org_admin(org_id)
    or lower(email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  );
create policy "org_invites_insert_admin" on public.organization_invitations
  for insert to authenticated
  with check (private_rls.is_org_admin(org_id));
create policy "org_invites_update_admin" on public.organization_invitations
  for update to authenticated
  using (private_rls.is_org_admin(org_id))
  with check (private_rls.is_org_admin(org_id));
create policy "org_invites_delete_admin" on public.organization_invitations
  for delete to authenticated
  using (private_rls.is_org_admin(org_id));

create policy "client_folders_select" on public.client_folders
  for select to authenticated
  using (private_rls.can_read_org_folder(org_id, id));
create policy "client_folders_insert_writer" on public.client_folders
  for insert to authenticated
  with check (private_rls.is_org_writer(org_id));
create policy "client_folders_update_writer" on public.client_folders
  for update to authenticated
  using (private_rls.is_org_writer(org_id))
  with check (private_rls.is_org_writer(org_id));
create policy "client_folders_delete_admin" on public.client_folders
  for delete to authenticated
  using (private_rls.is_org_admin(org_id));

create policy "folder_members_select" on public.client_folder_members
  for select to authenticated
  using (
    private_rls.is_org_writer(org_id)
    or user_id = (select auth.uid())
  );
create policy "folder_members_insert_admin" on public.client_folder_members
  for insert to authenticated
  with check (private_rls.is_org_admin(org_id));
create policy "folder_members_delete_admin" on public.client_folder_members
  for delete to authenticated
  using (private_rls.is_org_admin(org_id));

create policy "project_tasks_select" on public.project_tasks
  for select to authenticated
  using (private_rls.can_read_org_folder(org_id, folder_id));
create policy "project_tasks_insert_writer" on public.project_tasks
  for insert to authenticated
  with check (private_rls.is_org_writer(org_id));
create policy "project_tasks_update_writer" on public.project_tasks
  for update to authenticated
  using (private_rls.is_org_writer(org_id))
  with check (private_rls.is_org_writer(org_id));
create policy "project_tasks_delete_writer" on public.project_tasks
  for delete to authenticated
  using (private_rls.is_org_writer(org_id));

create policy "org_activity_select" on public.organization_activity_logs
  for select to authenticated
  using (
    (folder_id is null and private_rls.is_org_writer(org_id))
    or (folder_id is not null and private_rls.can_read_org_folder(org_id, folder_id))
  );
create policy "org_activity_insert_member" on public.organization_activity_logs
  for insert to authenticated
  with check (
    private_rls.my_org_role(org_id) is not null
    and actor_user_id = (select auth.uid())
  );

-- 7. Update profiles visibility cleanly to org peers (needed to render team directory without leaking globally)
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id or private_rls.shares_org_with_user(id));

-- 8. Replace personal-only RLS policies on multi-tenant workspace tables
drop policy if exists "projects_select_own" on public.projects;
drop policy if exists "projects_insert_own" on public.projects;
drop policy if exists "projects_update_own" on public.projects;
drop policy if exists "projects_delete_own" on public.projects;
create policy "projects_select_own" on public.projects
  for select to authenticated
  using (
    (org_id is null and (select auth.uid()) = user_id)
    or (org_id is not null and private_rls.can_read_org_folder(org_id, folder_id))
  );
create policy "projects_insert_own" on public.projects
  for insert to authenticated
  with check (
    (org_id is null and (select auth.uid()) = user_id)
    or (org_id is not null and private_rls.is_org_writer(org_id))
  );
create policy "projects_update_own" on public.projects
  for update to authenticated
  using (
    (org_id is null and (select auth.uid()) = user_id)
    or (org_id is not null and private_rls.is_org_writer(org_id))
  )
  with check (
    (org_id is null and (select auth.uid()) = user_id)
    or (org_id is not null and private_rls.is_org_writer(org_id))
  );
create policy "projects_delete_own" on public.projects
  for delete to authenticated
  using (
    (org_id is null and (select auth.uid()) = user_id)
    or (org_id is not null and private_rls.is_org_admin(org_id))
  );

drop policy if exists "audits_select_own" on public.audits;
drop policy if exists "audits_insert_own" on public.audits;
drop policy if exists "audits_update_own" on public.audits;
drop policy if exists "audits_delete_own" on public.audits;
create policy "audits_select_own" on public.audits
  for select to authenticated
  using (private_rls.can_read_audit(id));
create policy "audits_insert_own" on public.audits
  for insert to authenticated
  with check (
    (org_id is null and (select auth.uid()) = user_id)
    or (org_id is not null and private_rls.is_org_writer(org_id))
  );
create policy "audits_update_own" on public.audits
  for update to authenticated
  using (
    (org_id is null and (select auth.uid()) = user_id)
    or (org_id is not null and private_rls.is_org_writer(org_id))
  )
  with check (
    (org_id is null and (select auth.uid()) = user_id)
    or (org_id is not null and private_rls.is_org_writer(org_id))
  );
create policy "audits_delete_own" on public.audits
  for delete to authenticated
  using (
    (org_id is null and (select auth.uid()) = user_id)
    or (org_id is not null and private_rls.is_org_admin(org_id))
  );

-- Audit-child tables (pages, links, images, findings, scores, performance_metrics, finding_comments, ai_explanations, reports, report_shares, audit_enquiries)
do $$
declare
  v_tbl text;
  v_tables text[] := array[
    'pages',
    'links',
    'images',
    'findings',
    'scores',
    'performance_metrics',
    'finding_comments',
    'ai_explanations',
    'reports',
    'report_shares',
    'audit_enquiries'
  ];
begin
  foreach v_tbl in array v_tables loop
    execute format('drop policy if exists "%s_select_own" on public.%I', v_tbl, v_tbl);
    execute format('drop policy if exists "%s_insert_own" on public.%I', v_tbl, v_tbl);
    execute format('drop policy if exists "%s_update_own" on public.%I', v_tbl, v_tbl);
    execute format('drop policy if exists "%s_delete_own" on public.%I', v_tbl, v_tbl);

    execute format(
      'create policy "%s_select_own" on public.%I for select to authenticated using (
        (org_id is null and (select auth.uid()) = user_id)
        or (org_id is not null and private_rls.can_read_audit(audit_id))
      )',
      v_tbl, v_tbl
    );
    execute format(
      'create policy "%s_insert_own" on public.%I for insert to authenticated with check (
        (org_id is null and (select auth.uid()) = user_id)
        or (org_id is not null and private_rls.is_org_writer(org_id))
      )',
      v_tbl, v_tbl
    );
    execute format(
      'create policy "%s_update_own" on public.%I for update to authenticated using (
        (org_id is null and (select auth.uid()) = user_id)
        or (org_id is not null and private_rls.is_org_writer(org_id))
      ) with check (
        (org_id is null and (select auth.uid()) = user_id)
        or (org_id is not null and private_rls.is_org_writer(org_id))
      )',
      v_tbl, v_tbl
    );
    execute format(
      'create policy "%s_delete_own" on public.%I for delete to authenticated using (
        (org_id is null and (select auth.uid()) = user_id)
        or (org_id is not null and private_rls.is_org_writer(org_id))
      )',
      v_tbl, v_tbl
    );
  end loop;
end $$;

-- Schedules, schedule_runs, alert_rules, alert_events, repo_links, issue_links (project/org scoped)
do $$
declare
  v_tbl text;
  v_proj_tables text[] := array['schedules', 'schedule_runs', 'alert_rules', 'alert_events', 'repo_links', 'issue_links'];
begin
  foreach v_tbl in array v_proj_tables loop
    execute format('drop policy if exists "%s_select_own" on public.%I', v_tbl, v_tbl);
    execute format('drop policy if exists "%s_insert_own" on public.%I', v_tbl, v_tbl);
    execute format('drop policy if exists "%s_update_own" on public.%I', v_tbl, v_tbl);
    execute format('drop policy if exists "%s_delete_own" on public.%I', v_tbl, v_tbl);

    execute format(
      'create policy "%s_select_own" on public.%I for select to authenticated using (
        (org_id is null and (select auth.uid()) = user_id)
        or (org_id is not null and private_rls.can_read_project(project_id))
      )',
      v_tbl, v_tbl
    );
    execute format(
      'create policy "%s_insert_own" on public.%I for insert to authenticated with check (
        (org_id is null and (select auth.uid()) = user_id)
        or (org_id is not null and private_rls.is_org_writer(org_id))
      )',
      v_tbl, v_tbl
    );
    execute format(
      'create policy "%s_update_own" on public.%I for update to authenticated using (
        (org_id is null and (select auth.uid()) = user_id)
        or (org_id is not null and private_rls.is_org_writer(org_id))
      ) with check (
        (org_id is null and (select auth.uid()) = user_id)
        or (org_id is not null and private_rls.is_org_writer(org_id))
      )',
      v_tbl, v_tbl
    );
    execute format(
      'create policy "%s_delete_own" on public.%I for delete to authenticated using (
        (org_id is null and (select auth.uid()) = user_id)
        or (org_id is not null and private_rls.is_org_admin(org_id))
      )',
      v_tbl, v_tbl
    );
  end loop;
end $$;

-- usage_events: org writers & owners can inspect org metering cleanly
drop policy if exists "usage_events_select_own" on public.usage_events;
create policy "usage_events_select_own" on public.usage_events
  for select to authenticated
  using (
    (org_id is null and (select auth.uid()) = user_id)
    or (org_id is not null and private_rls.is_org_writer(org_id))
  );

-- 9. Update Supabase Storage bucket policies to enforce personal + org folder isolation
drop policy if exists "audit_storage_select_own" on storage.objects;
drop policy if exists "audit_storage_insert_own" on storage.objects;
drop policy if exists "audit_storage_update_own" on storage.objects;
drop policy if exists "audit_storage_delete_own" on storage.objects;

create policy "audit_storage_select_own"
on storage.objects for select to authenticated
using (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and private_rls.can_access_storage_object(name, false)
);

create policy "audit_storage_insert_own"
on storage.objects for insert to authenticated
with check (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and private_rls.can_access_storage_object(name, true)
);

create policy "audit_storage_update_own"
on storage.objects for update to authenticated
using (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and private_rls.can_access_storage_object(name, true)
)
with check (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and private_rls.can_access_storage_object(name, true)
);

create policy "audit_storage_delete_own"
on storage.objects for delete to authenticated
using (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and private_rls.can_access_storage_object(name, true)
);
