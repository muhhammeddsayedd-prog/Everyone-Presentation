-- m39: presentation lanes Shortlist · Selection · Final (owner decision 2026-12-02).
-- Lanes, widest first:
--   shortlist = every active assignment (the rule 'selection' had before m39);
--   selection = active assignments with shortlist_included (the column keeps its name; since m39 it means
--               "picked for the Selection", so people already starred carry over as the Selection);
--   final     = picked assignments whose position is main or backup.
-- Saved versions are immutable snapshots and keep what they captured. An existing 'selection' series' next
-- version follows the new Selection rule, so its guest links then show the picked subset.
-- Additive: widens two check constraints and patches function bodies with exact-count needles; a second run is refused.
-- Requires m38 (role cast filters). Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m39_target$begin
 if current_user<>'postgres'then raise exception'M39_TARGET_REQUIRED';end if;
 if(select prosrc from pg_proc where oid='public.eps_create_assignment(uuid,jsonb,text)'::regprocedure)not like'%override_requirements%'then raise exception'M39_REQUIRES_M38';end if;
 if exists(select 1 from pg_constraint where conname='presentation_series_output_type_check'and pg_get_constraintdef(oid)like'%final%')then raise exception'M39_ALREADY_APPLIED';end if;
end$m39_target$;

alter table eps.presentation_series drop constraint presentation_series_output_type_check;
alter table eps.presentation_series add constraint presentation_series_output_type_check check(output_type in('shortlist','selection','final'));
alter table eps.user_workspace_preferences drop constraint user_workspace_preferences_active_output_check;
alter table eps.user_workspace_preferences add constraint user_workspace_preferences_active_output_check check(active_output in('shortlist','selection','final'));
comment on column eps.assignments.shortlist_included is 'Since m39: picked for the Selection lane (historical name). Shortlist = every active assignment; Final = picked Main and Backup.';

do $m39_forward$
declare item record;source text;definition text;replacement text;found integer;
begin
 for item in select * from(values
  -- Snapshot membership per lane.
  ('eps.review_snapshot_data(uuid,uuid,text)',2,
   $n$(series.output_type='selection'or shortlist_included)$n$,
   $r$(series.output_type='shortlist'or shortlist_included and(series.output_type='selection'or position in('main','backup')))$r$),
  ('eps.review_snapshot_data(uuid,uuid,text)',1,
   $n$(series.output_type='selection'or cached.shortlist_included)$n$,
   $r$(series.output_type='shortlist'or cached.shortlist_included and(series.output_type='selection'or cached.position in('main','backup')))$r$),
  -- Series create/list accept the third lane; default title names it.
  ('public.eps_create_presentation_series(jsonb,text)',1,
   $n$p_input->>'output_type'not in('selection','shortlist')$n$,
   $r$p_input->>'output_type'not in('selection','shortlist','final')$r$),
  ('public.eps_create_presentation_series(jsonb,text)',1,
   $n$case p_input->>'output_type'when'selection'then'Cast Selection'else'Cast Shortlist'end$n$,
   $r$case p_input->>'output_type'when'selection'then'Cast Selection'when'final'then'Final Cast'else'Cast Shortlist'end$r$),
  ('public.eps_list_presentation_series(jsonb)',1,
   $n$output_value not in('selection','shortlist')$n$,
   $r$output_value not in('selection','shortlist','final')$r$),
  -- The user's last lane.
  ('public.eps_create_workspace(jsonb,text)',1,
   $n$if output not in ('selection','shortlist')$n$,
   $r$if output not in ('selection','shortlist','final')$r$),
  ('public.eps_update_workspace(uuid,jsonb,text)',1,
   $n$if output not in ('selection','shortlist')$n$,
   $r$if output not in ('selection','shortlist','final')$r$),
  -- Assignment list per lane; no output now means the widest lane (same rows as before).
  ('public.eps_list_assignments(uuid,text,text,integer)',1,
   $n$coalesce(p_output_type,'selection')$n$,
   $r$coalesce(p_output_type,'shortlist')$r$),
  ('public.eps_list_assignments(uuid,text,text,integer)',1,
   $n$if output_type not in('selection','shortlist')$n$,
   $r$if output_type not in('selection','shortlist','final')$r$),
  ('public.eps_list_assignments(uuid,text,text,integer)',2,
   $n$(output_type='selection'or a.shortlist_included)$n$,
   $r$(output_type='shortlist'or a.shortlist_included and(output_type='selection'or a.position in('main','backup')))$r$),
  -- Summary counts per lane.
  ('public.eps_get_workspace_summary(uuid)',1,
   $n$select a.id, a.slot_id, a.shortlist_included from eps.assignments a$n$,
   $r$select a.id, a.slot_id, a.shortlist_included, a.position from eps.assignments a$r$),
  ('public.eps_get_workspace_summary(uuid)',1,
   $n$'assignment_count', jsonb_build_object('selection', (select count(*) from active_assignments),
   'shortlist', (select count(*) from active_assignments where shortlist_included)),$n$,
   $r$'assignment_count', jsonb_build_object('shortlist', (select count(*) from active_assignments),
   'selection', (select count(*) from active_assignments where shortlist_included),
   'final', (select count(*) from active_assignments where shortlist_included and position in('main','backup'))),$r$)
 )v(signature,expected,needle,patch)loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=item.signature::regprocedure;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>item.expected or position(item.patch in source)>0 then raise exception'M39_ANCHOR_REQUIRED:%:%:%',item.signature,found,left(item.needle,60);end if;
  replacement:=replace(source,item.needle,item.patch);execute replace(definition,source,replacement);
 end loop;
end$m39_forward$;

do $m39_readback$begin
 if(select prosrc from pg_proc where oid='eps.review_snapshot_data(uuid,uuid,text)'::regprocedure)like'%series.output_type=''selection''or shortlist_included)%'
 or(select prosrc from pg_proc where oid='public.eps_list_assignments(uuid,text,text,integer)'::regprocedure)like'%output_type=''selection''or a.shortlist_included)%'
 or(select prosrc from pg_proc where oid='public.eps_get_workspace_summary(uuid)'::regprocedure)not like'%''final'', (select count(*)%'
 then raise exception'M39_READBACK_FAILED';end if;
end$m39_readback$;
