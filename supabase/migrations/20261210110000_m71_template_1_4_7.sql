-- m71 (cycle 15): editorial template 1.4.7, position labels in the Final lane only. Additive, forward-only.
--
-- 1.4.7 is 1.4.6 with three changes (owner request 2026-12-10; packages/templates/versions/1.4.7):
--   a. Option / Main / Backup print above each portrait only in the Final lane (stored output_type 'final'). In the
--      other lanes (stored 'shortlist' = everyone, "Selection" in the app; 'selection' = the picked people,
--      "Shortlist" in the app) no label row is drawn and the portrait takes the freed room (layouts.ts slotGrid).
--   b. The name under each portrait is a little smaller (30 on one row, was 35; 21 on two rows, was 24).
--   c. The name prints short: first + last word of the full name (compose-casting.ts shortName).
-- Only (a) changes a proof count: a page outside Final has one text region fewer per labelled person.
-- 1.4.6 and every earlier template, their series, versions, snapshots, manifests, PDFs and links are never rewritten.
--
-- 1. Registers the pinned 1.4.7 template (content hash below, the same nine fonts as 1.4.6).
-- 2. eps.editorial147_role: eps.editorial146_role with the position labels counted only when p_labels;
--    eps.editorial_deck_counts_1_4_7: the live eps.editorial_deck_counts_1_4_6 body calling it with
--    p_labels = (snapshot cover.output_type = 'final'). tests/worker/editorial-1-4-7-sql-mirror.test.ts proves it
--    against the composer in every lane.
-- 3. Admits 1.4.7 wherever 1.4.6 is admitted. Every function body in eps/public that names '1.4.6' is read at apply
--    time (pg_get_functiondef) and patched by pattern, so it applies on top of whichever later migrations are live
--    (including 20261210100000_m70_guest_copies, which may redefine eps.guest_presentation_1_4 and
--    eps.guest_presentation_clean with copies for 1.4.5/1.4.6: their lists then gain 1.4.7 here too):
--      a version list ending in '1.4.6' (in(...) or array[...]) -> the same list with '1.4.7'
--      when'1.4.6'then <1.4.6 counts>          -> followed by when'1.4.7'then <1.4.7 counts>
--      when series.template_version='1.4.6'... -> followed by the same clause for 1.4.7
--    and the archive-photo pin policy. Readback: every patched body names '1.4.7' exactly as often as '1.4.6'
--    (any other form of '1.4.6' is refused, nothing is half-admitted).
-- The Settings default is NOT changed here (selecting 1.4.7 for new series is a release step, after the worker
-- that composes 1.4.7 is live).
-- Apply after 20261208180000 (m69) and 20261210100000 (m70, when present). A second run is refused (M71_ALREADY_APPLIED).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m71_target$begin
 if exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.7')
 or to_regprocedure('eps.editorial_deck_counts_1_4_7(jsonb)')is not null or to_regprocedure('eps.editorial147_role(boolean,jsonb,boolean)')is not null
 then raise exception'M71_ALREADY_APPLIED';end if;
 if current_user<>'postgres'then raise exception'M71_TARGET_REQUIRED';end if;
 if not exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.6'and registered
   and content_sha256='2267b8f85bb8ca2d749641b3b132b0cb5abf7051d9258935ae63419737955e73')
 or to_regprocedure('eps.editorial_deck_counts_1_4_6(jsonb)')is null or to_regprocedure('eps.editorial146_role(jsonb,boolean)')is null
 then raise exception'M71_REQUIRES_M69';end if;
 if(select pg_get_expr(polwithcheck,polrelid)from pg_policy where polrelid='eps.presentation_version_assets'::regclass and polname='presentation_pin_insert')
  not like'%''1.4.5''::text, ''1.4.6''::text]%'then raise exception'M71_PIN_POLICY_PREIMAGE_REQUIRED';end if;
end$m71_target$;

-- 1. Template 1.4.7 registration ------------------------------------------------------------------------------------
insert into eps.presentation_templates(key,version,content_sha256,font_key,font_hashes,registered)
 select key,'1.4.7','c7e1b96c1e197c8eb34fd0ade6dc939ccc670bf9a8e3bef7a5da0c21d554e3c5',font_key,font_hashes,true
 from eps.presentation_templates where key='everyone-casting'and version='1.4.6';

-- 2. Page counts ------------------------------------------------------------------------------------------------------
-- One role's 1.4.7 pages, frames, placeholders and text regions: eps.editorial146_role (twelve people a page) with
-- the position labels counted only on labelled (Final) pages.
create function eps.editorial147_role(p_labels boolean,p_role jsonb,p_note boolean)returns integer[] language plpgsql immutable security invoker set search_path=''as $$
declare slot jsonb;people integer;chunks integer;pages integer:=0;frames integer:=0;placeholders integer:=0;regions integer:=0;last_note boolean:=false;
 f integer;p integer;labels integer;caps integer;
begin
 for slot in select v from jsonb_array_elements(p_role->'slots')v loop
  people:=jsonb_array_length(slot->'people');
  if people=0 then
   pages:=pages+1;placeholders:=placeholders+1;regions:=regions+4;last_note:=true;
  else
   chunks:=(people+11)/12;
   select count(*)filter(where v->>'draw'='f'),count(*)filter(where v->>'draw'<>'f'),count(*)filter(where coalesce(v->>'pos','')<>''),coalesce(sum((v->>'cap')::integer),0)
    into f,p,labels,caps from jsonb_array_elements(slot->'people')v;
   if not coalesce(p_labels,false)then labels:=0;end if;
   last_note:=coalesce((slot->>'note')::boolean,false);
   pages:=pages+chunks;frames:=frames+f;placeholders:=placeholders+p;
   regions:=regions+3*chunks+labels+caps+case when last_note then 1 else 0 end;
  end if;
 end loop;
 if pages=0 then return array[1,0,1,4];end if;
 if p_note and not last_note then regions:=regions+1;end if;
 return array[pages,frames,placeholders,regions];
end$$;
-- The 1.4.7 deck counts: the live 1.4.6 body (copies, scenes, cover) with the 1.4.7 role pages, labelled only when the
-- frozen cover's lane is Final.
do $m71_counts$declare definition text;found integer;begin
 definition:=replace(pg_get_functiondef('eps.editorial_deck_counts_1_4_6(jsonb)'::regprocedure),E'\r\n',E'\n');
 found:=(length(definition)-length(replace(definition,'eps.editorial146_role(r,','')))/length('eps.editorial146_role(r,');
 if found<>3 or position('eps.editorial_deck_counts_1_4_6(' in definition)=0
 or(length(definition)-length(replace(definition,'eps.editorial146_role(','')))/length('eps.editorial146_role(')<>3
 then raise exception'M71_COUNTS_PREIMAGE_REQUIRED:%',found;end if;
 definition:=replace(replace(definition,'eps.editorial_deck_counts_1_4_6(','eps.editorial_deck_counts_1_4_7('),
  'eps.editorial146_role(r,','eps.editorial147_role(coalesce(p_snapshot#>>''{cover,output_type}'','''')=''final'',r,');
 execute definition;
end$m71_counts$;
-- Pure security-invoker helpers: callers get exactly the execute rights held on the 1.4.6 counts.
do $m71_grants$declare grantee record;fn text;begin
 foreach fn in array array['eps.editorial147_role(boolean,jsonb,boolean)','eps.editorial_deck_counts_1_4_7(jsonb)']loop
  execute format('revoke all on function %s from public',fn);
  for grantee in select distinct pg_get_userbyid(a.grantee)as name from pg_proc p,aclexplode(p.proacl)a
   where p.oid='eps.editorial_deck_counts_1_4_6(jsonb)'::regprocedure and a.privilege_type='EXECUTE'and a.grantee<>0 and a.grantee<>'postgres'::regrole loop
   execute format('grant execute on function %s to %I',fn,grantee.name);
  end loop;
 end loop;
end$m71_grants$;

-- Generation may pin an archive photo into a 1.4.0-1.4.7 version only.
alter policy presentation_pin_insert on eps.presentation_version_assets with check((asset_kind=any(array['client_logo','candidate_frame','candidate_video'])
  or asset_kind='candidate_photo'and exists(select 1 from eps.presentation_versions p where p.id=presentation_version_assets.version_id and p.snapshot#>>'{template,version}'in('1.4.0','1.4.1','1.4.2','1.4.3','1.4.4','1.4.5','1.4.6','1.4.7')))
 and exists(select 1 from eps.presentation_versions v where v.id=presentation_version_assets.version_id and eps.presentation_scope(v.workspace_id,true)and v.status='queued'));

-- 3. Function patches: admit 1.4.7 wherever 1.4.6 is admitted ----------------------------------------------------
do $m71_forward$
declare item record;source text;definition text;replacement text;patched integer:=0;names text:='';
begin
 for item in select p.oid,p.oid::regprocedure::text as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname in('eps','public')and p.prosrc like'%''1.4.6''%'order by 2 loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=item.oid;
  if position('''1.4.7''' in source)>0 then raise exception'M71_ALREADY_ADMITS:%',item.signature;end if;
  replacement:=replace(source,'''1.4.6'')','''1.4.6'',''1.4.7'')');
  replacement:=replace(replacement,'''1.4.6'']','''1.4.6'',''1.4.7'']');
  replacement:=replace(replacement,'when''1.4.6''then eps.editorial_deck_counts_1_4_6(version.snapshot)',
   'when''1.4.6''then eps.editorial_deck_counts_1_4_6(version.snapshot)when''1.4.7''then eps.editorial_deck_counts_1_4_7(version.snapshot)');
  replacement:=replace(replacement,'when series.template_version=''1.4.6''then(eps.editorial_deck_counts_1_4_6(snapshot)->>''pages'')::integer',
   'when series.template_version=''1.4.6''then(eps.editorial_deck_counts_1_4_6(snapshot)->>''pages'')::integer when series.template_version=''1.4.7''then(eps.editorial_deck_counts_1_4_7(snapshot)->>''pages'')::integer');
  -- Every '1.4.6' must now have its '1.4.7' twin: an unknown form is refused rather than half-admitted.
  if(length(replacement)-length(replace(replacement,'''1.4.6''','')))<>(length(replacement)-length(replace(replacement,'''1.4.7''','')))
  then raise exception'M71_UNKNOWN_FORM:%',item.signature;end if;
  if position(source in definition)=0 then raise exception'M71_DEFINITION_MISMATCH:%',item.signature;end if;
  execute replace(definition,source,replacement);patched:=patched+1;names:=names||' '||item.signature;
 end loop;
 if patched<8 then raise exception'M71_TOO_FEW_PATCHED:%',patched;end if;
 raise notice'm71 admitted 1.4.7 in % functions:%',patched,names;
end$m71_forward$;

-- Readback: every body that names '1.4.6' names '1.4.7' as often; 1.4.6 is unchanged and 1.4.7 carries its fonts;
-- the Settings default is untouched; the pin policy admits 1.4.7 photos; nothing new is executable by PUBLIC; the
-- 1.4.7 counts label only Final pages.
do $m71_readback$declare probe jsonb;final_counts jsonb;other_counts jsonb;begin
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('eps','public')
   and p.prosrc like'%''1.4.6''%'and(length(p.prosrc)-length(replace(p.prosrc,'''1.4.6''','')))<>(length(p.prosrc)-length(replace(p.prosrc,'''1.4.7''',''))))
 or exists(select 1 from pg_policy where(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),''))like'%''1.4.6''%'
   and(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),''))not like'%''1.4.7''%')
 or not exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.6'and registered and content_sha256='2267b8f85bb8ca2d749641b3b132b0cb5abf7051d9258935ae63419737955e73')
 or not exists(select 1 from eps.presentation_templates a join eps.presentation_templates b on b.key=a.key and b.version='1.4.6'
   where a.key='everyone-casting'and a.version='1.4.7'and a.registered and a.content_sha256='c7e1b96c1e197c8eb34fd0ade6dc939ccc670bf9a8e3bef7a5da0c21d554e3c5'and a.font_hashes=b.font_hashes and a.font_key=b.font_key)
 or(select template_version from eps.app_settings where singleton)='1.4.7'
 or has_function_privilege('public','eps.editorial_deck_counts_1_4_7(jsonb)','EXECUTE')
 or has_function_privilege('public','eps.editorial147_role(boolean,jsonb,boolean)','EXECUTE')
 then raise exception'M71_READBACK_FAILED';end if;
 -- One slot with a labelled Main and Option: Final has two text regions more than Selection; pages and frames agree.
 probe:=jsonb_build_object('cover',jsonb_build_object('output_type','final','project_name','x'),'presentation','{}'::jsonb,'slides',jsonb_build_array(jsonb_build_object('kind','cover'),
  jsonb_build_object('kind','candidate','role_id','00000000-0000-4000-8000-000000000001','slot_id','00000000-0000-4000-8000-000000000002','position','main','frames','[]'::jsonb,'fields',jsonb_build_object('name_or_id','A')),
  jsonb_build_object('kind','candidate','role_id','00000000-0000-4000-8000-000000000001','slot_id','00000000-0000-4000-8000-000000000002','position','option','frames','[]'::jsonb,'fields',jsonb_build_object('name_or_id','B'))));
 final_counts:=eps.editorial_deck_counts_1_4_7(probe);
 other_counts:=eps.editorial_deck_counts_1_4_7(jsonb_set(probe,'{cover,output_type}','"shortlist"'));
 if(final_counts->>'text_regions')::integer-(other_counts->>'text_regions')::integer<>2 or final_counts->'pages'<>other_counts->'pages'
 or eps.editorial_deck_counts_1_4_6(probe)->'text_regions'<>final_counts->'text_regions'
 then raise exception'M71_COUNTS_READBACK_FAILED:% %',final_counts,other_counts;end if;
end$m71_readback$;
