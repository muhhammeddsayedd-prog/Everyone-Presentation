-- m27 (cycle 10): Cast Library facets from the candidate profile. Additive; replaces two m20 functions exactly once.
--
--  * eps.profile_facet_keys(candidate): "facet:value" keys from the effective profile (m26): listed values, yes/no,
--    sizes as <system>_<value>, skill categories, and 10-unit bands for height (cm), weight (kg) and stated age (years).
--  * eps.appearance_projection_row keeps every m20 key and adds the profile keys. A staff entry replaces every other
--    value of its facet (an archive or appearance value the staff corrected no longer matches; "Not provided" removes it).
--  * eps.appearance_facet_keys_allowed gains the profile facets after the m20 thirteen (order kept), so filters and
--    counts (m22b) cover them with no other change. Willingness facets are internal: the Library is cast.read only and
--    nothing here reaches guests or versions.
--  * A trigger on eps.candidate_profile_values keeps the projection current; the whole projection is rebuilt once.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='30min';

do $m27$declare item record;begin
 if to_regprocedure('eps.profile_facet_keys(uuid)') is not null then raise exception 'M27_ALREADY_APPLIED';end if;
 if to_regclass('eps.candidate_profile_values') is null or to_regprocedure('eps.profile_effective_values(uuid)') is null then raise exception 'M27_REQUIRES_M26';end if;
 for item in select * from(values
  ('eps.appearance_projection_row(uuid)','c88840b00515f94434f08f6252c3c475446e5f31b38062c6b1f383b36779999d'),
  ('eps.appearance_facet_keys_allowed()','2842f3e8ffd0e2ad9f30148dd8d02fc885593758c10c69299d4493b43ad92cb9'),
  ('eps.refresh_candidate_projection(uuid)','1beb6bfcb804b980853590deecfacc8bf32866cf0d4fa48ece3044effc1e93a3'))v(signature,expected) loop
  if to_regprocedure(item.signature) is null or (select encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') from pg_proc where oid=item.signature::regprocedure)<>item.expected
  then raise exception 'M27_EXACT_PRECEDING_SOURCE_REQUIRED:%',item.signature;end if;
 end loop;
end$m27$;

-- 1. Profile facet keys.
create function eps.profile_band(p_value numeric,p_width integer) returns text language sql immutable set search_path='' as $$
 select case when p_value is null then null else (floor(p_value/p_width)*p_width)::integer||'_'||(floor(p_value/p_width)*p_width+p_width-1)::integer end$$;
create function eps.profile_facet_keys(p_candidate uuid) returns text[] language sql stable security definer set search_path='' as $$
 with v as(select key,value,eps.profile_field(key) f from jsonb_each(eps.profile_effective_values(p_candidate)))
 select coalesce(array_agg(distinct k order by k),'{}') from(
  select v.key||':'||(v.value#>>'{}') k from v where v.f->>'type'='enum' and v.f->>'filter'='facet'
  union all select v.key||':'||e from v cross join jsonb_array_elements_text(v.value) e where v.f->>'type'='multi_enum' and v.f->>'filter'='facet'
  union all select v.key||':'||case when v.value='true'::jsonb then 'yes' else 'no' end from v where v.f->>'type'='boolean3' and v.f->>'filter'='facet'
  union all select v.key||':'||(v.value->>'system')||'_'||(v.value->>'value') from v where v.f->>'type'='size' and v.f->>'filter'='facet'
  union all select 'skills:'||(i->>'category') from v cross join jsonb_array_elements(v.value) i where v.key='skills' and i ? 'category'
  union all select 'height_band:'||eps.profile_band((v.value#>>'{}')::numeric,10) from v where v.key='height_cm'
  union all select 'weight_band:'||eps.profile_band((v.value#>>'{}')::numeric,10) from v where v.key='weight_kg'
  union all select 'age_band:'||eps.profile_band((v.value#>>'{}')::numeric,10) from v where v.key='age_years')x
 where split_part(k,':',1)=any(eps.appearance_facet_keys_allowed())$$;

create function eps.profile_staff_fields(p_candidate uuid) returns text[] language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(field_key order by field_key),'{}') from eps.candidate_profile_values where candidate_id=p_candidate and source='staff'$$;

-- 2. Allowed facets: the m20 thirteen in their order, then the profile facets.
create or replace function eps.appearance_facet_keys_allowed() returns text[] language sql immutable set search_path='' as $$
 select array['talent_type','city','stated_gender','playing_age','skin_tone','hair_length','hair_colour','hair_texture','facial_hair','glasses','build','languages','tags','height_band','weight_band','age_band','guardian_consent','hair_style','eye_colour','visible_tattoos','piercings','top_size','trousers_size','dress_size','suit_size','shoe_size','kids_size','dialects','voice_over','singing','skills','driving','will_cut_hair','will_shave','will_travel','water_scenes','stunt_scenes','hijab_on_camera']$$;

-- 3. Projection row: m20 body plus the profile keys (see header).
create or replace function eps.appearance_projection_row(p_candidate uuid) returns eps.candidate_search_projection language plpgsql stable security definer set search_path='' as $$
declare c eps.candidates;a eps.candidate_attributes;keys text[]:='{}';row_value eps.candidate_search_projection;begin
 select * into c from eps.candidates where id=p_candidate;if not found then return null;end if;
 select * into a from eps.candidate_attributes where candidate_id=p_candidate;
 keys:=keys||coalesce((select array_agg('city:'||v) from(select eps.appearance_norm(c.facts->>'city') v)x where v is not null),'{}');
 keys:=keys||coalesce((select array_agg('stated_gender:'||v) from(select eps.appearance_norm(c.facts->>'stated_gender') v)x where v is not null),'{}');
 if jsonb_typeof(c.facts->'languages')='array' then
  keys:=keys||coalesce((select array_agg(distinct 'languages:'||eps.appearance_norm(l)) from jsonb_array_elements_text(c.facts->'languages') l where eps.appearance_norm(l) is not null),'{}');end if;
 if a.candidate_id is not null then
  -- Supplied look, nationality and country labels are never facets (taxonomy forbidden_attributes); free-text skin tone
  -- only counts when it maps onto the closed vocabulary.
  keys:=keys||array['talent_type:'||a.talent_type];
  if eps.appearance_value_valid('skin_tone',eps.appearance_supplied_key('skin_tone',a.skin_tone)) and eps.appearance_supplied_key('skin_tone',a.skin_tone)<>'unknown' then
   keys:=keys||('skin_tone:'||eps.appearance_supplied_key('skin_tone',a.skin_tone));end if;
  keys:=keys||coalesce((select array_agg('playing_age:'||eps.appearance_supplied_key('playing_age',v)) from unnest(a.playing_age) v),'{}')
   ||coalesce((select array_agg('hair_length:'||eps.appearance_supplied_key('hair_length',v)) from unnest(a.hair_length) v),'{}')
   ||coalesce((select array_agg('hair_length:bald_or_shaved'::text) from unnest(a.hair_style) v where v in('Bald','Shaved Head')),'{}')
   ||coalesce((select array_agg('hair_texture:'||eps.appearance_supplied_key('hair_texture',v)) from unnest(a.hair_texture) v),'{}')
   ||coalesce((select array_agg('hair_colour:'||eps.appearance_supplied_key('hair_colour',v)) from unnest(a.hair_colour) v),'{}')
   ||coalesce((select array_agg('tags:'||eps.appearance_norm(v)) from unnest(a.tags) v where eps.appearance_tag_facet_ok(v,a.nationality,a.country)),'{}');
 end if;
 keys:=keys||coalesce((select array_agg(o.attribute||':'||case o.status when 'overridden' then o.override_value else o.suggested_value end)
  from eps.candidate_observations o join eps.candidate_observation_media m on m.id=o.media_id
  where o.candidate_id=p_candidate and o.status in('confirmed','overridden') and (not m.ambiguous or m.target_person_index=o.person_index)
   and o.attribute in('playing_age','skin_tone','hair_length','hair_colour','hair_texture','facial_hair','glasses','build')
   and case o.status when 'overridden' then o.override_value else o.suggested_value end<>'unknown'),'{}');
 -- m27: profile facets. A staff entry replaces every other value of its facet; other sources add to them.
 keys:=array(select k from unnest(keys) k where not split_part(k,':',1)=any(eps.profile_staff_fields(p_candidate)))||eps.profile_facet_keys(p_candidate);
 select coalesce(array_agg(distinct k order by k),'{}') into keys from unnest(keys) k;
 row_value.candidate_id:=c.id;row_value.active:=c.archived_at is null and c.merged_into_candidate_id is null;
 row_value.name_norm:=eps.appearance_norm(c.facts->>'name');row_value.name_ar_norm:=eps.appearance_norm(a.name_ar);row_value.casting_id_norm:=lower(c.casting_id);
 row_value.tags:=coalesce((select array_agg(distinct eps.appearance_norm(v)) from unnest(a.tags) v where eps.appearance_tag_facet_ok(v,a.nationality,a.country)),'{}');
 row_value.facet_keys:=keys;row_value.facet_names:=coalesce((select array_agg(distinct split_part(k,':',1) order by split_part(k,':',1)) from unnest(keys) k),'{}');
 row_value.updated_at:=clock_timestamp();return row_value;
end$$;

-- 4. Keep the projection current when profile values change.
create function eps.profile_projection_trigger() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform eps.refresh_candidate_projection(case when tg_op='DELETE' then old.candidate_id else new.candidate_id end);return null;
end$$;
create trigger profile_projection after insert or update or delete on eps.candidate_profile_values for each row execute function eps.profile_projection_trigger();

-- 5. Ownership and rights (same owners as m20/m26; nothing PUBLIC).
grant create on schema eps to eps_profile_owner;
alter function eps.profile_band(numeric,integer) owner to eps_profile_owner;
alter function eps.profile_facet_keys(uuid) owner to eps_profile_owner;
alter function eps.profile_staff_fields(uuid) owner to eps_profile_owner;
alter function eps.profile_projection_trigger() owner to eps_profile_owner;
revoke create on schema eps from eps_profile_owner;
revoke all on function eps.profile_band(numeric,integer),eps.profile_facet_keys(uuid),eps.profile_staff_fields(uuid),eps.profile_projection_trigger() from public,anon,authenticated,service_role;
grant execute on function eps.profile_facet_keys(uuid),eps.profile_staff_fields(uuid) to eps_appearance_owner;
grant execute on function eps.appearance_facet_keys_allowed() to eps_profile_owner;
grant execute on function eps.refresh_candidate_projection(uuid) to eps_profile_owner;

-- 6. Rebuild the projection once (archive tags now also feed glasses/build/facial hair/hair style through the profile).
do $m27_rebuild$declare c uuid;begin
 for c in select id from eps.candidates order by id loop perform eps.refresh_candidate_projection(c);end loop;
end$m27_rebuild$;
