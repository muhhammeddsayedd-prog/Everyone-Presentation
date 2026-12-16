-- c18 (Bring in cast), photos: people upload profile photos themselves (until now only the archive import, with the
-- service key, could add them), and an intake batch reports what it has uploaded.
--
-- What changes (additive):
--   1. eps.candidate_photo_uploads: one reserved photo (original + thumbnail, both JPEG, made by the browser or Claude's
--      script: originals at most 5 MB and 4096 px, thumbnails at most 1 MB and 1024 px) for one active profile, uploaded
--      by the person who reserved it within 24 hours. Objects: eps-candidate-photos/intake/<asset id>.jpg.
--   2. public.eps_reserve_candidate_photo_upload(p_input, p_idempotency_key): the same access as a tape upload
--      (cast.upload + cast.read + write access to the project, eps.candidate_upload_scope); someone outside the company
--      only adds photos to people already in their own projects. A photo whose bytes the profile already holds is refused
--      (PHOTO_ALREADY_THERE, 409).
--      public.eps_get_candidate_photo_upload(p_upload_id), public.eps_cancel_candidate_photo_upload(p_upload_id, key).
--      public.eps_complete_candidate_photo_upload(p_upload_id, p_input, key): the web has checked both stored objects
--      (size, type, sha256, JPEG size) before calling; marks both assets ready, stores the perceptual hash (the c18 lookup
--      trigger then indexes it) and appends the photo to the profile's photos.
--   3. Storage: the photos bucket accepts an upload (no upsert) of an open reservation's two objects by the person who
--      reserved them; reads, updates and deletes are unchanged.
--   4. public.eps_cast_intake_status(p_batch_id): the caller's tape and photo uploads of one intake batch
--      (candidate_uploads.batch_id / candidate_photo_uploads.batch_id) with each tape's scan status.
-- Owner: eps_candidate_upload_owner (tape uploads), with policies for the new table and photo rows only.
-- Rollback: drop the five public functions and eps.candidate_photo_insert_allowed; drop policy
--   eps_candidate_photo_user_insert on storage.objects and restore eps_candidate_photos_insert_guard to
--   with check(bucket_id <> 'eps-candidate-photos'); drop policies photo_upload_*; drop table eps.candidate_photo_uploads
--   (photos already added stay ordinary candidate_photos rows).
-- Applies after 20261216100000 (c18 lookup).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='5min';

do $c18_target$begin
 if current_user<>'postgres' then raise exception 'C18_PHOTOS_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_cast_intake_lookup(jsonb,jsonb)') is null then raise exception 'C18_PHOTOS_LOOKUP_REQUIRED';end if;
 if to_regclass('eps.candidate_photo_uploads') is not null then raise exception 'C18_PHOTOS_ALREADY_APPLIED';end if;
 if not exists(select 1 from pg_roles where rolname='eps_candidate_upload_owner') then raise exception 'C18_PHOTOS_UPLOAD_OWNER_REQUIRED';end if;
end $c18_target$;

-- 1. Reservations.
create table eps.candidate_photo_uploads(
 id uuid primary key default gen_random_uuid(),
 principal_id uuid not null references auth.users(id) on delete restrict,
 workspace_id uuid not null references eps.workspaces(id) on delete restrict,
 candidate_id uuid not null references eps.candidates(id) on delete restrict,
 batch_id uuid,
 asset_id uuid not null unique references eps.media_assets(id) on delete restrict,
 thumb_asset_id uuid not null unique references eps.media_assets(id) on delete restrict,
 source_key text not null check(length(source_key) between 1 and 500),
 expected_size_bytes bigint not null check(expected_size_bytes between 1 and 5242880),
 expected_sha256 text not null check(expected_sha256 ~ '^[a-f0-9]{64}$'),
 width integer not null check(width between 1 and 4096),
 height integer not null check(height between 1 and 4096),
 expected_thumb_size_bytes bigint not null check(expected_thumb_size_bytes between 1 and 1048576),
 expected_thumb_sha256 text not null check(expected_thumb_sha256 ~ '^[a-f0-9]{64}$'),
 thumb_width integer not null check(thumb_width between 1 and 1024),
 thumb_height integer not null check(thumb_height between 1 and 1024),
 perceptual_hash bigint,
 status text not null default 'open' check(status in('open','completed','cancelled')),
 photo_id uuid references eps.candidate_photos(id) on delete restrict,
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null default clock_timestamp()+interval '24 hours',
 completed_at timestamptz,
 check(asset_id<>thumb_asset_id),
 check((status='completed')=(photo_id is not null)),
 check((status='completed')=(completed_at is not null))
);
create index candidate_photo_uploads_batch on eps.candidate_photo_uploads(principal_id,batch_id) where batch_id is not null;
create index candidate_photo_uploads_candidate on eps.candidate_photo_uploads(candidate_id);
create index candidate_uploads_batch on eps.candidate_uploads(principal_id,batch_id) where batch_id is not null;
alter table eps.candidate_photo_uploads enable row level security;
comment on table eps.candidate_photo_uploads is 'c18: a profile photo (original + thumbnail) reserved for upload by one person; completed rows name the candidate_photos row made.';

-- 2. What the upload owner may touch (beyond tapes).
grant select,insert,update on eps.candidate_photo_uploads to eps_candidate_upload_owner;
create policy photo_upload_self_read on eps.candidate_photo_uploads for select to eps_candidate_upload_owner using(principal_id=auth.uid());
create policy photo_upload_actor_insert on eps.candidate_photo_uploads for insert to eps_candidate_upload_owner
 with check(principal_id=auth.uid() and status='open' and photo_id is null and eps.candidate_upload_scope(workspace_id));
create policy photo_upload_actor_update on eps.candidate_photo_uploads for update to eps_candidate_upload_owner
 using(principal_id=auth.uid() and status='open') with check(principal_id=auth.uid() and status in('completed','cancelled'));
grant insert on eps.media_assets to eps_candidate_upload_owner;
grant update(status,sha256,width,height,perceptual_hash) on eps.media_assets to eps_candidate_upload_owner;
create policy photo_upload_asset_insert on eps.media_assets for insert to eps_candidate_upload_owner
 with check(purpose='candidate_photo' and status='uploading' and eps.candidate_upload_scope(origin_workspace_id));
create policy photo_upload_assets_read on eps.media_assets for select to eps_candidate_upload_owner
 using(purpose='candidate_photo' and exists(select 1 from eps.candidate_photo_uploads u where u.principal_id=auth.uid() and (u.asset_id=media_assets.id or u.thumb_asset_id=media_assets.id)));
create policy photo_upload_asset_ready on eps.media_assets for update to eps_candidate_upload_owner
 using(purpose='candidate_photo' and status='uploading' and exists(select 1 from eps.candidate_photo_uploads u where u.principal_id=auth.uid() and u.status='open' and (u.asset_id=media_assets.id or u.thumb_asset_id=media_assets.id)))
 with check(purpose='candidate_photo' and status in('ready','uploading'));
grant select(id,candidate_id,position,asset_id,thumb_asset_id) on eps.candidate_photos to eps_candidate_upload_owner;
grant insert on eps.candidate_photos to eps_candidate_upload_owner;
create policy photo_upload_photos_read on eps.candidate_photos for select to eps_candidate_upload_owner using(true);
create policy photo_upload_photos_insert on eps.candidate_photos for insert to eps_candidate_upload_owner
 with check(exists(select 1 from eps.candidate_photo_uploads u where u.principal_id=auth.uid() and u.status='open' and u.asset_id=candidate_photos.asset_id
  and u.thumb_asset_id=candidate_photos.thumb_asset_id and u.candidate_id=candidate_photos.candidate_id));
create policy photo_upload_idempotency on eps.idempotency_records for all to eps_candidate_upload_owner
 using(principal_id=auth.uid() and operation in('candidate.reserve_photo_upload','candidate.complete_photo_upload','candidate.cancel_photo_upload'))
 with check(principal_id=auth.uid() and operation in('candidate.reserve_photo_upload','candidate.complete_photo_upload','candidate.cancel_photo_upload'));
create policy photo_upload_audit on eps.audit_events for insert to eps_candidate_upload_owner
 with check(principal_id=auth.uid() and action in('candidate.reserve_photo_upload','candidate.complete_photo_upload','candidate.cancel_photo_upload'));
-- Intake status reads the caller's own tape uploads (candidate_upload_self_read) and their jobs.
grant select(id,status,stage,error) on eps.jobs to eps_candidate_upload_owner;
create policy photo_upload_status_jobs on eps.jobs for select to eps_candidate_upload_owner
 using(exists(select 1 from eps.candidate_uploads u where u.job_id=jobs.id and u.principal_id=auth.uid()));

grant usage,create on schema eps,public to eps_candidate_upload_owner; -- create only until the owners change below

-- 3. Functions.
create function eps.candidate_photo_upload_dto(p_upload uuid) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('upload_id',u.id,'candidate_id',u.candidate_id,'workspace_id',u.workspace_id,'batch_id',u.batch_id,'status',
   case when u.status='open' and u.expires_at<=clock_timestamp() then 'expired' else u.status end,
   'expires_at',u.expires_at,'photo_id',u.photo_id,'source_key',u.source_key,'bucket','eps-candidate-photos',
   'original',jsonb_build_object('asset_id',u.asset_id,'object_key',a.object_key,'size_bytes',u.expected_size_bytes,'sha256',u.expected_sha256,'width',u.width,'height',u.height),
   'thumb',jsonb_build_object('asset_id',u.thumb_asset_id,'object_key',t.object_key,'size_bytes',u.expected_thumb_size_bytes,'sha256',u.expected_thumb_sha256,'width',u.thumb_width,'height',u.thumb_height))
 from eps.candidate_photo_uploads u join eps.media_assets a on a.id=u.asset_id join eps.media_assets t on t.id=u.thumb_asset_id
 where u.id=p_upload and u.principal_id=auth.uid()
$$;

create function public.eps_reserve_candidate_photo_upload(p_input jsonb,p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ws uuid;person uuid;upload uuid:=gen_random_uuid();original uuid:=gen_random_uuid();thumb uuid:=gen_random_uuid();replay jsonb;batch uuid;
 size bigint;thumb_size bigint;w integer;h integer;tw integer;th integer;hash bigint;begin
 perform eps.check_input(p_input,array['workspace_id','candidate_id','batch_id','filename','size_bytes','sha256','width','height',
  'thumb_size_bytes','thumb_sha256','thumb_width','thumb_height','perceptual_hash']);
 ws:=eps.input_uuid(p_input->>'workspace_id');person:=eps.input_uuid(p_input->>'candidate_id');
 if not eps.candidate_upload_scope(ws) then perform eps.fail('RESOURCE_NOT_FOUND','Writable candidate workspace not found.',404);end if;
 if jsonb_typeof(p_input->'filename') is distinct from 'string' or length(btrim(p_input->>'filename')) not between 1 and 500 or p_input->>'filename'~'[[:cntrl:]]'
  or jsonb_typeof(p_input->'sha256') is distinct from 'string' or p_input->>'sha256'!~'^[a-f0-9]{64}$'
  or jsonb_typeof(p_input->'thumb_sha256') is distinct from 'string' or p_input->>'thumb_sha256'!~'^[a-f0-9]{64}$'
  or p_input?'perceptual_hash' and (jsonb_typeof(p_input->'perceptual_hash') is distinct from 'string' or p_input->>'perceptual_hash'!~'^[a-f0-9]{16}$')
 then perform eps.fail('INVALID_REQUEST','Provide a JPEG photo, its thumbnail and their sha256.',400);end if;
 size:=eps.logo_integer(p_input->'size_bytes',1,5242880);thumb_size:=eps.logo_integer(p_input->'thumb_size_bytes',1,1048576);
 w:=eps.logo_integer(p_input->'width',1,4096);h:=eps.logo_integer(p_input->'height',1,4096);
 tw:=eps.logo_integer(p_input->'thumb_width',1,1024);th:=eps.logo_integer(p_input->'thumb_height',1,1024);
 if p_input?'perceptual_hash' then hash:=('x'||(p_input->>'perceptual_hash'))::bit(64)::bigint;end if;
 if p_input?'batch_id' then batch:=eps.input_uuid(p_input->>'batch_id');end if;
 if not exists(select 1 from eps.candidates where id=person and archived_at is null and merged_into_candidate_id is null) then perform eps.fail('RESOURCE_NOT_FOUND','Candidate not found.',404);end if;
 -- m47b: someone outside the company only adds to people already in their own projects.
 if not eps.viewer_is_internal() and not eps.external_candidate_linked(person) then perform eps.library_require_internal();end if;
 replay:=eps.idempotency_begin('candidate.reserve_photo_upload',p_idempotency_key,p_input);
 if replay is not null then return coalesce(eps.candidate_photo_upload_dto((replay->>'upload_id')::uuid),replay);end if;
 if exists(select 1 from eps.candidate_photos p join eps.media_assets a on a.id=p.asset_id where p.candidate_id=person and a.sha256=p_input->>'sha256') then
  perform eps.fail('PHOTO_ALREADY_THERE','This profile already has this photo.',409);end if;
 insert into eps.media_assets(id,origin_workspace_id,purpose,filename,mime_type,bucket,object_key,size_bytes,status)
 values(original,ws,'candidate_photo',left(regexp_replace(p_input->>'filename','^.*/',''),255),'image/jpeg','eps-candidate-photos','intake/'||original||'.jpg',size,'uploading'),
       (thumb,ws,'candidate_photo','thumb.jpg','image/jpeg','eps-candidate-photos','intake/'||thumb||'.jpg',thumb_size,'uploading');
 insert into eps.candidate_photo_uploads(id,principal_id,workspace_id,candidate_id,batch_id,asset_id,thumb_asset_id,source_key,expected_size_bytes,expected_sha256,width,height,
  expected_thumb_size_bytes,expected_thumb_sha256,thumb_width,thumb_height,perceptual_hash)
 values(upload,auth.uid(),ws,person,batch,original,thumb,btrim(p_input->>'filename'),size,p_input->>'sha256',w,h,thumb_size,p_input->>'thumb_sha256',tw,th,hash);
 return eps.finish_mutation('candidate.reserve_photo_upload',p_idempotency_key,p_input,eps.candidate_photo_upload_dto(upload),upload);
end $$;

create function public.eps_get_candidate_photo_upload(p_upload_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;begin
 perform eps.require_capability('cast.read');
 result:=eps.candidate_photo_upload_dto(p_upload_id);
 if result is null then perform eps.fail('RESOURCE_NOT_FOUND','Photo upload not found.',404);end if;
 return result;
end $$;

create function public.eps_complete_candidate_photo_upload(p_upload_id uuid,p_input jsonb,p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u eps.candidate_photo_uploads;replay jsonb;photo uuid:=gen_random_uuid();next_position integer;begin
 perform eps.check_input(p_input,array['sha256','thumb_sha256','size_bytes','thumb_size_bytes']);
 replay:=eps.idempotency_begin('candidate.complete_photo_upload',p_idempotency_key,p_input||jsonb_build_object('upload_id',p_upload_id));
 if replay is not null then return coalesce(eps.candidate_photo_upload_dto(p_upload_id),replay);end if;
 select * into u from eps.candidate_photo_uploads where id=p_upload_id and principal_id=auth.uid() for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Photo upload not found.',404);end if;
 if u.status='completed' then return eps.candidate_photo_upload_dto(u.id);end if;
 if u.status<>'open' or u.expires_at<=clock_timestamp() then perform eps.fail('UPLOAD_NOT_OPEN','This photo upload is closed. Reserve it again.',409);end if;
 if not eps.candidate_upload_scope(u.workspace_id) then perform eps.fail('RESOURCE_NOT_FOUND','Writable candidate workspace not found.',404);end if;
 -- The web checked the stored objects; they must be exactly the bytes reserved.
 if p_input->>'sha256' is distinct from u.expected_sha256 or p_input->>'thumb_sha256' is distinct from u.expected_thumb_sha256
  or (p_input->>'size_bytes')::bigint is distinct from u.expected_size_bytes or (p_input->>'thumb_size_bytes')::bigint is distinct from u.expected_thumb_size_bytes
 then perform eps.fail('SOURCE_UNREADABLE','The stored photo differs from the reserved file.',422);end if;
 if not exists(select 1 from eps.candidates where id=u.candidate_id and archived_at is null and merged_into_candidate_id is null) then
  perform eps.fail('RESOURCE_NOT_FOUND','Candidate not found.',404);end if;
 update eps.media_assets set status='ready',sha256=u.expected_sha256,width=u.width,height=u.height,perceptual_hash=u.perceptual_hash where id=u.asset_id;
 update eps.media_assets set status='ready',sha256=u.expected_thumb_sha256,width=u.thumb_width,height=u.thumb_height where id=u.thumb_asset_id;
 perform pg_advisory_xact_lock(hashtextextended('candidate_photos:'||u.candidate_id::text,0));
 select coalesce(max(position),0)+1 into next_position from eps.candidate_photos where candidate_id=u.candidate_id;
 insert into eps.candidate_photos(id,candidate_id,position,asset_id,thumb_asset_id,width,height,source_key)
 values(photo,u.candidate_id,next_position,u.asset_id,u.thumb_asset_id,u.width,u.height,left(u.source_key,500));
 update eps.candidate_photo_uploads set status='completed',photo_id=photo,completed_at=clock_timestamp() where id=u.id;
 return eps.finish_mutation('candidate.complete_photo_upload',p_idempotency_key,p_input||jsonb_build_object('upload_id',p_upload_id),eps.candidate_photo_upload_dto(u.id),u.id);
end $$;

create function public.eps_cancel_candidate_photo_upload(p_upload_id uuid,p_idempotency_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u eps.candidate_photo_uploads;replay jsonb;begin
 replay:=eps.idempotency_begin('candidate.cancel_photo_upload',p_idempotency_key,jsonb_build_object('upload_id',p_upload_id));
 if replay is not null then return replay;end if;
 select * into u from eps.candidate_photo_uploads where id=p_upload_id and principal_id=auth.uid() for update;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Photo upload not found.',404);end if;
 if u.status<>'open' then perform eps.fail('UPLOAD_NOT_OPEN','This photo upload is already closed.',409);end if;
 update eps.candidate_photo_uploads set status='cancelled' where id=u.id;
 return eps.finish_mutation('candidate.cancel_photo_upload',p_idempotency_key,jsonb_build_object('upload_id',p_upload_id),
  jsonb_build_object('success',true,'affected_ids',jsonb_build_array(u.id)),u.id);
end $$;

create function public.eps_cast_intake_status(p_batch_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform eps.require_capability('cast.read');
 if p_batch_id is null then perform eps.fail('INVALID_REQUEST','Name the intake batch.',400);end if;
 return jsonb_build_object('batch_id',p_batch_id,
  'tapes',coalesce((select jsonb_agg(jsonb_build_object('upload_id',u.id,'candidate_id',u.target_candidate_id,'workspace_id',u.workspace_id,'filename',a.filename,
    'status',case when u.status='open' and u.expires_at<=clock_timestamp() then 'expired' else u.status end,'job_id',u.job_id,'job_status',j.status,'job_stage',j.stage,'error_code',j.error->>'code') order by u.created_at,u.id)
   from eps.candidate_uploads u join eps.media_assets a on a.id=u.asset_id left join eps.jobs j on j.id=u.job_id
   where u.principal_id=auth.uid() and u.batch_id=p_batch_id),'[]'::jsonb),
  'photos',coalesce((select jsonb_agg(jsonb_build_object('upload_id',u.id,'candidate_id',u.candidate_id,'workspace_id',u.workspace_id,'source_key',u.source_key,
    'status',case when u.status='open' and u.expires_at<=clock_timestamp() then 'expired' else u.status end,'photo_id',u.photo_id) order by u.created_at,u.id)
   from eps.candidate_photo_uploads u where u.principal_id=auth.uid() and u.batch_id=p_batch_id),'[]'::jsonb));
end $$;

-- Storage: an open reservation's own two objects, uploaded once (no upsert) by the person who reserved them.
create function eps.candidate_photo_insert_allowed(p_bucket text,p_key text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare headers jsonb;begin
 if p_bucket is distinct from 'eps-candidate-photos' or auth.uid() is null or p_key !~ '^intake/[a-f0-9-]{36}\.jpg$' then return false;end if;
 begin headers:=nullif(current_setting('request.headers',true),'')::jsonb;exception when others then return false;end;
 if jsonb_typeof(headers) is distinct from 'object' or headers->>'x-upsert' is distinct from 'false' then return false;end if;
 return exists(select 1 from eps.candidate_photo_uploads u join eps.media_assets a on a.id in(u.asset_id,u.thumb_asset_id)
  where u.principal_id=auth.uid() and u.status='open' and u.expires_at>clock_timestamp() and a.bucket=p_bucket and a.object_key=p_key and a.status='uploading'
   and eps.candidate_upload_scope(u.workspace_id));
end $$;

do $owners$
declare f regprocedure;begin
 foreach f in array array['eps.candidate_photo_upload_dto(uuid)','public.eps_reserve_candidate_photo_upload(jsonb,text)','public.eps_get_candidate_photo_upload(uuid)',
  'public.eps_complete_candidate_photo_upload(uuid,jsonb,text)','public.eps_cancel_candidate_photo_upload(uuid,text)','public.eps_cast_intake_status(uuid)',
  'eps.candidate_photo_insert_allowed(text,text)']::regprocedure[] loop
  execute format('alter function %s owner to eps_candidate_upload_owner',f);
  execute format('revoke all on function %s from public,anon,authenticated',f);
 end loop;
end $owners$;
revoke create on schema eps,public from eps_candidate_upload_owner;
grant execute on function eps.candidate_photo_upload_dto(uuid) to eps_candidate_upload_owner;
grant execute on function public.eps_reserve_candidate_photo_upload(jsonb,text),public.eps_get_candidate_photo_upload(uuid),
 public.eps_complete_candidate_photo_upload(uuid,jsonb,text),public.eps_cancel_candidate_photo_upload(uuid,text),public.eps_cast_intake_status(uuid) to authenticated;
-- A restrictive policy may evaluate the predicate as anon; it rejects a null auth.uid().
grant execute on function eps.candidate_photo_insert_allowed(text,text) to authenticated,anon;

create policy eps_candidate_photo_user_insert on storage.objects for insert to authenticated with check(
 bucket_id='eps-candidate-photos' and (storage.allow_only_operation('object.upload') or storage.allow_only_operation('object.sign_upload_url'))
 and eps.candidate_photo_insert_allowed(bucket_id,name));
alter policy eps_candidate_photos_insert_guard on storage.objects with check(
 bucket_id<>'eps-candidate-photos'
 or (storage.allow_only_operation('object.upload') or storage.allow_only_operation('object.sign_upload_url')) and eps.candidate_photo_insert_allowed(bucket_id,name));
