-- Phase 7: Grounded AI explanations, fix drafts, feedback, usage cost tracking, and revocable expiring web report share links

alter table public.ai_explanations
  add column if not exists finding_id uuid references public.findings(id) on delete cascade,
  add column if not exists guest_token_hash text,
  add column if not exists explanation_kind text not null default 'executive_summary'
    check (explanation_kind in ('finding','executive_summary','fix_draft')),
  add column if not exists payload jsonb,
  add column if not exists generation_mode text not null default 'ai_gateway'
    check (generation_mode in ('ai_gateway','deterministic_fallback')),
  add column if not exists tokens_used integer check (tokens_used is null or tokens_used >= 0),
  add column if not exists estimated_cost_usd numeric(10,6),
  add column if not exists feedback_helpful boolean,
  add column if not exists feedback_note text,
  add column if not exists feedback_at timestamptz;

create index if not exists ai_explanations_finding_idx
  on public.ai_explanations (finding_id, prompt_version)
  where finding_id is not null;

create index if not exists ai_explanations_audit_kind_idx
  on public.ai_explanations (audit_id, explanation_kind);

create index if not exists ai_explanations_guest_hash_idx
  on public.ai_explanations (guest_token_hash)
  where guest_token_hash is not null;

create table if not exists public.report_shares (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  guest_token_hash text,
  token_hash text not null unique,
  label text not null default 'Private inspection share' check (char_length(trim(label)) between 1 and 120),
  include_ai boolean not null default true,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_accessed_at timestamptz,
  access_count integer not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  constraint report_shares_owner_or_guest check (
    (user_id is not null) or (guest_token_hash is not null)
  )
);

create index if not exists report_shares_audit_idx on public.report_shares (audit_id);
create index if not exists report_shares_user_id_idx on public.report_shares (user_id);
create index if not exists report_shares_guest_hash_idx
  on public.report_shares (guest_token_hash)
  where guest_token_hash is not null;

alter table public.report_shares enable row level security;

create policy "report_shares_select_own" on public.report_shares
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "report_shares_insert_own" on public.report_shares
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "report_shares_update_own" on public.report_shares
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "report_shares_delete_own" on public.report_shares
  for delete to authenticated
  using ((select auth.uid()) = user_id);
