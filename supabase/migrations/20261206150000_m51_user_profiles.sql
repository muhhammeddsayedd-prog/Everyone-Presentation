-- m51: the signed-in user's own profile (cycle 13 top bar + Profile page; owner request 2026-12-06).
-- One row per user: the names and work details they choose to show, and a small profile photo. Before the first save
-- the profile reads as the Google sign-in details (name, email, picture) so the page is filled automatically; every
-- field stays editable. Read and changed only by that user (auth.uid()) through eps_get_my_profile /
-- eps_update_my_profile / eps_set_my_profile_photo / eps_get_my_profile_photo, owned by a dedicated no-login role like
-- eps_onboarding_owner (m40); not eps_profile_owner, which owns the talent profiles (m26). It grants nothing and is never an authorization source.
-- The photo is the server-made 512 px WebP derivative only (<= 400 kB, no original kept), stored on the user's own
-- RLS row, so no storage bucket or storage.objects policy changes are needed.
-- Additive: one new table, role and functions; no existing object is changed. A second run is refused.
-- Requires m50. Local/replica only until the owner approves the release.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m51_target$begin
 if current_user<>'postgres'then raise exception'M51_TARGET_REQUIRED';end if;
 if to_regclass('eps.user_onboarding')is null then raise exception'M51_REQUIRES_M40';end if;
 if to_regclass('eps.user_profiles')is not null or exists(select 1 from pg_roles where rolname='eps_user_profile_owner')then raise exception'M51_ALREADY_APPLIED';end if;
end$m51_target$;

create role eps_user_profile_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant eps_user_profile_owner to postgres;
grant authenticated to eps_user_profile_owner with inherit true,set false,admin false;
grant usage on schema eps,public to eps_user_profile_owner;

create table eps.user_profiles(
 principal_id uuid primary key references auth.users(id)on delete cascade,
 resource_id uuid not null unique default gen_random_uuid(),
 display_name text check(display_name is null or length(display_name)between 1 and 80),
 full_name text check(full_name is null or length(full_name)between 1 and 120),
 job_title text check(job_title is null or length(job_title)between 1 and 80),
 department text check(department is null or length(department)between 1 and 80),
 phone text check(phone is null or phone~'^[+0-9 ()./-]{3,40}$'),
 location text check(location is null or length(location)between 1 and 80),
 bio text check(bio is null or length(bio)between 1 and 600),
 photo_webp bytea check(photo_webp is null or octet_length(photo_webp)between 64 and 400000),
 photo_updated_at timestamptz,
 row_version bigint not null default 1 check(row_version between 1 and 9007199254740991),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 check((photo_webp is null)=(photo_updated_at is null))
);
comment on table eps.user_profiles is 'm51: the user''s own profile (names, work details, small WebP photo). Display only; never an authorization source.';
alter table eps.user_profiles enable row level security;alter table eps.user_profiles force row level security;
revoke all on eps.user_profiles from public,anon,authenticated,service_role;
grant select,insert,update(display_name,full_name,job_title,department,phone,location,bio,photo_webp,photo_updated_at,row_version,updated_at)on eps.user_profiles to eps_user_profile_owner;
grant select,insert on eps.idempotency_records to eps_user_profile_owner;
grant insert on eps.audit_events to eps_user_profile_owner;
grant execute on function eps.fail(text,text,integer,bigint),eps.has_capability(text),eps.require_capability(text),eps.check_input(jsonb,text[]),
 eps.idempotency_begin(text,text,jsonb),eps.finish_mutation(text,text,jsonb,jsonb,uuid)to eps_user_profile_owner;
create policy user_profile_own_read on eps.user_profiles for select to eps_user_profile_owner using(principal_id=auth.uid());
create policy user_profile_own_insert on eps.user_profiles for insert to eps_user_profile_owner with check(principal_id=auth.uid());
create policy user_profile_own_update on eps.user_profiles for update to eps_user_profile_owner using(principal_id=auth.uid())with check(principal_id=auth.uid());
create policy user_profile_idempotency on eps.idempotency_records for all to eps_user_profile_owner using(principal_id=auth.uid()and operation in('profile.update','profile.photo'))with check(principal_id=auth.uid()and operation in('profile.update','profile.photo'));
create policy user_profile_audit on eps.audit_events for insert to eps_user_profile_owner with check(principal_id=auth.uid()and action in('profile.update','profile.photo'));
create policy eps_user_profile_no_storage on storage.objects as restrictive for all to eps_user_profile_owner using(false)with check(false);
create policy eps_user_profile_no_buckets on storage.buckets as restrictive for all to eps_user_profile_owner using(false)with check(false);

-- Deliberate, isolated managed-Auth exception (as eps.member_auth_users, m47): a postgres-owned lookup of the caller's
-- OWN sign-in details only, executable by the profile owner only. The picture is returned only when it is a Google
-- profile-image URL; the app fetches it server-side, so the browser never calls Google.
create function eps.profile_auth_self()returns jsonb language sql stable security definer set search_path=''as $$
 select jsonb_build_object(
  'email',lower(u.email),
  'name',nullif(left(btrim(coalesce(u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name','')),80),''),
  'picture',case when length(m.picture)<=1500 and m.picture~'^https://[a-z0-9-]+\.googleusercontent\.com/[A-Za-z0-9._~/=+%-]+$'then m.picture end,
  'provider',nullif(u.raw_app_meta_data->>'provider',''),
  'last_sign_in_at',u.last_sign_in_at)
 from auth.users u cross join lateral(select coalesce(u.raw_user_meta_data->>'picture',u.raw_user_meta_data->>'avatar_url')picture)m where u.id=auth.uid()
$$;
revoke all on function eps.profile_auth_self()from public,anon,authenticated,service_role;
grant execute on function eps.profile_auth_self()to eps_user_profile_owner;

create function eps.profile_dto()returns jsonb language sql stable security invoker set search_path=''as $$
 with a as(select coalesce(eps.profile_auth_self(),'{}'::jsonb)j),p as(select * from eps.user_profiles where principal_id=auth.uid())
 select jsonb_build_object(
  'display_name',case when exists(select 1 from p)then(select display_name from p)else a.j->>'name'end,
  'full_name',case when exists(select 1 from p)then(select full_name from p)else a.j->>'name'end,
  'job_title',(select job_title from p),'department',(select department from p),'phone',(select phone from p),
  'location',(select location from p),'bio',(select bio from p),
  'email',a.j->>'email','provider',a.j->>'provider','last_sign_in_at',a.j->'last_sign_in_at','google_picture_url',a.j->>'picture',
  'has_photo',coalesce((select photo_webp is not null from p),false),'photo_updated_at',(select photo_updated_at from p),
  'is_prefilled',not exists(select 1 from p),'row_version',coalesce((select row_version from p),0),'updated_at',(select updated_at from p))
 from a
$$;

-- One text field from the patch: absent keeps the current value; null or blank clears it; otherwise it is trimmed and
-- checked (single line, except the bio, which may hold line breaks).
create function eps.profile_text(p_input jsonb,p_key text,p_max integer,p_current text,p_multiline boolean default false)returns text language plpgsql stable security invoker set search_path=''as $$
declare v text;begin
 if not p_input?p_key then return p_current;end if;
 if jsonb_typeof(p_input->p_key)='null'then return null;end if;
 if jsonb_typeof(p_input->p_key)<>'string'then perform eps.fail('INVALID_REQUEST',format('Use text for %s.',p_key),400);end if;
 v:=nullif(btrim(p_input->>p_key),'');
 if v is null then return null;end if;
 if length(v)>p_max then perform eps.fail('INVALID_REQUEST',format('Keep %s to %s characters.',p_key,p_max),400);end if;
 if(not p_multiline and v~'[[:cntrl:]]')or(p_multiline and v~'[\x01-\x09\x0b-\x1f\x7f]')then perform eps.fail('INVALID_REQUEST',format('Remove control characters from %s.',p_key),400);end if;
 return v;
end$$;

create function public.eps_get_my_profile()returns jsonb language plpgsql stable security definer set search_path=''as $$begin
 perform eps.require_capability('projects.read');
 return eps.profile_dto();
end$$;

create function public.eps_update_my_profile(p_input jsonb,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare item eps.user_profiles;cached jsonb;expected bigint;current_version bigint;stamp timestamptz:=clock_timestamp();google jsonb;
 n_display text;n_full text;n_job text;n_dept text;n_phone text;n_location text;n_bio text;remove_photo boolean:=false;
begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version','display_name','full_name','job_title','department','phone','location','bio','remove_photo']);
 if jsonb_typeof(p_input->'row_version')is distinct from'number'or(p_input->>'row_version')!~'^(0|[1-9][0-9]{0,14})$'then perform eps.fail('INVALID_REQUEST','Provide the row_version you read (0 before the first save).',400);end if;
 expected:=(p_input->>'row_version')::bigint;
 if(select count(*)from jsonb_object_keys(p_input))<2 then perform eps.fail('INVALID_REQUEST','Say what changed.',400);end if;
 if p_input?'remove_photo'then
  if p_input->'remove_photo'is distinct from'true'::jsonb then perform eps.fail('INVALID_REQUEST','Use remove_photo: true to remove the photo.',400);end if;
  remove_photo:=true;
 end if;
 if p_idempotency_key is null or length(p_idempotency_key)not between 16 and 200 or p_idempotency_key~'[[:cntrl:]]'then perform eps.fail('IDEMPOTENCY_KEY_REQUIRED','Provide a bounded stable Idempotency-Key.',400);end if;
 cached:=eps.idempotency_begin('profile.update',p_idempotency_key,p_input);
 if cached is not null then return cached;end if;
 -- First saves from two tabs serialize here, so neither fails on the primary key.
 perform pg_advisory_xact_lock(hashtextextended('eps.profile:'||auth.uid()::text,0));
 select * into item from eps.user_profiles where principal_id=auth.uid()for update;
 current_version:=coalesce(item.row_version,0);
 if expected<>current_version then perform eps.fail('STALE_RESOURCE_VERSION','Your profile changed in another tab. Reload and try again.',409,current_version);end if;
 if current_version=9007199254740991 then perform eps.fail('INVALID_TRANSITION','Your profile reached its revision limit.',409);end if;
 -- Before the first save the names read as the Google sign-in name; saving keeps them unless the patch changes them.
 if item.principal_id is null then google:=coalesce(eps.profile_auth_self(),'{}'::jsonb);item.display_name:=google->>'name';item.full_name:=google->>'name';end if;
 n_display:=eps.profile_text(p_input,'display_name',80,item.display_name);
 n_full:=eps.profile_text(p_input,'full_name',120,item.full_name);
 n_job:=eps.profile_text(p_input,'job_title',80,item.job_title);
 n_dept:=eps.profile_text(p_input,'department',80,item.department);
 n_phone:=eps.profile_text(p_input,'phone',40,item.phone);
 if n_phone is not null and n_phone!~'^[+0-9 ()./-]{3,40}$'then perform eps.fail('INVALID_REQUEST','Use digits, spaces and + ( ) . / - for the phone number.',400);end if;
 n_location:=eps.profile_text(p_input,'location',80,item.location);
 n_bio:=eps.profile_text(p_input,'bio',600,item.bio,true);
 if item.principal_id is null then
  insert into eps.user_profiles(principal_id,display_name,full_name,job_title,department,phone,location,bio,row_version,created_at,updated_at)
  values(auth.uid(),n_display,n_full,n_job,n_dept,n_phone,n_location,n_bio,1,stamp,stamp)returning * into item;
 else
  update eps.user_profiles set display_name=n_display,full_name=n_full,job_title=n_job,department=n_dept,phone=n_phone,location=n_location,bio=n_bio,
   photo_webp=case when remove_photo then null else photo_webp end,photo_updated_at=case when remove_photo then null else photo_updated_at end,
   row_version=row_version+1,updated_at=stamp where principal_id=auth.uid()returning * into item;
 end if;
 return eps.finish_mutation('profile.update',p_idempotency_key,p_input,eps.profile_dto(),item.resource_id);
end$$;

-- The photo is the server-made WebP derivative (the app decodes the upload, strips metadata and re-encodes it). The
-- input carries its SHA-256 so a replay is recognised without storing the bytes in the idempotency record.
create function public.eps_set_my_profile_photo(p_input jsonb,p_image_base64 text,p_idempotency_key text)returns jsonb language plpgsql volatile security definer set search_path=''as $$
declare item eps.user_profiles;cached jsonb;expected bigint;current_version bigint;stamp timestamptz:=clock_timestamp();image bytea;google jsonb;
begin
 perform eps.require_capability('projects.read');
 perform eps.check_input(p_input,array['row_version','image_sha256']);
 if jsonb_typeof(p_input->'row_version')is distinct from'number'or(p_input->>'row_version')!~'^(0|[1-9][0-9]{0,14})$'then perform eps.fail('INVALID_REQUEST','Provide the row_version you read (0 before the first save).',400);end if;
 if jsonb_typeof(p_input->'image_sha256')is distinct from'string'or(p_input->>'image_sha256')!~'^[0-9a-f]{64}$'then perform eps.fail('INVALID_REQUEST','Provide the image SHA-256.',400);end if;
 expected:=(p_input->>'row_version')::bigint;
 if p_idempotency_key is null or length(p_idempotency_key)not between 16 and 200 or p_idempotency_key~'[[:cntrl:]]'then perform eps.fail('IDEMPOTENCY_KEY_REQUIRED','Provide a bounded stable Idempotency-Key.',400);end if;
 cached:=eps.idempotency_begin('profile.photo',p_idempotency_key,p_input);
 if cached is not null then return cached;end if;
 if p_image_base64 is null or length(p_image_base64)>540000 or p_image_base64!~'^[A-Za-z0-9+/]+={0,2}$'then perform eps.fail('VALIDATION_FAILED','The profile photo is too large or unreadable.',400);end if;
 image:=decode(p_image_base64,'base64');
 if octet_length(image)not between 64 and 400000 or substring(image from 1 for 4)<>'\x52494646'::bytea or substring(image from 9 for 4)<>'\x57454250'::bytea then perform eps.fail('VALIDATION_FAILED','The profile photo must be the processed WebP image.',400);end if;
 if encode(sha256(image),'hex')<>p_input->>'image_sha256'then perform eps.fail('VALIDATION_FAILED','The profile photo did not match its checksum.',400);end if;
 perform pg_advisory_xact_lock(hashtextextended('eps.profile:'||auth.uid()::text,0));
 select * into item from eps.user_profiles where principal_id=auth.uid()for update;
 current_version:=coalesce(item.row_version,0);
 if expected<>current_version then perform eps.fail('STALE_RESOURCE_VERSION','Your profile changed in another tab. Reload and try again.',409,current_version);end if;
 if current_version=9007199254740991 then perform eps.fail('INVALID_TRANSITION','Your profile reached its revision limit.',409);end if;
 if item.principal_id is null then
  google:=coalesce(eps.profile_auth_self(),'{}'::jsonb);
  insert into eps.user_profiles(principal_id,display_name,full_name,photo_webp,photo_updated_at,row_version,created_at,updated_at)
  values(auth.uid(),google->>'name',google->>'name',image,stamp,1,stamp,stamp)returning * into item;
 else
  update eps.user_profiles set photo_webp=image,photo_updated_at=stamp,row_version=row_version+1,updated_at=stamp where principal_id=auth.uid()returning * into item;
 end if;
 return eps.finish_mutation('profile.photo',p_idempotency_key,p_input,eps.profile_dto(),item.resource_id);
end$$;

create function public.eps_get_my_profile_photo()returns jsonb language plpgsql stable security definer set search_path=''as $$begin
 perform eps.require_capability('projects.read');
 return(select jsonb_build_object('image_base64',encode(p.photo_webp,'base64'),'photo_updated_at',p.photo_updated_at)
  from eps.user_profiles p where p.principal_id=auth.uid()and p.photo_webp is not null);
end$$;

grant create on schema eps,public to eps_user_profile_owner;
alter function eps.profile_dto()owner to eps_user_profile_owner;
alter function eps.profile_text(jsonb,text,integer,text,boolean)owner to eps_user_profile_owner;
alter function public.eps_get_my_profile()owner to eps_user_profile_owner;
alter function public.eps_update_my_profile(jsonb,text)owner to eps_user_profile_owner;
alter function public.eps_set_my_profile_photo(jsonb,text,text)owner to eps_user_profile_owner;
alter function public.eps_get_my_profile_photo()owner to eps_user_profile_owner;
revoke create on schema eps,public from eps_user_profile_owner;
revoke all on function eps.profile_dto(),eps.profile_text(jsonb,text,integer,text,boolean),public.eps_get_my_profile(),public.eps_update_my_profile(jsonb,text),
 public.eps_set_my_profile_photo(jsonb,text,text),public.eps_get_my_profile_photo()from public,anon,authenticated,service_role;
grant execute on function public.eps_get_my_profile(),public.eps_update_my_profile(jsonb,text),public.eps_set_my_profile_photo(jsonb,text,text),public.eps_get_my_profile_photo()to authenticated;
