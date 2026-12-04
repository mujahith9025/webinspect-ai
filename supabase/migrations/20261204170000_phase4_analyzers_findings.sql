-- Phase 4: Five analyzers, passive security hygiene, idempotent findings, evidence bounding boxes & Realtime

-- 1. Extend findings for security hygiene category, info severity, evidence highlight, and idempotency
alter table public.findings drop constraint if exists findings_category_check;
alter table public.findings
  add constraint findings_category_check
  check (category in ('seo','performance','accessibility','links','images','content','security'));

alter table public.findings drop constraint if exists findings_severity_check;
alter table public.findings
  add constraint findings_severity_check
  check (severity in ('critical','high','medium','low','info'));

alter table public.findings
  add column if not exists is_scored boolean not null default true,
  add column if not exists highlight_token text,
  add column if not exists screenshot_path text,
  add column if not exists highlight_rect jsonb,
  add column if not exists source_pages jsonb not null default '[]'::jsonb,
  add column if not exists finding_fingerprint text,
  add column if not exists guest_token_hash text;

create unique index if not exists findings_audit_fingerprint_uniq
  on public.findings (audit_id, finding_fingerprint)
  where finding_fingerprint is not null;

create index if not exists findings_guest_hash_idx
  on public.findings (guest_token_hash)
  where guest_token_hash is not null;

-- 2. Extend links for HEAD/GET check status ('unverified' on bot blocks) and redirect telemetry
alter table public.links drop constraint if exists links_status_check;
alter table public.links
  add constraint links_status_check
  check (status in ('ok','broken','redirect','unverified','not_measured'));

alter table public.links
  add column if not exists redirect_hops jsonb not null default '[]'::jsonb,
  add column if not exists error_reason text;

-- 3. Extend pages to retain HTML + browser-measured DOM telemetry for deterministic analyzer passes
alter table public.pages
  add column if not exists raw_html text,
  add column if not exists rendered_metrics jsonb not null default '{}'::jsonb;

-- 4. Enable Supabase Realtime publication for live findings & analyzer ledger lines
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.findings;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.scores;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
