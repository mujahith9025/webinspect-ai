-- Automatically propagate org_id from parent audit/project on child row inserts when org_id is omitted
create or replace function public.inherit_audit_org_id()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_org_id uuid;
begin
  if new.org_id is null and new.audit_id is not null then
    select a.org_id into v_org_id
    from public.audits a
    where a.id = new.audit_id;
    new.org_id := v_org_id;
  end if;
  return new;
end;
$$;

create or replace function public.inherit_project_org_id()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_org_id uuid;
begin
  if new.org_id is null and new.project_id is not null then
    select p.org_id into v_org_id
    from public.projects p
    where p.id = new.project_id;
    new.org_id := v_org_id;
  end if;
  return new;
end;
$$;

do $$
declare
  v_tbl text;
  v_audit_children text[] := array[
    'pages', 'links', 'images', 'findings', 'scores',
    'performance_metrics', 'finding_comments', 'ai_explanations',
    'reports', 'report_shares', 'audit_enquiries'
  ];
  v_proj_children text[] := array[
    'audits', 'schedules', 'schedule_runs', 'alert_rules', 'alert_events', 'repo_links', 'issue_links'
  ];
begin
  foreach v_tbl in array v_audit_children loop
    execute format('drop trigger if exists %I_inherit_org_id on public.%I', v_tbl, v_tbl);
    execute format(
      'create trigger %I_inherit_org_id before insert on public.%I for each row execute function public.inherit_audit_org_id()',
      v_tbl, v_tbl
    );
  end loop;

  foreach v_tbl in array v_proj_children loop
    execute format('drop trigger if exists %I_inherit_org_id on public.%I', v_tbl, v_tbl);
    execute format(
      'create trigger %I_inherit_org_id before insert on public.%I for each row execute function public.inherit_project_org_id()',
      v_tbl, v_tbl
    );
  end loop;
end $$;
