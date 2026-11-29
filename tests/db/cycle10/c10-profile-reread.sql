-- Cycle 10 (m34) profile reads of stored transcripts. Disposable replica only; synthetic people; rolled back.
\set ON_ERROR_STOP on
begin;
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table c10r_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C10R_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c10r_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email)values('c1c00000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c10r@example.invalid');
insert into eps.candidates(id,casting_id,facts,source_kind,created_by,archived_at)
select ('c1c00000-0000-4000-8000-0000000000c'||n)::uuid,'C10R-'||n,jsonb_build_object('name','Synthetic '||n,'casting_id','C10R-'||n,'age_or_range',null,'stated_gender',null,'height_measurements',null,
 'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),'archive','c1c00000-0000-4000-8000-000000000001',archived
from(values(1,null::timestamptz),(2,now()))v(n,archived);
insert into eps.candidate_media(id,candidate_id,source_asset_id,transcript_segments,selected_frame_asset_ids)
select ('c1c00000-0000-4000-8000-0000000000d'||n)::uuid,('c1c00000-0000-4000-8000-0000000000c'||n)::uuid,('c1c00000-0000-4000-8000-0000000000e'||n)::uuid,
 '[{"index":0,"start_ms":0,"end_ms":1000,"text":"I am 176 centimetres and I speak Hejazi."}]'::jsonb,'{}'::uuid[] from generate_series(1,2) n;
insert into eps.candidate_profiles(candidate_id)values('c1c00000-0000-4000-8000-0000000000c1');
insert into eps.candidate_profile_values(candidate_id,field_key,source,value,set_by)values('c1c00000-0000-4000-8000-0000000000c1','dialects','staff','["najdi"]','c1c00000-0000-4000-8000-000000000001');
set local session_replication_role=origin;

do $t$declare q jsonb;media uuid:='c1c00000-0000-4000-8000-0000000000d1';good jsonb;r jsonb;e text;p jsonb;begin
 q:=eps.profile_reread_queue(50,null);
 perform pg_temp.ok('queue_has_active_only',(select count(*) from jsonb_array_elements(q) x where x->>'candidate_media_id' like 'c1c00000%')=1
  and exists(select 1 from jsonb_array_elements(q) x where x->>'candidate_media_id'=media::text and jsonb_array_length(x->'segments')=1),q);
 good:=jsonb_build_object('status','available','metadata',jsonb_build_object('model','synthetic-model','prompt_version','candidate_profile_v1','input_tokens',1200,'output_tokens',150),
  'result',jsonb_build_object('schema_version','1.0','source_asset_id','c1c00000-0000-4000-8000-0000000000e1','uncertainties','[]'::jsonb,'values',jsonb_build_array(
   jsonb_build_object('key','height_cm','value',176,'raw','176 centimetres','segment_index',0,'quote','I am 176 centimetres'),
   jsonb_build_object('key','dialects','value','["hejazi"]'::jsonb,'raw','Hejazi','segment_index',0,'quote','I speak Hejazi'))));
 foreach e in array array[
  jsonb_set(good,'{result,values,0,quote}','"I am 190 centimetres"')::text,
  jsonb_set(good,'{result,values,0,value}','400')::text,
  jsonb_set(good,'{result,source_asset_id}','"c1c00000-0000-4000-8000-0000000000e2"')::text,
  jsonb_set(good,'{metadata,prompt_version}','"other"')::text] loop
  begin perform eps.profile_record_reread(media,e::jsonb);e:='NO_ERROR';exception when others then e:=sqlerrm;end;
  perform pg_temp.ok('refused_'||md5(e||random()::text),e<>'NO_ERROR' and e like 'PROFILE_REREAD_%',to_jsonb(e));
 end loop;
 r:=eps.profile_record_reread(media,good);
 perform pg_temp.ok('applied',r->>'status'='applied' and (r->>'values')::int=2,r);
 perform pg_temp.ok('video_rows',(select count(*) from eps.candidate_profile_values where candidate_id='c1c00000-0000-4000-8000-0000000000c1' and source='video' and job_id is null)=2);
 p:=eps.profile_effective_values('c1c00000-0000-4000-8000-0000000000c1');
 perform pg_temp.ok('height_from_stored_transcript',p->'height_cm'='176'::jsonb,p);
 perform pg_temp.ok('staff_still_wins',p->'dialects'='["najdi"]'::jsonb,p);
 perform pg_temp.ok('logged',(select count(*) from eps.profile_reread_runs where candidate_media_id=media and status='applied' and input_tokens=1200 and output_tokens=150 and values_count=2)=1);
 perform pg_temp.ok('not_queued_again',not exists(select 1 from jsonb_array_elements(eps.profile_reread_queue(50,null)) x where x->>'candidate_media_id'=media::text));
 r:=eps.profile_record_reread(media,'{"status":"unavailable","failure_code":"AI_REFUSAL","metadata":{"model":"synthetic-model","prompt_version":"candidate_profile_v1"}}');
 perform pg_temp.ok('unavailable_logged',r->>'status'='unavailable' and exists(select 1 from eps.profile_reread_runs where candidate_media_id=media and failure_code='AI_REFUSAL'));
 begin perform eps.profile_record_reread('c1c00000-0000-4000-8000-0000000000d2',good);e:='NO_ERROR';exception when others then e:=sqlerrm;end;
 perform pg_temp.ok('archived_refused',e='PROFILE_REREAD_MEDIA_NOT_FOUND',to_jsonb(e));
 perform pg_temp.ok('owner_only',not has_function_privilege('authenticated','eps.profile_record_reread(uuid,jsonb)','execute')
  and not has_function_privilege('anon','eps.profile_reread_queue(integer,uuid)','execute') and not has_function_privilege('service_role','eps.profile_record_reread(uuid,jsonb)','execute')
  and has_function_privilege('postgres','eps.profile_record_reread(uuid,jsonb)','execute'));
end$t$;
select json_build_object('result','passed','checks',(select count(*) from c10r_result))::text;
rollback;
