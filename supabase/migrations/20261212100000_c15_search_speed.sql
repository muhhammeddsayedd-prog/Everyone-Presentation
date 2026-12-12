-- Cycle 15 (WP3, MCP speed): the Cast Library search answers faster with the same results in the same order.
-- Used by the Library, the slide add-cast picker and Claude's find_people (all read public.eps_search_candidates).
--
-- Measured before (7 000 synthetic people, docs/MCP_SPEED_AUDIT.md §3): eps.cast_library_ranked took 0.3-0.6 s per
-- call because, for every person, it rebuilt the text of all their facts (jsonb_each + string_agg) for tier 5, and
-- looked their name keys up twice (a lateral lookup plus an anti-join for the "no keys row" fallback).
--
-- What changes:
--   * eps.candidate_search_projection.search_text: the lower-cased text of a person's supplied facts, exactly the text
--     tier 5 searched (eps.cast_facts_text). Kept current by a BEFORE trigger on the projection, which every
--     candidate/profile/archive change already refreshes (an upsert, so the trigger runs on every refresh).
--   * eps.cast_library_ranked(p_search): the same tiers (0 exact, 1 starts with, 2 contains, 3 sounds like, 4 one typo,
--     5 other text) for the same people. Tier 5 reads search_text (the live text only when a row has none); the name
--     keys are joined once (the live keys only for a person without a keys row); without q everyone is tier 0 and no
--     tier is worked out at all.
--   * cast_media_read and cast_photos_read: has_capability('cast.read') is evaluated once per statement
--     ((select ...)), not once per row. The policy meaning is unchanged.
-- Nothing else changes: eps_search_candidates, the cursor, response rows, owners and grants stay as they are.
-- Rollback: a forward fix re-creating the wp_f body of eps.cast_library_ranked (20261208100000, section 3); the
-- search_text column and trigger are harmless to keep.
-- Applies after wpj (20261209110000).
set local search_path='';set local lock_timeout='5s';set local statement_timeout='20min';

do $c15s_target$begin
 if current_user<>'postgres' then raise exception 'C15S_TARGET_REQUIRED';end if;
 if exists(select 1 from pg_attribute where attrelid='eps.candidate_search_projection'::regclass and attname='search_text' and not attisdropped) then raise exception 'C15S_ALREADY_APPLIED';end if;
 if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='eps.cast_library_ranked(jsonb)'::regprocedure)<>'bc53b814b2d5e4243cc4a172285e6aec'
 then raise exception 'C15S_RANKED_CHANGED';end if;
 if (select pg_get_userbyid(proowner) from pg_proc where oid='eps.cast_library_ranked(jsonb)'::regprocedure)<>'eps_appearance_owner' then raise exception 'C15S_RANKED_OWNER';end if;
 if exists(select 1 from pg_roles where rolname in('eps_appearance_owner','eps_cast_owner') and rolbypassrls) then raise exception 'C15S_UNEXPECTED_BYPASSRLS';end if;
 if (select qual from pg_policies where schemaname='eps' and tablename='candidate_media' and policyname='cast_media_read') is distinct from
    '(eps.has_capability(''cast.read''::text) AND (( SELECT eps.viewer_is_internal() AS viewer_is_internal) OR eps.external_candidate_linked(candidate_id)))'
  or (select qual from pg_policies where schemaname='eps' and tablename='candidate_photos' and policyname='cast_photos_read') is distinct from
    '(eps.has_capability(''cast.read''::text) AND (( SELECT eps.viewer_is_internal() AS viewer_is_internal) OR eps.external_candidate_linked(candidate_id)))'
 then raise exception 'C15S_POLICY_CHANGED';end if;
end$c15s_target$;

-- 1. The text tier 5 searches, stored per person.
create function eps.cast_facts_text(p_facts jsonb) returns text language sql immutable parallel safe set search_path='' as $$
 select lower(coalesce((select string_agg(case when jsonb_typeof(value)='array' then (select string_agg(element,' ') from jsonb_array_elements_text(value) element) else value#>>'{}' end,' ')
  from jsonb_each(p_facts)),''))
$$;
alter table eps.candidate_search_projection add column search_text text;
create function eps.cast_search_text_trigger() returns trigger language plpgsql security definer set search_path='' as $$begin
 new.search_text:=(select eps.cast_facts_text(c.facts) from eps.candidates c where c.id=new.candidate_id);
 return new;
end$$;
create trigger cast_search_text before insert or update on eps.candidate_search_projection for each row execute function eps.cast_search_text_trigger();

-- 2. The ranked matcher, same tiers and people (see header).
create or replace function eps.cast_library_ranked(p_search jsonb) returns table(id uuid,tier smallint) language sql stable security definer set search_path='' as $$
 with s as materialized (select
   nullif(btrim(p_search->>'q'),'') is not null has_q,
   lower(btrim(p_search->>'q')) q_lower,
   eps.appearance_norm(p_search->>'q') q_norm,
   exists(select 1 from unnest(array['age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification']) k
    where nullif(btrim(p_search->>k,E' \t\r\n'),'') is not null) has_fields,
   p_search-'q' fields,
   p_search?'review_status' has_review,p_search->>'review_status'='reviewed' want_reviewed,
   p_search?'facets' has_facets,
   case when p_search?'facets' then eps.appearance_filters(jsonb_build_object('facets',p_search->'facets','include_unknown',coalesce(p_search->'facet_include_unknown','false'::jsonb))) end facet_filters),
 nq as materialized (select n.* from s cross join lateral eps.name_search_query(case when s.has_q then p_search->>'q' end) n),
 -- The people the filters keep (the same filters as before, applied before any tier is worked out).
 base as (select c.id,c.facts,c.casting_id,p.candidate_id p_id,p.name_norm,p.name_ar_norm,p.casting_id_norm,p.tags,p.search_text
  from s cross join eps.candidates c left join eps.candidate_search_projection p on p.candidate_id=c.id
  where (not s.has_fields or eps.cast_search_match(c.facts,s.fields) is not null)
   and (not s.has_review or s.want_reviewed=eps.cast_is_reviewed(c))
   and (not s.has_facets or s.facet_filters->'facets'='{}'::jsonb
    or p.candidate_id is not null and coalesce(eps.appearance_filter_ok(p.facet_keys,p.facet_names,s.facet_filters,null),false)))
 -- Without q everyone is tier 0.
 select b.id,0::smallint from s cross join base b where not s.has_q
 union all
 select x.id,x.tier from(
  select b.id,coalesce(
   (case when nq.q is not null and (k0.candidate_id is not null or kx.hit) then
    case when strpos(coalesce(k0.names,kx.names),'|'||nq.q||'|')>0 or coalesce(k0.casting_norm,kx.casting_norm)=nq.q then 0
     when strpos(coalesce(k0.names,kx.names),'|'||nq.q)>0 or cardinality(nq.toks)>0 and coalesce(k0.prefixes,kx.prefixes)@>nq.toks then 1
     when strpos(coalesce(k0.names,kx.names),nq.q)>0 or strpos(coalesce(k0.casting_norm,kx.casting_norm),nq.q)>0 then 2
     when cardinality(nq.skels)>0 and coalesce(k0.prefixes,kx.prefixes)@>nq.bare and coalesce(k0.skel_prefixes,kx.skel_prefixes)&&nq.any_skels and not exists(select 1 from unnest(nq.sk,nq.ak) t(s,a)
       where not(coalesce(k0.skel_prefixes,kx.skel_prefixes)@>array[t.s] or t.a is not null and coalesce(k0.skel_prefixes,kx.skel_prefixes)@>array[t.a])) then 3
     when nq.long and coalesce(k0.prefixes,kx.prefixes)@>nq.bare and(coalesce(k0.typo,kx.typo)&&nq.typo or coalesce(k0.skel_prefixes,kx.skel_prefixes)&&nq.any_skels) and not exists(select 1 from unnest(nq.sk,nq.ak) with ordinality t(s,a,i)
       where not(coalesce(k0.skel_prefixes,kx.skel_prefixes)@>array[t.s] or t.a is not null and coalesce(k0.skel_prefixes,kx.skel_prefixes)@>array[t.a]
        or coalesce(k0.typo,kx.typo)&&array(select jsonb_array_elements_text(nq.typo_tok->(t.i::integer-1))))) then 4 end end)::smallint,
   -- Tier 5: exactly the text test the Library made before (normalised name / casting ID / tag, or any supplied fact).
   case when b.p_id is not null and coalesce(s.q_norm is null or strpos(coalesce(b.name_norm,''),s.q_norm)>0 or strpos(coalesce(b.name_ar_norm,''),s.q_norm)>0
     or strpos(b.casting_id_norm,s.q_norm)>0 or exists(select 1 from unnest(b.tags) t where strpos(t,s.q_norm)>0),false)
    or position(s.q_lower in coalesce(b.search_text,eps.cast_facts_text(b.facts)))>0
    then 5::smallint end) tier
  from s cross join nq cross join base b
   left join eps.candidate_name_keys k0 on k0.candidate_id=b.id
   -- Stored keys; for anyone without a row (written with triggers off, e.g. a restore) they are worked out here.
   left join lateral(select true hit,x.names,x.casting_norm,x.prefixes,x.skel_prefixes,x.typo
    from eps.name_search_keys(b.facts->>'name',(select a.name_ar from eps.candidate_attributes a where a.candidate_id=b.id),b.casting_id) x
    -- offset 0 keeps this a gated subquery: without it the planner flattens the join and works the keys out for
    -- everyone (about 1 ms per person), then throws them away.
    where k0.candidate_id is null offset 0) kx on true
  where s.has_q) x
 where x.tier is not null
$$;

-- 3. Owners and grants: the helpers run as eps_appearance_owner, as the other matcher helpers do; never PUBLIC.
grant create on schema eps to eps_appearance_owner;
alter function eps.cast_library_ranked(jsonb) owner to eps_appearance_owner;
alter function eps.cast_search_text_trigger() owner to eps_appearance_owner;
revoke create on schema eps from eps_appearance_owner;
do $c15s_grants$declare fn text;owner_role text;begin
 foreach fn in array array['eps.cast_facts_text(jsonb)','eps.cast_search_text_trigger()'] loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',fn);
  for owner_role in select rolname from pg_roles where rolname ~ '^eps_[a-z_]+_owner$' loop
   execute format('grant execute on function %s to %I',fn,owner_role);
  end loop;
 end loop;
end$c15s_grants$;

-- 4. One evaluation per statement for the capability check of the cast media and photo policies.
alter policy cast_media_read on eps.candidate_media
 using ((select eps.has_capability('cast.read')) and ((select eps.viewer_is_internal()) or eps.external_candidate_linked(candidate_id)));
alter policy cast_photos_read on eps.candidate_photos
 using ((select eps.has_capability('cast.read')) and ((select eps.viewer_is_internal()) or eps.external_candidate_linked(candidate_id)));

-- 5. Backfill: the stored text for everyone (the trigger keeps it current from here on). The keys trigger on the
-- projection is left out of this one update: the names did not change.
alter table eps.candidate_search_projection disable trigger name_search_keys;
update eps.candidate_search_projection p set search_text=eps.cast_facts_text(c.facts) from eps.candidates c where c.id=p.candidate_id;
alter table eps.candidate_search_projection enable trigger name_search_keys;

-- 6. Read back.
do $c15s_check$begin
 if (select pg_get_userbyid(proowner) from pg_proc where oid='eps.cast_library_ranked(jsonb)'::regprocedure)<>'eps_appearance_owner'
  or not(select prosecdef from pg_proc where oid='eps.cast_library_ranked(jsonb)'::regprocedure) then raise exception 'C15S_RANKED_OWNER_AFTER';end if;
 if exists(select 1 from eps.candidate_search_projection p join eps.candidates c on c.id=p.candidate_id where p.search_text is distinct from eps.cast_facts_text(c.facts))
 then raise exception 'C15S_BACKFILL_INCOMPLETE';end if;
 if exists(select 1 from pg_proc p cross join lateral aclexplode(p.proacl) a where p.oid in('eps.cast_facts_text(jsonb)'::regprocedure,'eps.cast_search_text_trigger()'::regprocedure)
   and (a.grantee=0 or pg_get_userbyid(a.grantee) in('anon','authenticated','service_role'))) then raise exception 'C15S_HELPER_GRANTS';end if;
 if not exists(select 1 from pg_trigger where tgrelid='eps.candidate_search_projection'::regclass and tgname='name_search_keys' and tgenabled='O') then raise exception 'C15S_KEYS_TRIGGER_OFF';end if;
end$c15s_check$;
