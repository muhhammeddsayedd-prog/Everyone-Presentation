-- c17 (m80) batch reads: public.eps_get_candidates and public.eps_get_candidates_media answer up to 100 people exactly
-- as the single reads (eps_get_candidate, eps_get_candidate_media) answer each of them, keep the same access check and
-- limits, and list ids that do not exist under missing.
-- Disposable replica only (development/c17/fresh-replica.sh). Synthetic people plus whatever the replica holds; rolled
-- back; the last line is one JSON result.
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
create function pg_temp.fails(p_user uuid,p_sql text) returns text language plpgsql as $$begin
 perform pg_temp.as_user(p_user,p_sql);return null;
exception when others then return sqlerrm;
end$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email)values
 ('c17c0000-0000-4000-8000-0000000000aa','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c17-reads-reader@example.invalid'),
 ('c17c0000-0000-4000-8000-0000000000bb','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c17-reads-nocast@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c17c0000-0000-4000-8000-0000000000aa',c from unnest(array['cast.read'])c;
insert into public.app_capability_grants(principal_id,capability) select 'c17c0000-0000-4000-8000-0000000000bb',c from unnest(array['projects.read'])c;
set local session_replication_role=origin;
insert into eps.candidates(id,casting_id,facts,source_kind,created_by,created_at,archived_at)
select ('c17c1000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'C17C-T-'||n,
 jsonb_build_object('name','Velmora Quist '||n,'casting_id','C17C-T-'||n,'languages','[]'::jsonb,'accents','[]'::jsonb),
 'archive','c17c0000-0000-4000-8000-0000000000aa',now()-make_interval(mins=>n),case when n=3 then now() end
from generate_series(1,3) n;
select count(eps.refresh_candidate_projection(id)) from eps.candidates where id::text like 'c17c1000%' \g /dev/null

do $test$declare reader uuid:='c17c0000-0000-4000-8000-0000000000aa';ids jsonb;r jsonb;m jsonb;bad integer;with_media integer;
 ghost text:='c17c9999-0000-4000-8000-000000000001';begin
 -- Up to 97 replica profiles (those with videos first) plus the three synthetic ones (one archived).
 select jsonb_agg(id order by o) into ids from (
  select id::text id,0 o from eps.candidates where id::text like 'c17c1000%'
  union all select id::text,1 from (select c.id from eps.candidates c where c.id::text not like 'c17c1000%'
   order by exists(select 1 from eps.candidate_media x where x.candidate_id=c.id) desc,c.id limit 97) s) t;
 r:=pg_temp.as_user(reader,format('select public.eps_get_candidates(%L::jsonb)',ids));
 m:=pg_temp.as_user(reader,format('select public.eps_get_candidates_media(%L::jsonb)',ids));
 -- 1. Profiles: one row per id, in the order given, each holding the single read's profile.
 perform pg_temp.ok('profiles:count',jsonb_array_length(r->'data')=jsonb_array_length(ids) and r->'missing'='[]'::jsonb,jsonb_build_object('n',jsonb_array_length(r->'data')));
 perform pg_temp.ok('profiles:order',(select jsonb_agg(x->>'id' order by n) from jsonb_array_elements(r->'data') with ordinality t(x,n))=ids);
 select count(*) into bad from jsonb_array_elements(r->'data') x
  where not x @> pg_temp.as_user(reader,format('select public.eps_get_candidate(%L::uuid)',x->>'id'));
 perform pg_temp.ok('profiles:same-as-single',bad=0,jsonb_build_object('differ',bad));
 perform pg_temp.ok('profiles:card-fields',(select bool_and(x ?& array['name_ar','tape_count','portrait_photo','portrait_frame_asset_id','search_match']) from jsonb_array_elements(r->'data') x));
 perform pg_temp.ok('profiles:archived-returned',(select (x->>'archived')::boolean from jsonb_array_elements(r->'data') x where x->>'id'='c17c1000-0000-4000-8000-000000000003'));
 -- 2. Videos: per id, exactly the single read's list.
 perform pg_temp.ok('media:count',jsonb_array_length(m->'data')=jsonb_array_length(ids) and m->'missing'='[]'::jsonb);
 select count(*) into bad from jsonb_array_elements(m->'data') x
  where x->'media' is distinct from pg_temp.as_user(reader,format('select public.eps_get_candidate_media(%L::uuid)',x->>'candidate_id'));
 select count(*) into with_media from jsonb_array_elements(m->'data') x where jsonb_array_length(x->'media')>0;
 perform pg_temp.ok('media:same-as-single',bad=0,jsonb_build_object('differ',bad,'people_with_videos',with_media));
 -- 3. Missing ids, repeats, input limits.
 r:=pg_temp.as_user(reader,format('select public.eps_get_candidates(%L::jsonb)',jsonb_build_array(ghost,'c17c1000-0000-4000-8000-000000000001',ghost,'c17c1000-0000-4000-8000-000000000001')));
 perform pg_temp.ok('missing:listed',r->'missing'=jsonb_build_array(ghost) and jsonb_array_length(r->'data')=1,r->'missing');
 m:=pg_temp.as_user(reader,format('select public.eps_get_candidates_media(%L::jsonb)',jsonb_build_array(ghost,'c17c1000-0000-4000-8000-000000000002')));
 perform pg_temp.ok('missing:media',m->'missing'=jsonb_build_array(ghost) and m->'data'->0->'media'='[]'::jsonb,m);
 perform pg_temp.ok('limit:100-ok',pg_temp.fails(reader,format('select public.eps_get_candidates(%L::jsonb)',(select jsonb_agg(ghost) from generate_series(1,100)))) is null);
 foreach r in array array[(select jsonb_agg(ghost) from generate_series(1,101)),'[]'::jsonb,'["not-an-id"]'::jsonb,'[1]'::jsonb,'{}'::jsonb] loop
  perform pg_temp.ok('invalid:profiles:'||left(r::text,20),pg_temp.fails(reader,format('select public.eps_get_candidates(%L::jsonb)',r)) like 'INVALID_REQUEST%');
  perform pg_temp.ok('invalid:media:'||left(r::text,20),pg_temp.fails(reader,format('select public.eps_get_candidates_media(%L::jsonb)',r)) like 'INVALID_REQUEST%');
 end loop;
 -- 4. Access: the single reads' check (cast.read).
 perform pg_temp.ok('access:profiles',pg_temp.fails('c17c0000-0000-4000-8000-0000000000bb',format('select public.eps_get_candidates(%L::jsonb)',ids)) is not null);
 perform pg_temp.ok('access:media',pg_temp.fails('c17c0000-0000-4000-8000-0000000000bb',format('select public.eps_get_candidates_media(%L::jsonb)',ids)) is not null);
 -- 5. Grants, owners, time budget.
 perform pg_temp.ok('grants',has_function_privilege('authenticated','public.eps_get_candidates(jsonb)','execute')
  and has_function_privilege('authenticated','public.eps_get_candidates_media(jsonb)','execute')
  and not has_function_privilege('anon','public.eps_get_candidates(jsonb)','execute')
  and not has_function_privilege('anon','public.eps_get_candidates_media(jsonb)','execute')
  and not has_function_privilege('authenticated','eps.cast_batch_ids(jsonb)','execute'));
 perform pg_temp.ok('owners',(select bool_and(pg_get_userbyid(proowner)='eps_cast_owner') from pg_proc
  where oid in('public.eps_get_candidates(jsonb)'::regprocedure,'public.eps_get_candidates_media(jsonb)'::regprocedure,'eps.cast_batch_ids(jsonb)'::regprocedure)));
 perform pg_temp.ok('budget',(select bool_and('statement_timeout=8s'=any(proconfig) and prosecdef and proconfig@>array['search_path=""']) from pg_proc
  where oid in('public.eps_get_candidates(jsonb)'::regprocedure,'public.eps_get_candidates_media(jsonb)'::regprocedure)));
end$test$;
select json_build_object('result','passed','checks',(select count(*) from c17_result),
 'people_with_videos',(select value->'people_with_videos' from c17_result where key='media:same-as-single'))::text;
rollback;
