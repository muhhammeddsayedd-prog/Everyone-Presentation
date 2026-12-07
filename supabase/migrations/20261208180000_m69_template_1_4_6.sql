-- m69 (work package E): editorial template 1.4.6, the fixed-gap slot grid. Additive, forward-only.
--
-- 1.4.6 is 1.4.5 with one change, the slot grid geometry (packages/templates/versions/1.4.6/layouts.ts slotGrid;
-- owner decision 2026-12-07): one row up to four people, two balanced rows up to twelve, portraits 300 wide on one
-- row and 257 on two (a small size change only), one 6-unit gap between neighbouring portraits at every count, the
-- block centred. A slot with more than twelve people continues on the next page with the same title (1.4.4/1.4.5:
-- eighteen in three rows), so only the page split of the page-count mirror changes.
-- 1.4.5 and every earlier template, their series, versions, snapshots, manifests, PDFs and links are never rewritten.
--
-- 1. Registers the pinned 1.4.6 template (content hash below, the same nine fonts as 1.4.5).
-- 2. eps.editorial146_role: eps.editorial144_role with twelve people a page; eps.editorial_deck_counts_1_4_6: the
--    live eps.editorial_deck_counts_1_4_5 body calling it. tests/worker/editorial-1-4-6-sql-mirror.test.ts proves it
--    against the composer.
-- 3. Admits 1.4.6 wherever 1.4.5 is admitted. Every function body in eps/public that names '1.4.5' is patched by
--    pattern, not by exact preimage, so it applies on top of whichever of m63-m68 are live:
--      a version list ending in '1.4.5'        -> the same list with '1.4.6'
--      when'1.4.5'then <1.4.5 counts>          -> followed by when'1.4.6'then <1.4.6 counts>
--      when series.template_version='1.4.5'... -> followed by the same clause for 1.4.6
--      p_series.template_version='1.4.5'then   -> p_series.template_version in('1.4.5','1.4.6')then
--    and the archive-photo pin policy. Readback: every patched body names '1.4.6' exactly as often as '1.4.5'
--    (any other form of '1.4.5' is refused, nothing is half-admitted).
-- The Settings default is NOT changed here (selecting 1.4.6 for new series is a release step).
-- Apply after 20261207150000 (m68). A second run is refused (M69_ALREADY_APPLIED).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m69_target$begin
 if exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.6')
 or to_regprocedure('eps.editorial_deck_counts_1_4_6(jsonb)')is not null or to_regprocedure('eps.editorial146_role(jsonb,boolean)')is not null
 then raise exception'M69_ALREADY_APPLIED';end if;
 if current_user<>'postgres'then raise exception'M69_TARGET_REQUIRED';end if;
 if not exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.5'and registered
   and content_sha256='c503ecc95927748f42c6fb7b278f1dd093eb39db6eb76b2e5b70201a1069b7d0')
 or to_regprocedure('eps.editorial_deck_counts_1_4_5(jsonb)')is null or to_regprocedure('eps.editorial144_role(jsonb,boolean)')is null
 then raise exception'M69_REQUIRES_M41B';end if;
 if(select pg_get_expr(polwithcheck,polrelid)from pg_policy where polrelid='eps.presentation_version_assets'::regclass and polname='presentation_pin_insert')
  not like'%''1.4.4''::text, ''1.4.5''::text]%'then raise exception'M69_PIN_POLICY_PREIMAGE_REQUIRED';end if;
end$m69_target$;

-- 1. Template 1.4.6 registration ------------------------------------------------------------------------------------
insert into eps.presentation_templates(key,version,content_sha256,font_key,font_hashes,registered)
 select key,'1.4.6','2267b8f85bb8ca2d749641b3b132b0cb5abf7051d9258935ae63419737955e73',font_key,font_hashes,true
 from eps.presentation_templates where key='everyone-casting'and version='1.4.5';

-- 2. Page counts ------------------------------------------------------------------------------------------------------
-- One role's 1.4.6 pages, frames, placeholders and text regions: eps.editorial144_role with twelve people a page.
create function eps.editorial146_role(p_role jsonb,p_note boolean)returns integer[] language plpgsql immutable security invoker set search_path=''as $$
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
   last_note:=coalesce((slot->>'note')::boolean,false);
   pages:=pages+chunks;frames:=frames+f;placeholders:=placeholders+p;
   regions:=regions+3*chunks+labels+caps+case when last_note then 1 else 0 end;
  end if;
 end loop;
 if pages=0 then return array[1,0,1,4];end if;
 if p_note and not last_note then regions:=regions+1;end if;
 return array[pages,frames,placeholders,regions];
end$$;
-- The 1.4.6 deck counts: the live 1.4.5 body (copies, scenes, cover) with the 1.4.6 role pages.
do $m69_counts$declare definition text;found integer;begin
 definition:=replace(pg_get_functiondef('eps.editorial_deck_counts_1_4_5(jsonb)'::regprocedure),E'\r\n',E'\n');
 found:=(length(definition)-length(replace(definition,'eps.editorial144_role(','')))/length('eps.editorial144_role(');
 if found<>3 or position('eps.editorial_deck_counts_1_4_5(' in definition)=0 then raise exception'M69_COUNTS_PREIMAGE_REQUIRED:%',found;end if;
 definition:=replace(replace(definition,'eps.editorial_deck_counts_1_4_5(','eps.editorial_deck_counts_1_4_6('),'eps.editorial144_role(','eps.editorial146_role(');
 execute definition;
end$m69_counts$;
-- Pure security-invoker helpers: callers get exactly the execute rights held on the 1.4.5 counts.
do $m69_grants$declare grantee record;fn text;begin
 foreach fn in array array['eps.editorial146_role(jsonb,boolean)','eps.editorial_deck_counts_1_4_6(jsonb)']loop
  execute format('revoke all on function %s from public',fn);
  for grantee in select distinct pg_get_userbyid(a.grantee)as name from pg_proc p,aclexplode(p.proacl)a
   where p.oid='eps.editorial_deck_counts_1_4_5(jsonb)'::regprocedure and a.privilege_type='EXECUTE'and a.grantee<>0 and a.grantee<>'postgres'::regrole loop
   execute format('grant execute on function %s to %I',fn,grantee.name);
  end loop;
 end loop;
end$m69_grants$;

-- Generation may pin an archive photo into a 1.4.0-1.4.6 version only.
alter policy presentation_pin_insert on eps.presentation_version_assets with check((asset_kind=any(array['client_logo','candidate_frame','candidate_video'])
  or asset_kind='candidate_photo'and exists(select 1 from eps.presentation_versions p where p.id=presentation_version_assets.version_id and p.snapshot#>>'{template,version}'in('1.4.0','1.4.1','1.4.2','1.4.3','1.4.4','1.4.5','1.4.6')))
 and exists(select 1 from eps.presentation_versions v where v.id=presentation_version_assets.version_id and eps.presentation_scope(v.workspace_id,true)and v.status='queued'));

-- 3. Function patches: admit 1.4.6 wherever 1.4.5 is admitted ----------------------------------------------------
do $m69_forward$
declare item record;source text;definition text;replacement text;patched integer:=0;
begin
 for item in select p.oid,p.oid::regprocedure::text as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname in('eps','public')and p.prosrc like'%''1.4.5''%'order by 2 loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=item.oid;
  if position('''1.4.6''' in source)>0 then raise exception'M69_ALREADY_ADMITS:%',item.signature;end if;
  replacement:=replace(source,'''1.4.5'')','''1.4.5'',''1.4.6'')');
  replacement:=replace(replacement,'when''1.4.5''then eps.editorial_deck_counts_1_4_5(version.snapshot)',
   'when''1.4.5''then eps.editorial_deck_counts_1_4_5(version.snapshot)when''1.4.6''then eps.editorial_deck_counts_1_4_6(version.snapshot)');
  replacement:=replace(replacement,'when series.template_version=''1.4.5''then(eps.editorial_deck_counts_1_4_5(snapshot)->>''pages'')::integer',
   'when series.template_version=''1.4.5''then(eps.editorial_deck_counts_1_4_5(snapshot)->>''pages'')::integer when series.template_version=''1.4.6''then(eps.editorial_deck_counts_1_4_6(snapshot)->>''pages'')::integer');
  replacement:=replace(replacement,'p_series.template_version=''1.4.5''then','p_series.template_version in(''1.4.5'',''1.4.6'')then');
  -- Every '1.4.5' must now have its '1.4.6' twin: an unknown form is refused rather than half-admitted.
  if(length(replacement)-length(replace(replacement,'''1.4.5''','')))<>(length(replacement)-length(replace(replacement,'''1.4.6''','')))
  then raise exception'M69_UNKNOWN_FORM:%',item.signature;end if;
  if position(source in definition)=0 then raise exception'M69_DEFINITION_MISMATCH:%',item.signature;end if;
  execute replace(definition,source,replacement);patched:=patched+1;
 end loop;
 if patched<8 then raise exception'M69_TOO_FEW_PATCHED:%',patched;end if;
 raise notice'm69 admitted 1.4.6 in % functions',patched;
end$m69_forward$;

-- Readback: every body that names '1.4.5' names '1.4.6' as often; twelve templates are registered with 1.4.5
-- unchanged; the Settings default is untouched; the pin policy admits 1.4.6 photos; nothing new is executable by PUBLIC.
do $m69_readback$begin
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('eps','public')
   and p.prosrc like'%''1.4.5''%'and(length(p.prosrc)-length(replace(p.prosrc,'''1.4.5''','')))<>(length(p.prosrc)-length(replace(p.prosrc,'''1.4.6''',''))))
 or exists(select 1 from pg_policy where(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),''))like'%''1.4.5''%'
   and(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),''))not like'%''1.4.6''%')
 or not exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.5'and registered and content_sha256='c503ecc95927748f42c6fb7b278f1dd093eb39db6eb76b2e5b70201a1069b7d0')
 or not exists(select 1 from eps.presentation_templates a join eps.presentation_templates b on b.key=a.key and b.version='1.4.5'
   where a.key='everyone-casting'and a.version='1.4.6'and a.registered and a.content_sha256='2267b8f85bb8ca2d749641b3b132b0cb5abf7051d9258935ae63419737955e73'and a.font_hashes=b.font_hashes and a.font_key=b.font_key)
 or(select template_version from eps.app_settings where singleton)='1.4.6'
 or has_function_privilege('public','eps.editorial_deck_counts_1_4_6(jsonb)','EXECUTE')
 or has_function_privilege('public','eps.editorial146_role(jsonb,boolean)','EXECUTE')
 then raise exception'M69_READBACK_FAILED';end if;
end$m69_readback$;
