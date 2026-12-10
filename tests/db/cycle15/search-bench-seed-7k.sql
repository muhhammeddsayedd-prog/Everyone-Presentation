-- Synthetic library of 7000 people. THROWAWAY CONTAINER ONLY (a snapshot of a replica, deleted afterwards): this is NOT
-- rolled back. Run as supabase_admin. Never run it against a shared, staging or production database.
\set ON_ERROR_STOP on
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
insert into auth.users(id,instance_id,aud,role,email)values
 ('5eed0000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','seed-reader@example.invalid')
on conflict do nothing;
insert into public.app_capability_grants(principal_id,capability,active)values('5eed0000-0000-4000-8000-000000000001','cast.read',true) on conflict do nothing;
with firsts as (select array['Ahmed','Mohamed','Omar','Youssef','Karim','Mahmoud','Ali','Hassan','Mostafa','Tarek','Sara','Nour','Mariam','Yasmin','Salma','Hana','Laila','Farida','Dina','Rana','John','Emily','Daniel','Sophie','Lucas','Maya','Adam','Lina','Zain','Jana'] a),
 lasts as (select array['Abdelrahman','Hassan','Mansour','Saleh','Fathy','Nabil','Kamal','Shawky','ElSayed','Gamal','Smith','Brown','Haddad','Khoury','Nasser','Farouk','Zaki','Lotfy','Ramadan','Osman'] a),
 ar as (select array['أحمد','محمد','عمر','يوسف','كريم','سارة','نور','مريم','ياسمين','سلمى'] a)
insert into eps.candidates(id,casting_id,facts,source_kind,created_by,created_at,archived_at)
select ('5eed0000-0000-4000-9000-'||lpad(n::text,12,'0'))::uuid,'SYN-'||n,
 jsonb_build_object(
  'name',case when n%7=0 then (select a[1+n%10] from ar)||' '||(select a[1+(n/10)%20] from lasts)
              else (select a[1+n%30] from firsts)||' '||(select a[1+(n/30)%20] from lasts) end,
  'casting_id','SYN-'||n,
  'age_or_range',case n%5 when 0 then (18+n%50)::text when 1 then (18+n%40)||'-'||(23+n%40) when 2 then null when 3 then (20+n%45)::text else 'young adult' end,
  'stated_gender',(array['Female','Male',null])[1+n%3],
  'height_measurements',case when n%4=0 then (155+n%40)||' cm' end,
  'languages',(array['["Arabic"]','["English"]','["Arabic","English"]','[]','["Arabic","French"]'])[1+n%5]::jsonb,
  'accents','[]'::jsonb,
  'skills_experience',case n%6 when 0 then 'Dance, stunts' when 1 then 'Swimming' when 2 then 'Singing, guitar' end,
  'city',(array['Cairo','Dubai','Riyadh','Alexandria','Jeddah',null])[1+n%6],
  'previous_projects_roles',case when n%9=0 then 'TV commercial lead' end,
  'classification',null),
 'archive','5eed0000-0000-4000-8000-000000000001',now()-make_interval(mins=>n),case when n%61=0 then now() end
from generate_series(1,7000) n;
insert into eps.candidate_attributes(candidate_id,talent_type,tags)
select ('5eed0000-0000-4000-9000-'||lpad(n::text,12,'0'))::uuid,(array['talent','real_family'])[1+n%2],case when n%5=0 then '{Dancer}'::text[] else '{}'::text[] end
from generate_series(1,7000,2) n;
select count(*) from (select eps.refresh_candidate_projection(id) from eps.candidates where casting_id like 'SYN-%') x;
analyze;
select (select count(*) from eps.candidates) candidates,(select count(*) from eps.candidate_name_keys) name_keys,(select count(*) from eps.candidate_fit_values) fit_values,(select count(*) from eps.candidate_search_projection) projection;
