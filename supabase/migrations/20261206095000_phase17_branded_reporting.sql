-- Phase 17: Branded Reporting, Contrasts, Custom Domains, Templates, Scheduled Approvals, and Read-Only Client Portal

-- 1. Extend audit-reports private Storage bucket MIME allowlist for sanitized SVG/PNG/WebP agency marks
update storage.buckets
set allowed_mime_types = array[
  'application/pdf',
  'application/json',
  'text/markdown',
  'text/plain',
  'image/png',
  'image/webp',
  'image/svg+xml'
]
where id = 'audit-reports';

-- 2. Extend private_rls.can_access_storage_object to support brand/<orgId>/... and reports/<orgId>/<folderOrRoot>/...
create or replace function private_rls.can_access_storage_object(
  p_name text,
  p_write boolean default false
)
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

  -- Agency brand assets: brand/<org_uuid>/...
  if v_parts[1] = 'brand' and array_length(v_parts, 1) >= 2 then
    begin
      v_org_id := v_parts[2]::uuid;
    exception when others then
      return false;
    end;

    if p_write then
      return private_rls.is_org_admin(v_org_id);
    end if;

    return private_rls.my_org_role(v_org_id) is not null;
  end if;

  -- Multi-tenant org/report prefix: org/<org_uuid>/<folder_uuid_or_root>/... or reports/<org_uuid>/<folder_uuid_or_root>/...
  if (v_parts[1] in ('org', 'reports')) and array_length(v_parts, 1) >= 3 then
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

revoke all on function private_rls.can_access_storage_object(text, boolean) from public, anon;
grant execute on function private_rls.can_access_storage_object(text, boolean) to authenticated;

-- 3. Agency / Organization Brand Kits & Custom Domains
create table if not exists public.organization_brandings (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  agency_name text not null check (char_length(trim(agency_name)) between 2 and 120),
  logo_storage_path text,
  accent_hex text not null default '#B92F18' check (accent_hex ~ '^#[0-9A-Fa-f]{6}$'),
  contrast_on_paper numeric(5, 2) not null default 5.29,
  contrast_on_ink numeric(5, 2) not null default 5.29,
  cover_headline text not null default 'Technical Website Inspection Dossier' check (char_length(trim(cover_headline)) between 2 and 160),
  footer_text text not null default 'Prepared with deterministic inspection evidence and mandatory methodology disclosure.' check (char_length(trim(footer_text)) between 2 and 240),
  custom_method_note text check (custom_method_note is null or char_length(trim(custom_method_note)) <= 600),
  default_template text not null default 'executive' check (default_template in ('executive', 'developer', 'progress')),
  section_order jsonb not null default '["cover","executive_summary","scorecard","cwv_scales","critical_findings","progress_delta","method_limitations"]'::jsonb,
  custom_domain text check (custom_domain is null or char_length(trim(custom_domain)) between 4 and 253),
  domain_verification_token text,
  domain_verified_at timestamptz,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists organization_brandings_custom_domain_uniq
  on public.organization_brandings (lower(custom_domain))
  where custom_domain is not null;

drop trigger if exists organization_brandings_set_updated_at on public.organization_brandings;
create trigger organization_brandings_set_updated_at
  before update on public.organization_brandings
  for each row execute function public.set_updated_at();

alter table public.organization_brandings enable row level security;
revoke all on public.organization_brandings from anon;
grant select, insert, update, delete on public.organization_brandings to authenticated;

create policy "org_brandings_select_member" on public.organization_brandings
  for select to authenticated
  using (private_rls.my_org_role(org_id) is not null);

create policy "org_brandings_insert_admin" on public.organization_brandings
  for insert to authenticated
  with check (private_rls.is_org_admin(org_id));

create policy "org_brandings_update_admin" on public.organization_brandings
  for update to authenticated
  using (private_rls.is_org_admin(org_id))
  with check (private_rls.is_org_admin(org_id));

create policy "org_brandings_delete_admin" on public.organization_brandings
  for delete to authenticated
  using (private_rls.is_org_admin(org_id));

-- 4. Extend report_shares & schedules with Phase 17 branded reporting metadata
alter table public.report_shares
  add column if not exists template text not null default 'executive'
    check (template in ('executive', 'developer', 'progress')),
  add column if not exists sections_json jsonb not null default '["cover","executive_summary","scorecard","cwv_scales","critical_findings","progress_delta","method_limitations"]'::jsonb,
  add column if not exists branding_snapshot_json jsonb;

alter table public.schedules
  add column if not exists include_branded_report boolean not null default false,
  add column if not exists report_template text not null default 'executive'
    check (report_template in ('executive', 'developer', 'progress'));

-- 5. Scheduled Branded Report Approval Queue (never sent until explicitly approved)
create table if not exists public.report_approvals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  schedule_id uuid references public.schedules(id) on delete set null,
  audit_id uuid not null references public.audits(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  template text not null default 'executive' check (template in ('executive', 'developer', 'progress')),
  sections_json jsonb not null default '["cover","executive_summary","scorecard","cwv_scales","critical_findings","progress_delta","method_limitations"]'::jsonb,
  recipient_email text,
  pdf_storage_path text,
  share_id uuid references public.report_shares(id) on delete set null,
  status text not null default 'pending_approval'
    check (status in ('pending_approval', 'approved', 'sent', 'rejected')),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  rejected_reason text,
  sent_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists report_approvals_org_status_idx
  on public.report_approvals (org_id, status, created_at desc);
create index if not exists report_approvals_audit_idx
  on public.report_approvals (audit_id);

drop trigger if exists report_approvals_set_updated_at on public.report_approvals;
create trigger report_approvals_set_updated_at
  before update on public.report_approvals
  for each row execute function public.set_updated_at();

alter table public.report_approvals enable row level security;
revoke all on public.report_approvals from anon;
grant select, insert, update, delete on public.report_approvals to authenticated;

create policy "report_approvals_select_reader" on public.report_approvals
  for select to authenticated
  using (private_rls.can_read_audit(audit_id));

create policy "report_approvals_insert_writer" on public.report_approvals
  for insert to authenticated
  with check (private_rls.is_org_writer(org_id));

create policy "report_approvals_update_writer" on public.report_approvals
  for update to authenticated
  using (private_rls.is_org_writer(org_id))
  with check (private_rls.is_org_writer(org_id));

create policy "report_approvals_delete_admin" on public.report_approvals
  for delete to authenticated
  using (private_rls.is_org_admin(org_id));

-- 6. Read-only Client Portal Comments & Acknowledgements
create table if not exists public.report_comments (
  id uuid primary key default gen_random_uuid(),
  share_id uuid not null references public.report_shares(id) on delete cascade,
  audit_id uuid not null references public.audits(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete cascade,
  author_name text not null check (char_length(trim(author_name)) between 1 and 80),
  author_role text not null default 'client_reviewer' check (author_role in ('client_reviewer', 'agency_lead')),
  body text not null check (char_length(trim(body)) between 1 and 1500),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists report_comments_share_idx
  on public.report_comments (share_id, created_at asc);
create index if not exists report_comments_audit_idx
  on public.report_comments (audit_id);

drop trigger if exists report_comments_inherit_org on public.report_comments;
create trigger report_comments_inherit_org
  before insert on public.report_comments
  for each row execute function public.inherit_audit_org_id();

alter table public.report_comments enable row level security;
revoke all on public.report_comments from anon;
grant select on public.report_comments to authenticated;

create policy "report_comments_select_reader" on public.report_comments
  for select to authenticated
  using (private_rls.can_read_audit(audit_id));

create table if not exists public.report_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  share_id uuid not null references public.report_shares(id) on delete cascade,
  audit_id uuid not null references public.audits(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete cascade,
  finding_id uuid references public.findings(id) on delete set null,
  rule_id text,
  acknowledged_by_name text not null check (char_length(trim(acknowledged_by_name)) between 1 and 80),
  status_note text not null default 'Acknowledged action item' check (char_length(trim(status_note)) between 1 and 400),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists report_acknowledgements_share_idx
  on public.report_acknowledgements (share_id, created_at desc);
create index if not exists report_acknowledgements_audit_idx
  on public.report_acknowledgements (audit_id);

drop trigger if exists report_acknowledgements_inherit_org on public.report_acknowledgements;
create trigger report_acknowledgements_inherit_org
  before insert on public.report_acknowledgements
  for each row execute function public.inherit_audit_org_id();

alter table public.report_acknowledgements enable row level security;
revoke all on public.report_acknowledgements from anon;
grant select on public.report_acknowledgements to authenticated;

create policy "report_acks_select_reader" on public.report_acknowledgements
  for select to authenticated
  using (private_rls.can_read_audit(audit_id));
