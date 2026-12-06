-- m51 user profiles: the user's own profile. Google prefill before the first save, first save keeping the names,
-- field validation, idempotent replay, stale row_version, the WebP photo (checksum, format, size), photo removal,
-- own-row isolation between two users, capability, and no direct table or auth lookup access. Synthetic users only.
-- Runs as supabase_admin on the disposable replica after m51; one transaction, rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table m51_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M51_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m51_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.err(p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_user,p_sql);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;
-- A minimal WebP-shaped payload (RIFF....WEBP + padding) as the app would send it: base64 without line breaks, with its SHA-256.
create function pg_temp.webp(p_fill integer) returns bytea language sql as $$select '\x52494646'::bytea||'\x00000000'::bytea||'\x57454250'::bytea||decode(repeat(lpad(to_hex(p_fill),2,'0'),116),'hex')$$;
create function pg_temp.b64(p bytea) returns text language sql as $$select translate(encode(p,'base64'),E'\n','')$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email,raw_user_meta_data,raw_app_meta_data,last_sign_in_at) values
 ('c51a0000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','M51-One@Example.invalid',
  '{"full_name":"Synthetic One","picture":"https://lh3.googleusercontent.com/a/synthetic-one=s96-c"}','{"provider":"google"}','2026-12-06 09:00:00+00'),
 ('c51a0000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m51-two@example.invalid',
  '{"name":"Synthetic Two","avatar_url":"https://evil.example.invalid/two.png"}','{"provider":"google"}',null),
 ('c51a0000-0000-4000-8000-0000000000a3','00000000-0000-0000-0000-000000000000','authenticated','authenticated','m51-none@example.invalid','{}','{}',null);
insert into public.app_capability_grants(principal_id,capability) values
 ('c51a0000-0000-4000-8000-0000000000a1','projects.read'),('c51a0000-0000-4000-8000-0000000000a2','projects.read');
set local session_replication_role=origin;

do $t$declare one uuid:='c51a0000-0000-4000-8000-0000000000a1';two uuid:='c51a0000-0000-4000-8000-0000000000a2';none uuid:='c51a0000-0000-4000-8000-0000000000a3';
 r jsonb;again jsonb;e text;img bytea:=pg_temp.webp(7);other_img bytea:=pg_temp.webp(9);
begin
 r:=pg_temp.as_user(one,'select public.eps_get_my_profile()');
 perform pg_temp.ok('google_prefill',(r->>'is_prefilled')::boolean and (r->>'row_version')::int=0 and r->>'display_name'='Synthetic One' and r->>'full_name'='Synthetic One'
  and r->>'email'='m51-one@example.invalid' and r->>'provider'='google' and r->>'google_picture_url'='https://lh3.googleusercontent.com/a/synthetic-one=s96-c'
  and not (r->>'has_photo')::boolean and r->'last_sign_in_at' is not null and r->'job_title'='null'::jsonb,r);
 r:=pg_temp.as_user(two,'select public.eps_get_my_profile()');
 perform pg_temp.ok('non_google_picture_dropped',r->>'display_name'='Synthetic Two' and r->'google_picture_url'='null'::jsonb,r);
 e:=pg_temp.err(none,'select public.eps_get_my_profile()');
 perform pg_temp.ok('capability_required',e='CAPABILITY_REQUIRED',to_jsonb(e));

 r:=pg_temp.as_user(one,$$select public.eps_update_my_profile('{"row_version":0,"job_title":"  Casting producer  "}','m51-key-one-0000001')$$);
 perform pg_temp.ok('first_save_keeps_names',(r->>'row_version')::int=1 and not (r->>'is_prefilled')::boolean and r->>'display_name'='Synthetic One'
  and r->>'job_title'='Casting producer' and r->>'updated_at' is not null,r);
 again:=pg_temp.as_user(one,$$select public.eps_update_my_profile('{"row_version":0,"job_title":"  Casting producer  "}','m51-key-one-0000001')$$);
 perform pg_temp.ok('idempotent_replay',again=r,again);
 e:=pg_temp.err(one,$$select public.eps_update_my_profile('{"row_version":0,"job_title":"Other"}','m51-key-one-0000001')$$);
 perform pg_temp.ok('key_reuse_refused',e='IDEMPOTENCY_KEY_REUSED',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_profile('{"row_version":0,"location":"Cairo"}','m51-key-one-0000002')$$);
 perform pg_temp.ok('stale_version_refused',e='STALE_RESOURCE_VERSION',to_jsonb(e));

 r:=pg_temp.as_user(one,$$select public.eps_update_my_profile('{"row_version":1,"display_name":"Sam","phone":"+20 (100) 000-0000","bio":"Line one\nLine two","location":"  ","full_name":null}','m51-key-one-0000003')$$);
 perform pg_temp.ok('edit_trim_and_clear',(r->>'row_version')::int=2 and r->>'display_name'='Sam' and r->>'phone'='+20 (100) 000-0000' and r->>'bio'=E'Line one\nLine two'
  and r->'location'='null'::jsonb and r->'full_name'='null'::jsonb and r->>'job_title'='Casting producer',r);
 e:=pg_temp.err(one,$$select public.eps_update_my_profile('{"row_version":2,"phone":"call me"}','m51-key-one-0000004')$$);
 perform pg_temp.ok('phone_checked',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,format($$select public.eps_update_my_profile(%L,'m51-key-one-0000005')$$,jsonb_build_object('row_version',2,'display_name',repeat('x',81))));
 perform pg_temp.ok('length_checked',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_profile('{"row_version":2,"display_name":"Tab\there"}','m51-key-one-0000006')$$);
 perform pg_temp.ok('control_characters_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_profile('{"row_version":2,"email":"x@example.invalid"}','m51-key-one-0000007')$$);
 perform pg_temp.ok('unknown_field_refused',e<>'none',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_profile('{"row_version":2}','m51-key-one-0000008')$$);
 perform pg_temp.ok('empty_change_refused',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_profile('{"row_version":2,"remove_photo":false}','m51-key-one-0000009')$$);
 perform pg_temp.ok('remove_photo_true_only',e='INVALID_REQUEST',to_jsonb(e));
 e:=pg_temp.err(one,$$select public.eps_update_my_profile('{"row_version":2,"job_title":"x"}','short')$$);
 perform pg_temp.ok('idempotency_key_required',e='IDEMPOTENCY_KEY_REQUIRED',to_jsonb(e));

 r:=pg_temp.as_user(one,format($$select public.eps_set_my_profile_photo(%L,%L,'m51-key-photo-000001')$$,jsonb_build_object('row_version',2,'image_sha256',encode(sha256(img),'hex')),pg_temp.b64(img)));
 perform pg_temp.ok('photo_set',(r->>'has_photo')::boolean and r->>'photo_updated_at' is not null and (r->>'row_version')::int=3,r);
 again:=pg_temp.as_user(one,'select public.eps_get_my_profile_photo()');
 perform pg_temp.ok('photo_read_back',decode(again->>'image_base64','base64')=img and again->>'photo_updated_at'=r->>'photo_updated_at',again-'image_base64');
 e:=pg_temp.err(one,format($$select public.eps_set_my_profile_photo(%L,%L,'m51-key-photo-000002')$$,jsonb_build_object('row_version',3,'image_sha256',encode(sha256(img),'hex')),pg_temp.b64(other_img)));
 perform pg_temp.ok('photo_checksum_checked',e='VALIDATION_FAILED',to_jsonb(e));
 e:=pg_temp.err(one,format($$select public.eps_set_my_profile_photo(%L,%L,'m51-key-photo-000003')$$,jsonb_build_object('row_version',3,'image_sha256',encode(sha256(decode(repeat('ab',80),'hex')),'hex')),pg_temp.b64(decode(repeat('ab',80),'hex'))));
 perform pg_temp.ok('photo_must_be_webp',e='VALIDATION_FAILED',to_jsonb(e));
 e:=pg_temp.err(one,format($$select public.eps_set_my_profile_photo(%L,%L,'m51-key-photo-000004')$$,jsonb_build_object('row_version',2,'image_sha256',encode(sha256(other_img),'hex')),pg_temp.b64(other_img)));
 perform pg_temp.ok('photo_stale_refused',e='STALE_RESOURCE_VERSION',to_jsonb(e));
 r:=pg_temp.as_user(one,$$select public.eps_update_my_profile('{"row_version":3,"remove_photo":true}','m51-key-one-0000010')$$);
 perform pg_temp.ok('photo_removed',not (r->>'has_photo')::boolean and r->'photo_updated_at'='null'::jsonb and (r->>'row_version')::int=4 and r->>'display_name'='Sam',r);
 perform pg_temp.ok('photo_gone',pg_temp.as_user(one,'select public.eps_get_my_profile_photo()') is null);

 -- A first save through the photo keeps the Google names too; the other user's record is separate.
 r:=pg_temp.as_user(two,format($$select public.eps_set_my_profile_photo(%L,%L,'m51-key-photo-000001')$$,jsonb_build_object('row_version',0,'image_sha256',encode(sha256(other_img),'hex')),pg_temp.b64(other_img)));
 perform pg_temp.ok('first_save_by_photo',(r->>'row_version')::int=1 and r->>'display_name'='Synthetic Two' and (r->>'has_photo')::boolean,r);
 r:=pg_temp.as_user(one,'select public.eps_get_my_profile()');
 perform pg_temp.ok('own_row_isolation',(r->>'row_version')::int=4 and not (r->>'has_photo')::boolean and r->>'display_name'='Sam',r);

 e:=pg_temp.err(one,'select to_jsonb(count(*)) from eps.user_profiles');
 perform pg_temp.ok('no_direct_table_access',e like 'permission denied%',to_jsonb(e));
 e:=pg_temp.err(one,'select eps.profile_auth_self()');
 perform pg_temp.ok('no_auth_lookup_access',e like 'permission denied%',to_jsonb(e));
 perform pg_temp.ok('public_cannot_execute',not has_function_privilege('anon','public.eps_get_my_profile()','EXECUTE')
  and not has_function_privilege('service_role','public.eps_update_my_profile(jsonb,text)','EXECUTE')
  and not has_function_privilege('authenticated','eps.profile_dto()','EXECUTE'));
 perform pg_temp.ok('talent_profile_owner_untouched',exists(select 1 from pg_roles where rolname='eps_profile_owner') and
  (select count(*) from pg_proc p join pg_roles o on o.oid=p.proowner where o.rolname='eps_user_profile_owner')=6);
 perform pg_temp.ok('audit_recorded',(select count(*) from eps.audit_events where action in('profile.update','profile.photo') and principal_id in(one,two))=5);
end$t$;

select jsonb_build_object('m51',jsonb_object_agg(key,value order by key),'checks',count(*)) from m51_result;
rollback;
