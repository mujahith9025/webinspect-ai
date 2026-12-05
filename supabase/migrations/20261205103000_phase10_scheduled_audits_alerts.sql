-- ============================================================================
-- PHASE 10: SCHEDULED AUDITS, ALERT RULES, CHANNELS, DELIVERIES & RLS
-- ============================================================================

-- 1. Expand public.schedules for daily/weekly/monthly, timezone, missed-run & failure pause
alter table public.schedules drop constraint if exists schedules_cadence_check;
alter table public.schedules
  add constraint schedules_cadence_check check (cadence in ('daily', 'weekly', 'monthly'));

alter table public.schedules
  add column if not exists timezone text not null default 'Asia/Kolkata',
  add column if not exists run_hour integer not null default 9 check (run_hour >= 0 and run_hour <= 23),
  add column if not exists run_minute integer not null default 0 check (run_minute >= 0 and run_minute <= 59),
  add column if not exists day_of_week integer check (day_of_week is null or (day_of_week >= 0 and day_of_week <= 6)),
  add column if not exists day_of_month integer check (day_of_month is null or (day_of_month >= 1 and day_of_month <= 31)),
  add column if not exists missed_run_policy text not null default 'coalesce_latest'
    check (missed_run_policy in ('skip', 'coalesce_latest')),
  add column if not exists digest_enabled boolean not null default true,
  add column if not exists last_slot_key text,
  add column if not exists last_run_status text
    check (last_run_status is null or last_run_status in ('queued', 'completed', 'missed', 'skipped', 'failed', 'overlap_skipped')),
  add column if not exists consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  add column if not exists paused_reason text,
  add column if not exists paused_at timestamptz;

create unique index if not exists schedules_project_unique_idx
  on public.schedules (project_id);

create index if not exists schedules_due_idx
  on public.schedules (is_active, next_run_at)
  where is_active = true;

-- 2. Provenance & unique time-slot + non-overlap protection on public.audits
alter table public.audits
  add column if not exists schedule_id uuid references public.schedules(id) on delete set null,
  add column if not exists schedule_slot_key text;

create unique index if not exists audits_project_slot_unique_idx
  on public.audits (project_id, schedule_slot_key)
  where schedule_slot_key is not null;

create unique index if not exists audits_project_active_scheduled_unique_idx
  on public.audits (project_id)
  where schedule_id is not null and status in ('queued', 'crawling', 'analyzing', 'scoring');

-- 3. public.schedule_runs (calendar history + atomic slot deduplication)
create table if not exists public.schedule_runs (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.schedules(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  audit_id uuid references public.audits(id) on delete set null,
  slot_key text not null,
  scheduled_for timestamptz not null,
  status text not null check (status in ('queued', 'completed', 'missed', 'skipped', 'failed', 'overlap_skipped')),
  reason text,
  created_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists schedule_runs_project_slot_unique_idx
  on public.schedule_runs (project_id, slot_key);

create index if not exists schedule_runs_schedule_created_idx
  on public.schedule_runs (schedule_id, scheduled_for desc);

-- 4. public.alert_rules
create table if not exists public.alert_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  rule_type text not null check (rule_type in (
    'score_drop',
    'new_critical',
    'new_broken_links',
    'site_unreachable',
    'cwv_worsened'
  )),
  is_enabled boolean not null default true,
  threshold_value numeric not null default 10,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists alert_rules_scope_unique_idx
  on public.alert_rules (
    user_id,
    coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid),
    rule_type
  );

create index if not exists alert_rules_user_idx
  on public.alert_rules (user_id);

drop trigger if exists alert_rules_set_updated_at on public.alert_rules;
create trigger alert_rules_set_updated_at
  before update on public.alert_rules
  for each row execute function public.set_updated_at();

-- 5. public.alert_events (Dated Logbook Inbox)
create table if not exists public.alert_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  schedule_id uuid references public.schedules(id) on delete set null,
  audit_id uuid references public.audits(id) on delete set null,
  baseline_audit_id uuid references public.audits(id) on delete set null,
  event_kind text not null check (event_kind in (
    'rule_alert',
    'weekly_digest',
    'schedule_auto_paused',
    'version_changed'
  )),
  rule_type text check (rule_type is null or rule_type in (
    'score_drop',
    'new_critical',
    'new_broken_links',
    'site_unreachable',
    'cwv_worsened'
  )),
  severity text not null check (severity in ('info', 'medium', 'high', 'critical')),
  dedupe_key text not null,
  title text not null,
  summary text not null,
  evidence jsonb not null default '{}'::jsonb,
  status text not null default 'unread' check (status in ('unread', 'acknowledged', 'resolved')),
  acknowledged_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists alert_events_user_created_idx
  on public.alert_events (user_id, created_at desc);

create index if not exists alert_events_project_dedupe_idx
  on public.alert_events (project_id, dedupe_key, status);

-- 6. public.notification_channels (encrypted tokens & webhooks)
create table if not exists public.notification_channels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  channel_type text not null check (channel_type in (
    'in_app',
    'email',
    'slack',
    'discord',
    'teams',
    'webhook'
  )),
  label text not null,
  target_display text not null,
  encrypted_config text,
  webhook_secret_encrypted text,
  is_enabled boolean not null default true,
  is_verified boolean not null default false,
  digest_subscribed boolean not null default true,
  unsubscribed_at timestamptz,
  last_tested_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists notification_channels_user_idx
  on public.notification_channels (user_id, is_enabled);

drop trigger if exists notification_channels_set_updated_at on public.notification_channels;
create trigger notification_channels_set_updated_at
  before update on public.notification_channels
  for each row execute function public.set_updated_at();

-- 7. public.deliveries (outbound channel delivery log with retry state)
create table if not exists public.deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  alert_event_id uuid references public.alert_events(id) on delete cascade,
  channel_id uuid references public.notification_channels(id) on delete set null,
  channel_type text not null,
  status text not null default 'queued'
    check (status in ('queued', 'retrying', 'sent', 'failed', 'skipped_unsubscribed')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 3 check (max_attempts >= 1),
  next_retry_at timestamptz,
  provider_message_id text,
  signature_header text,
  http_status integer,
  error_message text,
  payload_summary jsonb not null default '{}'::jsonb,
  delivered_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists deliveries_user_created_idx
  on public.deliveries (user_id, created_at desc);

create index if not exists deliveries_retry_queue_idx
  on public.deliveries (status, next_retry_at)
  where status in ('queued', 'retrying');

drop trigger if exists deliveries_set_updated_at on public.deliveries;
create trigger deliveries_set_updated_at
  before update on public.deliveries
  for each row execute function public.set_updated_at();

-- 8. Row Level Security & Grants across all Phase 10 tables
alter table public.schedule_runs enable row level security;
alter table public.alert_rules enable row level security;
alter table public.alert_events enable row level security;
alter table public.notification_channels enable row level security;
alter table public.deliveries enable row level security;

revoke all on
  public.schedule_runs,
  public.alert_rules,
  public.alert_events,
  public.notification_channels,
  public.deliveries
from anon;

grant select, insert, update, delete on
  public.schedule_runs,
  public.alert_rules,
  public.alert_events,
  public.notification_channels,
  public.deliveries
to authenticated;

-- schedule_runs policies
create policy "schedule_runs_select_own" on public.schedule_runs
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "schedule_runs_insert_own" on public.schedule_runs
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "schedule_runs_update_own" on public.schedule_runs
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "schedule_runs_delete_own" on public.schedule_runs
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- alert_rules policies
create policy "alert_rules_select_own" on public.alert_rules
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "alert_rules_insert_own" on public.alert_rules
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "alert_rules_update_own" on public.alert_rules
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "alert_rules_delete_own" on public.alert_rules
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- alert_events policies
create policy "alert_events_select_own" on public.alert_events
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "alert_events_insert_own" on public.alert_events
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "alert_events_update_own" on public.alert_events
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "alert_events_delete_own" on public.alert_events
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- notification_channels policies
create policy "notification_channels_select_own" on public.notification_channels
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "notification_channels_insert_own" on public.notification_channels
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "notification_channels_update_own" on public.notification_channels
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "notification_channels_delete_own" on public.notification_channels
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- deliveries policies
create policy "deliveries_select_own" on public.deliveries
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "deliveries_insert_own" on public.deliveries
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "deliveries_update_own" on public.deliveries
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "deliveries_delete_own" on public.deliveries
  for delete to authenticated
  using ((select auth.uid()) = user_id);
