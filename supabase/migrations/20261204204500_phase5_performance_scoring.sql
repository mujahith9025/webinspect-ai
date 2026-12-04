-- Phase 5: Performance metrics (Lab + CrUX Field), scoring breakdown ledger, PSI cache, and Realtime

-- 1. Extend audits with deterministic scoring ledger & site-wide blocker cap metadata
alter table public.audits
  add column if not exists scoring_breakdown jsonb,
  add column if not exists site_blocker_reason text;

-- 2. Performance metrics per page + strategy (mobile / desktop), Lab vs CrUX Field strictly separated
create table if not exists public.performance_metrics (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  page_id uuid references public.pages(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  guest_token_hash text,
  target_url text not null,
  strategy text not null check (strategy in ('mobile','desktop')),
  status text not null check (status in ('measured','not_measured')),
  not_measured_reason text,
  lighthouse_version text,
  performance_score integer check (performance_score is null or (performance_score between 0 and 100)),
  -- Simulated Lab metrics (Lighthouse)
  lab_lcp_ms double precision,
  lab_cls double precision,
  lab_tbt_ms double precision,
  lab_fcp_ms double precision,
  lab_speed_index_ms double precision,
  -- Real-User CrUX Field telemetry (null unless loadingExperience present; never equated with lab)
  field_available boolean not null default false,
  field_lcp_ms double precision,
  field_inp_ms double precision,
  field_cls double precision,
  field_overall_category text,
  resources jsonb not null default '{}'::jsonb,
  source text not null default 'psi-v5',
  fetched_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists perf_metrics_audit_url_strategy_uniq
  on public.performance_metrics (audit_id, target_url, strategy);

create index if not exists perf_metrics_audit_id_idx on public.performance_metrics (audit_id);
create index if not exists perf_metrics_page_id_idx on public.performance_metrics (page_id);
create index if not exists perf_metrics_user_id_idx on public.performance_metrics (user_id);
create index if not exists perf_metrics_guest_hash_idx
  on public.performance_metrics (guest_token_hash) where guest_token_hash is not null;

alter table public.performance_metrics enable row level security;

revoke all on public.performance_metrics from anon;
grant select, insert, update, delete on public.performance_metrics to authenticated;

create policy "perf_metrics_select_own" on public.performance_metrics
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "perf_metrics_insert_own" on public.performance_metrics
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "perf_metrics_update_own" on public.performance_metrics
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "perf_metrics_delete_own" on public.performance_metrics
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 3. Server-only PSI cache fallback (strict RLS locked to service role)
create table if not exists public.psi_cache (
  cache_key text primary key,
  target_url text not null,
  strategy text not null check (strategy in ('mobile','desktop')),
  lighthouse_version text,
  payload jsonb not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists psi_cache_expires_idx on public.psi_cache (expires_at);

alter table public.psi_cache enable row level security;
revoke all on public.psi_cache from anon, authenticated;

-- 4. Enable Realtime publication for performance_metrics
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.performance_metrics;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
