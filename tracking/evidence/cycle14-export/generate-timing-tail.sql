-- cycle 14 export dry-run harness (rolled back). Replace ACTOR-UUID-HERE with an active, writable member of the Breadfast project; run from the main checkout with npx supabase@2.122.0 db query --linked --file <file>. Build the file as: <head> + supabase/migrations/20261207120000_m65_export_speed.sql + <tail> (the generate-timing tail uses the head line 'begin; set local lock_timeout=''3s''; set local statement_timeout=''60s'';').
-- probe copy of the patched generate with stage marks
do $$declare d text; mk text:=$m$ perform set_config('m65.trace',coalesce(current_setting('m65.trace',true),'')||' %s='||round(extract(epoch from clock_timestamp()-m65_t0)*1000),true);m65_t0:=clock_timestamp();$m$;
begin
 d:=replace(pg_get_functiondef('public.eps_generate_version(uuid,jsonb,text)'::regprocedure),chr(13),'');
 d:=replace(d,'FUNCTION public.eps_generate_version(','FUNCTION public.m65_gen_probe(');
 d:=replace(d,'input_hash text;begin','input_hash text;m65_t0 timestamptz:=clock_timestamp();begin');
 d:=replace(d,' perform eps.presentation_lock_sources(',format(mk,'early')||' perform eps.presentation_lock_sources(');
 d:=replace(d,' select * into workspace from eps.workspaces where id=series.workspace_id;
 if workspace.row_version<>expected_workspace',format(mk,'lock')||' select * into workspace from eps.workspaces where id=series.workspace_id;
 if workspace.row_version<>expected_workspace');
 d:=replace(d,'review:=public.eps_get_workspace_review(workspace.id,series.id,null);','review:=public.eps_get_workspace_review(workspace.id,series.id,null);'||format(mk,'review'));
 d:=replace(d,' select * into template from',format(mk,'reuse')||' select * into template from');
 d:=replace(d,' snapshot:=jsonb_build_object(',format(mk,'slides_inventory')||' snapshot:=jsonb_build_object(');
 d:=replace(d,' insert into eps.jobs(',format(mk,'manifest_hashes')||' insert into eps.jobs(');
 d:=replace(d,' perform eps.capture_presentation_video_transcripts(version_id);',format(mk,'inserts')||' perform eps.capture_presentation_video_transcripts(version_id);'||format(mk,'transcripts'));
 execute d;
 grant create on schema public to eps_review_owner; alter function public.m65_gen_probe(uuid,jsonb,text) owner to eps_review_owner; revoke create on schema public from eps_review_owner;
 grant execute on function public.m65_gen_probe(uuid,jsonb,text) to authenticated;
end$$;
create temp table tm(step text, ms numeric, info text) on commit drop;
grant all on tm to public;
do $$declare u uuid:='ACTOR-UUID-HERE'; w uuid:='f6ee747f-f9bf-4eb0-9b91-bc976adc390e'; s record; t0 timestamptz; r jsonb; g jsonb; g2 jsonb; e text; rv bigint; jid uuid; a jsonb; begin
 perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated','is_anonymous',false)::text,true);
 select row_version into rv from eps.workspaces where id=w;
 for s in select id,output_type from eps.presentation_series where workspace_id=w and not archived order by output_type loop
  perform set_config('role','authenticated',true);
  t0:=clock_timestamp(); a:=public.eps_start_export_attempt(s.id,jsonb_build_object('format','pdf','request_id','m65-dry-run','client_type','mcp'));
  insert into tm values('attempt start '||s.output_type, extract(epoch from clock_timestamp()-t0)*1000, (a->>'status')||' '||(a->>'lane'));
  t0:=clock_timestamp(); r:=public.eps_get_workspace_review(w,s.id,null);
  insert into tm values('review '||s.output_type, extract(epoch from clock_timestamp()-t0)*1000, 'fit '||(r#>>'{fit,status}')||' can_generate '||(r->>'can_generate')||' slides '||jsonb_array_length(r->'slides'));
  if r#>>'{fit,status}'<>'measured' then
   perform set_config('role','postgres',true);
   select j.id into jid from eps.jobs j where j.workspace_id=w and not exists(select 1 from eps.review_fit_results f where f.job_id=j.id) limit 1;
   insert into eps.review_fit_results(job_id,workspace_id,series_id,input_fingerprint,status,result) values(jid,w,s.id,r->>'input_fingerprint','measured',jsonb_build_object('overflows','[]'::jsonb,'measured_at',now()));
   perform set_config('role','authenticated',true);
   insert into tm values('fake fit '||s.output_type, 0, 'dry run only');
  end if;
  e:=null; g:=null; perform set_config('m65.trace','',true);
  t0:=clock_timestamp();
  begin g:=public.m65_gen_probe(s.id,jsonb_build_object('expected_workspace_row_version',rv,'expected_draft_revision',(r->>'draft_revision')::bigint,'expected_input_fingerprint',r->>'input_fingerprint'),'m65-dry-run-'||s.output_type||'-'||md5(random()::text));
  exception when others then e:=sqlerrm; end;
  insert into tm values('generate '||s.output_type, extract(epoch from clock_timestamp()-t0)*1000, coalesce('error '||e,'ok '||(g->>'status'))||' trace:'||coalesce(current_setting('m65.trace',true),''));
  perform set_config('m65.trace','',true);
  t0:=clock_timestamp();
  begin g2:=public.m65_gen_probe(s.id,jsonb_build_object('expected_workspace_row_version',rv,'expected_draft_revision',(r->>'draft_revision')::bigint,'expected_input_fingerprint',r->>'input_fingerprint'),'m65-dry-run-again-'||s.output_type||'-'||md5(random()::text));
  exception when others then e:=sqlerrm; end;
  insert into tm values('generate again '||s.output_type, extract(epoch from clock_timestamp()-t0)*1000, coalesce('error '||e,'same version '||((g2->>'resource_id')=(g->>'resource_id'))::text)||' trace:'||coalesce(current_setting('m65.trace',true),''));
  t0:=clock_timestamp(); a:=public.eps_update_export_attempt((a->>'id')::uuid,jsonb_build_object('stage','rendering','status','pending','stage_ms',jsonb_build_object('generate_ms',1234),'version_id',g->>'resource_id','job_id',g->>'job_id'));
  insert into tm values('attempt update '||s.output_type, extract(epoch from clock_timestamp()-t0)*1000, (a->>'status')||' '||(a->>'stage')||' '||(a->'stage_ms')::text||' dur '||coalesce(a->>'duration_ms','-'));
  perform set_config('role','postgres',true);
 end loop;
 perform set_config('role','authenticated',true);
 t0:=clock_timestamp(); a:=public.eps_list_export_attempts(w,'{"limit":5}');
 insert into tm values('attempt list', extract(epoch from clock_timestamp()-t0)*1000, jsonb_array_length(a->'data')::text||' rows, first lane '||(a#>>'{data,0,lane}'));
 begin a:=public.eps_update_export_attempt(gen_random_uuid(),'{"status":"failed"}'); exception when others then insert into tm values('attempt update unknown id',0,sqlerrm); end;
 begin a:=public.eps_start_export_attempt((select id from eps.presentation_series limit 0),'{"format":"pdf"}'); exception when others then insert into tm values('attempt start null series',0,sqlerrm); end;
 begin a:=public.eps_start_export_attempt(gen_random_uuid(),'{"format":"doc"}'); exception when others then insert into tm values('attempt start bad format',0,sqlerrm); end;
 perform set_config('role','postgres',true);
 insert into tm select 'create on eps (should be false)',0,has_schema_privilege('eps_review_owner','eps','CREATE')::text||' public '||has_schema_privilege('eps_review_owner','public','CREATE')::text;
end$$;
select step, round(ms) ms, info from tm;
rollback;
