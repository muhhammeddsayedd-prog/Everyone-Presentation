-- Cycle 10 (m28) slide height from the profile. Disposable replica only; synthetic people; rolled back.
\set ON_ERROR_STOP on
begin;
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table c10h_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C10H_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c10h_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email)values('c1a00000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c10h@example.invalid');
insert into eps.candidates(id,casting_id,facts,source_kind,created_by)
select ('c1a00000-0000-4000-8000-0000000000c'||n)::uuid,'C10H-'||n,jsonb_build_object('name','Synthetic '||n,'casting_id','C10H-'||n,'age_or_range','25','stated_gender',null,
 'height_measurements',hm,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),'manual','c1a00000-0000-4000-8000-000000000001'
from(values(1,'Height: 173; weight: 77. Units not stated.'),(2,'77 kg'),(3,'tall and athletic'),(4,null),(5,'180'))v(n,hm);
insert into eps.candidate_profiles(candidate_id,row_version)values('c1a00000-0000-4000-8000-0000000000c5',2);
insert into eps.candidate_profile_values(candidate_id,field_key,source,value,set_by)values('c1a00000-0000-4000-8000-0000000000c5','height_cm','staff','178.5','c1a00000-0000-4000-8000-000000000001');
set local session_replication_role=origin;
do $t$declare f jsonb;begin
 f:=eps.review_fields(eps.profile_slide_facts('c1a00000-0000-4000-8000-0000000000c1',(select facts from eps.candidates where casting_id='C10H-1')),null,null);
 perform pg_temp.ok('parsed_height_in_cm',f->>'height_measurements'='173 cm',f);
 f:=eps.review_fields(eps.profile_slide_facts('c1a00000-0000-4000-8000-0000000000c2',(select facts from eps.candidates where casting_id='C10H-2')),null,null);
 perform pg_temp.ok('weight_never_shown',f->>'height_measurements'='Not provided',f);
 f:=eps.review_fields(eps.profile_slide_facts('c1a00000-0000-4000-8000-0000000000c3',(select facts from eps.candidates where casting_id='C10H-3')),null,null);
 perform pg_temp.ok('other_text_kept',f->>'height_measurements'='tall and athletic',f);
 f:=eps.review_fields(eps.profile_slide_facts('c1a00000-0000-4000-8000-0000000000c4',(select facts from eps.candidates where casting_id='C10H-4')),null,null);
 perform pg_temp.ok('nothing_stays_nothing',f->>'height_measurements'='Not provided',f);
 f:=eps.review_fields(eps.profile_slide_facts('c1a00000-0000-4000-8000-0000000000c5',(select facts from eps.candidates where casting_id='C10H-5')),null,null);
 perform pg_temp.ok('staff_height_wins',f->>'height_measurements'='178.5 cm',f);
 perform pg_temp.ok('stored_facts_unchanged',(select facts->>'height_measurements' from eps.candidates where casting_id='C10H-1')='Height: 173; weight: 77. Units not stated.');
 perform pg_temp.ok('callers_patched',(select bool_and(prosrc like '%eps.review_fields(eps.profile_slide_facts(candidate.id,candidate.facts),%' and prosrc not like '%eps.review_fields(candidate.facts,%')
  from pg_proc where oid in('eps.review_snapshot_data(uuid,uuid,text)'::regprocedure,'eps.review_target_context(uuid,text,uuid,text)'::regprocedure)));
 perform pg_temp.ok('callers_keep_owner',(select bool_and(pg_get_userbyid(proowner)='eps_review_owner') from pg_proc where oid in('eps.review_snapshot_data(uuid,uuid,text)'::regprocedure,'eps.review_target_context(uuid,text,uuid,text)'::regprocedure)));
 perform pg_temp.ok('only_review_owner',not has_function_privilege('authenticated','eps.profile_slide_facts(uuid,jsonb)','execute') and has_function_privilege('eps_review_owner','eps.profile_slide_facts(uuid,jsonb)','execute'));
end$t$;
select json_build_object('result','passed','checks',(select count(*) from c10h_result))::text;
rollback;
