-- m38 (cycle 11): role cast filters (owner decisions 2026-12-02).
--
-- A role's requirements that decide who fits are structured (eps.roles.cast_filters, contract role-cast-filters.v1):
-- closed options, stored library values, whole-number ranges and yes-only flags; never free text. OR within a field,
-- AND across fields. A person whose profile lacks a filtered value does NOT fit (owner decision: unknown hides).
-- Nationality and lookalike are filterable (owner decision; reverses the m20 "never a search key" rule for role
-- filters only). They are matched only against stated/supplied values and are never inferred.
--
--  1. eps.roles.cast_filters (default {}) + eps.role_filters_check / eps.role_filters_wording. eps_update_role accepts
--     cast_filters; while a role has filters the five owned requirement lines (age range, gender, languages, accents,
--     skills) are derived from them, so slides, the Pending list and saved versions keep their existing shape.
--  2. eps.candidate_fit_values: one row per candidate with the normalised values the filters compare, kept current by a
--     trigger on eps.candidate_search_projection (which every candidate/profile/archive/appearance change refreshes).
--     eps.role_cast_fit(values, filters) -> {fits, failed[], unknown[]} is the single matching rule.
--  3. Enforcement: eps_create_assignment refuses a person who does not fit the slot's role (409
--     ROLE_REQUIREMENTS_NOT_MET) unless override_requirements=true (recorded in the casting change). eps_add_workspace_candidate
--     refuses a person who fits no open role, or the given slot_id's role, with the same override.
--  4. eps_search_candidates gains role_id / fits_any_role / show_all (role_fit and fitting_role_ids on each row,
--     role_filter.hidden_count on the first page); eps_candidate_role_fits and eps_cast_filter_options are new reads.
--  5. Response compatibility: cast_filters (role DTO) is sent only to clients declaring contract 2026-12-cycle11 or later
--     (X-EPS-Contract); every earlier web/MCP release keeps its exact response shapes. New search keys only appear when
--     the new request keys are sent.
-- Function bodies are replaced only from the exact live post-m36 sources (CRLF->LF normalised). A second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='10min';

do $m38_target$declare item record;begin
 if to_regprocedure('eps.role_cast_fit(jsonb,jsonb)') is not null
 or exists(select 1 from pg_attribute where attrelid='eps.roles'::regclass and attname='cast_filters' and not attisdropped)
 then raise exception 'M38_ALREADY_APPLIED';end if;
 if current_user<>'postgres' then raise exception 'M38_TARGET_REQUIRED';end if;
 if to_regprocedure('eps.profile_effective_values(uuid)') is null or to_regprocedure('eps.refresh_candidate_projection(uuid)') is null
 or to_regprocedure('eps.previous_client()') is null or to_regclass('eps.candidate_attributes') is null
 then raise exception 'M38_REQUIRES_M35';end if;
 for item in select * from(values
  ('public.eps_update_role(uuid,jsonb,text)','a5b4618974b39f2da14080a80b578bbe02207a246e2cc94d06c363b63c2be99f'),
  ('public.eps_create_assignment(uuid,jsonb,text)','e1439d0476d142b149b988fb3c4ddc12f821cbe0875443d7d794ce16eaee2659'),
  ('public.eps_search_candidates(jsonb)','07fa02c4846a32114573be8aeab15176e4abb5b69c8f6b76ca1c7cdd942a4def'),
  ('public.eps_add_workspace_candidate(uuid,jsonb,text)','c43c6160eb44b624930e2672cf285d530f2b9a5f5c2ef596af5c517590fcb020'),
  ('eps.specs_role_dto(uuid)','44258cde6dfa4941153b08dfd5655b904aee5be317f201aaa41cffc9fd73dbca'))v(signature,expected) loop
  if to_regprocedure(item.signature) is null or (select encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') from pg_proc where oid=item.signature::regprocedure)<>item.expected
  then raise exception 'M38_EXACT_PRECEDING_SOURCE_REQUIRED:%',item.signature;end if;
 end loop;
end$m38_target$;

-- 1. Contract, registry and helpers ------------------------------------------------------------------------------
create function eps.cycle11_client() returns boolean language sql stable parallel safe set search_path='' as $$
 select coalesce((nullif(current_setting('request.headers',true),'')::jsonb)->>'x-eps-contract','')>='2026-12-cycle11'$$;
create function eps.role_filters_registry() returns jsonb language sql immutable parallel safe set search_path='' as $$select '{"version":"role-cast-filters.v1","description":"Structured role requirements that decide which cast fit a role (cycle 11, m38). Chosen from closed options, stored library values, ranges and yes-only flags; never free text. OR within a field, AND across fields. A person whose profile lacks a filtered value does not fit. Nationality and lookalike come only from stated or supplied values and are never inferred.","rules":["enum: choose one or more closed options; the person fits when their value (or any of their values) is chosen.","value: choose one or more values that exist in the library (GET /api/v1/cast-filter-options); compared case- and space-insensitively.","range: whole-number minimum and/or maximum; age overlaps the person''s current age or stated age range.","flag: yes only; the person fits when they stated yes."],"groups":[{"key":"identity","label":"Identity"},{"key":"languages","label":"Languages"},{"key":"skills","label":"Skills"},{"key":"body","label":"Body & look"},{"key":"willingness","label":"Willingness"}],"fields":[{"key":"gender","group":"identity","label":"Gender","kind":"enum","options":[{"key":"female","label":"Female"},{"key":"male","label":"Male"}]},{"key":"age","group":"identity","label":"Age","kind":"range","min":0,"max":110,"unit":"years"},{"key":"playing_age","group":"identity","label":"Playing age","kind":"enum","options":[{"key":"baby","label":"Baby"},{"key":"kids","label":"Kids"},{"key":"child","label":"Child"},{"key":"teen_13_17","label":"Teen 13–17"},{"key":"age_18_24","label":"18–24"},{"key":"age_25_34","label":"25–34"},{"key":"age_35_44","label":"35–44"},{"key":"age_45_54","label":"45–54"},{"key":"age_55_64","label":"55–64"},{"key":"age_65_plus","label":"65+"}]},{"key":"nationality","group":"identity","label":"Nationality","kind":"value"},{"key":"lookalike","group":"identity","label":"Lookalike","kind":"value"},{"key":"languages","group":"languages","label":"Languages","kind":"value"},{"key":"dialects","group":"languages","label":"Dialects","kind":"enum","options":[{"key":"najdi","label":"Najdi"},{"key":"hejazi","label":"Hejazi"},{"key":"southern_saudi","label":"Southern (Saudi)"},{"key":"gulf","label":"Gulf"},{"key":"egyptian","label":"Egyptian"},{"key":"levantine","label":"Levantine"},{"key":"iraqi","label":"Iraqi"},{"key":"sudanese","label":"Sudanese"},{"key":"yemeni","label":"Yemeni"},{"key":"maghrebi","label":"Maghrebi"},{"key":"modern_standard","label":"Modern Standard Arabic"},{"key":"other","label":"Other"}]},{"key":"accents","group":"languages","label":"Accents","kind":"value"},{"key":"skill_categories","group":"skills","label":"Skills","kind":"enum","options":[{"key":"sport","label":"Sport"},{"key":"dance","label":"Dance"},{"key":"instrument","label":"Instrument"},{"key":"combat","label":"Martial arts / combat"},{"key":"water","label":"Swimming / water"},{"key":"riding","label":"Horse riding"},{"key":"stunt","label":"Stunts"},{"key":"other","label":"Other"}]},{"key":"driving","group":"skills","label":"Driving","kind":"enum","options":[{"key":"car_licence","label":"Car licence"},{"key":"manual","label":"Drives manual"},{"key":"motorbike_licence","label":"Motorbike licence"},{"key":"heavy_vehicle_licence","label":"Heavy vehicle licence"}]},{"key":"singing","group":"skills","label":"Sings","kind":"flag"},{"key":"voice_over","group":"skills","label":"Does voice-over","kind":"flag"},{"key":"height_cm","group":"body","label":"Height","kind":"range","min":40,"max":230,"unit":"cm"},{"key":"build","group":"body","label":"Build","kind":"enum","options":[{"key":"slim","label":"Slim"},{"key":"average","label":"Average"},{"key":"athletic","label":"Athletic"},{"key":"broad","label":"Broad"},{"key":"larger","label":"Larger build"}]},{"key":"hair_length","group":"body","label":"Hair length","kind":"enum","options":[{"key":"bald_or_shaved","label":"Bald or shaved"},{"key":"short","label":"Short"},{"key":"shoulder_length","label":"Shoulder length"},{"key":"long","label":"Long"}]},{"key":"hair_colour","group":"body","label":"Hair colour","kind":"enum","options":[{"key":"black","label":"Black"},{"key":"dark","label":"Dark (unspecified)"},{"key":"dark_brown","label":"Dark brown"},{"key":"brown","label":"Brown"},{"key":"light_brown","label":"Light brown"},{"key":"blonde","label":"Blonde"},{"key":"auburn","label":"Auburn"},{"key":"red","label":"Red / ginger"},{"key":"grey","label":"Grey"},{"key":"white","label":"White"}]},{"key":"hair_texture","group":"body","label":"Hair texture","kind":"enum","options":[{"key":"straight","label":"Straight"},{"key":"wavy","label":"Wavy"},{"key":"curly","label":"Curly"},{"key":"coily","label":"Coily / afro-textured"}]},{"key":"skin_tone","group":"body","label":"Visible skin tone","kind":"enum","options":[{"key":"very_light","label":"Very light"},{"key":"light","label":"Light"},{"key":"medium","label":"Medium"},{"key":"tan","label":"Tan"},{"key":"brown","label":"Brown"},{"key":"dark","label":"Dark"}]},{"key":"will_cut_hair","group":"willingness","label":"Will cut or change hair","kind":"flag"},{"key":"will_shave","group":"willingness","label":"Will shave or change facial hair","kind":"flag"},{"key":"will_travel","group":"willingness","label":"Will travel for a shoot","kind":"flag"},{"key":"water_scenes","group":"willingness","label":"Comfortable with water scenes","kind":"flag"},{"key":"stunt_scenes","group":"willingness","label":"Comfortable with stunt scenes","kind":"flag"},{"key":"hijab_on_camera","group":"willingness","label":"Hijab on camera","kind":"enum","options":[{"key":"always","label":"Always wears on camera"},{"key":"flexible","label":"Flexible per role"},{"key":"not_applicable","label":"Not applicable"}]}]}'::jsonb$$;
create function eps.role_filter_kind(p_key text) returns text language sql immutable parallel safe set search_path='' as $$
 select case p_key when 'gender' then 'enum' when 'age' then 'range' when 'playing_age' then 'enum' when 'nationality' then 'value' when 'lookalike' then 'value' when 'languages' then 'value' when 'dialects' then 'enum' when 'accents' then 'value' when 'skill_categories' then 'enum' when 'driving' then 'enum' when 'singing' then 'flag' when 'voice_over' then 'flag' when 'height_cm' then 'range' when 'build' then 'enum' when 'hair_length' then 'enum' when 'hair_colour' then 'enum' when 'hair_texture' then 'enum' when 'skin_tone' then 'enum' when 'will_cut_hair' then 'flag' when 'will_shave' then 'flag' when 'will_travel' then 'flag' when 'water_scenes' then 'flag' when 'stunt_scenes' then 'flag' when 'hijab_on_camera' then 'enum' end$$;
create function eps.role_filter_label(p_field text,p_key text) returns text language sql immutable parallel safe set search_path='' as $$
 select coalesce((select o->>'label' from jsonb_array_elements(eps.role_filters_registry()->'fields') x cross join jsonb_array_elements(coalesce(x->'options','[]'::jsonb)) o
  where x->>'key'=p_field and o->>'key'=p_key limit 1),p_key)$$;
create function eps.role_value_norm(p_value text) returns text language sql immutable parallel safe set search_path='' as $$
 select nullif(lower(btrim(regexp_replace(coalesce(p_value,''),'\s+',' ','g'))),'')$$;
-- Stated gender is supplied text; only clear words count. Anything else stays unknown (never guessed).
create function eps.role_gender_norm(p_value text) returns text language sql immutable parallel safe set search_path='' as $$
 select case when eps.role_value_norm(p_value) in('female','f','woman','women','girl','lady','أنثى','انثى','امرأة','إمرأة','بنت','فتاة') then 'female'
  when eps.role_value_norm(p_value) in('male','m','man','men','boy','ذكر','رجل','ولد','شاب') then 'male' end$$;

create function eps.role_filters_check(p_filters jsonb) returns void language plpgsql immutable set search_path='' as $$
declare k text;v jsonb;kind text;f jsonb;bound text;lo numeric;hi numeric;begin
 if p_filters is null or jsonb_typeof(p_filters)<>'object' or octet_length(p_filters::text)>20000 then perform eps.fail('VALIDATION_FAILED','Cast filters must be an object.',400);end if;
 for k,v in select key,value from jsonb_each(p_filters) loop
  kind:=eps.role_filter_kind(k);
  if kind is null then perform eps.fail('VALIDATION_FAILED','Unknown cast filter.',400);end if;
  if kind='flag' then
   if v<>'true'::jsonb then perform eps.fail('VALIDATION_FAILED','Yes-only cast filters accept true.',400);end if;
  elsif kind='range' then
   select x into f from jsonb_array_elements(eps.role_filters_registry()->'fields') x where x->>'key'=k;
   if jsonb_typeof(v)<>'object' or exists(select 1 from jsonb_object_keys(v) o where o not in('min','max')) then perform eps.fail('VALIDATION_FAILED','Range filters take min and max.',400);end if;
   foreach bound in array array['min','max'] loop
    if v?bound and v->bound<>'null'::jsonb and (jsonb_typeof(v->bound)<>'number' or (v->>bound)!~'^[0-9]{1,3}$'
     or (v->>bound)::numeric<(f->>'min')::numeric or (v->>bound)::numeric>(f->>'max')::numeric)
    then perform eps.fail('VALIDATION_FAILED','Range filters take whole numbers within the field bounds.',400);end if;
   end loop;
   lo:=case when jsonb_typeof(v->'min')='number' then (v->>'min')::numeric end;hi:=case when jsonb_typeof(v->'max')='number' then (v->>'max')::numeric end;
   if lo is null and hi is null or lo>hi then perform eps.fail('VALIDATION_FAILED','Range filters need a minimum or maximum, minimum not above maximum.',400);end if;
  else
   if jsonb_typeof(v)<>'array' or jsonb_array_length(v) not between 1 and 50
    or exists(select 1 from jsonb_array_elements(v) e where jsonb_typeof(e)<>'string' or length(e#>>'{}') not between 1 and 200 or btrim(e#>>'{}')='')
   then perform eps.fail('VALIDATION_FAILED','Choice filters take one to fifty choices.',400);end if;
   if kind='enum' and exists(select 1 from jsonb_array_elements_text(v) e
     where not exists(select 1 from jsonb_array_elements(eps.role_filters_registry()->'fields') x cross join jsonb_array_elements(x->'options') o where x->>'key'=k and o->>'key'=e))
   then perform eps.fail('VALIDATION_FAILED','Unknown cast filter choice.',400);end if;
   if (select count(distinct eps.role_value_norm(e)) from jsonb_array_elements_text(v) e)<>jsonb_array_length(v) then perform eps.fail('VALIDATION_FAILED','Cast filter choices repeat.',400);end if;
  end if;
 end loop;
end$$;

create function eps.role_range_text(p_range jsonb,p_unit text) returns text language sql immutable set search_path='' as $$
 select case when jsonb_typeof(p_range->'min')='number' and jsonb_typeof(p_range->'max')='number' then
   case when p_range->'min'=p_range->'max' then (p_range->>'min') else (p_range->>'min')||'–'||(p_range->>'max') end
  when jsonb_typeof(p_range->'min')='number' then (p_range->>'min')||'+'
  else 'Up to '||(p_range->>'max') end||case when p_unit='cm' then ' cm' else '' end$$;
create function eps.role_label_list(p_field text,p_values jsonb) returns text[] language sql immutable set search_path='' as $$
 select coalesce(array_agg(eps.role_filter_label(p_field,v) order by n),'{}') from jsonb_array_elements_text(coalesce(p_values,'[]'::jsonb)) with ordinality x(v,n)$$;
-- The five requirement lines the filters own (packages/domain roleFilterWording gives the same text).
create function eps.role_filters_wording(p_filters jsonb,p_requirements jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare age_parts text[];gender text[];begin
 age_parts:=array_remove(array[case when p_filters?'age' then eps.role_range_text(p_filters->'age','years') end,
  case when cardinality(eps.role_label_list('playing_age',p_filters->'playing_age'))>0 then 'Playing age '||array_to_string(eps.role_label_list('playing_age',p_filters->'playing_age'),', ') end],null);
 gender:=eps.role_label_list('gender',p_filters->'gender');
 return p_requirements||jsonb_build_object(
  'age_range',case when cardinality(age_parts)>0 then array_to_string(age_parts,' · ') end,
  'gender_requirement',case when cardinality(gender)>0 then array_to_string(gender,' or ') end,
  'languages',coalesce(p_filters->'languages','[]'::jsonb)||to_jsonb(eps.role_label_list('dialects',p_filters->'dialects')),
  'accents',coalesce(p_filters->'accents','[]'::jsonb),
  'skills',to_jsonb(eps.role_label_list('skill_categories',p_filters->'skill_categories')||eps.role_label_list('driving',p_filters->'driving')
   ||case when p_filters->'singing'='true'::jsonb then array['Sings'] else '{}'::text[] end||case when p_filters->'voice_over'='true'::jsonb then array['Voice-over'] else '{}'::text[] end));
end$$;

-- 2. Candidate fit values ------------------------------------------------------------------------------------------
-- Normalised, stated/supplied values only: the effective profile (m26, staff first), the supplied facts and the
-- archive look label. Age keeps its as-of date so the comparison ages it to today.
create function eps.role_fit_values(p_candidate uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c eps.candidates;v jsonb;look text;age_entry jsonb;bounds integer[];langs jsonb;begin
 select * into c from eps.candidates where id=p_candidate;if not found then return null;end if;
 v:=coalesce(eps.profile_effective_values(p_candidate),'{}'::jsonb);
 select a.look into look from eps.candidate_attributes a where a.candidate_id=p_candidate;
 select eps.profile_effective(jsonb_agg(x-'key')) into age_entry from jsonb_array_elements(eps.profile_entries(p_candidate)) x where x->>'key'='age_years';
 bounds:=case when jsonb_typeof(c.facts->'age_or_range')='string' then eps.cast_supplied_age_bounds(c.facts->>'age_or_range') end;
 select jsonb_agg(distinct l) into langs from(
  select eps.role_value_norm(e) l from jsonb_array_elements_text(case when jsonb_typeof(c.facts->'languages')='array' then c.facts->'languages' else '[]'::jsonb end) e
  union select eps.role_value_norm(i->>'language') from jsonb_array_elements(case when jsonb_typeof(v->'language_levels')='array' then v->'language_levels' else '[]'::jsonb end) i)s where l is not null;
 return jsonb_strip_nulls(jsonb_build_object(
  'gender',eps.role_gender_norm(c.facts->>'stated_gender'),
  'dob',v->'date_of_birth','age_years',age_entry->'value','age_as_of',age_entry->'as_of',
  'age_min',bounds[1],'age_max',bounds[2],'age_range_as_of',to_jsonb(c.age_as_of),
  'playing_age',v->'playing_age','nationality',to_jsonb(eps.role_value_norm(v->>'nationality')),'lookalike',to_jsonb(eps.role_value_norm(look)),
  'languages',langs,'dialects',v->'dialects',
  'accents',(select jsonb_agg(distinct eps.role_value_norm(e)) from jsonb_array_elements_text(case when jsonb_typeof(c.facts->'accents')='array' then c.facts->'accents' else '[]'::jsonb end) e where eps.role_value_norm(e) is not null),
  'skill_categories',(select jsonb_agg(distinct i->>'category') from jsonb_array_elements(case when jsonb_typeof(v->'skills')='array' then v->'skills' else '[]'::jsonb end) i where jsonb_typeof(i)='object' and i?'category'),
  'driving',v->'driving','singing',v->'singing','voice_over',v->'voice_over',
  'height_cm',v->'height_cm','build',v->'build','hair_length',v->'hair_length','hair_colour',v->'hair_colour','hair_texture',v->'hair_texture','skin_tone',v->'skin_tone',
  'will_cut_hair',v->'will_cut_hair','will_shave',v->'will_shave','will_travel',v->'will_travel','water_scenes',v->'water_scenes','stunt_scenes',v->'stunt_scenes',
  'hijab_on_camera',v->'hijab_on_camera'));
end$$;

create function eps.role_years_since(p_as_of jsonb) returns integer language sql stable set search_path='' as $$
 select case when jsonb_typeof(p_as_of)='string' and (p_as_of#>>'{}')~'^[0-9]{4}-[0-9]{2}-[0-9]{2}'
  then greatest(0,extract(year from age(current_date,left(p_as_of#>>'{}',10)::date))::integer) else 0 end$$;
-- The single matching rule. Filters are visited in registry order so failed/unknown lists read in form order.
create function eps.role_cast_fit(p_values jsonb,p_filters jsonb) returns jsonb language plpgsql stable set search_path='' as $$
declare vals jsonb:=coalesce(p_values,'{}'::jsonb);k text;kind text;f jsonb;val jsonb;failed text[]:='{}';unknown text[]:='{}';lo numeric;hi numeric;cmin numeric;cmax numeric;years integer;begin
 for k,kind in select x->>'key',x->>'kind' from jsonb_array_elements(eps.role_filters_registry()->'fields') with ordinality r(x,n)
  where coalesce(p_filters,'{}'::jsonb)?(x->>'key') order by n loop
  f:=p_filters->k;
  if kind='flag' then
   val:=vals->k;
   if val is null then unknown:=unknown||k;elsif val<>'true'::jsonb then failed:=failed||k;end if;
  elsif kind='range' then
   lo:=case when jsonb_typeof(f->'min')='number' then (f->>'min')::numeric end;hi:=case when jsonb_typeof(f->'max')='number' then (f->>'max')::numeric end;
   cmin:=null;cmax:=null;
   if k='age' then
    if jsonb_typeof(vals->'dob')='string' then years:=extract(year from age(current_date,(vals->>'dob')::date))::integer;cmin:=years;cmax:=years;
    elsif jsonb_typeof(vals->'age_years')='number' then cmin:=floor((vals->>'age_years')::numeric)+eps.role_years_since(vals->'age_as_of');cmax:=cmin;
    elsif jsonb_typeof(vals->'age_min')='number' then years:=eps.role_years_since(vals->'age_range_as_of');cmin:=(vals->>'age_min')::numeric+years;cmax:=(vals->>'age_max')::numeric+years;
    end if;
   elsif jsonb_typeof(vals->k)='number' then cmin:=(vals->>k)::numeric;cmax:=cmin;
   end if;
   if cmin is null then unknown:=unknown||k;elsif lo is not null and cmax<lo or hi is not null and cmin>hi then failed:=failed||k;end if;
  else
   val:=vals->k;
   if val is null or val='[]'::jsonb then unknown:=unknown||k;
   elsif not exists(select 1 from jsonb_array_elements_text(case when jsonb_typeof(val)='array' then val else jsonb_build_array(val) end) cv
     cross join jsonb_array_elements_text(f) fv where cv=case when kind='value' then eps.role_value_norm(fv) else fv end)
   then failed:=failed||k;end if;
  end if;
 end loop;
 return jsonb_build_object('fits',cardinality(failed)=0 and cardinality(unknown)=0,'failed',to_jsonb(failed),'unknown',to_jsonb(unknown));
end$$;
create function eps.role_fit_text(p_fit jsonb) returns text language sql immutable set search_path='' as $$
 select array_to_string(array(
  select (select x->>'label' from jsonb_array_elements(eps.role_filters_registry()->'fields') x where x->>'key'=k)||' not provided' from jsonb_array_elements_text(p_fit->'unknown') k
  union all select (select x->>'label' from jsonb_array_elements(eps.role_filters_registry()->'fields') x where x->>'key'=k)||' doesn''t match' from jsonb_array_elements_text(p_fit->'failed') k),'; ')$$;

create table eps.candidate_fit_values(
 candidate_id uuid primary key references eps.candidates(id) on delete cascade,
 vals jsonb not null check(jsonb_typeof(vals)='object'),
 updated_at timestamptz not null default clock_timestamp());
alter table eps.candidate_fit_values enable row level security;alter table eps.candidate_fit_values force row level security;
revoke all on eps.candidate_fit_values from public,anon,authenticated,service_role;
grant select,insert,update on eps.candidate_fit_values to eps_appearance_owner;
grant select on eps.candidate_fit_values to eps_cast_owner,eps_casting_owner;
create policy appearance_fit_values_all on eps.candidate_fit_values for all to eps_appearance_owner using(true) with check(true);
create policy cast_fit_values_read on eps.candidate_fit_values for select to eps_cast_owner using(true);
create policy casting_fit_values_read on eps.candidate_fit_values for select to eps_casting_owner using(true);

create function eps.role_fit_values_trigger() returns trigger language plpgsql security definer set search_path='' as $$begin
 insert into eps.candidate_fit_values(candidate_id,vals,updated_at) values(new.candidate_id,coalesce(eps.role_fit_values(new.candidate_id),'{}'::jsonb),clock_timestamp())
 on conflict(candidate_id) do update set vals=excluded.vals,updated_at=excluded.updated_at where eps.candidate_fit_values.vals is distinct from excluded.vals;
 return null;
end$$;
create trigger role_fit_values after insert or update on eps.candidate_search_projection for each row execute function eps.role_fit_values_trigger();

-- 3. Roles ---------------------------------------------------------------------------------------------------------
alter table eps.roles add column cast_filters jsonb not null default '{}'::jsonb constraint roles_cast_filters_object check(jsonb_typeof(cast_filters)='object');
grant update(cast_filters) on eps.roles to eps_specs_owner;
-- The Library owner reads roles and slots of projects the caller can read (role filters, add-to-project check).
grant select on eps.roles,eps.slots to eps_cast_owner;
create policy cast_roles_read on eps.roles for select to eps_cast_owner using(eps.cast_workspace_scope(workspace_id,false));
create policy cast_slots_read on eps.slots for select to eps_cast_owner using(eps.cast_workspace_scope(workspace_id,false));

create or replace function eps.specs_role_dto(p_role uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select case when eps.previous_client() then full_value-'{presentation_note}'::text[] else full_value end
  ||case when eps.cycle11_client() then coalesce((select jsonb_build_object('cast_filters',r.cast_filters) from eps.roles r where r.id=$1),'{}'::jsonb) else '{}'::jsonb end
 from(select eps.specs_role_dto_cycle7($1) full_value)s
$function$;

CREATE OR REPLACE FUNCTION public.eps_update_role(p_role_id uuid, p_input jsonb, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare role eps.roles; workspace_id uuid; payload jsonb; result jsonb; changed bigint; next_filters jsonb; begin
  perform eps.require_capability('workspaces.write'); perform eps.specs_check_body(p_input,array['row_version','name','category','requirements','clarifications','presentation_note','cast_filters']);
  if p_input?'name' then perform eps.specs_check_text(p_input->'name',false); end if;
  if p_input?'category' then perform eps.specs_check_text(p_input->'category'); end if;
  if p_input?'requirements' then perform eps.specs_check_requirements(p_input->'requirements'); end if;
  if p_input?'clarifications' then perform eps.specs_check_clarifications(p_input->'clarifications'); end if;
  if p_input?'presentation_note' then perform eps.presentation_note_check(p_input->'presentation_note'); end if;
  if p_input?'cast_filters' then perform eps.role_filters_check(p_input->'cast_filters'); end if;
  select resource.workspace_id into workspace_id from eps.roles resource where resource.id=p_role_id and eps.specs_scope(resource.workspace_id,true);
  if not found then perform eps.fail('RESOURCE_NOT_FOUND','Writable role not found.',404); end if;
  payload:=jsonb_build_object('id',p_role_id,'input',p_input); result:=eps.idempotency_begin('specs.update_role',p_idempotency_key,payload);
  perform eps.specs_lock_workspace(workspace_id); if result is not null then return result; end if;
  select * into role from eps.roles where id=p_role_id and archived_at is null for update;
  if not found then perform eps.fail('RESOURCE_NOT_FOUND','Active role not found.',404); end if;
  if eps.expected_version(p_input)<>role.row_version then perform eps.fail('STALE_RESOURCE_VERSION','Role changed.',409,role.row_version); end if;
  -- m38: while a role has cast filters, the five requirement lines they own are derived from them.
  next_filters:=coalesce(p_input->'cast_filters',role.cast_filters);
  update eps.roles set name=case when p_input?'name' then p_input->>'name' else name end,
    category=case when p_input?'category' then p_input->>'category' else category end,
    requirements=case when p_input?'cast_filters' or next_filters<>'{}'::jsonb then eps.role_filters_wording(next_filters,coalesce(p_input->'requirements',requirements)) else coalesce(p_input->'requirements',requirements) end,
    cast_filters=next_filters,
    clarifications=eps.specs_merge_clarifications(clarifications,p_input->'clarifications'),presentation_note=case when p_input?'presentation_note' then nullif(btrim(p_input->>'presentation_note'),'') else presentation_note end,row_version=row_version+1,updated_at=clock_timestamp() where id=role.id;
  get diagnostics changed=row_count; perform eps.specs_assert_rows(changed,1);
  perform eps.specs_changed(workspace_id);
  return eps.finish_mutation('specs.update_role',p_idempotency_key,payload,eps.specs_role_dto(role.id),role.id);
end $function$;

-- 4. Enforcement ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.eps_create_assignment(p_workspace_id uuid, p_input jsonb, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare slot_id uuid;pool_id uuid;expected bigint;cached jsonb;payload jsonb;item eps.assignments;sv bigint;rank bigint;result jsonb;role_filters jsonb;role_name text;fit jsonb;overridden boolean:=false;begin
 perform eps.require_capability('workspaces.write');perform eps.casting_body(p_input,array['slot_id','workspace_candidate_id','expected_slot_row_version','shortlist_included','presentation_notes','override_requirements']);
 slot_id:=eps.casting_uuid(p_input->'slot_id');pool_id:=eps.casting_uuid(p_input->'workspace_candidate_id');expected:=eps.casting_version(p_input->'expected_slot_row_version');
 if p_input?'shortlist_included'and jsonb_typeof(p_input->'shortlist_included')<>'boolean'then perform eps.fail('VALIDATION_FAILED','Shortlist must be boolean.',400);end if;
 if p_input?'override_requirements'and jsonb_typeof(p_input->'override_requirements')<>'boolean'then perform eps.fail('VALIDATION_FAILED','override_requirements must be boolean.',400);end if;
 if p_input?'presentation_notes'then perform eps.casting_text(p_input->'presentation_notes');end if;
 payload:=jsonb_build_object('id',p_workspace_id,'input',p_input);cached:=eps.casting_replay('create_assignment',p_idempotency_key,payload);
 perform eps.casting_lock_workspaces(array[p_workspace_id]);perform eps.casting_lock_slot(slot_id,p_workspace_id);
 perform 1 from eps.workspace_candidates where id=pool_id and workspace_id=p_workspace_id for update;
 if not eps.casting_pool_active(pool_id,p_workspace_id)then perform eps.fail('RESOURCE_NOT_FOUND','Active project candidate not found.',404);end if;
 if cached is not null then return cached;end if;
 select row_version into sv from eps.slots where id=slot_id;if expected<>sv then perform eps.fail('STALE_RESOURCE_VERSION','Slot changed.',409,sv);end if;
 select * into item from eps.assignments a where a.slot_id=slot_id and a.workspace_candidate_id=pool_id and a.archived_at is null;
 if found then return eps.casting_remember('create_assignment',p_idempotency_key,payload,eps.casting_assignment_dto(item.id));end if;
 -- m38: the slot's role cast filters decide who fits; a confirmed override is recorded with the change.
 select r.cast_filters,r.name into role_filters,role_name from eps.slots s join eps.roles r on r.id=s.role_id where s.id=slot_id;
 if role_filters is not null and role_filters<>'{}'::jsonb then
  fit:=eps.role_cast_fit((select f.vals from eps.candidate_fit_values f join eps.workspace_candidates p on p.candidate_id=f.candidate_id where p.id=pool_id),role_filters);
  if not (fit->>'fits')::boolean then
   if not coalesce((p_input->>'override_requirements')::boolean,false) then
    perform eps.fail('ROLE_REQUIREMENTS_NOT_MET',format('This person does not fit the %s requirements: %s.',coalesce(nullif(role_name,''),'role'),eps.role_fit_text(fit)),409);
   end if;
   overridden:=true;
  end if;
 end if;
 perform eps.casting_advance(sv);select coalesce(max(a.sort_order)+1,0)into rank from eps.assignments a where a.slot_id=slot_id and a.archived_at is null;
 if rank>9007199254740991 then perform eps.fail('ASSIGNMENT_STATE_INVALID','Assignment order budget exhausted.',409);end if;
 insert into eps.assignments(workspace_id,slot_id,workspace_candidate_id,shortlist_included,presentation_notes,sort_order)values(p_workspace_id,slot_id,pool_id,coalesce((p_input->>'shortlist_included')::boolean,false),case when p_input?'presentation_notes'then eps.casting_text(p_input->'presentation_notes')end,rank)returning * into item;
 update eps.slots set row_version=row_version+1,updated_at=clock_timestamp()where id=slot_id;perform eps.casting_changed(p_workspace_id);result:=eps.casting_assignment_dto(item.id);
 perform eps.casting_record_change(p_workspace_id,'create_assignment',item.id,jsonb_build_object('schema_version','1.0','before','[]'::jsonb,'after',jsonb_build_array(result),'details',
  jsonb_build_object('slot_id',slot_id)||case when overridden then jsonb_build_object('requirements_override',true,'role_fit',fit) else '{}'::jsonb end));
 return eps.casting_remember('create_assignment',p_idempotency_key,payload,result);
end$function$;

CREATE OR REPLACE FUNCTION public.eps_add_workspace_candidate(p_workspace_id uuid, p_input jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare candidate uuid;slot uuid;role_filters jsonb;role_name text;vals jsonb;fit jsonb;begin
 -- m38: slot_id and override_requirements are checked here and never reach the membership operation (unchanged).
 if jsonb_typeof(p_input) is distinct from 'object' then return eps.cast_mutate('add_workspace_candidate',p_workspace_id,p_input,p_idempotency_key);end if;
 if p_input?'override_requirements' and jsonb_typeof(p_input->'override_requirements')<>'boolean'
 or p_input?'slot_id' and jsonb_typeof(p_input->'slot_id')<>'string' then perform eps.fail('INVALID_REQUEST','Invalid slot or override.',400);end if;
 if jsonb_typeof(p_input->'candidate_id')='string' and not coalesce((p_input->>'override_requirements')::boolean,false)
  and eps.cast_workspace_scope(p_workspace_id,true) then
  candidate:=eps.input_uuid(p_input->>'candidate_id');
  if not exists(select 1 from eps.workspace_candidates w where w.workspace_id=p_workspace_id and w.candidate_id=candidate and w.archived_at is null) then
   select f.vals into vals from eps.candidate_fit_values f where f.candidate_id=candidate;
   if p_input?'slot_id' then
    slot:=eps.input_uuid(p_input->>'slot_id');
    select r.cast_filters,r.name into role_filters,role_name from eps.slots s join eps.roles r on r.id=s.role_id
     where s.id=slot and s.workspace_id=p_workspace_id and s.archived_at is null and r.archived_at is null;
    if not found then perform eps.fail('RESOURCE_NOT_FOUND','Active slot not found in this project.',404);end if;
    if role_filters<>'{}'::jsonb then fit:=eps.role_cast_fit(vals,role_filters);
     if not (fit->>'fits')::boolean then perform eps.fail('ROLE_REQUIREMENTS_NOT_MET',format('This person does not fit the %s requirements: %s.',coalesce(nullif(role_name,''),'role'),eps.role_fit_text(fit)),409);end if;
    end if;
   elsif exists(select 1 from eps.roles r where r.workspace_id=p_workspace_id and r.archived_at is null and r.cast_filters<>'{}'::jsonb)
    and not exists(select 1 from eps.roles r where r.workspace_id=p_workspace_id and r.archived_at is null
     and (r.cast_filters='{}'::jsonb or (eps.role_cast_fit(vals,r.cast_filters)->>'fits')::boolean)) then
    perform eps.fail('ROLE_REQUIREMENTS_NOT_MET','This person does not fit any open role in this project.',409);
   end if;
  end if;
 end if;
 return eps.cast_mutate('add_workspace_candidate',p_workspace_id,p_input-'slot_id'-'override_requirements',p_idempotency_key);
end$function$;

-- 5. Reads ---------------------------------------------------------------------------------------------------------
create function eps.role_candidate_fits(p_candidate uuid,p_role_filters jsonb,p_any_roles jsonb) returns boolean language sql stable set search_path='' as $$
 with v as(select (select f.vals from eps.candidate_fit_values f where f.candidate_id=p_candidate) vals)
 select (p_role_filters is null or p_role_filters='{}'::jsonb or (eps.role_cast_fit(v.vals,p_role_filters)->>'fits')::boolean)
  and (p_any_roles is null or not exists(select 1 from jsonb_array_elements(p_any_roles) r where r->'f'<>'{}'::jsonb)
   or exists(select 1 from jsonb_array_elements(p_any_roles) r where r->'f'='{}'::jsonb or (eps.role_cast_fit(v.vals,r->'f')->>'fits')::boolean)) from v$$;

CREATE OR REPLACE FUNCTION public.eps_search_candidates(p_search jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare key text; maximum integer; cursor_at timestamptz; cursor_id uuid; fingerprint text; ws uuid; result jsonb[]; base jsonb; role_filters jsonb; any_roles jsonb; show_all boolean; filtering boolean; hidden bigint; extra jsonb:='{}'::jsonb; begin
 perform eps.require_capability('cast.read');
 perform eps.check_input(p_search,array['q','cursor','limit','include_unknown','review_status','workspace_id','age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification','facets','facet_include_unknown','role_id','fits_any_role','show_all']);
 if p_search?'facet_include_unknown' and jsonb_typeof(p_search->'facet_include_unknown')<>'boolean' then perform eps.fail('INVALID_REQUEST','Invalid facet filter.',400); end if;
 if p_search?'facets' then perform eps.appearance_filters(jsonb_build_object('facets',p_search->'facets')); end if;
 if octet_length(p_search::text)>10000 then perform eps.fail('INVALID_REQUEST','Search exceeds the request bound.',400); end if;
 foreach key in array array['q','cursor','workspace_id','age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification','role_id'] loop
  if p_search?key and (jsonb_typeof(p_search->key)<>'string' or length(p_search->>key)>case when key='cursor' then 4000 else 500 end) then perform eps.fail('INVALID_REQUEST','Invalid search text.',400); end if;
 end loop;
 if p_search?'include_unknown' and jsonb_typeof(p_search->'include_unknown')<>'boolean' or p_search?'review_status' and p_search->>'review_status' not in('reviewed','unreviewed') then perform eps.fail('INVALID_REQUEST','Invalid search filter.',400); end if;
 if p_search?'fits_any_role' and jsonb_typeof(p_search->'fits_any_role')<>'boolean' or p_search?'show_all' and jsonb_typeof(p_search->'show_all')<>'boolean' then perform eps.fail('INVALID_REQUEST','Invalid role filter.',400); end if;
 if p_search?'limit' and (jsonb_typeof(p_search->'limit')<>'number' or (p_search->>'limit')!~'^[1-9][0-9]{0,2}$') then perform eps.fail('INVALID_REQUEST','Invalid page size.',400); end if;
 maximum:=coalesce((p_search->>'limit')::integer,25); if maximum not between 1 and 100 then perform eps.fail('INVALID_REQUEST','Invalid page size.',400); end if;
 -- m16: membership is read only in a project the caller can read.
 if p_search?'workspace_id' then ws:=eps.input_uuid(p_search->>'workspace_id');
  if not eps.cast_workspace_scope(ws,false) then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404); end if;
 end if;
 -- m38: role filters. role_id narrows to people who fit that role; fits_any_role to people who fit an open role.
 base:=p_search-'role_id'-'fits_any_role'-'show_all'; show_all:=coalesce((p_search->>'show_all')::boolean,false);
 filtering:=p_search?'role_id' or coalesce((p_search->>'fits_any_role')::boolean,false);
 if filtering and ws is null then perform eps.fail('INVALID_REQUEST','Role filters need workspace_id.',400); end if;
 if p_search?'role_id' then
  select r.cast_filters into role_filters from eps.roles r where r.id=eps.input_uuid(p_search->>'role_id') and r.workspace_id=ws and r.archived_at is null;
  if not found then perform eps.fail('RESOURCE_NOT_FOUND','Active role not found in this project.',404); end if;
 end if;
 if coalesce((p_search->>'fits_any_role')::boolean,false) then
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'f',r.cast_filters) order by r.sort_order,r.id),'[]'::jsonb) into any_roles from eps.roles r where r.workspace_id=ws and r.archived_at is null;
 end if;
 fingerprint:=encode(sha256(convert_to((p_search-'cursor'-'limit')::text,'UTF8')),'hex');
 if p_search?'cursor' and p_search->>'cursor'<>'' then select decoded.created_at,decoded.last_id into cursor_at,cursor_id from eps.cast_cursor_decode(p_search->>'cursor',fingerprint) decoded; end if;
 -- m16: newest added first (creation time, then id); the page is chosen before DTOs are built.
 with page as (
  select candidate.id,candidate.created_at,eps.cast_search_match(candidate.facts,base) search_match from eps.candidates candidate
  where candidate.archived_at is null and candidate.merged_into_candidate_id is null
   and (cursor_id is null or (candidate.created_at,candidate.id)<(cursor_at,cursor_id))
   and candidate.id in(select eps.cast_library_matches(base))
   and (not filtering or show_all or eps.role_candidate_fits(candidate.id,role_filters,any_roles))
  order by candidate.created_at desc,candidate.id desc limit maximum+1),
 active as (select eps.candidate_scans_active(array(select page.id from page)) ids)
 select array_agg(eps.cast_library_dto(page.id,page.search_match,ws,page.id=any(active.ids))
   ||case when p_search?'role_id' then jsonb_build_object('role_fit',eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.id),role_filters)) else '{}'::jsonb end
   ||case when any_roles is not null then jsonb_build_object('fitting_role_ids',coalesce((select jsonb_agg(r->'id') from jsonb_array_elements(any_roles) r
      where r->'f'='{}'::jsonb or (eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=page.id),r->'f')->>'fits')::boolean),'[]'::jsonb)) else '{}'::jsonb end
   order by page.created_at desc,page.id desc) into result from page cross join active;
 if filtering then
  if not show_all and cursor_id is null then
   select count(*) into hidden from eps.candidates candidate where candidate.archived_at is null and candidate.merged_into_candidate_id is null
    and candidate.id in(select eps.cast_library_matches(base)) and not eps.role_candidate_fits(candidate.id,role_filters,any_roles);
  end if;
  extra:=jsonb_build_object('role_filter',jsonb_build_object('hidden_count',hidden,'show_all',show_all));
 end if;
 return jsonb_build_object('data',coalesce(to_jsonb(result[1:maximum]),'[]'::jsonb),'page',jsonb_build_object('next_cursor',case when cardinality(result)>maximum
  then eps.cast_cursor_encode((result[maximum]->>'created_at')::timestamptz,(result[maximum]->>'id')::uuid,fingerprint) end))||extra;
end $function$;

-- Fit of up to 100 people against every open role of a project (In project list, tray, Library badges).
create function public.eps_candidate_role_fits(p_workspace_id uuid,p_input jsonb) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare ids uuid[];begin
 perform eps.require_capability('cast.read');perform eps.check_input(p_input,array['candidate_ids']);
 if jsonb_typeof(p_input->'candidate_ids')<>'array' or jsonb_array_length(p_input->'candidate_ids') not between 1 and 100
  or exists(select 1 from jsonb_array_elements(p_input->'candidate_ids') e where jsonb_typeof(e)<>'string') then perform eps.fail('INVALID_REQUEST','Provide 1 to 100 candidate IDs.',400);end if;
 select array_agg(distinct eps.input_uuid(e)) into ids from jsonb_array_elements_text(p_input->'candidate_ids') e;
 if not eps.cast_workspace_scope(p_workspace_id,false) then perform eps.fail('RESOURCE_NOT_FOUND','Workspace not found.',404);end if;
 return jsonb_build_object('data',coalesce((select jsonb_agg(jsonb_build_object('candidate_id',c.id,'roles',coalesce((
   select jsonb_agg(jsonb_build_object('role_id',r.id,'fit',case when r.cast_filters='{}'::jsonb then jsonb_build_object('fits',true,'failed','[]'::jsonb,'unknown','[]'::jsonb)
     else eps.role_cast_fit((select f.vals from eps.candidate_fit_values f where f.candidate_id=c.id),r.cast_filters) end) order by r.sort_order,r.id)
   from eps.roles r where r.workspace_id=p_workspace_id and r.archived_at is null),'[]'::jsonb)) order by c.id)
  from eps.candidates c where c.id=any(ids) and c.archived_at is null),'[]'::jsonb));
end$$;

-- Stored values people can choose from for the value filters (most common first, up to 300 each).
create function public.eps_cast_filter_options() returns jsonb language plpgsql stable security definer set search_path='' as $$begin
 perform eps.require_capability('cast.read');
 return jsonb_build_object('version',eps.role_filters_registry()->>'version','values',(select jsonb_object_agg(k,coalesce(items,'[]'::jsonb)) from(
  select k,(select jsonb_agg(jsonb_build_object('value',value,'count',n) order by n desc,value) from(
    select value,count(*) n from eps.candidate_fit_values f join eps.candidates c on c.id=f.candidate_id and c.archived_at is null and c.merged_into_candidate_id is null
     cross join lateral jsonb_array_elements_text(case when jsonb_typeof(f.vals->k)='array' then f.vals->k when f.vals?k then jsonb_build_array(f.vals->k) else '[]'::jsonb end) value
    group by value order by count(*) desc,value limit 300)t) items
  from unnest(array['nationality','lookalike','languages','accents']) k)s));
end$$;

-- 6. Ownership and grants ------------------------------------------------------------------------------------------
grant create on schema eps to eps_profile_owner,eps_appearance_owner;grant create on schema public to eps_cast_owner;
alter function eps.role_fit_values(uuid) owner to eps_profile_owner;
alter function eps.role_fit_values_trigger() owner to eps_appearance_owner;
alter function public.eps_candidate_role_fits(uuid,jsonb) owner to eps_cast_owner;
alter function public.eps_cast_filter_options() owner to eps_cast_owner;
revoke create on schema eps from eps_profile_owner,eps_appearance_owner;revoke create on schema public from eps_cast_owner;
do $m38_grants$declare fn text;owner_role text;begin
 foreach fn in array array['eps.cycle11_client()','eps.role_filters_registry()','eps.role_filter_kind(text)','eps.role_filter_label(text,text)','eps.role_value_norm(text)',
  'eps.role_gender_norm(text)','eps.role_filters_check(jsonb)','eps.role_range_text(jsonb,text)','eps.role_label_list(text,jsonb)','eps.role_filters_wording(jsonb,jsonb)',
  'eps.role_years_since(jsonb)','eps.role_cast_fit(jsonb,jsonb)','eps.role_fit_text(jsonb)','eps.role_candidate_fits(uuid,jsonb,jsonb)','eps.role_fit_values(uuid)','eps.role_fit_values_trigger()'] loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',fn);
  for owner_role in select rolname from pg_roles where rolname ~ '^eps_[a-z_]+_owner$' loop
   execute format('grant execute on function %s to %I',fn,owner_role);
  end loop;
 end loop;
end$m38_grants$;
grant execute on function eps.profile_effective_values(uuid),eps.profile_entries(uuid),eps.profile_effective(jsonb),eps.cast_supplied_age_bounds(text) to eps_profile_owner;
revoke all on function public.eps_candidate_role_fits(uuid,jsonb),public.eps_cast_filter_options() from public,anon,service_role;
grant execute on function public.eps_candidate_role_fits(uuid,jsonb),public.eps_cast_filter_options() to authenticated;

-- 7. Backfill: fit values for every candidate (the trigger keeps them current from here on).
do $m38_backfill$begin
 insert into eps.candidate_fit_values(candidate_id,vals) select c.id,coalesce(eps.role_fit_values(c.id),'{}'::jsonb) from eps.candidates c
 on conflict(candidate_id) do update set vals=excluded.vals,updated_at=clock_timestamp();
end$m38_backfill$;
