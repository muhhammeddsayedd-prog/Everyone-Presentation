-- m33 (cycle 10): appearance taxonomy v2 and prompt appearance-v2. Additive; v1 jobs and results keep working.
--
--  * eps.appearance_vocabulary() gains eye_colour, hair_style and piercings (contracts/appearance-taxonomy.json, attributes
--    marked "since": "appearance-taxonomy.v2"). Existing observations stay valid (the vocabulary only grows).
--  * Versions are pairs: appearance-v1 with appearance-taxonomy.v1, appearance-v2 with appearance-taxonomy.v2. The config,
--    batches and observation media accept either; a batch freezes its prompt version and its jobs carry the matching
--    taxonomy, and a result must name the taxonomy of its own job (eps.appearance_advance / eps.appearance_apply needles).
--  * The default stays appearance-v1; switching is an operator update of eps.appearance_config.
--  * Confirmed eye colour, hair style and piercings reach the candidate profile and the Library facets through m26/m27.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='2min';

do $m33$begin
 if exists(select 1 from pg_constraint where conname='appearance_config_version_pair') then raise exception 'M33_ALREADY_APPLIED';end if;
 if to_regprocedure('eps.appearance_on_scan(eps.jobs,uuid)') is null then raise exception 'M33_REQUIRES_M32';end if;
end$m33$;

create or replace function eps.appearance_vocabulary() returns jsonb language sql immutable set search_path='' as $$select '{
 "hair_length":["bald_or_shaved","short","shoulder_length","long"],
 "hair_colour":["black","dark","dark_brown","brown","light_brown","blonde","auburn","red","grey","white"],
 "hair_texture":["straight","wavy","curly","coily"],
 "facial_hair":["none","stubble","moustache","goatee","beard"],
 "glasses":["none","glasses","sunglasses"],
 "skin_tone":["very_light","light","medium","tan","brown","dark"],
 "build":["slim","average","athletic","broad","larger"],
 "playing_age":["baby","kids","child","teen_13_17","age_18_24","age_25_34","age_35_44","age_45_54","age_55_64","age_65_plus"],
 "clothing_style":["formal","smart_casual","casual","sportswear","uniform","costume"],
 "head_covering":["none","present"],
 "visible_tattoos":["none","present"],
 "eye_colour":["dark_brown","brown","hazel","amber","green","blue","grey"],
 "hair_style":["shaved_head","receding","tied_back","braids","fringe","bob","voluminous","ponytail","bun","locs"],
 "piercings":["none","present"]}'::jsonb$$;

alter table eps.appearance_config drop constraint appearance_config_prompt_version_check, drop constraint appearance_config_taxonomy_version_check,
 add constraint appearance_config_version_pair check(prompt_version='appearance-v1' and taxonomy_version='appearance-taxonomy.v1' or prompt_version='appearance-v2' and taxonomy_version='appearance-taxonomy.v2');
alter table eps.enrichment_batches drop constraint enrichment_batches_prompt_version_check,
 add constraint enrichment_batches_prompt_version_check check(prompt_version in('appearance-v1','appearance-v2'));
alter table eps.candidate_observation_media drop constraint candidate_observation_media_prompt_version_check,
 add constraint candidate_observation_media_prompt_version_check check(prompt_version in('appearance-v1','appearance-v2'));

do $m33_patch$declare item record;source text;definition text;found integer;begin
 for item in select * from(values
  ('eps.appearance_advance(uuid)'::regprocedure,$n1$'taxonomy_version','appearance-taxonomy.v1'$n1$,
   $p1$'taxonomy_version',case b.prompt_version when 'appearance-v2' then 'appearance-taxonomy.v2' else 'appearance-taxonomy.v1' end$p1$),
  ('eps.appearance_apply(eps.jobs,jsonb)'::regprocedure,$n2$p_result->>'taxonomy_version'='appearance-taxonomy.v1'$n2$,
   $p2$p_result->>'taxonomy_version'=p_job.input#>>'{configuration,taxonomy_version}'$p2$))v(signature,needle,patch) loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n') into source,definition from pg_proc where oid=item.signature;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>1 or position(item.patch in source)>0 then raise exception 'M33_ANCHOR_REQUIRED:%:%',item.signature,found;end if;
  execute replace(definition,source,replace(source,item.needle,item.patch));
 end loop;
end$m33_patch$;
