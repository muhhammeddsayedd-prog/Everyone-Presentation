-- m30: automatic merge on upload, combined facts, one copy per video, "Link to this profile" combining photos,
-- labels and project picks, and the repeat-copy backfill. Synthetic metadata only. Runs as supabase_admin; rolls back.
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values
 ('c3000000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m30-producer@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c3000000-0000-4000-8000-0000000000a1',capability
 from unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write','cast.upload','cast.review']) capability;
insert into public.projects(id,name) values('c3000000-0000-4000-8000-00000000c001','M30 project one'),('c3000000-0000-4000-8000-00000000c002','M30 project two');
insert into public.project_memberships(project_id,principal_id,can_write) values
 ('c3000000-0000-4000-8000-00000000c001','c3000000-0000-4000-8000-0000000000a1',true),('c3000000-0000-4000-8000-00000000c002','c3000000-0000-4000-8000-0000000000a1',true);
insert into eps.workspaces(id,project_id) values('c3000000-0000-4000-8000-00000000d001','c3000000-0000-4000-8000-00000000c001'),('c3000000-0000-4000-8000-00000000d002','c3000000-0000-4000-8000-00000000c002');

create function pg_temp.facts(p jsonb) returns jsonb language sql as $$
 select '{"name":null,"casting_id":null,"age_or_range":null,"stated_gender":null,"height_measurements":null,"languages":[],"accents":[],"skills_experience":null,"city":null,"previous_projects_roles":null,"classification":null}'::jsonb||p
$$;
create function pg_temp.person(id uuid,created timestamptz,f jsonb,sources jsonb) returns void language sql as $$
 insert into eps.candidates(id,facts,casting_id,source_kind,field_sources,created_by,created_at)
 values(id,pg_temp.facts(f),f->>'casting_id','manual',sources,'c3000000-0000-4000-8000-0000000000a1',created)
$$;
-- A ready video with frames at the given times, stored as one introduction of a person.
create function pg_temp.tape(person uuid,media uuid,video uuid,sha text,created timestamptz,times int[],chosen int[]) returns uuid[] language plpgsql as $$
declare frames uuid[]:='{}';t int;f uuid;begin
 insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,width,height,duration_ms,status)
  values(video,'c3000000-0000-4000-8000-00000000d001','candidate_video','v.mp4','video/mp4','eps-candidate-assets','assets/m30/'||video||'.mp4',1000,sha,640,480,10000,'ready');
 foreach t in array times loop
  f:=gen_random_uuid();frames:=frames||f;
  insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,width,height,status,source_asset_id,producing_job_id,producing_attempt_id,output_stage,output_key,source_timestamp_ms)
   values(f,'c3000000-0000-4000-8000-00000000d001','candidate_frame','f.jpg','image/jpeg','eps-candidate-outputs','frames/m30/'||f||'.jpg',1000,repeat('c',64),320,240,'ready',video,gen_random_uuid(),gen_random_uuid(),'prepare_candidate','frame_'||t,t);
 end loop;
 insert into eps.candidate_media(id,candidate_id,source_asset_id,selected_frame_asset_ids,created_at)
  values(media,person,video,array(select frames[i] from unnest(chosen) i),created);
 insert into eps.candidate_media_frames(candidate_media_id,asset_id) select media,x from unnest(frames) x;
 return frames;
end$$;
-- A finished upload job waiting at the save step, with extracted facts (or none) and evidence for each supplied fact.
create function pg_temp.stage_job(job uuid,workspace uuid,project uuid,video uuid,sha text,target uuid,f jsonb,times int[]) returns void language plpgsql as $$
declare input jsonb;hash text:=repeat('1',64);stage text;payload uuid;completed jsonb:='[]';attempt uuid;prepare_attempt uuid:=gen_random_uuid();frames jsonb:='[]';t int;fid uuid;facts jsonb;evidence jsonb;upload uuid:=gen_random_uuid();begin
 insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,width,height,duration_ms,status)
  values(video,workspace,'candidate_video','u.mp4','video/mp4','eps-candidate-assets','assets/m30/'||video||'.mp4',1000,sha,640,480,10000,'ready');
 foreach t in array times loop
  fid:=gen_random_uuid();
  insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,width,height,status,source_asset_id,producing_job_id,producing_attempt_id,output_stage,output_key,source_timestamp_ms)
   values(fid,workspace,'candidate_frame','f.jpg','image/jpeg','eps-candidate-outputs','frames/m30/'||fid||'.jpg',1000,repeat('e',64),320,240,'ready',video,job,prepare_attempt,'prepare_candidate','frame_'||t,t);
  frames:=frames||jsonb_build_array(jsonb_build_object('frame_asset_id',fid,'timestamp_ms',t,'width',320,'height',240,'sha256',repeat('e',64),'quality_flags','[]'::jsonb));
 end loop;
 facts:=case when f is not null then pg_temp.facts(f) end;
 select coalesce(jsonb_agg(jsonb_build_object('field_path','facts.'||key,'source',jsonb_build_object('asset_id',video,'segment_index',0,'quote','synthetic','start_ms',0,'end_ms',1000,'page',null,'paragraph',null))),'[]')
  into evidence from jsonb_each(coalesce(facts,'{}')) where value<>'null'::jsonb and value<>'[]'::jsonb;
 input:=jsonb_build_object('schema_version','1.0','workspace_id',workspace,'project_id',project,'source_asset_id',video,'source_size_bytes',1000,'source_mime_type','video/mp4',
  'source_declared_sha256',null,'target_candidate_id',target,'target_candidate_row_version',1,'configuration',jsonb_build_object('transcription_model','synthetic','extraction_model','synthetic','prompt_version','synthetic','schema_version','1.0','media_implementation_version','synthetic'));
 foreach stage in array array['prepare_candidate','transcribe_candidate','extract_candidate','select_frames'] loop
  attempt:=case when stage='prepare_candidate' then prepare_attempt else gen_random_uuid() end;payload:=gen_random_uuid();
  insert into eps.candidate_stage_payloads(id,workspace_id,job_id,stage,attempt_id,input_hash,result_schema,payload) values(payload,workspace,job,stage,attempt,hash,
   case stage when 'prepare_candidate' then 'media-preparation.v1' when 'transcribe_candidate' then 'candidate-transcript-stage.v1' when 'extract_candidate' then 'candidate-extraction-stage.v1' else 'frame-selection-stage.v1' end,
   case stage when 'prepare_candidate' then jsonb_build_object('source_asset_id',video,'source_sha256',sha,'probe',jsonb_build_object('has_audio',true),'sampled_frames',frames)
    when 'transcribe_candidate' then case when f is null then jsonb_build_object('source_asset_id',video,'transcript_asset',null,'original_transcript',null,'languages','[]'::jsonb,'missing_transcript_reason','NO_INTELLIGIBLE_AUDIO')
     else jsonb_build_object('source_asset_id',video,'transcript_asset',null,'original_transcript',jsonb_build_object('source_asset_id',video,'original_text','synthetic transcript',
      'segments',jsonb_build_array(jsonb_build_object('index',0,'start_ms',0,'end_ms',1000,'text','synthetic transcript'))),'languages','["ar"]'::jsonb) end
    when 'extract_candidate' then case when f is null then jsonb_build_object('source_asset_id',video,'result',null,'manual_profile_required',true)
     else jsonb_build_object('source_asset_id',video,'result',jsonb_build_object('schema_version','1.0','source_asset_id',video,'facts',facts,'evidence',evidence,'project_availability_statement',null)) end
    else jsonb_build_object('source_asset_id',video,'selected_frames',(select coalesce(jsonb_agg(jsonb_build_object('frame_asset_id',x->>'frame_asset_id')),'[]') from jsonb_array_elements(frames) with ordinality s(x,n) where n<=3),
     'insufficient_frames_reason',case when jsonb_array_length(frames)<3 then 'SYNTHETIC_FEW_FRAMES' end,'selection_method','vision') end);
  completed:=completed||jsonb_build_array(jsonb_build_object('stage',stage,'attempt_id',attempt,'input_hash',hash,'result',jsonb_build_object('stage_output_id',payload)));
 end loop;
 insert into eps.jobs(id,workspace_id,requested_by,kind,resource_id,input_asset_id,input,input_hash,input_hash_version,dedupe_key,status,stage,current_attempt_id,lease_token_digest,lease_expires_at,completed_stages,correlation_id)
  values(job,workspace,'c3000000-0000-4000-8000-0000000000a1','candidate_scan',upload,video,input,hash,'eps.candidate-input.pg-jsonb.v1',encode(sha256(convert_to(job::text,'UTF8')),'hex'),'running','apply_candidate',
   'c3000000-0000-4000-8000-0000000000ff',encode(sha256(convert_to('m30-lease','UTF8')),'hex'),clock_timestamp()+interval '5 minutes',completed,'candidate:'||job::text);
end$$;
create function pg_temp.apply(job uuid,video uuid) returns jsonb language plpgsql as $$
declare r jsonb;begin
 r:=eps.apply_candidate_scan(job,'c3000000-0000-4000-8000-0000000000ff','m30-lease',repeat('1',64),jsonb_build_object('source_asset_id',video));
 update eps.jobs set status='succeeded',result=r,lease_token_digest=null,lease_expires_at=null where id=job;
 return r;
end$$;

-- People. A: older, age typed by staff, Arabic. B/C: the same person twice (C older), same video file.
select pg_temp.person('c3000000-0000-4000-8000-0000000e000a','2026-01-01','{"name":"Synthetic Atef","casting_id":"SYN-A","age_or_range":"13","languages":["Arabic"]}',
 '{"age_or_range":{"kind":"manual","principal_id":"c3000000-0000-4000-8000-0000000000a1"}}');
select pg_temp.person('c3000000-0000-4000-8000-0000000e000c','2026-01-02','{"name":"Synthetic Dup","casting_id":"SYN-C"}','{}');
select pg_temp.person('c3000000-0000-4000-8000-0000000e000b','2026-01-05','{"name":"Synthetic Dup","casting_id":"SYN-B","city":"Luxor","previous_projects_roles":"Ad X"}','{}');
select pg_temp.person('c3000000-0000-4000-8000-0000000e000d','2026-01-06','{"name":"Synthetic Repeat","casting_id":"SYN-D"}','{}');
select set_config('m30.fa',(select array_to_string(pg_temp.tape('c3000000-0000-4000-8000-0000000e000a','c3000000-0000-4000-8000-0000000b000a','c3000000-0000-4000-8000-0000000a000a',repeat('a',64),'2026-01-01',array[100,200],array[2,1]),',')),true);
select set_config('m30.fc',(select array_to_string(pg_temp.tape('c3000000-0000-4000-8000-0000000e000c','c3000000-0000-4000-8000-0000000b000c','c3000000-0000-4000-8000-0000000a000c',repeat('9',64),'2026-01-02',array[100,300],array[1]),',')),true);
select set_config('m30.fb',(select array_to_string(pg_temp.tape('c3000000-0000-4000-8000-0000000e000b','c3000000-0000-4000-8000-0000000b000b','c3000000-0000-4000-8000-0000000a000b',repeat('9',64),'2026-01-05',array[100,300],array[1]),',')),true);
-- Archive positions: B and C both have their video at position 1 (as every archive import does).
update eps.candidate_media set source_position=1 where id in('c3000000-0000-4000-8000-0000000b000b','c3000000-0000-4000-8000-0000000b000c');
-- D already carries the same file twice (pre-m30 state, e.g. an earlier link).
select pg_temp.tape('c3000000-0000-4000-8000-0000000e000d','c3000000-0000-4000-8000-0000000b00d1','c3000000-0000-4000-8000-0000000a00d1',repeat('8',64),'2026-01-06',array[100],array[1]);
select pg_temp.tape('c3000000-0000-4000-8000-0000000e000d','c3000000-0000-4000-8000-0000000b00d2','c3000000-0000-4000-8000-0000000a00d2',repeat('8',64),'2026-01-07',array[100],array[1]);
-- B: archive photo as cover plus labels; C: one archive photo, no labels.
insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,sha256,width,height,status)
select id,'c3000000-0000-4000-8000-00000000d001','candidate_photo','p.jpg','image/jpeg','eps-candidate-photos','archive/m30/'||id||'.jpg',1000,repeat('d',64),400,500,'ready'
from unnest(array['c3000000-0000-4000-8000-000000010001','c3000000-0000-4000-8000-000000010002','c3000000-0000-4000-8000-000000010003','c3000000-0000-4000-8000-000000010004']::uuid[]) id;
insert into eps.candidate_photos(id,candidate_id,position,asset_id,thumb_asset_id,width,height,source_key) values
 ('c3000000-0000-4000-8000-00000002000b','c3000000-0000-4000-8000-0000000e000b',1,'c3000000-0000-4000-8000-000000010001','c3000000-0000-4000-8000-000000010002',400,500,'m30/b'),
 ('c3000000-0000-4000-8000-00000002000c','c3000000-0000-4000-8000-0000000e000c',1,'c3000000-0000-4000-8000-000000010003','c3000000-0000-4000-8000-000000010004',400,500,'m30/c');
insert into eps.candidate_attributes(candidate_id,cover_photo_id,name_ar,talent_type,tags) values('c3000000-0000-4000-8000-0000000e000b','c3000000-0000-4000-8000-00000002000b','مكرر','real_family','{tagb}');
-- B is in project one, picked with its own frame at 100 ms as the picture.
insert into eps.workspace_candidates(id,workspace_id,candidate_id,selected_candidate_media_id,selected_frame_asset_ids,portrait_asset_id,portrait_source,media_selection_state) values
 ('c3000000-0000-4000-8000-00000003000b','c3000000-0000-4000-8000-00000000d001','c3000000-0000-4000-8000-0000000e000b','c3000000-0000-4000-8000-0000000b000b',
  array[split_part(current_setting('m30.fb'),',',1)::uuid],split_part(current_setting('m30.fb'),',',1)::uuid,'frame','pinned');

-- Upload jobs (no person chosen unless stated).
select pg_temp.stage_job('c3000000-0000-4000-8000-000000040001','c3000000-0000-4000-8000-00000000d002','c3000000-0000-4000-8000-00000000c002','c3000000-0000-4000-8000-0000000a0001',repeat('a',64),null,
 '{"name":"Synthetic Atef","age_or_range":"14","city":"Cairo","languages":["arabic","English"]}',array[100,200]);
select pg_temp.stage_job('c3000000-0000-4000-8000-000000040002','c3000000-0000-4000-8000-00000000d001','c3000000-0000-4000-8000-00000000c001','c3000000-0000-4000-8000-0000000a0002',repeat('b',64),null,
 '{"name":"Synthetic A. Atef","casting_id":"syn-a","city":"Giza"}',array[100]);
select pg_temp.stage_job('c3000000-0000-4000-8000-000000040003','c3000000-0000-4000-8000-00000000d001','c3000000-0000-4000-8000-00000000c001','c3000000-0000-4000-8000-0000000a0003',repeat('c',64),null,
 '{"name":"Synthetic Atef"}',array[100]);
select pg_temp.stage_job('c3000000-0000-4000-8000-000000040004','c3000000-0000-4000-8000-00000000d001','c3000000-0000-4000-8000-00000000c001','c3000000-0000-4000-8000-0000000a0004',repeat('d',64),null,
 '{"casting_id":"SYN-A","city":"Alexandria","skills_experience":"Dance"}',array[100]);
select pg_temp.stage_job('c3000000-0000-4000-8000-000000040005','c3000000-0000-4000-8000-00000000d002','c3000000-0000-4000-8000-00000000c002','c3000000-0000-4000-8000-0000000a0005',repeat('a',64),'c3000000-0000-4000-8000-0000000e000a',
 null,array[100]);
-- A family tape on two different people (live has 124 such files); uploading it again must not merge anyone.
select pg_temp.person('c3000000-0000-4000-8000-0000000e00f1','2026-01-08','{"name":"Synthetic Family One","casting_id":"SYN-F1"}','{}');
select pg_temp.person('c3000000-0000-4000-8000-0000000e00f2','2026-01-09','{"name":"Synthetic Family Two","casting_id":"SYN-F2"}','{}');
select pg_temp.tape('c3000000-0000-4000-8000-0000000e00f1','c3000000-0000-4000-8000-0000000b00f1','c3000000-0000-4000-8000-0000000a00f1',repeat('7',64),'2026-01-08',array[100],array[1]);
select pg_temp.tape('c3000000-0000-4000-8000-0000000e00f2','c3000000-0000-4000-8000-0000000b00f2','c3000000-0000-4000-8000-0000000a00f2',repeat('7',64),'2026-01-09',array[100],array[1]);
select pg_temp.stage_job('c3000000-0000-4000-8000-000000040006','c3000000-0000-4000-8000-00000000d001','c3000000-0000-4000-8000-00000000c001','c3000000-0000-4000-8000-0000000a0006',repeat('7',64),null,
 '{"name":"Synthetic Family One"}',array[100]);
set local session_replication_role=origin;

do $$declare r jsonb;a eps.candidates;pool eps.workspace_candidates;n int;begin
 -- 1. Same video file, no person chosen: joins A in project two; the repeat copy is hidden and the project uses A's first copy.
 r:=pg_temp.apply('c3000000-0000-4000-8000-000000040001','c3000000-0000-4000-8000-0000000a0001');
 if r->>'candidate_id'<>'c3000000-0000-4000-8000-0000000e000a' or r->>'candidate_outcome'<>'tape_added' or r->>'membership_outcome'<>'added'
  or r->>'candidate_media_id'<>'c3000000-0000-4000-8000-0000000b000a' then raise exception 'M30_FAIL same video %',r;end if;
 if (select duplicate_of_media_id from eps.candidate_media where source_asset_id='c3000000-0000-4000-8000-0000000a0001')<>'c3000000-0000-4000-8000-0000000b000a' then raise exception 'M30_FAIL repeat not hidden';end if;
 select * into pool from eps.workspace_candidates where id=(r->>'workspace_candidate_id')::uuid;
 if pool.selected_candidate_media_id<>'c3000000-0000-4000-8000-0000000b000a' or pool.selected_frame_asset_ids<>array[split_part(current_setting('m30.fa'),',',2)::uuid,split_part(current_setting('m30.fa'),',',1)::uuid]
 then raise exception 'M30_FAIL project pick %',to_jsonb(pool);end if;
 select * into a from eps.candidates where id='c3000000-0000-4000-8000-0000000e000a';
 -- Staff-typed age wins over the newer video; the empty city is filled; languages combine ignoring case.
 if a.facts->>'age_or_range'<>'13' or a.facts->>'city'<>'Cairo' or a.facts->'languages'<>'["Arabic","English"]'::jsonb or a.field_sources#>>'{city,kind}'<>'transcript'
  or a.field_sources#>>'{age_or_range,kind}'<>'manual' then raise exception 'M30_FAIL facts after same video %',a.facts;end if;
 if (select count(*) from eps.candidates where facts->>'name'='Synthetic Atef')<>1 then raise exception 'M30_FAIL a second profile was created';end if;

 -- 1b. A file shared by several people identifies nobody: a new profile, even with a matching name.
 r:=pg_temp.apply('c3000000-0000-4000-8000-000000040006','c3000000-0000-4000-8000-0000000a0006');
 if r->>'candidate_outcome'<>'created' or r->>'candidate_id' in('c3000000-0000-4000-8000-0000000e00f1','c3000000-0000-4000-8000-0000000e00f2') then raise exception 'M30_FAIL shared file merged %',r;end if;
 -- Cleanup candidates: only B/C (same file on exactly the two of them, same name). The family file has three holders now.
 if (select jsonb_agg(jsonb_build_array(source_id,target_id,reason)) from eps.merge_backfill_pairs())
   <>'[["c3000000-0000-4000-8000-0000000e000b","c3000000-0000-4000-8000-0000000e000c","same_video"]]'::jsonb
 then raise exception 'M30_FAIL backfill pairs %',(select jsonb_agg(to_jsonb(p)) from eps.merge_backfill_pairs() p);end if;

 -- 2. A stated casting ID (any case) joins A; the newest unprotected value wins.
 r:=pg_temp.apply('c3000000-0000-4000-8000-000000040002','c3000000-0000-4000-8000-0000000a0002');
 if r->>'candidate_id'<>'c3000000-0000-4000-8000-0000000e000a' or r->>'candidate_outcome'<>'tape_added' then raise exception 'M30_FAIL casting id %',r;end if;
 select * into a from eps.candidates where id='c3000000-0000-4000-8000-0000000e000a';
 if a.facts->>'city'<>'Giza' or a.facts->>'name'<>'Synthetic A. Atef' or a.casting_id<>'SYN-A' or a.facts->>'casting_id'<>'SYN-A' then raise exception 'M30_FAIL newest wins %',a.facts;end if;

 -- 3. Same name only: never merged automatically.
 r:=pg_temp.apply('c3000000-0000-4000-8000-000000040003','c3000000-0000-4000-8000-0000000a0003');
 if r->>'candidate_id'='c3000000-0000-4000-8000-0000000e000a' or r->>'candidate_outcome'<>'created' then raise exception 'M30_FAIL name-only merged %',r;end if;

 -- 4. Reviewed values win; gaps still fill (and the profile then needs a fresh confirmation).
 update eps.candidates set reviewed_at=clock_timestamp(),reviewed_by='c3000000-0000-4000-8000-0000000000a1',reviewed_facts_fingerprint=eps.cast_fingerprint(facts,field_sources) where id='c3000000-0000-4000-8000-0000000e000a';
 r:=pg_temp.apply('c3000000-0000-4000-8000-000000040004','c3000000-0000-4000-8000-0000000a0004');
 select * into a from eps.candidates where id='c3000000-0000-4000-8000-0000000e000a';
 if r->>'candidate_id'<>'c3000000-0000-4000-8000-0000000e000a' or a.facts->>'city'<>'Giza' or a.facts->>'skills_experience'<>'Dance' or r->>'review_status'<>'unreviewed'
 then raise exception 'M30_FAIL reviewed protection % %',r,a.facts;end if;

 -- 5. A further tape for A of a file A already has: kept but hidden; facts untouched (no extraction).
 r:=pg_temp.apply('c3000000-0000-4000-8000-000000040005','c3000000-0000-4000-8000-0000000a0005');
 if r->>'candidate_media_id'<>'c3000000-0000-4000-8000-0000000b000a' or r->>'membership_outcome'<>'already_member' then raise exception 'M30_FAIL explicit repeat %',r;end if;
 select count(*) into n from eps.candidate_media where candidate_id='c3000000-0000-4000-8000-0000000e000a' and duplicate_of_media_id is null;
 if n<>3 then raise exception 'M30_FAIL A visible tapes %',n;end if;
end$$;

-- 6. As the producer: the profile lists each video once; "Link to this profile" combines B into C.
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"c3000000-0000-4000-8000-0000000000a1","role":"authenticated","is_anonymous":false}',true),set_config('request.jwt.claim.sub','c3000000-0000-4000-8000-0000000000a1',true);
do $$declare media jsonb;b jsonb;c jsonb;linked jsonb;begin
 media:=public.eps_get_candidate_media('c3000000-0000-4000-8000-0000000e000a');
 if jsonb_array_length(media)<>3 or exists(select 1 from jsonb_array_elements(media) m where m->>'source_asset_id' in('c3000000-0000-4000-8000-0000000a0001','c3000000-0000-4000-8000-0000000a0005'))
 then raise exception 'M30_FAIL profile lists repeats %',media;end if;
 b:=public.eps_get_candidate('c3000000-0000-4000-8000-0000000e000b');c:=public.eps_get_candidate('c3000000-0000-4000-8000-0000000e000c');
 linked:=public.eps_resolve_candidate_duplicate('c3000000-0000-4000-8000-0000000e000b',jsonb_build_object('row_version',(b->>'row_version')::int,'action','link_existing',
  'existing_candidate_id','c3000000-0000-4000-8000-0000000e000c','existing_candidate_row_version',(c->>'row_version')::int),'m30-link-b-into-c-0001');
 if linked->>'id'<>'c3000000-0000-4000-8000-0000000e000c' or linked#>>'{facts,city}'<>'Luxor' or linked#>>'{facts,previous_projects_roles}'<>'Ad X' or linked#>>'{facts,casting_id}'<>'SYN-C'
 then raise exception 'M30_FAIL link facts %',linked;end if;
 media:=public.eps_get_candidate_media('c3000000-0000-4000-8000-0000000e000c');
 if jsonb_array_length(media)<>1 or media#>>'{0,id}'<>'c3000000-0000-4000-8000-0000000b000c' then raise exception 'M30_FAIL link media %',media;end if;
end$$;
reset role;
do $$declare pool eps.workspace_candidates;attr eps.candidate_attributes;begin
 select * into pool from eps.workspace_candidates where id='c3000000-0000-4000-8000-00000003000b';
 if pool.candidate_id<>'c3000000-0000-4000-8000-0000000e000c' or pool.selected_candidate_media_id<>'c3000000-0000-4000-8000-0000000b000c'
  or pool.selected_frame_asset_ids<>array[split_part(current_setting('m30.fc'),',',1)::uuid] or pool.portrait_asset_id<>split_part(current_setting('m30.fc'),',',1)::uuid or pool.portrait_source<>'frame'
 then raise exception 'M30_FAIL link project pick %',to_jsonb(pool);end if;
 if (select string_agg(id::text||'@'||position,',' order by position) from eps.candidate_photos where candidate_id='c3000000-0000-4000-8000-0000000e000c')
  <>'c3000000-0000-4000-8000-00000002000c@1,c3000000-0000-4000-8000-00000002000b@2' then raise exception 'M30_FAIL link photos';end if;
 select * into attr from eps.candidate_attributes where candidate_id='c3000000-0000-4000-8000-0000000e000c';
 if attr.cover_photo_id is distinct from 'c3000000-0000-4000-8000-00000002000b' or attr.name_ar<>'مكرر' or attr.talent_type<>'real_family'
  or exists(select 1 from eps.candidate_attributes where candidate_id='c3000000-0000-4000-8000-0000000e000b') then raise exception 'M30_FAIL link labels %',to_jsonb(attr);end if;
 if (select merged_into_candidate_id from eps.candidates where id='c3000000-0000-4000-8000-0000000e000b')<>'c3000000-0000-4000-8000-0000000e000c' then raise exception 'M30_FAIL link source';end if;
 if eps.candidate_dedupe_media('c3000000-0000-4000-8000-0000000e000c')<>0 then raise exception 'M30_FAIL dedupe not idempotent';end if;
 if (select source_position from eps.candidate_media where id='c3000000-0000-4000-8000-0000000b000b')<>2 then raise exception 'M30_FAIL archive position not shifted';end if;
end$$;

-- 7. Backfill: preview counts, then hide D's existing repeat once.
do $$declare p jsonb;h jsonb;begin
 p:=eps.merge_backfill_preview();
 if (p->>'people_with_repeat_videos')::int<>1 or (p->>'repeat_copies_to_hide')::int<>1 then raise exception 'M30_FAIL preview %',p;end if;
 h:=eps.merge_hide_existing_repeats();
 if h<>'{"people":1,"hidden_copies":1}'::jsonb or (select duplicate_of_media_id from eps.candidate_media where id='c3000000-0000-4000-8000-0000000b00d2')<>'c3000000-0000-4000-8000-0000000b00d1'
 then raise exception 'M30_FAIL backfill %',h;end if;
 if eps.merge_hide_existing_repeats()<>'{"people":0,"hidden_copies":0}'::jsonb then raise exception 'M30_FAIL backfill rerun';end if;
end$$;

-- 8. Nobody but the owners can call the merge routines.
do $$begin
 if has_function_privilege('authenticated','eps.candidate_take_facts(uuid,jsonb,jsonb,boolean)','execute') or has_function_privilege('anon','eps.candidate_absorb(uuid,uuid)','execute')
  or has_function_privilege('service_role','eps.merge_backfill_preview()','execute') or not has_function_privilege('eps_cast_owner','eps.candidate_absorb(uuid,uuid)','execute')
 then raise exception 'M30_FAIL privileges';end if;
end$$;

select json_build_object('result','passed','file','m30-auto-merge','checks',json_build_array('same_video_joins_existing','repeat_hidden','project_uses_first_copy','manual_value_wins',
 'gap_filled','languages_combined_case_insensitive','casting_id_joins_existing','newest_wins','casting_id_kept','name_only_not_merged','reviewed_value_wins','reviewed_gap_filled',
 'explicit_tape_repeat_hidden','profile_lists_each_video_once','link_combines_facts','link_hides_repeat','link_moves_project_pick_and_picture','link_moves_photos_in_order',
 'link_moves_labels_and_cover','link_shifts_archive_positions','dedupe_idempotent','shared_file_never_merges','backfill_pairs_safe_only','backfill_preview','backfill_hides_once','backfill_rerun_noop','privileges'))::text;
rollback;
