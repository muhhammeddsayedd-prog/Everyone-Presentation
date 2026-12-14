-- m73 (2026-12-13): the 0:00 frame of a person's newest tape is their main picture. Additive, forward-only.
--
-- Owner decision 2026-12-10: every library person's main picture (library, profile, new project rows, slides) is the
-- very first frame (0:00) of their newest tape; people without a tape keep their archive cover photo. Existing project
-- pictures switch too unless someone picked or framed one by hand. Ready versions never change (they are frozen).
--
--  1. eps.frame_zero_asset(candidate): the ready extracted frame at 0-100 ms of the newest non-duplicate ready tape
--     (same "newest" as eps.cast_default_media: created_at desc, id desc), else null. A real frame of the tape, never
--     generated.
--  2. eps.cast_default_media: portrait = that frame, else the cover photo, else the tape's first chosen frame (as before).
--  3. eps.cast_library_dto_cycle7: portrait_frame_asset_id = that frame; the old chosen-frame fallback is only sent when
--     the person has no archive photo, so a client that shows the frame first (web from this release) shows the 0:00
--     frame or exactly what it showed before. Keys and shapes are unchanged.
--  4. Getting the frame: one ordinary manual frame_extract job with timestamps_ms [0] per tape (frame-extraction.v1,
--     no AI). eps.frame_zero_enqueue is called (a) by public.eps_request_auto_frames for the newest tape whenever the
--     app opens a person or a tape is uploaded (as that user, never blocking), and (b) once, for the whole library, by
--     eps.frame_zero_backfill (postgres only), which spaces the dispatches (outbox available_at) so the bulk run never
--     builds a queue in front of anyone's own frame cuts. Jobs are recognised by correlation_id 'frames-zero:' and a
--     once-per-tape dedupe key.
--  5. When a 0:00 frame lands (trigger on eps.candidate_media_frames), the person's project rows that still show the
--     default picture switch to it: rows with no picture, the archive cover photo, or an older 0:00 frame, and no
--     manual crop. Rows that are hand-framed, intentionally empty, unset (they follow the default) or show any other
--     photo/frame are never touched. Face framing for switched rows runs when the project is next opened (m29).
--  6. Everything runs as the new nologin role eps_frame_zero_owner with narrow policies (as m29's eps_framing_owner).
-- Patched bodies are pinned by md5 of the live source (2026-12-13, history 121; unchanged since 119). A second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m73_target$begin
 if current_user<>'postgres' then raise exception 'M73_TARGET_REQUIRED';end if;
 if exists(select 1 from pg_roles where rolname='eps_frame_zero_owner') or to_regprocedure('eps.frame_zero_asset(uuid)') is not null then raise exception 'M73_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.auto_frames_client()') is null then raise exception 'M73_REQUIRES_WPJ';end if;
 if (select count(*) from eps.frame_extraction_config)<>1 then raise exception 'M73_ONE_CONFIG_REQUIRED';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_default_media(uuid)'::regprocedure)<>'ca3d49815bfa3a76246841c7bbbbef0d'
 or (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_library_dto_cycle7(uuid,jsonb,uuid,boolean)'::regprocedure)<>'4a12e5b8389f0e475e6f73103bcd6281'
 or (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='public.eps_request_auto_frames(uuid)'::regprocedure)<>'ced5321fdd7a233e6eb17aa364c7dc4d'
 or (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.frame_capture_input(uuid,uuid)'::regprocedure)<>'71ffc90a30e855579f74b74e3549316d'
 then raise exception 'M73_TARGET_CHANGED';end if;
end$m73_target$;

-- 1. The owner role and what it may touch.
create role eps_frame_zero_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_frame_zero_owner to postgres;
grant authenticated to eps_frame_zero_owner with inherit true,set false,admin false;
grant usage on schema eps,public to eps_frame_zero_owner;
grant select on eps.candidates,eps.candidate_media,eps.candidate_media_frames,eps.candidate_photos,eps.candidate_attributes,eps.media_assets,eps.frame_extraction_config to eps_frame_zero_owner;
create policy frame_zero_candidates_read on eps.candidates for select to eps_frame_zero_owner using(true);
create policy frame_zero_media_read on eps.candidate_media for select to eps_frame_zero_owner using(true);
create policy frame_zero_frames_read on eps.candidate_media_frames for select to eps_frame_zero_owner using(true);
create policy frame_zero_photos_read on eps.candidate_photos for select to eps_frame_zero_owner using(true);
create policy frame_zero_attributes_read on eps.candidate_attributes for select to eps_frame_zero_owner using(true);
create policy frame_zero_assets_read on eps.media_assets for select to eps_frame_zero_owner using(purpose in('candidate_video','candidate_frame','candidate_photo'));
create policy frame_zero_config_read on eps.frame_extraction_config for select to eps_frame_zero_owner using(true);
grant select,update(portrait_asset_id,portrait_source,media_selection_state,selected_candidate_media_id,row_version,updated_at) on eps.workspace_candidates to eps_frame_zero_owner;
create policy frame_zero_pool_read on eps.workspace_candidates for select to eps_frame_zero_owner using(true);
create policy frame_zero_pool_switch on eps.workspace_candidates for update to eps_frame_zero_owner using(archived_at is null and portrait_crop is null)
 with check(portrait_source='frame' and portrait_asset_id is not null and portrait_crop is null);
grant select,insert on eps.jobs,eps.frame_extraction_requests,eps.outbox_events to eps_frame_zero_owner;
create policy frame_zero_jobs_read on eps.jobs for select to eps_frame_zero_owner using(kind='frame_extract');
create policy frame_zero_jobs_insert on eps.jobs for insert to eps_frame_zero_owner
 with check(kind='frame_extract' and stage='extract_frames' and status='queued' and correlation_id like 'frames-zero:%' and input->'timestamps_ms'='[0]'::jsonb);
create policy frame_zero_requests_read on eps.frame_extraction_requests for select to eps_frame_zero_owner using(true);
create policy frame_zero_requests_insert on eps.frame_extraction_requests for insert to eps_frame_zero_owner
 with check(exists(select 1 from eps.jobs j where j.id=job_id and j.kind='frame_extract' and j.correlation_id like 'frames-zero:%'));
create policy frame_zero_outbox_read on eps.outbox_events for select to eps_frame_zero_owner using(stage='extract_frames');
create policy frame_zero_outbox_insert on eps.outbox_events for insert to eps_frame_zero_owner
 with check(stage='extract_frames' and exists(select 1 from eps.jobs j where j.id=job_id and j.kind='frame_extract' and j.correlation_id like 'frames-zero:%'));
grant insert on eps.audit_events to eps_frame_zero_owner;
create policy frame_zero_audit on eps.audit_events for insert to eps_frame_zero_owner with check(action in('cast.frame_zero_requested','cast.frame_zero_picture'));
grant execute on function eps.frame_capture_input(uuid,uuid),eps.frame_job_hash(jsonb) to eps_frame_zero_owner;

grant create on schema eps to eps_frame_zero_owner;

-- 2. The 0:00 frame of the newest tape (security invoker: each caller reads under its own policies).
create function eps.frame_zero_asset(p_candidate uuid) returns uuid language sql stable security invoker set search_path='' as $$
 select (select x.id from eps.candidate_media_frames f join eps.media_assets x on x.id=f.asset_id
   where f.candidate_media_id=item.id and x.status='ready' and x.purpose='candidate_frame' and x.source_asset_id=item.source_asset_id
    and x.source_timestamp_ms between 0 and 100
   order by x.source_timestamp_ms,x.id limit 1)
 from eps.candidate_media item join eps.media_assets video on video.id=item.source_asset_id
 where item.candidate_id=p_candidate and item.duplicate_of_media_id is null and video.status='ready' and video.purpose='candidate_video'
 order by item.created_at desc,item.id desc limit 1
$$;

-- 3. One frame_extract job for the 0:00 frame of one tape, requested for p_principal (who must hold cast.read and
-- cast.upload: eps.frame_capture_input checks it). Returns the new job id, or null when the tape already has its 0:00
-- frame, already had a 0:00 job (any outcome) or is not eligible. Never retried automatically.
create function eps.frame_zero_enqueue(p_media uuid,p_principal uuid,p_available_at timestamptz) returns uuid language plpgsql volatile security definer set search_path='' as $$
declare config eps.frame_extraction_config;sha text;key_value text;captured jsonb;input_value jsonb;fingerprint text;job eps.jobs;begin
 if p_media is null or p_principal is null then return null;end if;
 select * into config from eps.frame_extraction_config where id and enabled and native_image_id is not null;
 if not found then return null;end if;
 select a.sha256 into sha from eps.candidate_media m join eps.media_assets a on a.id=m.source_asset_id
  where m.id=p_media and m.duplicate_of_media_id is null and a.purpose='candidate_video' and a.status='ready' and a.sha256~'^[a-f0-9]{64}$'
   and a.duration_ms between 1 and 1800000 and a.origin_workspace_id is not null;
 if sha is null then return null;end if;
 if exists(select 1 from eps.candidate_media_frames f join eps.media_assets x on x.id=f.asset_id
   where f.candidate_media_id=p_media and x.status='ready' and x.purpose='candidate_frame' and x.source_timestamp_ms between 0 and 100) then return null;end if;
 if (select count(*) from eps.candidate_media_frames where candidate_media_id=p_media)>=100 then return null;end if;
 key_value:=encode(sha256(convert_to('frame_zero:v1:'||p_media::text||':'||sha,'UTF8')),'hex');
 if exists(select 1 from eps.jobs where dedupe_key=key_value) then return null;end if;
 captured:=eps.frame_capture_input(p_media,p_principal);
 input_value:=captured||jsonb_build_object('timestamps_ms',jsonb_build_array(0),
  'configuration',jsonb_build_object('implementation_version',config.implementation_version,'native_image_id',config.native_image_id));
 fingerprint:=eps.frame_job_hash(input_value);
 insert into eps.jobs(workspace_id,requested_by,kind,resource_id,input_asset_id,input,input_hash,input_hash_version,dedupe_key,stage,correlation_id)
  values((captured->>'workspace_id')::uuid,p_principal,'frame_extract',p_media,(captured->>'source_asset_id')::uuid,input_value,fingerprint,
   'eps.frame-input.pg-jsonb.v1',key_value,'extract_frames','frames-zero:'||gen_random_uuid()::text) returning * into job;
 insert into eps.frame_extraction_requests(job_id,candidate_media_id,candidate_id,source_asset_id,media_row_version,frozen_input)
  values(job.id,p_media,(captured->>'candidate_id')::uuid,job.input_asset_id,(captured->>'media_row_version')::bigint,input_value);
 insert into eps.outbox_events(job_id,stage,input_hash,dispatch_generation,dedupe_key,available_at)
  values(job.id,job.stage,job.input_hash,1,job.id::text||':1',greatest(coalesce(p_available_at,clock_timestamp()),clock_timestamp()));
 insert into eps.audit_events(principal_id,action,resource_id,request_id,client_type) values(p_principal,'cast.frame_zero_requested',p_media,job.correlation_id,'api');
 return job.id;
exception when unique_violation then return null;
end$$;

-- 4. Project rows that still show the default picture switch to the 0:00 frame (see header 5). Returns rows switched.
create function eps.frame_zero_switch_projects(p_candidate uuid) returns integer language plpgsql volatile security definer set search_path='' as $$
declare zero uuid;zero_media uuid;cover uuid;switched integer;begin
 zero:=eps.frame_zero_asset(p_candidate);if zero is null then return 0;end if;
 select f.candidate_media_id into zero_media from eps.candidate_media_frames f join eps.candidate_media m on m.id=f.candidate_media_id
  where f.asset_id=zero and m.candidate_id=p_candidate limit 1;
 select photo.asset_id into cover from eps.candidate_attributes attr join eps.candidate_photos photo on photo.id=attr.cover_photo_id and photo.candidate_id=attr.candidate_id
  where attr.candidate_id=p_candidate;
 with switched_rows as (
  update eps.workspace_candidates pool set portrait_asset_id=zero,portrait_source='frame',
    selected_candidate_media_id=coalesce(pool.selected_candidate_media_id,zero_media),row_version=pool.row_version+1,updated_at=clock_timestamp()
  where pool.candidate_id=p_candidate and pool.archived_at is null and pool.portrait_crop is null and pool.media_selection_state='pinned'
   and pool.portrait_asset_id is distinct from zero
   and (pool.portrait_asset_id is null
    or pool.portrait_source='photo' and pool.portrait_asset_id=cover
    or pool.portrait_source='frame' and exists(select 1 from eps.candidate_media m join eps.candidate_media_frames f on f.candidate_media_id=m.id
      join eps.media_assets x on x.id=f.asset_id where m.candidate_id=p_candidate and x.id=pool.portrait_asset_id and x.source_timestamp_ms between 0 and 100))
  returning pool.id)
 select count(*) into switched from switched_rows;
 -- Audited as the person whose request produced the frame (the frame's producing job).
 if switched>0 then
  insert into eps.audit_events(principal_id,action,resource_id,request_id,client_type)
   select j.requested_by,'cast.frame_zero_picture',p_candidate,j.correlation_id,'api' from eps.media_assets x join eps.jobs j on j.id=x.producing_job_id where x.id=zero;
 end if;
 return switched;
end$$;

create function eps.frame_zero_frame_added() returns trigger language plpgsql security definer set search_path='' as $$
declare person uuid;begin
 if exists(select 1 from eps.media_assets x where x.id=new.asset_id and x.source_timestamp_ms between 0 and 100) then
  select candidate_id into person from eps.candidate_media where id=new.candidate_media_id;
  begin perform eps.frame_zero_switch_projects(person);
  exception when others then null; -- never blocks storing a frame; the next 0:00 frame or a later sweep retries
  end;
 end if;
 return null;
end$$;

-- 5. Bulk start for the whole library (postgres only). Newest tape of every active person, people already in a project
-- first. Dispatch times are spaced p_spacing_ms apart after any 0:00 job still waiting, so repeated calls continue the
-- schedule. Returns how many jobs were created and when the last one becomes available.
create function eps.frame_zero_backfill(p_principal uuid,p_limit integer,p_spacing_ms integer) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare start_at timestamptz;item record;created integer:=0;job uuid;last_at timestamptz;begin
 if p_principal is null or p_limit is null or p_limit not between 1 and 2000 or p_spacing_ms is null or p_spacing_ms not between 0 and 600000 then
  raise exception 'M73_BACKFILL_ARGUMENTS';end if;
 select greatest(clock_timestamp(),coalesce(max(o.available_at),clock_timestamp())) into start_at
  from eps.outbox_events o join eps.jobs j on j.id=o.job_id where j.kind='frame_extract' and j.correlation_id like 'frames-zero:%' and o.status='pending';
 for item in select newest.id from (
   select distinct on (m.candidate_id) m.id,m.candidate_id from eps.candidate_media m
    join eps.candidates c on c.id=m.candidate_id and c.archived_at is null and c.merged_into_candidate_id is null
    join eps.media_assets v on v.id=m.source_asset_id and v.status='ready' and v.purpose='candidate_video'
   where m.duplicate_of_media_id is null order by m.candidate_id,m.created_at desc,m.id desc) newest
  order by exists(select 1 from eps.workspace_candidates p where p.candidate_id=newest.candidate_id and p.archived_at is null) desc,newest.candidate_id loop
  exit when created>=p_limit;
  last_at:=start_at+make_interval(secs=>(created+1)*p_spacing_ms/1000.0);
  job:=eps.frame_zero_enqueue(item.id,p_principal,last_at);
  if job is not null then created:=created+1;end if;
 end loop;
 return jsonb_build_object('created',created,'last_available_at',case when created>0 then last_at end);
end$$;

do $m73_owner$declare r text;begin
 foreach r in array array['eps.frame_zero_asset(uuid)','eps.frame_zero_enqueue(uuid,uuid,timestamptz)','eps.frame_zero_switch_projects(uuid)',
   'eps.frame_zero_frame_added()','eps.frame_zero_backfill(uuid,integer,integer)'] loop
  execute format('alter function %s owner to eps_frame_zero_owner',r);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',r);
 end loop;
end$m73_owner$;
revoke create on schema eps from eps_frame_zero_owner;
grant execute on function eps.frame_zero_asset(uuid),eps.frame_zero_enqueue(uuid,uuid,timestamptz) to eps_cast_owner;

create trigger frame_zero_projects after insert on eps.candidate_media_frames for each row execute function eps.frame_zero_frame_added();

-- 6. Default picture for new project rows and the Library card (owners and grants are kept by create or replace).
create or replace function eps.cast_default_media(p_candidate uuid) returns jsonb language sql stable set search_path='' as $$
 with intro as (
  select item.id,array(select chosen.frame_id from unnest(item.selected_frame_asset_ids) with ordinality chosen(frame_id,ordinal)
    where exists(select 1 from eps.candidate_media_frames frame join eps.media_assets asset on asset.id=frame.asset_id
     where frame.candidate_media_id=item.id and frame.asset_id=chosen.frame_id and asset.status='ready' and asset.purpose='candidate_frame' and asset.source_asset_id=item.source_asset_id)
    order by chosen.ordinal) frames
  from eps.candidate_media item join eps.media_assets video on video.id=item.source_asset_id
  where item.candidate_id=p_candidate and item.duplicate_of_media_id is null and video.status='ready' and video.purpose='candidate_video'
  order by item.created_at desc,item.id desc limit 1),
 cover as (
  select photo.asset_id from eps.candidate_attributes attr join eps.candidate_photos photo on photo.candidate_id=attr.candidate_id and photo.id=attr.cover_photo_id
   join eps.media_assets asset on asset.id=photo.asset_id where attr.candidate_id=p_candidate and asset.status='ready' and asset.purpose='candidate_photo'),
 zero as (select eps.frame_zero_asset(p_candidate) asset_id)
 select jsonb_build_object('selected_candidate_media_id',(select id from intro),
  'selected_frame_asset_ids',coalesce(to_jsonb((select frames from intro)),'[]'::jsonb),
  'portrait_asset_id',coalesce((select asset_id from zero),(select asset_id from cover),(select frames[1] from intro)),
  'portrait_source',case when (select asset_id from zero) is not null then 'frame' when (select asset_id from cover) is not null then 'photo'
   when (select frames[1] from intro) is not null then 'frame' end)
$$;

create or replace function eps.cast_library_dto_cycle7(p_id uuid,p_match jsonb,p_workspace uuid,p_processing boolean) returns jsonb language sql stable set search_path='' as $$
 select eps.cast_candidate_dto(p_id,p_match)||jsonb_build_object(
  'name_ar',attr.name_ar,'talent_type',attr.talent_type,
  'tape_count',(select count(*) from eps.candidate_media item where item.candidate_id=p_id and item.duplicate_of_media_id is null),
  'portrait_photo',pic.photo,
  'portrait_frame_asset_id',coalesce(eps.frame_zero_asset(p_id),case when pic.photo is null then
    (select item.selected_frame_asset_ids[1] from eps.candidate_media item where item.candidate_id=p_id and item.duplicate_of_media_id is null and cardinality(item.selected_frame_asset_ids)>0 order by item.created_at desc,item.id desc limit 1) end),
  'processing',coalesce(p_processing,false),
  'membership',case when p_workspace is not null then (select jsonb_build_object('workspace_candidate_id',pool.id,'state','in_project') from eps.workspace_candidates pool
    where pool.workspace_id=p_workspace and pool.candidate_id=p_id and pool.archived_at is null) end)
 from (select 1) one left join eps.candidate_attributes attr on attr.candidate_id=p_id
 cross join lateral (select (select jsonb_build_object('photo_id',photo.id,'asset_id',photo.asset_id,'thumb_asset_id',photo.thumb_asset_id) from eps.candidate_photos photo
    where photo.candidate_id=p_id and exists(select 1 from eps.media_assets a where a.id=photo.asset_id and a.status='ready') and exists(select 1 from eps.media_assets t where t.id=photo.thumb_asset_id and t.status='ready')
    order by (photo.id is not distinct from attr.cover_photo_id) desc,photo.position limit 1) photo) pic
$$;

-- 7. Opening a person (or uploading a tape) also asks for the newest tape's 0:00 frame, as that user. Never blocks.
do $m73_patch$declare source text;definition text;anchor text:=E' return jsonb_build_object(''candidate_id'',p_candidate_id,''items'',items);';begin
 select prosrc,pg_get_functiondef(oid) into source,definition from pg_proc where oid='public.eps_request_auto_frames(uuid)'::regprocedure;
 source:=replace(source,chr(13),'');definition:=replace(definition,chr(13),'');
 if (length(source)-length(replace(source,anchor,'')))/length(anchor)<>1 then raise exception 'M73_ANCHOR_NOT_UNIQUE';end if;
 execute replace(definition,source,replace(source,anchor,
  E' if can_start then\n  begin\n   perform eps.frame_zero_enqueue((select item.id from eps.candidate_media item join eps.media_assets video on video.id=item.source_asset_id'
  ||E'\n     where item.candidate_id=p_candidate_id and item.duplicate_of_media_id is null and video.status=''ready'' and video.purpose=''candidate_video'''
  ||E'\n     order by item.created_at desc,item.id desc limit 1),auth.uid(),clock_timestamp());'
  ||E'\n  exception when others then null;\n  end;\n end if;\n'||anchor));
end$m73_patch$;

-- 8. People who already have a 0:00 frame: switch their default project pictures now.
do $m73_sweep$declare person uuid;begin
 for person in select distinct m.candidate_id from eps.candidate_media m join eps.candidate_media_frames f on f.candidate_media_id=m.id
   join eps.media_assets x on x.id=f.asset_id where x.source_timestamp_ms between 0 and 100
   and exists(select 1 from eps.workspace_candidates p where p.candidate_id=m.candidate_id and p.archived_at is null) loop
  perform eps.frame_zero_switch_projects(person);
 end loop;
end$m73_sweep$;

do $m73_verify$begin
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='public.eps_request_auto_frames(uuid)'::regprocedure)='ced5321fdd7a233e6eb17aa364c7dc4d'
 or (select prosrc from pg_proc where oid='public.eps_request_auto_frames(uuid)'::regprocedure) not like '%eps.frame_zero_enqueue(%'
 or (select prosrc from pg_proc where oid='eps.cast_default_media(uuid)'::regprocedure) not like '%eps.frame_zero_asset(p_candidate)%'
 or not has_function_privilege('eps_cast_owner','eps.frame_zero_enqueue(uuid,uuid,timestamptz)','EXECUTE')
 or has_function_privilege('authenticated','eps.frame_zero_backfill(uuid,integer,integer)','EXECUTE')
 or (select proowner::regrole::text from pg_proc where oid='eps.cast_default_media(uuid)'::regprocedure)<>'eps_cast_owner'
 then raise exception 'M73_VERIFY_FAILED';end if;
end$m73_verify$;
