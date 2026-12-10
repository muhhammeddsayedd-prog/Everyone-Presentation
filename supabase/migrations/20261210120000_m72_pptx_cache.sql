-- m72: private cache of built editable decks (cycle 15 downloads audit, 2026-12-10). NOT APPLIED by the authoring agent.
--
-- PowerPoint/Keynote files are built on demand by the web app from a version's frozen data (apps/web/lib/presentation-pptx.ts):
-- every picture is read from Storage and the deck is zipped in a 180 s function, again for every download, for Keynote after
-- PowerPoint, and twice for a Claude export (once to report the size, once when the person opens the link). This bucket keeps
-- one built deck per version, read and written by the web app as the acting user (no service role).
--
-- Trust: the folder is writable by anyone who may open the version, so the folder is not trusted. The web app only ever reads
-- one name, `{version_id}/{builder}-{mac}.pptx`, where mac is an HMAC (server-only key) of the builder, version and template;
-- nobody without the key can place an object under that name. Objects cannot be updated or deleted through the API (no
-- policy), and the bucket cannot be listed. Versions are immutable, so a cached deck never goes stale; a new builder
-- (PPTX_BUILDER) uses new names. The app reads the cache only when this bucket exists; without it every download is built
-- fresh, exactly as before (readExportCache/writeExportCache answer null/false).
--
-- Additive: one bucket, one helper, two permissive policies and four restrictive guards scoped to this bucket only.

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('eps-export-cache','eps-export-cache',false,134217728,array['application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict(id)do nothing;

-- Allowed when the first folder is a version the caller may open (presentation_scope) and the name has the cache shape.
-- Writing also needs a version that has not failed.
create function eps.export_cache_allowed(p_bucket text,p_name text,p_write boolean)returns boolean language plpgsql stable security definer set search_path=''as $$
declare version_text text;version eps.presentation_versions;begin
 if auth.uid()is null or p_bucket is distinct from'eps-export-cache'or p_name is null
  or p_name!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[a-z0-9][a-z0-9.-]{0,40}-[A-Za-z0-9_-]{43}\.pptx$'then return false;end if;
 version_text:=split_part(p_name,'/',1);
 select * into version from eps.presentation_versions where id=version_text::uuid;
 if not found or not eps.presentation_scope(version.workspace_id)then return false;end if;
 return not p_write or version.status in('queued','rendering','ready');
end$$;
grant create on schema eps to eps_review_owner;
alter function eps.export_cache_allowed(text,text,boolean)owner to eps_review_owner;
revoke create on schema eps from eps_review_owner;
revoke all on function eps.export_cache_allowed(text,text,boolean)from public,anon,authenticated,service_role;

create policy export_cache_user_read on storage.objects for select to authenticated
 using(bucket_id='eps-export-cache'and(storage.allow_only_operation('object.get_authenticated')or storage.allow_only_operation('object.upload'))
  and eps.export_cache_allowed(bucket_id,name,false));
create policy export_cache_user_insert on storage.objects for insert to authenticated
 with check(bucket_id='eps-export-cache'and storage.allow_only_operation('object.upload')and eps.export_cache_allowed(bucket_id,name,true));
-- Nothing else on this bucket: no listing, signing, info, update (upsert) or delete through the API, for any role.
create policy export_cache_read_guard on storage.objects as restrictive for select to public
 using(bucket_id<>'eps-export-cache'or(storage.allow_only_operation('object.get_authenticated')or storage.allow_only_operation('object.upload'))and eps.export_cache_allowed(bucket_id,name,false));
create policy export_cache_insert_guard on storage.objects as restrictive for insert to public
 with check(bucket_id<>'eps-export-cache'or storage.allow_only_operation('object.upload')and eps.export_cache_allowed(bucket_id,name,true));
create policy export_cache_update_guard on storage.objects as restrictive for update to public using(bucket_id<>'eps-export-cache')with check(bucket_id<>'eps-export-cache');
create policy export_cache_delete_guard on storage.objects as restrictive for delete to public using(bucket_id<>'eps-export-cache');
-- Last, after the policies: the helper runs for signed-in users only (never PUBLIC: see tests/server/worker-role-public-grants.test.ts).
grant execute on function eps.export_cache_allowed(text,text,boolean)to authenticated;
