-- c18 Bring in cast, automatic: public.eps_cast_intake_link_maybe links a new profile to its likely profiles as
-- "probably the same person" (intake edges, key i|<batch>), both ways, only between active profiles, only for cast.write
-- users; eps_find_candidate_duplicates gives the intake reason; "Different person" removes the intake edges.
-- Disposable replica only. Synthetic data only; rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
create temp table c18_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C18_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c18_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.link(p_user uuid,p_new uuid,p_others uuid[]) returns jsonb language sql as $$
 select pg_temp.as_user(p_user,format('select public.eps_cast_intake_link_maybe(%L::uuid,%L::uuid[],%L::uuid)',p_new,p_others,'c18b0000-0000-4000-8000-00000000ba7c'))
$$;
create function pg_temp.fails(p_user uuid,p_new uuid,p_others uuid[]) returns text language plpgsql as $$begin
 perform pg_temp.link(p_user,p_new,p_others);return null;
exception when others then return sqlerrm;
end$$;
create function pg_temp.edges(p uuid) returns int language sql as $$ select count(*)::int from eps.candidate_duplicate_edges where left(key,2)='i|' and (a=p or b=p) $$;
create function pg_temp.p(n int) returns uuid language sql immutable as $$ select ('c18b0000-0000-4000-8000-0000000001'||lpad(n::text,2,'0'))::uuid $$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email)values
 ('c18b0000-0000-4000-8000-0000000000aa','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c18-writer@example.invalid'),
 ('c18b0000-0000-4000-8000-0000000000bb','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c18-reader@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c18b0000-0000-4000-8000-0000000000aa',c from unnest(array['cast.read','cast.write','projects.read','workspaces.read'])c;
insert into public.app_capability_grants(principal_id,capability) select 'c18b0000-0000-4000-8000-0000000000bb',c from unnest(array['cast.read','projects.read'])c;
-- 1 new from the folder; 2, 3 likely; 4 archived; 5 merged into 2; 6 already marked "Different person".
insert into eps.candidates(id,casting_id,facts,source_kind,created_by)
select pg_temp.p(n),'C18M-'||n,jsonb_build_object('name','Synthetic Maybe '||n),'manual','c18b0000-0000-4000-8000-0000000000aa' from generate_series(1,6) n;
update eps.candidates set archived_at=now() where id=pg_temp.p(4);
update eps.candidates set merged_into_candidate_id=pg_temp.p(2) where id=pg_temp.p(5);
update eps.candidates set duplicate_resolution='keep_new' where id=pg_temp.p(6);
set local session_replication_role=origin;

-- Only cast.write users; at most four; the new profile must exist.
select pg_temp.ok('reader_refused',pg_temp.fails('c18b0000-0000-4000-8000-0000000000bb',pg_temp.p(1),array[pg_temp.p(2)]) is not null);
select pg_temp.ok('five_refused',pg_temp.fails('c18b0000-0000-4000-8000-0000000000aa',pg_temp.p(1),array[pg_temp.p(2),pg_temp.p(3),pg_temp.p(4),pg_temp.p(5),pg_temp.p(6)])='INVALID_REQUEST');
select pg_temp.ok('none_refused',pg_temp.fails('c18b0000-0000-4000-8000-0000000000aa',pg_temp.p(1),array[]::uuid[])='INVALID_REQUEST');
select pg_temp.ok('unknown_refused',pg_temp.fails('c18b0000-0000-4000-8000-0000000000aa','c18b0000-0000-4000-8000-0000000009ff',array[pg_temp.p(2)])='RESOURCE_NOT_FOUND');

-- Links 2 and 3 both ways; skips archived 4, merged 5 and itself; a repeat adds nothing.
select pg_temp.ok('linked_two',(pg_temp.link('c18b0000-0000-4000-8000-0000000000aa',pg_temp.p(1),array[pg_temp.p(2),pg_temp.p(3),pg_temp.p(4),pg_temp.p(1)])->>'linked')::int=2);
select pg_temp.ok('merged_skipped',(pg_temp.link('c18b0000-0000-4000-8000-0000000000aa',pg_temp.p(1),array[pg_temp.p(5)])->>'linked')::int=0);
select pg_temp.ok('repeat_adds_nothing',(pg_temp.link('c18b0000-0000-4000-8000-0000000000aa',pg_temp.p(1),array[pg_temp.p(2)])->>'linked')::int=0);
select pg_temp.ok('both_ways',pg_temp.edges(pg_temp.p(1))=4);
-- A profile already marked "Different person" gets no links.
select pg_temp.ok('keep_apart_skipped',(pg_temp.link('c18b0000-0000-4000-8000-0000000000aa',pg_temp.p(6),array[pg_temp.p(2)])->>'linked')::int=0);

-- The library's duplicate list shows the pair with the intake reason; the name refresh leaves intake edges alone.
select pg_temp.ok('listed_with_reason',(select count(*) from jsonb_array_elements(pg_temp.as_user('c18b0000-0000-4000-8000-0000000000bb',
  format('select public.eps_find_candidate_duplicates(%L::uuid)',pg_temp.p(1)))) d where d->'match_reasons'->>0 like 'Brought in from a cast folder%')=2);
select eps.cast_duplicate_edges_refresh(array['n|synthetic maybe']);
select pg_temp.ok('refresh_keeps_intake',pg_temp.edges(pg_temp.p(1))=4);

-- "Different person" on the new profile removes its intake edges.
update eps.candidates set duplicate_resolution='keep_new' where id=pg_temp.p(1);
select pg_temp.ok('keep_apart_removes',pg_temp.edges(pg_temp.p(1))=0);

select pg_temp.ok('no_anon',not has_function_privilege('anon','public.eps_cast_intake_link_maybe(uuid,uuid[],uuid)','execute'));
select jsonb_object_agg(key,value) from c18_result;
rollback;
