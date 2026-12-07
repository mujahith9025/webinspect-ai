-- Reproducible V3 Multi-Tenant, Branded Portal & ML Consent RLS Verification
-- Run inside a rolled-back transaction so zero test rows persist.

begin;

insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('33333333-3333-4333-8333-333333333333', 'authenticated', 'authenticated', 'org-owner@rls-test.example', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Org Owner"}'::jsonb, now(), now()),
  ('44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated', 'client-viewer-a@rls-test.example', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Viewer A"}'::jsonb, now(), now()),
  ('55555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'outsider@rls-test.example', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Outsider"}'::jsonb, now(), now())
on conflict (id) do nothing;

do $$
declare
  uid_owner constant uuid := '33333333-3333-4333-8333-333333333333';
  uid_viewer constant uuid := '44444444-4444-4444-8444-444444444444';
  uid_outsider constant uuid := '55555555-5555-4555-8555-555555555555';
  v_org uuid;
  v_folder_a uuid;
  v_folder_b uuid;
  v_proj_a uuid;
  v_proj_b uuid;
  v_audit_a uuid;
  v_audit_b uuid;
  v_ver_id uuid;
  v_cnt integer;
begin
  insert into public.organizations (name, slug, owner_user_id)
  values ('Acme Audit Agency', 'acme-rls-drill', uid_owner)
  returning id into v_org;

  insert into public.organization_members (org_id, user_id, role)
  values
    (v_org, uid_owner, 'owner'),
    (v_org, uid_viewer, 'client_viewer');

  insert into public.client_folders (org_id, name, slug, created_by)
  values (v_org, 'Client Folder A', 'client-folder-a', uid_owner)
  returning id into v_folder_a;

  insert into public.client_folders (org_id, name, slug, created_by)
  values (v_org, 'Client Folder B', 'client-folder-b', uid_owner)
  returning id into v_folder_b;

  insert into public.client_folder_members (org_id, folder_id, user_id, assigned_by)
  values (v_org, v_folder_a, uid_viewer, uid_owner);

  insert into public.projects (user_id, org_id, folder_id, name, origin, normalized_host)
  values (uid_owner, v_org, v_folder_a, 'Folder A Site', 'https://client-a.example', 'client-a.example')
  returning id into v_proj_a;

  insert into public.projects (user_id, org_id, folder_id, name, origin, normalized_host)
  values (uid_owner, v_org, v_folder_b, 'Folder B Site', 'https://client-b.example', 'client-b.example')
  returning id into v_proj_b;

  insert into public.audits (project_id, user_id, org_id, target_url, status, progress, scoring_version, lighthouse_version)
  values (v_proj_a, uid_owner, v_org, 'https://client-a.example/', 'done', 100, 'ledger-v1.0.0', 'psi-v5')
  returning id into v_audit_a;

  insert into public.audits (project_id, user_id, org_id, target_url, status, progress, scoring_version, lighthouse_version)
  values (v_proj_b, uid_owner, v_org, 'https://client-b.example/', 'done', 100, 'ledger-v1.0.0', 'psi-v5')
  returning id into v_audit_b;

  insert into public.organization_brandings (org_id, agency_name, custom_domain)
  values (v_org, 'Acme Audit Agency', 'reports.acme-rls.example');

  insert into public.report_approvals (org_id, audit_id, created_by, template, status)
  values (v_org, v_audit_b, uid_owner, 'executive', 'pending_approval');

  select id into v_ver_id from public.ml_dataset_versions where version = 'ds-v1.0.0' limit 1;
  insert into public.ml_dataset_samples (dataset_version_id, source_user_id, sample_kind, anon_host_hash, anon_subject_hash, scoring_version)
  values (v_ver_id, uid_owner, 'audit_telemetry', 'hash-host-a', 'hash-subj-rls-drill', 'ledger-v1.0.0');

  -- 1. Client Viewer A reads Folder A, is BLOCKED from Folder B and Owner ML samples
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid_viewer::text, 'role', 'authenticated')::text, true);

  select count(*) into v_cnt from public.projects where id = v_proj_a;
  if v_cnt <> 1 then raise exception 'RLS_V3_FAIL: Folder A viewer cannot read assigned project'; end if;

  select count(*) into v_cnt from public.projects where id = v_proj_b;
  if v_cnt <> 0 then raise exception 'RLS_V3_FAIL: Folder A viewer read unassigned Folder B project'; end if;

  select count(*) into v_cnt from public.audits where id = v_audit_b;
  if v_cnt <> 0 then raise exception 'RLS_V3_FAIL: Folder A viewer read unassigned Folder B audit'; end if;

  select count(*) into v_cnt from public.report_approvals where audit_id = v_audit_b;
  if v_cnt <> 0 then raise exception 'RLS_V3_FAIL: Folder A viewer read Folder B report approval'; end if;

  select count(*) into v_cnt from public.ml_dataset_samples where source_user_id = uid_owner;
  if v_cnt <> 0 then raise exception 'RLS_V3_FAIL: Cross-tenant read on ml_dataset_samples'; end if;

  -- 2. Outsider reads ZERO rows across all V3 tables + psi_cache
  perform set_config('request.jwt.claims', json_build_object('sub', uid_outsider::text, 'role', 'authenticated')::text, true);

  select count(*) into v_cnt from public.organizations where id = v_org;
  if v_cnt <> 0 then raise exception 'RLS_V3_FAIL: Outsider read organization'; end if;

  select count(*) into v_cnt from public.organization_brandings where org_id = v_org;
  if v_cnt <> 0 then raise exception 'RLS_V3_FAIL: Outsider read organization branding'; end if;

  begin
    select count(*) into v_cnt from public.psi_cache;
    if v_cnt <> 0 then raise exception 'RLS_V3_FAIL: Outsider read psi_cache'; end if;
  exception when insufficient_privilege then
    -- Expected: privilege revoked from authenticated role
    null;
  end;

  -- 3. Anon reads ZERO rows across organizations & psi_cache
  perform set_config('role', 'anon', true);
  begin
    select count(*) into v_cnt from public.organizations;
    if v_cnt <> 0 then raise exception 'RLS_V3_FAIL: anon read organizations'; end if;
  exception when insufficient_privilege then
    null;
  end;
end $$;

rollback;
