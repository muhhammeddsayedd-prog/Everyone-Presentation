-- m45 live links and person operations (cycle 12, owner decisions 2026-12-05).
-- Guest gateway eps_guest_person_operation: the live (or held) presentation with person keys, reviewer continuity
-- across reopened sessions, a name check that keeps guests from posing as the team, Like/Dislike, threaded person
-- comments, availability requests and the guest's person feedback page (private links see only their own link's
-- feedback). Staff: the person feedback of a lane across snapshots, staff comments signed with the staff member's
-- name, private picks, availability answers and holding a link on a snapshot. Links: Never (explicitly confirmed)
-- or at most 180 days, feedback private/shared. The older version-based guest feedback operations honour private links.
-- Requires m44. Exact-once seam: replaced bodies are pinned by md5; a second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m45_target$begin
 if to_regprocedure('public.eps_guest_person_operation(text,jsonb,jsonb)') is not null then raise exception 'M45_ALREADY_APPLIED';end if;
 if current_user<>'postgres' then raise exception 'M45_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.live_capture(uuid,uuid)') is null or to_regclass('eps.availability_requests') is null then raise exception 'M45_REQUIRES_M44';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='public.eps_create_review_link(uuid,jsonb,jsonb,text)'::regprocedure)<>'b1c615420e006e742f45d04da331ee49'
 or (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='public.eps_update_review_link(uuid,jsonb,text)'::regprocedure)<>'d188f8a43909b36f6be969a6b5337aac'
 or (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.review_link_dto(eps.review_links)'::regprocedure)<>'e456f848aecc4b770dd1d1bb5b777e60'
 then raise exception 'M45_TARGET_CHANGED';end if;
end$m45_target$;

-- Helpers -------------------------------------------------------------------------------------------------------------
-- The signed-in staff member's name, from the verified token (never from the request body).
create function eps.staff_display_name()returns text language sql stable security invoker set search_path=''as $$
 select left(coalesce(nullif(btrim(auth.jwt()#>>'{user_metadata,full_name}'),''),nullif(btrim(auth.jwt()#>>'{user_metadata,name}'),''),
  nullif(split_part(coalesce(auth.jwt()->>'email',''),'@',1),''),'Everyone team'),200)
$$;
-- Names a guest may not use: the team's names and anything that reads as the production side.
-- Names are compared by a key: NFKC, lower case, letters and digits only (so "Jane.Smith", "jane smith" and look-alike
-- spaces match), and staff names count once anyone on the team has written in the lane.
create function eps.person_name_key(p_name text)returns text language sql immutable security invoker set search_path=''as $$
 select regexp_replace(lower(normalize(coalesce(p_name,''),NFKC)),'[^a-z0-9ء-ي]','','g')
$$;
create function eps.guest_name_reserved(p_series uuid,p_name text)returns boolean language sql stable security invoker set search_path=''as $$
 select eps.person_name_key(p_name) in('production','theproduction','everyone','everyoneteam','everyonefilm','studio','admin','team','castingteam')
  or eps.person_name_key(p_name) like '%production%' or eps.person_name_key(p_name) like 'everyone%'
  or exists(select 1 from eps.feedback_comments c where c.series_id=p_series and c.author_principal_id is not null and eps.person_name_key(c.author_name_snapshot)=eps.person_name_key(p_name))
  or exists(select 1 from eps.staff_picks s where s.series_id=p_series and eps.person_name_key(s.author_name_snapshot)=eps.person_name_key(p_name))
  or exists(select 1 from eps.availability_requests a where a.series_id=p_series and eps.person_name_key(a.answered_by_name)=eps.person_name_key(p_name))
$$;
-- Is this comment visible to guests of this link? (private links: their own link's guests, plus the team's replies to
-- them and the team's comments to every link; shared links: every link of the lane.)
create function eps.guest_comment_visible(p_comment eps.feedback_comments,p_link eps.review_links)returns boolean language sql stable security invoker set search_path=''as $$
 select p_comment.visibility='external' and p_comment.deleted_at is null and p_comment.series_id=p_link.series_id
  and(p_link.feedback_visibility='shared' or p_comment.review_link_id=p_link.id or p_comment.author_principal_id is not null and p_comment.review_link_id is null)
$$;
create function eps.guest_reaction_value(p_value text)returns text language sql immutable security invoker set search_path=''as $$
 select case p_value when 'like' then 'like' when 'preferred' then 'like' when 'dislike' then 'dislike' when 'not_preferred' then 'dislike' else null end
$$;
create function eps.person_comment_dto(p_item eps.feedback_comments,p_link eps.review_links,p_session eps.guest_sessions)returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_build_object('id',p_item.id,'person_key',eps.guest_person_key(p_link.id,p_item.assignment_id),'snapshot_id',p_item.version_id,'parent_comment_id',p_item.parent_comment_id,
  'author_display_name',p_item.author_name_snapshot,'company',p_item.company_snapshot,'from_team',p_item.author_principal_id is not null,
  'own',p_item.guest_session_id=p_session.id or p_item.reviewer_digest is not null and p_item.reviewer_digest=p_session.reviewer_digest and p_item.review_link_id=p_link.id,
  'body',p_item.body,'row_version',p_item.row_version,'created_at',eps.presentation_time(p_item.created_at),'updated_at',eps.presentation_time(p_item.updated_at))
$$;
create function eps.availability_dto(p_item eps.availability_requests)returns jsonb language sql stable security invoker set search_path=''as $$
 select case when p_item.id is null then null else jsonb_build_object('status',p_item.status,'note',p_item.staff_note,'requested_at',eps.presentation_time(p_item.requested_at),'answered_at',eps.presentation_time(p_item.answered_at),'row_version',p_item.row_version)end
$$;
-- What a guest of this link sees about each person in a snapshot: their own reaction, visible Like/Dislike counts,
-- visible comment count and the availability answer.
create function eps.guest_people(p_version uuid,p_link eps.review_links,p_session eps.guest_sessions)returns jsonb language sql stable security invoker set search_path=''as $$
 select coalesce(jsonb_agg(jsonb_build_object('person_key',eps.guest_person_key(p_link.id,s.source_assignment_id),
   'my_reaction',(select eps.guest_reaction_value(f.preference) from eps.feedback_preferences f where f.series_id=p_link.series_id and f.assignment_id=s.source_assignment_id and f.preference in('like','dislike')
     and f.review_link_id=p_link.id and(f.guest_session_id=p_session.id or f.reviewer_digest is not null and f.reviewer_digest=p_session.reviewer_digest) order by f.updated_at desc limit 1),
   'likes',(select count(distinct coalesce(f.reviewer_digest,f.guest_session_id::text)) from eps.feedback_preferences f where f.series_id=p_link.series_id and f.assignment_id=s.source_assignment_id and f.guest_session_id is not null and eps.guest_reaction_value(f.preference)='like' and(p_link.feedback_visibility='shared' or f.review_link_id=p_link.id)),
   'dislikes',(select count(distinct coalesce(f.reviewer_digest,f.guest_session_id::text)) from eps.feedback_preferences f where f.series_id=p_link.series_id and f.assignment_id=s.source_assignment_id and f.guest_session_id is not null and eps.guest_reaction_value(f.preference)='dislike' and(p_link.feedback_visibility='shared' or f.review_link_id=p_link.id)),
   'comment_count',(select count(*) from eps.feedback_comments c where c.assignment_id=s.source_assignment_id and eps.guest_comment_visible(c,p_link)),
   'availability',(select eps.availability_dto(a) from eps.availability_requests a where a.series_id=p_link.series_id and a.assignment_id=s.source_assignment_id))order by s.ordinal),'[]'::jsonb)
 from(select distinct on(source_assignment_id) source_assignment_id,ordinal from eps.version_slides where version_id=p_version and kind='candidate' and source_assignment_id is not null order by source_assignment_id,ordinal)s
$$;
-- Older version-based guest feedback, filtered for private links (comment/preference DTOs carry the guest session).
create function eps.feedback_page_for_link(p_version uuid,p_link eps.review_links,p_options jsonb)returns jsonb language plpgsql stable security invoker set search_path=''as $$
declare page jsonb:=eps.feedback_page(p_version,true,p_options);begin
 if p_link.feedback_visibility='shared' then return page;end if;
 return jsonb_set(jsonb_set(page,'{comments}',coalesce((select jsonb_agg(c) from jsonb_array_elements(page->'comments')c
   where c->>'guest_session_id' is null and exists(select 1 from eps.feedback_comments fc where fc.id=(c->>'id')::uuid and(fc.review_link_id is null or fc.review_link_id=p_link.id))
    or exists(select 1 from eps.guest_sessions g where g.id=(c->>'guest_session_id')::uuid and g.review_link_id=p_link.id)),'[]'::jsonb)),
  '{preferences}',coalesce((select jsonb_agg(f) from jsonb_array_elements(page->'preferences')f
   where exists(select 1 from eps.guest_sessions g where g.id=(f->>'guest_session_id')::uuid and g.review_link_id=p_link.id)),'[]'::jsonb));
end$$;
create function eps.feedback_summary_for_link(p_version uuid,p_link eps.review_links)returns jsonb language sql stable security invoker set search_path=''as $$
 with slides as(select id,ordinal,kind from eps.version_slides where version_id=p_version),
 comments as(select c.slide_id,count(*)n,count(*)filter(where not c.resolved)unresolved from eps.feedback_comments c join slides s on s.id=c.slide_id and s.kind in('candidate','pending')
  where c.version_id=p_version and eps.guest_comment_visible(c,p_link) group by c.slide_id),
 votes as(select p.slide_id,count(*)filter(where p.preference='preferred')preferred,count(*)filter(where p.preference='maybe')maybe,count(*)filter(where p.preference='not_preferred')not_preferred
  from eps.feedback_preferences p join slides s on s.id=p.slide_id and s.kind='candidate' where p.version_id=p_version and p.guest_session_id is not null
   and(p_link.feedback_visibility='shared' or p.review_link_id=p_link.id) group by p.slide_id),
 per_slide as(select s.id,s.ordinal,coalesce(v.preferred,0)preferred,coalesce(v.maybe,0)maybe,coalesce(v.not_preferred,0)not_preferred,coalesce(c.n,0)comment_count,coalesce(c.unresolved,0)unresolved_count
  from slides s left join comments c on c.slide_id=s.id left join votes v on v.slide_id=s.id)
 select jsonb_build_object('version_id',p_version,'per_slide',coalesce(jsonb_agg(jsonb_build_object('version_slide_id',id,'preferred',preferred,'maybe',maybe,'not_preferred',not_preferred,'comment_count',comment_count,'unresolved_count',unresolved_count)order by ordinal),'[]'::jsonb),
  'totals',jsonb_build_object('preferred',coalesce(sum(preferred),0),'maybe',coalesce(sum(maybe),0),'not_preferred',coalesce(sum(not_preferred),0),'comment_count',coalesce(sum(comment_count),0),'unresolved_count',coalesce(sum(unresolved_count),0)))
 from per_slide
$$;
do $m45_owner$declare f text;begin
 execute 'grant create on schema eps to eps_guest_owner';
 foreach f in array array['eps.person_name_key(text)','eps.guest_name_reserved(uuid,text)','eps.guest_comment_visible(eps.feedback_comments,eps.review_links)','eps.guest_reaction_value(text)','eps.person_comment_dto(eps.feedback_comments,eps.review_links,eps.guest_sessions)',
  'eps.availability_dto(eps.availability_requests)','eps.guest_people(uuid,eps.review_links,eps.guest_sessions)','eps.feedback_page_for_link(uuid,eps.review_links,jsonb)','eps.feedback_summary_for_link(uuid,eps.review_links)'] loop
  execute format('alter function %s owner to eps_guest_owner',f);
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f);
  execute format('grant execute on function %s to eps_guest_owner,eps_review_owner',f);
 end loop;
 execute 'revoke create on schema eps from eps_guest_owner';
 execute 'grant create on schema eps to eps_review_owner';
 execute 'alter function eps.staff_display_name() owner to eps_review_owner';
 execute 'revoke create on schema eps from eps_review_owner';
 execute 'revoke all on function eps.staff_display_name() from public,anon,authenticated,service_role';
 execute 'grant execute on function eps.staff_display_name() to eps_review_owner';
end$m45_owner$;
grant select on eps.staff_picks to eps_guest_owner;
create policy m45_staff_picks_gateway_read on eps.staff_picks for select to eps_guest_owner using(true);

-- Older version-based guest feedback honours private links.
do $m45_old_ops$declare source text;item record;found_count integer;begin
 source:=replace(pg_get_functiondef('public.eps_guest_operation(text,jsonb,jsonb)'::regprocedure),chr(13),'');
 for item in select * from(values
  ('return eps.feedback_summary(version.id,true);','return eps.feedback_summary_for_link(version.id,link);'),
  -- A held link serves only its held snapshot, through the older reads too.
  ('  if p_operation=''get_current_version''then select latest_ready_version_id','  if link.held_version_id is not null then version_id:=link.held_version_id;if p_operation=''get_version''and eps.casting_uuid(p_input->''version_id'')is distinct from link.held_version_id then perform eps.fail(''RESOURCE_NOT_FOUND'',''Shared version not found.'',404);end if;
  elsif p_operation=''get_current_version''then select latest_ready_version_id'),
  ('return eps.feedback_page(version.id,true,coalesce(p_input->''options'',''{}''));','return eps.feedback_page_for_link(version.id,link,coalesce(p_input->''options'',''{}''));')
 )v(needle,patch)loop
  found_count:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found_count<>1 then raise exception 'M45_ANCHOR_REQUIRED:eps_guest_operation % (%)',item.needle,found_count;end if;
  source:=replace(source,item.needle,item.patch);
 end loop;
 execute source;
end$m45_old_ops$;

-- Guest gateway: person operations --------------------------------------------------------------------------------------
create function public.eps_guest_person_operation(p_operation text,p_input jsonb,p_proof jsonb)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare session eps.guest_sessions;link eps.review_links;version eps.presentation_versions;earlier eps.guest_sessions;assignment uuid;slide eps.version_slides;comment eps.feedback_comments;parent eps.feedback_comments;
 reaction eps.feedback_preferences;availability eps.availability_requests;cached jsonb;result jsonb;maximum integer;cursor_at timestamptz;cursor_id uuid;rows_page jsonb;next_cursor text;body text;begin
 perform eps.review_gateway_verify(p_operation,p_input,p_proof);
 perform eps.guest_cleanup_credentials();
 if jsonb_typeof(p_input)is distinct from'object' then perform eps.fail('VALIDATION_FAILED','Invalid request.',400);end if;
 session:=eps.guest_current(p_input->>'session_digest');link:=eps.guest_link_for(session);perform eps.review_gateway_rate('session:'||session.id::text,240);
 if p_operation='claim_reviewer' then
  perform eps.review_body(p_input,array['session_digest','reviewer_digest'],array['session_digest','reviewer_digest']);
  if p_input->>'reviewer_digest'!~'^[a-f0-9]{64}$' then perform eps.fail('VALIDATION_FAILED','Invalid reviewer.',400);end if;
  if session.reviewer_digest is null then
   update eps.guest_sessions set reviewer_digest=p_input->>'reviewer_digest' where id=session.id returning * into session;
  elsif session.reviewer_digest<>p_input->>'reviewer_digest' then perform eps.fail('REVIEW_UNAVAILABLE','Review access is unavailable.',404);end if;
  -- The same reviewer reopening the link keeps the name they gave.
  if session.display_name is null then
   select * into earlier from eps.guest_sessions g where g.review_link_id=link.id and g.reviewer_digest=session.reviewer_digest and g.id<>session.id and g.display_name is not null order by g.created_at desc limit 1;
   if earlier.id is not null then update eps.guest_sessions set display_name=earlier.display_name,company=earlier.company where id=session.id returning * into session;end if;
  end if;
  return eps.guest_access_dto(session,link)||jsonb_build_object('feedback_visibility',link.feedback_visibility);
 elsif p_operation='identify' then
  perform eps.review_body(p_input,array['session_digest','display_name','company','idempotency_key'],array['session_digest','display_name']);
  if jsonb_typeof(p_input->'display_name')is distinct from'string'or length(btrim(p_input->>'display_name'))not between 1 and 120
  or p_input?'company'and p_input->'company'<>'null'and(jsonb_typeof(p_input->'company')is distinct from'string'or length(p_input->>'company')>160)then perform eps.fail('VALIDATION_FAILED','Enter a name and optional company.',400);end if;
  if eps.guest_name_reserved(link.series_id,p_input->>'display_name') then perform eps.fail('GUEST_NAME_RESERVED','Please use your own name. That name belongs to the Everyone team.',422);end if;
  update eps.guest_sessions set display_name=btrim(p_input->>'display_name'),company=nullif(btrim(p_input->>'company'),''),last_seen_at=clock_timestamp()where id=session.id returning * into session;
  return eps.guest_access_dto(session,link)||jsonb_build_object('feedback_visibility',link.feedback_visibility);
 elsif p_operation='live_presentation' then
  perform eps.review_body(p_input,array['session_digest'],array['session_digest']);
  if link.held_version_id is not null then select * into version from eps.presentation_versions where id=link.held_version_id;
  else version:=eps.live_capture(link.series_id,link.created_by);end if;
  if version.id is null then return null;end if;
  version:=eps.feedback_version(version.id,link.series_id);
  return eps.guest_version_dto(version,link)||jsonb_build_object('snapshot_id',version.id,'held',link.held_version_id is not null,'updated_at',eps.presentation_time(version.created_at),
   'feedback_visibility',link.feedback_visibility,'people',eps.guest_people(version.id,link,session));
 end if;
 -- Every other operation is about people in a snapshot this link shows.
 perform eps.review_body(p_input,array['session_digest','version_id','person_key','value','body','parent_comment_id','comment_id','row_version','options','idempotency_key'],array['session_digest']);
 if p_operation='person_feedback' then
  version:=eps.feedback_version(eps.casting_uuid(p_input->'version_id'),link.series_id);
  maximum:=case when p_input#>'{options,limit}' is not null then eps.logo_integer(p_input#>'{options,limit}',1,200) else 100 end;
  if p_input#>>'{options,cursor}' is not null then
   if p_input#>>'{options,cursor}'!~'^[0-9]{13}\|[a-f0-9-]{36}$' then perform eps.fail('VALIDATION_FAILED','Invalid feedback cursor.',400);end if;
   cursor_at:=to_timestamp(split_part(p_input#>>'{options,cursor}','|',1)::bigint/1000.0);cursor_id:=split_part(p_input#>>'{options,cursor}','|',2)::uuid;
  end if;
  with visible as(select c.id,c.created_at from eps.feedback_comments c where c.series_id=link.series_id
    and c.assignment_id in(select source_assignment_id from eps.version_slides where version_id=version.id and kind='candidate')
    and eps.guest_comment_visible(c,link) and(cursor_at is null or(date_trunc('milliseconds',c.created_at),c.id)>(cursor_at,cursor_id))
    order by date_trunc('milliseconds',c.created_at),c.id limit maximum+1),
   numbered as(select v.id,v.created_at,row_number()over(order by date_trunc('milliseconds',v.created_at),v.id)n from visible v)
  select coalesce(jsonb_agg(eps.person_comment_dto(c,link,session)order by n.n)filter(where n.n<=maximum),'[]'::jsonb),
   max(case when n.n=maximum and exists(select 1 from numbered m where m.n>maximum) then floor(extract(epoch from date_trunc('milliseconds',n.created_at))*1000)::bigint::text||'|'||n.id::text end)
  into rows_page,next_cursor from numbered n join eps.feedback_comments c on c.id=n.id;
  return jsonb_build_object('snapshot_id',version.id,'comments',rows_page,'people',eps.guest_people(version.id,link,session),'page',jsonb_build_object('next_cursor',next_cursor));
 end if;
 if p_operation not in('react','comment','edit_comment','request_availability') then perform eps.fail('VALIDATION_FAILED','Unsupported review operation.',400);end if;
 perform eps.review_gateway_rate('feedback:'||session.id::text,60);
 if session.display_name is null and p_operation<>'request_availability' then perform eps.fail('GUEST_IDENTITY_REQUIRED','Enter your name before adding feedback.',422);end if;
 if p_input?'idempotency_key' then cached:=eps.guest_replay(session.id,'person:'||p_operation,p_input->>'idempotency_key',p_input-array['session_digest','idempotency_key']);if cached is not null then return cached;end if;end if;
 if p_operation='edit_comment' then
  select * into comment from eps.feedback_comments c where c.id=eps.casting_uuid(p_input->'comment_id') and c.series_id=link.series_id and c.deleted_at is null and c.visibility='external'
   and(c.guest_session_id=session.id or c.reviewer_digest is not null and c.reviewer_digest=session.reviewer_digest and c.review_link_id=link.id) for update;
  if not found then perform eps.fail('RESOURCE_NOT_FOUND','Comment not found.',404);end if;
  if eps.logo_integer(p_input->'row_version',1,9007199254740991)<>comment.row_version then perform eps.fail('STALE_RESOURCE_VERSION','Refresh current feedback.',409,comment.row_version);end if;
  if jsonb_typeof(p_input->'body')is distinct from'string'or length(btrim(p_input->>'body'))not between 1 and 2000 then perform eps.fail('VALIDATION_FAILED','Write a comment of up to 2000 characters.',400);end if;
  update eps.feedback_comments set body=btrim(p_input->>'body'),row_version=row_version+1,updated_at=clock_timestamp() where id=comment.id returning * into comment;
  result:=eps.person_comment_dto(comment,link,session);
 else
  version:=eps.feedback_version(eps.casting_uuid(p_input->'version_id'),link.series_id);
  assignment:=eps.guest_person_assignment(link.id,version.id,p_input->>'person_key');
  if assignment is null then perform eps.fail('RESOURCE_NOT_FOUND','This person is not in the presentation.',404);end if;
  select * into slide from eps.version_slides where version_id=version.id and kind='candidate' and source_assignment_id=assignment order by ordinal limit 1;
  if p_operation='react' then
   if not p_input?'value' or p_input->'value'<>'null' and(jsonb_typeof(p_input->'value')is distinct from'string' or p_input->>'value' not in('like','dislike')) then perform eps.fail('VALIDATION_FAILED','Choose Like or Dislike.',400);end if;
   -- Reactions need the browser's reviewer key: one reaction per reviewer, however many sessions they open.
   if session.reviewer_digest is null then perform eps.fail('REVIEWER_REQUIRED','Reopen the review link to react.',422);end if;
   perform pg_advisory_xact_lock(hashtextextended('eps.react:'||link.id::text||':'||session.reviewer_digest||':'||assignment::text,0));
   select * into reaction from eps.feedback_preferences f where f.series_id=link.series_id and f.assignment_id=assignment and f.review_link_id=link.id and f.preference in('like','dislike')
    and(f.guest_session_id=session.id or f.reviewer_digest is not null and f.reviewer_digest=session.reviewer_digest) for update;
   -- An older Preferred/Maybe/Not preferred choice of this session on the same slide gives way to the reaction.
   delete from eps.feedback_preferences where guest_session_id=session.id and version_id=version.id and slide_id=slide.id and id is distinct from reaction.id;
   if p_input->'value'='null' then if reaction.id is not null then delete from eps.feedback_preferences where id=reaction.id;end if;
   elsif reaction.id is not null then
    update eps.feedback_preferences set preference=p_input->>'value',version_id=version.id,slide_id=slide.id,guest_session_id=session.id,reviewer_digest=session.reviewer_digest,author_name_snapshot=session.display_name,row_version=row_version+1,updated_at=clock_timestamp() where id=reaction.id;
   else
    insert into eps.feedback_preferences(series_id,version_id,slide_id,guest_session_id,author_name_snapshot,preference,assignment_id,review_link_id,reviewer_digest)
    values(link.series_id,version.id,slide.id,session.id,session.display_name,p_input->>'value',assignment,link.id,session.reviewer_digest);
   end if;
   result:=(select p from jsonb_array_elements(eps.guest_people(version.id,link,session))p where p->>'person_key'=p_input->>'person_key');
  elsif p_operation='comment' then
   if jsonb_typeof(p_input->'body')is distinct from'string'or length(btrim(p_input->>'body'))not between 1 and 2000 then perform eps.fail('VALIDATION_FAILED','Write a comment of up to 2000 characters.',400);end if;
   if p_input?'parent_comment_id' and p_input->'parent_comment_id'<>'null' then
    select * into parent from eps.feedback_comments c where c.id=eps.casting_uuid(p_input->'parent_comment_id') and c.assignment_id=assignment;
    if not found or not eps.guest_comment_visible(parent,link) then perform eps.fail('RESOURCE_NOT_FOUND','Reply target not found.',404);end if;
   end if;
   insert into eps.feedback_comments(series_id,version_id,slide_id,guest_session_id,author_name_snapshot,company_snapshot,parent_comment_id,body,visibility,assignment_id,review_link_id,reviewer_digest)
   values(link.series_id,version.id,slide.id,session.id,session.display_name,session.company,parent.id,btrim(p_input->>'body'),'external',assignment,link.id,session.reviewer_digest)returning * into comment;
   result:=eps.person_comment_dto(comment,link,session);
  else
   insert into eps.availability_requests(series_id,assignment_id,last_review_link_id,last_guest_session_id,last_version_id)values(link.series_id,assignment,link.id,session.id,version.id)
   on conflict(series_id,assignment_id) do update set request_count=least(availability_requests.request_count+1,1000000),last_review_link_id=excluded.last_review_link_id,
    last_guest_session_id=excluded.last_guest_session_id,last_version_id=excluded.last_version_id,updated_at=clock_timestamp() returning * into availability;
   result:=jsonb_build_object('person_key',p_input->>'person_key','availability',eps.availability_dto(availability));
  end if;
 end if;
 if p_input?'idempotency_key' then insert into eps.guest_idempotency(session_id,operation,key,request_hash,response)values(session.id,'person:'||p_operation,p_input->>'idempotency_key',eps.presentation_hash(p_input-array['session_digest','idempotency_key']),coalesce(result,'null'::jsonb));end if;
 return result;
end$$;
grant create on schema public to eps_guest_owner;
alter function public.eps_guest_person_operation(text,jsonb,jsonb) owner to eps_guest_owner;
revoke create on schema public from eps_guest_owner;
revoke all on function public.eps_guest_person_operation(text,jsonb,jsonb) from public,service_role;
grant execute on function public.eps_guest_person_operation(text,jsonb,jsonb) to anon,authenticated;

-- Links: Never or at most 180 days; feedback private/shared; hold -------------------------------------------------------
create function eps.review_link_expiry(p_input jsonb,p_default timestamptz)returns timestamptz language plpgsql stable security invoker set search_path=''as $$
declare result timestamptz;begin
 if not p_input?'expires_at' then return p_default;end if;
 if p_input->'expires_at'='null' then
  if p_input->'confirm_never' is distinct from 'true'::jsonb then perform eps.fail('VALIDATION_FAILED','Confirm that this link never expires.',400);end if;
  return 'infinity'::timestamptz;
 end if;
 result:=eps.review_expiry(p_input->'expires_at');
 if result<=clock_timestamp() then perform eps.fail('VALIDATION_FAILED','Link expiry must be in the future.',400);end if;
 if result>clock_timestamp()+interval'181days' then perform eps.fail('VALIDATION_FAILED','A link can last at most 180 days, or never expire.',400);end if;
 return result;
end$$;
create or replace function eps.review_link_dto(p_link eps.review_links)returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_build_object('id',p_link.id,'series_id',p_link.series_id,'label',p_link.label,'expires_at',case when isfinite(p_link.expires_at) then eps.presentation_time(p_link.expires_at) end,
  'never_expires',not isfinite(p_link.expires_at),'download_enabled',p_link.download_enabled,'revoked_at',eps.presentation_time(p_link.revoked_at),
  'latest_ready_version_id',(select latest_ready_version_id from eps.presentation_series where id=p_link.series_id),'feedback_visibility',p_link.feedback_visibility,
  'held',p_link.held_version_id is not null,'held_snapshot_id',p_link.held_version_id,'row_version',p_link.row_version,'created_at',eps.presentation_time(p_link.created_at))
$$;
do $m45_links$declare source text;item record;found_count integer;begin
 for item in select * from(values
  ('public.eps_create_review_link(uuid,jsonb,jsonb,text)','perform eps.review_body(p_input,array[''label'',''expires_at'',''download_enabled'']);','perform eps.review_body(p_input,array[''label'',''expires_at'',''download_enabled'',''confirm_never'',''feedback_visibility'']);'),
  ('public.eps_create_review_link(uuid,jsonb,jsonb,text)','expiry:=case when p_input?''expires_at''then eps.review_expiry(p_input->''expires_at'')else clock_timestamp()+interval''30days''end;','expiry:=eps.review_link_expiry(p_input,clock_timestamp()+interval''30days'');if p_input?''feedback_visibility''and(p_input->>''feedback_visibility'')not in(''private'',''shared'')then perform eps.fail(''VALIDATION_FAILED'',''Choose private or shared feedback.'',400);end if;'),
  ('public.eps_create_review_link(uuid,jsonb,jsonb,text)','insert into eps.review_links(series_id,label,token_digest,expires_at,download_enabled,created_by)','insert into eps.review_links(series_id,label,token_digest,expires_at,download_enabled,created_by,feedback_visibility)'),
  ('public.eps_create_review_link(uuid,jsonb,jsonb,text)','coalesce((p_input->>''download_enabled'')::boolean,true),auth.uid())returning * into item;','coalesce((p_input->>''download_enabled'')::boolean,true),auth.uid(),coalesce(p_input->>''feedback_visibility'',''private''))returning * into item;'),
  ('public.eps_update_review_link(uuid,jsonb,text)','perform eps.review_body(p_input,array[''row_version'',''label'',''expires_at'',''download_enabled''],array[''row_version'']);','perform eps.review_body(p_input,array[''row_version'',''label'',''expires_at'',''download_enabled'',''confirm_never'',''feedback_visibility''],array[''row_version'']);'),
  ('public.eps_update_review_link(uuid,jsonb,text)','expiry:=case when p_input?''expires_at''then eps.review_expiry(p_input->''expires_at'')else item.expires_at end;','expiry:=eps.review_link_expiry(p_input,item.expires_at);if p_input?''feedback_visibility''and(p_input->>''feedback_visibility'')not in(''private'',''shared'')then perform eps.fail(''VALIDATION_FAILED'',''Choose private or shared feedback.'',400);end if;'),
  ('public.eps_update_review_link(uuid,jsonb,text)','download_enabled=coalesce((p_input->>''download_enabled'')::boolean,download_enabled),','download_enabled=coalesce((p_input->>''download_enabled'')::boolean,download_enabled),feedback_visibility=coalesce(p_input->>''feedback_visibility'',feedback_visibility),')
 )v(signature,needle,patch)loop
  source:=replace(pg_get_functiondef(item.signature::regprocedure),chr(13),'');
  found_count:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found_count<>1 then raise exception 'M45_ANCHOR_REQUIRED:% % (%)',item.signature,left(item.needle,60),found_count;end if;
  execute replace(source,item.needle,item.patch);
 end loop;
end$m45_links$;
do $m45_owner2$begin
 execute 'grant create on schema eps to eps_review_owner';
 execute 'alter function eps.review_link_expiry(jsonb,timestamptz) owner to eps_review_owner';
 execute 'revoke create on schema eps from eps_review_owner';
 execute 'revoke all on function eps.review_link_expiry(jsonb,timestamptz) from public,anon,authenticated,service_role';
 execute 'grant execute on function eps.review_link_expiry(jsonb,timestamptz) to eps_review_owner';
end$m45_owner2$;

-- Staff operations --------------------------------------------------------------------------------------------------------
-- The latest snapshot of this lane that shows a person (staff comments attach there when they start a thread).
create function eps.person_latest_slide(p_series uuid,p_assignment uuid)returns eps.version_slides language sql stable security invoker set search_path=''as $$
 select s.* from eps.version_slides s join eps.presentation_versions v on v.id=s.version_id
 where v.series_id=p_series and v.status in('ready','live') and s.kind='candidate' and s.source_assignment_id=p_assignment order by v.created_at desc,s.ordinal limit 1
$$;
create function public.eps_list_person_feedback(p_series_id uuid,p_options jsonb default '{}')returns jsonb language plpgsql stable security definer set search_path=''as $$
declare series eps.presentation_series;maximum integer;cursor_at timestamptz;cursor_id uuid;filter_assignment uuid;latest uuid;comments jsonb;next_cursor text;people jsonb;begin
 perform eps.review_body(coalesce(p_options,'{}'),array['assignment_id','cursor','limit']);perform eps.review_link_require(p_series_id);
 select * into series from eps.presentation_series where id=p_series_id;
 maximum:=case when p_options?'limit' then eps.logo_integer(p_options->'limit',1,200) else 100 end;
 if p_options?'assignment_id' then filter_assignment:=eps.casting_uuid(p_options->'assignment_id');end if;
 if p_options?'cursor' then
  if jsonb_typeof(p_options->'cursor')is distinct from'string' or p_options->>'cursor'!~'^[0-9]{13}\|[a-f0-9-]{36}$' then perform eps.fail('VALIDATION_FAILED','Invalid feedback cursor.',400);end if;
  cursor_at:=to_timestamp(split_part(p_options->>'cursor','|',1)::bigint/1000.0);cursor_id:=split_part(p_options->>'cursor','|',2)::uuid;
 end if;
 select id into latest from eps.presentation_versions where series_id=p_series_id and status in('ready','live') order by created_at desc limit 1;
 with page as(select c.* from eps.feedback_comments c where c.series_id=p_series_id and c.deleted_at is null and c.assignment_id is not null
   and(filter_assignment is null or c.assignment_id=filter_assignment) and(cursor_at is null or(date_trunc('milliseconds',c.created_at),c.id)>(cursor_at,cursor_id))
   order by date_trunc('milliseconds',c.created_at),c.id limit maximum+1),
  numbered as(select p.*,row_number()over(order by date_trunc('milliseconds',p.created_at),p.id)n from page p)
 select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'assignment_id',n.assignment_id,'snapshot_id',n.version_id,'snapshot_kind',v.kind,'version_no',v.version_number,'from_earlier_snapshot',n.version_id is distinct from latest,
   'parent_comment_id',n.parent_comment_id,'author_display_name',n.author_name_snapshot,'company',n.company_snapshot,'from_team',n.author_principal_id is not null,'own',coalesce(n.author_principal_id=auth.uid(),false),
   'visibility',n.visibility,'link_id',n.review_link_id,'link_label',l.label,'body',n.body,'resolved',n.resolved,'row_version',n.row_version,
   'created_at',eps.presentation_time(n.created_at),'updated_at',eps.presentation_time(n.updated_at))order by n.n)filter(where n.n<=maximum),'[]'::jsonb),
  max(case when n.n=maximum and exists(select 1 from numbered m where m.n>maximum) then floor(extract(epoch from date_trunc('milliseconds',n.created_at))*1000)::bigint::text||'|'||n.id::text end)
 into comments,next_cursor from numbered n left join eps.presentation_versions v on v.id=n.version_id left join eps.review_links l on l.id=n.review_link_id;
 select coalesce(jsonb_agg(x.person order by x.assignment_id),'[]'::jsonb) into people from(
  select a.assignment_id,jsonb_build_object('assignment_id',a.assignment_id,
   'likes',(select count(*) from eps.feedback_preferences f where f.series_id=p_series_id and f.assignment_id=a.assignment_id and f.guest_session_id is not null and eps.guest_reaction_value(f.preference)='like'),
   'dislikes',(select count(*) from eps.feedback_preferences f where f.series_id=p_series_id and f.assignment_id=a.assignment_id and f.guest_session_id is not null and eps.guest_reaction_value(f.preference)='dislike'),
   'old_maybe',(select count(*) from eps.feedback_preferences f where f.series_id=p_series_id and f.assignment_id=a.assignment_id and f.preference='maybe'),
   'reactions',coalesce((select jsonb_agg(jsonb_build_object('name',f.author_name_snapshot,'value',coalesce(eps.guest_reaction_value(f.preference),f.preference),'link_label',l.label,'updated_at',eps.presentation_time(f.updated_at))order by f.updated_at desc)
     from eps.feedback_preferences f left join eps.review_links l on l.id=f.review_link_id where f.series_id=p_series_id and f.assignment_id=a.assignment_id and f.guest_session_id is not null),'[]'::jsonb),
   'comment_count',(select count(*) from eps.feedback_comments c where c.series_id=p_series_id and c.assignment_id=a.assignment_id and c.deleted_at is null),
   'unresolved_count',(select count(*) from eps.feedback_comments c where c.series_id=p_series_id and c.assignment_id=a.assignment_id and c.deleted_at is null and not c.resolved and c.guest_session_id is not null),
   'my_pick',(select s.value from eps.staff_picks s where s.series_id=p_series_id and s.assignment_id=a.assignment_id and s.principal_id=auth.uid()),
   'picks',coalesce((select jsonb_agg(jsonb_build_object('name',s.author_name_snapshot,'value',s.value)order by s.updated_at desc) from eps.staff_picks s where s.series_id=p_series_id and s.assignment_id=a.assignment_id),'[]'::jsonb),
   'availability',(select eps.availability_dto(r)||jsonb_build_object('request_count',r.request_count,'answered_by',r.answered_by_name) from eps.availability_requests r where r.series_id=p_series_id and r.assignment_id=a.assignment_id))person
  from(select assignment_id from eps.feedback_comments where series_id=p_series_id and assignment_id is not null union select assignment_id from eps.feedback_preferences where series_id=p_series_id and assignment_id is not null
   union select assignment_id from eps.staff_picks where series_id=p_series_id union select assignment_id from eps.availability_requests where series_id=p_series_id)a
  where filter_assignment is null or a.assignment_id=filter_assignment)x;
 return jsonb_build_object('series_id',p_series_id,'latest_snapshot_id',latest,'comments',comments,'people',people,'page',jsonb_build_object('next_cursor',next_cursor));
end$$;
create function public.eps_create_person_comment(p_series_id uuid,p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare cached jsonb;slide eps.version_slides;parent eps.feedback_comments;comment eps.feedback_comments;assignment uuid;visibility text;begin
 perform eps.review_body(p_input,array['assignment_id','body','visibility','parent_comment_id'],array['assignment_id','body']);perform eps.review_link_require(p_series_id,true);
 if not eps.has_capability('workspaces.write') then perform eps.fail('ACCESS_DENIED','Feedback editing is not permitted.',403);end if;
 cached:=eps.review_replay('create_person_comment',p_idempotency_key,jsonb_build_object('series_id',p_series_id,'input',p_input));if cached is not null then return cached;end if;
 assignment:=eps.casting_uuid(p_input->'assignment_id');
 if jsonb_typeof(p_input->'body')is distinct from'string'or length(btrim(p_input->>'body'))not between 1 and 2000 then perform eps.fail('VALIDATION_FAILED','Write a comment of up to 2000 characters.',400);end if;
 if p_input?'parent_comment_id' and p_input->'parent_comment_id'<>'null' then
  select * into parent from eps.feedback_comments where id=eps.casting_uuid(p_input->'parent_comment_id') and series_id=p_series_id and assignment_id=assignment and deleted_at is null;
  if not found then perform eps.fail('RESOURCE_NOT_FOUND','Reply target not found.',404);end if;
  select * into slide from eps.version_slides where id=parent.slide_id;visibility:=parent.visibility;
 else
  visibility:=coalesce(p_input->>'visibility','internal');slide:=eps.person_latest_slide(p_series_id,assignment);
  if slide.id is null then perform eps.fail('RESOURCE_NOT_FOUND','Share this presentation before commenting on a person.',404);end if;
 end if;
 if visibility not in('internal','external') then perform eps.fail('VALIDATION_FAILED','Choose comment visibility.',400);end if;
 insert into eps.feedback_comments(series_id,version_id,slide_id,author_principal_id,author_name_snapshot,parent_comment_id,body,visibility,assignment_id,review_link_id)
 values(p_series_id,slide.version_id,slide.id,auth.uid(),eps.staff_display_name(),parent.id,btrim(p_input->>'body'),visibility,assignment,parent.review_link_id)returning * into comment;
 return eps.review_remember('create_person_comment',p_idempotency_key,jsonb_build_object('series_id',p_series_id,'input',p_input),
  jsonb_build_object('id',comment.id,'assignment_id',comment.assignment_id,'snapshot_id',comment.version_id,'parent_comment_id',comment.parent_comment_id,'author_display_name',comment.author_name_snapshot,
   'from_team',true,'own',true,'visibility',comment.visibility,'link_id',comment.review_link_id,'body',comment.body,'resolved',false,'row_version',comment.row_version,'created_at',eps.presentation_time(comment.created_at),'updated_at',eps.presentation_time(comment.updated_at)),comment.id);
end$$;
create function public.eps_set_staff_pick(p_series_id uuid,p_input jsonb)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare assignment uuid;pick eps.staff_picks;begin
 perform eps.review_body(p_input,array['assignment_id','value'],array['assignment_id','value']);perform eps.review_link_require(p_series_id,true);
 assignment:=eps.casting_uuid(p_input->'assignment_id');
 if p_input->'value'<>'null' and(jsonb_typeof(p_input->'value')is distinct from'string' or p_input->>'value' not in('like','dislike')) then perform eps.fail('VALIDATION_FAILED','Choose Like or Dislike.',400);end if;
 if not exists(select 1 from eps.assignments a join eps.presentation_series s on s.workspace_id=a.workspace_id where a.id=assignment and s.id=p_series_id) then perform eps.fail('RESOURCE_NOT_FOUND','Person not found in this presentation.',404);end if;
 if p_input->'value'='null' then delete from eps.staff_picks where series_id=p_series_id and assignment_id=assignment and principal_id=auth.uid();return jsonb_build_object('assignment_id',assignment,'value',null);end if;
 insert into eps.staff_picks(series_id,assignment_id,principal_id,value,author_name_snapshot)values(p_series_id,assignment,auth.uid(),p_input->>'value',eps.staff_display_name())
 on conflict(series_id,assignment_id,principal_id) do update set value=excluded.value,author_name_snapshot=excluded.author_name_snapshot,row_version=staff_picks.row_version+1,updated_at=clock_timestamp() returning * into pick;
 insert into eps.audit_events(principal_id,action,resource_id)values(auth.uid(),'review.staff_pick',pick.id);
 return jsonb_build_object('assignment_id',assignment,'value',pick.value);
end$$;
create function public.eps_answer_availability(p_series_id uuid,p_input jsonb)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare assignment uuid;item eps.availability_requests;begin
 perform eps.review_body(p_input,array['assignment_id','status','note','row_version'],array['assignment_id','status']);perform eps.review_link_require(p_series_id,true);
 if not eps.has_capability('workspaces.write') then perform eps.fail('ACCESS_DENIED','Answering availability is not permitted.',403);end if;
 assignment:=eps.casting_uuid(p_input->'assignment_id');
 if p_input->>'status' not in('available','not_available','checking') then perform eps.fail('VALIDATION_FAILED','Choose Available, Not available or Checking.',400);end if;
 if p_input?'note' and p_input->'note'<>'null' and(jsonb_typeof(p_input->'note')is distinct from'string' or length(p_input->>'note')>1000) then perform eps.fail('VALIDATION_FAILED','Keep the note under 1000 characters.',400);end if;
 if not exists(select 1 from eps.assignments a join eps.presentation_series s on s.workspace_id=a.workspace_id where a.id=assignment and s.id=p_series_id) then perform eps.fail('RESOURCE_NOT_FOUND','Person not found in this presentation.',404);end if;
 select * into item from eps.availability_requests where series_id=p_series_id and assignment_id=assignment for update;
 if item.id is not null and p_input?'row_version' and eps.logo_integer(p_input->'row_version',1,9007199254740991)<>item.row_version then perform eps.fail('STALE_RESOURCE_VERSION','Refresh availability.',409,item.row_version);end if;
 insert into eps.availability_requests(series_id,assignment_id,status,staff_note,answered_by,answered_by_name,answered_at)
 values(p_series_id,assignment,p_input->>'status',nullif(btrim(p_input->>'note'),''),auth.uid(),eps.staff_display_name(),clock_timestamp())
 on conflict(series_id,assignment_id) do update set status=excluded.status,staff_note=excluded.staff_note,answered_by=excluded.answered_by,answered_by_name=excluded.answered_by_name,answered_at=excluded.answered_at,
  row_version=availability_requests.row_version+1,updated_at=clock_timestamp() returning * into item;
 insert into eps.audit_events(principal_id,action,resource_id)values(auth.uid(),'review.availability_answer',item.id);
 return jsonb_build_object('assignment_id',assignment,'availability',eps.availability_dto(item)||jsonb_build_object('request_count',item.request_count,'answered_by',item.answered_by_name));
end$$;
create function public.eps_hold_review_link(p_review_link_id uuid,p_input jsonb)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare item eps.review_links;snapshot eps.presentation_versions;begin
 perform eps.review_body(p_input,array['held','row_version'],array['held','row_version']);
 select * into item from eps.review_links where id=p_review_link_id for update;if not found then perform eps.fail('RESOURCE_NOT_FOUND','Review link not found.',404);end if;
 perform eps.review_link_require(item.series_id,true);
 if eps.logo_integer(p_input->'row_version',1,9007199254740991)<>item.row_version then perform eps.fail('STALE_RESOURCE_VERSION','Refresh current link settings.',409,item.row_version);end if;
 if item.revoked_at is not null then perform eps.fail('LINK_REVOKED','Revoked links cannot be changed.',409);end if;
 if jsonb_typeof(p_input->'held') is distinct from 'boolean' then perform eps.fail('VALIDATION_FAILED','Choose hold or release.',400);end if;
 if (p_input->>'held')::boolean then
  snapshot:=eps.live_capture(item.series_id,auth.uid());
  if snapshot.id is null then perform eps.fail('PRESENTATION_NOT_READY','Nothing can be held yet: the presentation is still being prepared.',409);end if;
  update eps.review_links set held_version_id=snapshot.id,row_version=row_version+1,updated_at=clock_timestamp() where id=item.id returning * into item;
 else update eps.review_links set held_version_id=null,row_version=row_version+1,updated_at=clock_timestamp() where id=item.id returning * into item;end if;
 insert into eps.audit_events(principal_id,action,resource_id)values(auth.uid(),case when item.held_version_id is null then 'review.release_link' else 'review.hold_link' end,item.id);
 return eps.review_link_dto(item);
end$$;
do $m45_owner3$declare f text;begin
 execute 'grant create on schema eps to eps_review_owner';execute 'grant create on schema public to eps_review_owner';
 foreach f in array array['eps.person_latest_slide(uuid,uuid)','public.eps_list_person_feedback(uuid,jsonb)','public.eps_create_person_comment(uuid,jsonb,text)','public.eps_set_staff_pick(uuid,jsonb)','public.eps_answer_availability(uuid,jsonb)','public.eps_hold_review_link(uuid,jsonb)'] loop
  execute format('alter function %s owner to eps_review_owner',f);
  execute format('revoke all on function %s from public,anon,service_role',f);
 end loop;
 execute 'revoke create on schema eps from eps_review_owner';execute 'revoke create on schema public from eps_review_owner';
 execute 'revoke all on function eps.person_latest_slide(uuid,uuid) from authenticated';
 foreach f in array array['public.eps_list_person_feedback(uuid,jsonb)','public.eps_create_person_comment(uuid,jsonb,text)','public.eps_set_staff_pick(uuid,jsonb)','public.eps_answer_availability(uuid,jsonb)','public.eps_hold_review_link(uuid,jsonb)'] loop
  execute format('grant execute on function %s to authenticated',f);
 end loop;
end$m45_owner3$;
-- Audit: the existing review_audit policy admits every review.* action these operations write.

-- Readback.
do $m45_check$begin
 if to_regprocedure('public.eps_guest_person_operation(text,jsonb,jsonb)') is null
 or (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_guest_person_operation(text,jsonb,jsonb)'::regprocedure)<>'eps_guest_owner'
 or position('review_link_expiry' in pg_get_functiondef('public.eps_create_review_link(uuid,jsonb,jsonb,text)'::regprocedure))=0
 or position('review_link_expiry' in pg_get_functiondef('public.eps_update_review_link(uuid,jsonb,text)'::regprocedure))=0
 or position('feedback_summary_for_link' in pg_get_functiondef('public.eps_guest_operation(text,jsonb,jsonb)'::regprocedure))=0
 or position('feedback_page_for_link' in pg_get_functiondef('public.eps_guest_operation(text,jsonb,jsonb)'::regprocedure))=0
 then raise exception 'M45_READBACK_FAILED';end if;
end$m45_check$;
