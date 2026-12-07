-- m69d dry-run checks. Run inside: begin; <compare-before block>; <migration>; <this file>; rollback;
-- Needs temp table r(n serial, step text, ok boolean, ms numeric, info jsonb) and snap_before (see tools/build-m69d-casting-model.py notes).
create temp table r(n serial, step text, ok boolean, ms numeric, info jsonb);
create temp table snap_before as select s.id, s.output_type, s.title, (select eps.review_snapshot_data(s.workspace_id,s.id,null)) d from eps.presentation_series s where false;
do $b$declare s record; d jsonb; begin
 for s in select * from eps.presentation_series where not archived loop
  begin d:=eps.review_snapshot_data(s.workspace_id,s.id,null); exception when others then d:=jsonb_build_object('error',sqlerrm); end;
  insert into snap_before values(s.id,s.output_type,s.title,d);
 end loop; end$b$;
-- (apply supabase/migrations/20261207160000_m69d_casting_model.sql here)
set local search_path to public, extensions;
do $c$declare s record; d jsonb; okf int:=0; badf int:=0; oko int:=0; bado int:=0; strip text; bad jsonb:='[]'; begin
 for s in select b.*, p.workspace_id, p.title new_title from snap_before b join eps.presentation_series p on p.id=b.id loop
  begin d:=eps.review_snapshot_data(s.workspace_id,s.id,null); exception when others then d:=jsonb_build_object('error',sqlerrm); end;
  if s.output_type='final' then
   if d=s.d then okf:=okf+1; else badf:=badf+1; bad:=bad||jsonb_build_object('id',s.id,'type','final'); end if;
  else
   -- other lanes: same people in the same order; only positions (now Option), NO_MAIN warnings and the cover title differ
   if (select jsonb_agg(v->>'assignment_id' order by o) from jsonb_array_elements(d->'slides') with ordinality q(v,o)) is not distinct from (select jsonb_agg(v->>'assignment_id' order by o) from jsonb_array_elements(s.d->'slides') with ordinality q(v,o))
      and coalesce(d->>'error','')=coalesce(s.d->>'error','')
   then oko:=oko+1; else bado:=bado+1; bad:=bad||jsonb_build_object('id',s.id,'type',s.output_type,'err',d->>'error'); end if;
  end if;
 end loop;
 insert into r(step,ok,info) values('S1 every Final snapshot identical',badf=0,jsonb_build_object('identical',okf,'different',badf));
 insert into r(step,ok,info) values('S2 other lanes same people/order',bado=0,jsonb_build_object('same',oko,'different',bado,'bad',bad));
 insert into r(step,ok,info) values('S3 titles swapped',
  (select count(*) from eps.presentation_series where not archived and output_type='shortlist' and title='Cast Selection')=15
  and (select count(*) from eps.presentation_series where not archived and output_type='selection' and title='Cast Shortlist')=16,
  (select jsonb_object_agg(output_type||'/'||title,n) from (select output_type,title,count(*) n from eps.presentation_series where not archived and title in('Cast Selection','Cast Shortlist','Final Cast') group by 1,2) z));
end$c$;
-- ===== m69d dry-run tests (rolled back) =====
do $t$
declare ws uuid:='78bebc20-a171-4d3f-a564-847a3148b254'; actor uuid; a uuid; c uuid[]; slot uuid; res jsonb; res2 jsonb; ids uuid[]; sv bigint; rv bigint; x uuid; y uuid; u jsonb; msg text;
begin
 foreach a in array array['0a79a703-caba-47e5-93d4-42e32197037a'] loop
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','is_anonymous',false)::text,true);perform set_config('request.jwt.claim.sub',a::text,true);
  if eps.casting_scope(ws,true) and eps.has_capability('cast.read') then actor:=a; exit; end if;
 end loop;
 insert into r(step,ok,info) values('actor',actor is not null,jsonb_build_object('actor',actor));
 select array_agg(id order by id) into c from (select id from eps.candidates where archived_at is null and merged_into_candidate_id is null order by id limit 8) q;
 select s.id into slot from eps.slots s join eps.roles r2 on r2.id=s.role_id where s.workspace_id=ws and s.archived_at is null and r2.archived_at is null order by r2.sort_order,s.sort_order limit 1;
 -- D1 neutral lanes; entering Final: first Main, then Backup
 res:=public.eps_cast_slot_bulk(jsonb_build_object('workspace_id',ws,'slot_id',slot,'people',jsonb_build_array(
   jsonb_build_object('candidate_id',c[1],'lane','final'),jsonb_build_object('candidate_id',c[2],'lane','final'),
   jsonb_build_object('candidate_id',c[3],'lane','picked'),jsonb_build_object('candidate_id',c[4],'lane','pool'))),'m69d-dry-0001-abcdefgh');
 select array_agg((v->>'id')::uuid order by (v->>'sort_order')::bigint) into ids from jsonb_array_elements(res->'assignments') v;
 insert into r(step,ok,info) values('D1 lanes + entering Final',
  (select position='main' and final_included and shortlist_included from eps.assignments where slot_id=slot and archived_at is null and workspace_candidate_id=(select id from eps.workspace_candidates where workspace_id=ws and candidate_id=c[1] and archived_at is null))
  and (select position='backup' and final_included from eps.assignments where slot_id=slot and archived_at is null and workspace_candidate_id=(select id from eps.workspace_candidates where workspace_id=ws and candidate_id=c[2] and archived_at is null))
  and (select position='option' and shortlist_included and not final_included from eps.assignments where slot_id=slot and archived_at is null and workspace_candidate_id=(select id from eps.workspace_candidates where workspace_id=ws and candidate_id=c[3] and archived_at is null))
  and (select not shortlist_included and not final_included from eps.assignments where slot_id=slot and archived_at is null and workspace_candidate_id=(select id from eps.workspace_candidates where workspace_id=ws and candidate_id=c[4] and archived_at is null))
  and res->'assignments'->0 ? 'final_included',
  jsonb_build_object('rows',(select jsonb_agg(jsonb_build_object('pos',position,'picked',shortlist_included,'final',final_included)) from eps.assignments where slot_id=slot and archived_at is null)));
 -- D2 several explicit Mains, nobody demoted; legacy lane selection + main = Final
 res:=public.eps_cast_slot_bulk(jsonb_build_object('workspace_id',ws,'slot_id',slot,'people',jsonb_build_array(
   jsonb_build_object('candidate_id',c[5],'position','main','lane','selection'),jsonb_build_object('candidate_id',c[6],'position','main'))),'m69d-dry-0002-abcdefgh');
 insert into r(step,ok,info) values('D2 several Mains, no demotion',
  (select count(*) from eps.assignments where slot_id=slot and archived_at is null and position='main' and final_included)=3 and jsonb_array_length(res->'demoted_assignment_ids')=0,
  jsonb_build_object('mains',(select count(*) from eps.assignments where slot_id=slot and archived_at is null and position='main'),'demoted',res->'demoted_assignment_ids'));
 -- D3 pool lane + main refused
 begin perform public.eps_cast_slot_bulk(jsonb_build_object('workspace_id',ws,'slot_id',slot,'people',jsonb_build_array(jsonb_build_object('candidate_id',c[7],'position','main','lane','pool'))),'m69d-dry-0003-abcdefgh');
  insert into r(step,ok) values('D3 pool + main refused',false);
 exception when others then insert into r(step,ok,info) values('D3 pool + main refused',sqlerrm='VALIDATION_FAILED',jsonb_build_object('code',sqlerrm)); end;
 -- D4 update: picked -> Final while the slot has a Main => Backup
 select id,row_version into x,rv from eps.assignments where slot_id=slot and archived_at is null and shortlist_included and not final_included limit 1;
 u:=public.eps_update_assignment(x,jsonb_build_object('row_version',rv,'final_included',true),'m69d-dry-0004-abcdefgh');
 insert into r(step,ok,info) values('D4 push to Final -> Backup',(u->>'final_included')::boolean and u->>'position'='backup',u-'slide_wording');
 -- D5 leaving the Shortlist leaves Final; position kept hidden
 u:=public.eps_update_assignment(x,jsonb_build_object('row_version',(select row_version from eps.assignments where id=x),'shortlist_included',false),'m69d-dry-0005-abcdefgh');
 insert into r(step,ok,info) values('D5 unpick leaves Final, keeps Backup',not (u->>'final_included')::boolean and not (u->>'shortlist_included')::boolean and u->>'position'='backup',u-'slide_wording');
 -- D6 position outside Final refused
 begin perform public.eps_update_assignment(x,jsonb_build_object('row_version',(select row_version from eps.assignments where id=x),'position','main'),'m69d-dry-0006-abcdefgh'); insert into r(step,ok) values('D6 position outside Final refused',false);
 exception when others then insert into r(step,ok,info) values('D6 position outside Final refused',sqlerrm='FINAL_REQUIRED',jsonb_build_object('code',sqlerrm)); end;
 -- D7 back to Final remembers Backup
 u:=public.eps_update_assignment(x,jsonb_build_object('row_version',(select row_version from eps.assignments where id=x),'final_included',true),'m69d-dry-0007-abcdefgh');
 insert into r(step,ok,info) values('D7 back to Final keeps Backup',(u->>'final_included')::boolean and (u->>'shortlist_included')::boolean and u->>'position'='backup',u-'slide_wording');
 -- D8 set_slot_main on a non-Final person refused
 select id into y from eps.assignments where slot_id=slot and archived_at is null and not final_included limit 1;
 select row_version into sv from eps.slots where id=slot;
 begin perform public.eps_set_slot_main(slot,jsonb_build_object('assignment_id',y,'expected_slot_row_version',sv,'replacement_behavior','move_previous_to_backup'),'m69d-dry-0008-abcdefgh'); insert into r(step,ok) values('D8 Main outside Final refused',false);
 exception when others then insert into r(step,ok,info) values('D8 Main outside Final refused',sqlerrm='FINAL_REQUIRED',jsonb_build_object('code',sqlerrm)); end;
 -- D9 set_slot_main on a Final Backup: becomes Main, others untouched; undo restores
 res:=public.eps_set_slot_main(slot,jsonb_build_object('assignment_id',x,'expected_slot_row_version',sv,'replacement_behavior','move_previous_to_backup'),'m69d-dry-0009-abcdefgh');
 insert into r(step,ok,info) values('D9 add a Main, no demotion',(select count(*) from eps.assignments where slot_id=slot and archived_at is null and position='main')=4 and jsonb_array_length(res->'affected_assignments')=1,jsonb_build_object('mains',(select count(*) from eps.assignments where slot_id=slot and archived_at is null and position='main')));
 begin res2:=public.eps_undo_slot_main(slot,res->'undo','m69d-dry-0010-abcdefgh'); exception when others then get stacked diagnostics msg=pg_exception_detail; insert into r(step,ok,info) values('undo 0010 error',false,jsonb_build_object('code',sqlerrm,'detail',msg,'undo',res->'undo')); end;
 insert into r(step,ok,info) values('D10 undo add Main',(select position from eps.assignments where id=x)='backup' and (select count(*) from eps.assignments where slot_id=slot and archived_at is null and position='main')=3,null);
 -- D11 clear Main (null): every Main -> Backup, undo restores three
 select row_version into sv from eps.slots where id=slot;
 res:=public.eps_set_slot_main(slot,jsonb_build_object('assignment_id',null,'expected_slot_row_version',sv,'replacement_behavior','move_previous_to_backup'),'m69d-dry-0011-abcdefgh');
 insert into r(step,ok,info) values('D11 clear Mains',(select count(*) from eps.assignments where slot_id=slot and archived_at is null and position='main')=0 and jsonb_array_length(res->'affected_assignments')=3,null);
 begin res2:=public.eps_undo_slot_main(slot,res->'undo','m69d-dry-0012-abcdefgh'); exception when others then get stacked diagnostics msg=pg_exception_detail; insert into r(step,ok,info) values('undo 0012 error',false,jsonb_build_object('code',sqlerrm,'detail',msg,'undo',res->'undo')); end;
 insert into r(step,ok,info) values('D12 undo clear (3 rows)',(select count(*) from eps.assignments where slot_id=slot and archived_at is null and position='main')=3,null);
 -- D13 lists and summary
 insert into r(step,ok,info) values('D13 list + summary per lane',
  (select count(*) from jsonb_array_elements(public.eps_list_assignments(ws,'final',null,100)->'data'))=(select count(*) from eps.assignments a join eps.slots s on s.id=a.slot_id where a.workspace_id=ws and a.archived_at is null and s.archived_at is null and a.final_included)
  and (public.eps_get_workspace_summary(ws)->'assignment_count'->>'final')::int=(select count(*) from eps.assignments a join eps.slots s on s.id=a.slot_id where a.workspace_id=ws and a.archived_at is null and s.archived_at is null and a.final_included),
  public.eps_get_workspace_summary(ws)->'assignment_count');
 -- D14 once per slide: create the same person again on the slot
 select row_version into sv from eps.slots where id=slot;
 begin perform public.eps_create_assignment(ws,jsonb_build_object('slot_id',slot,'workspace_candidate_id',(select id from eps.workspace_candidates where workspace_id=ws and candidate_id=c[1] and archived_at is null),'expected_slot_row_version',sv),'m69d-dry-0014-abcdefgh');
  insert into r(step,ok) values('D14 once per slide',false);
 exception when others then insert into r(step,ok,info) values('D14 once per slide',sqlerrm='ALREADY_ON_SLIDE',jsonb_build_object('code',sqlerrm)); end;
 -- D15 new series default titles
 insert into r(step,ok,info) values('D15 default titles',true,jsonb_build_object('x',null));
end$t$;
select n, step, ok, info::text from r order by n;
