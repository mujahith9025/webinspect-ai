-- PHASE 13: AI SEARCH READINESS TELEMETRY & STATIC VS RENDERED SNAPSHOTS

alter table public.audits
  add column if not exists robots_txt_raw text,
  add column if not exists robots_txt_status integer,
  add column if not exists llms_txt_probe jsonb;

alter table public.pages
  add column if not exists static_visible_text text,
  add column if not exists static_word_count integer,
  add column if not exists static_headings jsonb not null default '[]'::jsonb;
