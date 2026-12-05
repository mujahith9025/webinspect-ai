-- Phase 15: Ask Your Audit enquiry history, saved questions, citations, and unexecuted action drafts

create table if not exists public.audit_enquiries (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  compare_audit_id uuid references public.audits(id) on delete set null,
  user_id uuid references auth.users(id) on delete cascade,
  guest_token_hash text,
  question text not null check (char_length(trim(question)) between 1 and 800),
  answer_entries jsonb not null default '[]'::jsonb,
  citations jsonb not null default '[]'::jsonb,
  action_drafts jsonb not null default '[]'::jsonb,
  tool_calls jsonb not null default '[]'::jsonb,
  is_missing_data boolean not null default false,
  is_saved boolean not null default false,
  source_channel text not null default 'web'
    check (source_channel in ('web', 'slack', 'discord', 'teams', 'api')),
  prompt_version text not null default 'ask_v1',
  model_used text,
  generation_mode text not null default 'deterministic_fallback'
    check (generation_mode in ('ai_gateway', 'deterministic_fallback')),
  tokens_used integer check (tokens_used is null or tokens_used >= 0),
  estimated_cost_usd numeric(10, 6),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint audit_enquiries_owner_or_guest check (
    (user_id is not null) or (guest_token_hash is not null)
  )
);

create index if not exists audit_enquiries_user_created_idx
  on public.audit_enquiries (user_id, created_at desc)
  where user_id is not null;

create index if not exists audit_enquiries_audit_saved_idx
  on public.audit_enquiries (audit_id, is_saved, created_at desc);

create index if not exists audit_enquiries_guest_created_idx
  on public.audit_enquiries (guest_token_hash, created_at desc)
  where guest_token_hash is not null;

alter table public.audit_enquiries enable row level security;

revoke all on public.audit_enquiries from anon;

grant select, insert, update, delete on public.audit_enquiries to authenticated;

create policy "audit_enquiries_select_own" on public.audit_enquiries
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "audit_enquiries_insert_own" on public.audit_enquiries
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "audit_enquiries_update_own" on public.audit_enquiries
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "audit_enquiries_delete_own" on public.audit_enquiries
  for delete to authenticated
  using ((select auth.uid()) = user_id);
