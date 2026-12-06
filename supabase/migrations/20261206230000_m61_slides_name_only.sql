-- m61 (cycle 13): slides print only the person's name; the age is never captured onto a slide (owner decision 2026-12-06).
--
--  * eps.review_snapshot_data and eps.review_target_context capture the slide fields without the age: the candidate's
--    age_or_range is left out of the facts they pass to eps.review_fields (so the slide field reads "Not provided" and
--    no template prints an age caption), and a per-deck age wording override is ignored the same way.
--  * The Cast Library facts, their Reviewed fingerprint, the stored slide wording and every template file are untouched
--    (templates stay hash-pinned; the worker is unchanged). Saved versions keep their frozen content; only new snapshots
--    read this. Exact-once needles, as in m25/m28.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='2min';

do $m61$begin
 if to_regprocedure('eps.profile_slide_facts(uuid,jsonb)') is null then raise exception 'M61_REQUIRES_M28';end if;
end$m61$;

do $m61_patch$declare item record;source text;definition text;found integer;replacement text;begin
 for item in select * from(values
  ('eps.review_snapshot_data(uuid,uuid,text)'::regprocedure,'eps.profile_slide_facts(candidate.id,candidate.facts)',$n$eps.profile_slide_facts(candidate.id,candidate.facts)-'age_or_range'$n$),
  ('eps.review_snapshot_data(uuid,uuid,text)'::regprocedure,'jsonb_strip_nulls(assignment.slide_wording)',$n$jsonb_strip_nulls(assignment.slide_wording-'age_or_range')$n$),
  ('eps.review_target_context(uuid,text,uuid,text)'::regprocedure,'eps.profile_slide_facts(candidate.id,candidate.facts)',$n$eps.profile_slide_facts(candidate.id,candidate.facts)-'age_or_range'$n$),
  ('eps.review_target_context(uuid,text,uuid,text)'::regprocedure,'jsonb_strip_nulls(assignment.slide_wording)',$n$jsonb_strip_nulls(assignment.slide_wording-'age_or_range')$n$))v(signature,needle,patch) loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n') into source,definition from pg_proc where oid=item.signature;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>1 or position(item.patch in source)>0 then raise exception 'M61_ANCHOR_REQUIRED:%:%',item.signature,found;end if;
  replacement:=replace(source,item.needle,item.patch);execute replace(definition,source,replacement);
 end loop;
end$m61_patch$;
