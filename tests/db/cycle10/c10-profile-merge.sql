-- Cycle 10 (m35) profile values follow a merge (m30 eps.candidate_absorb). Disposable replica only; synthetic people;
-- rolled back. The last line is one JSON result.
\set ON_ERROR_STOP on
begin;
create temp table c10_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C10_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c10_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.row(p_candidate uuid,p_key text,p_source text) returns eps.candidate_profile_values language sql as $$
 select * from eps.candidate_profile_values where candidate_id=p_candidate and field_key=p_key and source=p_source$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email)values
 ('c1d00000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c10-merge@example.invalid');
-- T is the kept (older) profile, S the newer one being merged into it.
insert into eps.candidates(id,casting_id,facts,source_kind,created_by,created_at)
select id::uuid,cid,jsonb_build_object('name','Synthetic Merge','casting_id',cid,'age_or_range',null,'stated_gender',null,'height_measurements',null,'languages','[]'::jsonb,
 'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),'manual','c1d00000-0000-4000-8000-000000000001',created
from(values('c1d00000-0000-4000-8000-0000000000c1','C10M-T',timestamptz '2026-01-01'),('c1d00000-0000-4000-8000-0000000000c2','C10M-S',timestamptz '2026-06-01'))v(id,cid,created);
insert into eps.candidate_profiles(candidate_id,row_version)values('c1d00000-0000-4000-8000-0000000000c1',3),('c1d00000-0000-4000-8000-0000000000c2',1);
insert into eps.candidate_profile_values(candidate_id,field_key,source,value,raw,as_of,evidence,set_by,set_at)values
 -- staff on both sides: the newer profile (S) wins, like facts
 ('c1d00000-0000-4000-8000-0000000000c1','height_cm','staff','170',null,null,null,'c1d00000-0000-4000-8000-000000000001',timestamptz '2026-07-01'),
 ('c1d00000-0000-4000-8000-0000000000c2','height_cm','staff','180',null,null,null,'c1d00000-0000-4000-8000-000000000001',timestamptz '2026-06-02'),
 -- staff only on T: kept; staff "Not provided" only on S: moves
 ('c1d00000-0000-4000-8000-0000000000c1','shoe_size','staff','{"system":"eu","value":42}',null,null,null,'c1d00000-0000-4000-8000-000000000001',timestamptz '2026-07-01'),
 ('c1d00000-0000-4000-8000-0000000000c2','weight_kg','staff',null,null,null,null,'c1d00000-0000-4000-8000-000000000001',timestamptz '2026-06-02'),
 -- video on both sides: the newer statement wins (T said it later, although S is the newer profile)
 ('c1d00000-0000-4000-8000-0000000000c1','dialects','video','["gulf"]','Gulf',date '2026-08-01','{"kind":"transcript","quote":"I speak Gulf"}',null,timestamptz '2026-08-01'),
 ('c1d00000-0000-4000-8000-0000000000c2','dialects','video','["najdi"]','Najdi',date '2026-06-01','{"kind":"transcript","quote":"I speak Najdi"}',null,timestamptz '2026-06-01'),
 -- video only on S: moves, and still loses to staff on T's side where staff exists
 ('c1d00000-0000-4000-8000-0000000000c2','height_cm','video','175','175 cm',date '2026-06-01','{"kind":"transcript","quote":"I am 175 cm"}',null,timestamptz '2026-06-01');
update eps.candidates set merged_into_candidate_id='c1d00000-0000-4000-8000-0000000000c1' where id='c1d00000-0000-4000-8000-0000000000c2';
set local session_replication_role=origin;

do $t$declare t uuid:='c1d00000-0000-4000-8000-0000000000c1';s uuid:='c1d00000-0000-4000-8000-0000000000c2';eff jsonb;keys text[];begin
 perform pg_temp.ok('seam',position('eps.profile_absorb(p_source,p_target,source_newer)' in (select prosrc from pg_proc where oid='eps.candidate_absorb(uuid,uuid)'::regprocedure))>0);
 perform eps.candidate_absorb(s,t);
 perform pg_temp.ok('source_empty',not exists(select 1 from eps.candidate_profile_values where candidate_id=s));
 perform pg_temp.ok('staff_newer_profile_wins',(pg_temp.row(t,'height_cm','staff')).value='180'::jsonb);
 perform pg_temp.ok('staff_only_target_kept',(pg_temp.row(t,'shoe_size','staff')).value='{"system":"eu","value":42}'::jsonb);
 perform pg_temp.ok('not_provided_moves',(pg_temp.row(t,'weight_kg','staff')).id is not null and (pg_temp.row(t,'weight_kg','staff')).value is null);
 perform pg_temp.ok('video_newer_statement_wins',(pg_temp.row(t,'dialects','video')).value='["gulf"]'::jsonb);
 perform pg_temp.ok('video_moves_with_evidence',(pg_temp.row(t,'height_cm','video')).evidence->>'quote'='I am 175 cm');
 perform pg_temp.ok('row_version_bumped',(select row_version from eps.candidate_profiles where candidate_id=t)=4);
 select eps.profile_effective_values(t) into eff;
 perform pg_temp.ok('staff_still_first',eff->'height_cm'='180'::jsonb,eff);
 select facet_keys into keys from eps.candidate_search_projection where candidate_id=t;
 perform pg_temp.ok('library_projection',keys @> array['height_band:180_189'],to_jsonb(keys));
 -- Replay: nothing left to move.
 perform eps.profile_absorb(s,t,true);
 perform pg_temp.ok('replay_noop',(select row_version from eps.candidate_profiles where candidate_id=t)=4);
 perform pg_temp.ok('rights',not has_function_privilege('authenticated','eps.profile_absorb(uuid,uuid,boolean)','execute')
  and not has_function_privilege('service_role','eps.profile_absorb(uuid,uuid,boolean)','execute')
  and has_function_privilege('eps_merge_owner','eps.profile_absorb(uuid,uuid,boolean)','execute'));
end$t$;

select json_build_object('result','passed','file','c10-profile-merge','checks',(select json_agg(key order by key) from c10_result));
rollback;
