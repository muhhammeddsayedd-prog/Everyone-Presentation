-- cycle 14 review fixes dry-run tail (rolled back): head line 'begin; set local lock_timeout=''3s''; set local statement_timeout=''60s'';' + m65 + this file. Replace ACTOR-UUID-HERE with an active writable Breadfast member.
create temp table tm(step text, ms numeric, info text) on commit drop;
grant all on tm to public;
do $$declare u uuid:='ACTOR-UUID-HERE'; w uuid:='f6ee747f-f9bf-4eb0-9b91-bc976adc390e'; sid uuid:='76afa124-98d2-4b25-a2d0-edae1f6f9b74';
 t0 timestamptz; r jsonb; r2 jsonb; g jsonb; e text; rv bigint; inp jsonb; cid uuid; a jsonb; dr bigint; begin
 perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated','is_anonymous',false)::text,true);
 select row_version into rv from eps.workspaces where id=w;
 perform set_config('role','authenticated',true);
 r:=public.eps_get_workspace_review(w,sid,null);
 inp:=jsonb_build_object('expected_workspace_row_version',rv,'expected_draft_revision',(r->>'draft_revision')::bigint,'expected_input_fingerprint',r->>'input_fingerprint');
 t0:=clock_timestamp(); g:=public.eps_generate_version(sid,inp||'{"reuse_checked_review":true}','m65-rev-a-'||md5(random()::text));
 insert into tm values('flagged generate (new content)', extract(epoch from clock_timestamp()-t0)*1000, g->>'status');
 t0:=clock_timestamp(); g:=public.eps_generate_version(sid,inp||'{"reuse_checked_review":true}','m65-rev-b-'||md5(random()::text));
 insert into tm values('flagged generate again (early reuse)', extract(epoch from clock_timestamp()-t0)*1000, 'same content');
 t0:=clock_timestamp(); g:=public.eps_generate_version(sid,inp,'m65-rev-c-'||md5(random()::text));
 insert into tm values('plain generate, same content (full path, late m46 reuse)', extract(epoch from clock_timestamp()-t0)*1000, g->>'status');
 -- Change something that does not bump the draft: one person's library facts (so their review no longer matches).
 perform set_config('role','postgres',true);
 select p.candidate_id into cid from eps.assignments s join eps.workspace_candidates p on p.id=s.workspace_candidate_id join eps.candidates c on c.id=p.candidate_id
  where s.workspace_id=w and s.archived_at is null and s.shortlist_included and s.position in('main','backup') and c.reviewed_facts_fingerprint is not null limit 1;
 update eps.candidates set facts=jsonb_set(facts,'{skills_experience}',to_jsonb('m65 dry run change'::text)) where id=cid;
 select draft_revision,row_version into dr,rv from eps.workspaces where id=w;
 insert into tm values('changed one library profile fact (rolled back)', 0, 'draft unchanged: '||(dr=(inp->>'expected_draft_revision')::bigint)::text||', row unchanged: '||(rv=(inp->>'expected_workspace_row_version')::bigint)::text);
 perform set_config('role','authenticated',true);
 e:=null; t0:=clock_timestamp(); begin g:=public.eps_generate_version(sid,inp,'m65-rev-d-'||md5(random()::text)); exception when others then e:=sqlerrm; end;
 insert into tm values('plain generate, stale fingerprint', extract(epoch from clock_timestamp()-t0)*1000, coalesce('error '||e,'returned '||(g->>'resource_id')));
 e:=null; t0:=clock_timestamp(); begin g:=public.eps_generate_version(sid,inp||'{"reuse_checked_review":"yes"}','m65-rev-e-'||md5(random()::text)); exception when others then e:=sqlerrm; end;
 insert into tm values('flag not boolean', 0, coalesce('error '||e,'accepted'));
 e:=null; begin a:=public.eps_start_export_attempt(sid,'{}'); exception when others then e:=sqlerrm; end; insert into tm values('attempt start, no format',0,coalesce('error '||e,'accepted'));
 e:=null; begin a:=public.eps_start_export_attempt(sid,'{"format":null}'); exception when others then e:=sqlerrm; end; insert into tm values('attempt start, null format',0,coalesce('error '||e,'accepted'));
 a:=public.eps_start_export_attempt(sid,'{"format":"pdf"}');
 e:=null; begin a:=public.eps_update_export_attempt((a->>'id')::uuid,'{"status":null}'); exception when others then e:=sqlerrm; end; insert into tm values('attempt update, null status',0,coalesce('error '||e,'accepted'));
 perform set_config('role','postgres',true);
end$$;
select step, round(ms) ms, info from tm; rollback;
