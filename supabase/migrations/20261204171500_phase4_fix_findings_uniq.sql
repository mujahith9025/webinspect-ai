-- Phase 4 fix: non-partial unique index on findings (audit_id, finding_fingerprint) for PostgREST ON CONFLICT

drop index if exists public.findings_audit_fingerprint_uniq;
create unique index if not exists findings_audit_fingerprint_uniq
  on public.findings (audit_id, finding_fingerprint);
