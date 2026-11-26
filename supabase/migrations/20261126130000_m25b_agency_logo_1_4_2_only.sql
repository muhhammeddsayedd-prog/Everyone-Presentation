-- m25b: the review cover (and so the captured snapshot, fit input and generation pins) carries the agency logo only
-- for template 1.4.2 series, the only template that draws it. Earlier templates never capture an asset they do not
-- draw, and their snapshots keep exactly their pre-m25 shape (which earlier workers and clients parse strictly), even
-- when the workspace has an agency logo selected. The workspace DTO is unchanged (the panel still shows the choice).
-- Requires m25. Exact-once needles against the m25 post-images; a second run is refused.
set local search_path='';set local lock_timeout='5s';set local statement_timeout='60s';

do $m25b_target$begin
 if(select max(version)from supabase_migrations.schema_migrations)<>'20261126120000'then raise exception'M25B_REQUIRES_M25';end if;
 if current_user<>'postgres'then raise exception'M25B_TARGET_REQUIRED';end if;
end$m25b_target$;

do $m25b_forward$
declare item record;source text;definition text;replacement text;found integer;
begin
 for item in select * from(values
  ('eps.review_snapshot_data(uuid,uuid,text)',1,
   $n$ if workspace.agency_logo_asset_id is not null and not exists($n$,
   $r$ if workspace.agency_logo_asset_id is not null and series.template_version='1.4.2'and not exists($r$),
  ('eps.review_snapshot_data(uuid,uuid,text)',1,
   $n$  ||case when workspace.agency_logo_asset_id is not null and not eps.previous_client()then$n$,
   $r$  ||case when workspace.agency_logo_asset_id is not null and series.template_version='1.4.2'and not eps.previous_client()then$r$)
 )v(signature,expected,needle,patch)loop
  select replace(prosrc,E'\r\n',E'\n'),replace(pg_get_functiondef(oid),E'\r\n',E'\n')into source,definition from pg_proc where oid=item.signature::regprocedure;
  found:=(length(source)-length(replace(source,item.needle,'')))/length(item.needle);
  if found<>item.expected or position(item.patch in source)>0 then raise exception'M25B_ANCHOR_REQUIRED:%:%:%',item.signature,found,left(item.needle,60);end if;
  replacement:=replace(source,item.needle,item.patch);execute replace(definition,source,replacement);
 end loop;
end$m25b_forward$;

do $m25b_readback$begin
 if(select prosrc from pg_proc where oid='eps.review_snapshot_data(uuid,uuid,text)'::regprocedure)not like'%agency_logo_asset_id is not null and series.template_version=''1.4.2''and not eps.previous_client()%'
 or(select prosrc from pg_proc where oid='eps.review_snapshot_data(uuid,uuid,text)'::regprocedure)not like'%agency_logo_asset_id is not null and series.template_version=''1.4.2''and not exists(%'
 then raise exception'M25B_READBACK_FAILED';end if;
end$m25b_readback$;
