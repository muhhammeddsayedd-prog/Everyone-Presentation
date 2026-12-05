-- m48 cycle 12 response contract (forward fix, 2026-12-05).
-- m43-m47b added keys to three responses that earlier web/MCP releases parse strictly: review links (never_expires,
-- feedback_visibility, held, held_snapshot_id; expires_at null for Never), guest versions (person keys instead of
-- internal ids on slides, `live`) and Studio settings (org_domain_auto_project_access). The release pattern since m21:
-- a client declares its contract in X-EPS-Contract and earlier clients get the previous release's shapes. This adds
-- eps.cycle12_client() (contract 2026-12-cycle12 or later) and gives the new keys only to such clients, so the web
-- releases still serving (slides preview, production) keep working until they are replaced. Exact-once seam: the
-- replaced review_link_dto body is pinned by md5, the other two changes are needle patches with exact counts.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m48_target$begin
 if to_regprocedure('eps.cycle12_client()') is not null then raise exception 'M48_ALREADY_APPLIED';end if;
 if current_user<>'postgres' then raise exception 'M48_TARGET_REQUIRED';end if;
 if to_regclass('eps.project_invitations') is null or to_regprocedure('public.eps_guest_person_operation(text,jsonb,jsonb)') is null then raise exception 'M48_REQUIRES_M47B';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.review_link_dto(eps.review_links)'::regprocedure)<>'6a30dfca6ffd3fc846c723f9f3b7f47b'
 then raise exception 'M48_TARGET_CHANGED';end if;
end$m48_target$;

create function eps.cycle12_client() returns boolean language sql stable parallel safe set search_path='' as $$
 select coalesce((nullif(current_setting('request.headers',true),'')::jsonb)->>'x-eps-contract','')>='2026-12-cycle12'$$;

-- Review links: the cycle 12 shape for cycle 12 clients; the previous shape (a far date for a Never link) otherwise.
create or replace function eps.review_link_dto(p_link eps.review_links)returns jsonb language sql stable security invoker set search_path=''as $$
 select case when eps.cycle12_client() then
  jsonb_build_object('id',p_link.id,'series_id',p_link.series_id,'label',p_link.label,'expires_at',case when isfinite(p_link.expires_at) then eps.presentation_time(p_link.expires_at) end,
   'never_expires',not isfinite(p_link.expires_at),'download_enabled',p_link.download_enabled,'revoked_at',eps.presentation_time(p_link.revoked_at),
   'latest_ready_version_id',(select latest_ready_version_id from eps.presentation_series where id=p_link.series_id),'feedback_visibility',p_link.feedback_visibility,
   'held',p_link.held_version_id is not null,'held_snapshot_id',p_link.held_version_id,'row_version',p_link.row_version,'created_at',eps.presentation_time(p_link.created_at))
 else
  jsonb_build_object('id',p_link.id,'series_id',p_link.series_id,'label',p_link.label,
   'expires_at',eps.presentation_time(case when isfinite(p_link.expires_at) then p_link.expires_at else '9999-12-31T00:00:00Z'::timestamptz end),
   'download_enabled',p_link.download_enabled,'revoked_at',eps.presentation_time(p_link.revoked_at),
   'latest_ready_version_id',(select latest_ready_version_id from eps.presentation_series where id=p_link.series_id),'row_version',p_link.row_version,'created_at',eps.presentation_time(p_link.created_at))
 end
$$;

do $m48_forward$declare item record;source text;found_count integer;begin
 for item in select * from(values
  -- Guest versions: person keys (and no internal ids) and `live` for cycle 12 clients only.
  ('eps.guest_version_dto(eps.presentation_versions,eps.review_links)',
   $n$'slides',coalesce((select jsonb_agg((x.value-array['assignment_id','candidate_id','role_id','slot_id','candidate_media_id'])||jsonb_build_object('person_key',eps.guest_person_key(p_link.id,(x.value->>'assignment_id')::uuid))order by x.ordinality)from jsonb_array_elements(p_version.manifest->'slides')with ordinality x),'[]'::jsonb),'live',p_version.kind='live',$n$,
   $r$'slides',case when eps.cycle12_client() then coalesce((select jsonb_agg((x.value-array['assignment_id','candidate_id','role_id','slot_id','candidate_media_id'])||jsonb_build_object('person_key',eps.guest_person_key(p_link.id,(x.value->>'assignment_id')::uuid))order by x.ordinality)from jsonb_array_elements(p_version.manifest->'slides')with ordinality x),'[]'::jsonb) else p_version.manifest->'slides' end,$r$),
  ('eps.guest_version_dto(eps.presentation_versions,eps.review_links)',
   $n$then eps.guest_presentation_clean(eps.guest_presentation_1_4(p_version.snapshot))else'{}'::jsonb end$n$,
   $r$then eps.guest_presentation_clean(eps.guest_presentation_1_4(p_version.snapshot))else'{}'::jsonb end||case when eps.cycle12_client() then jsonb_build_object('live',p_version.kind='live')else'{}'::jsonb end$r$),
  -- Settings: the automatic project access switch for cycle 12 clients only.
  ('eps.settings_dto_cycle7()',
   $n$'org_domain_auto_project_access',s.org_domain_auto_project_access,$n$,''),
  ('eps.settings_dto_cycle7()',
   $n$ )v where model~'^[A-Za-z0-9._-]{1,200}$'),'{}'::jsonb))from eps.app_settings s where singleton$n$,
   $r$ )v where model~'^[A-Za-z0-9._-]{1,200}$'),'{}'::jsonb))||case when eps.cycle12_client() then jsonb_build_object('org_domain_auto_project_access',s.org_domain_auto_project_access)else'{}'::jsonb end from eps.app_settings s where singleton$r$)
 )v(signature,needle,patch)loop
  source:=replace(pg_get_functiondef(item.signature::regprocedure),chr(13),'');
  found_count:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found_count<>1 then raise exception 'M48_ANCHOR_REQUIRED:% % (%)',item.signature,left(item.needle,50),found_count;end if;
  execute replace(source,item.needle,item.patch);
 end loop;
end$m48_forward$;

do $m48_check$begin
 if position('cycle12_client' in pg_get_functiondef('eps.review_link_dto(eps.review_links)'::regprocedure))=0
 or position('cycle12_client' in pg_get_functiondef('eps.guest_version_dto(eps.presentation_versions,eps.review_links)'::regprocedure))=0
 or position('cycle12_client' in pg_get_functiondef('eps.settings_dto_cycle7()'::regprocedure))=0
 or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.review_link_dto(eps.review_links)'::regprocedure)<>'eps_review_owner'
 or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.guest_version_dto(eps.presentation_versions,eps.review_links)'::regprocedure)<>'eps_guest_owner'
 or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.settings_dto_cycle7()'::regprocedure)<>'eps_settings_owner'
 then raise exception 'M48_READBACK_FAILED';end if;
end$m48_check$;
