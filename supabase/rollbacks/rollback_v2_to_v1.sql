-- ============================================================================
-- VERSION 2 -> VERSION 1 REVERSIBLE SCHEMA ROLLBACK SCRIPT
-- Scope: Reverts Phases 10, 11, 12, and 13 database additions while preserving
--        all Version 1 tables, audits, findings (normalized back to V1 status),
--        performance metrics, comments, AI explanations, and shares cleanly.
-- ============================================================================

begin;

-- 1. Revert Phase 13 columns (AI Search Readiness)
alter table public.pages
  drop column if exists static_headings,
  drop column if exists static_word_count,
  drop column if exists static_visible_text;

alter table public.audits
  drop column if exists llms_txt_probe,
  drop column if exists robots_txt_status,
  drop column if exists robots_txt_raw;

-- 2. Revert Phase 12 columns & indexes (Site Structure Map)
drop index if exists public.links_audit_internal_idx;
drop index if exists public.pages_audit_depth_idx;

alter table public.pages
  drop column if exists in_sitemap;

alter table public.audits
  drop column if exists sitemap_urls;

-- 3. Revert Phase 11 tables & findings awaiting_verification status (GitHub Issues)
drop table if exists public.webhook_events cascade;
drop table if exists public.issue_links cascade;
drop table if exists public.repo_links cascade;
drop table if exists public.integrations cascade;

-- Remap any V2 'awaiting_verification' findings cleanly back to V1 'open' before tightening check constraint
update public.findings
  set status = 'open'
  where status = 'awaiting_verification';

alter table public.findings drop constraint if exists findings_status_check;
alter table public.findings
  add constraint findings_status_check
  check (status in ('open', 'fixed', 'ignored'));

-- 4. Revert Phase 10 tables, triggers, indexes & columns (Schedules, Alerts, Deliveries)
drop table if exists public.deliveries cascade;
drop table if exists public.notification_channels cascade;
drop table if exists public.alert_events cascade;
drop table if exists public.alert_rules cascade;
drop table if exists public.schedule_runs cascade;

drop index if exists public.audits_project_active_scheduled_unique_idx;
drop index if exists public.audits_project_slot_unique_idx;

alter table public.audits
  drop column if exists schedule_slot_key,
  drop column if exists schedule_id;

drop index if exists public.schedules_due_idx;
drop index if exists public.schedules_project_unique_idx;

update public.schedules
  set cadence = 'weekly'
  where cadence = 'daily';

alter table public.schedules drop constraint if exists schedules_cadence_check;
alter table public.schedules
  add constraint schedules_cadence_check
  check (cadence in ('weekly', 'biweekly', 'monthly'));

alter table public.schedules
  drop column if exists paused_at,
  drop column if exists paused_reason,
  drop column if exists consecutive_failures,
  drop column if exists last_run_status,
  drop column if exists last_slot_key,
  drop column if exists digest_enabled,
  drop column if exists missed_run_policy,
  drop column if exists day_of_month,
  drop column if exists day_of_week,
  drop column if exists run_minute,
  drop column if exists run_hour,
  drop column if exists timezone;

commit;
