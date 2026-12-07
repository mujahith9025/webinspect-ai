-- Phase 19: Production Hardening — Foreign Key Covering Indexes, RLS Lint Hygiene & Retention

-- 1. Explicit service-only deny policy on internal psi_cache (satisfies RLS linter without granting client access)
drop policy if exists "psi_cache_service_only_deny" on public.psi_cache;
create policy "psi_cache_service_only_deny" on public.psi_cache
  for all to authenticated
  using (false)
  with check (false);

-- 2. Covering indexes for all 51 unindexed foreign keys across V1/V2/V3 tables
create index if not exists ai_explanations_org_idx on public.ai_explanations (org_id) where org_id is not null;
create index if not exists alert_events_audit_idx on public.alert_events (audit_id) where audit_id is not null;
create index if not exists alert_events_baseline_audit_idx on public.alert_events (baseline_audit_id) where baseline_audit_id is not null;
create index if not exists alert_events_org_idx on public.alert_events (org_id) where org_id is not null;
create index if not exists alert_events_schedule_idx on public.alert_events (schedule_id) where schedule_id is not null;
create index if not exists alert_rules_org_idx on public.alert_rules (org_id) where org_id is not null;
create index if not exists alert_rules_project_idx on public.alert_rules (project_id);
create index if not exists audit_enquiries_compare_audit_idx on public.audit_enquiries (compare_audit_id) where compare_audit_id is not null;
create index if not exists audits_schedule_idx on public.audits (schedule_id) where schedule_id is not null;
create index if not exists client_folder_members_assigned_by_idx on public.client_folder_members (assigned_by) where assigned_by is not null;
create index if not exists client_folders_created_by_idx on public.client_folders (created_by) where created_by is not null;
create index if not exists deliveries_alert_event_idx on public.deliveries (alert_event_id) where alert_event_id is not null;
create index if not exists deliveries_channel_idx on public.deliveries (channel_id);
create index if not exists deliveries_org_idx on public.deliveries (org_id) where org_id is not null;
create index if not exists finding_comments_org_idx on public.finding_comments (org_id) where org_id is not null;
create index if not exists images_org_idx on public.images (org_id) where org_id is not null;
create index if not exists issue_links_org_idx on public.issue_links (org_id) where org_id is not null;
create index if not exists issue_links_user_idx on public.issue_links (user_id);
create index if not exists links_org_idx on public.links (org_id) where org_id is not null;
create index if not exists notification_channels_org_idx on public.notification_channels (org_id) where org_id is not null;
create index if not exists org_activity_actor_user_idx on public.organization_activity_logs (actor_user_id) where actor_user_id is not null;
create index if not exists org_activity_folder_idx on public.organization_activity_logs (folder_id) where folder_id is not null;
create index if not exists org_activity_project_idx on public.organization_activity_logs (project_id) where project_id is not null;
create index if not exists org_brandings_updated_by_idx on public.organization_brandings (updated_by) where updated_by is not null;
create index if not exists org_invitations_accepted_by_idx on public.organization_invitations (accepted_by) where accepted_by is not null;
create index if not exists org_invitations_invited_by_idx on public.organization_invitations (invited_by);
create index if not exists org_members_invited_by_idx on public.organization_members (invited_by) where invited_by is not null;
create index if not exists organizations_owner_user_idx on public.organizations (owner_user_id);
create index if not exists pages_org_idx on public.pages (org_id) where org_id is not null;
create index if not exists perf_metrics_org_idx on public.performance_metrics (org_id) where org_id is not null;
create index if not exists project_tasks_audit_idx on public.project_tasks (audit_id) where audit_id is not null;
create index if not exists project_tasks_created_by_idx on public.project_tasks (created_by);
create index if not exists project_tasks_finding_idx on public.project_tasks (finding_id) where finding_id is not null;
create index if not exists projects_folder_idx on public.projects (folder_id) where folder_id is not null;
create index if not exists repo_links_integration_idx on public.repo_links (integration_id);
create index if not exists repo_links_org_idx on public.repo_links (org_id) where org_id is not null;
create index if not exists report_acks_finding_idx on public.report_acknowledgements (finding_id) where finding_id is not null;
create index if not exists report_acks_org_idx on public.report_acknowledgements (org_id) where org_id is not null;
create index if not exists report_approvals_approved_by_idx on public.report_approvals (approved_by) where approved_by is not null;
create index if not exists report_approvals_created_by_idx on public.report_approvals (created_by) where created_by is not null;
create index if not exists report_approvals_schedule_idx on public.report_approvals (schedule_id) where schedule_id is not null;
create index if not exists report_approvals_share_idx on public.report_approvals (share_id) where share_id is not null;
create index if not exists report_comments_org_idx on public.report_comments (org_id) where org_id is not null;
create index if not exists report_shares_org_idx on public.report_shares (org_id) where org_id is not null;
create index if not exists reports_org_idx on public.reports (org_id) where org_id is not null;
create index if not exists schedule_runs_audit_idx on public.schedule_runs (audit_id) where audit_id is not null;
create index if not exists schedule_runs_org_idx on public.schedule_runs (org_id) where org_id is not null;
create index if not exists schedule_runs_user_idx on public.schedule_runs (user_id);
create index if not exists schedules_org_idx on public.schedules (org_id) where org_id is not null;
create index if not exists scores_org_idx on public.scores (org_id) where org_id is not null;
create index if not exists webhook_events_integration_idx on public.webhook_events (integration_id) where integration_id is not null;

-- 3. Server-only Phase 19 retention helper extending Phase 8 cleanup safely
create or replace function public.run_phase19_retention_cleanup()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v8 jsonb;
  deleted_invites integer := 0;
  deleted_webhooks integer := 0;
  deleted_schedule_runs integer := 0;
begin
  v8 := public.run_phase8_retention_cleanup();

  delete from public.organization_invitations
  where (
    revoked_at is not null and revoked_at < timezone('utc', now()) - interval '30 days'
  ) or (
    accepted_at is null and expires_at < timezone('utc', now()) - interval '30 days'
  );
  get diagnostics deleted_invites = row_count;

  delete from public.webhook_events
  where received_at < timezone('utc', now()) - interval '90 days';
  get diagnostics deleted_webhooks = row_count;

  delete from public.schedule_runs
  where created_at < timezone('utc', now()) - interval '90 days';
  get diagnostics deleted_schedule_runs = row_count;

  return v8 || jsonb_build_object(
    'deleted_expired_invitations', deleted_invites,
    'deleted_old_webhook_events', deleted_webhooks,
    'deleted_old_schedule_runs', deleted_schedule_runs
  );
end;
$$;

revoke all on function public.run_phase19_retention_cleanup() from public, anon, authenticated;
