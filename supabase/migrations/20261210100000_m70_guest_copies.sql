-- m70 (cycle 15): guest review links show template 1.4.5+ presentations again. Additive, forward-only.
--
-- Since m41 (Copies) a 1.4.5 review/snapshot freezes presentation.copies = [{copy_id,title,subtitle,slot_ids}], and m69
-- admitted 1.4.6 there too. The shared presentation context parser (packages/domain/src/presentation-context.ts)
-- requires that `copies` key, exactly, for 1.4.5 and 1.4.6. The guest projection eps.guest_presentation_1_4 (m19)
-- rebuilds the presentation object with only cover_note/slides/scenes, so every guest view of a 1.4.5/1.4.6 version
-- (live lane, held snapshot, rendered version) failed the parser and the guest saw 503 DEPENDENCY_UNAVAILABLE
-- "The review service returned an invalid response". Earlier templates were unaffected.
--
-- 1. eps.guest_presentation_copies(snapshot): the guest form of presentation.copies, given only for the template
--    versions that carry it. Guests never see internal ids (m19/m44), so:
--      * a slot id becomes 'slot-' || the order of the first captured slide of that slot (same rule as the role keys
--        'r' || first slide order); the guest renderer (apps/web/components/guest/live-model.ts guestDeckReview)
--        maps it back to that slide's slot, so Copy title pages and pulled-together slots print as in the PDF;
--      * slot ids that are in no slide of this version are dropped (another lane's or a hidden slot: they print
--        nothing), a copy left without slots is dropped, a slot listed twice keeps its first copy (the composer's rule);
--      * copy ids become 'c1', 'c2', ... in the frozen copy order; title and subtitle are kept (they print).
--    The version list is written as in('1.4.5','1.4.6') so a later template migration that extends version lists by
--    pattern (m69 style) admits its version here too.
-- 2. eps.guest_presentation_1_4: the live body (md5 pinned below) with the copies merged into the presentation object.
--    Owner, grants and every other key are unchanged; eps.guest_version_dto and eps.guest_presentation_clean are not
--    touched (clean only strips slide ids; copies are already masked).
-- Snapshots, manifests, PDFs and links are never rewritten. A second run is refused (M70_ALREADY_APPLIED).
-- Apply after 20261209110000 (wpj auto frames). tests/db/cycle15/m70-guest-copies.sql checks it on a replica.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m70_target$begin
 if to_regprocedure('eps.guest_presentation_copies(jsonb)')is not null then raise exception'M70_ALREADY_APPLIED';end if;
 if current_user<>'postgres'then raise exception'M70_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.guest_presentation_1_4(jsonb)')is null or to_regprocedure('eps.guest_presentation_clean(jsonb)')is null
 or not exists(select 1 from eps.presentation_templates where key='everyone-casting'and version='1.4.6'and registered)
 then raise exception'M70_REQUIRES_M69';end if;
 if(select md5(replace(prosrc,chr(13),''))from pg_proc where oid='eps.guest_presentation_1_4(jsonb)'::regprocedure)<>'0ca55550f3f502ea41d0b83812b1ee50'
 then raise exception'M70_TARGET_CHANGED';end if;
end$m70_target$;

-- 1. Guest copies ---------------------------------------------------------------------------------------------------
create function eps.guest_presentation_copies(p_snapshot jsonb)returns jsonb language sql immutable security invoker set search_path=''as $$
 with s as(select v,o from jsonb_array_elements(p_snapshot->'slides')with ordinality x(v,o)where v->>'kind'<>'cover'),
 slot_keys as(select v->>'slot_id'as slot_id,'slot-'||min(o-1)as k from s where jsonb_typeof(v->'slot_id')='string'group by 1),
 listed as(select c.n,c.cp,y.yo,slot_keys.k
  from jsonb_array_elements(case when jsonb_typeof(p_snapshot#>'{presentation,copies}')='array'then p_snapshot#>'{presentation,copies}'else'[]'::jsonb end)with ordinality c(cp,n)
  cross join lateral jsonb_array_elements(case when jsonb_typeof(c.cp->'slot_ids')='array'then c.cp->'slot_ids'else'[]'::jsonb end)with ordinality y(slot,yo)
  join slot_keys on slot_keys.slot_id=y.slot#>>'{}'
  where jsonb_typeof(c.cp)='object'and jsonb_typeof(y.slot)='string'),
 firsts as(select listed.*,row_number()over(partition by k order by n,yo)r from listed),
 kept as(select n,min(cp::text)::jsonb cp,jsonb_agg(to_jsonb(k)order by yo)slot_ids from firsts where r=1 group by n),
 numbered as(select kept.*,row_number()over(order by n)m from kept)
 select case when p_snapshot#>>'{template,version}'in('1.4.5','1.4.6')then jsonb_build_object('copies',coalesce((
   select jsonb_agg(jsonb_build_object('copy_id','c'||m,'title',cp->'title','subtitle',cp->'subtitle','slot_ids',slot_ids)order by m)from numbered),'[]'::jsonb))
  else'{}'::jsonb end$$;
revoke all on function eps.guest_presentation_copies(jsonb)from public,anon,authenticated,service_role;
grant execute on function eps.guest_presentation_copies(jsonb)to eps_guest_owner;

-- 2. Guest presentation: the live m19 body, copies merged into the presentation object ---------------------------------
create or replace function eps.guest_presentation_1_4(p_snapshot jsonb)returns jsonb language sql immutable security invoker set search_path=''as $$
 with s as(select v,o from jsonb_array_elements(p_snapshot->'slides')with ordinality x(v,o)where v->>'kind'<>'cover'),
 keys as(select v->>'role_id'as role_id,'r'||min(o-1)as k from s where v->>'role_id'is not null group by 1),
 scene as(select z.sc,z.so,nullif(eps.editorial13_trim(z.sc->>'sequence_label'),'')seq,
   coalesce((select jsonb_agg(jsonb_build_object('role_id',keys.k,'display_title',oc->'display_title','setting_override',oc->'setting_override',
     'presentation_note',oc->'presentation_note','deck_placement',oc->'deck_placement')order by oo)
    from jsonb_array_elements(z.sc->'occurrences')with ordinality y(oc,oo)join keys on keys.role_id=oc->>'role_id'where oc->>'deck_placement'<>'hidden'),'[]'::jsonb)occ
  from jsonb_array_elements(coalesce(p_snapshot#>'{presentation,scenes}','[]'::jsonb))with ordinality z(sc,so)),
 breaks as(select scene.*,(seq is null or seq is distinct from lag(seq)over(order by so))starts from scene),
 grouped as(select breaks.*,sum(case when starts then 1 else 0 end)over(order by so)g from breaks),
 printing as(select grouped.*,bool_or(jsonb_array_length(occ)>0)over(partition by g)gp from grouped),
 kept as(select printing.*,lag(g)over(order by so)pg,lag(seq)over(order by so)ps from printing where gp),
 sent as(
  select so,1 part,case when jsonb_array_length(occ)>0 then jsonb_build_object('scene_number',sc->'scene_number','title',sc->'title','sequence_label',sc->'sequence_label','setting',sc->'setting')
    else jsonb_build_object('scene_number',null,'title',seq,'sequence_label',sc->'sequence_label','setting',null)end body,occ from kept
  union all
  select so,0,jsonb_build_object('scene_number',null,'title','Scene','sequence_label',null,'setting',null),'[]'::jsonb from kept where pg<>g and seq is not null and ps=seq),
 numbered as(select body,occ,row_number()over(order by so,part)n from sent)
 select jsonb_build_object('presentation',jsonb_build_object('cover_note',p_snapshot#>'{presentation,cover_note}','slides',p_snapshot#>'{presentation,slides}',
   'scenes',coalesce((select jsonb_agg(body||jsonb_build_object('scene_id','s'||n,'occurrences',coalesce((select jsonb_agg(oc||jsonb_build_object('occurrence_id','o'||n||'-'||oo)order by oo)
     from jsonb_array_elements(occ)with ordinality y(oc,oo)),'[]'::jsonb))order by n)from numbered),'[]'::jsonb))||eps.guest_presentation_copies(p_snapshot),
  'presentation_role_keys',coalesce((select jsonb_agg(coalesce((select k from keys where keys.role_id=s.v->>'role_id'),'w'||(s.o-1))order by s.o)from s),'[]'::jsonb))$$;

-- Readback: owners and grants; the masking on a synthetic 1.4.6 snapshot; no copies key before 1.4.5; every recent
-- 1.4.5/1.4.6 version behind a review link now projects a copies array without internal ids.
do $m70_readback$declare snap jsonb;got jsonb;begin
 if(select pg_get_userbyid(proowner)from pg_proc where oid='eps.guest_presentation_1_4(jsonb)'::regprocedure)<>'postgres'
 or not has_function_privilege('eps_guest_owner','eps.guest_presentation_1_4(jsonb)','EXECUTE')
 or not has_function_privilege('eps_guest_owner','eps.guest_presentation_copies(jsonb)','EXECUTE')
 or has_function_privilege('public','eps.guest_presentation_copies(jsonb)','EXECUTE')
 or has_function_privilege('anon','eps.guest_presentation_copies(jsonb)','EXECUTE')
 or has_function_privilege('authenticated','eps.guest_presentation_copies(jsonb)','EXECUTE')
 or position('guest_presentation_copies'in(select prosrc from pg_proc where oid='eps.guest_presentation_1_4(jsonb)'::regprocedure))=0
 then raise exception'M70_READBACK_FAILED:grants';end if;
 snap:=jsonb_build_object('template',jsonb_build_object('version','1.4.6'),
  'slides',jsonb_build_array(jsonb_build_object('kind','cover'),
   jsonb_build_object('kind','candidate','role_id','a0000000-0000-4000-8000-000000000001','slot_id','b0000000-0000-4000-8000-000000000001'),
   jsonb_build_object('kind','candidate','role_id','a0000000-0000-4000-8000-000000000001','slot_id','b0000000-0000-4000-8000-000000000001'),
   jsonb_build_object('kind','candidate','role_id','a0000000-0000-4000-8000-000000000002','slot_id','b0000000-0000-4000-8000-000000000002'),
   jsonb_build_object('kind','pending','role_id','a0000000-0000-4000-8000-000000000002','slot_id',null)),
  'presentation',jsonb_build_object('cover_note',null,'scenes','[]'::jsonb,'slides','[]'::jsonb,'copies',jsonb_build_array(
   jsonb_build_object('copy_id','c0000000-0000-4000-8000-000000000009','title',null,'subtitle',null,'slot_ids',jsonb_build_array('b0000000-0000-4000-8000-0000000000ff')),
   jsonb_build_object('copy_id','c0000000-0000-4000-8000-000000000001','title','Look A','subtitle',null,'slot_ids',jsonb_build_array('b0000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000001')),
   jsonb_build_object('copy_id','c0000000-0000-4000-8000-000000000002','title',null,'subtitle','Second','slot_ids',jsonb_build_array('b0000000-0000-4000-8000-000000000001')))));
 got:=eps.guest_presentation_1_4(snap);
 if got->'presentation'->'copies'<>'[{"copy_id":"c1","title":"Look A","subtitle":null,"slot_ids":["slot-3","slot-1"]}]'::jsonb
 or got->'presentation_role_keys'<>'["r1","r1","r3","r3"]'::jsonb
 or(select count(*)from jsonb_object_keys(got->'presentation'))<>4
 then raise exception'M70_READBACK_FAILED:synthetic %',got->'presentation'->'copies';end if;
 if eps.guest_presentation_1_4(jsonb_set(snap,'{template,version}','"1.4.4"'))->'presentation'?'copies'
 or eps.guest_presentation_1_4(snap-'presentation'||jsonb_build_object('presentation',jsonb_build_object('cover_note',null,'scenes','[]'::jsonb,'slides','[]'::jsonb)))->'presentation'->'copies'<>'[]'::jsonb
 then raise exception'M70_READBACK_FAILED:versions';end if;
 if exists(select 1 from(select v.snapshot from eps.presentation_versions v
   where v.snapshot#>>'{template,version}'in('1.4.5','1.4.6')and v.snapshot?'presentation'
     and exists(select 1 from eps.review_links l where l.series_id=v.series_id)
   order by v.created_at desc limit 25)x
  where jsonb_typeof(eps.guest_presentation_1_4(x.snapshot)#>'{presentation,copies}')is distinct from'array'
   or(eps.guest_presentation_1_4(x.snapshot)#>'{presentation,copies}')::text~'[0-9a-f]{8}-[0-9a-f]{4}-')
 then raise exception'M70_READBACK_FAILED:live versions';end if;
end$m70_readback$;
