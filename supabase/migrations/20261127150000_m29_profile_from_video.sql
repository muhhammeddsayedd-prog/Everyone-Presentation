-- m29 (cycle 10): stated profile values from introduction videos, plus tape length. Additive; off until configured.
--
--  * eps.candidate_asset_config.profile_extraction_version ('1.0' or null, default null). When set, new scan jobs carry it in
--    their frozen configuration (enqueue and re-scan), the worker reads stated profile values from the transcript in the
--    extract_candidate stage (prompt candidate_profile_v1) and adds "profile_extraction" to that stage's result.
--  * eps.validate_candidate_profile_extraction: the stage result is accepted only with the configured version, the exact
--    shape, registry-valid values for fields that allow the video source, and a quote that is an exact substring of the
--    cited transcript segment and contains the original wording. A provider failure is "unavailable" and never blocks.
--  * eps.profile_record_scan (called by eps.apply_candidate_scan): writes "video" rows into eps.candidate_profile_values with
--    the quote as evidence and the scan date as as-of. Staff entries are never touched and still win. Also records
--    eps.candidate_media.duration_ms from the media probe when it is not yet known.
--  * Exact-once needles patch eps.candidate_validate_stage, eps.get_candidate_stage_input, eps.enqueue_candidate_scan,
--    public.eps_rescan_candidate_media and eps.apply_candidate_scan (owners unchanged). Jobs created before this keep their
--    frozen configuration and are validated exactly as before.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='2min';

do $m29$begin
 if exists(select 1 from pg_attribute where attrelid='eps.candidate_asset_config'::regclass and attname='profile_extraction_version' and not attisdropped) then raise exception 'M29_ALREADY_APPLIED';end if;
 if to_regclass('eps.candidate_profile_values') is null or to_regprocedure('eps.profile_value_valid(text,jsonb)') is null then raise exception 'M29_REQUIRES_M26';end if;
end$m29$;

alter table eps.candidate_asset_config add column profile_extraction_version text check(profile_extraction_version is null or profile_extraction_version='1.0');
comment on column eps.candidate_asset_config.profile_extraction_version is 'Cycle 10: read stated profile values from the transcript (candidate_profile_v1). Null = off.';

create function eps.validate_candidate_profile_extraction(p_job eps.jobs,p_payload jsonb,p_original jsonb) returns void language plpgsql stable security definer set search_path='' as $$
declare configured boolean:=coalesce(p_job.input#>>'{configuration,profile_extraction_version}'='1.0',false);item jsonb;r jsonb;v jsonb;segment jsonb;metadata jsonb;begin
 perform eps.specs_stage_assert((p_payload ? 'profile_extraction')=configured and (p_job.input#>>'{configuration,profile_extraction_version}' is null or configured),'RESULT_INVALID');
 if not configured then return;end if;
 item:=p_payload->'profile_extraction';
 perform eps.specs_stage_assert(eps.specs_stage_shape(item,array['status','result','metadata','failure_code'],array['status','result','metadata'])
  and item->>'status' in('available','unavailable','not_provided'),'RESULT_INVALID');
 if item->>'status'='not_provided' then
  perform eps.specs_stage_assert(item->'result'='null' and item->'metadata'='null' and coalesce(item->'failure_code','null'::jsonb)='null' and coalesce(p_original,'null'::jsonb)='null','RESULT_INVALID');return;
 end if;
 if item->>'status'='unavailable' then
  perform eps.specs_stage_assert(item->'result'='null' and item->'metadata'='null' and item->>'failure_code' ~ '^[A-Z][A-Z0-9_]{1,79}$','RESULT_INVALID');return;
 end if;
 r:=item->'result';metadata:=item->'metadata';
 perform eps.specs_stage_assert(coalesce(item->'failure_code','null'::jsonb)='null' and jsonb_typeof(p_original->'segments')='array'
  and eps.specs_stage_shape(r,array['schema_version','source_asset_id','values','uncertainties'],array['schema_version','source_asset_id','values','uncertainties'])
  and r->>'schema_version'='1.0' and r->>'source_asset_id'=p_job.input_asset_id::text
  and jsonb_typeof(r->'values')='array' and jsonb_array_length(r->'values')<=100 and jsonb_typeof(r->'uncertainties')='array' and jsonb_array_length(r->'uncertainties')<=200
  and (select count(*)=count(distinct e->>'key') from jsonb_array_elements(r->'values') e)
  and metadata->>'provider'='openai' and metadata->>'sdk_version'='7.45.1' and metadata->>'prompt_version'='candidate_profile_v1'
  and metadata->>'requested_model'=p_job.input#>>'{configuration,extraction_model}' and metadata->>'input_sha256'=p_job.input_hash,'RESULT_INVALID');
 for v in select e from jsonb_array_elements(r->'values') e loop
  select s into segment from jsonb_array_elements(p_original->'segments') s where s->'index'=v->'segment_index';
  perform eps.specs_stage_assert(eps.specs_stage_shape(v,array['key','value','raw','segment_index','quote'],array['key','value','raw','segment_index','quote'])
   and eps.profile_source_allowed(v->>'key','video') and eps.profile_value_valid(v->>'key',v->'value')
   and jsonb_typeof(v->'raw')='string' and length(v->>'raw') between 1 and 1000 and jsonb_typeof(v->'quote')='string' and length(btrim(v->>'quote'))>0
   and position(v->>'raw' in v->>'quote')>0 and segment is not null and position(v->>'quote' in segment->>'text')>0,'RESULT_INVALID');
 end loop;
end$$;

create function eps.profile_record_scan(p_candidate uuid,p_media uuid,p_job uuid,p_extraction jsonb,p_duration_ms bigint) returns void language plpgsql volatile security definer set search_path='' as $$
declare v jsonb;changed boolean:=false;begin
 if p_duration_ms between 0 and 86400000 then update eps.candidate_media set duration_ms=p_duration_ms where id=p_media and duration_ms is null;end if;
 if p_extraction is null or p_extraction->>'status' is distinct from 'available' then return;end if;
 insert into eps.candidate_profiles(candidate_id) values(p_candidate) on conflict(candidate_id) do nothing;
 for v in select e from jsonb_array_elements(p_extraction#>'{result,values}') e loop
  if not(eps.profile_source_allowed(v->>'key','video') and eps.profile_value_valid(v->>'key',v->'value')) then continue;end if;
  insert into eps.candidate_profile_values(candidate_id,field_key,source,value,raw,as_of,evidence,set_by,job_id,set_at)
  values(p_candidate,v->>'key','video',v->'value',left(v->>'raw',1000),current_date,
   jsonb_build_object('kind','transcript','candidate_media_id',p_media,'segment_index',(v->>'segment_index')::integer,'quote',left(v->>'quote',1000)),null,p_job,clock_timestamp())
  on conflict(candidate_id,field_key,source) do update set value=excluded.value,raw=excluded.raw,as_of=excluded.as_of,evidence=excluded.evidence,job_id=excluded.job_id,set_at=excluded.set_at
   where eps.candidate_profile_values.as_of is null or eps.candidate_profile_values.as_of<=excluded.as_of;
  changed:=true;
 end loop;
 if changed then update eps.candidate_profiles set row_version=row_version+1,updated_at=clock_timestamp() where candidate_id=p_candidate;end if;
end$$;

-- Ownership and rights.
grant create on schema eps to eps_profile_owner;
alter function eps.validate_candidate_profile_extraction(eps.jobs,jsonb,jsonb) owner to eps_profile_owner;
alter function eps.profile_record_scan(uuid,uuid,uuid,jsonb,bigint) owner to eps_profile_owner;
revoke create on schema eps from eps_profile_owner;
revoke all on function eps.validate_candidate_profile_extraction(eps.jobs,jsonb,jsonb),eps.profile_record_scan(uuid,uuid,uuid,jsonb,bigint) from public,anon,authenticated,service_role;
grant execute on function eps.validate_candidate_profile_extraction(eps.jobs,jsonb,jsonb) to eps_candidate_stage_owner;
grant execute on function eps.profile_record_scan(uuid,uuid,uuid,jsonb,bigint) to eps_candidate_apply_owner;
grant execute on function eps.specs_stage_assert(boolean,text),eps.specs_stage_shape(jsonb,text[],text[]) to eps_profile_owner;
grant select,update(duration_ms) on eps.candidate_media to eps_profile_owner;
-- candidate_media check constraints call this helper when the duration is written.
grant execute on function eps.english_transcript_text_valid(text) to eps_profile_owner;
create policy profile_media_read on eps.candidate_media for select to eps_profile_owner using(true);
create policy profile_media_duration on eps.candidate_media for update to eps_profile_owner using(true) with check(true);

-- Exact-once patches (owners, security and grants of the patched functions are unchanged).
do $m29_patch$declare item record;source text;definition text;found integer;begin
 for item in select * from(values
  ('eps.candidate_validate_stage(eps.jobs,text,jsonb)'::regprocedure,
   $n1$'provider_error_code']||case when p_job.input#>>'{configuration,english_transcript_version}'='1.0'then array['english_transcript']else'{}'::text[]end,$n1$,
   $p1$'provider_error_code']||case when p_job.input#>>'{configuration,english_transcript_version}'='1.0'then array['english_transcript']else'{}'::text[]end||case when p_job.input#>>'{configuration,profile_extraction_version}'='1.0'then array['profile_extraction']else'{}'::text[]end,$p1$),
  ('eps.candidate_validate_stage(eps.jobs,text,jsonb)'::regprocedure,
   $n2$perform eps.validate_candidate_english_transcript(p_job,p_schema,p_payload,transcribed.payload->'original_transcript');$n2$,
   $p2$perform eps.validate_candidate_english_transcript(p_job,p_schema,p_payload,transcribed.payload->'original_transcript');
  perform eps.validate_candidate_profile_extraction(p_job,p_payload,transcribed.payload->'original_transcript');$p2$),
  ('eps.get_candidate_stage_input(uuid,uuid,text)'::regprocedure,
   $n3$then jsonb_build_object('english_transcript_version','1.0')else'{}'::jsonb end,$n3$,
   $p3$then jsonb_build_object('english_transcript_version','1.0')else'{}'::jsonb end||case when job.input#>>'{configuration,profile_extraction_version}'='1.0'then jsonb_build_object('profile_extraction_version','1.0')else'{}'::jsonb end,$p3$),
  ('eps.enqueue_candidate_scan(uuid)'::regprocedure,
   $n4$else jsonb_build_object('english_transcript_version',config.english_transcript_version)end);$n4$,
   $p4$else jsonb_build_object('english_transcript_version',config.english_transcript_version)end||case when config.profile_extraction_version is null then '{}'::jsonb else jsonb_build_object('profile_extraction_version',config.profile_extraction_version)end);$p4$),
  ('public.eps_rescan_candidate_media(uuid,text)'::regprocedure,
   $n4$else jsonb_build_object('english_transcript_version',config.english_transcript_version)end);$n4$,
   $p4$else jsonb_build_object('english_transcript_version',config.english_transcript_version)end||case when config.profile_extraction_version is null then '{}'::jsonb else jsonb_build_object('profile_extraction_version',config.profile_extraction_version)end);$p4$),
  ('eps.apply_candidate_scan(uuid,uuid,text,text,jsonb)'::regprocedure,
   $n5$ result:=jsonb_build_object('candidate_id',candidate_id,'candidate_media_id',media_id,$n5$,
   $p5$ perform eps.profile_record_scan(candidate_id,media_id,job.id,extracted.payload->'profile_extraction',(prepared.payload#>>'{probe,duration_ms}')::bigint);
 result:=jsonb_build_object('candidate_id',candidate_id,'candidate_media_id',media_id,$p5$))v(signature,needle,patch) loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n') into source,definition from pg_proc where oid=item.signature;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>1 or position(item.patch in source)>0 then raise exception 'M29_ANCHOR_REQUIRED:%:%',item.signature,found;end if;
  execute replace(definition,source,replace(source,item.needle,item.patch));
 end loop;
end$m29_patch$;
