-- PHASE 12: SITE STRUCTURE MAP COLUMNS & GRAPH INDEXES

alter table public.audits
  add column if not exists sitemap_urls text[] not null default array[]::text[];

alter table public.pages
  add column if not exists in_sitemap boolean not null default false;

create index if not exists pages_audit_depth_idx
  on public.pages (audit_id, depth);

create index if not exists links_audit_internal_idx
  on public.links (audit_id, is_external, source_url, target_url);
