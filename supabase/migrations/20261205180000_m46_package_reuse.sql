-- m46 download anytime: one version per captured content (cycle 12, owner decisions 2026-12-05).
-- Users no longer "Generate": Download packages the lane's current draft. eps_generate_version now reuses the newest
-- version of the series whose captured content is exactly this draft (same review input fingerprint, template and
-- renderer) instead of rendering it again: a ready one, or one whose render job is still active (seen in the last 15
-- minutes). A failed version, or a render that stopped moving, is captured again. The check runs under the same workspace and series locks as
-- generation, so two downloads (or two tabs, or Claude retrying with a new key) never make vN and vN+1 of the same
-- content. The reuse is remembered under the caller's idempotency key like a new generation.
-- Requires m45. Exact-once seam: one needle patch with an exact count; a second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m46_target$begin
 if current_user<>'postgres' then raise exception 'M46_TARGET_REQUIRED';end if;
 if to_regprocedure('public.eps_guest_person_operation(text,jsonb,jsonb)') is null then raise exception 'M46_REQUIRES_M45';end if;
 if position('m46: reuse captured content' in pg_get_functiondef('public.eps_generate_version(uuid,jsonb,text)'::regprocedure))>0 then raise exception 'M46_ALREADY_APPLIED';end if;
end$m46_target$;

do $m46_forward$declare source text;item record;found_count integer;begin
 source:=replace(pg_get_functiondef('public.eps_generate_version(uuid,jsonb,text)'::regprocedure),chr(13),'');
 for item in select * from(values
  -- A variable for the reused version.
  ('item jsonb;note text;snapshot_hash text;','item jsonb;existing eps.presentation_versions;note text;snapshot_hash text;'),
  -- Right after the content check: the same content already captured (queued, rendering or ready) is returned as is.
  ('if(review->>''input_fingerprint'')is distinct from(p_input->>''expected_input_fingerprint'')then perform eps.fail(''INPUT_CHANGED'',''Presentation information changed. Refresh review before generating.'',409);end if;',
   'if(review->>''input_fingerprint'')is distinct from(p_input->>''expected_input_fingerprint'')then perform eps.fail(''INPUT_CHANGED'',''Presentation information changed. Refresh review before generating.'',409);end if;
 -- m46: reuse captured content (download anytime): the same draft content is never captured twice.
 select v.* into existing from eps.presentation_versions v where v.series_id=series.id and v.kind=''rendered''and v.status in(''queued'',''rendering'',''ready'')
  and v.input_fingerprint=review->>''input_fingerprint''and v.snapshot#>>''{template,version}''=series.template_version and v.snapshot#>>''{template,content_sha256}''=series.template_content_sha256
  and v.snapshot#>>''{render_configuration,renderer_version}''=configuration.renderer_version
  and(v.status=''ready''or exists(select 1 from eps.jobs j where j.id=v.generation_job_id and j.status in(''queued'',''running'',''waiting_for_input'')
   and coalesce(j.heartbeat_at,j.updated_at)>clock_timestamp()-interval''15minutes''))
  order by v.version_number desc limit 1;
 if existing.id is not null then
  return eps.presentation_remember(p_idempotency_key,payload,jsonb_build_object(''job_id'',existing.generation_job_id,''resource_id'',existing.id,''status'',''queued'',''poll_url'',''/api/v1/jobs/''||existing.generation_job_id::text),existing.id);
 end if;')
 )v(needle,patch)loop
  found_count:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found_count<>1 then raise exception 'M46_ANCHOR_REQUIRED:% (%)',left(item.needle,60),found_count;end if;
  source:=replace(source,item.needle,item.patch);
 end loop;
 execute source;
end$m46_forward$;

do $m46_check$begin
 if position('m46: reuse captured content' in pg_get_functiondef('public.eps_generate_version(uuid,jsonb,text)'::regprocedure))=0
 or (select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_generate_version(uuid,jsonb,text)'::regprocedure)<>'eps_review_owner'
 then raise exception 'M46_READBACK_FAILED';end if;
end$m46_check$;
