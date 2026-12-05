-- m43 live snapshots and person feedback (cycle 12, owner decisions 2026-12-05).
-- 1. A live review link shows the lane as it is now. A live snapshot is a presentation_versions row of kind 'live':
--    the same frozen slides, asset pins and manifest a generated version has, captured without rendering, never
--    numbered and never listed as a version. eps.live_capture() takes one as the link's creator (their capabilities
--    and project membership decide what can be captured), reuses the latest one while the draft is unchanged, and
--    falls back to it while a newly added picture is still processing.
-- 2. Guests never receive internal ids: guest slides carry an opaque person key (HMAC of link + assignment with the
--    review gateway key) instead of assignment/candidate/role/slot/media ids.
-- 3. Feedback is anchored to people: comments and reactions record the assignment, the snapshot the guest saw and the
--    link it came from; guests react Like/Dislike (old Preferred/Maybe/Not preferred rows stay as they are); staff
--    picks are a separate private table; availability requests have one status per person per lane; links choose
--    private (default for new links) or shared feedback.
-- Requires m42. Exact-once seam: replaced bodies are pinned by md5, patches are needle-counted; a second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m43_target$begin
 if to_regclass('eps.availability_requests') is not null or exists(select 1 from information_schema.columns where table_schema='eps' and table_name='presentation_versions' and column_name='kind')
 then raise exception 'M43_ALREADY_APPLIED';end if;
 if current_user<>'postgres' then raise exception 'M43_TARGET_REQUIRED';end if;
 if not exists(select 1 from pg_constraint where conname='review_gateway_config_session_ttl_range') then raise exception 'M43_REQUIRES_M42';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.guest_version_dto(eps.presentation_versions,eps.review_links)'::regprocedure) is null
 or (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.feedback_version(uuid,uuid)'::regprocedure) is null
 then raise exception 'M43_REQUIRES_M06';end if;
end$m43_target$;

-- 1. Live snapshots ---------------------------------------------------------------------------------------------------
alter table eps.presentation_versions add column kind text not null default 'rendered' check(kind in('rendered','live'));
alter table eps.presentation_versions alter column version_number drop not null,alter column generation_job_id drop not null;
alter table eps.presentation_versions drop constraint presentation_versions_status_check;
alter table eps.presentation_versions add constraint presentation_versions_status_check check(status in('queued','rendering','ready','failed','live'));
do $m43_shape$declare definition text;begin
 select pg_get_constraintdef(oid) into definition from pg_constraint where conrelid='eps.presentation_versions'::regclass and conname='presentation_versions_check';
 if definition is null or position('status = ''ready''' in definition)=0 then raise exception 'M43_ANCHOR_REQUIRED:presentation_versions_check';end if;
 execute 'alter table eps.presentation_versions drop constraint presentation_versions_check';
 execute 'alter table eps.presentation_versions add constraint presentation_versions_check check(('||substr(definition,7)||') or (status=''live'' and manifest_asset_id is null and pdf_asset_id is null and ready_at is null and failure_code is null))';
end$m43_shape$;
alter table eps.presentation_versions add constraint presentation_versions_live_shape check((kind='live')=(status='live') and (kind='live')=(version_number is null) and (kind='live')=(generation_job_id is null));
create index presentation_versions_live on eps.presentation_versions(series_id,created_at desc) where kind='live';

create policy m43_live_version_insert on eps.presentation_versions for insert to eps_review_owner
 with check(kind='live' and status='live' and generated_by=auth.uid() and eps.presentation_scope(workspace_id));
create policy m43_live_slide_insert on eps.version_slides for insert to eps_review_owner
 with check(exists(select 1 from eps.presentation_versions v where v.id=version_slides.version_id and v.kind='live' and eps.presentation_scope(v.workspace_id)));
create policy m43_live_pin_insert on eps.presentation_version_assets for insert to eps_review_owner
 with check((asset_kind in('client_logo','candidate_frame','candidate_video','candidate_photo'))
  and exists(select 1 from eps.presentation_versions v where v.id=presentation_version_assets.version_id and v.kind='live' and eps.presentation_scope(v.workspace_id)));

-- Live rows are never versions: lists, reads and exports keep showing generated versions only.
do $m43_versions$declare item record;source text;found_count integer;begin
 for item in select * from(values
  ('public.eps_list_versions(uuid,jsonb)','from eps.presentation_versions where series_id=p_series_id and(cursor_no is null or version_number<cursor_no)','from eps.presentation_versions where series_id=p_series_id and kind=''rendered''and(cursor_no is null or version_number<cursor_no)',1),
  ('public.eps_list_versions(uuid,jsonb)','exists(select 1 from eps.presentation_versions where series_id=p_series_id and version_number<last_no)','exists(select 1 from eps.presentation_versions where series_id=p_series_id and kind=''rendered''and version_number<last_no)',1),
  ('public.eps_get_version(uuid)','select * into version from eps.presentation_versions where id=p_version_id;','select * into version from eps.presentation_versions where id=p_version_id and kind=''rendered'';',1),
  ('eps.feedback_version(uuid,uuid)','where id=p_version and status=''ready''and','where id=p_version and status in(''ready'',''live'')and',1)
 )v(signature,needle,patch,expected)loop
  source:=replace(pg_get_functiondef(item.signature::regprocedure),chr(13),'');
  if position(item.patch in source)>0 then continue;end if;
  found_count:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found_count<>item.expected then raise exception 'M43_ANCHOR_REQUIRED:% (%)',item.signature,found_count;end if;
  execute replace(source,item.needle,item.patch);
 end loop;
end$m43_versions$;
-- Guests can export only generated versions (a live snapshot has no rendered PDF of its own).
do $m43_export$declare source text;needle text:='version:=eps.feedback_version(p_version_id,link.series_id);';found_count integer;begin
 source:=replace(pg_get_functiondef('eps.guest_prepare_export(uuid,uuid,text,uuid)'::regprocedure),chr(13),'');
 found_count:=(length(source)-length(replace(source,needle,'')))/length(needle);
 if found_count<>1 then raise exception 'M43_ANCHOR_REQUIRED:guest_prepare_export (%)',found_count;end if;
 execute replace(source,needle,needle||'if version.kind<>''rendered''then perform eps.fail(''RESOURCE_NOT_FOUND'',''Generated version not found.'',404);end if;');
end$m43_export$;

-- When each lane was last checked for changes (keeps repeated guest polls from recomputing the review).
create table eps.live_capture_checks(series_id uuid primary key references eps.presentation_series(id),draft_revision bigint not null,row_version bigint not null,
 input_fingerprint text not null check(input_fingerprint~'^[a-f0-9]{64}$'),checked_at timestamptz not null);
alter table eps.live_capture_checks enable row level security;alter table eps.live_capture_checks force row level security;
revoke all on eps.live_capture_checks from public,anon,authenticated,service_role;
grant select,insert,update on eps.live_capture_checks to eps_review_owner;
create policy m43_live_checks_capture on eps.live_capture_checks for all to eps_review_owner using(eps.review_link_scope(series_id))with check(eps.review_link_scope(series_id));

-- Capture the lane now, as the link's creator. Returns the new or reused live snapshot, or null when nothing can be
-- captured yet (a first capture whose pictures are still processing).
create function eps.live_capture(p_series uuid,p_actor uuid)returns eps.presentation_versions language plpgsql volatile security definer set search_path=''as $$
declare series eps.presentation_series;workspace eps.workspaces;template eps.presentation_templates;previous eps.presentation_versions;result eps.presentation_versions;
 saved_claims text;saved_sub text;review jsonb;slide jsonb;frozen jsonb;slides jsonb:='[]';inventory jsonb;manifest jsonb;snapshot jsonb;version_id uuid:=gen_random_uuid();slide_id uuid;
 ordinal integer:=0;assets uuid[];available uuid[];capture_assets eps.media_assets[]:='{}'::eps.media_assets[];created_at timestamptz;portraits boolean;checked eps.live_capture_checks;begin
 if p_series is null or p_actor is null then perform eps.fail('REVIEW_UNAVAILABLE','Review access is unavailable.',404);end if;
 perform pg_advisory_xact_lock(hashtextextended('eps.live:'||p_series::text,0));
 -- Everything below reads and writes as the link's creator (their capabilities, membership and row access).
 saved_claims:=current_setting('request.jwt.claims',true);saved_sub:=current_setting('request.jwt.claim.sub',true);
 perform set_config('request.jwt.claims',json_build_object('sub',p_actor,'role','authenticated','aud','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_actor::text,true);
 begin
  select * into series from eps.presentation_series where id=p_series and not archived;
  -- The creator must still be able to read this lane; otherwise the link has nothing to show.
  if not found or not eps.presentation_scope(series.workspace_id) then perform eps.fail('REVIEW_UNAVAILABLE','Review access is unavailable.',404);end if;
  select * into previous from eps.presentation_versions where series_id=p_series and kind='live' order by created_at desc limit 1;
  select * into workspace from eps.workspaces where id=series.workspace_id for share;
  -- A capture in the last 15 s, or the same draft checked in the last minute and found unchanged: reuse (polls stay
  -- cheap; the full review runs at most once a minute per lane while nothing changes).
  select * into checked from eps.live_capture_checks where series_id=p_series;
  if previous.id is not null and(previous.created_at>clock_timestamp()-interval'15seconds'
   or checked.series_id is not null and checked.draft_revision=workspace.draft_revision and checked.row_version=workspace.row_version
    and checked.input_fingerprint=previous.input_fingerprint and checked.checked_at>clock_timestamp()-interval'60seconds')
  then perform set_config('request.jwt.claims',coalesce(saved_claims,''),true);perform set_config('request.jwt.claim.sub',coalesce(saved_sub,''),true);return previous;end if;
  review:=public.eps_get_workspace_review(workspace.id,series.id,null);
  insert into eps.live_capture_checks(series_id,draft_revision,row_version,input_fingerprint,checked_at)values(p_series,workspace.draft_revision,workspace.row_version,review->>'input_fingerprint',clock_timestamp())
  on conflict(series_id)do update set draft_revision=excluded.draft_revision,row_version=excluded.row_version,input_fingerprint=excluded.input_fingerprint,checked_at=excluded.checked_at;
  if previous.id is not null and previous.input_fingerprint=review->>'input_fingerprint' then
   perform set_config('request.jwt.claims',coalesce(saved_claims,''),true);perform set_config('request.jwt.claim.sub',coalesce(saved_sub,''),true);return previous;
  end if;
  select * into template from eps.presentation_templates where key=series.template_key and version=series.template_version and registered and content_sha256=series.template_content_sha256 and font_key=series.font_key;
  if not found then perform eps.fail('TEMPLATE_UNAVAILABLE','The exact registered template is unavailable.',503);end if;
  portraits:=series.template_version in('1.4.0','1.4.1','1.4.2','1.4.3','1.4.4','1.4.5');created_at:=clock_timestamp();
  slide_id:=gen_random_uuid();slides:=jsonb_build_array(jsonb_build_object('id',slide_id,'version_id',version_id,'order',0,'kind','cover','assignment_id',null,'candidate_id',null,'role_label',null,'role_category',null,'slot_label',null,'position',null,'fields',null,'requirements',null,'frame_asset_ids','[]'::jsonb,'video_asset_id',null,'logo_asset_id',workspace.logo_asset_id,'role_id',null,'slot_id',null,'candidate_media_id',null,'provisional',false,'review_status',null,'frames','[]'::jsonb));
  for slide in select value from jsonb_array_elements(review->'slides')loop
   ordinal:=ordinal+1;if ordinal>=999 or not(slide?'role_category')then perform eps.fail('SNAPSHOT_INVALID','The live presentation is too large.',503);end if;
   slide_id:=gen_random_uuid();frozen:=jsonb_build_object('id',slide_id,'version_id',version_id,'order',ordinal,'kind',slide->'kind','assignment_id',slide->'assignment_id','candidate_id',slide->'candidate_id','role_label',slide->'role_name','role_category',slide->'role_category','slot_label',slide->'slot_label','position',slide->'position','fields',case when slide->>'kind'='candidate'then slide->'fields'else'null'::jsonb end,'requirements',slide->'requirements',
    'frame_asset_ids',coalesce((select jsonb_agg(f->'asset_id'order by position)from jsonb_array_elements(slide->'frames')with ordinality a(f,position)),'[]'::jsonb),'video_asset_id',slide->'video_asset_id','logo_asset_id',case when workspace.logo_placement='every_slide'then workspace.logo_asset_id else null end,'role_id',slide->'role_id','slot_id',slide->'slot_id','candidate_media_id',slide->'candidate_media_id','provisional',slide->'provisional','review_status',slide->'review_status','frames',slide->'frames');
   slides:=slides||jsonb_build_array(frozen);
  end loop;
  select coalesce(array_agg(distinct id order by id),'{}')into assets from(
   select(v->>'video_asset_id')::uuid id from jsonb_array_elements(slides)v union all
   select(v->>'logo_asset_id')::uuid from jsonb_array_elements(slides)v union all
   select(review#>>'{cover,agency_logo_asset_id}')::uuid union all
   select(f#>>'{}')::uuid from jsonb_array_elements(slides)v cross join lateral jsonb_array_elements(v->'frame_asset_ids')f union all
   select(p#>>'{portrait,asset_id}')::uuid from jsonb_array_elements(case when portraits then review#>'{presentation,slides}'else'[]'::jsonb end)p
  )a where id is not null;
  select coalesce(array_agg(a order by a.id),'{}'::eps.media_assets[])into capture_assets
  from eps.media_assets a where a.id=any(assets)and a.status='ready'and a.sha256 is not null and a.size_bytes>0 and(a.purpose in('client_logo','candidate_frame','candidate_video')and a.bucket in('eps-brand-assets','eps-candidate-assets','eps-candidate-outputs')or portraits and a.purpose='candidate_photo'and a.bucket='eps-candidate-photos');
  select coalesce(jsonb_agg(jsonb_build_object('asset_id',a.id,'sha256',a.sha256,'asset_kind',a.purpose,'mime_type',a.mime_type,'byte_size',a.size_bytes,'bucket',a.bucket,'object_key',a.object_key,'width',a.width,'height',a.height,'duration_ms',a.duration_ms,'source_asset_id',a.source_asset_id,'timestamp_ms',a.source_timestamp_ms)order by a.id),'[]'::jsonb)into inventory from unnest(capture_assets)a;
  -- A picture that is still processing or has failed is left out of the live view (the person shows without it; a missing
  -- original video takes its frames along, since a frame always points at its video). The editor shows the problem.
  available:=array(select(a).id from unnest(capture_assets)a);
  if cardinality(available)<>cardinality(assets) then
   slides:=(select jsonb_agg((case when s->>'video_asset_id' is not null and not((s->>'video_asset_id')::uuid=any(available))
      then s||jsonb_build_object('video_asset_id',null,'frame_asset_ids','[]'::jsonb,'frames','[]'::jsonb)
      else s||jsonb_build_object('frame_asset_ids',coalesce((select jsonb_agg(f order by o)from jsonb_array_elements(s->'frame_asset_ids')with ordinality x(f,o)where(f#>>'{}')::uuid=any(available)),'[]'::jsonb),
       'frames',coalesce((select jsonb_agg(f order by o)from jsonb_array_elements(coalesce(s->'frames','[]'::jsonb))with ordinality x(f,o)where(f->>'asset_id')::uuid=any(available)),'[]'::jsonb))end)
     ||case when s->>'logo_asset_id' is not null and not((s->>'logo_asset_id')::uuid=any(available))then jsonb_build_object('logo_asset_id',null)else'{}'::jsonb end order by(s->>'order')::integer)
    from jsonb_array_elements(slides)s);
   if portraits and jsonb_typeof(review#>'{presentation,slides}')='array' then
    review:=jsonb_set(review,'{presentation,slides}',coalesce((select jsonb_agg(case when p#>>'{portrait,asset_id}' is not null and not((p#>>'{portrait,asset_id}')::uuid=any(available))
      then p||jsonb_build_object('portrait',null)else p end order by o)from jsonb_array_elements(review#>'{presentation,slides}')with ordinality x(p,o)),'[]'::jsonb));
   end if;
   if review#>>'{cover,agency_logo_asset_id}' is not null and not((review#>>'{cover,agency_logo_asset_id}')::uuid=any(available))then review:=jsonb_set(review,'{cover,agency_logo_asset_id}','null'::jsonb);end if;
   if review#>>'{cover,logo_asset_id}' is not null and not((review#>>'{cover,logo_asset_id}')::uuid=any(available))then review:=jsonb_set(review,'{cover,logo_asset_id}','null'::jsonb);end if;
  end if;
  snapshot:=jsonb_build_object('schema_version','1.0','hash_protocol','eps-cast-canonical-v1','version_id',version_id,'series_id',series.id,'workspace_id',workspace.id,'project_id',workspace.project_id,'version_no',null,'live',true,'created_at',eps.presentation_time(created_at),'input_workspace_row_version',workspace.row_version,'input_draft_revision',workspace.draft_revision,'input_fingerprint',review->>'input_fingerprint','template',eps.review_template_dto(series)||jsonb_build_object('font_hashes',template.font_hashes),'audience_snapshot',series.audience_snapshot,'cover',review->'cover','slides',slides,'asset_inventory',inventory,'issues',coalesce(review->'issues','[]'::jsonb))||case when portraits then jsonb_build_object('presentation',review->'presentation')else'{}'::jsonb end;
  manifest:=eps.presentation_manifest(snapshot);
  if octet_length(snapshot::text)>8388608 or octet_length(manifest::text)>8388608 then perform eps.fail('PDF_BUDGET_EXCEEDED','The live presentation exceeds the metadata budget.',503);end if;
  insert into eps.presentation_versions(id,series_id,workspace_id,project_id,version_number,status,kind,input_workspace_row_version,source_draft_revision,input_fingerprint,snapshot,snapshot_sha256,manifest,manifest_sha256,inventory_sha256,page_count,generation_job_id,generated_by,created_at,english_transcript_version)
  values(version_id,series.id,workspace.id,workspace.project_id,null,'live','live',workspace.row_version,workspace.draft_revision,review->>'input_fingerprint',snapshot,eps.presentation_hash(snapshot),manifest,eps.presentation_hash(manifest),eps.presentation_hash(inventory),
   greatest(2,least(1000,case when series.template_version='1.2.0'then(eps.editorial_deck_counts(snapshot)->>'pages')::integer when series.template_version='1.3.0'then(eps.editorial_deck_counts_1_3(snapshot)->>'pages')::integer when series.template_version='1.4.0'then(eps.editorial_deck_counts_1_4(snapshot)->>'pages')::integer when series.template_version='1.4.1'then(eps.editorial_deck_counts_1_4_1(snapshot)->>'pages')::integer when series.template_version='1.4.2'then(eps.editorial_deck_counts_1_4_2(snapshot)->>'pages')::integer when series.template_version='1.4.3'then(eps.editorial_deck_counts_1_4_3(snapshot)->>'pages')::integer when series.template_version='1.4.4'then(eps.editorial_deck_counts_1_4_4(snapshot)->>'pages')::integer when series.template_version='1.4.5'then(eps.editorial_deck_counts_1_4_5(snapshot)->>'pages')::integer else jsonb_array_length(slides)end)),
   null,p_actor,created_at,null)returning * into result;
  insert into eps.version_slides(id,version_id,ordinal,kind,source_assignment_id,source_slot_id,snapshot,content_sha256)select(s.item->>'id')::uuid,version_id,(s.item->>'order')::integer,s.item->>'kind',(s.item->>'assignment_id')::uuid,(s.item->>'slot_id')::uuid,s.item,eps.presentation_hash(s.item)from jsonb_array_elements(slides)with ordinality s(item,slide_position)order by s.slide_position;
  if coalesce(cardinality(capture_assets),0)>0 then
   insert into eps.presentation_version_assets(version_id,asset_id,asset_kind,bucket,object_key,mime_type,byte_size,sha256,width,height,duration_ms,source_asset_id,timestamp_ms,filename,asset_created_at)
   select version_id,a.id,a.purpose,a.bucket,a.object_key,a.mime_type,a.size_bytes,a.sha256,a.width,a.height,a.duration_ms,a.source_asset_id,a.source_timestamp_ms,a.filename,a.created_at from unnest(capture_assets)a order by a.id;
  end if;
 exception when others then
  perform set_config('request.jwt.claims',coalesce(saved_claims,''),true);perform set_config('request.jwt.claim.sub',coalesce(saved_sub,''),true);
  -- A size or template problem: keep showing the last good live state (the editor reports the cause to the team).
  if sqlerrm in('SNAPSHOT_INVALID','PDF_BUDGET_EXCEEDED','TEMPLATE_UNAVAILABLE') then return previous;end if;
  raise;
 end;
 perform set_config('request.jwt.claims',coalesce(saved_claims,''),true);perform set_config('request.jwt.claim.sub',coalesce(saved_sub,''),true);
 return result;
end$$;
grant create on schema eps to eps_review_owner;
alter function eps.live_capture(uuid,uuid) owner to eps_review_owner;
revoke create on schema eps from eps_review_owner;
revoke all on function eps.live_capture(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function eps.live_capture(uuid,uuid) to eps_guest_owner;

-- 2. Person keys and the guest slide DTO -------------------------------------------------------------------------------
create function eps.guest_person_key(p_link uuid,p_assignment uuid)returns text language sql stable security invoker set search_path=''as $$
 select case when p_link is null or p_assignment is null then null else
  substr(rtrim(translate(encode(extensions.hmac(convert_to('eps.person:'||p_link::text||':'||p_assignment::text,'UTF8'),(select c.backend_key from eps.review_gateway_config c where c.id),'sha256'),'base64'),'+/','-_'),'='),1,32)end
$$;
grant create on schema eps to eps_guest_owner;
alter function eps.guest_person_key(uuid,uuid) owner to eps_guest_owner;
revoke create on schema eps from eps_guest_owner;
revoke all on function eps.guest_person_key(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function eps.guest_person_key(uuid,uuid) to eps_guest_owner,eps_review_owner;
-- The assignment behind a guest person key, if that person is in the snapshot.
create function eps.guest_person_assignment(p_link uuid,p_version uuid,p_key text)returns uuid language sql stable security invoker set search_path=''as $$
 select s.source_assignment_id from eps.version_slides s where s.version_id=p_version and s.kind='candidate' and s.source_assignment_id is not null
  and p_key ~ '^[A-Za-z0-9_-]{32}$' and eps.guest_person_key(p_link,s.source_assignment_id)=p_key order by s.ordinal limit 1
$$;
grant create on schema eps to eps_guest_owner;
alter function eps.guest_person_assignment(uuid,uuid,text) owner to eps_guest_owner;
revoke create on schema eps from eps_guest_owner;
revoke all on function eps.guest_person_assignment(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function eps.guest_person_assignment(uuid,uuid,text) to eps_guest_owner;

-- Guest slides: internal ids out, person key in. The presentation context loses its internal ids too.
do $m43_dto$declare source text;needle text:='''slides'',p_version.manifest->''slides''';
 patch text:='''slides'',coalesce((select jsonb_agg((x.value-array[''assignment_id'',''candidate_id'',''role_id'',''slot_id'',''candidate_media_id''])||jsonb_build_object(''person_key'',eps.guest_person_key(p_link.id,(x.value->>''assignment_id'')::uuid))order by x.ordinality)from jsonb_array_elements(p_version.manifest->''slides'')with ordinality x),''[]''::jsonb),''live'',p_version.kind=''live''';
 found_count integer;begin
 source:=replace(pg_get_functiondef('eps.guest_version_dto(eps.presentation_versions,eps.review_links)'::regprocedure),chr(13),'');
 found_count:=(length(source)-length(replace(source,needle,'')))/length(needle);
 if found_count<>1 then raise exception 'M43_ANCHOR_REQUIRED:guest_version_dto slides (%)',found_count;end if;
 source:=replace(source,needle,patch);
 needle:='then eps.guest_presentation_1_4(p_version.snapshot)else';
 found_count:=(length(source)-length(replace(source,needle,'')))/length(needle);
 if found_count<>1 then raise exception 'M43_ANCHOR_REQUIRED:guest_version_dto presentation (%)',found_count;end if;
 source:=replace(source,needle,'then eps.guest_presentation_clean(eps.guest_presentation_1_4(p_version.snapshot))else');
 create function eps.guest_presentation_clean(p_value jsonb)returns jsonb language sql immutable security invoker set search_path=''as $f$
  select case when p_value#>'{presentation,slides}' is null or jsonb_typeof(p_value#>'{presentation,slides}')<>'array' then p_value
   else jsonb_set(p_value,'{presentation,slides}',coalesce((select jsonb_agg(case when jsonb_typeof(x.value)='object' then x.value-array['assignment_id','candidate_id','role_id','slot_id','candidate_media_id','workspace_candidate_id'] else x.value end order by x.ordinality)
    from jsonb_array_elements(p_value#>'{presentation,slides}')with ordinality x),'[]'::jsonb))end
 $f$;
 execute 'grant create on schema eps to eps_guest_owner';
 execute 'alter function eps.guest_presentation_clean(jsonb) owner to eps_guest_owner';
 execute 'revoke create on schema eps from eps_guest_owner';
 execute 'revoke all on function eps.guest_presentation_clean(jsonb) from public,anon,authenticated,service_role';
 execute 'grant execute on function eps.guest_presentation_clean(jsonb) to eps_guest_owner,eps_review_owner';
 execute source;
end$m43_dto$;

-- 3. Person feedback ---------------------------------------------------------------------------------------------------
alter table eps.guest_sessions add column reviewer_digest text check(reviewer_digest~'^[a-f0-9]{64}$');
create index guest_sessions_reviewer on eps.guest_sessions(review_link_id,reviewer_digest) where reviewer_digest is not null;
alter table eps.review_links add column feedback_visibility text not null default 'private' check(feedback_visibility in('private','shared')),
 add column held_version_id uuid references eps.presentation_versions(id);
-- Links shared before this release keep their shared feedback.
update eps.review_links set feedback_visibility='shared';

alter table eps.feedback_comments add column assignment_id uuid,add column review_link_id uuid references eps.review_links(id),add column reviewer_digest text check(reviewer_digest~'^[a-f0-9]{64}$');
alter table eps.feedback_preferences add column assignment_id uuid,add column review_link_id uuid references eps.review_links(id),add column reviewer_digest text check(reviewer_digest~'^[a-f0-9]{64}$');
alter table eps.feedback_preferences drop constraint feedback_preferences_preference_check;
alter table eps.feedback_preferences add constraint feedback_preferences_preference_check check(preference in('preferred','maybe','not_preferred','like','dislike'));
-- Guest reactions on the new model: one per reviewer per person per link, kept across snapshots.
create unique index feedback_reaction_reviewer on eps.feedback_preferences(review_link_id,reviewer_digest,assignment_id) where preference in('like','dislike') and reviewer_digest is not null;
create index feedback_comments_person on eps.feedback_comments(series_id,assignment_id,id);
create index feedback_preferences_person on eps.feedback_preferences(series_id,assignment_id,id);
update eps.feedback_comments c set assignment_id=s.source_assignment_id from eps.version_slides s where s.id=c.slide_id and c.assignment_id is null;
update eps.feedback_preferences p set assignment_id=s.source_assignment_id from eps.version_slides s where s.id=p.slide_id and p.assignment_id is null;
update eps.feedback_comments c set review_link_id=g.review_link_id from eps.guest_sessions g where g.id=c.guest_session_id and c.review_link_id is null;
update eps.feedback_preferences p set review_link_id=g.review_link_id from eps.guest_sessions g where g.id=p.guest_session_id and p.review_link_id is null;
-- Every feedback row knows its person, link and reviewer, whichever path wrote it (the older version-based operations
-- included), so the team's person view and private links see it.
create function eps.feedback_person_stamp()returns trigger language plpgsql security invoker set search_path=''as $$
declare session eps.guest_sessions;begin
 if new.assignment_id is null then select s.source_assignment_id into new.assignment_id from eps.version_slides s where s.id=new.slide_id;end if;
 if new.guest_session_id is not null and(new.review_link_id is null or new.reviewer_digest is null) then
  select * into session from eps.guest_sessions where id=new.guest_session_id;
  new.review_link_id:=coalesce(new.review_link_id,session.review_link_id);new.reviewer_digest:=coalesce(new.reviewer_digest,session.reviewer_digest);
 end if;
 return new;
end$$;
revoke all on function eps.feedback_person_stamp() from public,anon,authenticated,service_role;
create trigger feedback_comment_person_stamp before insert on eps.feedback_comments for each row execute function eps.feedback_person_stamp();
create trigger feedback_preference_person_stamp before insert or update of version_id,slide_id,guest_session_id on eps.feedback_preferences for each row execute function eps.feedback_person_stamp();

-- Staff picks: internal reactions, never shown to guests.
create table eps.staff_picks(
 id uuid primary key default gen_random_uuid(),series_id uuid not null references eps.presentation_series(id),assignment_id uuid not null,
 principal_id uuid not null,value text not null check(value in('like','dislike')),author_name_snapshot text not null check(length(btrim(author_name_snapshot))between 1 and 200),
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),created_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp(),
 unique(series_id,assignment_id,principal_id)
);
-- Availability: one status per person per lane, asked by guests, answered by the team.
create table eps.availability_requests(
 id uuid primary key default gen_random_uuid(),series_id uuid not null references eps.presentation_series(id),assignment_id uuid not null,
 status text not null default 'requested' check(status in('requested','available','not_available','checking')),
 staff_note text check(staff_note is null or length(staff_note)<=1000),
 requested_at timestamptz not null default clock_timestamp(),request_count integer not null default 1 check(request_count between 1 and 1000000),
 last_review_link_id uuid references eps.review_links(id),last_guest_session_id uuid references eps.guest_sessions(id),last_version_id uuid references eps.presentation_versions(id),
 answered_by uuid,answered_by_name text check(answered_by_name is null or length(btrim(answered_by_name))between 1 and 200),answered_at timestamptz,
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),updated_at timestamptz not null default clock_timestamp(),
 unique(series_id,assignment_id),check((status='requested')=(answered_at is null))
);
alter table eps.staff_picks enable row level security;alter table eps.staff_picks force row level security;
alter table eps.availability_requests enable row level security;alter table eps.availability_requests force row level security;
revoke all on eps.staff_picks,eps.availability_requests from public,anon,authenticated,service_role;
grant select,insert,update,delete on eps.staff_picks to eps_review_owner;
grant select,insert,update on eps.availability_requests to eps_review_owner,eps_guest_owner;
create policy m43_staff_picks_internal on eps.staff_picks for all to eps_review_owner using(eps.review_link_scope(series_id))with check(eps.review_link_scope(series_id,true) and principal_id=auth.uid());
create policy m43_availability_internal on eps.availability_requests for all to eps_review_owner using(eps.review_link_scope(series_id))with check(eps.review_link_scope(series_id,true));
create policy m43_availability_gateway on eps.availability_requests for all to eps_guest_owner using(true)with check(true);

-- Guests see guest reactions only (staff preferences written before this release stay internal).
do $m43_guest_prefs$declare item record;source text;found_count integer;begin
 for item in select * from(values
  ('eps.feedback_page(uuid,boolean,jsonb)','union all select f.id::text||'':p'',f.slide_id from eps.feedback_preferences f where f.version_id=p_version','union all select f.id::text||'':p'',f.slide_id from eps.feedback_preferences f where f.version_id=p_version and(not p_external or f.guest_session_id is not null)',1),
  ('eps.feedback_page(uuid,boolean,jsonb)','from eps.feedback_preferences f where f.version_id=p_version and f.id::text||'':p''=any(keys)','from eps.feedback_preferences f where f.version_id=p_version and f.id::text||'':p''=any(keys)and(not p_external or f.guest_session_id is not null)',1),
  ('eps.feedback_summary(uuid,boolean)','from eps.feedback_preferences p join slides s on s.id=p.slide_id and s.kind=''candidate''where p.version_id=p_version group by p.slide_id','from eps.feedback_preferences p join slides s on s.id=p.slide_id and s.kind=''candidate''where p.version_id=p_version and(not p_external or p.guest_session_id is not null)group by p.slide_id',1)
 )v(signature,needle,patch,expected)loop
  source:=replace(pg_get_functiondef(item.signature::regprocedure),chr(13),'');
  found_count:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found_count<>item.expected then raise exception 'M43_ANCHOR_REQUIRED:% (%)',item.signature,found_count;end if;
  execute replace(source,item.needle,item.patch);
 end loop;
end$m43_guest_prefs$;

-- Readback.
do $m43_check$begin
 if not exists(select 1 from pg_constraint where conname='presentation_versions_live_shape')
 or position('kind=''rendered''' in pg_get_functiondef('public.eps_list_versions(uuid,jsonb)'::regprocedure))=0
 or position('kind=''rendered''' in pg_get_functiondef('public.eps_get_version(uuid)'::regprocedure))=0
 or position('person_key' in pg_get_functiondef('eps.guest_version_dto(eps.presentation_versions,eps.review_links)'::regprocedure))=0
 or position('guest_session_id is not null' in pg_get_functiondef('eps.feedback_summary(uuid,boolean)'::regprocedure))=0
 or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.live_capture(uuid,uuid)'::regprocedure)<>'eps_review_owner'
 or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.guest_version_dto(eps.presentation_versions,eps.review_links)'::regprocedure)<>'eps_guest_owner'
 then raise exception 'M43_READBACK_FAILED';end if;
end$m43_check$;
