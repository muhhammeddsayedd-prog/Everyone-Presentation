-- m37: editorial template 1.4.4 (one grid page per slot). Additive, forward-only.
--
-- 1.4.4 is 1.4.3 (house portrait framing, optional agency logo) with one page per slot holding everyone on it, Main
-- first, then Options, then Backups, each labelled with their position, in a grid of up to six per row and three rows
-- (eighteen people); more continue on the next page ("Role (2)."). A slot with nobody cast is a silhouette page
-- ("Pending."). Captions under each portrait are the name and the age only ("N years old"); height is no longer
-- printed. The Final lane (m39) is headed "Final Cast." (packages/templates/versions/1.4.4).
-- 1.4.3 and every earlier template, their series, versions, snapshots, manifests, PDFs and links are never rewritten.
--
-- 1. Registers the pinned 1.4.4 template (content hash below, the same nine fonts as 1.4.3).
-- 2. eps.editorial_deck_counts_1_4_4: an independent mirror of composeCastingDeck + deckCounts of 1.4.4 (pages,
--    portraits, silhouettes, logo draws, text regions), using the 1.4.0 role/slot/scene walk and the 1.4.1 caption
--    facts (eps.editorial141_provided). tests/worker/editorial-1-4-4-sql-mirror.test.ts proves it against the composer.
-- 3. Admits 1.4.4 wherever m29 admits 1.4.3: Settings, review, fit request, review capture (presentation context,
--    agency logo and portrait framing), generation (portrait/photo inventory, presentation context, page count),
--    render/export proof (no PDF video links), fit font inventory and the archive-photo pin policy.
-- The Settings default is NOT changed here (the owner selects 1.4.4 in Settings). Requires m39 (presentation lanes);
-- ordered after m40 (user onboarding, which touches no template function).
-- Function bodies are patched with exact-count needles against the post-m39 bodies (CRLF->LF normalised); any other
-- body is refused. A second run is refused (M37_ALREADY_APPLIED).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='120s';

do $m37_target$begin
 if exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.4')
 or to_regprocedure('eps.editorial_deck_counts_1_4_4(jsonb)')is not null
 then raise exception'M37_ALREADY_APPLIED';end if;
 if current_user<>'postgres'then raise exception'M37_TARGET_REQUIRED';end if;
 if not exists(select 1 from pg_constraint where conname='presentation_series_output_type_check'and pg_get_constraintdef(oid)like'%final%')
 then raise exception'M37_REQUIRES_M39';end if;
 if not exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.3'and registered
   and content_sha256='0051035af63207beb07ad8b8b9cb28b8a9ee98cb92e4feb448aee92c85a4b3f5')
 or to_regprocedure('eps.editorial_deck_counts_1_4_3(jsonb)')is null or to_regprocedure('eps.editorial141_provided(jsonb)')is null
 or to_regprocedure('eps.editorial14_has(jsonb)')is null or to_regprocedure('eps.editorial13_trim(text)')is null
 then raise exception'M37_REQUIRES_M29';end if;
 if(select pg_get_expr(polwithcheck,polrelid)from pg_policy where polrelid='eps.presentation_version_assets'::regclass and polname='presentation_pin_insert')
  not like'%ARRAY[''1.4.0''::text, ''1.4.1''::text, ''1.4.2''::text, ''1.4.3''::text]%'then raise exception'M37_PIN_POLICY_PREIMAGE_REQUIRED';end if;
end$m37_target$;

-- 1. Template 1.4.4 registration ------------------------------------------------------------------------------------
insert into eps.presentation_templates(key,version,content_sha256,font_key,font_hashes,registered)
 select key,'1.4.4','fa226dee09cfca83510f70b453d0aab9086ecc617a0b8d46528017121e433bc9',font_key,font_hashes,true
 from eps.presentation_templates where key='everyone-casting'and version='1.4.3';

-- 2. Page counts ------------------------------------------------------------------------------------------------------
-- Pages of one role: [pages, frame draws, placeholder draws, text regions].
-- p_role = {slots:[{note,people:[{pos,draw,cap}]}]}: draw f = portrait, p = silhouette; cap = caption lines (0-2).
-- A slot with people: ceil(n/18) grid pages (heading, subtitle and page number each), one label per person with a
-- position, their caption lines, and the slot note on its last page. A slot with nobody: one silhouette page that
-- always carries a note (the slot note or "Pending."). The role or scene note joins the role's last page note.
create function eps.editorial144_role(p_role jsonb,p_note boolean)returns integer[] language plpgsql immutable security invoker set search_path=''as $$
declare slot jsonb;people integer;chunks integer;pages integer:=0;frames integer:=0;placeholders integer:=0;regions integer:=0;last_note boolean:=false;
 f integer;p integer;labels integer;caps integer;
begin
 for slot in select v from jsonb_array_elements(p_role->'slots')v loop
  people:=jsonb_array_length(slot->'people');
  if people=0 then
   pages:=pages+1;placeholders:=placeholders+1;regions:=regions+4;last_note:=true;
  else
   chunks:=(people+17)/18;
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

create function eps.editorial_deck_counts_1_4_4(p_snapshot jsonb)returns jsonb language plpgsql immutable security invoker set search_path=''as $$
declare slides jsonb;s jsonb;c jsonb;total integer;n integer;roles jsonb:='[]';role_index jsonb:='{}';role_key text;ri integer;si integer;r jsonb;draw text;cap integer;
 scenes jsonb;scene jsonb;occurrence jsonb;scened jsonb:='{}';printed jsonb:='{}';group_sequence text;previous_sequence text;group_items integer:=0;first_group boolean:=true;counts integer[];
 pages integer:=2;frames integer:=0;placeholders integer:=0;regions integer:=0;cover_regions integer:=2;logo_draws integer:=0;
begin
 select coalesce(jsonb_agg(v order by o),'[]'::jsonb)into slides from jsonb_array_elements(p_snapshot->'slides')with ordinality a(v,o)where v->>'kind'<>'cover';
 total:=jsonb_array_length(slides);
 -- Roles in captured order, slots in captured order (a slide without a slot id is its own slot), people with their
 -- drawn picture and caption lines (name, age; each only when provided).
 for n in 0..total-1 loop
  s:=slides->n;c:=p_snapshot->'presentation'->'slides'->n;role_key:=coalesce(s->>'role_id','workspace:'||n);
  if not role_index?role_key then
   role_index:=role_index||jsonb_build_object(role_key,jsonb_array_length(roles));
   roles:=roles||jsonb_build_array(jsonb_build_object('id',s->'role_id','note',eps.editorial14_has(c->'role_note'),'slots','[]'::jsonb));
  end if;
  ri:=(role_index->>role_key)::integer;r:=roles->ri;si:=null;
  if s->>'slot_id'is not null then select(o-1)::integer into si from jsonb_array_elements(r->'slots')with ordinality x(v,o)where v->>'id'=s->>'slot_id'order by o limit 1;end if;
  if si is null then r:=jsonb_set(r,'{slots}',(r->'slots')||jsonb_build_array(jsonb_build_object('id',s->'slot_id','note',eps.editorial14_has(c->'slot_note'),'people','[]'::jsonb)));si:=jsonb_array_length(r->'slots')-1;end if;
  if s->>'kind'='candidate'then
   draw:=case when c->>'picture_state'='intentionally_empty'then'p'when jsonb_typeof(c->'portrait')='object'or jsonb_array_length(s->'frames')>0 then'f'else'p'end;
   cap:=(case when eps.editorial141_provided(s#>'{fields,name_or_id}')then 1 else 0 end)+(case when eps.editorial141_provided(s#>'{fields,age_or_range}')then 1 else 0 end);
   r:=jsonb_set(r,array['slots',si::text,'people'],(r#>array['slots',si::text,'people'])||jsonb_build_array(jsonb_build_object('pos',s->>'position','draw',draw,'cap',cap)));
  end if;
  roles:=jsonb_set(roles,array[ri::text],r);
 end loop;
 scenes:=coalesce(p_snapshot->'presentation'->'scenes','[]'::jsonb);
 if jsonb_array_length(scenes)=0 then
  for r in select v from jsonb_array_elements(roles)v loop
   counts:=eps.editorial144_role(r,(r->>'note')::boolean);pages:=pages+counts[1];frames:=frames+counts[2];placeholders:=placeholders+counts[3];regions:=regions+counts[4];
  end loop;
 else
  for scene in select v from jsonb_array_elements(scenes)v loop for occurrence in select v from jsonb_array_elements(scene->'occurrences')v loop
   if occurrence->>'deck_placement'<>'hidden'and role_index?(occurrence->>'role_id')then scened:=scened||jsonb_build_object(occurrence->>'role_id',true);end if;
  end loop;end loop;
  -- Roles no scene prints come first, without a divider.
  for r in select v from jsonb_array_elements(roles)v loop
   if r->>'id'is null or not scened?(r->>'id')then counts:=eps.editorial144_role(r,(r->>'note')::boolean);pages:=pages+counts[1];frames:=frames+counts[2];placeholders:=placeholders+counts[3];regions:=regions+counts[4];end if;
  end loop;
  -- Divider groups: consecutive scenes with one non-blank sequence label share one divider.
  for scene in select v from jsonb_array_elements(scenes)v loop
   group_sequence:=nullif(eps.editorial13_trim(scene->>'sequence_label'),'');
   if first_group or group_sequence is null or group_sequence is distinct from previous_sequence then
    if group_items>0 then pages:=pages+1;regions:=regions+2;end if;group_items:=0;
   end if;
   first_group:=false;previous_sequence:=group_sequence;
   for occurrence in select v from jsonb_array_elements(scene->'occurrences')v loop
    if not role_index?(occurrence->>'role_id')or occurrence->>'deck_placement'='hidden'then continue;end if;
    if occurrence->>'deck_placement'='auto'then
     if printed?(occurrence->>'role_id')then continue;end if;printed:=printed||jsonb_build_object(occurrence->>'role_id',true);
    end if;
    r:=roles->((role_index->>(occurrence->>'role_id'))::integer);
    counts:=eps.editorial144_role(r,eps.editorial14_has(occurrence->'presentation_note')or(r->>'note')::boolean);
    pages:=pages+counts[1];frames:=frames+counts[2];placeholders:=placeholders+counts[3];regions:=regions+counts[4];group_items:=group_items+1;
   end loop;
  end loop;
  if group_items>0 then pages:=pages+1;regions:=regions+2;end if;
 end if;
 if eps.editorial14_has(p_snapshot#>'{presentation,cover_note}')then cover_regions:=cover_regions+1;end if;
 if p_snapshot#>>'{cover,logo_asset_id}'is not null then logo_draws:=1;
 elsif coalesce(p_snapshot#>>'{cover,client_name}','')<>''then cover_regions:=cover_regions+1;end if;
 if p_snapshot#>>'{cover,agency_logo_asset_id}'is not null then logo_draws:=logo_draws+1;end if;
 return jsonb_build_object('pages',pages,'width_css_px',1920,'height_css_px',1080,'width_points',1440,'height_points',810,
  'candidate_fields',0,'frame_draws',frames,'logo_draws',logo_draws,'placeholder_draws',placeholders,'video_links',0,
  'text_regions',cover_regions+regions+1);
end$$;
-- Pure security-invoker helpers: callers get exactly the execute rights held on the 1.4.3 counts.
do $m37_grants$declare grantee record;fn text;begin
 foreach fn in array array['eps.editorial144_role(jsonb,boolean)','eps.editorial_deck_counts_1_4_4(jsonb)']loop
  execute format('revoke all on function %s from public',fn);
  for grantee in select distinct pg_get_userbyid(a.grantee)as name from pg_proc p,aclexplode(p.proacl)a
   where p.oid='eps.editorial_deck_counts_1_4_3(jsonb)'::regprocedure and a.privilege_type='EXECUTE'and a.grantee<>0 and a.grantee<>'postgres'::regrole loop
   execute format('grant execute on function %s to %I',fn,grantee.name);
  end loop;
 end loop;
end$m37_grants$;

-- Generation may pin an archive photo into a 1.4.0-1.4.4 version only.
alter policy presentation_pin_insert on eps.presentation_version_assets with check((asset_kind=any(array['client_logo','candidate_frame','candidate_video'])
  or asset_kind='candidate_photo'and exists(select 1 from eps.presentation_versions p where p.id=presentation_version_assets.version_id and p.snapshot#>>'{template,version}'in('1.4.0','1.4.1','1.4.2','1.4.3','1.4.4')))
 and exists(select 1 from eps.presentation_versions v where v.id=presentation_version_assets.version_id and eps.presentation_scope(v.workspace_id,true)and v.status='queued'));

-- 3. Function patches: admit 1.4.4 wherever 1.4.3 is admitted ----------------------------------------------------
do $m37_forward$
declare item record;source text;definition text;replacement text;found integer;
begin
 for item in select * from(values
  -- Review capture: 1.4.4 is an editorial template with the presentation context, the agency logo and framing.
  ('eps.review_snapshot_data(uuid,uuid,text)',1,$n$series.template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3')then$n$,$r$series.template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3','1.4.4')then$r$),
  ('eps.review_snapshot_data(uuid,uuid,text)',1,$n$ if series.template_version in('1.4.0','1.4.1','1.4.2','1.4.3')then$n$,$r$ if series.template_version in('1.4.0','1.4.1','1.4.2','1.4.3','1.4.4')then$r$),
  ('eps.review_snapshot_data(uuid,uuid,text)',2,$n$series.template_version in('1.4.2','1.4.3')and$n$,$r$series.template_version in('1.4.2','1.4.3','1.4.4')and$r$),
  ('eps.review_presentation_1_4(uuid,eps.presentation_series,jsonb)',1,$n$if p_series.template_version='1.4.3'then$n$,$r$if p_series.template_version in('1.4.3','1.4.4')then$r$),
  -- Generation: admitted, portraits/photos pinned, presentation context frozen, page count from the 1.4.4 mirror.
  ('public.eps_generate_version(uuid,jsonb,text)',1,$n$series.template_version not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3')then$n$,
   $r$series.template_version not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3','1.4.4')then$r$),
  ('public.eps_generate_version(uuid,jsonb,text)',3,$n$series.template_version in('1.4.0','1.4.1','1.4.2','1.4.3')$n$,$r$series.template_version in('1.4.0','1.4.1','1.4.2','1.4.3','1.4.4')$r$),
  ('public.eps_generate_version(uuid,jsonb,text)',1,$n$when series.template_version='1.4.3'then(eps.editorial_deck_counts_1_4_3(snapshot)->>'pages')::integer else$n$,
   $r$when series.template_version='1.4.3'then(eps.editorial_deck_counts_1_4_3(snapshot)->>'pages')::integer when series.template_version='1.4.4'then(eps.editorial_deck_counts_1_4_4(snapshot)->>'pages')::integer else$r$),
  ('public.eps_update_settings(jsonb,text)',1,$n$p_input->>'template_version'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3')$n$,$r$p_input->>'template_version'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3','1.4.4')$r$),
  ('public.eps_get_workspace_review(uuid,uuid,text)',1,$n$review#>>'{template,version}'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3')then$n$,$r$review#>>'{template,version}'not in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3','1.4.4')then$r$),
  ('public.eps_request_workspace_review_fit(uuid,uuid,jsonb,text)',1,$n$template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3'))then$n$,$r$template_version in('1.1.0','1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3','1.4.4'))then$r$),
  -- Render/publish/export proof from the 1.4.4 mirror; 1.4.4 PDFs carry no original-video links.
  ('eps.presentation_validate_result(eps.jobs,jsonb)',1,$n$when'1.4.3'then eps.editorial_deck_counts_1_4_3(version.snapshot)end;$n$,$r$when'1.4.3'then eps.editorial_deck_counts_1_4_3(version.snapshot)when'1.4.4'then eps.editorial_deck_counts_1_4_4(version.snapshot)end;$r$),
  ('eps.presentation_validate_result(eps.jobs,jsonb)',1,$n$in('1.4.0','1.4.1','1.4.2','1.4.3')then video_count:=0;link_hash:=$n$,$r$in('1.4.0','1.4.1','1.4.2','1.4.3','1.4.4')then video_count:=0;link_hash:=$r$),
  ('eps.export_validate_result(eps.jobs,jsonb)',1,$n$when'1.4.3'then eps.editorial_deck_counts_1_4_3(version.snapshot)end;$n$,$r$when'1.4.3'then eps.editorial_deck_counts_1_4_3(version.snapshot)when'1.4.4'then eps.editorial_deck_counts_1_4_4(version.snapshot)end;$r$),
  ('eps.export_validate_result(eps.jobs,jsonb)',1,$n$in('1.4.0','1.4.1','1.4.2','1.4.3')then video_count:=0;end if;$n$,$r$in('1.4.0','1.4.1','1.4.2','1.4.3','1.4.4')then video_count:=0;end if;$r$),
  ('eps.review_validate_fit(eps.jobs,jsonb)',1,$n$in('1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3')then 9 else 6 end$n$,$r$in('1.2.0','1.3.0','1.4.0','1.4.1','1.4.2','1.4.3','1.4.4')then 9 else 6 end$r$)
 )v(signature,expected,needle,patch)loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=item.signature::regprocedure;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>item.expected or position(item.patch in source)>0 then raise exception'M37_ANCHOR_REQUIRED:%:%:%',item.signature,found,left(item.needle,60);end if;
  replacement:=replace(source,item.needle,item.patch);execute replace(definition,source,replacement);
 end loop;
end$m37_forward$;

-- Readback: every body that admits 1.4.3 admits 1.4.4; nine templates are registered with 1.4.3 unchanged; the
-- Settings default is untouched; the pin policy admits 1.4.4 photos; nothing new is executable by PUBLIC.
do $m37_readback$begin
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('eps','public')
   and p.prosrc like'%''1.4.3''%'and p.prosrc not like'%''1.4.4''%')
 or(select count(*)from eps.presentation_templates where key='everyone-casting'and registered)<>9
 or not exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.3'and registered and content_sha256='0051035af63207beb07ad8b8b9cb28b8a9ee98cb92e4feb448aee92c85a4b3f5')
 or not exists(select 1 from eps.presentation_templates a join eps.presentation_templates b on b.key=a.key and b.version='1.4.3'
   where a.key='everyone-casting'and a.version='1.4.4'and a.registered and a.content_sha256='fa226dee09cfca83510f70b453d0aab9086ecc617a0b8d46528017121e433bc9'and a.font_hashes=b.font_hashes and a.font_key=b.font_key)
 or(select template_version from eps.app_settings where singleton)='1.4.4'
 or(select pg_get_expr(polwithcheck,polrelid)from pg_policy where polrelid='eps.presentation_version_assets'::regclass and polname='presentation_pin_insert')not like'%''1.4.4''%'
 or has_function_privilege('public','eps.editorial_deck_counts_1_4_4(jsonb)','EXECUTE')
 or has_function_privilege('public','eps.editorial144_role(jsonb,boolean)','EXECUTE')
 then raise exception'M37_READBACK_FAILED';end if;
end$m37_readback$;
