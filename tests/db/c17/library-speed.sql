-- c17 (m78) Cast Library speed: the page built at once equals the per-row card, the one-pass facet counts equal the
-- m22b counts, the search and facets keep their budgets and nothing new is callable by users.
-- Disposable replica only (development/c17/fresh-replica.sh). Synthetic people only (made-up names); rolled back; the
-- last line is one JSON result. Run as supabase_admin (session_replication_role needs a superuser).
\set ON_ERROR_STOP on
begin;
create temp table c17s_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C17S_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c17s_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
-- The m22b counting (before m78), as the reference.
create function pg_temp.facets_before(p_filters jsonb,p_search jsonb) returns jsonb language sql stable as $$
 with base as materialized (
  select p.candidate_id,p.facet_keys,p.facet_names,eps.appearance_failed_facets(p.facet_keys,p.facet_names,p_filters) failed
  from eps.candidate_search_projection p join eps.candidates c on c.id=p.candidate_id
  where p.active and c.id in(select eps.cast_library_matches(p_search))),
 allowed as (select a.f,a.ordinal from unnest(eps.appearance_facet_keys_allowed()) with ordinality a(f,ordinal)),
 counted as (
  select a.f,a.ordinal,count(b.candidate_id) matched,count(b.candidate_id) filter(where not(a.f=any(b.facet_names))) unknown
  from allowed a left join base b on not exists(select 1 from unnest(b.failed) x where x is distinct from a.f)
  group by a.f,a.ordinal),
 valued as (
  select a.f,substr(k,length(a.f)+2) value,count(distinct b.candidate_id) n
  from allowed a join base b on not exists(select 1 from unnest(b.failed) x where x is distinct from a.f) cross join unnest(b.facet_keys) k
  where k like a.f||':%' group by 1,2),
 ranked as (select v.f,v.value,v.n,row_number() over(partition by v.f order by v.n desc,v.value) position from valued v)
 select jsonb_build_object('total',(select count(*) from base b where cardinality(b.failed)=0),
  'facets',coalesce(jsonb_agg(jsonb_build_object('key',c.f,'matched',c.matched,'unknown',c.unknown,
   'values',coalesce((select jsonb_agg(jsonb_build_object('value',r.value,'count',r.n) order by r.n desc,r.value) from ranked r
     where r.f=c.f and r.position<=case when c.f='tags' then 30 else 100 end),'[]'::jsonb),
   'selected',coalesce(p_filters#>array['facets',c.f],'[]'::jsonb)) order by c.ordinal),'[]'::jsonb))
 from counted c
$$;

insert into auth.users(id,instance_id,aud,role,email)values
 ('c1740000-0000-4000-8000-0000000000aa','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c17-library-speed@example.invalid');
-- 60 people with mixed facts and attributes (city, gender, tags, hair, talent type, Arabic names); a few archived.
insert into eps.candidates(id,casting_id,facts,source_kind,created_by,created_at,archived_at)
select ('c1740000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'C17S-'||n,
 jsonb_build_object('name',(array['Velra','Doskin','Ambrel','Teshu','Corvane'])[1+n%5]||' '||(array['Quist','Moravel','Ilden'])[1+n%3]||' '||n,'casting_id','C17S-'||n,
  'age_or_range',(array['Age 25-34','Age 35-44',null,'Child'])[1+n%4],'stated_gender',(array['Female','Male',null])[1+n%3],
  'languages',(array['[]','["English"]','["Arabic","English"]'])[1+n%3]::jsonb,'accents','[]'::jsonb,'city',(array['Cairo','Dubai',null])[1+n%3]),
 'archive','c1740000-0000-4000-8000-0000000000aa',now()-make_interval(mins=>n),case when n%23=0 then now() end
from generate_series(1,60) n;
insert into eps.candidate_attributes(candidate_id,name_ar,talent_type,tags,hair_colour)
select ('c1740000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,case when n%4=0 then 'فيلرا '||n end,(array['talent','real_family'])[1+n%2],
 case when n%5=0 then '{Dancer,"Stunt Driver"}'::text[] when n%7=0 then '{Singer}'::text[] else '{}'::text[] end,case when n%3=0 then '{Black}'::text[] when n%3=1 then '{Brown}'::text[] else '{}'::text[] end
from generate_series(1,60,2) n;
select eps.refresh_candidate_projection(id) from eps.candidates where casting_id like 'C17S-%';
set local session_replication_role=replica;
insert into public.app_capability_grants(principal_id,capability) select 'c1740000-0000-4000-8000-0000000000aa',c from unnest(array['cast.read','projects.read','workspaces.read'])c;
insert into public.projects(id,name) values('c1740000-0000-4000-8000-00000000c001','C17S project');
insert into public.project_memberships(project_id,principal_id,can_write) values('c1740000-0000-4000-8000-00000000c001','c1740000-0000-4000-8000-0000000000aa',false);
insert into eps.workspaces(id,project_id,draft_revision) values('c1740000-0000-4000-8000-00000000d001','c1740000-0000-4000-8000-00000000c001',1);
insert into eps.workspace_candidates(workspace_id,candidate_id)
select 'c1740000-0000-4000-8000-00000000d001',('c1740000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid from generate_series(1,10) n;
set local session_replication_role=origin;

do $test$declare ids uuid[];ws uuid:='c1740000-0000-4000-8000-00000000d001';bad integer;filters jsonb;search jsonb;page jsonb;begin
 ids:=array(select c.id from eps.candidates c where c.casting_id like 'C17S-%' order by c.id);
 -- 1. The page at once equals the per-row card (with a workspace, scanning people, and for an older client).
 select count(*) into bad from eps.cast_library_dtos(ids,ws,ids[1:4]) d
  where d.dto||jsonb_build_object('search_match',null) is distinct from eps.cast_library_dto(d.id,null,ws,d.id=any(ids[1:4]));
 perform pg_temp.ok('page:same',bad=0 and (select count(*) from eps.cast_library_dtos(ids,ws,ids[1:4]))=cardinality(ids),to_jsonb(bad));
 select count(*) into bad from eps.cast_library_dtos(ids,null,null) d
  where d.dto||jsonb_build_object('search_match',null) is distinct from eps.cast_library_dto(d.id,null,null,null);
 perform pg_temp.ok('page:no-workspace',bad=0,to_jsonb(bad));
 perform pg_temp.ok('page:membership',(select count(*) from eps.cast_library_dtos(ids,ws,null) d where d.dto->'membership'<>'null'::jsonb)=10);
 perform set_config('request.headers','{"user-agent":"older"}',true);
 select count(*) into bad from eps.cast_library_dtos(ids,ws,null) d
  where d.dto||jsonb_build_object('search_match',null) is distinct from eps.cast_library_dto(d.id,null,ws,null) or d.dto?'name_ar';
 perform set_config('request.headers','',true);
 perform pg_temp.ok('page:previous-client',bad=0,to_jsonb(bad));
 perform pg_temp.ok('candidate-dto:reviewed-once',position('offset 0' in (select prosrc from pg_proc where oid='eps.cast_candidate_dto(uuid,jsonb)'::regprocedure))>0);
 -- 2. The search returns the same rows as before for a page (ids and order), now built at once.
 page:=pg_temp.as_user('c1740000-0000-4000-8000-0000000000aa',format('select public.eps_search_candidates(%L::jsonb)',jsonb_build_object('limit',20,'workspace_id',ws,'q','velra')));
 perform pg_temp.ok('search:rows',jsonb_array_length(page->'data')>0 and not exists(select 1 from jsonb_array_elements(page->'data') x
  where x-'search_match'-'match'-'other_profiles' is distinct from eps.cast_library_dto((x->>'id')::uuid,null,ws,false)-'search_match'),page->'data'->0);
 -- 3. Facet counts in one pass equal the m22b counts.
 for filters in select eps.appearance_filters(x) from(values('{}'::jsonb),('{"include_unknown":true,"facets":{"city":["unknown"]}}'::jsonb),
   ('{"facets":{"tags":["Dancer"]}}'::jsonb),('{"facets":{"tags":["Dancer"],"hair_colour":["Black","unknown"]},"include_unknown":false}'::jsonb),
   ('{"facets":{"tags":["Singer"],"talent_type":["talent"]},"include_unknown":true}'::jsonb),('{"facets":{"hair_colour":[]}}'::jsonb)) t(x) loop
  for search in select filters->'search'||y from(values('{}'::jsonb),('{"q":"velra"}'::jsonb),('{"city":"cairo","include_unknown":true}'::jsonb)) u(y) loop
   perform pg_temp.ok('facets:'||filters::text||search::text,eps.cast_facet_counts(filters,search)=pg_temp.facets_before(filters,search),
    jsonb_build_object('new',eps.cast_facet_counts(filters,search),'old',pg_temp.facets_before(filters,search)));
  end loop;
 end loop;
 page:=pg_temp.as_user('c1740000-0000-4000-8000-0000000000aa',$q$select public.eps_candidate_facets('{"facets":{"tags":["Dancer"]}}'::jsonb)$q$);
 perform pg_temp.ok('facets:rpc',page->'data'->'facets'=pg_temp.facets_before(eps.appearance_filters('{"facets":{"tags":["Dancer"]}}'),eps.appearance_filters('{"facets":{"tags":["Dancer"]}}')->'search')->'facets'
  and (page->'data'->>'total')::bigint=(pg_temp.facets_before(eps.appearance_filters('{"facets":{"tags":["Dancer"]}}'),eps.appearance_filters('{"facets":{"tags":["Dancer"]}}')->'search')->>'total')::bigint,page);
 -- 4. Authority and budgets.
 perform pg_temp.ok('private',not has_function_privilege('authenticated','eps.cast_library_dtos(uuid[],uuid,uuid[])','execute')
  and not has_function_privilege('authenticated','eps.cast_facet_counts(jsonb,jsonb)','execute') and not has_function_privilege('anon','public.eps_candidate_facets(jsonb)','execute'));
 perform pg_temp.ok('budgets',exists(select 1 from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure and 'statement_timeout=15s'=any(proconfig))
  and exists(select 1 from pg_proc where oid='public.eps_candidate_facets(jsonb)'::regprocedure and 'statement_timeout=15s'=any(proconfig)));
 perform pg_temp.ok('policy',(select pg_get_expr(polqual,polrelid) from pg_policy where polrelid='eps.candidate_attributes'::regclass and polname='cast_attributes_read') like '(( SELECT eps.has_capability%');
end$test$;
select jsonb_build_object('result','passed','checks',count(*)) from c17s_result;
rollback;
