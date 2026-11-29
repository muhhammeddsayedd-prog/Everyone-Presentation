-- m30b: merging two archive-imported profiles moved their videos with the same archive positions (both start at 1),
-- which the per-person unique position index refuses (found by the live dry run of the m30 cleanup, 8 of 8 pairs).
-- The moved videos now keep their order after the kept person's own videos. Affects "Merge into this profile" and the
-- cleanup alike. Requires m30. Exact-once seam; a second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m30b_target$begin
 if not exists(select 1 from information_schema.columns where table_schema='eps' and table_name='candidate_media' and column_name='duplicate_of_media_id')
 then raise exception 'M30B_REQUIRES_M30';end if;
 if position('source_position=case' in (select prosrc from pg_proc where oid='eps.cast_link_duplicate(uuid,jsonb,text)'::regprocedure))>0 then raise exception 'M30B_ALREADY_APPLIED';end if;
end$m30b_target$;

grant update(source_position) on eps.candidate_media to eps_cast_owner;

create function pg_temp.m30b_patch(p_routine regprocedure,p_old text,p_new text) returns void language plpgsql as $$
declare source text;definition text;begin
 select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n') into source,definition from pg_proc where oid=p_routine;
 if length(source)-length(replace(source,p_old,''))<>length(p_old) then raise exception 'M30B_SEAM_CHANGED %',p_routine;end if;
 if length(definition)-length(replace(definition,source,''))<>length(source) then raise exception 'M30B_DEFINITION_SEAM_CHANGED %',p_routine;end if;
 execute replace(definition,source,replace(source,p_old,p_new));
end$$;
select pg_temp.m30b_patch('eps.cast_link_duplicate(uuid,jsonb,text)',
 ' update eps.candidate_media set candidate_id=target_row.id,row_version=row_version+1 where candidate_id=source_row.id;',
 ' -- m30b: archive positions continue after the kept person''s own (the subquery reads the pre-update snapshot).
 update eps.candidate_media set candidate_id=target_row.id,row_version=row_version+1,
  source_position=case when source_position is null then null else source_position+coalesce((select max(kept.source_position) from eps.candidate_media kept where kept.candidate_id=target_row.id),0) end
  where candidate_id=source_row.id;');

do $m30b_check$begin
 if position('source_position=case' in (select prosrc from pg_proc where oid='eps.cast_link_duplicate(uuid,jsonb,text)'::regprocedure))=0
  or (select pg_get_userbyid(proowner) from pg_proc where oid='eps.cast_link_duplicate(uuid,jsonb,text)'::regprocedure)<>'eps_cast_owner'
 then raise exception 'M30B_READBACK_FAILED';end if;
end$m30b_check$;
