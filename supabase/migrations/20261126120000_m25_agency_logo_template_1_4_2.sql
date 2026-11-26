-- m25: agency logo on the presentation cover and editorial template 1.4.2 (additive, forward-only).
--
-- 1.4.2 is the 1.4.1 layout (name, age and height under each portrait) plus an optional agency logo, lower left on the
-- cover, mirroring the client logo box (packages/templates/versions/1.4.2). 1.4.1 and every earlier template, their
-- series, versions, snapshots, manifests, PDFs and links are never rewritten and keep their validation unchanged.
--
-- 1. eps.workspaces.agency_logo_asset_id: a ready private brand logo (purpose client_logo, the same verified upload
--    path as the client logo), selected per presentation workspace through eps_update_workspace.
-- 2. The agency logo travels only when one is selected: the workspace DTO, the review cover (and with it the captured
--    snapshot cover and its input fingerprint), the published manifest and the guest/version DTOs carry the
--    `agency_logo_asset_id` key exactly when it is set, so every existing response and frozen snapshot keeps its
--    shape. The previous web/MCP release (requests without the X-EPS-Contract header, m21) never receives the key.
-- 3. Generation locks and pins the agency logo like the client logo (asset kind client_logo).
-- 4. Registers template 1.4.2 (same nine fonts as 1.4.1) with eps.editorial_deck_counts_1_4_2 (the 1.4.1 counts plus
--    one logo draw when the cover carries an agency logo) and admits 1.4.2 wherever m23 admits 1.4.1.
-- The Settings default is NOT changed here. Requires m24. Function bodies are patched with exact-once needles against
-- the live post-m24 bodies (CRLF->LF normalised); any other body is refused. A second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m25_target$begin
 if exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.2')
 or to_regprocedure('eps.editorial_deck_counts_1_4_2(jsonb)')is not null
 or exists(select 1 from pg_attribute where attrelid='eps.workspaces'::regclass and attname='agency_logo_asset_id'and not attisdropped)
 then raise exception'M25_ALREADY_APPLIED';end if;
 if current_user<>'postgres'then raise exception'M25_TARGET_REQUIRED';end if;
 if not exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.1'and registered
   and content_sha256='de5ccc3e3ce1ac13b75502e8e9bbdc700251346c81fafae7887e6d3cb7a34c80')
 or to_regprocedure('eps.editorial_deck_counts_1_4_1(jsonb)')is null or to_regprocedure('eps.previous_client()')is null
 or to_regprocedure('eps.require_ready_logo(uuid)')is null
 then raise exception'M25_REQUIRES_M23';end if;
 if(select max(version)from supabase_migrations.schema_migrations)<>'20261119120000'then raise exception'M25_REQUIRES_M24';end if;
 if(select pg_get_expr(polwithcheck,polrelid)from pg_policy where polrelid='eps.presentation_version_assets'::regclass and polname='presentation_pin_insert')
  not like'%ARRAY[''1.4.0''::text, ''1.4.1''::text]%'then raise exception'M25_PIN_POLICY_PREIMAGE_REQUIRED';end if;
end$m25_target$;

-- 1. Column --------------------------------------------------------------------------------------------------
alter table eps.workspaces add column agency_logo_asset_id uuid
 constraint workspaces_agency_logo_asset_fk references eps.media_assets(id) on delete restrict;
comment on column eps.workspaces.agency_logo_asset_id is
 'Agency logo (ready client_logo brand asset) drawn lower left on the cover by template 1.4.2; null when none is selected.';

-- 2. Template 1.4.2 registration and page counts ------------------------------------------------------------
insert into eps.presentation_templates(key,version,content_sha256,font_key,font_hashes,registered)
 select key,'1.4.2','5a8509baff872f014e3a758b86619d166d750ecbf8233e204515f3284a3ec2b7',font_key,font_hashes,true
 from eps.presentation_templates where key='everyone-casting'and version='1.4.1';

-- 1.4.2 pages, pictures, captions and regions are exactly 1.4.1's; the cover draws one more logo when an agency logo
-- was captured (packages/templates/versions/1.4.2/compose-casting.ts, coverFloward `agency`).
create function eps.editorial_deck_counts_1_4_2(p_snapshot jsonb)returns jsonb language sql immutable security invoker set search_path=''as $$
 select c||jsonb_build_object('logo_draws',(c->>'logo_draws')::integer+case when p_snapshot#>>'{cover,agency_logo_asset_id}'is not null then 1 else 0 end)
 from(select eps.editorial_deck_counts_1_4_1(p_snapshot)c)s$$;
do $m25_grants$declare grantee record;begin
 revoke all on function eps.editorial_deck_counts_1_4_2(jsonb)from public;
 for grantee in select distinct pg_get_userbyid(a.grantee)as name from pg_proc p,aclexplode(p.proacl)a
  where p.oid='eps.editorial_deck_counts_1_4_1(jsonb)'::regprocedure and a.privilege_type='EXECUTE'and a.grantee<>0 and a.grantee<>'postgres'::regrole loop
  execute format('grant execute on function eps.editorial_deck_counts_1_4_2(jsonb) to %I',grantee.name);
 end loop;
 -- Builders that now leave the agency key out for the previous release (m21) evaluate eps.previous_client().
 grant execute on function eps.previous_client() to eps_api_owner,eps_guest_owner,eps_review_stage_owner;
end$m25_grants$;

-- Generation may pin an archive photo into a 1.4.0, 1.4.1 or 1.4.2 version only.
alter policy presentation_pin_insert on eps.presentation_version_assets with check((asset_kind=any(array['client_logo','candidate_frame','candidate_video'])
  or asset_kind='candidate_photo'and exists(select 1 from eps.presentation_versions p where p.id=presentation_version_assets.version_id and p.snapshot#>>'{template,version}'in('1.4.0','1.4.1','1.4.2')))
 and exists(select 1 from eps.presentation_versions v where v.id=presentation_version_assets.version_id and eps.presentation_scope(v.workspace_id,true)and v.status='queued'));

-- 3. Function patches ---------------------------------------------------------------------------------------
do $m25_forward$
declare item record;source text;definition text;replacement text;found integer;
begin
 for item in select * from(values
  -- Workspace write: select or clear the agency logo (a ready verified brand logo), like the client logo.
  ('public.eps_update_workspace(uuid,jsonb,text)',1,$n$declare w eps.workspaces; logo uuid;$n$,$r$declare w eps.workspaces; logo uuid; agency uuid;$r$),
  ('public.eps_update_workspace(uuid,jsonb,text)',1,$n$perform eps.check_input(p_input,array['row_version','logo_asset_id','logo_placement','active_output']);$n$,
   $r$perform eps.check_input(p_input,array['row_version','logo_asset_id','agency_logo_asset_id','logo_placement','active_output']);$r$),
  ('public.eps_update_workspace(uuid,jsonb,text)',1,$n$  else logo:=w.logo_asset_id; end if;
$n$,$r$  else logo:=w.logo_asset_id; end if;
  if p_input?'agency_logo_asset_id' then
    if p_input->'agency_logo_asset_id'='null'::jsonb then agency:=null; else agency:=eps.input_uuid(eps.input_text(p_input,'agency_logo_asset_id',200)); end if;
    perform eps.require_ready_logo(agency);
  else agency:=w.agency_logo_asset_id; end if;
$r$),
  ('public.eps_update_workspace(uuid,jsonb,text)',1,$n$  if p_input?'logo_asset_id' or p_input?'logo_placement' then
    update eps.workspaces set logo_asset_id=logo,logo_placement=placement,$n$,$r$  if p_input?'logo_asset_id' or p_input?'agency_logo_asset_id' or p_input?'logo_placement' then
    update eps.workspaces set logo_asset_id=logo,agency_logo_asset_id=agency,logo_placement=placement,$r$),
  -- Workspace DTO: the key is present only when an agency logo is selected, and never for the previous release.
  ('eps.workspace_dto(uuid)',1,$n$,'created_at',w.created_at,'updated_at',w.updated_at)
  from eps.workspaces w$n$,$r$,'created_at',w.created_at,'updated_at',w.updated_at)
   ||case when w.agency_logo_asset_id is not null and not eps.previous_client()then jsonb_build_object('agency_logo_asset_id',w.agency_logo_asset_id)else'{}'::jsonb end
  from eps.workspaces w$r$),
  -- Review: an unavailable agency logo blocks generation like the client logo; the cover (and so the snapshot and the
  -- input fingerprint) carries the agency logo only when one is selected.
  ('eps.review_snapshot_data(uuid,uuid,text)',1,$n$ cover:=jsonb_build_object('project_name',project.name,'client_name',client.name,'title',series.title,'output_type',series.output_type,'logo_asset_id',workspace.logo_asset_id,'logo_placement',workspace.logo_placement);$n$,
   $r$ if workspace.agency_logo_asset_id is not null and not exists(select 1 from eps.media_assets a where a.id=workspace.agency_logo_asset_id and a.status='ready')then
  issues:=issues||jsonb_build_array(eps.review_issue('LOGO_UNAVAILABLE','blocking',workspace.agency_logo_asset_id,null,'The selected agency logo is unavailable.','Choose an available agency logo or remove it.'));end if;
 cover:=jsonb_build_object('project_name',project.name,'client_name',client.name,'title',series.title,'output_type',series.output_type,'logo_asset_id',workspace.logo_asset_id,'logo_placement',workspace.logo_placement)
  ||case when workspace.agency_logo_asset_id is not null and not eps.previous_client()then jsonb_build_object('agency_logo_asset_id',workspace.agency_logo_asset_id)else'{}'::jsonb end;$r$),
  ('eps.review_snapshot_data(uuid,uuid,text)',1,$n$series.template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1')then$n$,$r$series.template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2')then$r$),
  ('eps.review_snapshot_data(uuid,uuid,text)',1,$n$ if series.template_version in('1.4.0','1.4.1')then$n$,$r$ if series.template_version in('1.4.0','1.4.1','1.4.2')then$r$),
  -- Generation: lock and pin the agency logo; admit 1.4.2 with the 1.4.1 presentation context.
  ('eps.presentation_lock_sources(uuid,text,text)',1,$n$   from(select w.logo_asset_id asset_id from eps.workspaces w where w.id=p_workspace
$n$,$r$   from(select w.logo_asset_id asset_id from eps.workspaces w where w.id=p_workspace
    union all select w.agency_logo_asset_id from eps.workspaces w where w.id=p_workspace
$r$),
  ('public.eps_generate_version(uuid,jsonb,text)',1,$n$  select(v->>'logo_asset_id')::uuid from jsonb_array_elements(slides)v union all
$n$,$r$  select(v->>'logo_asset_id')::uuid from jsonb_array_elements(slides)v union all
  select(review#>>'{cover,agency_logo_asset_id}')::uuid union all
$r$),
  ('public.eps_generate_version(uuid,jsonb,text)',1,$n$series.template_version not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1')then perform eps.fail('TEMPLATE_UPGRADE_REQUIRED'$n$,
   $r$series.template_version not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2')then perform eps.fail('TEMPLATE_UPGRADE_REQUIRED'$r$),
  ('public.eps_generate_version(uuid,jsonb,text)',3,$n$series.template_version in('1.4.0','1.4.1')$n$,$r$series.template_version in('1.4.0','1.4.1','1.4.2')$r$),
  ('public.eps_generate_version(uuid,jsonb,text)',1,$n$when series.template_version='1.4.1'then(eps.editorial_deck_counts_1_4_1(snapshot)->>'pages')::integer else$n$,
   $r$when series.template_version='1.4.1'then(eps.editorial_deck_counts_1_4_1(snapshot)->>'pages')::integer when series.template_version='1.4.2'then(eps.editorial_deck_counts_1_4_2(snapshot)->>'pages')::integer else$r$),
  -- Published manifest (immutable, stored): the captured agency logo, when there is one.
  ('eps.presentation_manifest(jsonb)',1,$n$,'created_at',p_snapshot->'created_at')||case when p_snapshot?'presentation'$n$,
   $r$,'created_at',p_snapshot->'created_at')||case when p_snapshot#>'{cover,agency_logo_asset_id}'is not null then jsonb_build_object('agency_logo_asset_id',p_snapshot#>'{cover,agency_logo_asset_id}')else'{}'::jsonb end||case when p_snapshot?'presentation'$r$),
  -- Guest and internal version DTOs: the frozen agency logo, never sent to the previous release.
  ('eps.guest_version_dto(eps.presentation_versions,eps.review_links)',1,$n$'logo_placement',p_version.snapshot#>>'{cover,logo_placement}'),$n$,
   $r$'logo_placement',p_version.snapshot#>>'{cover,logo_placement}')||case when p_version.snapshot#>'{cover,agency_logo_asset_id}'is not null and not eps.previous_client()then jsonb_build_object('agency_logo_asset_id',p_version.snapshot#>'{cover,agency_logo_asset_id}')else'{}'::jsonb end,$r$),
  ('eps.presentation_version_dto(eps.presentation_versions)',1,$n$'render_context',eps.presentation_render_context(p_version.snapshot))$n$,
   $r$'render_context',case when eps.previous_client()and p_version.snapshot#>'{cover,agency_logo_asset_id}'is not null then jsonb_set(eps.presentation_render_context(p_version.snapshot),'{cover}',(p_version.snapshot->'cover')-'agency_logo_asset_id')else eps.presentation_render_context(p_version.snapshot)end)$r$),
  -- Template admission wherever 1.4.1 is admitted.
  ('public.eps_update_settings(jsonb,text)',1,$n$p_input->>'template_version'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1')$n$,$r$p_input->>'template_version'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2')$r$),
  ('public.eps_get_workspace_review(uuid,uuid,text)',1,$n$review#>>'{template,version}'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1')then$n$,$r$review#>>'{template,version}'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2')then$r$),
  ('public.eps_request_workspace_review_fit(uuid,uuid,jsonb,text)',1,$n$template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1'))then perform eps.fail('TEMPLATE_UPGRADE_REQUIRED'$n$,
   $r$template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2'))then perform eps.fail('TEMPLATE_UPGRADE_REQUIRED'$r$),
  ('eps.presentation_validate_result(eps.jobs,jsonb)',1,$n$when'1.4.1'then eps.editorial_deck_counts_1_4_1(version.snapshot)end;$n$,$r$when'1.4.1'then eps.editorial_deck_counts_1_4_1(version.snapshot)when'1.4.2'then eps.editorial_deck_counts_1_4_2(version.snapshot)end;$r$),
  ('eps.presentation_validate_result(eps.jobs,jsonb)',1,$n$if version.snapshot#>>'{template,version}'in('1.4.0','1.4.1')then video_count:=0;link_hash:=$n$,$r$if version.snapshot#>>'{template,version}'in('1.4.0','1.4.1','1.4.2')then video_count:=0;link_hash:=$r$),
  ('eps.export_validate_result(eps.jobs,jsonb)',1,$n$when'1.4.1'then eps.editorial_deck_counts_1_4_1(version.snapshot)end;$n$,$r$when'1.4.1'then eps.editorial_deck_counts_1_4_1(version.snapshot)when'1.4.2'then eps.editorial_deck_counts_1_4_2(version.snapshot)end;$r$),
  ('eps.export_validate_result(eps.jobs,jsonb)',1,$n$if version.snapshot#>>'{template,version}'in('1.4.0','1.4.1')then video_count:=0;end if;$n$,$r$if version.snapshot#>>'{template,version}'in('1.4.0','1.4.1','1.4.2')then video_count:=0;end if;$r$),
  ('eps.review_validate_fit(eps.jobs,jsonb)',1,$n$(case when p_job.input#>>'{template,version}'in('1.2.0','1.3.0','1.4.0','1.4.1')then 9 else 6 end)$n$,$r$(case when p_job.input#>>'{template,version}'in('1.2.0','1.3.0','1.4.0','1.4.1','1.4.2')then 9 else 6 end)$r$)
 )v(signature,expected,needle,patch)loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=item.signature::regprocedure;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>item.expected or position(item.patch in source)>0 then raise exception'M25_ANCHOR_REQUIRED:%:%:%',item.signature,found,left(item.needle,60);end if;
  replacement:=replace(source,item.needle,item.patch);execute replace(definition,source,replacement);
 end loop;
end$m25_forward$;

-- Readback: every body that admits 1.4.1 admits 1.4.2, seven templates are registered with 1.4.1 unchanged, the
-- Settings default is untouched, the pin policy admits 1.4.2 photos and nothing new is executable by PUBLIC.
do $m25_readback$begin
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('eps','public')
   and p.prosrc like'%''1.4.1''%'and p.prosrc not like'%''1.4.2''%'and p.proname not in('editorial_deck_counts_1_4_1'))
 or(select count(*)from eps.presentation_templates where key='everyone-casting'and registered)<>7
 or not exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.1'and registered and content_sha256='de5ccc3e3ce1ac13b75502e8e9bbdc700251346c81fafae7887e6d3cb7a34c80')
 or(select template_version from eps.app_settings where singleton)='1.4.2'
 or(select pg_get_expr(polwithcheck,polrelid)from pg_policy where polrelid='eps.presentation_version_assets'::regclass and polname='presentation_pin_insert')not like'%''1.4.2''%'
 or has_function_privilege('public','eps.editorial_deck_counts_1_4_2(jsonb)','EXECUTE')
 or has_function_privilege('public','eps.previous_client()','EXECUTE')
 or(select prosrc from pg_proc where oid='eps.workspace_dto(uuid)'::regprocedure)not like'%agency_logo_asset_id%'
 or(select prosrc from pg_proc where oid='eps.review_snapshot_data(uuid,uuid,text)'::regprocedure)not like'%agency_logo_asset_id%'
 or(select prosrc from pg_proc where oid='public.eps_generate_version(uuid,jsonb,text)'::regprocedure)not like'%agency_logo_asset_id%'
 then raise exception'M25_READBACK_FAILED';end if;
end$m25_readback$;
