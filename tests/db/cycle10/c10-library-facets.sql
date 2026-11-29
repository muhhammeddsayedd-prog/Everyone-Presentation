-- Cycle 10 (m27) Cast Library facets from the candidate profile. Disposable replica only:
--   python -X utf8 development/cycle10/staging/replica.py apply
-- Synthetic people only. Everything runs in one transaction that is rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table c10f_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C10F_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c10f_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.keys(p_candidate uuid) returns text[] language sql as $$select facet_keys from eps.candidate_search_projection where candidate_id=p_candidate$$;
create function pg_temp.facets(p_user uuid,p_filters jsonb) returns jsonb language sql as $$select pg_temp.as_user(p_user,format('select public.eps_candidate_facets(%L::jsonb)',p_filters))->'data'$$;
create function pg_temp.save(p_user uuid,p_candidate uuid,p_body jsonb,p_key text) returns jsonb language sql as $$
 select pg_temp.as_user(p_user,format('select public.eps_update_candidate_profile(%L::uuid,%L::jsonb,%L)',p_candidate,p_body,p_key))$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email)values('c1f00000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c10f-producer@example.invalid');
insert into public.app_capability_grants(principal_id,capability,active)values('c1f00000-0000-4000-8000-000000000001','cast.read',true),('c1f00000-0000-4000-8000-000000000001','cast.write',true);
insert into eps.candidates(id,casting_id,facts,source_kind,created_by)
select ('c1f00000-0000-4000-8000-0000000000c'||n)::uuid,'C10F-SYN-'||n,jsonb_build_object('name','Synthetic '||n,'casting_id','C10F-SYN-'||n,'age_or_range',null,'stated_gender',null,
 'height_measurements',hm,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),'archive','c1f00000-0000-4000-8000-000000000001'
from(values(1,'Height: 176; weight: 70'),(2,null))v(n,hm);
insert into eps.candidate_attributes(candidate_id,talent_type,hair_length,tags,source_project,source_id,imported_at)values
 ('c1f00000-0000-4000-8000-0000000000c1','talent',array['Long'],array['Glasses','Slim','Shaved Head'],'syn','f1',now()),
 ('c1f00000-0000-4000-8000-0000000000c2','talent',array['Short'],array['Bodybuilder'],'syn','f2',now());
set local session_replication_role=origin;
select eps.refresh_candidate_projection(id) from eps.candidates where id::text like 'c1f00000%';

do $t$declare producer uuid:='c1f00000-0000-4000-8000-000000000001';one uuid:='c1f00000-0000-4000-8000-0000000000c1';two uuid:='c1f00000-0000-4000-8000-0000000000c2';k text[];d jsonb;begin
 k:=pg_temp.keys(one);
 perform pg_temp.ok('allowed_keeps_m20_order',(eps.appearance_facet_keys_allowed())[1:13]=array['talent_type','city','stated_gender','playing_age','skin_tone','hair_length','hair_colour','hair_texture','facial_hair','glasses','build','languages','tags']);
 perform pg_temp.ok('height_band_from_text','height_band:170_179'=any(k) and 'weight_band:70_79'=any(k),to_jsonb(k));
 perform pg_temp.ok('archive_tags_feed_facets','glasses:glasses'=any(k) and 'build:slim'=any(k),to_jsonb(k));
 perform pg_temp.ok('m20_keys_kept','hair_length:long'=any(k) and 'talent_type:talent'=any(k),to_jsonb(k));
 -- Staff values: new facets appear, a staff value replaces the facet's other values, Not provided removes them.
 perform pg_temp.save(producer,one,'{"row_version":1,"changes":[{"key":"shoe_size","action":"set","value":{"system":"eu","value":42}},{"key":"hair_length","action":"set","value":"short"},
  {"key":"dialects","action":"set","value":["najdi","gulf"]},{"key":"will_travel","action":"set","value":true},{"key":"skills","action":"set","value":[{"name":"Swimming","category":"water"}]},
  {"key":"glasses","action":"not_provided"},{"key":"height_cm","action":"set","value":182}]}','c10f-key-000000000001');
 k:=pg_temp.keys(one);
 perform pg_temp.ok('trigger_refreshed','shoe_size:eu_42'=any(k) and 'dialects:gulf'=any(k) and 'dialects:najdi'=any(k) and 'will_travel:yes'=any(k) and 'skills:water'=any(k),to_jsonb(k));
 perform pg_temp.ok('staff_replaces_facet','hair_length:short'=any(k) and not 'hair_length:long'=any(k),to_jsonb(k));
 perform pg_temp.ok('not_provided_removes',not exists(select 1 from unnest(k) x where x like 'glasses:%'),to_jsonb(k));
 perform pg_temp.ok('staff_height_band','height_band:180_189'=any(k) and not 'height_band:170_179'=any(k),to_jsonb(k));
 -- Counts and filters run through the unchanged m22b engine.
 d:=pg_temp.facets(producer,'{}');
 perform pg_temp.ok('all_facets_counted',jsonb_array_length(d->'facets')=cardinality(eps.appearance_facet_keys_allowed()),jsonb_build_object('n',jsonb_array_length(d->'facets')));
 d:=pg_temp.facets(producer,'{"facets":{"height_band":["180_189"]}}');
 perform pg_temp.ok('height_filter',(d->>'total')::int>=1 and exists(select 1 from eps.candidate_search_projection p where p.candidate_id=one and eps.appearance_filter_ok(p.facet_keys,p.facet_names,
  eps.appearance_filters('{"facets":{"height_band":["180_189"]}}'),null)) and not exists(select 1 from eps.candidate_search_projection p where p.candidate_id=two
  and eps.appearance_filter_ok(p.facet_keys,p.facet_names,eps.appearance_filters('{"facets":{"height_band":["180_189"]}}'),null)));
 perform pg_temp.ok('build_from_archive_tag','build:broad'=any(pg_temp.keys(two)),to_jsonb(pg_temp.keys(two)));
 -- Clearing the staff entry brings the archive value back.
 perform pg_temp.save(producer,one,'{"row_version":2,"changes":[{"key":"hair_length","action":"clear"},{"key":"glasses","action":"clear"}]}','c10f-key-000000000002');
 k:=pg_temp.keys(one);
 perform pg_temp.ok('clear_restores','hair_length:long'=any(k) and 'glasses:glasses'=any(k),to_jsonb(k));
 perform pg_temp.ok('no_public_execute',not exists(select 1 from pg_proc where proname in('profile_facet_keys','profile_band','profile_projection_trigger') and has_function_privilege('public',oid,'execute')));
end$t$;
select json_build_object('result','passed','checks',(select count(*) from c10f_result))::text;
rollback;
