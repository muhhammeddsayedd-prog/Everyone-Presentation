-- m35 (cycle 10): when two profiles are merged (m30 automatic merge or "Merge into this profile"), the kept person
-- also receives the merged person's profile values. Additive; one seam in eps.candidate_absorb.
--
--  * eps.profile_absorb(source, target, source_newer): moves every stored profile value (staff, video, slate) from the
--    merged person to the kept person. Per field and source only one row survives (the table allows one):
--      - staff: the newer profile wins, exactly like facts in m30 (a value staff typed on either side is never
--        replaced by a video value, because staff always ranks first in eps.profile_effective_values);
--      - video/slate: the newer statement wins (as_of, then set time).
--    Derived values (archive labels, confirmed appearance, legacy text) already follow m30's move of attributes,
--    observations and facts.
--  * Bumps the kept person's profile row_version so open editors reload; refreshes both people's Library projection.
-- Execute rights: eps_merge_owner only (called from eps.candidate_absorb); nothing for any API role.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='2min';

do $m35$begin
 if to_regprocedure('eps.profile_absorb(uuid,uuid,boolean)') is not null then raise exception 'M35_ALREADY_APPLIED';end if;
 if to_regclass('eps.candidate_profile_values') is null or to_regprocedure('eps.candidate_absorb(uuid,uuid)') is null then raise exception 'M35_REQUIRES_M26_M30';end if;
end$m35$;

create function eps.profile_absorb(p_source uuid,p_target uuid,p_source_newer boolean) returns void language plpgsql volatile security definer set search_path='' as $$
declare r eps.candidate_profile_values;t eps.candidate_profile_values;moved integer:=0;begin
 if p_source is null or p_target is null or p_source=p_target then raise exception using errcode='P0001',message='M35_MERGE_PAIR_INVALID';end if;
 if not exists(select 1 from eps.candidate_profile_values where candidate_id=p_source) then return;end if;
 insert into eps.candidate_profiles(candidate_id) values(p_target) on conflict(candidate_id) do nothing;
 perform 1 from eps.candidate_profiles where candidate_id=p_target for update;
 for r in select * from eps.candidate_profile_values where candidate_id=p_source order by field_key,source for update loop
  select * into t from eps.candidate_profile_values where candidate_id=p_target and field_key=r.field_key and source=r.source for update;
  if t.id is not null then
   if (r.source='staff' and p_source_newer)
    or (r.source<>'staff' and (coalesce(r.as_of,r.set_at::date),r.set_at)>(coalesce(t.as_of,t.set_at::date),t.set_at)) then
    delete from eps.candidate_profile_values where id=t.id;
   else
    delete from eps.candidate_profile_values where id=r.id;continue;
   end if;
  end if;
  update eps.candidate_profile_values set candidate_id=p_target where id=r.id;moved:=moved+1;
 end loop;
 update eps.candidate_profiles set row_version=row_version+1,updated_at=clock_timestamp() where candidate_id=p_target;
 perform eps.refresh_candidate_projection(p_source);perform eps.refresh_candidate_projection(p_target);
end$$;
grant create on schema eps to eps_profile_owner;
alter function eps.profile_absorb(uuid,uuid,boolean) owner to eps_profile_owner;
revoke create on schema eps from eps_profile_owner;
revoke all on function eps.profile_absorb(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function eps.profile_absorb(uuid,uuid,boolean) to eps_merge_owner;

do $m35_patch$declare source text;definition text;found integer;
 needle constant text:=' and not exists(select 1 from eps.candidate_observation_media kept where kept.candidate_id=p_target and kept.asset_id=media.asset_id);';
 patch constant text:=' and not exists(select 1 from eps.candidate_observation_media kept where kept.candidate_id=p_target and kept.asset_id=media.asset_id);
 perform eps.profile_absorb(p_source,p_target,source_newer);';begin
 select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n') into source,definition from pg_proc where oid='eps.candidate_absorb(uuid,uuid)'::regprocedure;
 found:=(length(source)-length(replace(source,needle,'')))/length(needle);
 if found<>1 or position('eps.profile_absorb(' in source)>0 then raise exception 'M35_ANCHOR_REQUIRED:%',found;end if;
 execute replace(definition,source,replace(source,needle,patch));
end$m35_patch$;
