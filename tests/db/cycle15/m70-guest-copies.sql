-- m70 guest copies: the guest projection of template 1.4.5/1.4.6 presentations carries `copies` with masked ids (copy
-- 'c' + position, slot 'slot-' + first slide order), drops slots outside the version and emptied copies, keeps a slot in
-- its first copy only, keeps titles/subtitles, never sends the key before 1.4.5, and eps.guest_version_dto returns it to
-- cycle 12 clients next to the person-keyed slides. Synthetic snapshots only (no rows are read or written).
-- Runs as postgres on the disposable replica after m70; one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
create temp table m70_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M70_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m70_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;

do $t$declare
 role_a text:='c70a0000-0000-4000-8000-0000000000a1';role_b text:='c70a0000-0000-4000-8000-0000000000a2';
 slot_a text:='c70b0000-0000-4000-8000-0000000000b1';slot_b text:='c70b0000-0000-4000-8000-0000000000b2';slot_out text:='c70b0000-0000-4000-8000-0000000000bf';
 snap jsonb;got jsonb;keys text[];dto jsonb;version eps.presentation_versions;link eps.review_links;
begin
 snap:=jsonb_build_object('template',jsonb_build_object('key','everyone-casting','version','1.4.6','content_sha256',repeat('a',64)),
  'cover',jsonb_build_object('title','Synthetic Shortlist','output_type','shortlist','project_name','Synthetic Project','client_name',null,'logo_asset_id',null,'logo_placement','cover'),
  'created_at','2026-12-10T10:00:00.000Z',
  'slides',jsonb_build_array(jsonb_build_object('kind','cover','role_id',null,'slot_id',null),
   jsonb_build_object('kind','candidate','role_id',role_a,'slot_id',slot_a),
   jsonb_build_object('kind','candidate','role_id',role_a,'slot_id',slot_a),
   jsonb_build_object('kind','candidate','role_id',role_b,'slot_id',slot_b),
   jsonb_build_object('kind','pending','role_id',role_b,'slot_id',null)),
  'presentation',jsonb_build_object('cover_note',null,'scenes','[]'::jsonb,
   'slides',jsonb_build_array(
    jsonb_build_object('role_note',null,'slot_note',null,'picture_state','unset','portrait',null,'role_id',role_a,'slot_id',slot_a),
    jsonb_build_object('role_note',null,'slot_note',null,'picture_state','unset','portrait',null,'role_id',role_a,'slot_id',slot_a),
    jsonb_build_object('role_note',null,'slot_note',null,'picture_state','unset','portrait',null,'role_id',role_b,'slot_id',slot_b),
    jsonb_build_object('role_note',null,'slot_note',null,'picture_state',null,'portrait',null,'role_id',role_b,'slot_id',null)),
   'copies',jsonb_build_array(
    jsonb_build_object('copy_id','c70c0000-0000-4000-8000-0000000000c9','title','Other lane','subtitle',null,'slot_ids',jsonb_build_array(slot_out)),
    jsonb_build_object('copy_id','c70c0000-0000-4000-8000-0000000000c1','title','Synthetic look','subtitle','Day one','slot_ids',jsonb_build_array(slot_b,slot_a)),
    jsonb_build_object('copy_id','c70c0000-0000-4000-8000-0000000000c2','title',null,'subtitle',null,'slot_ids',jsonb_build_array(slot_a)))));

 got:=eps.guest_presentation_1_4(snap);
 select array_agg(k order by k) into keys from jsonb_object_keys(got->'presentation') k;
 perform pg_temp.ok('presentation_keys_146',keys=array['copies','cover_note','scenes','slides'],to_jsonb(keys));
 perform pg_temp.ok('copies_masked',got#>'{presentation,copies}'='[{"copy_id":"c1","title":"Synthetic look","subtitle":"Day one","slot_ids":["slot-3","slot-1"]}]'::jsonb,got#>'{presentation,copies}');
 perform pg_temp.ok('no_internal_ids',eps.guest_presentation_clean(got)::text!~'c70[abc]0000-',eps.guest_presentation_clean(got));
 perform pg_temp.ok('role_keys_unchanged',got->'presentation_role_keys'='["r1","r1","r3","r3"]'::jsonb,got->'presentation_role_keys');
 perform pg_temp.ok('copies_145',eps.guest_presentation_1_4(jsonb_set(snap,'{template,version}','"1.4.5"'))#>'{presentation,copies}'=got#>'{presentation,copies}');
 perform pg_temp.ok('no_copies_144',not(eps.guest_presentation_1_4(jsonb_set(snap,'{template,version}','"1.4.4"'))->'presentation'?'copies'));
 perform pg_temp.ok('no_copies_141',not(eps.guest_presentation_1_4(jsonb_set(snap,'{template,version}','"1.4.1"'))->'presentation'?'copies'));
 perform pg_temp.ok('missing_copies_empty',eps.guest_presentation_1_4(snap#-'{presentation,copies}')#>'{presentation,copies}'='[]'::jsonb);
 perform pg_temp.ok('malformed_copies_empty',eps.guest_presentation_1_4(jsonb_set(snap,'{presentation,copies}','{"x":1}'))#>'{presentation,copies}'='[]'::jsonb
  and eps.guest_presentation_1_4(jsonb_set(snap,'{presentation,copies}','[1,{"slot_ids":"x"},{"slot_ids":[7]}]'))#>'{presentation,copies}'='[]'::jsonb);
 perform pg_temp.ok('clean_keeps_copies',eps.guest_presentation_clean(got)#>'{presentation,copies}'=got#>'{presentation,copies}'
  and not exists(select 1 from jsonb_array_elements(eps.guest_presentation_clean(got)#>'{presentation,slides}')x where x?'slot_id' or x?'role_id'));

 -- The guest version a cycle 12 client receives (live lane): copies next to person-keyed slides.
 version:=jsonb_populate_record(null::eps.presentation_versions,jsonb_build_object('id','c70d0000-0000-4000-8000-0000000000d1','series_id','c70d0000-0000-4000-8000-0000000000d2',
  'version_number',null,'kind','live','snapshot',snap,'manifest',jsonb_build_object('slides',jsonb_build_array(
   jsonb_build_object('kind','cover','assignment_id',null),jsonb_build_object('kind','candidate','assignment_id','c70e0000-0000-4000-8000-0000000000e1'),
   jsonb_build_object('kind','candidate','assignment_id','c70e0000-0000-4000-8000-0000000000e2'),jsonb_build_object('kind','candidate','assignment_id','c70e0000-0000-4000-8000-0000000000e3'),
   jsonb_build_object('kind','pending','assignment_id',null)))));
 link:=jsonb_populate_record(null::eps.review_links,jsonb_build_object('id','c70f0000-0000-4000-8000-0000000000f1','series_id','c70d0000-0000-4000-8000-0000000000d2','download_enabled',true));
 perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle12"}',true);
 dto:=eps.guest_version_dto(version,link);
 perform pg_temp.ok('dto_copies',dto#>'{presentation,copies}'=got#>'{presentation,copies}' and dto->'presentation_role_keys'=got->'presentation_role_keys' and dto->>'live'='true',dto#>'{presentation,copies}');
 perform pg_temp.ok('dto_no_internal_ids',dto::text!~'c70[abce]0000-');
 perform set_config('request.headers','{}',true);

 perform pg_temp.ok('grants',has_function_privilege('eps_guest_owner','eps.guest_presentation_copies(jsonb)','EXECUTE')
  and not has_function_privilege('anon','eps.guest_presentation_copies(jsonb)','EXECUTE')
  and not has_function_privilege('authenticated','eps.guest_presentation_copies(jsonb)','EXECUTE')
  and not has_function_privilege('service_role','eps.guest_presentation_copies(jsonb)','EXECUTE'));
end$t$;
select jsonb_object_agg(key,value) from m70_result;
rollback;
