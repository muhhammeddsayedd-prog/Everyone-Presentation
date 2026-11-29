-- m28 (cycle 10): slides show height from the candidate profile, in cm, and never weight (owner decision 2026-11-26).
--
--  * eps.profile_slide_facts(candidate, facts): the facts with height_measurements replaced by the effective profile height
--    ("178 cm": staff entry, stated value or the value read from the legacy text). With no height, the legacy text stays
--    unless it carries a weight, in which case it is dropped (weight is internal). Nothing else changes; the stored facts,
--    their Reviewed fingerprint and per-project slide wording overrides are untouched.
--  * eps.review_snapshot_data and eps.review_target_context call it instead of passing candidate.facts directly
--    (exact-once needles, as in m25). Saved versions keep their frozen content; only new snapshots read it.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='2min';

do $m28$begin
 if to_regprocedure('eps.profile_slide_facts(uuid,jsonb)') is not null then raise exception 'M28_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.profile_effective_values(uuid)') is null or to_regprocedure('eps.profile_parse_measurements(text)') is null then raise exception 'M28_REQUIRES_M26';end if;
end$m28$;

create function eps.profile_slide_facts(p_candidate uuid,p_facts jsonb) returns jsonb language sql stable security definer set search_path='' as $$
 select case
  when jsonb_typeof(p_facts) is distinct from 'object' then p_facts
  when jsonb_typeof(eps.profile_effective_values(p_candidate)->'height_cm')='number'
   then p_facts||jsonb_build_object('height_measurements',trim_scale(round((eps.profile_effective_values(p_candidate)->>'height_cm')::numeric,1))::text||' cm')
  when eps.profile_parse_measurements(p_facts->>'height_measurements') ? 'weight_kg' then p_facts||'{"height_measurements":null}'::jsonb
  else p_facts end$$;
grant create on schema eps to eps_profile_owner;
alter function eps.profile_slide_facts(uuid,jsonb) owner to eps_profile_owner;
revoke create on schema eps from eps_profile_owner;
revoke all on function eps.profile_slide_facts(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function eps.profile_slide_facts(uuid,jsonb) to eps_review_owner;

do $m28_patch$declare item record;source text;definition text;found integer;replacement text;begin
 for item in select * from(values
  ('eps.review_snapshot_data(uuid,uuid,text)'::regprocedure,1,'eps.review_fields(candidate.facts,','eps.review_fields(eps.profile_slide_facts(candidate.id,candidate.facts),'),
  ('eps.review_target_context(uuid,text,uuid,text)'::regprocedure,1,'eps.review_fields(candidate.facts,','eps.review_fields(eps.profile_slide_facts(candidate.id,candidate.facts),'))v(signature,expected,needle,patch) loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n') into source,definition from pg_proc where oid=item.signature;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>item.expected or position(item.patch in source)>0 then raise exception 'M28_ANCHOR_REQUIRED:%:%',item.signature,found;end if;
  replacement:=replace(source,item.needle,item.patch);execute replace(definition,source,replacement);
 end loop;
end$m28_patch$;
