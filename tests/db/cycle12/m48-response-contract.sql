-- m48: earlier web/MCP releases (no or an older X-EPS-Contract) get the previous response shapes; cycle 12 clients get
-- the new keys. Runs as supabase_admin on the disposable replica after m48; one transaction, rolled back.
\set ON_ERROR_STOP on
begin;
set local search_path='';
create temp table m48_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'M48_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into m48_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
insert into eps.app_settings(singleton,template_version) values(true,'1.4.5') on conflict(singleton) do nothing;
do $t$declare item eps.review_links;old jsonb;new jsonb;keys text[];begin
 item:=row(gen_random_uuid(),gen_random_uuid(),'Synthetic',repeat('a',64),1,1,'infinity'::timestamptz,true,null,gen_random_uuid(),clock_timestamp(),clock_timestamp(),1,'private',null)::eps.review_links;
 perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle11"}',true);
 old:=eps.review_link_dto(item);
 select array_agg(k order by k) into keys from jsonb_object_keys(old) k;
 perform pg_temp.ok('old_link_shape',keys=array['created_at','download_enabled','expires_at','id','label','latest_ready_version_id','revoked_at','row_version','series_id'] and old->>'expires_at' like '9999-12-31%',old);
 perform pg_temp.ok('old_settings_shape',not (eps.settings_dto_cycle7() ? 'org_domain_auto_project_access'));
 perform set_config('request.headers','{}',true);
 perform pg_temp.ok('no_header_is_old',not (eps.review_link_dto(item) ? 'never_expires'));
 perform set_config('request.headers','{"x-eps-contract":"2026-12-cycle12"}',true);
 new:=eps.review_link_dto(item);
 perform pg_temp.ok('new_link_shape',new->>'never_expires'='true' and new->'expires_at'='null' and new->>'feedback_visibility'='private' and new ? 'held',new);
 perform pg_temp.ok('new_settings_shape',eps.settings_dto_cycle7() ? 'org_domain_auto_project_access');
 perform pg_temp.ok('cycle11_features_kept',eps.cycle11_client());
end$t$;
select jsonb_object_agg(key,value) from m48_result;
rollback;
