-- m65: exports that finish, and a record of every export attempt (cycle 14, Breadfast test 2026-12-07).
-- An MCP `export` of the Breadfast Shortlist (130 people) timed out and left no trace. Live, rolled-back measurements
-- (tracking/handoffs/2026-12-07-cycle14-export.md): eps_get_workspace_review took 4.9-8.8 s for the 130-person lane and
-- eps_generate_version 5.7-13 s (authenticated statement_timeout is 8 s), because
--  * eps.review_snapshot_data built the review row by row: one lookup per assignment, per project candidate, per shared
--    profile, per video and per frame, each through RLS, quadratic array caches and jsonb appends, and every person's
--    facts fingerprint twice;
--  * eps.profile_slide_facts computes each person's whole effective profile (~1 s for 130 people; unchanged here);
--  * eps_generate_version locked every source row and captured the review again before its m46 reuse check, so even
--    asking again for content that was already rendered paid the full price;
--  * a timed-out generation rolls back completely, so nothing recorded that it was tried.
-- This migration:
--  1. replaces eps.review_snapshot_data with one set-based statement whose output is identical (proved on live with a
--     rolled-back old/new comparison over 14 series, byte-for-byte equal JSON);
--  2. (eps.profile_slide_facts is left as it is: computing the effective profile once measured no faster on live);
--  3. adds an opt-in early m46 reuse check in eps_generate_version, before the source locks and the review capture:
--     only a caller that has just reviewed (reuse_checked_review=true: the export packaging step) gets a ready or
--     rendering version of exactly its reviewed content back at once, when the workspace row and draft still match.
--     Facts, review status and media availability do not bump the draft, so every other caller keeps the full
--     locks + review + INPUT_CHANGED path; the late m46 check stays as before;
--  4. adds an index for that lookup (series_id, input_fingerprint);
--  5. adds eps.export_attempts and three RPCs: each export call records its attempt in its own short call before
--     packaging and updates it after (stage, per-stage milliseconds, error code and detail, version, job), so a
--     rolled-back generation still leaves the row. Readable by anyone who can read the workspace's presentations;
--  6. rewrites the eps_review_owner insert check of eps.presentation_video_transcripts to find the video's slide in the
--     version's frozen snapshot instead of scanning eps.version_slides row by row through RLS per transcript (quadratic);
--  7. gives the three export RPCs a function-level statement_timeout (PostgREST applies it per call): generation 50 s,
--     review and fit request 25 s. Even after 1-6 a 130-person generation measured 13.6 s under load (the per-row
--     presentation_scope checks of RLS dominate), so the 8 s role default cannot hold it.
-- Additive: one function body replaced in place and one patched by an exact-once needle (each pinned by md5); owner
-- and ACL kept and re-checked; one policy check rewritten (guarded); three function settings; one new table, four
-- indexes and four new functions. Requires m62. A second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m65_target$begin
 if current_user<>'postgres'then raise exception'M65_TARGET_REQUIRED';end if;
 if(select position('candidate_appearance' in prosrc)from pg_proc where oid='eps.claim_job_outbox(integer)'::regprocedure)=0 then raise exception'M65_REQUIRES_M62';end if;
 if to_regclass('eps.export_attempts')is not null then raise exception'M65_ALREADY_APPLIED';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.review_snapshot_data(uuid,uuid,text)'::regprocedure)<>'875b756e301fc0016ac608802d0b9095'then raise exception'M65_TARGET_CHANGED:review_snapshot_data';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='public.eps_generate_version(uuid,jsonb,text)'::regprocedure)<>'75054de974f7620fd6d95a8e026514e9'then raise exception'M65_TARGET_CHANGED:eps_generate_version';end if;
end$m65_target$;

create temp table m65_acl on commit drop as select oid,proowner,proacl::text acl from pg_proc
 where oid in('eps.review_snapshot_data(uuid,uuid,text)'::regprocedure,'public.eps_generate_version(uuid,jsonb,text)'::regprocedure);

-- 1. The review capture, set-based.
create or replace function eps.review_snapshot_data(p_workspace uuid, p_series_id uuid, p_output text default null::text) returns jsonb language plpgsql stable set search_path to '' as $function$
-- m65: one set-based pass (same output as the m07..m61 row-by-row body). Every row is still read under the invoker's
-- RLS and the STABLE snapshot; each candidate's fingerprint and slide facts are computed once.
declare workspace eps.workspaces;series eps.presentation_series;project public.projects;client public.clients;logo eps.media_assets;
 cover jsonb;slides jsonb;issues jsonb:='[]';inputs jsonb;candidate_count integer;pending_count integer;fingerprint text;unreviewed uuid[];presentation jsonb;blank_fields jsonb;
 role_inputs jsonb;slot_inputs jsonb;categorized boolean;slot_issues jsonb;failure text;
begin
 select * into workspace from eps.workspaces where id=p_workspace;
 select * into series from eps.presentation_series where id=p_series_id and workspace_id=p_workspace and not archived;
 if not found then perform eps.fail('RESOURCE_NOT_FOUND','Selected presentation series not found.',404);end if;
 if p_output is not null and p_output<>series.output_type then perform eps.fail('INVALID_RELATIONSHIP','Series output does not match review.',422);end if;
 if not exists(select 1 from eps.presentation_templates where key=series.template_key and version=series.template_version and content_sha256=series.template_content_sha256 and font_key=series.font_key and registered)then perform eps.fail('TEMPLATE_UNAVAILABLE','The exact series template is unavailable.',503);end if;
 select * into project from public.projects where id=workspace.project_id;
 if project.client_id is not null then select * into client from public.clients where id=project.client_id;if not found then perform eps.fail('RESOURCE_NOT_FOUND','Shared client is unavailable.',404);end if;end if;
 if workspace.logo_asset_id is not null then select * into logo from eps.media_assets where id=workspace.logo_asset_id;
  if not found or logo.status<>'ready'then issues:=issues||jsonb_build_array(eps.review_issue('LOGO_UNAVAILABLE','blocking',workspace.logo_asset_id,null,'The selected logo is unavailable.','Choose an available logo or remove it.'));end if;end if;
 if workspace.agency_logo_asset_id is not null and series.template_version in('1.4.2','1.4.3','1.4.4','1.4.5')and not exists(select 1 from eps.media_assets a where a.id=workspace.agency_logo_asset_id and a.status='ready')then
  issues:=issues||jsonb_build_array(eps.review_issue('LOGO_UNAVAILABLE','blocking',workspace.agency_logo_asset_id,null,'The selected agency logo is unavailable.','Choose an available agency logo or remove it.'));end if;
 cover:=jsonb_build_object('project_name',project.name,'client_name',client.name,'title',series.title,'output_type',series.output_type,'logo_asset_id',workspace.logo_asset_id,'logo_placement',workspace.logo_placement)
  ||case when workspace.agency_logo_asset_id is not null and series.template_version in('1.4.2','1.4.3','1.4.4','1.4.5')and not eps.previous_client()then jsonb_build_object('agency_logo_asset_id',workspace.agency_logo_asset_id)else'{}'::jsonb end;
 blank_fields:=eps.review_fields('{}',null,null);
 categorized:=series.template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3','1.4.4','1.4.5');
 with r as materialized(
  select r.id,r.name,r.headcount,r.category,r.requirements,r.clarifications,r.sort_order,row_number()over(order by r.sort_order,r.id)rk
  from eps.roles r where r.workspace_id=p_workspace and r.archived_at is null
 ),s as materialized(
  select s.id,s.role_id,s.label,s.provisional,s.sort_order,r.name role_name,r.category,r.requirements,row_number()over(order by r.rk,s.sort_order,s.id)sk
  from eps.slots s join r on r.id=s.role_id where s.workspace_id=p_workspace and s.archived_at is null and not s.hidden
 ),a as materialized(
  select a.id,a.workspace_candidate_id,a.position,a.shortlist_included,a.sort_order,a.row_version,a.presentation_notes,a.slide_wording,s.sk,
   row_number()over(partition by s.sk order by a.sort_order,a.id)ak
  from eps.assignments a join s on s.id=a.slot_id
  where a.workspace_id=p_workspace and a.archived_at is null and(series.output_type='shortlist'or a.shortlist_included and(series.output_type='selection'or a.position in('main','backup')))
 ),pa as materialized(
  -- Each assignment's project candidate, read by id (one RLS check per assignment, as before).
  select a.*,row_number()over(order by a.sk,a.ak)gk,p.id pool_id,p.candidate_id,p.availability,p.selected_candidate_media_id,p.selected_frame_asset_ids,p.row_version pool_row_version,
   p.fresh_material_required,p.media_confirmed
  from a left join lateral(select p.* from eps.workspace_candidates p where p.id=a.workspace_candidate_id and p.workspace_id=p_workspace and p.archived_at is null)p on true
 ),c as materialized(
  -- Each shared profile once: its facts fingerprint and slide facts are computed a single time.
  select c.id,c.row_version,c.archived_at,c.merged_into_candidate_id,c.facts,c.field_sources,c.reviewed_facts_fingerprint,
   eps.cast_fingerprint(c.facts,c.field_sources)facts_fingerprint,eps.profile_slide_facts(c.id,c.facts)-'age_or_range' slide_facts
  from(select distinct candidate_id from pa where candidate_id is not null)k join lateral(select c.* from eps.candidates c where c.id=k.candidate_id)c on true
 ),m as materialized(
  select m.id,m.candidate_id,m.source_asset_id,case when m.original_transcript is not null then encode(sha256(convert_to(m.original_transcript,'UTF8')),'hex')else null end transcript_sha256
  from(select distinct selected_candidate_media_id media_id,candidate_id from pa where selected_candidate_media_id is not null)k
   join lateral(select m.* from eps.candidate_media m where m.id=k.media_id and m.candidate_id=k.candidate_id)m on true
 ),v as materialized(
  select v.id,v.status,v.sha256 from(select distinct source_asset_id from m)k join lateral(select v.* from eps.media_assets v where v.id=k.source_asset_id)v on true
 ),f as materialized(
  -- Frames per (project candidate, introduction), in selection order; a frame is usable only if it is a ready frame of that video.
  select k.pool_id,e.ord,e.frame_id,x.id asset_id,x.source_asset_id,x.source_timestamp_ms,x.width,x.height,x.sha256
  from(select distinct pool_id,candidate_id,selected_candidate_media_id,selected_frame_asset_ids from pa where pool_id is not null)k
   left join m on m.id=k.selected_candidate_media_id and m.candidate_id=k.candidate_id
   cross join lateral unnest(k.selected_frame_asset_ids)with ordinality e(frame_id,ord)
   left join lateral(select x.* from eps.media_assets x where x.id=e.frame_id and x.status='ready'and x.purpose='candidate_frame'and x.source_asset_id=m.source_asset_id and x.sha256 is not null
    and x.width>0 and x.height>0 and x.source_timestamp_ms>=0 and exists(select 1 from eps.candidate_media_frames link where link.candidate_media_id=m.id and link.asset_id=x.id))x on true
 ),fa as materialized(
  select f.pool_id,
   coalesce(jsonb_agg(jsonb_build_object('asset_id',f.asset_id,'source_asset_id',f.source_asset_id,'timestamp_ms',f.source_timestamp_ms,'width',f.width,'height',f.height,'sha256',f.sha256)order by f.ord)filter(where f.asset_id is not null),'[]'::jsonb)frames,
   jsonb_agg(case when f.asset_id is null then jsonb_build_object('asset_id',f.frame_id,'available',false)
    else jsonb_build_object('asset_id',f.asset_id,'sha256',f.sha256,'timestamp_ms',f.source_timestamp_ms,'width',f.width,'height',f.height)end order by f.ord)frame_input,
   coalesce(jsonb_agg(eps.review_issue('FRAME_UNAVAILABLE','blocking',f.frame_id,null,'A selected source frame is unavailable.','Choose an available frame or clear the selection.')order by f.ord)filter(where f.asset_id is null),'[]'::jsonb)frame_issues
  from f group by f.pool_id
 ),d as materialized(
  select pa.*,c.id cid,c.row_version candidate_row_version,c.archived_at candidate_archived_at,c.merged_into_candidate_id,c.facts_fingerprint,
   c.reviewed_facts_fingerprint is not null and c.reviewed_facts_fingerprint=c.facts_fingerprint reviewed,
   eps.review_fields(c.slide_facts,pa.availability,pa.presentation_notes)source_fields,
   m.id media_id,m.source_asset_id media_source_id,m.transcript_sha256,v.id video_id,v.status video_status,v.sha256 video_sha256,
   coalesce(fa.frames,'[]'::jsonb)frames,coalesce(fa.frame_input,'[]'::jsonb)frame_input,coalesce(fa.frame_issues,'[]'::jsonb)frame_issues
  from pa left join c on c.id=pa.candidate_id left join m on m.id=pa.selected_candidate_media_id and m.candidate_id=pa.candidate_id left join v on v.id=m.source_asset_id
   left join fa on fa.pool_id=pa.pool_id
 ),i as materialized(
  select d.*,s.id slot_id,s.role_id,s.role_name,s.label slot_label,s.requirements,s.provisional,s.category,d.source_fields||jsonb_strip_nulls(d.slide_wording-'age_or_range')fields
  from d join s on s.sk=d.sk
 ),items as materialized(
  select i.sk,i.ak,i.gk,i.cid,i.reviewed,i.position,
   jsonb_build_object('kind','candidate','role_id',i.role_id,'role_name',i.role_name,'slot_id',i.slot_id,'slot_label',i.slot_label,'assignment_id',i.id,'workspace_candidate_id',i.pool_id,'candidate_id',i.cid,
    'candidate_media_id',i.media_id,'assignment_row_version',i.row_version,'workspace_candidate_row_version',i.pool_row_version,'candidate_row_version',i.candidate_row_version,'position',i.position,
    'review_status',case when i.reviewed then'reviewed'else'unreviewed'end,'fields',i.fields,'source_fields',i.source_fields,'frames',i.frames,'video_asset_id',case when i.video_status='ready'then i.video_id else null end,
    'requirements',i.requirements,'provisional',i.provisional)||case when categorized then jsonb_build_object('role_category',i.category)else'{}'::jsonb end slide,
   jsonb_build_object('assignment_id',i.id,'slot_id',i.slot_id,'pool_id',i.pool_id,'position',i.position,'shortlist_included',i.shortlist_included,'sort_order',i.sort_order,'fields',i.fields,'source_fields',i.source_fields,
    'facts_fingerprint',i.facts_fingerprint,'reviewed',i.reviewed,'candidate_archived',i.candidate_archived_at is not null,'merged_into',i.merged_into_candidate_id,'media_id',i.media_id,'media_source_id',i.media_source_id,
    'video_sha256',i.video_sha256,'video_status',i.video_status,'transcript_sha256',i.transcript_sha256,'frames',i.frame_input,'fresh_material_required',i.fresh_material_required,'media_confirmed',i.media_confirmed) input,
   case when i.reviewed then'[]'::jsonb else jsonb_build_array(eps.review_issue('UNREVIEWED_PROFILE','warning',i.cid,null,'Supplied profile facts are unreviewed.','Review the supplied facts if needed.'))end
   ||case when i.candidate_archived_at is not null or i.merged_into_candidate_id is not null then jsonb_build_array(eps.review_issue('PROFILE_ARCHIVED','warning',i.cid,null,'This assignment uses a retained archived profile.','Inspect the current project choice.'))else'[]'::jsonb end
   ||case when i.selected_candidate_media_id is not null and i.media_id is null then jsonb_build_array(eps.review_issue('MEDIA_UNAVAILABLE','blocking',i.pool_id,null,'Selected introduction no longer matches this profile.','Choose an available introduction.'))
     when i.media_id is not null and(i.video_id is null or i.video_status<>'ready')then jsonb_build_array(eps.review_issue('MEDIA_UNAVAILABLE','blocking',i.pool_id,null,'Selected original video is unavailable.','Choose an available introduction.'))else'[]'::jsonb end
   ||i.frame_issues
   ||case when jsonb_array_length(i.frames)<3 then jsonb_build_array(eps.review_issue('FEWER_FRAMES','warning',i.id,null,'Fewer than three source frames are selected.','Continue with the available frames or select more.'))else'[]'::jsonb end
   ||case when i.media_id is null then jsonb_build_array(eps.review_issue('NO_INTRODUCTION','warning',i.id,null,'No introduction is selected.','Continue without a video or select one.'))else'[]'::jsonb end
   ||coalesce((select jsonb_agg(eps.review_issue('MISSING_FIELD','warning',i.id,e.key,'This field is not provided.','Keep Not provided or enter supplied information.')order by e.ord)
     from jsonb_each_text(i.fields)with ordinality e(key,value,ord)where e.value='Not provided'),'[]'::jsonb) item_issues
  from i
 ),slot_state as materialized(
  select s.sk,s.id,s.role_id,s.role_name,s.label,s.requirements,s.provisional,s.category,count(items.sk)assigned,coalesce(bool_or(items.position='main'),false)has_main
  from s left join items on items.sk=s.sk group by s.sk,s.id,s.role_id,s.role_name,s.label,s.requirements,s.provisional,s.category
 )
 select
  (select coalesce(jsonb_agg(x.slide order by x.sk,x.ak),'[]'::jsonb)from(
    select items.sk,items.ak,items.slide from items
    union all
    select ss.sk,0,jsonb_build_object('kind','pending','role_id',ss.role_id,'role_name',ss.role_name,'slot_id',ss.id,'slot_label',ss.label,'assignment_id',null,'workspace_candidate_id',null,'candidate_id',null,'candidate_media_id',null,
     'assignment_row_version',null,'workspace_candidate_row_version',null,'candidate_row_version',null,'position',null,'review_status',null,'fields',blank_fields,'source_fields',blank_fields,'frames','[]'::jsonb,'video_asset_id',null,
     'requirements',ss.requirements,'provisional',ss.provisional)||case when categorized then jsonb_build_object('role_category',ss.category)else'{}'::jsonb end
    from slot_state ss where ss.assigned=0)x),
  (select coalesce(jsonb_agg(x.issue order by x.sk,x.phase,x.ak,x.ord),'[]'::jsonb)from(
    select ss.sk,0 phase,0::bigint ak,0::bigint ord,eps.review_issue('ROLE_NEEDS_CLARIFICATION','warning',ss.role_id,'headcount','This role has an unconfirmed headcount.','Confirm the supplied headcount when available.')issue from slot_state ss where ss.provisional
    union all
    select items.sk,1,items.ak,e.ord,e.issue from items cross join lateral jsonb_array_elements(items.item_issues)with ordinality e(issue,ord)
    union all
    select ss.sk,2,0,0,case when ss.assigned=0 then eps.review_issue('OPEN_SLOT','warning',ss.id,null,'This output slot is Pending.','Continue with Pending or add an assignment.')
     else eps.review_issue('NO_MAIN','warning',ss.id,null,'This output slot has no Main choice.','A Main is optional.')end from slot_state ss where ss.assigned=0 or not ss.has_main)x),
  (select coalesce(jsonb_agg(items.input order by items.gk),'[]'::jsonb)from items),
  (select count(*)from items),
  (select count(*)from slot_state where assigned=0),
  (select coalesce(array_agg(k.cid order by k.first_seen),'{}'::uuid[])from(select items.cid,min(items.gk)first_seen from items where not items.reviewed group by items.cid)k),
  (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'headcount',r.headcount,'category',r.category,'requirements',r.requirements,'clarifications',r.clarifications,'sort_order',r.sort_order)order by r.sort_order,r.id),'[]'::jsonb)from r),
  (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'role_id',s.role_id,'label',s.label,'provisional',s.provisional,'sort_order',s.sort_order)order by s.sk),'[]'::jsonb)from s),
  (select case when pa.pool_id is null then'An assigned project candidate is unavailable.'else'An assigned shared profile is unavailable.'end
    from pa left join c on c.id=pa.candidate_id where pa.pool_id is null or c.id is null order by pa.gk limit 1)
 into slides,slot_issues,inputs,candidate_count,pending_count,unreviewed,role_inputs,slot_inputs,failure;
 if failure is not null then perform eps.fail('ASSIGNMENT_STATE_INVALID',failure,409);end if;
 issues:=issues||slot_issues;
 if jsonb_array_length(slides)=0 then pending_count:=1;slides:=jsonb_build_array(jsonb_build_object('kind','pending','role_id',null,'role_name','Requirements pending','slot_id',null,'slot_label','Pending','assignment_id',null,'workspace_candidate_id',null,'candidate_id',null,'candidate_media_id',null,'assignment_row_version',null,'workspace_candidate_row_version',null,'candidate_row_version',null,'position',null,'review_status',null,'fields',blank_fields,'source_fields',blank_fields,'frames','[]'::jsonb,'video_asset_id',null,'requirements',jsonb_build_object('age_range',null,'gender_requirement',null,'appearance_performance',null,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills','[]'::jsonb,'scene_references','[]'::jsonb,'shoot_dates','[]'::jsonb,'location',null,'availability_requirements',null,'other_instructions',null),'provisional',true)
  ||case when categorized then jsonb_build_object('role_category',null)else'{}'::jsonb end);issues:=issues||jsonb_build_array(eps.review_issue('NO_REQUIREMENTS','warning',null,null,'Workspace requirements are Pending.','Continue with Pending or enter supplied roles.'));end if;
 if candidate_count+pending_count+1>1000 or octet_length(slides::text)>8388608 then perform eps.fail('REVIEW_TOO_LARGE','The exact review exceeds the technical snapshot budget.',503);end if;
 if series.template_version in('1.4.0','1.4.1','1.4.2','1.4.3','1.4.4','1.4.5')then
  presentation:=eps.review_presentation_1_4(p_workspace,series,slides);issues:=issues||(presentation->'issues');presentation:=presentation-'issues';
 elsif series.template_version in('1.1.0','1.2.0','1.3.0')then issues:=issues||eps.review_legacy_portrait_issues(p_workspace,slides);
 end if;
 fingerprint:=encode(sha256(convert_to(case when presentation is null then'{}'::jsonb else jsonb_build_object('presentation',presentation)end||jsonb_build_object('schema_version','eps.review-input.pg-jsonb.v1','series_id',series.id,'audience_snapshot',series.audience_snapshot,'template',eps.review_template_dto(series),'cover',cover,'logo',case when workspace.logo_asset_id is null then null else jsonb_build_object('id',workspace.logo_asset_id,'sha256',logo.sha256,'width',logo.width,'height',logo.height,'status',logo.status)end,'roles',role_inputs,'slots',slot_inputs,'assignments',inputs,'general_requirements',(select normalized_instructions from eps.specs where workspace_id=p_workspace))::text,'UTF8')),'hex');
 return jsonb_build_object('workspace_id',p_workspace,'series_id',series.id,'input_fingerprint',fingerprint,'draft_revision',workspace.draft_revision,'output_type',series.output_type,'candidate_slide_count',candidate_count,'pending_slide_count',pending_count,'issues',issues,'can_generate',not exists(select 1 from jsonb_array_elements(issues)v where v->>'severity'='blocking'),'unreviewed_candidate_ids',to_jsonb(unreviewed),'template',eps.review_template_dto(series),'cover',cover,'slides',slides)||case when presentation is null then'{}'::jsonb else jsonb_build_object('presentation',presentation)end;
end$function$;

-- 3. Generation: reuse captured content before locking sources and capturing the review again — opt-in only.
-- Library facts, review status, media/frame availability and logo status do not bump the draft revision, so only a
-- caller that has just computed the review itself (the Download/export packaging step) may ask for the early path by
-- sending reuse_checked_review=true. Every other caller (generate_version over HTTP or MCP) keeps the full source
-- locks + review + INPUT_CHANGED path exactly as before.
do $m65_generate$declare source text;item record;found_count integer;begin
 source:=replace(pg_get_functiondef('public.eps_generate_version(uuid,jsonb,text)'::regprocedure),chr(13),'');
 for item in select * from(values
  -- The new optional input key (boolean; anything else is refused like other invalid input).
  ($n$ perform eps.review_body(p_input,array['expected_workspace_row_version','expected_draft_revision','expected_input_fingerprint','generation_note'],array['expected_workspace_row_version','expected_draft_revision','expected_input_fingerprint']);$n$,
   $p$ perform eps.review_body(p_input,array['expected_workspace_row_version','expected_draft_revision','expected_input_fingerprint','generation_note','reuse_checked_review'],array['expected_workspace_row_version','expected_draft_revision','expected_input_fingerprint']);
 if p_input?'reuse_checked_review'and jsonb_typeof(p_input->'reuse_checked_review')is distinct from'boolean'then perform eps.fail('VALIDATION_FAILED','reuse_checked_review is true or false.',400);end if;$p$),
  ($n$ perform eps.presentation_lock_sources(series.workspace_id,series.template_key,series.template_version);$n$,
   $p$ -- m65: reuse captured content early, only when the caller has just reviewed (reuse_checked_review=true), the workspace row
 -- and draft are the ones it reviewed, and a version of exactly that content (same fingerprint, template and renderer) is
 -- ready or still rendering. No source locks or review capture needed.
 if p_input->'reuse_checked_review'='true'::jsonb then
  select * into workspace from eps.workspaces where id=series.workspace_id;
  if workspace.row_version=expected_workspace and workspace.draft_revision=expected_draft then
   select v.* into existing from eps.presentation_versions v where v.series_id=series.id and v.kind='rendered'and v.status in('queued','rendering','ready')
    and v.input_fingerprint=p_input->>'expected_input_fingerprint'and v.snapshot#>>'{template,version}'=series.template_version and v.snapshot#>>'{template,content_sha256}'=series.template_content_sha256
    and v.snapshot#>>'{render_configuration,renderer_version}'=configuration.renderer_version
    and(v.status='ready'or exists(select 1 from eps.jobs j where j.id=v.generation_job_id and j.status in('queued','running','waiting_for_input')
     and coalesce(j.heartbeat_at,j.updated_at)>clock_timestamp()-interval'15minutes'))
    order by v.version_number desc limit 1;
   if existing.id is not null then
    return eps.presentation_remember(p_idempotency_key,payload,jsonb_build_object('job_id',existing.generation_job_id,'resource_id',existing.id,'status','queued','poll_url','/api/v1/jobs/'||existing.generation_job_id::text),existing.id);
   end if;
  end if;
 end if;
 perform eps.presentation_lock_sources(series.workspace_id,series.template_key,series.template_version);$p$)
 )v(needle,patch)loop
  found_count:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found_count<>1 then raise exception'M65_ANCHOR_REQUIRED:generate % (%)',left(item.needle,50),found_count;end if;
  source:=replace(source,item.needle,item.patch);
 end loop;
 execute source;
end$m65_generate$;

-- 4. The reuse lookup by content.
create index if not exists presentation_versions_series_fingerprint on eps.presentation_versions(series_id,input_fingerprint);

do $m65_check_replaced$begin
 if(select count(*)from pg_proc p join pg_temp.m65_acl a on a.oid=p.oid and a.proowner=p.proowner and a.acl=p.proacl::text)<>2 then raise exception'M65_ACL_CHANGED';end if;
 if position('m65: one set-based pass' in(select prosrc from pg_proc where oid='eps.review_snapshot_data(uuid,uuid,text)'::regprocedure))=0
  or position('m65: reuse captured content early' in(select prosrc from pg_proc where oid='public.eps_generate_version(uuid,jsonb,text)'::regprocedure))=0
  or position($c$if p_input->'reuse_checked_review'='true'::jsonb then$c$ in(select prosrc from pg_proc where oid='public.eps_generate_version(uuid,jsonb,text)'::regprocedure))=0
  or position($c$'generation_note','reuse_checked_review']$c$ in(select prosrc from pg_proc where oid='public.eps_generate_version(uuid,jsonb,text)'::regprocedure))=0
  or position('m46: reuse captured content' in(select prosrc from pg_proc where oid='public.eps_generate_version(uuid,jsonb,text)'::regprocedure))=0
 then raise exception'M65_NOT_APPLIED';end if;
end$m65_check_replaced$;

-- 6. Transcript capture check without a quadratic scan: the insert check looked for each video's slide in
-- eps.version_slides, one RLS-checked slide row at a time, for every captured transcript (130 people: ~8,500 RLS checks,
-- 6.8 s). It now looks in the version's own frozen snapshot, which holds exactly the same slides (eps_generate_version
-- inserts version_slides from that same array, and both are immutable). Every other condition is unchanged.
do $m65_policy$begin
 if(select replace(with_check,chr(13),'')from pg_policies where schemaname='eps'and tablename='presentation_video_transcripts'and policyname='presentation_video_transcript_capture')
  not like'%FROM eps.version_slides d%'then raise exception'M65_TARGET_CHANGED:transcript_capture_policy';end if;
end$m65_policy$;
alter policy presentation_video_transcript_capture on eps.presentation_video_transcripts with check(
 version_id::text=current_setting('eps.presentation.transcript_capture_version',true)
 and exists(select 1 from eps.presentation_versions v
  join eps.presentation_version_assets p on p.version_id=v.id and p.asset_id=presentation_video_transcripts.video_asset_id and p.asset_kind='candidate_video'
  join eps.candidate_media m on m.id=presentation_video_transcripts.candidate_media_id and m.source_asset_id=p.asset_id
  where v.id=presentation_video_transcripts.version_id and v.status='queued'and v.generated_by=auth.uid()
   and eps.presentation_scope(v.workspace_id,true)and presentation_video_transcripts.captured_at=v.created_at and presentation_video_transcripts.source_media_row_version=m.row_version
   and exists(select 1 from jsonb_array_elements(v.snapshot->'slides')d(slide)where d.slide->>'kind'='candidate'
    and d.slide->>'candidate_media_id'=m.id::text and d.slide->>'video_asset_id'=p.asset_id::text)
   and((presentation_video_transcripts.status='available'and presentation_video_transcripts.original_text=m.original_transcript and presentation_video_transcripts.languages=m.languages)
    or(presentation_video_transcripts.status='not_provided'and(m.original_transcript is null
     or m.original_transcript!~U&'[^\0009\000A\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]'))))
);

-- 7. Time budgets for the export calls (PostgREST applies a function's statement_timeout to its RPC call; the role
-- default for authenticated is 8 s). Generation of a 130-person lane needs about 10 s under load; reviews about 4 s.
alter function public.eps_generate_version(uuid,jsonb,text)set statement_timeout='50s';
alter function public.eps_get_workspace_review(uuid,uuid,text)set statement_timeout='25s';
alter function public.eps_request_workspace_review_fit(uuid,uuid,jsonb,text)set statement_timeout='25s';
do $m65_check_budgets$begin
 if(select count(*)from pg_proc where oid in('public.eps_generate_version(uuid,jsonb,text)'::regprocedure,'public.eps_get_workspace_review(uuid,uuid,text)'::regprocedure,
   'public.eps_request_workspace_review_fit(uuid,uuid,jsonb,text)'::regprocedure)and'search_path=""'=any(proconfig)and exists(select 1 from unnest(proconfig)c where c like'statement_timeout=%'))<>3
 then raise exception'M65_BUDGET_NOT_SET';end if;
end$m65_check_budgets$;

-- 5. Export attempts: one row per export call, written outside the generation transaction.
create table eps.export_attempts(
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references eps.workspaces(id)on delete cascade,
 series_id uuid not null references eps.presentation_series(id)on delete cascade,
 lane text not null check(char_length(lane)between 1 and 40),
 format text not null check(format in('pdf','pptx','keynote')),
 stage text not null default'started'check(stage in('started','reviewing','measuring','generating','rendering','downloading','finished')),
 status text not null default'running'check(status in('running','ready','blocked','failed','pending')),
 stage_ms jsonb not null default'{}'::jsonb check(jsonb_typeof(stage_ms)='object'and octet_length(stage_ms::text)<=4096),
 error_code text check(error_code~'^[A-Z0-9_]{1,64}$'),
 error_detail text check(char_length(error_detail)<=1000),
 version_id uuid,
 job_id uuid,
 request_id text check(char_length(request_id)between 1 and 200),
 client_type text check(client_type in('mcp','api','browser')),
 actor_id uuid not null,
 started_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 finished_at timestamptz
);
comment on table eps.export_attempts is 'm65: one row per export (download) call: stage reached, per-stage milliseconds, error, resulting version/job. Written in its own short call so a rolled-back generation still leaves the record.';
create index export_attempts_workspace_started on eps.export_attempts(workspace_id,started_at desc);
create index export_attempts_series_started on eps.export_attempts(series_id,started_at desc);
create index export_attempts_actor_started on eps.export_attempts(actor_id,started_at desc);
alter table eps.export_attempts enable row level security;alter table eps.export_attempts force row level security;
revoke all on eps.export_attempts from public,anon,authenticated,service_role;
grant select,insert,update(stage,status,stage_ms,error_code,error_detail,version_id,job_id,updated_at,finished_at)on eps.export_attempts to eps_review_owner;
create policy export_attempts_read on eps.export_attempts for select to eps_review_owner using(eps.presentation_scope(workspace_id));
create policy export_attempts_insert on eps.export_attempts for insert to eps_review_owner with check(actor_id=auth.uid()and eps.presentation_scope(workspace_id));
create policy export_attempts_update on eps.export_attempts for update to eps_review_owner using(actor_id=auth.uid())with check(actor_id=auth.uid());

create function eps.export_attempt_dto(p eps.export_attempts)returns jsonb language sql stable set search_path to''as $$
 select jsonb_build_object('id',p.id,'workspace_id',p.workspace_id,'series_id',p.series_id,'lane',p.lane,'format',p.format,'stage',p.stage,
  -- A call that stopped reporting for 3 minutes ended without saying so (process stopped, connection lost).
  'status',case when p.status='running'and p.updated_at<clock_timestamp()-interval'3 minutes'then'abandoned'else p.status end,
  'started_at',p.started_at,'finished_at',p.finished_at,'duration_ms',case when p.finished_at is null then null else round(extract(epoch from p.finished_at-p.started_at)*1000)::bigint end,
  'stage_ms',p.stage_ms,'error',case when p.error_code is null then null else jsonb_build_object('code',p.error_code,'detail',p.error_detail)end,
  'version_id',p.version_id,'job_id',p.job_id,'request_id',p.request_id,'client_type',p.client_type,'actor_id',p.actor_id)
$$;

create function public.eps_start_export_attempt(p_series_id uuid,p_input jsonb)returns jsonb language plpgsql volatile security definer set search_path to''as $$
declare series eps.presentation_series;item eps.export_attempts;begin
 perform eps.require_capability('workspaces.read');
 if jsonb_typeof(p_input)is distinct from'object'or exists(select 1 from jsonb_object_keys(p_input)k where k<>all(array['format','request_id','client_type']))
  or not coalesce(p_input->>'format'=any(array['pdf','pptx','keynote']),false)
  or p_input?'request_id'and(jsonb_typeof(p_input->'request_id')<>'string'or char_length(p_input->>'request_id')not between 1 and 200)
  or p_input?'client_type'and not coalesce(p_input->>'client_type'=any(array['mcp','api','browser']),false)
 then perform eps.fail('VALIDATION_FAILED','An export attempt needs a format (pdf, pptx or keynote).',400);end if;
 select * into series from eps.presentation_series where id=p_series_id;
 if not found or not eps.presentation_scope(series.workspace_id)then perform eps.fail('RESOURCE_NOT_FOUND','Presentation not found.',404);end if;
 if(select count(*)from eps.export_attempts a where a.actor_id=auth.uid()and a.started_at>clock_timestamp()-interval'10 minutes')>=300
 then perform eps.fail('RATE_LIMITED','Too many exports were started in the last few minutes. Wait a few minutes, then try again.',429);end if;
 insert into eps.export_attempts(workspace_id,series_id,lane,format,request_id,client_type,actor_id)
  values(series.workspace_id,series.id,series.output_type,p_input->>'format',p_input->>'request_id',p_input->>'client_type',auth.uid())returning * into item;
 return eps.export_attempt_dto(item);
end$$;

create function public.eps_update_export_attempt(p_attempt_id uuid,p_input jsonb)returns jsonb language plpgsql volatile security definer set search_path to''as $$
declare item eps.export_attempts;begin
 perform eps.require_capability('workspaces.read');
 if jsonb_typeof(p_input)is distinct from'object'or exists(select 1 from jsonb_object_keys(p_input)k where k<>all(array['stage','status','stage_ms','error_code','error_detail','version_id','job_id']))
  or p_input?'stage'and not coalesce(p_input->>'stage'=any(array['started','reviewing','measuring','generating','rendering','downloading','finished']),false)
  or p_input?'status'and not coalesce(p_input->>'status'=any(array['running','ready','blocked','failed','pending']),false)
  or p_input?'stage_ms'and(jsonb_typeof(p_input->'stage_ms')<>'object'or octet_length((p_input->'stage_ms')::text)>2048
   or exists(select 1 from jsonb_each(p_input->'stage_ms')e where e.key!~'^[a-z_]{1,40}$'or jsonb_typeof(e.value)<>'number'))
  or p_input?'error_code'and p_input->'error_code'<>'null'::jsonb and(p_input->>'error_code')!~'^[A-Z0-9_]{1,64}$'
  or p_input?'error_detail'and p_input->'error_detail'<>'null'::jsonb and jsonb_typeof(p_input->'error_detail')<>'string'
  or p_input?'version_id'and p_input->'version_id'<>'null'::jsonb and(p_input->>'version_id')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or p_input?'job_id'and p_input->'job_id'<>'null'::jsonb and(p_input->>'job_id')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 then perform eps.fail('VALIDATION_FAILED','The export attempt update is not valid.',400);end if;
 select * into item from eps.export_attempts where id=p_attempt_id and actor_id=auth.uid()for update;
 if not found or not eps.presentation_scope(item.workspace_id)then perform eps.fail('RESOURCE_NOT_FOUND','Export attempt not found.',404);end if;
 if item.started_at<clock_timestamp()-interval'1 day'then perform eps.fail('INVALID_TRANSITION','This export attempt is closed.',409);end if;
 update eps.export_attempts set
  stage=coalesce(p_input->>'stage',stage),status=coalesce(p_input->>'status',status),
  stage_ms=case when p_input?'stage_ms'then stage_ms||(p_input->'stage_ms')else stage_ms end,
  error_code=case when p_input?'error_code'then p_input->>'error_code'else error_code end,
  error_detail=case when p_input?'error_detail'then left(p_input->>'error_detail',1000)else error_detail end,
  version_id=case when p_input?'version_id'then(p_input->>'version_id')::uuid else version_id end,
  job_id=case when p_input?'job_id'then(p_input->>'job_id')::uuid else job_id end,
  updated_at=clock_timestamp(),
  finished_at=case when coalesce(p_input->>'status',status)<>'running'then coalesce(finished_at,clock_timestamp())else null end
 where id=item.id returning * into item;
 return eps.export_attempt_dto(item);
end$$;

create function public.eps_list_export_attempts(p_workspace_id uuid,p_options jsonb default'{}'::jsonb)returns jsonb language plpgsql stable security definer set search_path to''as $$
declare series_filter uuid;row_limit integer:=10;begin
 perform eps.require_capability('workspaces.read');
 if jsonb_typeof(p_options)is distinct from'object'or exists(select 1 from jsonb_object_keys(p_options)k where k<>all(array['series_id','limit']))
  or p_options?'series_id'and p_options->'series_id'<>'null'::jsonb and(p_options->>'series_id')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or p_options?'limit'and(jsonb_typeof(p_options->'limit')<>'number'or(p_options->>'limit')!~'^[0-9]{1,2}$'or(p_options->>'limit')::integer not between 1 and 50)
 then perform eps.fail('VALIDATION_FAILED','List export attempts with an optional series_id and a limit from 1 to 50.',400);end if;
 if not eps.presentation_scope(p_workspace_id)then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404);end if;
 series_filter:=nullif(p_options->>'series_id','')::uuid;row_limit:=coalesce((p_options->>'limit')::integer,10);
 return jsonb_build_object('data',coalesce((select jsonb_agg(eps.export_attempt_dto(a)order by a.started_at desc,a.id)from(
  select * from eps.export_attempts a where a.workspace_id=p_workspace_id and(series_filter is null or a.series_id=series_filter)order by a.started_at desc,a.id limit row_limit)a),'[]'::jsonb));
end$$;

grant create on schema eps,public to eps_review_owner;
alter function eps.export_attempt_dto(eps.export_attempts)owner to eps_review_owner;
alter function public.eps_start_export_attempt(uuid,jsonb)owner to eps_review_owner;
alter function public.eps_update_export_attempt(uuid,jsonb)owner to eps_review_owner;
alter function public.eps_list_export_attempts(uuid,jsonb)owner to eps_review_owner;
revoke create on schema eps,public from eps_review_owner;
revoke all on function eps.export_attempt_dto(eps.export_attempts),public.eps_start_export_attempt(uuid,jsonb),public.eps_update_export_attempt(uuid,jsonb),public.eps_list_export_attempts(uuid,jsonb)from public,anon,authenticated,service_role;
grant execute on function public.eps_start_export_attempt(uuid,jsonb),public.eps_update_export_attempt(uuid,jsonb),public.eps_list_export_attempts(uuid,jsonb)to authenticated;

do $m65_check_attempts$begin
 if has_function_privilege('public','public.eps_start_export_attempt(uuid,jsonb)','EXECUTE')or has_function_privilege('anon','public.eps_list_export_attempts(uuid,jsonb)','EXECUTE')
  or not has_function_privilege('authenticated','public.eps_update_export_attempt(uuid,jsonb)','EXECUTE')
  or has_table_privilege('authenticated','eps.export_attempts','SELECT')
  or(select count(*)from pg_proc where oid in('public.eps_start_export_attempt(uuid,jsonb)'::regprocedure,'public.eps_update_export_attempt(uuid,jsonb)'::regprocedure,
   'public.eps_list_export_attempts(uuid,jsonb)'::regprocedure,'eps.export_attempt_dto(eps.export_attempts)'::regprocedure)and pg_get_userbyid(proowner)='eps_review_owner')<>4
 then raise exception'M65_READBACK_FAILED';end if;
end$m65_check_attempts$;
