-- Phase 16 follow-up cleanup from Supabase advisor checks:
-- 1. Drop legacy perf_metrics_*_own policies on performance_metrics to prevent permissive duplicates.
drop policy if exists "perf_metrics_select_own" on public.performance_metrics;
drop policy if exists "perf_metrics_insert_own" on public.performance_metrics;
drop policy if exists "perf_metrics_update_own" on public.performance_metrics;
drop policy if exists "perf_metrics_delete_own" on public.performance_metrics;

-- 2. Wrap (select auth.jwt()) in org_invites_select so Postgres uses initPlan caching.
drop policy if exists "org_invites_select" on public.organization_invitations;
create policy "org_invites_select" on public.organization_invitations
  for select to authenticated
  using (
    private_rls.is_org_admin(org_id)
    or lower(email) = lower(coalesce(((select auth.jwt()) ->> 'email'), ''))
  );

-- 3. Add covering indexes for hot Phase 16 foreign keys.
create index if not exists project_tasks_folder_idx on public.project_tasks (folder_id) where folder_id is not null;
create index if not exists project_tasks_project_idx on public.project_tasks (project_id) where project_id is not null;
create index if not exists client_folder_members_user_idx on public.client_folder_members (user_id);
