-- m26 (cycle 10): structured candidate profile. Additive.
--
--  * eps.candidate_profiles (one concurrency token per candidate) and eps.candidate_profile_values: one row per
--    (candidate, field, stored source). Stored sources are staff, video (a transcript statement) and slate (text read
--    from a frame). A staff row with value null means "Not provided" and hides every lower source.
--  * Derived sources are computed live and never copied, so they cannot go stale:
--      archive      eps.candidate_attributes (m09 import record, unchanged; staff rows override it, which is how archive
--                   data becomes editable),
--      appearance   confirmed/overridden A4 observations (m20) on unambiguous media or the confirmed target person,
--      facts_parse  the legacy facts.height_measurements text read by eps.profile_parse_measurements (mirror of
--                   parseLegacyMeasurements in packages/domain/src/profile.ts; same corpus checked on both sides).
--  * Precedence: staff > video/slate (newest as-of) > appearance > archive > facts_parse.
--  * public.eps_get_candidate_profile (cast.read) and public.eps_update_candidate_profile (cast.write, Idempotency-Key,
--    optimistic row_version, staff entries only).
--  * eps.candidate_media.duration_ms (tape length, filled by later scans).
-- The field registry mirrors contracts/candidate-profile-fields.json (tests/domain/profile-sql-mirror.test.ts).
-- Only height_cm is client-visible; no guest, version or presentation role is granted anything here.
-- Nothing is inferred: measurements, sizes, age, nationality and dialects never come from appearance.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='2min';

do $m26$begin
 if to_regclass('eps.candidate_profile_values') is not null or exists(select 1 from pg_roles where rolname='eps_profile_owner') then raise exception 'M26_ALREADY_APPLIED';end if;
 if to_regclass('eps.candidate_observations') is null or to_regclass('eps.candidate_attributes') is null
  or to_regprocedure('eps.appearance_supplied_key(text,text)') is null or to_regprocedure('eps.appearance_vocabulary()') is null then raise exception 'M26_REQUIRES_M09_M20';end if;
end$m26$;

-- 1. One owner role for every m26 object. No login; it inherits only what authenticated already has.
create role eps_profile_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_profile_owner to postgres;
grant authenticated to eps_profile_owner with inherit true,set false,admin false;
grant usage on schema eps,public to eps_profile_owner;

-- 2. Registry and pure validation helpers (immutable; used by check constraints).
create function eps.profile_field_registry() returns jsonb language sql immutable set search_path='' as $$select '{"version":"candidate-profile-fields.v1","description":"Structured candidate profile (cycle 10). One registry for the domain, database and contracts. The eleven presentation facts stay separate and unchanged. Every stored value records its source, evidence and as-of date. Staff entries always win; AI never overwrites them.","rules":["Measurements, sizes, weight, age and date of birth come only from what the person says, slate text, archive records or staff. They are never estimated from appearance.","Appearance values from the model are suggestions until a person confirms them (A4 review); only confirmed values become a profile source.","Dialects, languages and nationality are stated information only; they are never inferred from a voice, face, name or clothing.","Only fields with visibility client may reach slides, PDFs or guest links. In v1 that is height_cm alone.","A unitless height between 40 and 230 is centimetres; other unitless lengths are centimetres and unitless weights are kilograms (owner decision 2026-11-26).","Willingness fields are internal: producers and editors see and filter them; they are never presented to clients or guests."],"sources":[{"key":"staff","label":"Entered by staff","rank":1},{"key":"video","label":"Said on video","rank":2},{"key":"slate","label":"Slate on video","rank":2},{"key":"appearance","label":"Confirmed from photos/video","rank":3},{"key":"archive","label":"Cast archive","rank":4},{"key":"facts_parse","label":"Read from the height/measurements text","rank":5}],"units":{"cm":{"label":"cm","alternatives":["ft_in","in","m","mm"]},"kg":{"label":"kg","alternatives":["lb"]},"years":{"label":"years"}},"groups":[{"key":"identity","label":"Identity"},{"key":"body","label":"Body measurements"},{"key":"sizes","label":"Clothing sizes"},{"key":"appearance","label":"Appearance"},{"key":"languages","label":"Languages and voice"},{"key":"skills","label":"Skills"},{"key":"experience","label":"Experience"},{"key":"willingness","label":"Willingness","internal_note":"Internal only. Never shown to clients or guests."}],"size_systems":{"letter":{"label":"Letter","kind":"list","values":["XXS","XS","S","M","L","XL","XXL","3XL","4XL","5XL"]},"eu":{"label":"EU","kind":"number","min":16,"max":70,"step":0.5},"uk":{"label":"UK","kind":"number","min":0,"max":30,"step":0.5},"us":{"label":"US","kind":"number","min":0,"max":30,"step":0.5},"waist_length":{"label":"W/L (inches)","kind":"pattern","pattern":"^W(2[0-9]|[34][0-9]|5[0-6])(/L(2[4-9]|3[0-9]))?$","example":"W32/L32"},"kids_age":{"label":"Kids (age)","kind":"pattern","pattern":"^([0-9]|1[0-6])(-([1-9]|1[0-6]))?Y$","example":"6-7Y"},"kids_height":{"label":"Kids (height cm)","kind":"number","min":50,"max":176,"step":1}},"fields":[{"key":"name_ar","group":"identity","label":"Arabic name","type":"text","max_length":500,"visibility":"internal","sources":["staff","video","archive"],"filter":"none"},{"key":"date_of_birth","group":"identity","label":"Date of birth","type":"date","visibility":"internal","sources":["staff","video","slate"],"filter":"none"},{"key":"age_years","group":"identity","label":"Age","type":"number","unit":"years","min":0,"max":110,"decimals":1,"as_of_required":true,"visibility":"internal","sources":["staff","video","slate"],"filter":"range"},{"key":"nationality","group":"identity","label":"Nationality (as stated)","type":"text","max_length":200,"visibility":"internal","sources":["staff","video","archive"],"filter":"none"},{"key":"country_of_residence","group":"identity","label":"Country of residence","type":"text","max_length":200,"visibility":"internal","sources":["staff","video","archive"],"filter":"none"},{"key":"talent_type","group":"identity","label":"Talent type","type":"enum","values":[{"key":"talent","label":"Talent"},{"key":"real_family","label":"Real family"},{"key":"group","label":"Group"}],"visibility":"internal","sources":["staff","archive"],"filter":"facet"},{"key":"guardian_consent","group":"identity","label":"Guardian consent (minors)","type":"enum","values":[{"key":"recorded","label":"Recorded"},{"key":"not_recorded","label":"Not recorded"}],"visibility":"internal","sources":["staff"],"filter":"facet"},{"key":"height_cm","group":"body","label":"Height","type":"number","unit":"cm","min":40,"max":230,"decimals":1,"visibility":"client","sources":["staff","video","slate","facts_parse"],"filter":"range"},{"key":"weight_kg","group":"body","label":"Weight","type":"number","unit":"kg","min":2,"max":250,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"range"},{"key":"chest_cm","group":"body","label":"Chest / bust","type":"number","unit":"cm","min":30,"max":200,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"},{"key":"waist_cm","group":"body","label":"Waist","type":"number","unit":"cm","min":30,"max":200,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"},{"key":"hips_cm","group":"body","label":"Hips","type":"number","unit":"cm","min":30,"max":200,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"},{"key":"inseam_cm","group":"body","label":"Inseam","type":"number","unit":"cm","min":20,"max":120,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"},{"key":"neck_cm","group":"body","label":"Neck / collar","type":"number","unit":"cm","min":15,"max":70,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"},{"key":"head_cm","group":"body","label":"Head","type":"number","unit":"cm","min":30,"max":70,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"},{"key":"top_size","group":"sizes","label":"Top / shirt","type":"size","systems":["letter","eu"],"default_system":"letter","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"},{"key":"trousers_size","group":"sizes","label":"Trousers","type":"size","systems":["eu","waist_length","letter"],"default_system":"eu","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"},{"key":"dress_size","group":"sizes","label":"Dress","type":"size","systems":["eu","uk","us","letter"],"default_system":"eu","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"},{"key":"suit_size","group":"sizes","label":"Suit / jacket","type":"size","systems":["eu","letter"],"default_system":"eu","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"},{"key":"shoe_size","group":"sizes","label":"Shoe","type":"size","systems":["eu","uk","us"],"default_system":"eu","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"},{"key":"kids_size","group":"sizes","label":"Kids clothing","type":"size","systems":["kids_age","kids_height"],"default_system":"kids_age","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"},{"key":"abaya_length_cm","group":"sizes","label":"Abaya / thobe length","type":"number","unit":"cm","min":60,"max":180,"decimals":0,"visibility":"internal","sources":["staff","video","slate"],"filter":"none"},{"key":"hair_length","group":"appearance","label":"Hair length","type":"enum","appearance_attribute":"hair_length","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"},{"key":"hair_colour","group":"appearance","label":"Hair colour","type":"enum","appearance_attribute":"hair_colour","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"},{"key":"hair_texture","group":"appearance","label":"Hair texture","type":"enum","appearance_attribute":"hair_texture","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"},{"key":"hair_style","group":"appearance","label":"Hair style","type":"multi_enum","values":[{"key":"shaved_head","label":"Shaved head"},{"key":"receding","label":"Receding"},{"key":"tied_back","label":"Tied back"},{"key":"braids","label":"Braids"},{"key":"fringe","label":"Fringe"},{"key":"bob","label":"Bob"},{"key":"voluminous","label":"Voluminous"},{"key":"ponytail","label":"Ponytail"},{"key":"bun","label":"Bun"},{"key":"locs","label":"Locs"}],"archive_aliases":{"Shaved Head":"shaved_head","Receding":"receding","Tied Back":"tied_back","Braids":"braids","Fringe":"fringe","Bob":"bob","Voluminous":"voluminous"},"visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"},{"key":"hair_colouring","group":"appearance","label":"Hair colouring","type":"multi_enum","values":[{"key":"highlights","label":"Highlights"},{"key":"dyed","label":"Dyed"},{"key":"bleached","label":"Bleached"}],"archive_aliases":{"Highlights":"highlights","Dyed":"dyed","Bleached":"bleached"},"visibility":"internal","sources":["staff","archive"],"filter":"none"},{"key":"facial_hair","group":"appearance","label":"Facial hair","type":"enum","appearance_attribute":"facial_hair","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"},{"key":"glasses","group":"appearance","label":"Glasses","type":"enum","appearance_attribute":"glasses","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"},{"key":"skin_tone","group":"appearance","label":"Visible skin tone","type":"enum","appearance_attribute":"skin_tone","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"},{"key":"build","group":"appearance","label":"Build","type":"enum","appearance_attribute":"build","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"},{"key":"playing_age","group":"appearance","label":"Playing age","type":"multi_enum","appearance_attribute":"playing_age","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"},{"key":"eye_colour","group":"appearance","label":"Eye colour","type":"enum","values":[{"key":"dark_brown","label":"Dark brown"},{"key":"brown","label":"Brown"},{"key":"hazel","label":"Hazel"},{"key":"amber","label":"Amber"},{"key":"green","label":"Green"},{"key":"blue","label":"Blue"},{"key":"grey","label":"Grey"}],"visibility":"internal","sources":["staff","appearance"],"filter":"facet"},{"key":"head_covering","group":"appearance","label":"Head covering","type":"enum","appearance_attribute":"head_covering","visibility":"internal","sources":["staff","appearance","archive"],"filter":"none"},{"key":"visible_tattoos","group":"appearance","label":"Visible tattoos","type":"enum","appearance_attribute":"visible_tattoos","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"},{"key":"piercings","group":"appearance","label":"Visible piercings","type":"enum","values":[{"key":"none","label":"None"},{"key":"present","label":"Present"}],"visibility":"internal","sources":["staff","appearance"],"filter":"facet"},{"key":"distinguishing_marks","group":"appearance","label":"Distinguishing marks","type":"text","max_length":500,"visibility":"internal","sources":["staff"],"filter":"none"},{"key":"language_levels","group":"languages","label":"Languages","type":"list","max_items":20,"item":[{"key":"language","type":"text","max_length":100,"required":true},{"key":"level","type":"enum","values":[{"key":"native","label":"Native"},{"key":"fluent","label":"Fluent"},{"key":"conversational","label":"Conversational"},{"key":"basic","label":"Basic"}]}],"visibility":"internal","sources":["staff","video"],"filter":"none"},{"key":"dialects","group":"languages","label":"Dialects (as stated)","type":"multi_enum","values":[{"key":"najdi","label":"Najdi"},{"key":"hejazi","label":"Hejazi"},{"key":"southern_saudi","label":"Southern (Saudi)"},{"key":"gulf","label":"Gulf"},{"key":"egyptian","label":"Egyptian"},{"key":"levantine","label":"Levantine"},{"key":"iraqi","label":"Iraqi"},{"key":"sudanese","label":"Sudanese"},{"key":"yemeni","label":"Yemeni"},{"key":"maghrebi","label":"Maghrebi"},{"key":"modern_standard","label":"Modern Standard Arabic"},{"key":"other","label":"Other"}],"visibility":"internal","sources":["staff","video"],"filter":"facet"},{"key":"voice_over","group":"languages","label":"Does voice-over","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"},{"key":"singing","group":"languages","label":"Sings","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"},{"key":"skills","group":"skills","label":"Skills","type":"list","max_items":50,"item":[{"key":"name","type":"text","max_length":120,"required":true},{"key":"category","type":"enum","required":true,"values":[{"key":"sport","label":"Sport"},{"key":"dance","label":"Dance"},{"key":"instrument","label":"Instrument"},{"key":"combat","label":"Martial arts / combat"},{"key":"water","label":"Swimming / water"},{"key":"riding","label":"Horse riding"},{"key":"stunt","label":"Stunts"},{"key":"other","label":"Other"}]},{"key":"level","type":"enum","values":[{"key":"professional","label":"Professional"},{"key":"advanced","label":"Advanced"},{"key":"intermediate","label":"Intermediate"},{"key":"beginner","label":"Beginner"}]}],"facet_item_key":"category","visibility":"internal","sources":["staff","video"],"filter":"facet"},{"key":"driving","group":"skills","label":"Driving","type":"multi_enum","values":[{"key":"car_licence","label":"Car licence"},{"key":"manual","label":"Drives manual"},{"key":"motorbike_licence","label":"Motorbike licence"},{"key":"heavy_vehicle_licence","label":"Heavy vehicle licence"}],"visibility":"internal","sources":["staff","video"],"filter":"facet"},{"key":"occupation","group":"skills","label":"Occupation","type":"text","max_length":200,"visibility":"internal","sources":["staff","video"],"filter":"none"},{"key":"acting_training","group":"skills","label":"Acting training","type":"text","max_length":1000,"visibility":"internal","sources":["staff","video"],"filter":"none"},{"key":"projects","group":"experience","label":"Previous projects","type":"list","max_items":100,"item":[{"key":"title","type":"text","max_length":200,"required":true},{"key":"year","type":"number","min":1950,"max":2100,"decimals":0},{"key":"role","type":"text","max_length":200},{"key":"kind","type":"enum","values":[{"key":"tvc","label":"TV commercial"},{"key":"film","label":"Film"},{"key":"series","label":"Series"},{"key":"digital","label":"Digital / social"},{"key":"theatre","label":"Theatre"},{"key":"other","label":"Other"}]}],"visibility":"internal","sources":["staff","video"],"filter":"none"},{"key":"agency","group":"experience","label":"Agency","type":"text","max_length":200,"visibility":"internal","sources":["staff","video"],"filter":"none"},{"key":"will_cut_hair","group":"willingness","label":"Will cut or change hair","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"},{"key":"will_shave","group":"willingness","label":"Will shave or change facial hair","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"},{"key":"will_travel","group":"willingness","label":"Will travel for a shoot","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"},{"key":"water_scenes","group":"willingness","label":"Comfortable with water scenes","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"},{"key":"stunt_scenes","group":"willingness","label":"Comfortable with stunt scenes","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"},{"key":"hijab_on_camera","group":"willingness","label":"Hijab on camera (as stated)","type":"enum","values":[{"key":"always","label":"Always wears on camera"},{"key":"flexible","label":"Flexible per role"},{"key":"not_applicable","label":"Not applicable"}],"visibility":"internal","sources":["staff","video"],"filter":"facet"}]}'::jsonb$$;
-- <generated:profile-lookups> written by tools/cycle10/generate-profile-registry.mjs; one small literal per branch so a
-- lookup never re-parses the whole registry.
create function eps.profile_field(p_key text) returns jsonb language plpgsql immutable set search_path='' as $$begin return case p_key
 when 'name_ar' then '{"key":"name_ar","group":"identity","label":"Arabic name","type":"text","max_length":500,"visibility":"internal","sources":["staff","video","archive"],"filter":"none"}'::jsonb
 when 'date_of_birth' then '{"key":"date_of_birth","group":"identity","label":"Date of birth","type":"date","visibility":"internal","sources":["staff","video","slate"],"filter":"none"}'::jsonb
 when 'age_years' then '{"key":"age_years","group":"identity","label":"Age","type":"number","unit":"years","min":0,"max":110,"decimals":1,"as_of_required":true,"visibility":"internal","sources":["staff","video","slate"],"filter":"range"}'::jsonb
 when 'nationality' then '{"key":"nationality","group":"identity","label":"Nationality (as stated)","type":"text","max_length":200,"visibility":"internal","sources":["staff","video","archive"],"filter":"none"}'::jsonb
 when 'country_of_residence' then '{"key":"country_of_residence","group":"identity","label":"Country of residence","type":"text","max_length":200,"visibility":"internal","sources":["staff","video","archive"],"filter":"none"}'::jsonb
 when 'talent_type' then '{"key":"talent_type","group":"identity","label":"Talent type","type":"enum","values":[{"key":"talent","label":"Talent"},{"key":"real_family","label":"Real family"},{"key":"group","label":"Group"}],"visibility":"internal","sources":["staff","archive"],"filter":"facet"}'::jsonb
 when 'guardian_consent' then '{"key":"guardian_consent","group":"identity","label":"Guardian consent (minors)","type":"enum","values":[{"key":"recorded","label":"Recorded"},{"key":"not_recorded","label":"Not recorded"}],"visibility":"internal","sources":["staff"],"filter":"facet"}'::jsonb
 when 'height_cm' then '{"key":"height_cm","group":"body","label":"Height","type":"number","unit":"cm","min":40,"max":230,"decimals":1,"visibility":"client","sources":["staff","video","slate","facts_parse"],"filter":"range"}'::jsonb
 when 'weight_kg' then '{"key":"weight_kg","group":"body","label":"Weight","type":"number","unit":"kg","min":2,"max":250,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"range"}'::jsonb
 when 'chest_cm' then '{"key":"chest_cm","group":"body","label":"Chest / bust","type":"number","unit":"cm","min":30,"max":200,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"}'::jsonb
 when 'waist_cm' then '{"key":"waist_cm","group":"body","label":"Waist","type":"number","unit":"cm","min":30,"max":200,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"}'::jsonb
 when 'hips_cm' then '{"key":"hips_cm","group":"body","label":"Hips","type":"number","unit":"cm","min":30,"max":200,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"}'::jsonb
 when 'inseam_cm' then '{"key":"inseam_cm","group":"body","label":"Inseam","type":"number","unit":"cm","min":20,"max":120,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"}'::jsonb
 when 'neck_cm' then '{"key":"neck_cm","group":"body","label":"Neck / collar","type":"number","unit":"cm","min":15,"max":70,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"}'::jsonb
 when 'head_cm' then '{"key":"head_cm","group":"body","label":"Head","type":"number","unit":"cm","min":30,"max":70,"decimals":1,"visibility":"internal","sources":["staff","video","slate","facts_parse"],"filter":"none"}'::jsonb
 when 'top_size' then '{"key":"top_size","group":"sizes","label":"Top / shirt","type":"size","systems":["letter","eu"],"default_system":"letter","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"}'::jsonb
 when 'trousers_size' then '{"key":"trousers_size","group":"sizes","label":"Trousers","type":"size","systems":["eu","waist_length","letter"],"default_system":"eu","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"}'::jsonb
 when 'dress_size' then '{"key":"dress_size","group":"sizes","label":"Dress","type":"size","systems":["eu","uk","us","letter"],"default_system":"eu","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"}'::jsonb
 when 'suit_size' then '{"key":"suit_size","group":"sizes","label":"Suit / jacket","type":"size","systems":["eu","letter"],"default_system":"eu","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"}'::jsonb
 when 'shoe_size' then '{"key":"shoe_size","group":"sizes","label":"Shoe","type":"size","systems":["eu","uk","us"],"default_system":"eu","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"}'::jsonb
 when 'kids_size' then '{"key":"kids_size","group":"sizes","label":"Kids clothing","type":"size","systems":["kids_age","kids_height"],"default_system":"kids_age","visibility":"internal","sources":["staff","video","slate"],"filter":"facet"}'::jsonb
 when 'abaya_length_cm' then '{"key":"abaya_length_cm","group":"sizes","label":"Abaya / thobe length","type":"number","unit":"cm","min":60,"max":180,"decimals":0,"visibility":"internal","sources":["staff","video","slate"],"filter":"none"}'::jsonb
 when 'hair_length' then '{"key":"hair_length","group":"appearance","label":"Hair length","type":"enum","appearance_attribute":"hair_length","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"}'::jsonb
 when 'hair_colour' then '{"key":"hair_colour","group":"appearance","label":"Hair colour","type":"enum","appearance_attribute":"hair_colour","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"}'::jsonb
 when 'hair_texture' then '{"key":"hair_texture","group":"appearance","label":"Hair texture","type":"enum","appearance_attribute":"hair_texture","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"}'::jsonb
 when 'hair_style' then '{"key":"hair_style","group":"appearance","label":"Hair style","type":"multi_enum","values":[{"key":"shaved_head","label":"Shaved head"},{"key":"receding","label":"Receding"},{"key":"tied_back","label":"Tied back"},{"key":"braids","label":"Braids"},{"key":"fringe","label":"Fringe"},{"key":"bob","label":"Bob"},{"key":"voluminous","label":"Voluminous"},{"key":"ponytail","label":"Ponytail"},{"key":"bun","label":"Bun"},{"key":"locs","label":"Locs"}],"archive_aliases":{"Shaved Head":"shaved_head","Receding":"receding","Tied Back":"tied_back","Braids":"braids","Fringe":"fringe","Bob":"bob","Voluminous":"voluminous"},"visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"}'::jsonb
 when 'hair_colouring' then '{"key":"hair_colouring","group":"appearance","label":"Hair colouring","type":"multi_enum","values":[{"key":"highlights","label":"Highlights"},{"key":"dyed","label":"Dyed"},{"key":"bleached","label":"Bleached"}],"archive_aliases":{"Highlights":"highlights","Dyed":"dyed","Bleached":"bleached"},"visibility":"internal","sources":["staff","archive"],"filter":"none"}'::jsonb
 when 'facial_hair' then '{"key":"facial_hair","group":"appearance","label":"Facial hair","type":"enum","appearance_attribute":"facial_hair","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"}'::jsonb
 when 'glasses' then '{"key":"glasses","group":"appearance","label":"Glasses","type":"enum","appearance_attribute":"glasses","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"}'::jsonb
 when 'skin_tone' then '{"key":"skin_tone","group":"appearance","label":"Visible skin tone","type":"enum","appearance_attribute":"skin_tone","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"}'::jsonb
 when 'build' then '{"key":"build","group":"appearance","label":"Build","type":"enum","appearance_attribute":"build","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"}'::jsonb
 when 'playing_age' then '{"key":"playing_age","group":"appearance","label":"Playing age","type":"multi_enum","appearance_attribute":"playing_age","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"}'::jsonb
 when 'eye_colour' then '{"key":"eye_colour","group":"appearance","label":"Eye colour","type":"enum","values":[{"key":"dark_brown","label":"Dark brown"},{"key":"brown","label":"Brown"},{"key":"hazel","label":"Hazel"},{"key":"amber","label":"Amber"},{"key":"green","label":"Green"},{"key":"blue","label":"Blue"},{"key":"grey","label":"Grey"}],"visibility":"internal","sources":["staff","appearance"],"filter":"facet"}'::jsonb
 when 'head_covering' then '{"key":"head_covering","group":"appearance","label":"Head covering","type":"enum","appearance_attribute":"head_covering","visibility":"internal","sources":["staff","appearance","archive"],"filter":"none"}'::jsonb
 when 'visible_tattoos' then '{"key":"visible_tattoos","group":"appearance","label":"Visible tattoos","type":"enum","appearance_attribute":"visible_tattoos","visibility":"internal","sources":["staff","appearance","archive"],"filter":"facet"}'::jsonb
 when 'piercings' then '{"key":"piercings","group":"appearance","label":"Visible piercings","type":"enum","values":[{"key":"none","label":"None"},{"key":"present","label":"Present"}],"visibility":"internal","sources":["staff","appearance"],"filter":"facet"}'::jsonb
 when 'distinguishing_marks' then '{"key":"distinguishing_marks","group":"appearance","label":"Distinguishing marks","type":"text","max_length":500,"visibility":"internal","sources":["staff"],"filter":"none"}'::jsonb
 when 'language_levels' then '{"key":"language_levels","group":"languages","label":"Languages","type":"list","max_items":20,"item":[{"key":"language","type":"text","max_length":100,"required":true},{"key":"level","type":"enum","values":[{"key":"native","label":"Native"},{"key":"fluent","label":"Fluent"},{"key":"conversational","label":"Conversational"},{"key":"basic","label":"Basic"}]}],"visibility":"internal","sources":["staff","video"],"filter":"none"}'::jsonb
 when 'dialects' then '{"key":"dialects","group":"languages","label":"Dialects (as stated)","type":"multi_enum","values":[{"key":"najdi","label":"Najdi"},{"key":"hejazi","label":"Hejazi"},{"key":"southern_saudi","label":"Southern (Saudi)"},{"key":"gulf","label":"Gulf"},{"key":"egyptian","label":"Egyptian"},{"key":"levantine","label":"Levantine"},{"key":"iraqi","label":"Iraqi"},{"key":"sudanese","label":"Sudanese"},{"key":"yemeni","label":"Yemeni"},{"key":"maghrebi","label":"Maghrebi"},{"key":"modern_standard","label":"Modern Standard Arabic"},{"key":"other","label":"Other"}],"visibility":"internal","sources":["staff","video"],"filter":"facet"}'::jsonb
 when 'voice_over' then '{"key":"voice_over","group":"languages","label":"Does voice-over","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"}'::jsonb
 when 'singing' then '{"key":"singing","group":"languages","label":"Sings","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"}'::jsonb
 when 'skills' then '{"key":"skills","group":"skills","label":"Skills","type":"list","max_items":50,"item":[{"key":"name","type":"text","max_length":120,"required":true},{"key":"category","type":"enum","required":true,"values":[{"key":"sport","label":"Sport"},{"key":"dance","label":"Dance"},{"key":"instrument","label":"Instrument"},{"key":"combat","label":"Martial arts / combat"},{"key":"water","label":"Swimming / water"},{"key":"riding","label":"Horse riding"},{"key":"stunt","label":"Stunts"},{"key":"other","label":"Other"}]},{"key":"level","type":"enum","values":[{"key":"professional","label":"Professional"},{"key":"advanced","label":"Advanced"},{"key":"intermediate","label":"Intermediate"},{"key":"beginner","label":"Beginner"}]}],"facet_item_key":"category","visibility":"internal","sources":["staff","video"],"filter":"facet"}'::jsonb
 when 'driving' then '{"key":"driving","group":"skills","label":"Driving","type":"multi_enum","values":[{"key":"car_licence","label":"Car licence"},{"key":"manual","label":"Drives manual"},{"key":"motorbike_licence","label":"Motorbike licence"},{"key":"heavy_vehicle_licence","label":"Heavy vehicle licence"}],"visibility":"internal","sources":["staff","video"],"filter":"facet"}'::jsonb
 when 'occupation' then '{"key":"occupation","group":"skills","label":"Occupation","type":"text","max_length":200,"visibility":"internal","sources":["staff","video"],"filter":"none"}'::jsonb
 when 'acting_training' then '{"key":"acting_training","group":"skills","label":"Acting training","type":"text","max_length":1000,"visibility":"internal","sources":["staff","video"],"filter":"none"}'::jsonb
 when 'projects' then '{"key":"projects","group":"experience","label":"Previous projects","type":"list","max_items":100,"item":[{"key":"title","type":"text","max_length":200,"required":true},{"key":"year","type":"number","min":1950,"max":2100,"decimals":0},{"key":"role","type":"text","max_length":200},{"key":"kind","type":"enum","values":[{"key":"tvc","label":"TV commercial"},{"key":"film","label":"Film"},{"key":"series","label":"Series"},{"key":"digital","label":"Digital / social"},{"key":"theatre","label":"Theatre"},{"key":"other","label":"Other"}]}],"visibility":"internal","sources":["staff","video"],"filter":"none"}'::jsonb
 when 'agency' then '{"key":"agency","group":"experience","label":"Agency","type":"text","max_length":200,"visibility":"internal","sources":["staff","video"],"filter":"none"}'::jsonb
 when 'will_cut_hair' then '{"key":"will_cut_hair","group":"willingness","label":"Will cut or change hair","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"}'::jsonb
 when 'will_shave' then '{"key":"will_shave","group":"willingness","label":"Will shave or change facial hair","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"}'::jsonb
 when 'will_travel' then '{"key":"will_travel","group":"willingness","label":"Will travel for a shoot","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"}'::jsonb
 when 'water_scenes' then '{"key":"water_scenes","group":"willingness","label":"Comfortable with water scenes","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"}'::jsonb
 when 'stunt_scenes' then '{"key":"stunt_scenes","group":"willingness","label":"Comfortable with stunt scenes","type":"boolean3","visibility":"internal","sources":["staff","video"],"filter":"facet"}'::jsonb
 when 'hijab_on_camera' then '{"key":"hijab_on_camera","group":"willingness","label":"Hijab on camera (as stated)","type":"enum","values":[{"key":"always","label":"Always wears on camera"},{"key":"flexible","label":"Flexible per role"},{"key":"not_applicable","label":"Not applicable"}],"visibility":"internal","sources":["staff","video"],"filter":"facet"}'::jsonb
 end;end$$;
create function eps.profile_source_rank(p_source text) returns integer language plpgsql immutable set search_path='' as $$begin return case p_source
 when 'staff' then 1
 when 'video' then 2
 when 'slate' then 2
 when 'appearance' then 3
 when 'archive' then 4
 when 'facts_parse' then 5
 end;end$$;
create function eps.profile_size_system(p_system text) returns jsonb language plpgsql immutable set search_path='' as $$begin return case p_system
 when 'letter' then '{"label":"Letter","kind":"list","values":["XXS","XS","S","M","L","XL","XXL","3XL","4XL","5XL"]}'::jsonb
 when 'eu' then '{"label":"EU","kind":"number","min":16,"max":70,"step":0.5}'::jsonb
 when 'uk' then '{"label":"UK","kind":"number","min":0,"max":30,"step":0.5}'::jsonb
 when 'us' then '{"label":"US","kind":"number","min":0,"max":30,"step":0.5}'::jsonb
 when 'waist_length' then '{"label":"W/L (inches)","kind":"pattern","pattern":"^W(2[0-9]|[34][0-9]|5[0-6])(/L(2[4-9]|3[0-9]))?$","example":"W32/L32"}'::jsonb
 when 'kids_age' then '{"label":"Kids (age)","kind":"pattern","pattern":"^([0-9]|1[0-6])(-([1-9]|1[0-6]))?Y$","example":"6-7Y"}'::jsonb
 when 'kids_height' then '{"label":"Kids (height cm)","kind":"number","min":50,"max":176,"step":1}'::jsonb
 end;end$$;
-- </generated:profile-lookups>
create function eps.profile_source_allowed(p_key text,p_source text) returns boolean language sql immutable set search_path='' as $$
 select coalesce((eps.profile_field(p_key)->'sources') ? p_source,false)$$;
-- Closed values: A4 vocabulary for appearance-backed fields (never "unknown"), else the registry's own list.
create function eps.profile_options(p_field jsonb) returns jsonb language sql immutable set search_path='' as $$
 select case when p_field ? 'appearance_attribute' then eps.appearance_vocabulary()->(p_field->>'appearance_attribute')
  else coalesce((select jsonb_agg(v->>'key' order by n) from jsonb_array_elements(p_field->'values') with ordinality t(v,n)),'[]'::jsonb) end$$;
create function eps.profile_text_ok(p_text text,p_max integer) returns boolean language sql immutable set search_path='' as $$
 select p_text is not null and length(p_text) between 1 and p_max and p_text=btrim(regexp_replace(p_text,'\s+',' ','g')) and p_text!~'[[:cntrl:]]'$$;
create function eps.profile_number_ok(p_value jsonb,p_min numeric,p_max numeric,p_decimals integer) returns boolean language sql immutable set search_path='' as $$
 select jsonb_typeof(p_value)='number' and (p_value#>>'{}')::numeric between p_min and p_max
  and (p_value#>>'{}')::numeric=round((p_value#>>'{}')::numeric,coalesce(p_decimals,0))$$;
create function eps.profile_date_ok(p_text text) returns boolean language plpgsql immutable set search_path='' as $$
declare d date;begin
 if p_text is null or p_text!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false;end if;
 d:=p_text::date;return to_char(d,'YYYY-MM-DD')=p_text and d>=date '1900-01-01';
exception when others then return false;end$$;
create function eps.profile_size_ok(p_system text,p_value jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare s jsonb:=eps.profile_size_system(p_system);n numeric;begin
 if s is null or p_value is null then return false;end if;
 if s->>'kind'='list' then return jsonb_typeof(p_value)='string' and (s->'values') ? (p_value#>>'{}');end if;
 if s->>'kind'='pattern' then return jsonb_typeof(p_value)='string' and (p_value#>>'{}') ~ (s->>'pattern');end if;
 if jsonb_typeof(p_value)<>'number' then return false;end if;
 n:=(p_value#>>'{}')::numeric;
 return n between (s->>'min')::numeric and (s->>'max')::numeric and mod(n-(s->>'min')::numeric,(s->>'step')::numeric)=0;
end$$;
-- Same rules as validateProfileValue (packages/domain/src/profile.ts) on normalised values: trimmed text, registry order
-- for multi values, exact list item properties. Future dates are refused by the write function, not here.
create function eps.profile_value_valid(p_key text,p_value jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare f jsonb:=eps.profile_field(p_key);t text;opts jsonb;item jsonb;part jsonb;v jsonb;begin
 if f is null or p_value is null or p_value='null'::jsonb then return false;end if;
 t:=f->>'type';
 if t='number' then return eps.profile_number_ok(p_value,(f->>'min')::numeric,(f->>'max')::numeric,(f->>'decimals')::integer);
 elsif t='text' then return jsonb_typeof(p_value)='string' and eps.profile_text_ok(p_value#>>'{}',coalesce((f->>'max_length')::integer,500));
 elsif t='date' then return jsonb_typeof(p_value)='string' and eps.profile_date_ok(p_value#>>'{}');
 elsif t='boolean3' then return jsonb_typeof(p_value)='boolean';
 elsif t='enum' then return jsonb_typeof(p_value)='string' and eps.profile_options(f) ? (p_value#>>'{}');
 elsif t='multi_enum' then
  opts:=eps.profile_options(f);
  return jsonb_typeof(p_value)='array' and jsonb_array_length(p_value) between 1 and jsonb_array_length(opts)
   and not exists(select 1 from jsonb_array_elements(p_value) e where jsonb_typeof(e)<>'string' or not opts ? (e#>>'{}'))
   and p_value=(select jsonb_agg(o order by n) from jsonb_array_elements_text(opts) with ordinality x(o,n) where p_value ? o);
 elsif t='size' then
  return jsonb_typeof(p_value)='object' and (select count(*) from jsonb_object_keys(p_value))=2 and p_value ? 'system' and p_value ? 'value'
   and jsonb_typeof(p_value->'system')='string' and (f->'systems') ? (p_value->>'system') and eps.profile_size_ok(p_value->>'system',p_value->'value');
 elsif t='list' then
  if jsonb_typeof(p_value)<>'array' or jsonb_array_length(p_value) not between 1 and coalesce((f->>'max_items')::integer,50) then return false;end if;
  for item in select e from jsonb_array_elements(p_value) e loop
   if jsonb_typeof(item)<>'object' then return false;end if;
   if exists(select 1 from jsonb_object_keys(item) k where not exists(select 1 from jsonb_array_elements(f->'item') p where p->>'key'=k)) then return false;end if;
   for part in select p from jsonb_array_elements(f->'item') p loop
    v:=item->(part->>'key');
    if v is null then if coalesce((part->>'required')::boolean,false) then return false;end if;continue;end if;
    if part->>'type'='text' and not(jsonb_typeof(v)='string' and eps.profile_text_ok(v#>>'{}',coalesce((part->>'max_length')::integer,200))) then return false;end if;
    if part->>'type'='number' and not eps.profile_number_ok(v,(part->>'min')::numeric,(part->>'max')::numeric,(part->>'decimals')::integer) then return false;end if;
    if part->>'type'='enum' and not(jsonb_typeof(v)='string' and eps.profile_options(part) ? (v#>>'{}')) then return false;end if;
   end loop;
  end loop;
  return true;
 end if;
 return false;
end$$;

-- 3. Legacy "Height / measurements" reader: mirror of parseLegacyMeasurements. Only values it can identify; a unitless
-- height is centimetres (owner rule), a unitless weight kilograms, an ambiguous unitless circumference is left unread.
create function eps.profile_height_at(p_fragment text,p_strict boolean) returns jsonb language plpgsql immutable set search_path='' as $$
declare m text[];cm numeric;num numeric;u text;begin
 m:=regexp_match(p_fragment,'^(([0-9]) ?(?:''|′|ft|feet|foot) ?([0-9]{1,2})?(?: ?(?:"|″|''''|inch(?:es)?|in))?)(?![A-Za-z0-9])','i');
 if m is not null then
  cm:=round(m[2]::numeric*30.48+coalesce(m[3],'0')::numeric*2.54,1);
  return case when cm between 40 and 230 then jsonb_build_object('value',trim_scale(cm),'raw',btrim(m[1])) end;
 end if;
 m:=regexp_match(p_fragment,'^(([0-9]{1,3}(?:[.,][0-9]{1,2})?)\s*(centimet(?:er|re)s?|cm|millimet(?:er|re)s?|mm|met(?:er|re)s?|m|inch(?:es)?|in(?! +[A-Za-z])|")?)(?![A-Za-z0-9])','i');
 if m is null then return null;end if;
 num:=replace(m[2],',','.')::numeric;u:=lower(m[3]);
 if p_strict and u is null and p_fragment!~'^\s*[0-9]{1,3}(?:[.,][0-9]{1,2})?\s*\.?\s*$' and p_fragment!~'^[0-9]{1,3}(?:[.,][0-9]{1,2})?\s*[,;/]' then return null;end if;
 if u is not null then
  cm:=round(case when u like 'cm%' or u like 'centi%' then num when u like 'mm%' or u like 'milli%' then num/10 when u='m' or u like 'met%' then num*100 else num*2.54 end,1);
 elsif num between 40 and 230 then cm:=round(num,1);
 elsif num between 1 and 2.3 and m[2]~'[.,]' then cm:=round(num*100,1);
 else return null;end if;
 return case when cm between 40 and 230 then jsonb_build_object('value',trim_scale(cm),'raw',btrim(m[1])) end;
end$$;
create function eps.profile_circumference(p_text text,p_labels text,p_min numeric) returns jsonb language plpgsql immutable set search_path='' as $$
declare m text[];cm numeric;num numeric;u text;begin
 m:=regexp_match(p_text,'((?:'||p_labels||')\s*(?:[-:=]|is(?![A-Za-z]))?\s*([0-9]{1,3}(?:[.,][0-9]{1,2})?)\s*(cm|centimet(?:er|re)s?|inch(?:es)?|in|")?)(?![A-Za-z0-9])','i');
 if m is null then return null;end if;
 num:=replace(m[2],',','.')::numeric;u:=lower(m[3]);
 if u is null then if num<p_min then return null;end if;cm:=round(num,1);
 elsif u like 'c%' then cm:=round(num,1);
 else cm:=round(num*2.54,1);end if;
 return case when cm between 30 and 200 then jsonb_build_object('value',trim_scale(cm),'raw',btrim(m[1])) end;
end$$;
create function eps.profile_parse_measurements(p_text text) returns jsonb language plpgsql immutable set search_path='' as $$
declare s text;r jsonb:='{}';h jsonb;w jsonb;m text[];pos integer;kg numeric;num numeric;
 units constant text:='kgs?|kilo(?:gram)?s?|kilos|lbs?|pounds?|كجم|كغ|كيلو';begin
 if p_text is null then return r;end if;
 s:=btrim(regexp_replace(translate(p_text,'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫،','01234567890123456789.,'),'\s+',' ','g'));
 if s='' or s~*'^(not provided|pending)$' then return r;end if;
 pos:=regexp_instr(s,'(?:(?<![A-Za-z])height(?![A-Za-z])|tall|طول|الطول)\s*(?:[-:=]|is(?![A-Za-z]))?\s*',1,1,1,'i');
 if pos>0 then h:=eps.profile_height_at(substr(s,pos),false);end if;
 if h is null then h:=eps.profile_height_at(s,true);end if;
 m:=regexp_match(s,'((?:(?<![A-Za-z])weight(?![A-Za-z])|weighs|وزن|الوزن)\s*(?:[-:=]|is(?![A-Za-z]))?\s*([0-9]{1,3}(?:[.,][0-9]{1,2})?)\s*('||units||')?)(?![A-Za-z0-9])','i');
 if m is null then m:=regexp_match(s,'(?<![0-9.,])(([0-9]{1,3}(?:[.,][0-9]{1,2})?)\s*('||units||'))(?![A-Za-z])','i');end if;
 if m is not null then
  num:=replace(m[2],',','.')::numeric;
  kg:=case when lower(m[3])~'^(lb|pound)' then round(num*0.45359237,1) else round(num,1) end;
  if kg between 2 and 250 then w:=jsonb_build_object('value',trim_scale(kg),'raw',btrim(m[1]));end if;
 end if;
 if h is not null and not(w is not null and h->>'raw'=w->>'raw') then r:=r||jsonb_build_object('height_cm',h);end if;
 if w is not null then r:=r||jsonb_build_object('weight_kg',w);end if;
 r:=r||coalesce(jsonb_build_object('chest_cm',eps.profile_circumference(s,'(?<![A-Za-z])(?:chest|bust)(?![A-Za-z])|الصدر|صدر',60)),'{}')
  ||coalesce(jsonb_build_object('waist_cm',eps.profile_circumference(s,'(?<![A-Za-z])waist(?![A-Za-z])|الخصر|خصر',50)),'{}')
  ||coalesce(jsonb_build_object('hips_cm',eps.profile_circumference(s,'(?<![A-Za-z])hips?(?![A-Za-z])|الورك|ورك',60)),'{}');
 return jsonb_strip_nulls(r);
end$$;

-- 4. Stored values.
create table eps.candidate_profiles(
 candidate_id uuid primary key references eps.candidates(id) on delete restrict,
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 updated_at timestamptz not null default clock_timestamp());
create table eps.candidate_profile_values(
 id uuid primary key default gen_random_uuid(),
 candidate_id uuid not null references eps.candidate_profiles(candidate_id) on delete restrict,
 field_key text not null check(eps.profile_field(field_key) is not null),
 source text not null check(source in('staff','video','slate') and eps.profile_source_allowed(field_key,source)),
 value jsonb check(value is null and source='staff' or value is not null and eps.profile_value_valid(field_key,value)),
 raw text check(raw is null or length(raw) between 1 and 1000),
 as_of date check(as_of is null or as_of>=date '1900-01-01'),
 evidence jsonb check(evidence is null or jsonb_typeof(evidence)='object' and evidence->>'kind' in('transcript','frame') and octet_length(evidence::text)<=4000),
 set_by uuid references auth.users(id) on delete restrict,
 job_id uuid references eps.jobs(id) on delete restrict,
 set_at timestamptz not null default clock_timestamp(),
 unique(candidate_id,field_key,source),
 check((source='staff')=(set_by is not null) and (source='staff')=(evidence is null) and (source<>'staff' or job_id is null)),
 check(field_key<>'age_years' or value is null or as_of is not null));
comment on table eps.candidate_profile_values is 'Stored candidate profile values (staff, video statement, slate). Archive, confirmed appearance and parsed legacy text are derived live by eps.profile_entries.';
alter table eps.candidate_media add column duration_ms bigint check(duration_ms is null or duration_ms between 0 and 86400000);
comment on column eps.candidate_media.duration_ms is 'Tape length from the media probe (cycle 10); null until a scan records it.';

-- 5. Derived sources and the effective value.
-- Archive tags that name a closed appearance value (exact, case-insensitive). Anything else stays an attributed archive tag.
create function eps.profile_archive_tag_map() returns jsonb language sql immutable set search_path='' as $$select '{
 "facial_hair":{"clean shaven":"none","stubble":"stubble","moustache":"moustache","grey moustache":"moustache","thick moustache":"moustache","light moustache":"moustache",
  "white moustache":"moustache","goatee":"goatee","beard":"beard","full beard":"beard","grey beard":"beard","white beard":"beard","ginger beard":"beard","dark beard":"beard"},
 "glasses":{"glasses":"glasses","tinted glasses":"glasses","sunglasses":"sunglasses"},
 "build":{"slim":"slim","average build":"average","athletic":"athletic","bodybuilder":"broad","heavy build":"larger"},
 "head_covering":{"hijab":"present","black hijab":"present","white hijab":"present","grey hijab":"present"},
 "visible_tattoos":{"tattoo":"present","tattoos":"present"}}'::jsonb$$;
-- One closed value from several archive labels: the strongest facial hair (beard over moustache over stubble), else
-- the first in vocabulary order.
create function eps.profile_pick(p_key text,p_values text[]) returns jsonb language sql immutable set search_path='' as $$
 select case when eps.profile_field(p_key)->>'type'='multi_enum' then
   (select jsonb_agg(o order by n) from jsonb_array_elements_text(eps.profile_options(eps.profile_field(p_key))) with ordinality x(o,n) where o=any(p_values))
  else (select to_jsonb(o) from jsonb_array_elements_text(eps.profile_options(eps.profile_field(p_key))) with ordinality x(o,n) where o=any(p_values)
   order by case when p_key='facial_hair' then -n else n end limit 1) end$$;
create function eps.profile_archive_entries(p_candidate uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a eps.candidate_attributes;picked jsonb:='{}';tags text[];k text;labels text[];v jsonb;evidence jsonb;stamp text;result jsonb:='[]';
 norm constant text:='\s+';begin
 select * into a from eps.candidate_attributes where candidate_id=p_candidate;
 if not found then return result;end if;
 evidence:=jsonb_build_object('kind','archive','source_project',a.source_project,'source_id',a.source_id);
 stamp:=to_jsonb(coalesce(a.imported_at,a.created_at))#>>'{}';
 tags:=coalesce((select array_agg(lower(btrim(regexp_replace(t,norm,' ','g')))) from unnest(a.tags) t),'{}');
 picked:=picked||jsonb_build_object('name_ar',to_jsonb(nullif(btrim(regexp_replace(coalesce(a.name_ar,''),norm,' ','g')),'')),
  'talent_type',to_jsonb(a.talent_type),
  'nationality',to_jsonb(nullif(btrim(regexp_replace(coalesce(a.nationality,''),norm,' ','g')),'')),
  'country_of_residence',to_jsonb(nullif(btrim(regexp_replace(coalesce(a.country,''),norm,' ','g')),'')),
  'skin_tone',eps.profile_pick('skin_tone',array[eps.appearance_supplied_key('skin_tone',a.skin_tone)]),
  'playing_age',eps.profile_pick('playing_age',(select array_agg(eps.appearance_supplied_key('playing_age',x)) from unnest(a.playing_age) x)),
  'hair_length',eps.profile_pick('hair_length',(select array_agg(eps.appearance_supplied_key('hair_length',x)) from unnest(a.hair_length||(select coalesce(array_agg(y),'{}') from unnest(a.hair_style) y where y in('Bald','Shaved Head'))) x)),
  'hair_texture',eps.profile_pick('hair_texture',(select array_agg(eps.appearance_supplied_key('hair_texture',x)) from unnest(a.hair_texture) x)),
  'hair_colour',eps.profile_pick('hair_colour',(select array_agg(eps.appearance_supplied_key('hair_colour',x)) from unnest(a.hair_colour) x)),
  'hair_style',eps.profile_pick('hair_style',(select array_agg(eps.profile_field('hair_style')->'archive_aliases'->>x) from unnest(a.hair_style) x)),
  'hair_colouring',eps.profile_pick('hair_colouring',(select array_agg(eps.profile_field('hair_colouring')->'archive_aliases'->>x) from unnest(a.hair_colouring) x)));
 foreach k in array array['facial_hair','glasses','build','head_covering','visible_tattoos'] loop
  labels:=(select array_agg(eps.profile_archive_tag_map()->k->>t) from unnest(tags) t where eps.profile_archive_tag_map()->k ? t);
  picked:=picked||jsonb_build_object(k,eps.profile_pick(k,coalesce(labels,'{}')));
 end loop;
 for k,v in select key,value from jsonb_each(picked) loop
  if v is not null and v<>'null'::jsonb and eps.profile_source_allowed(k,'archive') and eps.profile_value_valid(k,v) then
   result:=result||jsonb_build_array(jsonb_build_object('key',k,'source','archive','value',v,'raw',null,'as_of',null,'evidence',evidence,'set_by',null,'set_at',stamp));
  end if;
 end loop;
 return result;
end$$;
-- Confirmed or corrected observations on unambiguous media (or the confirmed target person); the newest media wins.
-- playing_age keeps every confirmed band of that newest media.
create function eps.profile_appearance_entries(p_candidate uuid) returns jsonb language sql stable security definer set search_path='' as $$
 with confirmed as(
  select o.id,o.attribute,case o.status when 'overridden' then o.override_value else o.suggested_value end as value,o.reviewed_by,o.reviewed_at,m.media_added_at,m.id media_id
  from eps.candidate_observations o join eps.candidate_observation_media m on m.id=o.media_id
  where o.candidate_id=p_candidate and o.status in('confirmed','overridden') and (not m.ambiguous or m.target_person_index=o.person_index)
   and eps.profile_source_allowed(o.attribute,'appearance')),
 newest as(select distinct on(attribute) attribute,media_id,id,value,reviewed_by,reviewed_at,media_added_at from confirmed where value<>'unknown'
  order by attribute,media_added_at desc,reviewed_at desc,id)
 select coalesce(jsonb_agg(entry),'[]'::jsonb) from(
  select jsonb_build_object('key',n.attribute,'source','appearance',
   'value',case when eps.profile_field(n.attribute)->>'type'='multi_enum' then eps.profile_pick(n.attribute,(select array_agg(c.value) from confirmed c where c.attribute=n.attribute and c.media_id=n.media_id and c.value<>'unknown'))
    else to_jsonb(n.value) end,
   'raw',null,'as_of',to_jsonb(n.media_added_at::date),'evidence',jsonb_build_object('kind','observation','observation_id',n.id),
   'set_by',n.reviewed_by,'set_at',to_jsonb(n.reviewed_at)#>>'{}') entry from newest n)x
 where eps.profile_value_valid(entry->>'key',entry->'value')$$;
create function eps.profile_facts_entries(p_candidate uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('key',p.key,'source','facts_parse','value',p.value->'value','raw',p.value->>'raw','as_of',null,
   'evidence',jsonb_build_object('kind','facts','text',c.facts->>'height_measurements'),'set_by',null,'set_at',to_jsonb(c.updated_at)#>>'{}') order by p.key),'[]'::jsonb)
 from eps.candidates c cross join lateral jsonb_each(eps.profile_parse_measurements(c.facts->>'height_measurements')) p
 where c.id=p_candidate and eps.profile_source_allowed(p.key,'facts_parse') and eps.profile_value_valid(p.key,p.value->'value')$$;
create function eps.profile_entries(p_candidate uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_agg(jsonb_build_object('key',v.field_key,'source',v.source,'value',v.value,'raw',v.raw,'as_of',v.as_of,'evidence',v.evidence,
   'set_by',v.set_by,'set_at',to_jsonb(v.set_at)#>>'{}')) from eps.candidate_profile_values v where v.candidate_id=p_candidate),'[]'::jsonb)
  ||eps.profile_archive_entries(p_candidate)||eps.profile_appearance_entries(p_candidate)||eps.profile_facts_entries(p_candidate)$$;
-- Same precedence as effectiveProfileEntry: lowest rank, newest as-of, newest write; a staff "Not provided" wins.
create function eps.profile_effective(p_entries jsonb) returns jsonb language sql immutable set search_path='' as $$
 select e from jsonb_array_elements(coalesce(p_entries,'[]'::jsonb)) e
 where e->'value'<>'null'::jsonb or e->>'source'='staff'
 order by eps.profile_source_rank(e->>'source'),coalesce(e->>'as_of','') desc,e->>'set_at' desc limit 1$$;
create function eps.profile_dto(p_candidate uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare entries jsonb:=eps.profile_entries(p_candidate);version bigint;begin
 select row_version into version from eps.candidate_profiles where candidate_id=p_candidate;
 return jsonb_build_object('candidate_id',p_candidate,'row_version',coalesce(version,1),'registry_version',eps.profile_field_registry()->>'version',
  'fields',(select jsonb_agg(jsonb_build_object('key',f->>'key','effective',eps.profile_effective(x.items),'entries',coalesce(x.items,'[]'::jsonb)) order by n)
   from jsonb_array_elements(eps.profile_field_registry()->'fields') with ordinality t(f,n)
   cross join lateral(select jsonb_agg(e-'key' order by eps.profile_source_rank(e->>'source'),e->>'set_at' desc) items from jsonb_array_elements(entries) e where e->>'key'=f->>'key')x));
end$$;
-- Effective values only, keyed by field (for search projection, snapshot seeding and other server-side readers).
create function eps.profile_effective_values(p_candidate uuid) returns jsonb language sql stable security definer set search_path='' as $$
 with all_entries as materialized(select eps.profile_entries(p_candidate) entries)
 select coalesce(jsonb_object_agg(k,e->'value'),'{}'::jsonb) from(
  select x->>'key' k,eps.profile_effective(jsonb_agg(x-'key')) e from all_entries a cross join jsonb_array_elements(a.entries) x group by x->>'key')s
 where e is not null and e->'value'<>'null'::jsonb$$;

-- 6. Read and write.
create function public.eps_get_candidate_profile(p_candidate_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$begin
 perform eps.require_capability('cast.read');
 if p_candidate_id is null or not exists(select 1 from eps.candidates where id=p_candidate_id) then perform eps.fail('RESOURCE_NOT_FOUND','Candidate not found.',404);end if;
 return jsonb_build_object('data',eps.profile_dto(p_candidate_id));
end$$;
-- body: {"row_version":n,"changes":[{"key":k,"action":"set","value":v,"raw"?:text,"as_of"?:date}|{"key":k,"action":"not_provided"}|{"key":k,"action":"clear"}]}
-- Staff entries only: set stores a staff value, not_provided stores a staff "Not provided", clear removes the staff entry so
-- the stated/archive/appearance/parsed value shows again. Unchanged changes do not bump row_version. Same key and body
-- replays the first response (eps.idempotency_records).
create function public.eps_update_candidate_profile(p_candidate_id uuid,p_input jsonb,p_idempotency_key text) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare payload jsonb;replay jsonb;profile eps.candidate_profiles;c eps.candidates;change jsonb;f jsonb;k text;act text;v jsonb;raw_text text;as_of_date date;
 changed boolean:=false;principal uuid:=auth.uid();old eps.candidate_profile_values;begin
 perform eps.require_capability('cast.read');perform eps.require_capability('cast.write');
 if p_idempotency_key is null or length(p_idempotency_key) not between 16 and 200 then perform eps.fail('VALIDATION_FAILED','Provide a stable Idempotency-Key.',400);end if;
 if jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>200000 or exists(select 1 from jsonb_object_keys(p_input) x where x not in('row_version','changes'))
  or jsonb_typeof(p_input->'row_version') is distinct from 'number' or jsonb_typeof(p_input->'changes') is distinct from 'array'
  or jsonb_array_length(p_input->'changes') not between 1 and 100 then perform eps.fail('VALIDATION_FAILED','Send row_version and 1-100 changes.',400);end if;
 if exists(select 1 from jsonb_array_elements(p_input->'changes') e where jsonb_typeof(e)<>'object' or jsonb_typeof(e->'key')<>'string')
  or (select count(distinct e->>'key') from jsonb_array_elements(p_input->'changes') e)<>jsonb_array_length(p_input->'changes') then
  perform eps.fail('VALIDATION_FAILED','Change each field at most once per request.',400);end if;
 for change in select e from jsonb_array_elements(p_input->'changes') e loop
  k:=change->>'key';act:=change->>'action';f:=eps.profile_field(k);
  if f is null or not eps.profile_source_allowed(k,'staff') then perform eps.fail('VALIDATION_FAILED','Unknown or read-only profile field: '||left(k,80)||'.',400);end if;
  if act in('clear','not_provided') then
   if (select count(*) from jsonb_object_keys(change))<>2 then perform eps.fail('VALIDATION_FAILED',act||' takes only key and action.',400);end if;
  elsif act='set' then
   if exists(select 1 from jsonb_object_keys(change) x where x not in('key','action','value','raw','as_of')) or not eps.profile_value_valid(k,change->'value') then
    perform eps.fail('VALIDATION_FAILED','The value is not valid for '||k||'.',400);end if;
   if f->>'type'='date' and (change->>'value')::date>current_date then perform eps.fail('VALIDATION_FAILED',k||' cannot be in the future.',400);end if;
   if change ? 'raw' and change->'raw'<>'null'::jsonb and not(jsonb_typeof(change->'raw')='string' and eps.profile_text_ok(change->>'raw',1000)) then
    perform eps.fail('VALIDATION_FAILED','raw must be 1-1000 characters of plain text.',400);end if;
   if change ? 'as_of' and change->'as_of'<>'null'::jsonb and not(jsonb_typeof(change->'as_of')='string' and eps.profile_date_ok(change->>'as_of') and (change->>'as_of')::date<=current_date) then
    perform eps.fail('VALIDATION_FAILED','as_of must be a past or current date.',400);end if;
   if coalesce((f->>'as_of_required')::boolean,false) and coalesce(change->'as_of','null'::jsonb)='null'::jsonb then
    perform eps.fail('VALIDATION_FAILED',k||' needs the date it was true (as_of).',400);end if;
  else perform eps.fail('VALIDATION_FAILED','action must be set, not_provided or clear.',400);end if;
 end loop;
 payload:=jsonb_build_object('id',p_candidate_id,'input',p_input);
 replay:=eps.idempotency_begin('profile.update',p_idempotency_key,payload);if replay is not null then return replay;end if;
 select * into c from eps.candidates where id=p_candidate_id;
 if not found or c.archived_at is not null or c.merged_into_candidate_id is not null then perform eps.fail('RESOURCE_NOT_FOUND','Editable candidate not found.',404);end if;
 insert into eps.candidate_profiles(candidate_id) values(p_candidate_id) on conflict(candidate_id) do nothing;
 select * into profile from eps.candidate_profiles where candidate_id=p_candidate_id for update;
 if (p_input->>'row_version')::numeric<>profile.row_version then perform eps.fail('STALE_RESOURCE_VERSION','This profile changed. Reload and edit again.',409,profile.row_version);end if;
 for change in select e from jsonb_array_elements(p_input->'changes') e loop
  k:=change->>'key';act:=change->>'action';
  select * into old from eps.candidate_profile_values where candidate_id=p_candidate_id and field_key=k and source='staff' for update;
  if act='clear' then
   if found then delete from eps.candidate_profile_values where id=old.id;changed:=true;end if;
   continue;
  end if;
  v:=case when act='set' then change->'value' end;
  raw_text:=case when act='set' and coalesce(change->'raw','null'::jsonb)<>'null'::jsonb then change->>'raw' end;
  as_of_date:=case when act='set' and coalesce(change->'as_of','null'::jsonb)<>'null'::jsonb then (change->>'as_of')::date end;
  if found and old.value is not distinct from v and old.raw is not distinct from raw_text and old.as_of is not distinct from as_of_date then continue;end if;
  insert into eps.candidate_profile_values(candidate_id,field_key,source,value,raw,as_of,evidence,set_by,job_id,set_at)
  values(p_candidate_id,k,'staff',v,raw_text,as_of_date,null,principal,null,clock_timestamp())
  on conflict(candidate_id,field_key,source) do update set value=excluded.value,raw=excluded.raw,as_of=excluded.as_of,set_by=excluded.set_by,set_at=excluded.set_at;
  changed:=true;
 end loop;
 if changed then update eps.candidate_profiles set row_version=row_version+1,updated_at=clock_timestamp() where candidate_id=p_candidate_id;end if;
 return eps.finish_mutation('profile.update',p_idempotency_key,payload,jsonb_build_object('data',eps.profile_dto(p_candidate_id),'changed',changed),p_candidate_id);
end$$;

-- 7. Access. Functions own every read and write; no user gets a table privilege.
do $$declare target regclass;begin foreach target in array array['eps.candidate_profiles'::regclass,'eps.candidate_profile_values'::regclass] loop
 execute format('alter table %s enable row level security',target);execute format('alter table %s force row level security',target);
 execute format('revoke all on %s from public,anon,authenticated,service_role',target);
 execute format('grant select,insert,update,delete on %s to eps_profile_owner',target);
 execute format('create policy profile_owner_all on %s for all to eps_profile_owner using(true) with check(true)',target);
end loop;end$$;
grant select on eps.candidates,eps.candidate_attributes,eps.candidate_observations,eps.candidate_observation_media to eps_profile_owner;
create policy profile_candidates_read on eps.candidates for select to eps_profile_owner using(true);
create policy profile_attributes_read on eps.candidate_attributes for select to eps_profile_owner using(true);
create policy profile_observations_read on eps.candidate_observations for select to eps_profile_owner using(true);
create policy profile_observation_media_read on eps.candidate_observation_media for select to eps_profile_owner using(true);
grant select on public.app_capability_grants to eps_profile_owner;
create policy profile_capabilities_read on public.app_capability_grants for select to eps_profile_owner using(true);
grant insert on eps.audit_events to eps_profile_owner;
create policy profile_audit on eps.audit_events for insert to eps_profile_owner with check(principal_id=(select auth.uid()) and action='profile.update');
grant select,insert on eps.idempotency_records to eps_profile_owner;
create policy profile_idempotency on eps.idempotency_records for all to eps_profile_owner using(principal_id=(select auth.uid()) and operation='profile.update')
 with check(principal_id=(select auth.uid()) and operation='profile.update');

-- 8. Ownership and rights. Never PUBLIC: the worker runtime login verifies its exact executable set.
grant create on schema eps,public to eps_profile_owner;
do $own$declare r regprocedure;begin
 for r in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='eps' and p.proname like 'profile\_%' or n.nspname='public' and p.proname in('eps_get_candidate_profile','eps_update_candidate_profile') loop
  execute format('alter function %s owner to eps_profile_owner',r);execute format('revoke all on function %s from public,anon,authenticated,service_role',r);
 end loop;
end$own$;
revoke create on schema eps,public from eps_profile_owner;
grant execute on function eps.fail(text,text,integer,bigint),eps.require_capability(text),eps.has_capability(text),
 eps.idempotency_begin(text,text,jsonb),eps.finish_mutation(text,text,jsonb,jsonb,uuid) to eps_profile_owner;
grant execute on function eps.appearance_vocabulary(),eps.appearance_supplied_key(text,text),eps.appearance_supplied_map(),eps.appearance_norm(text) to eps_profile_owner;
grant execute on function public.eps_get_candidate_profile(uuid),public.eps_update_candidate_profile(uuid,jsonb,text) to authenticated;
