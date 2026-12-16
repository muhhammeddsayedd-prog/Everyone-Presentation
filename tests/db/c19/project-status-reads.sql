-- c19 (m82) light project status: public.eps_workspace_role_counts and public.eps_workspace_slide_roster.
-- A synthetic 162-person presentation (36 roles, 108 slots) like Floward NY: both reads agree with the summary and with
-- list_assignments (same people, same order), names follow cast.read, a person who is not on the project (or has no
-- workspaces.read) is refused, and each read is timed (target < 1 s).
-- Disposable replica only (development/c17/fresh-replica.sh + m82). Synthetic rows; rolled back; the last line is one
-- JSON result.
\set ON_ERROR_STOP on
begin;
create temp table c19_result(key text primary key,value jsonb not null);
grant all on c19_result to public;
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C19_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c19_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
exception when others then execute 'reset role';raise;
end$$;
create function pg_temp.fails(p_user uuid,p_sql text) returns text language plpgsql as $$begin
 perform pg_temp.as_user(p_user,p_sql);return null;
exception when others then return sqlerrm;
end$$;
-- Milliseconds for one call as this user (the best of three, after one warm-up call).
create function pg_temp.ms(p_user uuid,p_sql text) returns numeric language plpgsql as $$declare t0 timestamptz;best numeric:=1e9;begin
 perform pg_temp.as_user(p_user,p_sql);
 for i in 1..3 loop t0:=clock_timestamp();perform pg_temp.as_user(p_user,p_sql);best:=least(best,extract(epoch from clock_timestamp()-t0)*1000);end loop;
 return round(best,1);
end$$;
create function pg_temp.id(p_prefix text,p_n integer) returns uuid language sql immutable as $$
 select (p_prefix||'-0000-4000-8000-'||lpad(p_n::text,12,'0'))::uuid
$$;

-- People: reader (member, cast.read), nocast (member, no cast.read), outsider (cast.read, not a member), noread (member, no workspaces.read).
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) select pg_temp.id('c19a0000',n),'00000000-0000-0000-0000-000000000000','authenticated','authenticated','c19-status-'||n||'@example.invalid' from generate_series(1,4) n;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.id('c19a0000',1),c from unnest(array['projects.read','workspaces.read','cast.read']) c;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.id('c19a0000',2),c from unnest(array['projects.read','workspaces.read']) c;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.id('c19a0000',3),c from unnest(array['projects.read','workspaces.read','cast.read']) c;
insert into public.app_capability_grants(principal_id,capability) select pg_temp.id('c19a0000',4),c from unnest(array['projects.read','cast.read']) c;
insert into public.projects(id,name) values(pg_temp.id('c19b0000',1),'C19 status synthetic project'),(pg_temp.id('c19b0000',2),'C19 status archived project');
update public.projects set archived_at=now() where id=pg_temp.id('c19b0000',2);
insert into public.project_memberships(project_id,principal_id,can_write) select pg_temp.id('c19b0000',p),pg_temp.id('c19a0000',u),true from generate_series(1,2) p cross join unnest(array[1,2,4]) u;
insert into eps.workspaces(id,project_id,draft_revision) values(pg_temp.id('c19c0000',1),pg_temp.id('c19b0000',1),3),(pg_temp.id('c19c0000',2),pg_temp.id('c19b0000',2),3);
-- 36 roles (role 36 archived), 3 slots each (slot 3 of role 2 archived, slot 2 of role 5 hidden), 4 open questions in role 1.
insert into eps.roles(id,workspace_id,name,headcount,sort_order,requirements,clarifications,archived_at)
select pg_temp.id('c19d0000',n),pg_temp.id('c19c0000',1),'C19 role '||n,case when n=3 then null else 3 end,37-n,'{}'::jsonb,
 case when n=1 then '[{"resolved":false},{"resolved":false},{"resolved":true},{}]'::jsonb else '[]'::jsonb end,case when n=36 then now() end
from generate_series(1,36) n;
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order,hidden,archived_at)
select pg_temp.id('c19e0000',(r-1)*3+k),pg_temp.id('c19c0000',1),pg_temp.id('c19d0000',r),k,'Option '||k,4-k,(r=5 and k=2),case when r=2 and k=3 then now() end
from generate_series(1,36) r cross join generate_series(1,3) k;
-- 162 people in the pool; 160 cast once (slots 1..105 get 1 or 2 people), 2 in the pool only.
insert into eps.candidates(id,casting_id,facts,source_kind,created_by)
select pg_temp.id('c19f0000',n),'C19S-'||n,jsonb_build_object('name','Synthetic Person '||n,'casting_id','C19S-'||n),'manual',pg_temp.id('c19a0000',1) from generate_series(1,162) n;
insert into eps.workspace_candidates(id,workspace_id,candidate_id,portrait_asset_id,portrait_source,portrait_crop,media_selection_state)
select pg_temp.id('c1910000',n),pg_temp.id('c19c0000',1),pg_temp.id('c19f0000',n),
 case when n%3=0 then pg_temp.id('c1920000',n) end,case when n%3=0 then 'frame' end,case when n%6=0 then '{"zoom":1.6}'::jsonb end,
 case when n%3=0 then 'pinned' when n=7 then 'intentionally_empty' else 'unset' end
from generate_series(1,162) n;
-- Person n on slot ((n-1) % 100)+1: slots 1..60 hold two people, slots 101..105 stay open; slot 6 (archived) holds 6 and 106.
-- Lanes: n%2=0 picked; n%5=0 final (also picked); n%10=0 the Main; slot of role 2 archived slot gets one (left out).
insert into eps.assignments(id,workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,final_included,sort_order,archived_at)
select pg_temp.id('c1930000',n),pg_temp.id('c19c0000',1),pg_temp.id('c19e0000',((n-1)%100)+1),pg_temp.id('c1910000',n),
 case when n%10=0 then 'main' when n%5=0 then 'backup' else 'option' end,n%2=0 or n%5=0,n%5=0,1000-n,case when n=160 then now() end
from generate_series(1,160) n;
set local session_replication_role=origin;

do $test$declare reader uuid:=pg_temp.id('c19a0000',1);nocast uuid:=pg_temp.id('c19a0000',2);outsider uuid:=pg_temp.id('c19a0000',3);noread uuid:=pg_temp.id('c19a0000',4);
 ws uuid:=pg_temp.id('c19c0000',1);counts jsonb;roster jsonb;summary jsonb;listed jsonb:='[]'::jsonb;page jsonb;cursor text;bad integer;e text;
 role1 jsonb;role2 jsonb;role5 jsonb;people jsonb;begin
 counts:=pg_temp.as_user(reader,format('select public.eps_workspace_role_counts(%L)',ws));
 roster:=pg_temp.as_user(reader,format('select public.eps_workspace_slide_roster(%L)',ws));
 summary:=pg_temp.as_user(reader,format('select public.eps_get_workspace_summary(%L)',ws));
 -- 1. Role counts: active roles in casting order, totals equal the summary's.
 perform pg_temp.ok('counts:roles',jsonb_array_length(counts->'roles')=35,jsonb_build_object('roles',jsonb_array_length(counts->'roles')));
 perform pg_temp.ok('counts:order',counts->'roles'->0->>'name'='C19 role 35' and counts->'roles'->34->>'name'='C19 role 1');
 perform pg_temp.ok('counts:open-slots=summary',(select sum((x->>'open_slots')::int) from jsonb_array_elements(counts->'roles') x)=(summary->>'open_slot_count')::int,
  jsonb_build_object('roles',(select sum((x->>'open_slots')::int) from jsonb_array_elements(counts->'roles') x),'summary',summary->'open_slot_count'));
 perform pg_temp.ok('counts:lanes=summary',
  (select sum((x->'people'->>'pool')::int) from jsonb_array_elements(counts->'roles') x)=(summary->'assignment_count'->>'shortlist')::int
  and (select sum((x->'people'->>'picked')::int) from jsonb_array_elements(counts->'roles') x)=(summary->'assignment_count'->>'selection')::int
  and (select sum((x->'people'->>'final')::int) from jsonb_array_elements(counts->'roles') x)=(summary->'assignment_count'->>'final')::int,summary->'assignment_count');
 select x into role1 from jsonb_array_elements(counts->'roles') x where x->>'name'='C19 role 1';
 select x into role2 from jsonb_array_elements(counts->'roles') x where x->>'name'='C19 role 2';
 select x into role5 from jsonb_array_elements(counts->'roles') x where x->>'name'='C19 role 5';
 perform pg_temp.ok('counts:open-questions',(role1->>'open_questions')::int=3,role1);
 perform pg_temp.ok('counts:role1',(role1->>'slots')::int=3 and (role1->>'open_slots')::int=0 and role1->'people'->>'pool'='6',role1);
 perform pg_temp.ok('counts:archived-slot-left-out',(role2->>'slots')::int=2,role2);
 perform pg_temp.ok('counts:hidden',(role5->>'hidden_slots')::int=1,role5);
 perform pg_temp.ok('counts:headcount-null',(select x->'headcount' from jsonb_array_elements(counts->'roles') x where x->>'name'='C19 role 3')='null'::jsonb);
 perform pg_temp.ok('counts:mains',(select sum((x->>'mains')::int) from jsonb_array_elements(counts->'roles') x)=15);
 -- 2. Slide roster: every active slot once; its people are list_assignments' rows in the same order.
 perform pg_temp.ok('roster:slides',jsonb_array_length(roster->'slides')=104,jsonb_build_object('slides',jsonb_array_length(roster->'slides')));
 loop
  page:=pg_temp.as_user(reader,format('select public.eps_list_assignments(%L,%L,%L,100)',ws,'shortlist',cursor));
  listed:=listed||(select coalesce(jsonb_agg(x->'id'),'[]'::jsonb) from jsonb_array_elements(page->'data') x);
  cursor:=page->'page'->>'next_cursor';exit when cursor is null;
 end loop;
 select jsonb_agg(p->'assignment_id' order by s.n,p.n) into people from jsonb_array_elements(roster->'slides') with ordinality s(x,n),jsonb_array_elements(s.x->'people') with ordinality p(p,n);
 perform pg_temp.ok('roster:same-as-list-assignments',people=listed,jsonb_build_object('roster',jsonb_array_length(people),'listed',jsonb_array_length(listed)));
 perform pg_temp.ok('roster:people',jsonb_array_length(people)=157);
 select count(*) into bad from jsonb_array_elements(roster->'slides') s,jsonb_array_elements(s->'people') p
  join eps.assignments a on a.id=(p->>'assignment_id')::uuid join eps.workspace_candidates w on w.id=a.workspace_candidate_id
  where p->>'candidate_id'<>w.candidate_id::text or p->>'workspace_candidate_id'<>w.id::text or p->>'name' is distinct from (select c.facts->>'name' from eps.candidates c where c.id=w.candidate_id)
   or p->>'lane'<>case when a.final_included then 'final' when a.shortlist_included then 'picked' else 'pool' end
   or (p->'position')<>case when a.final_included then to_jsonb(a.position) else 'null'::jsonb end
   or (p->>'picture_chosen')::boolean<>(w.portrait_asset_id is not null and w.media_selection_state='pinned')
   or p->>'picture_state'<>w.media_selection_state or (p->>'framed')::boolean<>(w.portrait_crop is not null);
 perform pg_temp.ok('roster:fields',bad=0,jsonb_build_object('differ',bad));
 perform pg_temp.ok('roster:names-readable',roster->'names_readable'='true'::jsonb);
 perform pg_temp.ok('roster:hidden-slide',(select count(*) from jsonb_array_elements(roster->'slides') s where (s->>'hidden')::boolean)=1);
 perform pg_temp.ok('roster:open-slides',(select count(*) from jsonb_array_elements(roster->'slides') s where s->'people'='[]'::jsonb)=(summary->>'open_slot_count')::int);
 -- 3. Without cast.read: same slides, no names.
 roster:=pg_temp.as_user(nocast,format('select public.eps_workspace_slide_roster(%L)',ws));
 perform pg_temp.ok('nocast:no-names',roster->'names_readable'='false'::jsonb
  and not exists(select 1 from jsonb_array_elements(roster->'slides') s,jsonb_array_elements(s->'people') p where p->'name'<>'null'::jsonb)
  and (select count(*) from jsonb_array_elements(roster->'slides') s,jsonb_array_elements(s->'people') p)=157);
 perform pg_temp.ok('nocast:counts',pg_temp.as_user(nocast,format('select public.eps_workspace_role_counts(%L)',ws))=counts);
 -- 4. Refusals: not a member, no workspaces.read, archived project, unknown workspace.
 foreach e in array array['eps_workspace_role_counts','eps_workspace_slide_roster'] loop
  perform pg_temp.ok('refuse:outsider:'||e,pg_temp.fails(outsider,format('select public.%I(%L)',e,ws)) like 'RESOURCE_NOT_FOUND%',to_jsonb(pg_temp.fails(outsider,format('select public.%I(%L)',e,ws))));
  perform pg_temp.ok('refuse:noread:'||e,pg_temp.fails(noread,format('select public.%I(%L)',e,ws)) like 'CAPABILITY_REQUIRED%',to_jsonb(pg_temp.fails(noread,format('select public.%I(%L)',e,ws))));
  perform pg_temp.ok('refuse:archived-project:'||e,pg_temp.fails(reader,format('select public.%I(%L)',e,pg_temp.id('c19c0000',2))) like 'RESOURCE_NOT_FOUND%');
  perform pg_temp.ok('refuse:unknown:'||e,pg_temp.fails(reader,format('select public.%I(%L)',e,pg_temp.id('c19c0000',9))) like 'RESOURCE_NOT_FOUND%');
  perform pg_temp.ok('refuse:null:'||e,pg_temp.fails(reader,format('select public.%I(null)',e)) like 'RESOURCE_NOT_FOUND%');
 end loop;
 -- The inner readers (policies true) are not callable by anyone but the checked wrappers' owner.
 perform pg_temp.ok('refuse:inner',pg_temp.fails(reader,format('select eps.status_role_counts(%L)',ws)) like 'permission denied%'
  and pg_temp.fails(reader,format('select eps.status_slide_roster(%L,true)',ws)) like 'permission denied%'
  and not has_function_privilege('service_role','eps.status_slide_roster(uuid,boolean)','execute')
  and has_function_privilege('eps_review_owner','eps.status_slide_roster(uuid,boolean)','execute'));
 perform pg_temp.ok('refuse:anon',not has_function_privilege('anon','public.eps_workspace_role_counts(uuid)','execute') and not has_function_privilege('anon','public.eps_workspace_slide_roster(uuid)','execute'));
 -- 5. Owners and time budget.
 perform pg_temp.ok('owners',(select bool_and(pg_get_userbyid(proowner)='eps_review_owner' and prosecdef and 'statement_timeout=8s'=any(proconfig) and proconfig@>array['search_path=""']) from pg_proc
  where oid in('public.eps_workspace_role_counts(uuid)'::regprocedure,'public.eps_workspace_slide_roster(uuid)'::regprocedure))
  and (select bool_and(pg_get_userbyid(proowner)='eps_status_owner' and prosecdef) from pg_proc where oid in('eps.status_role_counts(uuid)'::regprocedure,'eps.status_slide_roster(uuid,boolean)'::regprocedure))
  and exists(select 1 from pg_roles where rolname='eps_status_owner' and not rolcanlogin and not rolbypassrls and not rolsuper));
 -- 6. Time (ms, best of three after a warm-up), as the reader: the two new reads, and the summary for scale.
 perform pg_temp.ok('time',true,jsonb_build_object(
  'role_counts_ms',pg_temp.ms(reader,format('select public.eps_workspace_role_counts(%L)',ws)),
  'slide_roster_ms',pg_temp.ms(reader,format('select public.eps_workspace_slide_roster(%L)',ws)),
  'summary_ms',pg_temp.ms(reader,format('select public.eps_get_workspace_summary(%L)',ws)),
  'roster_bytes',octet_length(pg_temp.as_user(reader,format('select public.eps_workspace_slide_roster(%L)',ws))::text)));
 perform pg_temp.ok('time:under-1s',(select (value->>'role_counts_ms')::numeric<1000 and (value->>'slide_roster_ms')::numeric<1000 from c19_result where key='time'),
  (select value from c19_result where key='time'));
end$test$;
select json_build_object('result','passed','checks',(select count(*) from c19_result),'time',(select value from c19_result where key='time'))::text;
rollback;
