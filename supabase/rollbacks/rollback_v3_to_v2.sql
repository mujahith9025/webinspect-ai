-- ============================================================================
-- VERSION 3 -> VERSION 2 REVERSIBLE SCHEMA ROLLBACK SCRIPT
-- Scope: Reverts Phases 15, 16, 17, 18, and 19 database additions while keeping
--        all Version 1 + Version 2 tables, personal audits, findings, scores,
--        schedules, alerts, notification channels, GitHub integrations, and
--        owner-only RLS policies cleanly intact.
-- ============================================================================

begin;

-- 1. Revert Phase 19 hardening additions
drop function if exists public.run_phase19_retention_cleanup();
drop policy if exists "psi_cache_service_only_deny" on public.psi_cache;

-- 2. Revert Phase 18 ML tables & consent store
drop table if exists public.ml_model_registry cascade;
drop table if exists public.ml_dataset_samples cascade;
drop table if exists public.ml_dataset_versions cascade;
drop table if exists public.ml_consent_preferences cascade;

-- 3. Revert Phase 17 Branded Reporting tables, columns & bucket MIME allowlist
drop table if exists public.report_acknowledgements cascade;
drop table if exists public.report_comments cascade;
drop table if exists public.report_approvals cascade;
drop table if exists public.organization_brandings cascade;

alter table public.schedules
  drop column if exists report_template,
  drop column if exists include_branded_report;

alter table public.report_shares
  drop column if exists branding_snapshot_json,
  drop column if exists sections_json,
  drop column if exists template;

update storage.buckets
set allowed_mime_types = array[
  'application/pdf',
  'application/json',
  'text/markdown',
  'text/plain'
]
where id = 'audit-reports';

-- 4. Restore V2 owner-only Storage policies BEFORE dropping private_rls helpers
drop policy if exists "audit_storage_select_own" on storage.objects;
drop policy if exists "audit_storage_insert_own" on storage.objects;
drop policy if exists "audit_storage_update_own" on storage.objects;
drop policy if exists "audit_storage_delete_own" on storage.objects;

create policy "audit_storage_select_own"
on storage.objects for select to authenticated
using (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "audit_storage_insert_own"
on storage.objects for insert to authenticated
with check (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "audit_storage_update_own"
on storage.objects for update to authenticated
using (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and (storage.foldername(name))[1] = (select auth.uid()::text)
)
with check (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "audit_storage_delete_own"
on storage.objects for delete to authenticated
using (
  bucket_id in ('audit-screenshots', 'audit-reports')
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

-- 5. Restore V2 owner-only table RLS policies BEFORE dropping org_id columns & private_rls schema
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

do $$
declare
  v_tbl text;
  v_tables text[] := array[
    'projects',
    'audits',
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
    'schedules',
    'schedule_runs',
    'alert_rules',
    'alert_events',
    'repo_links',
    'issue_links'
  ];
begin
  foreach v_tbl in array v_tables loop
    execute format('drop policy if exists "%s_select_own" on public.%I', v_tbl, v_tbl);
    execute format('drop policy if exists "%s_insert_own" on public.%I', v_tbl, v_tbl);
    execute format('drop policy if exists "%s_update_own" on public.%I', v_tbl, v_tbl);
    execute format('drop policy if exists "%s_delete_own" on public.%I', v_tbl, v_tbl);

    execute format(
      'create policy "%s_select_own" on public.%I for select to authenticated using ((select auth.uid()) = user_id)',
      v_tbl, v_tbl
    );
    execute format(
      'create policy "%s_insert_own" on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)',
      v_tbl, v_tbl
    );
    execute format(
      'create policy "%s_update_own" on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)',
      v_tbl, v_tbl
    );
    execute format(
      'create policy "%s_delete_own" on public.%I for delete to authenticated using ((select auth.uid()) = user_id)',
      v_tbl, v_tbl
    );
  end loop;
end $$;

drop policy if exists "usage_events_select_own" on public.usage_events;
create policy "usage_events_select_own" on public.usage_events
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- 6. Revert Phase 16 org/folder/task tables, triggers, indexes & columns
do $$
declare
  v_tbl text;
  v_trigger_tables text[] := array[
    'pages', 'links', 'images', 'findings', 'scores',
    'performance_metrics', 'finding_comments', 'ai_explanations',
    'reports', 'report_shares', 'audit_enquiries',
    'audits', 'schedules', 'schedule_runs', 'alert_rules',
    'alert_events', 'repo_links', 'issue_links'
  ];
begin
  foreach v_tbl in array v_trigger_tables loop
    execute format('drop trigger if exists %I_inherit_org_id on public.%I', v_tbl, v_tbl);
  end loop;
end $$;

drop function if exists public.inherit_audit_org_id();
drop function if exists public.inherit_project_org_id();

-- Preserve non-conflicting migrated projects as personal V2 projects; drop only exact-origin duplicates
delete from public.projects p1
where p1.org_id is not null
  and exists (
    select 1 from public.projects p2
    where p2.org_id is null
      and p2.user_id is not distinct from p1.user_id
      and p2.origin = p1.origin
  );

update public.projects
set org_id = null,
    folder_id = null
where org_id is not null;

drop index if exists public.projects_org_origin_uniq;
drop index if exists public.projects_org_folder_idx;
drop index if exists public.projects_personal_user_origin_uniq;
create unique index if not exists projects_user_origin_uniq
  on public.projects (user_id, origin)
  where user_id is not null;

alter table public.projects
  drop column if exists tags,
  drop column if exists folder_id,
  drop column if exists org_id;

alter table public.audits drop column if exists org_id;
alter table public.pages drop column if exists org_id;
alter table public.links drop column if exists org_id;
alter table public.images drop column if exists org_id;
alter table public.findings drop column if exists org_id;
alter table public.scores drop column if exists org_id;
alter table public.performance_metrics drop column if exists org_id;
alter table public.finding_comments drop column if exists org_id;
alter table public.ai_explanations drop column if exists org_id;
alter table public.reports drop column if exists org_id;
alter table public.report_shares drop column if exists org_id;
alter table public.schedules drop column if exists org_id;
alter table public.schedule_runs drop column if exists org_id;
alter table public.alert_rules drop column if exists org_id;
alter table public.alert_events drop column if exists org_id;
alter table public.notification_channels drop column if exists org_id;
alter table public.deliveries drop column if exists org_id;
alter table public.repo_links drop column if exists org_id;
alter table public.issue_links drop column if exists org_id;
alter table public.usage_events drop column if exists org_id;

drop table if exists public.organization_activity_logs cascade;
drop table if exists public.project_tasks cascade;
drop table if exists public.client_folder_members cascade;
drop table if exists public.client_folders cascade;
drop table if exists public.organization_invitations cascade;
drop table if exists public.organization_members cascade;
drop table if exists public.organizations cascade;

-- 7. Revert Phase 15 Ask Your Audit table
drop table if exists public.audit_enquiries cascade;

drop schema if exists private_rls cascade;

commit;
