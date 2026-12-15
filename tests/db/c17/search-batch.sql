-- c17 (m79) list search: public.eps_search_candidates_batch answers each name exactly as the single search does
-- (same people, order, match details and other profiles), hints only rule people out and say why, and the call keeps
-- the single search's access checks and limits.
-- Disposable replica only (development/c17/fresh-replica.sh). Synthetic people only (made-up names that no real person
-- has); rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
create temp table c17_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C17_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c17_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.batch(p_names jsonb,p_options jsonb default '{}') returns jsonb language sql as $$
 select pg_temp.as_user('c17b0000-0000-4000-8000-0000000000aa',format('select public.eps_search_candidates_batch(%L::jsonb,%L::jsonb)',p_names,p_options))
$$;
-- The error code a call fails with (null when it does not fail).
create function pg_temp.fails(p_user uuid,p_names jsonb,p_options jsonb default '{}') returns text language plpgsql as $$begin
 perform pg_temp.as_user(p_user,format('select public.eps_search_candidates_batch(%L::jsonb,%L::jsonb)',p_names,p_options));
 return null;
exception when others then return sqlerrm;
end$$;
create function pg_temp.single(q text) returns jsonb language sql as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',x->>'id','match',x->'match','other',x->'other_profiles') order by n),'[]')
 from jsonb_array_elements(pg_temp.as_user('c17b0000-0000-4000-8000-0000000000aa',format('select public.eps_search_candidates(%L::jsonb)',jsonb_build_object('q',q,'limit',3)))->'data')
  with ordinality t(x,n) where (x->'match'->>'tier')::int<5
$$;
create function pg_temp.options(p_block jsonb) returns jsonb language sql as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',o->>'candidate_id','match',o->'match','other',o->'other_profiles') order by n),'[]')
 from jsonb_array_elements(p_block->'options') with ordinality t(o,n)
$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email)values
 ('c17b0000-0000-4000-8000-0000000000aa','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c17-batch-reader@example.invalid'),
 ('c17b0000-0000-4000-8000-0000000000bb','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c17-batch-nocast@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c17b0000-0000-4000-8000-0000000000aa',c from unnest(array['cast.read','projects.read','workspaces.read'])c;
insert into public.app_capability_grants(principal_id,capability) select 'c17b0000-0000-4000-8000-0000000000bb',c from unnest(array['projects.read'])c;
insert into public.projects(id,name) values('c17b0000-0000-4000-8000-00000000c001','C17B project');
insert into public.project_memberships(project_id,principal_id,can_write) values('c17b0000-0000-4000-8000-00000000c001','c17b0000-0000-4000-8000-0000000000aa',false);
insert into eps.workspaces(id,project_id,draft_revision) values('c17b0000-0000-4000-8000-00000000d001','c17b0000-0000-4000-8000-00000000c001',1);
insert into eps.roles(id,workspace_id,name,requirements,sort_order,cast_filters) values
 ('c17b0000-0000-4000-8000-0000000e0101','c17b0000-0000-4000-8000-00000000d001','Daughter','{}',0,'{"gender":["female"]}');
set local session_replication_role=origin;

-- Synthetic people (made-up names): n, name, gender, age band, source casting id, minutes old.
create temp table c17_people(n integer,name text,gender text,age text,src text,mins integer);
insert into c17_people values
 (1,'Zorvan Kelthis','Male','Age 25-34',null,10),
 (2,'Zorvan Kelthis','Male','Age 25-34, Age 35-44',null,20),   -- same person as 1 (name + gender + band)
 (3,'Zorvan Kelthis','Female','Age 25-34',null,30),             -- a different person (gender)
 (4,'Quillon Ardemis','Female','Age 18-24',null,40),
 (5,'Taveno Prusk','Male','Age 55-64',null,50),
 (6,'Taveno Prusk','Male','Age 18-24',null,60),                 -- a different person (no band overlaps)
 (7,'Merilyn Oxtave','Female','Age 25-34','c17b-src-1',70),
 (8,'Xandrel Fumio','Male','Child',null,80);
insert into eps.candidates(id,casting_id,source_casting_id,facts,source_kind,created_by,created_at)
select ('c17b1000-0000-4000-8000-'||lpad(p.n::text,12,'0'))::uuid,'C17B-T-'||p.n,p.src,
 jsonb_build_object('name',p.name,'casting_id','C17B-T-'||p.n,'stated_gender',p.gender,'age_or_range',p.age,'languages','[]'::jsonb,'accents','[]'::jsonb),
 'archive','c17b0000-0000-4000-8000-0000000000aa',now()-make_interval(mins=>p.mins)
from c17_people p;
select count(eps.refresh_candidate_projection(id)) from eps.candidates where id::text like 'c17b1000%' \g /dev/null

do $test$declare r jsonb;b jsonb;q text;p text:='c17b1000-0000-4000-8000-';ws uuid:='c17b0000-0000-4000-8000-00000000d001';role uuid:='c17b0000-0000-4000-8000-0000000e0101';begin
 perform pg_temp.ok('setup:fit-values',(select count(*) from eps.candidate_fit_values where candidate_id::text like 'c17b1000%')=8);
 -- 1. Each name is answered as the single search answers it (first rows at tiers 0-4), in the order given.
 r:=pg_temp.batch('["Zorvan Kelthis","Quillon Ardemis","Taveno Prusk","Merilyn Oxtave","zorvan","Xandrel","Zorvan Kelthis","Qullon Ardemis","c17b-src-1"]');
 perform pg_temp.ok('shape:one-block-per-name',jsonb_array_length(r->'data')=9,r);
 foreach q in array array['Zorvan Kelthis','Quillon Ardemis','Taveno Prusk','Merilyn Oxtave','zorvan','Xandrel','Qullon Ardemis','c17b-src-1'] loop
  b:=(select x from jsonb_array_elements(r->'data') x where x->>'name'=q limit 1);
  perform pg_temp.ok('same-as-single:'||q,pg_temp.options(b)=pg_temp.single(q),jsonb_build_object('batch',pg_temp.options(b),'single',pg_temp.single(q)));
  perform pg_temp.ok('confidence:'||q,b->>'confidence'=coalesce(b->'options'->0->'match'->>'confidence','not_found'),b);
 end loop;
 perform pg_temp.ok('order:as-given',(select array_agg(x->>'name' order by n) from jsonb_array_elements(r->'data') with ordinality t(x,n))
  =array['Zorvan Kelthis','Quillon Ardemis','Taveno Prusk','Merilyn Oxtave','zorvan','Xandrel','Zorvan Kelthis','Qullon Ardemis','c17b-src-1']);
 perform pg_temp.ok('repeat:same-answer',r->'data'->0=r->'data'->6);
 -- 2. One option per person: 1 and 2 are one group (the other profile listed), 3 is a namesake of another gender.
 b:=r->'data'->0;
 perform pg_temp.ok('group:one-option',jsonb_array_length(b->'options')=2 and b->'options'->0->'match'->>'duplicate_group' is not null
  and jsonb_array_length(b->'options'->0->'other_profiles')=1,b);
 perform pg_temp.ok('group:namesake-check',b->>'confidence'='check',b);
 perform pg_temp.ok('unique:matched',r->'data'->1->>'confidence'='matched' and r->'data'->1->'options'->0->>'candidate_id'=p||'000000000004',r->'data'->1);
 -- 3. Compact card fields.
 perform pg_temp.ok('card:fields',(select bool_and(o?&array['candidate_id','name','name_ar','gender','age_band','tape_count','thumbnail_asset_id','match','other_profiles'])
  from jsonb_array_elements(r->'data') x cross join jsonb_array_elements(x->'options') o));
 perform pg_temp.ok('card:values',r->'data'->1->'options'->0->>'gender'='Female' and r->'data'->1->'options'->0->>'age_band'='Age 18-24'
  and (r->'data'->1->'options'->0->>'tape_count')::int=0,r->'data'->1->'options'->0);
 -- 4. Not in the library: no options, not_found.
 r:=pg_temp.batch('[{"ref":"row-9","name":"Pellumir Vasquorith"}]');
 perform pg_temp.ok('none:empty',r->'data'->0->>'confidence'='not_found' and r->'data'->0->'options'='[]' and r->'data'->0->'ref'='"row-9"',r);
 -- 5. Hints only rule people out, and say why.
 r:=pg_temp.batch('[{"ref":1,"name":"Zorvan Kelthis","gender":"female"}]');
 perform pg_temp.ok('hint:gender-kept',jsonb_array_length(r->'data'->0->'options')=1 and r->'data'->0->'options'->0->>'candidate_id'=p||'000000000003',r);
 perform pg_temp.ok('hint:gender-excluded',r->'data'->0->'excluded'->0->'excluded_by'='["gender"]'
  and r->'data'->0->'excluded'->0->>'candidate_id' in(p||'000000000001',p||'000000000002'),r);
 perform pg_temp.ok('hint:gender-decides',r->'data'->0->>'confidence'='matched' and r->'data'->0->'ref'='1',r);
 r:=pg_temp.batch('[{"name":"Taveno Prusk","age":"20"},{"name":"Taveno Prusk","age":"Age 55-64"},{"name":"Taveno Prusk","age":"mid thirties"},{"name":"Taveno Prusk","gender":"x"}]');
 perform pg_temp.ok('hint:age-young',r->'data'->0->'options'->0->>'candidate_id'=p||'000000000006' and jsonb_array_length(r->'data'->0->'options')=1
  and r->'data'->0->'excluded'->0->>'candidate_id'=p||'000000000005' and r->'data'->0->'excluded'->0->'excluded_by'='["age"]',r->'data'->0);
 perform pg_temp.ok('hint:age-band',r->'data'->1->'options'->0->>'candidate_id'=p||'000000000005' and jsonb_array_length(r->'data'->1->'options')=1,r->'data'->1);
 perform pg_temp.ok('hint:age-unread',r->'data'->2->'hints_ignored'='["age"]' and jsonb_array_length(r->'data'->2->'options')=2 and r->'data'->2->'excluded'='[]',r->'data'->2);
 perform pg_temp.ok('hint:gender-unread',r->'data'->3->'hints_ignored'='["gender"]' and jsonb_array_length(r->'data'->3->'options')=2,r->'data'->3);
 r:=pg_temp.batch('[{"name":"Merilyn Oxtave","casting_id":"C17B-OTHER"},{"name":"Merilyn Oxtave","casting_id":"c17b-src-1"},{"name":"Merilyn Oxtave","casting_id":"c17b-t-7"}]');
 perform pg_temp.ok('hint:casting-other',r->'data'->0->'options'='[]' and r->'data'->0->'excluded'->0->'excluded_by'='["casting_id"]' and r->'data'->0->>'confidence'='not_found',r->'data'->0);
 perform pg_temp.ok('hint:casting-source',r->'data'->1->'options'->0->>'candidate_id'=p||'000000000007',r->'data'->1);
 perform pg_temp.ok('hint:casting-own',r->'data'->2->'options'->0->>'candidate_id'=p||'000000000007',r->'data'->2);
 r:=pg_temp.batch(jsonb_build_array(jsonb_build_object('name','Zorvan Kelthis','role_id',role)),jsonb_build_object('workspace_id',ws));
 perform pg_temp.ok('hint:role',r->'data'->0->'options'->0->>'candidate_id'=p||'000000000003' and r->'data'->0->'excluded'->0->'excluded_by'='["role"]',r);
 r:=pg_temp.batch('["Zorvan Kelthis"]',jsonb_build_object('workspace_id',ws,'role_id',role));
 perform pg_temp.ok('hint:role-for-all',r->'data'->0->'options'->0->>'candidate_id'=p||'000000000003' and jsonb_array_length(r->'data'->0->'options')=1,r);
 -- 6. max_options.
 r:=pg_temp.batch('["Zorvan Kelthis"]','{"max_options":1}');
 perform pg_temp.ok('max-options',jsonb_array_length(r->'data'->0->'options')=1,r);
 -- 7. Bad input and access.
 perform pg_temp.ok('input:empty',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa','[]') like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:not-array',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa','{"name":"x"}') like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:101',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa',(select jsonb_agg('Zorvan'::text) from generate_series(1,101))) like 'PAYLOAD_TOO_LARGE%');
 perform pg_temp.ok('input:100-ok',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa',(select jsonb_agg('Zorvan '||g) from generate_series(1,100) g)) is null);
 perform pg_temp.ok('input:number',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa','[42]') like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:blank',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa','["  "]') like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:unknown-key',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa','[{"name":"x","phone":"1"}]') like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:long-name',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa',jsonb_build_array(repeat('z',201))) like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:max-options',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa','["x"]','{"max_options":4}') like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:unknown-option',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa','["x"]','{"limit":4}') is not null);
 perform pg_temp.ok('input:role-needs-workspace',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa',jsonb_build_array(jsonb_build_object('name','x','role_id',role))) like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:role-elsewhere',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa',jsonb_build_array(jsonb_build_object('name','x','role_id','c17b0000-0000-4000-8000-0000000e0999')),
  jsonb_build_object('workspace_id',ws)) like 'RESOURCE_NOT_FOUND%');
 perform pg_temp.ok('access:no-cast-read',pg_temp.fails('c17b0000-0000-4000-8000-0000000000bb','["Zorvan Kelthis"]') is not null);
 perform pg_temp.ok('access:workspace',pg_temp.fails('c17b0000-0000-4000-8000-0000000000aa','["x"]','{"workspace_id":"c17b0000-0000-4000-8000-00000000d999"}') like 'RESOURCE_NOT_FOUND%');
 -- 8. Grants, owners, time budget.
 perform pg_temp.ok('grants',has_function_privilege('authenticated','public.eps_search_candidates_batch(jsonb,jsonb)','execute')
  and not has_function_privilege('anon','public.eps_search_candidates_batch(jsonb,jsonb)','execute')
  and not has_function_privilege('authenticated','eps.cast_library_scored_batch(text[])','execute')
  and not has_function_privilege('authenticated','eps.cast_age_hint_span(text)','execute'));
 perform pg_temp.ok('owners',(select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_search_candidates_batch(jsonb,jsonb)'::regprocedure)='eps_cast_owner'
  and (select pg_get_userbyid(proowner) from pg_proc where oid='eps.cast_library_scored_batch(text[])'::regprocedure)='eps_appearance_owner');
 perform pg_temp.ok('budget',exists(select 1 from pg_proc where oid='public.eps_search_candidates_batch(jsonb,jsonb)'::regprocedure and 'statement_timeout=20s'=any(proconfig)));
 perform pg_temp.ok('security-definer',(select prosecdef from pg_proc where oid='public.eps_search_candidates_batch(jsonb,jsonb)'::regprocedure)
  and (select proconfig from pg_proc where oid='public.eps_search_candidates_batch(jsonb,jsonb)'::regprocedure)@>array['search_path=""']);
end$test$;
select json_build_object('result','passed','checks',(select count(*) from c17_result))::text;
rollback;
