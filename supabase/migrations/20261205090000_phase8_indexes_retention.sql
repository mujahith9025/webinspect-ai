-- Phase 8: Composite indexes for query plans, IP rate limits, share expiration, and retention cleanup

create index if not exists usage_events_ip_rate_idx
  on public.usage_events (event_type, ip_hash, created_at desc)
  where ip_hash is not null;

create index if not exists usage_events_user_type_created_idx
  on public.usage_events (user_id, event_type, created_at desc)
  where user_id is not null;

create index if not exists usage_events_guest_type_created_idx
  on public.usage_events (guest_token_hash, event_type, created_at desc)
  where guest_token_hash is not null;

create index if not exists audits_guest_recent_idx
  on public.audits (guest_token_hash, created_at desc)
  where guest_token_hash is not null;

create index if not exists audits_project_created_idx
  on public.audits (project_id, created_at desc);

create index if not exists links_audit_status_idx
  on public.links (audit_id, status);

create index if not exists report_shares_active_expiry_idx
  on public.report_shares (expires_at)
  where revoked_at is null;

-- Server-only retention cleanup helper (executable by postgres / service_role only)
create or replace function public.run_phase8_retention_cleanup()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_psi integer := 0;
  deleted_usage integer := 0;
  deleted_guests integer := 0;
  deleted_shares integer := 0;
begin
  delete from public.psi_cache
  where expires_at < timezone('utc', now());
  get diagnostics deleted_psi = row_count;

  delete from public.usage_events
  where created_at < timezone('utc', now()) - interval '90 days';
  get diagnostics deleted_usage = row_count;

  delete from public.audits
  where is_guest = true
    and user_id is null
    and created_at < timezone('utc', now()) - interval '14 days';
  get diagnostics deleted_guests = row_count;

  delete from public.report_shares
  where (
    revoked_at is not null and revoked_at < timezone('utc', now()) - interval '30 days'
  ) or (
    expires_at < timezone('utc', now()) - interval '30 days'
  );
  get diagnostics deleted_shares = row_count;

  return jsonb_build_object(
    'deleted_psi_cache', deleted_psi,
    'deleted_usage_events', deleted_usage,
    'deleted_guest_audits', deleted_guests,
    'deleted_report_shares', deleted_shares
  );
end;
$$;

revoke all on function public.run_phase8_retention_cleanup() from public, anon, authenticated;
