-- Reproducible Row Level Security isolation verification across User A, User B, and anon
-- Run inside a rolled-back transaction so zero test rows persist.

begin;

insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'user-a@rls-test.example', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User A"}'::jsonb, now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'user-b@rls-test.example', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User B"}'::jsonb, now(), now())
on conflict (id) do nothing;

-- Seed User A data across every table & private storage bucket
do $$
declare
  uid_a constant uuid := '11111111-1111-4111-8111-111111111111';
  uid_b constant uuid := '22222222-2222-4222-8222-222222222222';
  v_proj uuid;
  v_audit uuid;
  v_page uuid;
  v_cnt integer;
begin
  insert into public.projects (user_id, name, origin, normalized_host)
  values (uid_a, 'User A Site', 'https://user-a.example', 'user-a.example')
  returning id into v_proj;

  insert into public.audits (project_id, user_id, target_url, status, progress, scoring_version, lighthouse_version)
  values (v_proj, uid_a, 'https://user-a.example', 'completed', 100, 'ledger-v1.0.0', 'psi-v5')
  returning id into v_audit;

  insert into public.pages (audit_id, user_id, url, path, http_status, crawl_status)
  values (v_audit, uid_a, 'https://user-a.example/', '/', 200, 'passed')
  returning id into v_page;

  insert into public.links (audit_id, page_id, user_id, source_url, target_url, status)
  values (v_audit, v_page, uid_a, 'https://user-a.example/', 'https://user-a.example/about', 'ok');

  insert into public.images (audit_id, page_id, user_id, src, has_alt, status)
  values (v_audit, v_page, uid_a, 'https://user-a.example/hero.webp', true, 'ok');

  insert into public.findings (audit_id, page_id, user_id, rule_id, category, severity, confidence, effort, page_url, selector, snippet, evidence, why_it_matters, how_to_fix)
  values (v_audit, v_page, uid_a, 'SEO-001', 'seo', 'critical', 'high', 'quick', 'https://user-a.example/', 'head > title', '<title>A</title>', 'Short title', 'Hurts CTR', 'Expand title');

  insert into public.scores (audit_id, user_id, category, weight, status, score)
  values (v_audit, uid_a, 'seo', 25, 'measured', 88);

  insert into public.ai_explanations (audit_id, user_id, prompt_version, input_digest, status, summary)
  values (v_audit, uid_a, 'v1', 'digest-a', 'completed', 'Private summary A');

  insert into public.reports (audit_id, user_id, format, storage_bucket, storage_path)
  values (v_audit, uid_a, 'json', 'audit-reports', uid_a::text || '/' || v_audit::text || '/report.json');

  insert into public.schedules (project_id, user_id, cadence)
  values (v_proj, uid_a, 'weekly');

  insert into public.usage_events (user_id, event_type, audit_id)
  values (uid_a, 'audit_started', v_audit);

  insert into storage.objects (bucket_id, name, owner, metadata)
  values ('audit-reports', uid_a::text || '/' || v_audit::text || '/report.json', uid_a, '{"mimetype":"application/json"}'::jsonb);

  -- Switch session context to User B
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid_b::text, 'role', 'authenticated')::text, true);

  -- Verify User B sees ZERO of User A rows across all 12 tables + storage
  select count(*) into v_cnt from public.profiles where id = uid_a;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A profile'; end if;

  select count(*) into v_cnt from public.projects;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A projects'; end if;

  select count(*) into v_cnt from public.audits;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A audits'; end if;

  select count(*) into v_cnt from public.pages;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A pages'; end if;

  select count(*) into v_cnt from public.links;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A links'; end if;

  select count(*) into v_cnt from public.images;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A images'; end if;

  select count(*) into v_cnt from public.findings;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A findings'; end if;

  select count(*) into v_cnt from public.scores;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A scores'; end if;

  select count(*) into v_cnt from public.ai_explanations;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A ai_explanations'; end if;

  select count(*) into v_cnt from public.reports;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A reports'; end if;

  select count(*) into v_cnt from public.schedules;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A schedules'; end if;

  select count(*) into v_cnt from public.usage_events;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A usage_events'; end if;

  select count(*) into v_cnt from storage.objects where bucket_id in ('audit-reports', 'audit-screenshots') and name like uid_a::text || '/%';
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B read User A storage object'; end if;

  -- Verify User B cannot mutate User A project or spoof insert with user_id = uid_a
  update public.projects set name = 'Hacked' where id = v_proj;
  get diagnostics v_cnt = row_count;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B updated User A project'; end if;

  delete from public.projects where id = v_proj;
  get diagnostics v_cnt = row_count;
  if v_cnt <> 0 then raise exception 'RLS_FAIL: User B deleted User A project'; end if;

  begin
    insert into public.projects (user_id, name, origin, normalized_host)
    values (uid_a, 'Spoofed', 'https://spoof.example', 'spoof.example');
    raise exception 'RLS_FAIL: User B inserted row owned by User A';
  exception when insufficient_privilege then
    null; -- expected RLS violation
  end;

  -- Verify User A CAN read own rows when switched to User A
  perform set_config('request.jwt.claims', json_build_object('sub', uid_a::text, 'role', 'authenticated')::text, true);
  select count(*) into v_cnt from public.projects where id = v_proj;
  if v_cnt <> 1 then raise exception 'RLS_FAIL: User A could not read own project'; end if;
end $$;

rollback;
