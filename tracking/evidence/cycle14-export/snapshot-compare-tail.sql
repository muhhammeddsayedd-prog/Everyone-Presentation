-- cycle 14 export dry-run harness (rolled back). Replace ACTOR-UUID-HERE with an active, writable member of the Breadfast project; run from the main checkout with npx supabase@2.122.0 db query --linked --file <file>. Build the file as: <head> + supabase/migrations/20261207120000_m65_export_speed.sql + <tail> (the generate-timing tail uses the head line 'begin; set local lock_timeout=''3s''; set local statement_timeout=''60s'';').
do $$declare u uuid:='ACTOR-UUID-HERE'; s record; t0 timestamptz; t1 numeric; t2 numeric; o jsonb; n jsonb; e1 text; e2 text; begin
 perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated','is_anonymous',false)::text,true);
 for s in select ps.id, ps.workspace_id, ps.output_type, ps.template_version, (select count(*) from eps.assignments a where a.workspace_id=ps.workspace_id and a.archived_at is null) na
   from eps.presentation_series ps join eps.workspaces w on w.id=ps.workspace_id
   where not ps.archived and exists(select 1 from public.project_memberships m where m.project_id=w.project_id and m.principal_id=u and m.active)
   order by (ps.workspace_id='f6ee747f-f9bf-4eb0-9b91-bc976adc390e') desc, na desc limit 14 loop
  perform set_config('role','eps_review_owner',true);
  o:=null;n:=null;e1:=null;e2:=null;
  t0:=clock_timestamp(); begin o:=eps.m65_old_snapshot(s.workspace_id,s.id,null); exception when others then e1:=sqlerrm; end; t1:=extract(epoch from clock_timestamp()-t0)*1000;
  t0:=clock_timestamp(); begin n:=eps.review_snapshot_data(s.workspace_id,s.id,null); exception when others then e2:=sqlerrm; end; t2:=extract(epoch from clock_timestamp()-t0)*1000;
  perform set_config('role','postgres',true);
  insert into tm values(s.output_type||' '||s.template_version||' na='||s.na||' ws='||left(s.workspace_id::text,8), t2, 
   'old '||round(t1)||'ms new '||round(t2)||'ms equal='||coalesce((o=n)::text,'null')||' textequal='||coalesce((o::text=n::text)::text,'null')||' slides='||coalesce(jsonb_array_length(n->'slides')::text,'-')||' issues='||coalesce(jsonb_array_length(n->'issues')::text,'-')||coalesce(' e1='||e1,'')||coalesce(' e2='||e2,''));
  if o is distinct from n and o is not null and n is not null then
   insert into tm select 'diff key '||k, null, left(coalesce((o->k)::text,'')||' ||| '||coalesce((n->k)::text,''),300) from jsonb_object_keys(o) k where o->k is distinct from n->k;
  end if;
 end loop;
end$$;
select step, info from tm;
rollback;
