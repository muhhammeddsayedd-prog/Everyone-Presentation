-- wp_k project availability. Set one or several project people (status, internal note, dates; absent keeps, null
-- clears), list, validation, permission, idempotent replay; the status on every client link of the project (note stays
-- internal, dates shown), a later client request filled at once, clearing takes answers back, a team answer to a client
-- request sets the project status and the other links follow. Synthetic users only.
-- Runs as postgres on the disposable replica after wp_k; one transaction, rolled back; last line is one JSON result.
\set ON_ERROR_STOP on
begin;
set local search_path='';
create temp table wpk_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'WPK_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into wpk_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false,
  'user_metadata',json_build_object('full_name',case when p_user='c6b00000-0000-4000-8000-0000000000a1' then 'Dana Producer' else 'Rami Reader' end))::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.err(p_user uuid,p_sql text) returns text language plpgsql as $$begin perform pg_temp.as_user(p_user,p_sql);return 'none';
 exception when others then execute 'reset role';return sqlerrm;end$$;
create function pg_temp.req(p_series uuid,p_assignment uuid) returns eps.availability_requests language sql as $$
 select * from eps.availability_requests where series_id=p_series and assignment_id=p_assignment$$;

-- prod: producer with write; reader: read only. Project people f1..f3 (f4 elsewhere); f1 is on two slides.
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values
 ('c6b00000-0000-4000-8000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','wpk-producer@example.invalid'),
 ('c6b00000-0000-4000-8000-0000000000a2','00000000-0000-0000-0000-000000000000','authenticated','authenticated','wpk-reader@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c6b00000-0000-4000-8000-0000000000a1',c from unnest(array['projects.read','projects.write',
 'workspaces.read','workspaces.write','cast.read','cast.write','presentations.generate','review_links.manage'])c;
insert into public.app_capability_grants(principal_id,capability) select 'c6b00000-0000-4000-8000-0000000000a2',c from unnest(array['projects.read','workspaces.read','cast.read'])c;
insert into public.projects(id,name) values('c6b00000-0000-4000-8000-00000000c001','WPK project'),('c6b00000-0000-4000-8000-00000000c002','WPK other');
insert into public.project_memberships(project_id,principal_id,can_write) values('c6b00000-0000-4000-8000-00000000c001','c6b00000-0000-4000-8000-0000000000a1',true),
 ('c6b00000-0000-4000-8000-00000000c001','c6b00000-0000-4000-8000-0000000000a2',false),('c6b00000-0000-4000-8000-00000000c002','c6b00000-0000-4000-8000-0000000000a1',true);
insert into eps.workspaces(id,project_id,draft_revision) values('c6b00000-0000-4000-8000-00000000d001','c6b00000-0000-4000-8000-00000000c001',1),
 ('c6b00000-0000-4000-8000-00000000d002','c6b00000-0000-4000-8000-00000000c002',1);
insert into eps.roles(id,workspace_id,name,requirements,sort_order) values('c6b00000-0000-4000-8000-0000000e0101','c6b00000-0000-4000-8000-00000000d001','Mother','{}',0);
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order) values
 ('c6b00000-0000-4000-8000-0000000e0201','c6b00000-0000-4000-8000-00000000d001','c6b00000-0000-4000-8000-0000000e0101',1,'Slot 1',0),
 ('c6b00000-0000-4000-8000-0000000e0202','c6b00000-0000-4000-8000-00000000d001','c6b00000-0000-4000-8000-0000000e0101',2,'Slot 2',1);
insert into eps.candidates(id,facts,casting_id,source_kind,created_by)
select ('c6b00000-0000-4000-8000-0000000000c'||n)::uuid,jsonb_build_object('name','WPK Person '||n,'casting_id','WPK-'||n,'age_or_range',null,'stated_gender',null,'height_measurements',null,'languages','[]'::jsonb,'accents','[]'::jsonb,'skills_experience',null,'city',null,'previous_projects_roles',null,'classification',null),
 'WPK-'||n,'manual','c6b00000-0000-4000-8000-0000000000a1' from generate_series(1,4) n;
insert into eps.workspace_candidates(id,workspace_id,candidate_id) select ('c6b00000-0000-4000-8000-0000000000f'||n)::uuid,'c6b00000-0000-4000-8000-00000000d001',('c6b00000-0000-4000-8000-0000000000c'||n)::uuid from generate_series(1,3) n;
insert into eps.workspace_candidates(id,workspace_id,candidate_id) values('c6b00000-0000-4000-8000-0000000000f4','c6b00000-0000-4000-8000-00000000d002','c6b00000-0000-4000-8000-0000000000c4');
insert into eps.assignments(id,workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,sort_order) values
 ('c6b00000-0000-4000-8000-000000040001','c6b00000-0000-4000-8000-00000000d001','c6b00000-0000-4000-8000-0000000e0201','c6b00000-0000-4000-8000-0000000000f1','option',true,0),
 ('c6b00000-0000-4000-8000-000000040002','c6b00000-0000-4000-8000-00000000d001','c6b00000-0000-4000-8000-0000000e0202','c6b00000-0000-4000-8000-0000000000f1','option',true,0),
 ('c6b00000-0000-4000-8000-000000040003','c6b00000-0000-4000-8000-00000000d001','c6b00000-0000-4000-8000-0000000e0201','c6b00000-0000-4000-8000-0000000000f2','option',false,1),
 ('c6b00000-0000-4000-8000-000000040004','c6b00000-0000-4000-8000-00000000d001','c6b00000-0000-4000-8000-0000000e0201','c6b00000-0000-4000-8000-0000000000f3','option',false,2);
insert into eps.presentation_series(id,workspace_id,output_type,audience_preset_id,audience_snapshot,scope_fingerprint,title,template_key,template_version,template_content_sha256,font_key)
 values('c6b00000-0000-4000-8000-0000000005e1','c6b00000-0000-4000-8000-00000000d001','selection','c6b00000-0000-4000-8000-0000000005f1','{"scope":"external"}',repeat('a',64),'WPK Client','t','1.4.6',repeat('b',64),'f'),
  ('c6b00000-0000-4000-8000-0000000005e2','c6b00000-0000-4000-8000-00000000d001','shortlist','c6b00000-0000-4000-8000-0000000005f1','{"scope":"external"}',repeat('c',64),'WPK Shortlist','t','1.4.6',repeat('b',64),'f');
-- A client already asked about person 2 on the first link (a guest request: link + session recorded).
insert into eps.review_links(id,series_id,label,token_digest,token_generation,export_revision,expires_at,download_enabled,created_by,feedback_visibility)
 values('c6b00000-0000-4000-8000-0000000007b1','c6b00000-0000-4000-8000-0000000005e1','WPK client link',repeat('d',64),1,1,now()+interval'30 days',false,
  'c6b00000-0000-4000-8000-0000000000a1','shared');
insert into eps.availability_requests(id,series_id,assignment_id,last_review_link_id)
 values('c6b00000-0000-4000-8000-0000000007a1','c6b00000-0000-4000-8000-0000000005e1','c6b00000-0000-4000-8000-000000040003','c6b00000-0000-4000-8000-0000000007b1');
set local session_replication_role=origin;

do $t$declare prod uuid:='c6b00000-0000-4000-8000-0000000000a1';reader uuid:='c6b00000-0000-4000-8000-0000000000a2';ws uuid:='c6b00000-0000-4000-8000-00000000d001';
 f1 uuid:='c6b00000-0000-4000-8000-0000000000f1';f2 uuid:='c6b00000-0000-4000-8000-0000000000f2';f3 uuid:='c6b00000-0000-4000-8000-0000000000f3';f4 uuid:='c6b00000-0000-4000-8000-0000000000f4';
 a1 uuid:='c6b00000-0000-4000-8000-000000040001';a2 uuid:='c6b00000-0000-4000-8000-000000040002';a3 uuid:='c6b00000-0000-4000-8000-000000040003';a4 uuid:='c6b00000-0000-4000-8000-000000040004';
 s1 uuid:='c6b00000-0000-4000-8000-0000000005e1';s2 uuid:='c6b00000-0000-4000-8000-0000000005e2';r jsonb;again jsonb;e text;row eps.project_availability;q eps.availability_requests;n integer;
begin
 -- One person: status, internal note, dates; who and when.
 r:=pg_temp.as_user(prod,format($$select public.eps_set_project_availability(%L,%L,'wpk-key-set-one-0001')$$,ws,
  jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f1),'status','not_available','note','Asked for double fee','available_from','2027-01-12','available_until','2027-01-20')));
 perform pg_temp.ok('set_one',r->>'status'='not_available'and jsonb_array_length(r->'people')=1 and r#>>'{people,0,availability,note}'='Asked for double fee'
  and r#>>'{people,0,availability,available_from}'='2027-01-12'and r#>>'{people,0,availability,changed_by_name}'='Dana Producer'
  and r#>>'{people,0,availability,row_version}'='1',r);
 -- The same key and input replays the answer and changes nothing.
 again:=pg_temp.as_user(prod,format($$select public.eps_set_project_availability(%L,%L,'wpk-key-set-one-0001')$$,ws,
  jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f1),'status','not_available','note','Asked for double fee','available_from','2027-01-12','available_until','2027-01-20')));
 perform pg_temp.ok('replay',again=r and(select row_version from eps.project_availability where workspace_candidate_id=f1)=1,again);
 e:=pg_temp.err(prod,format($$select public.eps_set_project_availability(%L,'{"workspace_candidate_ids":["%s"],"status":"available"}','wpk-key-set-one-0001')$$,ws,f1));
 perform pg_temp.ok('replay_other_input_refused',e<>'none',to_jsonb(e));

 -- Client links: every series × each of the person's slides; dates shown, the note never.
 select count(*)into n from eps.availability_requests where assignment_id in(a1,a2)and status='not_available';
 q:=pg_temp.req(s2,a2);
 perform pg_temp.ok('clients_all_links',n=4 and q.staff_note='12 Jan 2027 – 20 Jan 2027'and q.answered_by_name='Dana Producer'and q.answered_at is not null,
  jsonb_build_object('n',n,'note',q.staff_note));
 perform pg_temp.ok('note_internal',not exists(select 1 from eps.availability_requests where staff_note like '%double fee%'));

 -- Several people: absent note/dates keep what was saved; the client asked about f2 already, so that row is answered.
 r:=pg_temp.as_user(prod,format($$select public.eps_set_project_availability(%L,%L,'wpk-key-set-many-001')$$,ws,
  jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f1,f2),'status','checking')));
 select * into row from eps.project_availability where workspace_candidate_id=f1;
 perform pg_temp.ok('set_many_keeps',jsonb_array_length(r->'people')=2 and row.status='checking'and row.note='Asked for double fee'and row.available_until='2027-01-20'
  and row.row_version=2,r);
 q:=pg_temp.req(s1,a3);
 perform pg_temp.ok('client_request_answered',q.id='c6b00000-0000-4000-8000-0000000007a1'and q.status='checking'and q.request_count=1 and q.staff_note is null,to_jsonb(q));
 -- null clears a field.
 r:=pg_temp.as_user(prod,format($$select public.eps_set_project_availability(%L,%L,'wpk-key-clear-note-1')$$,ws,
  jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f1),'status','checking','note',null,'available_from',null)));
 select * into row from eps.project_availability where workspace_candidate_id=f1;
 perform pg_temp.ok('null_clears',row.note is null and row.available_from is null and row.available_until='2027-01-20'
  and (pg_temp.req(s1,a1)).staff_note='Until 20 Jan 2027',to_jsonb(row));

 -- Validation and permission.
 e:=pg_temp.err(prod,format($$select public.eps_set_project_availability(%L,%L,'wpk-key-bad-dates-01')$$,ws,
  jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f3),'status','available','available_from','2027-02-01','available_until','2027-01-01')));
 perform pg_temp.ok('dates_order',e like 'VALIDATION_FAILED%'or e='The first date must be on or before the last date.',to_jsonb(e));
 e:=pg_temp.err(prod,format($$select public.eps_set_project_availability(%L,%L,'wpk-key-bad-date-002')$$,ws,
  jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f3),'status','available','available_from','2027-02-30')));
 perform pg_temp.ok('date_real',e<>'none',to_jsonb(e));
 e:=pg_temp.err(prod,format($$select public.eps_set_project_availability(%L,%L,'wpk-key-bad-status-1')$$,ws,
  jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f3),'status','maybe')));
 perform pg_temp.ok('status_enum',e<>'none',to_jsonb(e));
 e:=pg_temp.err(prod,format($$select public.eps_set_project_availability(%L,%L,'wpk-key-elsewhere-01')$$,ws,
  jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f3,f4),'status','available')));
 perform pg_temp.ok('outside_project',e<>'none'and not exists(select 1 from eps.project_availability where workspace_candidate_id=f3),to_jsonb(e));
 e:=pg_temp.err(prod,format($$select public.eps_set_project_availability(%L,%L,'wpk-key-extra-field1')$$,ws,
  jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f3),'status','available','who','x')));
 perform pg_temp.ok('unknown_field',e<>'none',to_jsonb(e));
 e:=pg_temp.err(prod,format($$select public.eps_set_project_availability(%L,%L,null)$$,ws,jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f3),'status','available')));
 perform pg_temp.ok('key_required',e<>'none',to_jsonb(e));
 e:=pg_temp.err(reader,format($$select public.eps_set_project_availability(%L,%L,'wpk-key-reader-00001')$$,ws,jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f3),'status','available')));
 perform pg_temp.ok('reader_refused',e<>'none'and not exists(select 1 from eps.project_availability where workspace_candidate_id=f3),to_jsonb(e));
 r:=pg_temp.as_user(reader,format($$select public.eps_list_project_availability(%L)$$,ws));
 perform pg_temp.ok('reader_lists',jsonb_array_length(r->'items')=2 and r->>'workspace_id'=ws::text,r);

 -- A client asks later about someone whose status is set (a new link, as the guest gateway inserts it): answered at once.
 delete from eps.availability_requests where series_id=s2 and assignment_id=a3;
 execute 'set local role eps_guest_owner';
 insert into eps.availability_requests(series_id,assignment_id)values(s2,a3);
 execute 'reset role';
 q:=pg_temp.req(s2,a3);
 perform pg_temp.ok('later_request_filled',q.status='checking'and q.answered_by_name='Dana Producer'and q.answered_at is not null,to_jsonb(q));

 -- Clearing: the project row goes; answers nobody asked for go; the client's request is "requested" again.
 r:=pg_temp.as_user(prod,format($$select public.eps_set_project_availability(%L,%L,'wpk-key-clear-two-01')$$,ws,
  jsonb_build_object('workspace_candidate_ids',jsonb_build_array(f1,f2),'status',null)));
 q:=pg_temp.req(s1,a3);
 perform pg_temp.ok('clear',r#>'{people,0,availability}'='null'::jsonb and not exists(select 1 from eps.project_availability where workspace_candidate_id in(f1,f2))
  and not exists(select 1 from eps.availability_requests where assignment_id in(a1,a2))
  and q.status='requested'and q.answered_at is null and q.staff_note is null,to_jsonb(q));

 -- A team member answers a client request: the project status follows; the other link gets the status without the
 -- typed client note; the answered link keeps it.
 r:=pg_temp.as_user(prod,format('select public.eps_answer_availability(%L::uuid,%L::jsonb)',s1,jsonb_build_object('assignment_id',a4,'status','available','note','Free in March')));
 select * into row from eps.project_availability where workspace_candidate_id=f3;
 perform pg_temp.ok('answer_sets_project',row.status='available'and row.changed_by_name='Dana Producer'and row.note is null,to_jsonb(row));
 perform pg_temp.ok('answer_keeps_client_note',(pg_temp.req(s1,a4)).staff_note='Free in March'and (pg_temp.req(s2,a4)).status='available'and (pg_temp.req(s2,a4)).staff_note is null,
  jsonb_build_object('s1',to_jsonb(pg_temp.req(s1,a4)),'s2',to_jsonb(pg_temp.req(s2,a4))));
 r:=pg_temp.as_user(prod,format($$select public.eps_list_project_availability(%L)$$,ws));
 perform pg_temp.ok('list_after',jsonb_array_length(r->'items')=1 and r#>>'{items,0,workspace_candidate_id}'=f3::text,r);

 -- m50 rule: nothing new is executable by PUBLIC; the worker role's function count is unchanged by wp_k.
 perform pg_temp.ok('no_public_execute',not exists(select 1 from pg_proc p join pg_namespace s on s.oid=p.pronamespace
  where p.proname like any(array['wpk\_%','eps\_%project\_availability'])and has_function_privilege('public',p.oid,'execute')));
end$t$;

select jsonb_object_agg(key,value)from wpk_result;
rollback;
