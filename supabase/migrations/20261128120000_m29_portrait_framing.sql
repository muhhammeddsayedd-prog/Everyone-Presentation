-- m29: consistent portrait framing (template 1.4.3) and portrait face detection. Additive, forward-only.
--
-- Every portrait in a 1.4.3 deck is cropped to one house standard (face height and eye line taken from the owner's
-- reference sheets), whatever distance or orientation the introduction was filmed at. The crop itself is computed by
-- the 1.4.3 composer (packages/templates/versions/1.4.3/framing.ts) from the face geometry this migration stores.
--
--  1. eps.portrait_subjects: per image asset and detector version, where the face is (box + two eye points, in
--     thousandths of the image) or that no face was found. Technical geometry only: nothing identifies a person,
--     compares faces or describes appearance. Written only by the worker through the job kernel.
--  2. Job kind portrait_framing / stage detect_subjects (one native stage, no AI provider): frozen media list of up to
--     12 ready archive photos/extracted frames, read through one-minute grants, dispatched through the existing outbox,
--     n8n WF02 route and worker lease/event kernel. The five service dispatchers gain one closed branch each (exact
--     preceding source pinned), as m20 did for candidate_appearance. eps.portrait_framing_config is disabled until the
--     worker image that carries the detector is released (its native image id is set then).
--  3. Detection is requested automatically when a project portrait is pinned (trigger; it never blocks the pin) and on
--     demand for a whole project (public.eps_request_portrait_framing: the app calls it when a project's presentation
--     is opened; MCP request_portrait_framing). Existing portraits are framed the first time their project is opened.
--  4. A person-specific crop may carry a zoom: portrait_crop {focal_x, focal_y, zoom?} with zoom 1-4 (1 = the plain
--     cover crop every earlier template draws). eps.cast_crop_valid admits the optional key; nothing else changes.
--  5. AI frame selection v2 asks for the clearest frontal head-and-shoulders view first (the first frame is the portrait);
--     the candidate stage validator accepts v1 or v2 by exact prompt hash, so a worker on either release is valid.
--  6. Template 1.4.3 (= 1.4.2 + framing; same nine fonts, same pages and draws as 1.4.2) is registered and admitted
--     wherever m25/m25b admit 1.4.2, including the agency-logo gates. Only 1.4.3 series capture the framing keys
--     (portrait.framing, zoom, subject) and the two framing warnings; every earlier template, snapshot and version
--     keeps exactly its shape. The Settings default is NOT changed.
-- Requires m25b (independent of the cycle 10 profile migrations m26-m28, in either order). Function bodies are patched with exact-once needles against the live post-m25b bodies (CRLF->LF
-- normalised); the five dispatchers, eps.cast_crop_valid and eps.review_presentation_1_4 are also pinned by hash.
-- A second run is refused (M29_ALREADY_APPLIED).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m29_target$declare item record;begin
 if to_regclass('eps.portrait_subjects')is not null or exists(select 1 from pg_roles where rolname='eps_framing_owner')
 or exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.3')
 then raise exception'M29_ALREADY_APPLIED';end if;
 if current_user<>'postgres'then raise exception'M29_TARGET_REQUIRED';end if;
 -- m25b must be in place (its exact post-image); other additive migrations (e.g. cycle 10 profile m26-m28) may precede this one.
 if(select prosrc from pg_proc where oid='eps.review_snapshot_data(uuid,uuid,text)'::regprocedure)not like'%agency_logo_asset_id is not null and series.template_version=''1.4.2''and not eps.previous_client()%'
  then raise exception'M29_REQUIRES_M25B';end if;
 if not exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.2'and registered
   and content_sha256='5a8509baff872f014e3a758b86619d166d750ecbf8233e204515f3284a3ec2b7')
 or to_regprocedure('eps.editorial_deck_counts_1_4_2(jsonb)')is null or to_regprocedure('eps.appearance_capability_allowed(text,text,text)')is null
 then raise exception'M29_REQUIRES_M25';end if;
 for item in select * from(values
  ('eps.cast_crop_valid(jsonb)','b828b4f408c5696ec165a921c46b894f846548d10e9767d732a03855a75484b6'),
  ('eps.claim_job_stage(jsonb)','41d124ebb98c042b438843934c9057789a551b6830e028f14ce2b2990be3d6f2'),
  ('eps.get_job_asset_access(jsonb)','367e656b0af708aae0d3efa38325f09a9e8cb6fcdb12289c9fb708f9a2f33f1b'),
  ('eps.get_specs_stage_input(uuid,uuid,text)','a75f19f13b5bdd87981840f7d93e17154b99c702293466346c4703d58ddaef29'),
  ('eps.record_job_event(jsonb)','f7e0d6dcf2d089e19738359e88aed5c8ef5dfcdbcbf03e0d21dd4e5332665dd5'),
  ('eps.recover_job_stages(integer)','a62cd3b062a2e93d007d6d3aa53b435b49ada57a3d2adddaa7eecfca17d1443a'),
  ('eps.review_presentation_1_4(uuid,eps.presentation_series,jsonb)','0accc470c42d40ff3c31d419dc596e9a3de53dbe6d8e7971400a525246b153b0'),
  ('eps.candidate_validate_stage(eps.jobs,text,jsonb)','eddd5c3281d525717a929191d6ff315bf7d384448e96401ecd8e9f557bf72c66'))v(signature,expected) loop
  if to_regprocedure(item.signature)is null or(select encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')from pg_proc where oid=item.signature::regprocedure)<>item.expected
  then raise exception'M29_EXACT_PRECEDING_SOURCE_REQUIRED:%',item.signature;end if;
 end loop;
 if(select pg_get_expr(polwithcheck,polrelid)from pg_policy where polrelid='eps.presentation_version_assets'::regclass and polname='presentation_pin_insert')
  not like'%''1.4.0''::text, ''1.4.1''::text, ''1.4.2''::text]%'then raise exception'M29_PIN_POLICY_PREIMAGE_REQUIRED';end if;
end$m29_target$;

-- 1. Owner role (no login; inherits only what authenticated already has) ------------------------------------------
create role eps_framing_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_framing_owner to postgres;
grant authenticated to eps_framing_owner with inherit true,set false,admin false;
grant usage on schema eps,public to eps_framing_owner;

-- 2. Job kind/stage: one closed branch on every kind/stage check (same composition as m20) ------------------------
do $$declare item record;definition text;begin
 for item in select conname,pg_get_constraintdef(oid)body,conrelid::regclass tab from pg_constraint where connamespace='eps'::regnamespace
  and conname in('jobs_kind_check','jobs_stage_check','jobs_kind_stage_check','jobs_input_hash_version_check','job_events_stage_check','outbox_events_stage_check','job_stage_attempts_check2') loop
  definition:=item.body;
  if item.conname='jobs_kind_check' then definition:=replace(definition,'''candidate_appearance''::text','''candidate_appearance''::text,''portrait_framing''::text');
  elsif item.conname in('jobs_kind_stage_check','job_stage_attempts_check2') then definition:='CHECK ('||substring(definition from 7)||' OR(kind=''portrait_framing''and stage=''detect_subjects''))';
  elsif item.conname='jobs_input_hash_version_check' then definition:=replace(definition,'''eps.appearance-input.pg-jsonb.v1''::text','''eps.appearance-input.pg-jsonb.v1''::text,''eps.portrait-framing-input.pg-jsonb.v1''::text');
  else definition:=replace(definition,'''analyze_appearance''::text','''analyze_appearance''::text,''detect_subjects''::text');end if;
  if definition=item.body then raise exception 'M29_STAGE_CONSTRAINT_ANCHOR_REQUIRED:%',item.conname;end if;
  execute format('alter table %s drop constraint %I',item.tab,item.conname);execute format('alter table %s add constraint %I %s',item.tab,item.conname,definition);
 end loop;
 if (select count(*) from pg_constraint where connamespace='eps'::regnamespace and conname in('jobs_kind_check','jobs_stage_check','jobs_kind_stage_check','jobs_input_hash_version_check','job_events_stage_check','outbox_events_stage_check','job_stage_attempts_check2')
  and pg_get_constraintdef(oid) ~ '(portrait_framing|detect_subjects|portrait-framing-input)')<>7 then raise exception 'M29_STAGE_CONSTRAINTS_INCOMPLETE';end if;
end$$;

-- 3. Tables --------------------------------------------------------------------------------------------------------
create table eps.portrait_framing_config(
 id boolean primary key default true check(id),
 enabled boolean not null default false,
 detector_version text not null default 'portrait-subject.v1' check(detector_version='portrait-subject.v1'),
 native_image_id text check(native_image_id is null or native_image_id~'^sha256:[a-f0-9]{64}$'),
 check(not enabled or native_image_id is not null));
insert into eps.portrait_framing_config(id)values(true);
comment on table eps.portrait_framing_config is 'Portrait face detection switch and the native worker image that carries the detector. Disabled until that worker image is released.';

-- Geometry in thousandths of the image (x of width, y of height). face=[x,y,w,h]; eyes=[x1,y1,x2,y2] or null.
create table eps.portrait_subjects(
 asset_id uuid not null references eps.media_assets(id) on delete restrict,
 detector_version text not null check(detector_version='portrait-subject.v1'),
 status text not null check(status in('found','none')),
 face integer[] check(face is null or cardinality(face)=4 and 0<=all(face) and 1000>=all(face) and face[3]>0 and face[4]>0),
 eyes integer[] check(eyes is null or cardinality(eyes)=4 and 0<=all(eyes) and 1000>=all(eyes)),
 score integer check(score is null or score between 0 and 1000),
 faces smallint not null check(faces between 0 and 50),
 asset_sha256 text not null check(asset_sha256~'^[a-f0-9]{64}$'),
 job_id uuid not null references eps.jobs(id) on delete restrict,
 detected_at timestamptz not null default clock_timestamp(),
 primary key(asset_id,detector_version),
 check(status='found'and face is not null and score is not null and faces>=1 or status='none'and face is null and eyes is null and score is null and faces=0));
comment on table eps.portrait_subjects is 'Where the face is in a portrait image (technical geometry for consistent cropping); never identity or appearance.';

create table eps.framing_asset_grants(
 id uuid primary key default gen_random_uuid(),
 token_digest text not null unique check(token_digest~'^[a-f0-9]{64}$'),
 job_id uuid not null references eps.jobs(id) on delete restrict,
 attempt_id uuid not null,input_hash text not null check(input_hash~'^[a-f0-9]{64}$'),
 asset_id uuid not null references eps.media_assets(id) on delete restrict,
 bucket text not null check(bucket in('eps-candidate-photos','eps-candidate-outputs')),object_key text not null check(length(object_key) between 1 and 1024),
 created_at timestamptz not null default clock_timestamp(),expires_at timestamptz not null,
 check(expires_at>created_at and expires_at<=created_at+interval '1 minute'));
create index framing_asset_grants_job on eps.framing_asset_grants(job_id,attempt_id);

do $$declare target regclass;begin foreach target in array array['eps.portrait_framing_config'::regclass,'eps.portrait_subjects'::regclass,'eps.framing_asset_grants'::regclass] loop
 execute format('alter table %s enable row level security',target);execute format('alter table %s force row level security',target);
 execute format('revoke all on %s from public,anon,authenticated,service_role',target);
 execute format('grant select,insert,update on %s to eps_framing_owner',target);
 execute format('create policy framing_owner_all on %s for all to eps_framing_owner using(true) with check(true)',target);
end loop;end$$;

-- 4. What the owner role reads/writes in existing tables (functions own every write; no user gets a table privilege).
grant select on eps.candidate_media,eps.candidate_media_frames,eps.candidate_photos,eps.media_assets,eps.workspace_candidates to eps_framing_owner;
create policy framing_candidate_media_read on eps.candidate_media for select to eps_framing_owner using(true);
create policy framing_candidate_frames_read on eps.candidate_media_frames for select to eps_framing_owner using(true);
create policy framing_photos_read on eps.candidate_photos for select to eps_framing_owner using(true);
create policy framing_assets_read on eps.media_assets for select to eps_framing_owner using(purpose in('candidate_photo','candidate_frame'));
create policy framing_pool_read on eps.workspace_candidates for select to eps_framing_owner using(true);
grant select,update(id) on eps.workspaces to eps_framing_owner;
create policy framing_workspace_read on eps.workspaces for select to eps_framing_owner using(true);
create policy framing_workspace_lock on eps.workspaces for update to eps_framing_owner using(true) with check(false);
grant select on public.projects,public.project_memberships,public.app_capability_grants to eps_framing_owner;
create policy framing_projects_read on public.projects for select to eps_framing_owner using(true);
create policy framing_memberships_read on public.project_memberships for select to eps_framing_owner using(true);
create policy framing_capabilities_read on public.app_capability_grants for select to eps_framing_owner using(true);
grant select,insert,update on eps.jobs to eps_framing_owner;
create policy framing_jobs_read on eps.jobs for select to eps_framing_owner using(kind='portrait_framing');
create policy framing_jobs_insert on eps.jobs for insert to eps_framing_owner with check(kind='portrait_framing' and stage='detect_subjects' and status='queued' and attempt=0
 and dispatch_generation=1 and current_attempt_id is null and lease_token_digest is null and input_hash_version='eps.portrait-framing-input.pg-jsonb.v1');
create policy framing_jobs_update on eps.jobs for update to eps_framing_owner using(kind='portrait_framing') with check(kind='portrait_framing' and stage='detect_subjects');
grant select,insert on eps.outbox_events,eps.job_events to eps_framing_owner;
create policy framing_outbox_read on eps.outbox_events for select to eps_framing_owner using(stage='detect_subjects');
create policy framing_outbox_insert on eps.outbox_events for insert to eps_framing_owner with check(stage='detect_subjects' and exists(select 1 from eps.jobs j where j.id=job_id and j.kind='portrait_framing'
 and j.status='queued' and j.input_hash=outbox_events.input_hash and j.dispatch_generation=outbox_events.dispatch_generation));
create policy framing_events_read on eps.job_events for select to eps_framing_owner using(stage='detect_subjects');
create policy framing_events_insert on eps.job_events for insert to eps_framing_owner with check(stage='detect_subjects');
grant insert on eps.audit_events to eps_framing_owner;
create policy framing_audit on eps.audit_events for insert to eps_framing_owner with check(principal_id=(select auth.uid()) and action='portrait.request_framing');

-- 5. Helpers, requests and the job kernel for portrait_framing / detect_subjects --------------------------------------
create function eps.framing_hash(p_value jsonb) returns text language sql immutable set search_path='' as $$select encode(sha256(convert_to(p_value::text,'UTF8')),'hex')$$;
create function eps.framing_error(p_code text,p_retryable boolean default false) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('code',p_code,'message',case p_code
  when 'PERMISSION_CHANGED' then 'The requester no longer has project write access. Existing framing was kept.'
  when 'INPUT_CHANGED' then 'A picture changed before face detection. Existing framing was kept.'
  when 'RESULT_INVALID' then 'Face detection returned an invalid result. Existing framing was kept.'
  when 'LEASE_EXPIRED' then 'The processing lease expired before completion.'
  when 'RETRY_EXHAUSTED' then 'Face detection retry budget exhausted. Existing framing was kept.'
  when 'DEPENDENCY_UNAVAILABLE' then 'A required processing service is temporarily unavailable.'
  when 'SOURCE_UNREADABLE' then 'A picture could not be read for face detection. Existing framing was kept.'
  else 'Face detection failed. Existing framing was kept.' end,'details','{}'::jsonb,'retryable',p_retryable)$$;
create function eps.framing_is_job(p_job uuid) returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from eps.jobs where id=p_job and kind='portrait_framing')$$;
create function eps.framing_can_write(p_principal uuid,p_workspace uuid) returns boolean language sql stable security definer set search_path='' as $$
 select eps.job_requester_active(p_principal) and exists(select 1 from eps.workspaces w join public.projects p on p.id=w.project_id join public.project_memberships m on m.project_id=p.id
  where w.id=p_workspace and w.archived_at is null and p.archived_at is null and m.principal_id=p_principal and m.active and m.can_write)
 and exists(select 1 from public.app_capability_grants g where g.principal_id=p_principal and g.capability='cast.read' and g.active)$$;
create function eps.framing_detector() returns text language sql stable security definer set search_path='' as $$select coalesce((select detector_version from eps.portrait_framing_config where id),'portrait-subject.v1')$$;

-- Frozen media entry for one ready portrait-capable image (archive photo or extracted frame), else null.
create function eps.framing_media_entry(p_asset uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('asset_id',a.id,'source_kind',case a.purpose when 'candidate_photo' then 'photo' else 'frame' end,'mime_type',a.mime_type,
  'size_bytes',a.size_bytes,'sha256',a.sha256,'width',a.width,'height',a.height)
 from eps.media_assets a where a.id=p_asset and a.status='ready' and a.purpose in('candidate_photo','candidate_frame') and a.mime_type='image/jpeg'
  and a.sha256 is not null and coalesce(a.width,0) between 1 and 4096 and coalesce(a.height,0) between 1 and 4096 and a.size_bytes between 1 and 5242880$$;

-- Queue detection for these assets in one workspace: only ready images without a result for the current detector,
-- not already in an active framing job and not failed in the last hour; up to 12 images per job. Returns jobs created.
create function eps.framing_enqueue(p_workspace uuid,p_principal uuid,p_assets uuid[]) returns integer language plpgsql volatile security definer set search_path='' as $$
declare cfg eps.portrait_framing_config;pending jsonb;chunk jsonb;job_input jsonb;new_job uuid;created integer:=0;n integer;begin
 select * into cfg from eps.portrait_framing_config where id;
 if not coalesce(cfg.enabled,false) or p_principal is null or p_assets is null or not eps.framing_can_write(p_principal,p_workspace) then return 0;end if;
 select coalesce(jsonb_agg(e order by e->>'asset_id'),'[]'::jsonb) into pending from(
  select distinct eps.framing_media_entry(x) e from unnest(p_assets) x) entries
 where e is not null
  and not exists(select 1 from eps.portrait_subjects s where s.asset_id=(e->>'asset_id')::uuid and s.detector_version=cfg.detector_version)
  and not exists(select 1 from eps.jobs j cross join lateral jsonb_array_elements(j.input->'media') m where j.kind='portrait_framing'
   and m->>'asset_id'=e->>'asset_id' and (j.status in('queued','running') or j.status in('failed','waiting_for_input') and j.updated_at>clock_timestamp()-interval '1 hour'));
 n:=0;
 while n<jsonb_array_length(pending) loop
  select jsonb_agg(value||jsonb_build_object('media_ref','m'||(ord-n)) order by ord) into chunk
   from jsonb_array_elements(pending) with ordinality t(value,ord) where ord>n and ord<=n+12;
  new_job:=gen_random_uuid();
  job_input:=jsonb_build_object('schema_version','1.0','workspace_id',p_workspace,
   'configuration',jsonb_build_object('detector_version',cfg.detector_version,'native_image_id',cfg.native_image_id),'media',chunk);
  insert into eps.jobs(id,workspace_id,requested_by,kind,resource_id,input,input_hash,input_hash_version,dedupe_key,stage,correlation_id)
   values(new_job,p_workspace,p_principal,'portrait_framing',p_workspace,job_input,eps.framing_hash(job_input),'eps.portrait-framing-input.pg-jsonb.v1',
    encode(sha256(convert_to('portrait_framing:'||new_job::text,'UTF8')),'hex'),'detect_subjects',new_job::text);
  insert into eps.outbox_events(job_id,stage,input_hash,dispatch_generation,dedupe_key,available_at)values(new_job,'detect_subjects',eps.framing_hash(job_input),1,new_job::text||':1',clock_timestamp());
  created:=created+1;n:=n+12;
 end loop;
 return created;
end$$;

-- Pinning a project portrait asks for its face geometry. Never blocks the pin: any failure here is swallowed.
create function eps.framing_pin_trigger() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.portrait_asset_id is not null and new.media_selection_state<>'intentionally_empty' and (select auth.uid()) is not null
  and (tg_op='INSERT' or new.portrait_asset_id is distinct from old.portrait_asset_id) then
  begin perform eps.framing_enqueue(new.workspace_id,(select auth.uid()),array[new.portrait_asset_id]);
  exception when others then null;end;
 end if;
 return null;
end$$;
create trigger framing_pin after insert or update of portrait_asset_id on eps.workspace_candidates for each row execute function eps.framing_pin_trigger();

-- Project-wide request (the app calls it when a presentation is opened; MCP request_portrait_framing). Counts are of the
-- pinned portraits of active project cast: framed (face found), no_face, pending (detection queued or running) and
-- queued_jobs (jobs created by this call); subjects gives each picture's geometry for the draft preview. Safe to repeat; disabled detection reports enabled=false and queues nothing.
create function public.eps_request_portrait_framing(p_workspace_id uuid) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare principal uuid:=auth.uid();cfg eps.portrait_framing_config;assets uuid[];queued integer:=0;result jsonb;begin
 if principal is null then perform eps.fail('AUTH_REQUIRED','Sign in to request portrait framing.',401);end if;
 if p_workspace_id is null or not eps.framing_can_write(principal,p_workspace_id) then perform eps.fail('ACCESS_DENIED','You cannot request framing in this project.',403);end if;
 select * into cfg from eps.portrait_framing_config where id;
 select coalesce(array_agg(distinct p.portrait_asset_id),'{}') into assets from eps.workspace_candidates p
  where p.workspace_id=p_workspace_id and p.archived_at is null and p.portrait_asset_id is not null and p.media_selection_state<>'intentionally_empty';
 if coalesce(cfg.enabled,false) then
  queued:=eps.framing_enqueue(p_workspace_id,principal,assets);
  if queued>0 then insert into eps.audit_events(principal_id,action,resource_id,request_id,client_type) values(principal,'portrait.request_framing',p_workspace_id,null,'api');end if;
 end if;
 select jsonb_build_object('enabled',coalesce(cfg.enabled,false),'detector_version',cfg.detector_version,'portraits',cardinality(assets),
  'framed',count(*) filter(where s.status='found'),'no_face',count(*) filter(where s.status='none'),
  'pending',count(*) filter(where s.status is null),'queued_jobs',queued,
  -- Per picture, so a draft preview frames exactly like the saved deck will.
  'subjects',coalesce(jsonb_agg(jsonb_build_object('asset_id',a,'status',coalesce(s.status,'pending'),'width',m.width,'height',m.height,'face',to_jsonb(s.face),
   'eyes',case when s.eyes is null then 'null'::jsonb else jsonb_build_array(jsonb_build_array(s.eyes[1],s.eyes[2]),jsonb_build_array(s.eyes[3],s.eyes[4]))end)order by a),'[]'::jsonb))
 into result from unnest(assets) a join eps.media_assets m on m.id=a left join eps.portrait_subjects s on s.asset_id=a and s.detector_version=cfg.detector_version;
 return jsonb_build_object('data',result);
end$$;

-- 1.4.3 portrait framing keys: the person-specific crop when one was chosen, else the detected face, else pending/no_face.
create function eps.framing_portrait(p_asset uuid,p_crop jsonb) returns jsonb language sql stable security definer set search_path='' as $$
 select case
  when p_crop is not null and jsonb_typeof(p_crop)='object' then jsonb_build_object('framing','manual','zoom',
   greatest(1000,least(4000,round(coalesce(case when jsonb_typeof(p_crop->'zoom')='number' then (p_crop->>'zoom')::numeric end,1)*1000)::integer)))
  when s.status='found' then jsonb_build_object('framing','auto','subject',jsonb_build_object('face',to_jsonb(s.face),
   'eyes',case when s.eyes is null then 'null'::jsonb else jsonb_build_array(jsonb_build_array(s.eyes[1],s.eyes[2]),jsonb_build_array(s.eyes[3],s.eyes[4])) end))
  when s.status='none' then jsonb_build_object('framing','no_face')
  else jsonb_build_object('framing','pending') end
 from(select 1)one left join eps.portrait_subjects s on s.asset_id=p_asset and s.detector_version=eps.framing_detector()$$;

create function eps.framing_stage_matches(p_job eps.jobs) returns boolean language sql stable security definer set search_path='' as $$
 select p_job.kind='portrait_framing' and p_job.stage='detect_subjects' and p_job.input_hash_version='eps.portrait-framing-input.pg-jsonb.v1' and p_job.input_hash=eps.framing_hash(p_job.input)
 and p_job.input->>'workspace_id'=p_job.workspace_id::text and p_job.resource_id=p_job.workspace_id
 and exists(select 1 from eps.portrait_framing_config c where c.id and c.enabled and c.detector_version=p_job.input#>>'{configuration,detector_version}'
  and c.native_image_id=p_job.input#>>'{configuration,native_image_id}')
 and jsonb_array_length(p_job.input->'media') between 1 and 12
 and not exists(select 1 from jsonb_array_elements(p_job.input->'media') e where eps.framing_media_entry((e->>'asset_id')::uuid) is distinct from e-'media_ref')$$;
create function eps.framing_stage_lock(p_job uuid,p_require_access boolean default true) returns eps.jobs language plpgsql volatile security definer set search_path='' as $$
declare identity eps.jobs;job eps.jobs;begin
 select * into identity from eps.jobs where id=p_job and kind='portrait_framing';if not found then perform eps.fail('RESOURCE_NOT_FOUND','Framing job not found.',404);end if;
 perform 1 from eps.workspaces where id=identity.workspace_id for update;
 select * into job from eps.jobs where id=p_job and workspace_id=identity.workspace_id and kind='portrait_framing' for update;
 perform eps.specs_stage_assert(found,'STAGE_STATE_INVALID');
 if p_require_access and not eps.framing_can_write(job.requested_by,job.workspace_id) then perform eps.fail('PERMISSION_CHANGED','The requester no longer has project write access.',403);end if;
 return job;
end$$;
create function eps.framing_stage_current(p_job uuid,p_attempt uuid,p_token text) returns eps.jobs language plpgsql volatile security definer set search_path='' as $$declare job eps.jobs;begin
 job:=eps.framing_stage_lock(p_job);
 perform eps.specs_stage_assert(job.status='running' and job.current_attempt_id=p_attempt and job.cancel_requested_at is null and job.lease_expires_at>clock_timestamp(),'STALE_STAGE_LEASE');
 perform eps.specs_stage_assert(p_token~'^[a-f0-9]{64}$' and job.lease_token_digest=encode(sha256(convert_to(p_token,'UTF8')),'hex'),'LEASE_INVALID');
 perform eps.specs_stage_assert(eps.framing_stage_matches(job),'INPUT_CHANGED');return job;
end$$;
create function eps.framing_stage_live(p_job uuid,p_attempt uuid,p_hash text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from eps.jobs j where j.id=p_job and j.kind='portrait_framing' and j.current_attempt_id=p_attempt and j.input_hash=p_hash and j.status='running'
  and j.cancel_requested_at is null and j.lease_expires_at>clock_timestamp() and eps.framing_can_write(j.requested_by,j.workspace_id))$$;

-- Validate and store one detection result. A result row is immutable per asset and detector: a repeat is a no-op.
create function eps.framing_apply(p_job eps.jobs,p_result jsonb) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare media jsonb;ref jsonb;found_count integer:=0;face integer[];eyes integer[];begin
 perform eps.specs_stage_assert(eps.specs_stage_shape(p_result,array['schema_version','detector_version','model_sha256','media'],array['schema_version','detector_version','model_sha256','media'])
  and p_result->>'schema_version'='1.0' and p_result->>'detector_version'=p_job.input#>>'{configuration,detector_version}'
  and jsonb_typeof(p_result->'model_sha256')='string' and p_result->>'model_sha256'~'^[a-f0-9]{64}$'
  and jsonb_typeof(p_result->'media')='array' and jsonb_array_length(p_result->'media')=jsonb_array_length(p_job.input->'media'),'RESULT_INVALID');
 for media in select value from jsonb_array_elements(p_result->'media') loop
  perform eps.specs_stage_assert(eps.specs_stage_shape(media,array['media_ref','asset_id','status','face','eyes','score','faces'],array['media_ref','asset_id','status','face','eyes','score','faces'])
   and media->>'status' in('found','none') and eps.specs_stage_integer(media->'faces',0,50),'RESULT_INVALID');
  select value into ref from jsonb_array_elements(p_job.input->'media') where value->>'media_ref'=media->>'media_ref' and value->>'asset_id'=media->>'asset_id';
  perform eps.specs_stage_assert(ref is not null and (select count(*) from jsonb_array_elements(p_result->'media') x where x->>'media_ref'=media->>'media_ref')=1,'RESULT_INVALID');
  face:=null;eyes:=null;
  if media->>'status'='found' then
   perform eps.specs_stage_assert(jsonb_typeof(media->'face')='array' and jsonb_array_length(media->'face')=4
    and not exists(select 1 from jsonb_array_elements(media->'face') v where not eps.specs_stage_integer(v,0,1000))
    and (media#>>'{face,2}')::integer>0 and (media#>>'{face,3}')::integer>0
    and eps.specs_stage_integer(media->'score',0,1000) and (media->>'faces')::integer>=1
    and (media->'eyes'='null' or jsonb_typeof(media->'eyes')='array' and jsonb_array_length(media->'eyes')=2
     and not exists(select 1 from jsonb_array_elements(media->'eyes') p where jsonb_typeof(p)<>'array' or jsonb_array_length(p)<>2
      or exists(select 1 from jsonb_array_elements(p) v where not eps.specs_stage_integer(v,0,1000)))),'RESULT_INVALID');
   face:=array(select v::integer from jsonb_array_elements_text(media->'face') v);
   if media->'eyes'<>'null' then
    eyes:=array[(media#>>'{eyes,0,0}')::integer,(media#>>'{eyes,0,1}')::integer,(media#>>'{eyes,1,0}')::integer,(media#>>'{eyes,1,1}')::integer];end if;
   found_count:=found_count+1;
  else
   perform eps.specs_stage_assert(media->'face'='null' and media->'eyes'='null' and media->'score'='null' and media->'faces'='0','RESULT_INVALID');
  end if;
  insert into eps.portrait_subjects(asset_id,detector_version,status,face,eyes,score,faces,asset_sha256,job_id)
  values((ref->>'asset_id')::uuid,p_job.input#>>'{configuration,detector_version}',media->>'status',face,eyes,(media->>'score')::integer,(media->>'faces')::smallint,ref->>'sha256',p_job.id)
  on conflict(asset_id,detector_version) do nothing;
 end loop;
 return jsonb_build_object('media_count',jsonb_array_length(p_result->'media'),'found_count',found_count);
end$$;

create function eps.claim_framing_job_stage(p_input jsonb) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare job eps.jobs;completed jsonb;token text;attempts integer;at_value timestamptz;begin
 perform eps.specs_stage_assert(eps.specs_stage_shape(p_input,array['job_id','stage','input_hash','workflow_execution_id'],array['job_id','stage','input_hash']) and p_input->>'stage'='detect_subjects' and p_input->>'input_hash'~'^[a-f0-9]{64}$');
 job:=eps.framing_stage_lock((p_input->>'job_id')::uuid);at_value:=clock_timestamp();
 perform eps.specs_stage_assert(job.input_hash=p_input->>'input_hash','INPUT_HASH_MISMATCH');perform eps.specs_stage_assert(eps.framing_stage_matches(job),'INPUT_CHANGED');
 if job.status='cancelled' or job.cancel_requested_at is not null then perform eps.fail('JOB_CANCELLED','Face detection was cancelled.',409);end if;
 select value into completed from jsonb_array_elements(job.completed_stages) value where value->>'stage'=p_input->>'stage' and value->>'input_hash'=job.input_hash;
 if completed is not null then return jsonb_build_object('job_id',job.id,'stage',p_input->>'stage','attempt_id',completed->>'attempt_id','lease_token','','lease_expires_at',completed->>'completed_at',
  'already_completed',true,'input',jsonb_build_object('input_hash',job.input_hash,'result_schema',completed->>'result_schema','result',completed->'result'));end if;
 perform eps.specs_stage_assert(job.stage=p_input->>'stage','STAGE_OUT_OF_ORDER');
 if job.status='running' and job.lease_expires_at>at_value then perform eps.fail('JOB_ALREADY_RUNNING','This stage already has an active lease.',409);end if;
 perform eps.specs_stage_assert(job.status in('queued','running') and job.available_at<=at_value,'JOB_NOT_AVAILABLE');
 attempts:=coalesce((job.stage_attempts->>job.stage)::integer,0);perform eps.specs_stage_assert(attempts<3,'RETRY_EXHAUSTED');token:=encode(extensions.gen_random_bytes(32),'hex');
 update eps.jobs set status='running',attempt=attempt+1,current_attempt_id=gen_random_uuid(),lease_token_digest=encode(sha256(convert_to(token,'UTF8')),'hex'),lease_expires_at=at_value+interval '90 seconds',
  heartbeat_at=at_value,last_event_sequence=0,stage_attempts=jsonb_set(stage_attempts,array[stage],to_jsonb(attempts+1)),progress_completed=0,progress_total=null,error=null,
  n8n_execution_id=p_input->>'workflow_execution_id',row_version=row_version+1,updated_at=at_value where id=job.id returning * into job;
 return jsonb_build_object('job_id',job.id,'stage',job.stage,'attempt_id',job.current_attempt_id,'lease_token',token,'lease_expires_at',job.lease_expires_at,'already_completed',false,
  'input',job.input||jsonb_build_object('input_hash',job.input_hash));
end$$;
create function eps.get_framing_stage_input(p_job_id uuid,p_attempt_id uuid,p_lease_token text) returns jsonb language plpgsql volatile security definer set search_path='' as $$declare job eps.jobs;begin
 job:=eps.framing_stage_current(p_job_id,p_attempt_id,p_lease_token);
 return job.input||jsonb_build_object('job_id',job.id,'attempt_id',p_attempt_id,'stage','detect_subjects','input_hash',job.input_hash);
end$$;
create function eps.get_framing_asset_access(p_input jsonb) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare job eps.jobs;asset eps.media_assets;token text;at_value timestamptz;expiry timestamptz;begin
 perform eps.specs_stage_assert(eps.specs_stage_shape(p_input,array['job_id','attempt_id','lease_token','asset_id','access'],array['job_id','attempt_id','lease_token','asset_id'])
  and coalesce(p_input->>'access','read')='read');
 job:=eps.framing_stage_current(eps.input_uuid(p_input->>'job_id'),eps.input_uuid(p_input->>'attempt_id'),p_input->>'lease_token');
 select * into asset from eps.media_assets a where a.id=eps.input_uuid(p_input->>'asset_id') and a.status='ready'
  and exists(select 1 from jsonb_array_elements(job.input->'media') e where e->>'asset_id'=a.id::text and e->>'sha256'=a.sha256);
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Asset not available to this framing stage.',404);end if;
 at_value:=clock_timestamp();expiry:=least(job.lease_expires_at,at_value+interval '60 seconds');perform eps.specs_stage_assert(expiry>at_value,'STALE_STAGE_LEASE');
 token:=rtrim(translate(replace(encode(extensions.gen_random_bytes(32),'base64'),E'\n',''),'+/','-_'),'=');
 insert into eps.framing_asset_grants(token_digest,job_id,attempt_id,input_hash,asset_id,bucket,object_key,created_at,expires_at)
  values(encode(sha256(convert_to(token,'UTF8')),'hex'),job.id,job.current_attempt_id,job.input_hash,asset.id,asset.bucket,asset.object_key,at_value,expiry);
 return jsonb_build_object('asset_id',asset.id,'bucket',asset.bucket,'object_key',asset.object_key,'permission','read','grant_token',token,'expires_at',expiry,
  'mime_type',asset.mime_type,'size_bytes',asset.size_bytes,'sha256',asset.sha256);
end$$;
create function eps.framing_capability_allowed(p_bucket text,p_key text,p_permission text) returns boolean language plpgsql volatile security definer set search_path='' as $$
declare headers jsonb;token text;begin
 if p_bucket not in('eps-candidate-photos','eps-candidate-outputs') or p_permission<>'read' then return false;end if;
 begin headers:=nullif(current_setting('request.headers',true),'')::jsonb;exception when others then return false;end;
 token:=headers->>'x-eps-asset-grant';if jsonb_typeof(headers) is distinct from 'object' or token is null or token!~'^[A-Za-z0-9_-]{43}$' then return false;end if;
 return exists(select 1 from eps.framing_asset_grants g join eps.media_assets a on a.id=g.asset_id where g.token_digest=encode(sha256(convert_to(token,'UTF8')),'hex')
  and g.bucket=p_bucket and g.object_key=p_key and g.expires_at>clock_timestamp() and a.bucket=p_bucket and a.object_key=p_key and a.status='ready'
  and eps.framing_stage_live(g.job_id,g.attempt_id,g.input_hash));
end$$;
create function eps.record_framing_job_event(p_event jsonb) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare job eps.jobs;previous eps.job_events;receipt jsonb;digest text;attempt uuid;sequence_value bigint;at_value timestamptz;safe_error jsonb;applied jsonb;begin
 perform eps.specs_stage_assert(eps.specs_stage_shape(p_event,array['event_id','job_id','attempt_id','lease_token','stage','sequence','event_type','input_hash','result_schema','result','error'],
  array['event_id','job_id','attempt_id','lease_token','stage','sequence','event_type','input_hash']) and octet_length(p_event::text)<=131072 and p_event->>'stage'='detect_subjects'
  and p_event->>'event_type' in('heartbeat','progress','succeeded','failed') and eps.specs_stage_integer(p_event->'sequence',1) and length(p_event->>'event_id') between 1 and 200
  and p_event->>'lease_token'~'^[a-f0-9]{64}$' and p_event->>'input_hash'~'^[a-f0-9]{64}$');
 job:=eps.framing_stage_lock((p_event->>'job_id')::uuid,false);at_value:=clock_timestamp();attempt:=(p_event->>'attempt_id')::uuid;sequence_value:=(p_event->>'sequence')::bigint;
 digest:=encode(sha256(convert_to(p_event::text,'UTF8')),'hex');
 select * into previous from eps.job_events where job_id=job.id and attempt_id=attempt and event_id=p_event->>'event_id';
 if found then perform eps.specs_stage_assert(previous.payload_digest=digest,'EVENT_ID_CONFLICT');return previous.receipt||'{"duplicate":true,"applied":false}'::jsonb;end if;
 perform eps.specs_stage_assert(not exists(select 1 from eps.job_events where job_id=job.id and attempt_id=attempt and sequence=sequence_value),'EVENT_SEQUENCE_CONFLICT');
 receipt:=jsonb_build_object('event_id',p_event->>'event_id','applied',false,'duplicate',false,'stale',false,'job_status',job.status);
 if job.status<>'running' or job.cancel_requested_at is not null or job.current_attempt_id<>attempt or job.stage<>p_event->>'stage' or job.lease_expires_at<=at_value then return receipt||'{"stale":true}'::jsonb;end if;
 perform eps.specs_stage_assert(job.lease_token_digest=encode(sha256(convert_to(p_event->>'lease_token','UTF8')),'hex'),'LEASE_INVALID');
 perform eps.specs_stage_assert(job.input_hash=p_event->>'input_hash','INPUT_HASH_MISMATCH');
 if sequence_value<=job.last_event_sequence then return receipt||'{"stale":true}'::jsonb;end if;
 if not eps.framing_can_write(job.requested_by,job.workspace_id) then safe_error:=eps.framing_error('PERMISSION_CHANGED');
 elsif not eps.framing_stage_matches(job) then safe_error:=eps.framing_error('INPUT_CHANGED');
 elsif p_event->>'event_type'='heartbeat' then
  perform eps.specs_stage_assert(not(p_event?'result') and not(p_event?'result_schema') and coalesce(p_event->'error','null')='null');job.heartbeat_at:=at_value;job.lease_expires_at:=at_value+interval '90 seconds';
 elsif p_event->>'event_type'='progress' then
  perform eps.specs_stage_assert(eps.specs_stage_shape(p_event->'result',array['progress_completed','progress_total']) and eps.specs_stage_integer(p_event#>'{result,progress_completed}',job.progress_completed)
   and (p_event#>'{result,progress_total}'='null' or eps.specs_stage_integer(p_event#>'{result,progress_total}',(p_event#>>'{result,progress_completed}')::bigint)),'INVALID_PROGRESS');
  job.progress_completed:=(p_event#>>'{result,progress_completed}')::bigint;job.progress_total:=(p_event#>>'{result,progress_total}')::bigint;
 elsif p_event->>'event_type'='failed' then
  perform eps.specs_stage_assert(not(p_event?'result') and eps.specs_stage_shape(p_event->'error',array['code','message','details','retryable']) and jsonb_typeof(p_event#>'{error,code}')='string'
   and length(p_event#>>'{error,code}') between 1 and 64 and jsonb_typeof(p_event#>'{error,retryable}')='boolean' and jsonb_typeof(p_event#>'{error,details}')='object'
   and octet_length((p_event#>'{error,details}')::text)<=16384);
  safe_error:=eps.framing_error(case when p_event#>>'{error,code}' in('DEPENDENCY_UNAVAILABLE','RESULT_INVALID','INPUT_CHANGED','SOURCE_UNREADABLE') then p_event#>>'{error,code}' else 'PROCESSING_FAILED' end,
   (p_event#>>'{error,retryable}')::boolean and p_event#>>'{error,code}'='DEPENDENCY_UNAVAILABLE');
 else
  begin
   perform eps.specs_stage_assert(p_event->>'result_schema'='portrait-framing-result.v1','RESULT_INVALID');applied:=eps.framing_apply(job,p_event->'result');
  exception when raise_exception then if sqlerrm in('RESULT_INVALID','INVALID_REQUEST') then safe_error:=eps.framing_error('RESULT_INVALID');else raise;end if;end;
  if safe_error is null then
   job.completed_stages:=job.completed_stages||jsonb_build_array(jsonb_build_object('stage',job.stage,'attempt_id',attempt,'input_hash',job.input_hash,'result_schema',p_event->>'result_schema',
    'result',applied,'completed_at',at_value));
   job.status:='succeeded';job.result:=applied;job.lease_token_digest:=null;job.lease_expires_at:=null;
  end if;
 end if;
 if safe_error is not null then
  job.error:=safe_error;job.lease_token_digest:=null;job.lease_expires_at:=null;
  if safe_error->'retryable'='true' and coalesce((job.stage_attempts->>job.stage)::integer,0)<3 then job.status:='queued';job.dispatch_generation:=job.dispatch_generation+1;
   job.available_at:=at_value+make_interval(secs=>least(300,2*power(2,greatest(coalesce((job.stage_attempts->>job.stage)::integer,1)-1,0)))::double precision);
  elsif safe_error->>'code'='INPUT_CHANGED' then job.status:='waiting_for_input';else job.status:='failed';end if;
 end if;
 update eps.jobs set status=job.status,stage=job.stage,completed_stages=job.completed_stages,result=job.result,error=job.error,last_event_sequence=sequence_value,heartbeat_at=job.heartbeat_at,
  lease_expires_at=job.lease_expires_at,lease_token_digest=job.lease_token_digest,available_at=job.available_at,dispatch_generation=job.dispatch_generation,progress_completed=job.progress_completed,
  progress_total=job.progress_total,row_version=row_version+1,updated_at=at_value where id=job.id;
 if job.status='queued' then insert into eps.outbox_events(job_id,stage,input_hash,dispatch_generation,dedupe_key,available_at)
  values(job.id,job.stage,job.input_hash,job.dispatch_generation,job.id::text||':'||job.dispatch_generation::text,job.available_at);end if;
 receipt:=receipt||jsonb_build_object('applied',true,'job_status',job.status);
 insert into eps.job_events(job_id,attempt_id,event_id,sequence,stage,event_type,payload_digest,receipt)values(job.id,attempt,p_event->>'event_id',sequence_value,p_event->>'stage',p_event->>'event_type',digest,receipt);
 return receipt;
end$$;
create function eps.recover_framing_job_stages(p_limit integer) returns integer language plpgsql volatile security definer set search_path='' as $$
declare item record;job eps.jobs;recovered integer:=0;at_value timestamptz;begin
 perform eps.specs_stage_assert(p_limit between 0 and 100);if p_limit=0 then return 0;end if;
 for item in select id,workspace_id from eps.jobs where kind='portrait_framing' and status in('queued','running') order by lease_expires_at nulls last,id limit 1000 loop
  exit when recovered>=p_limit;perform 1 from eps.workspaces where id=item.workspace_id for update skip locked;if not found then continue;end if;
  job:=eps.framing_stage_lock(item.id,false);if job.status not in('queued','running') or job.cancel_requested_at is not null then continue;end if;at_value:=clock_timestamp();
  if not eps.framing_can_write(job.requested_by,job.workspace_id) then job.status:='failed';job.error:=eps.framing_error('PERMISSION_CHANGED');
  elsif not eps.framing_stage_matches(job) then job.status:='waiting_for_input';job.error:=eps.framing_error('INPUT_CHANGED');
  elsif job.status='queued' or job.lease_expires_at>at_value then continue;
  elsif coalesce((job.stage_attempts->>job.stage)::integer,0)>=3 then job.status:='failed';job.error:=eps.framing_error('RETRY_EXHAUSTED');
  else job.status:='queued';job.error:=eps.framing_error('LEASE_EXPIRED',true);job.dispatch_generation:=job.dispatch_generation+1;job.available_at:=at_value+interval '2 seconds';end if;
  update eps.jobs set status=job.status,error=job.error,lease_token_digest=null,lease_expires_at=null,available_at=job.available_at,dispatch_generation=job.dispatch_generation,row_version=row_version+1,updated_at=at_value where id=job.id;
  if job.status='queued' then insert into eps.outbox_events(job_id,stage,input_hash,dispatch_generation,dedupe_key,available_at)
   values(job.id,job.stage,job.input_hash,job.dispatch_generation,job.id::text||':'||job.dispatch_generation::text,job.available_at);end if;recovered:=recovered+1;
 end loop;return recovered;
end$$;

-- 6. Ownership and rights ------------------------------------------------------------------------------------------
grant create on schema eps,public to eps_framing_owner;
do $own$declare r regprocedure;begin
 for r in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='eps' and (p.proname like 'framing\_%' or p.proname in(
  'claim_framing_job_stage','get_framing_stage_input','get_framing_asset_access','record_framing_job_event','recover_framing_job_stages'))
  or n.nspname='public' and p.proname='eps_request_portrait_framing' loop
  execute format('alter function %s owner to eps_framing_owner',r);execute format('revoke all on function %s from public,anon,authenticated,service_role',r);
 end loop;
end$own$;
revoke create on schema eps,public from eps_framing_owner;
grant execute on function eps.fail(text,text,integer,bigint),eps.input_uuid(text),eps.specs_stage_assert(boolean,text),eps.specs_stage_shape(jsonb,text[],text[]),
 eps.specs_stage_integer(jsonb,bigint,bigint),eps.job_requester_active(uuid) to eps_framing_owner;
grant execute on function public.eps_request_portrait_framing(uuid) to authenticated;
grant execute on function eps.framing_is_job(uuid),eps.claim_framing_job_stage(jsonb),eps.get_framing_stage_input(uuid,uuid,text),eps.record_framing_job_event(jsonb),
 eps.recover_framing_job_stages(integer) to eps_specs_stage_owner;
grant execute on function eps.framing_is_job(uuid),eps.get_framing_asset_access(jsonb) to eps_specs_assets_owner;
grant execute on function eps.framing_capability_allowed(text,text,text) to anon,authenticated;
-- The review snapshot (run as the review owners) reads framing only through this definer function.
grant execute on function eps.framing_portrait(uuid,jsonb) to eps_review_owner,eps_review_stage_owner;

-- 7. One closed branch in each existing worker port (exact preceding source checked above) ---------------------------
do $dispatch$declare item record;source text;definition text;replacement text;at_value integer;begin
 for item in select * from(values
  ('eps.claim_job_stage(jsonb)','if p_input->>''stage''=''detect_subjects''then return eps.claim_framing_job_stage(p_input);end if;'),
  ('eps.get_specs_stage_input(uuid,uuid,text)','if eps.framing_is_job(p_job_id)then return eps.get_framing_stage_input(p_job_id,p_attempt_id,p_lease_token);end if;'),
  ('eps.record_job_event(jsonb)','if p_event->>''stage''=''detect_subjects''then return eps.record_framing_job_event(p_event);end if;'),
  ('eps.get_job_asset_access(jsonb)','if eps.framing_is_job(eps.input_uuid(p_input->>''job_id''))then return eps.get_framing_asset_access(p_input);end if;'),
  ('eps.recover_job_stages(integer)',''))v(signature,dispatch) loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n') into source,definition from pg_proc where oid=item.signature::regprocedure;
  if item.dispatch<>'' then at_value:=position('begin' in source);replacement:=overlay(source placing E'begin\n '||item.dispatch||E'\n' from at_value for 6);
  else replacement:=replace(source,'recovered:=eps.recover_appearance_job_stages(p_limit);','recovered:=eps.recover_framing_job_stages(p_limit);recovered:=recovered+eps.recover_appearance_job_stages(p_limit-recovered);');end if;
  if replacement=source then raise exception 'M29_PORT_DISPATCH_ANCHOR_REQUIRED:%',item.signature;end if;
  execute replace(definition,source,replacement);
 end loop;
end$dispatch$;

-- 8. Storage: a live framing grant may read exactly its photo/frame object. Existing restrictive guards gain the same
-- branch (as m20 composed the appearance grant). Readback fails closed.
do $$declare item record;guards text[]:=array['eps_candidate_photos_read_guard','eps_candidate_read_guard'];guard_before jsonb;begin
 if to_regclass('storage.objects') is null then raise exception 'M29_STORAGE_REQUIRED';end if;
 if not exists(select 1 from pg_policy where polrelid='storage.objects'::regclass and polname='eps_candidate_photos_read_guard') then raise exception 'M29_STORAGE_GUARD_REQUIRED';end if;
 select coalesce(jsonb_object_agg(polname,pg_get_expr(polqual,polrelid)),'{}') into guard_before from pg_policy where polrelid='storage.objects'::regclass and polname=any(guards);
 if exists(select 1 from jsonb_each_text(guard_before) where value like '%framing_capability_allowed%') then raise exception 'M29_STORAGE_GUARD_ALREADY_COMPOSED';end if;
 execute $p$create policy eps_framing_read on storage.objects for select to anon using(bucket_id in('eps-candidate-photos','eps-candidate-outputs')
  and (storage.allow_only_operation('object.get_authenticated') or storage.allow_only_operation('object.get_authenticated_info')) and eps.framing_capability_allowed(bucket_id,name,'read'))$p$;
 for item in select polname,pg_get_expr(polqual,polrelid) body from pg_policy where polrelid='storage.objects'::regclass and polname=any(guards) loop
  execute format('alter policy %I on storage.objects using((%s) OR((storage.allow_only_operation(''object.get_authenticated'') OR storage.allow_only_operation(''object.get_authenticated_info'')) AND eps.framing_capability_allowed(bucket_id,name,''read'')))',item.polname,item.body);
 end loop;
 if not exists(select 1 from pg_policy where polrelid='storage.objects'::regclass and polname='eps_framing_read' and polpermissive and polcmd='r'
   and polroles=array['anon'::regrole::oid] and pg_get_expr(polqual,polrelid) like '%framing_capability_allowed(bucket_id, name, ''read''::text)%')
  or (select count(*) from pg_policy where polrelid='storage.objects'::regclass and polname=any(guards))<>(select count(*) from jsonb_object_keys(guard_before))
  or exists(select 1 from pg_policy p where p.polrelid='storage.objects'::regclass and p.polname=any(guards) and (pg_get_expr(p.polqual,p.polrelid) not like '%framing_capability_allowed(bucket_id, name, ''read''::text)%'
   or pg_get_expr(p.polqual,p.polrelid) is not distinct from guard_before->>p.polname::text))
 then raise exception 'M29_STORAGE_POLICY_READBACK_FAILED';end if;
end$$;

-- 9. A person-specific crop may carry a zoom (1-4); every other key is still refused --------------------------------
create or replace function eps.cast_crop_valid(p_crop jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare key text;begin
 if p_crop is null or p_crop='null'::jsonb then return true;end if;
 if jsonb_typeof(p_crop)<>'object' or octet_length(p_crop::text)>2000 then return false;end if;
 if exists(select 1 from jsonb_object_keys(p_crop) k where k not in('focal_x','focal_y','zoom')) then return false;end if;
 foreach key in array array['focal_x','focal_y'] loop
  if jsonb_typeof(p_crop->key) is distinct from 'number' or (p_crop->>key)::numeric not between 0 and 1 then return false;end if;
 end loop;
 -- m29: optional zoom, 1 (the plain cover crop) to 4; drawn only by template 1.4.3 and later.
 if p_crop?'zoom' and (jsonb_typeof(p_crop->'zoom') is distinct from 'number' or (p_crop->>'zoom')::numeric not between 1 and 4) then return false;end if;
 return true;
end $$;

-- 10. Template 1.4.3: registration, page counts, pin policy ----------------------------------------------------------
insert into eps.presentation_templates(key,version,content_sha256,font_key,font_hashes,registered)
 select key,'1.4.3','0051035af63207beb07ad8b8b9cb28b8a9ee98cb92e4feb448aee92c85a4b3f5',font_key,font_hashes,true
 from eps.presentation_templates where key='everyone-casting'and version='1.4.2';
-- 1.4.3 pages, pictures, captions, regions and logo draws are exactly 1.4.2's (framing changes only the crop).
create function eps.editorial_deck_counts_1_4_3(p_snapshot jsonb)returns jsonb language sql immutable security invoker set search_path=''as $$
 select eps.editorial_deck_counts_1_4_2(p_snapshot)$$;
do $m29_grants$declare grantee record;begin
 revoke all on function eps.editorial_deck_counts_1_4_3(jsonb)from public;
 for grantee in select distinct pg_get_userbyid(a.grantee)as name from pg_proc p,aclexplode(p.proacl)a
  where p.oid='eps.editorial_deck_counts_1_4_2(jsonb)'::regprocedure and a.privilege_type='EXECUTE'and a.grantee<>0 and a.grantee<>'postgres'::regrole loop
  execute format('grant execute on function eps.editorial_deck_counts_1_4_3(jsonb) to %I',grantee.name);
 end loop;
end$m29_grants$;
alter policy presentation_pin_insert on eps.presentation_version_assets with check((asset_kind=any(array['client_logo','candidate_frame','candidate_video'])
  or asset_kind='candidate_photo'and exists(select 1 from eps.presentation_versions p where p.id=presentation_version_assets.version_id and p.snapshot#>>'{template,version}'in('1.4.0','1.4.1','1.4.2','1.4.3')))
 and exists(select 1 from eps.presentation_versions v where v.id=presentation_version_assets.version_id and eps.presentation_scope(v.workspace_id,true)and v.status='queued'));

-- 11. Function patches: admit 1.4.3 wherever 1.4.2 is admitted; 1.4.3 portraits carry their framing ------------------
do $m29_forward$
declare item record;source text;definition text;replacement text;found integer;
begin
 for item in select * from(values
  -- Review capture: 1.4.3 is an editorial template with the presentation context and the agency logo.
  ('eps.review_snapshot_data(uuid,uuid,text)',1,$n$series.template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2')then$n$,$r$series.template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3')then$r$),
  ('eps.review_snapshot_data(uuid,uuid,text)',1,$n$ if series.template_version in('1.4.0','1.4.1','1.4.2')then$n$,$r$ if series.template_version in('1.4.0','1.4.1','1.4.2','1.4.3')then$r$),
  ('eps.review_snapshot_data(uuid,uuid,text)',1,$n$agency_logo_asset_id is not null and series.template_version='1.4.2'and not exists($n$,$r$agency_logo_asset_id is not null and series.template_version in('1.4.2','1.4.3')and not exists($r$),
  ('eps.review_snapshot_data(uuid,uuid,text)',1,$n$agency_logo_asset_id is not null and series.template_version='1.4.2'and not eps.previous_client()then$n$,$r$agency_logo_asset_id is not null and series.template_version in('1.4.2','1.4.3')and not eps.previous_client()then$r$),
  -- 1.4.3 portraits: framing keys and the two framing warnings (earlier templates are untouched).
  ('eps.review_presentation_1_4(uuid,eps.presentation_series,jsonb)',1,
   $n$     portrait:=jsonb_build_object('asset_id',asset.id,'source',pool.portrait_source,'width',asset.width,'height',asset.height,'sha256',asset.sha256,'focal',jsonb_build_array(focal_x,focal_y));
$n$,$r$     portrait:=jsonb_build_object('asset_id',asset.id,'source',pool.portrait_source,'width',asset.width,'height',asset.height,'sha256',asset.sha256,'focal',jsonb_build_array(focal_x,focal_y));
     -- m29: 1.4.3 frames every portrait to one face size and eye line (packages/templates/versions/1.4.3/framing.ts).
     if p_series.template_version='1.4.3'then
      portrait:=portrait||eps.framing_portrait(asset.id,pool.portrait_crop);
      if portrait->>'framing'='pending'then
       issues:=issues||jsonb_build_array(eps.review_issue('PORTRAIT_FRAMING_PENDING','warning',(slide->>'assignment_id')::uuid,null,'Face framing for this picture is not ready yet; it is drawn with the default crop.','Wait a moment and refresh, or set the framing by hand.'));
      elsif portrait->>'framing'='no_face'then
       issues:=issues||jsonb_build_array(eps.review_issue('PORTRAIT_NO_FACE','warning',(slide->>'assignment_id')::uuid,null,'No face was found in this picture, so it cannot be framed like the others.','Pin a clearer picture, or set the framing by hand.'));
      end if;
     end if;
$r$),
  -- Generation, render/export proof, Settings, review, fit: as m25 for 1.4.2.
  ('public.eps_generate_version(uuid,jsonb,text)',1,$n$series.template_version not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2')then perform eps.fail('TEMPLATE_UPGRADE_REQUIRED'$n$,
   $r$series.template_version not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3')then perform eps.fail('TEMPLATE_UPGRADE_REQUIRED'$r$),
  ('public.eps_generate_version(uuid,jsonb,text)',3,$n$series.template_version in('1.4.0','1.4.1','1.4.2')$n$,$r$series.template_version in('1.4.0','1.4.1','1.4.2','1.4.3')$r$),
  ('public.eps_generate_version(uuid,jsonb,text)',1,$n$when series.template_version='1.4.2'then(eps.editorial_deck_counts_1_4_2(snapshot)->>'pages')::integer else$n$,
   $r$when series.template_version='1.4.2'then(eps.editorial_deck_counts_1_4_2(snapshot)->>'pages')::integer when series.template_version='1.4.3'then(eps.editorial_deck_counts_1_4_3(snapshot)->>'pages')::integer else$r$),
  ('public.eps_update_settings(jsonb,text)',1,$n$p_input->>'template_version'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2')$n$,$r$p_input->>'template_version'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3')$r$),
  ('public.eps_get_workspace_review(uuid,uuid,text)',1,$n$review#>>'{template,version}'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2')then$n$,$r$review#>>'{template,version}'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3')then$r$),
  ('public.eps_request_workspace_review_fit(uuid,uuid,jsonb,text)',1,$n$template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2'))then perform eps.fail('TEMPLATE_UPGRADE_REQUIRED'$n$,
   $r$template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3'))then perform eps.fail('TEMPLATE_UPGRADE_REQUIRED'$r$),
  ('eps.presentation_validate_result(eps.jobs,jsonb)',1,$n$when'1.4.2'then eps.editorial_deck_counts_1_4_2(version.snapshot)end;$n$,$r$when'1.4.2'then eps.editorial_deck_counts_1_4_2(version.snapshot)when'1.4.3'then eps.editorial_deck_counts_1_4_3(version.snapshot)end;$r$),
  ('eps.presentation_validate_result(eps.jobs,jsonb)',1,$n$if version.snapshot#>>'{template,version}'in('1.4.0','1.4.1','1.4.2')then video_count:=0;link_hash:=$n$,$r$if version.snapshot#>>'{template,version}'in('1.4.0','1.4.1','1.4.2','1.4.3')then video_count:=0;link_hash:=$r$),
  ('eps.export_validate_result(eps.jobs,jsonb)',1,$n$when'1.4.2'then eps.editorial_deck_counts_1_4_2(version.snapshot)end;$n$,$r$when'1.4.2'then eps.editorial_deck_counts_1_4_2(version.snapshot)when'1.4.3'then eps.editorial_deck_counts_1_4_3(version.snapshot)end;$r$),
  ('eps.export_validate_result(eps.jobs,jsonb)',1,$n$if version.snapshot#>>'{template,version}'in('1.4.0','1.4.1','1.4.2')then video_count:=0;end if;$n$,$r$if version.snapshot#>>'{template,version}'in('1.4.0','1.4.1','1.4.2','1.4.3')then video_count:=0;end if;$r$),
  -- Frame selection prompt v2 (packages/integrations/src/prompts/frame-selection-v2.ts), v1 still accepted.
  ('eps.candidate_validate_stage(eps.jobs,text,jsonb)',1,$n$metadata->>'prompt_version'='frame_selection_vision_v1' and metadata->>'prompt_sha256'='3c650e433d05e80abca3c880fc4bf86df215b5b504eb906cd98e01f00a442538'$n$,
   $r$(metadata->>'prompt_version'='frame_selection_vision_v1' and metadata->>'prompt_sha256'='3c650e433d05e80abca3c880fc4bf86df215b5b504eb906cd98e01f00a442538'
     or metadata->>'prompt_version'='frame_selection_vision_v2' and metadata->>'prompt_sha256'='b6d101418c03d64a8d81dae1fcd1a7bd300df465560c03a529a5a6ac2f026a4f')$r$),
  ('eps.review_validate_fit(eps.jobs,jsonb)',1,$n$(case when p_job.input#>>'{template,version}'in('1.2.0','1.3.0','1.4.0','1.4.1','1.4.2')then 9 else 6 end)$n$,$r$(case when p_job.input#>>'{template,version}'in('1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3')then 9 else 6 end)$r$)
 )v(signature,expected,needle,patch)loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=item.signature::regprocedure;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>item.expected or position(item.patch in source)>0 then raise exception'M29_ANCHOR_REQUIRED:%:%:%',item.signature,found,left(item.needle,60);end if;
  replacement:=replace(source,item.needle,item.patch);execute replace(definition,source,replacement);
 end loop;
end$m29_forward$;

-- Readback: every body that admits 1.4.2 admits 1.4.3; eight templates are registered with 1.4.2 unchanged; the
-- Settings default is untouched; the pin policy admits 1.4.3 photos; framing is disabled until the worker release;
-- every dispatcher routes detect_subjects; nothing new is executable by PUBLIC.
do $m29_readback$begin
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('eps','public')
   and p.prosrc like'%''1.4.2''%'and p.prosrc not like'%''1.4.3''%'and p.proname not in('editorial_deck_counts_1_4_2'))
 or(select count(*)from eps.presentation_templates where key='everyone-casting'and registered)<>8
 or not exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.2'and registered and content_sha256='5a8509baff872f014e3a758b86619d166d750ecbf8233e204515f3284a3ec2b7')
 or exists(select 1 from eps.presentation_templates where version='1.4.3'and content_sha256!~'^[a-f0-9]{64}$')
 or(select template_version from eps.app_settings where singleton)='1.4.3'
 or(select pg_get_expr(polwithcheck,polrelid)from pg_policy where polrelid='eps.presentation_version_assets'::regclass and polname='presentation_pin_insert')not like'%''1.4.3''%'
 or(select enabled from eps.portrait_framing_config where id)
 or(select count(*)from pg_proc where oid in('eps.claim_job_stage(jsonb)'::regprocedure,'eps.get_specs_stage_input(uuid,uuid,text)'::regprocedure,'eps.record_job_event(jsonb)'::regprocedure,
   'eps.get_job_asset_access(jsonb)'::regprocedure,'eps.recover_job_stages(integer)'::regprocedure)and prosrc like'%framing%')<>5
 or(select prosrc from pg_proc where oid='eps.review_presentation_1_4(uuid,eps.presentation_series,jsonb)'::regprocedure)not like'%eps.framing_portrait(asset.id,pool.portrait_crop)%'
 or(select prosrc from pg_proc where oid='eps.candidate_validate_stage(eps.jobs,text,jsonb)'::regprocedure)not like'%frame_selection_vision_v1%3c650e433d05e80abca3c880fc4bf86df215b5b504eb906cd98e01f00a442538%frame_selection_vision_v2%b6d101418c03d64a8d81dae1fcd1a7bd300df465560c03a529a5a6ac2f026a4f%'
 or not eps.cast_crop_valid('{"focal_x":0.5,"focal_y":0.4,"zoom":1.5}')or eps.cast_crop_valid('{"focal_x":0.5,"focal_y":0.4,"zoom":5}')or eps.cast_crop_valid('{"focal_x":0.5,"focal_y":0.4,"scale":2}')
 or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where(n.nspname='eps'and p.proname like'framing\_%'or p.proname in('eps_request_portrait_framing','editorial_deck_counts_1_4_3',
   'claim_framing_job_stage','get_framing_stage_input','get_framing_asset_access','record_framing_job_event','recover_framing_job_stages'))and has_function_privilege('public',p.oid,'EXECUTE')
   and p.proname<>'framing_capability_allowed')
 then raise exception'M29_READBACK_FAILED';end if;
end$m29_readback$;
