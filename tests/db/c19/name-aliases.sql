-- c19 (S7, m 20261216210000): other spellings of a person's name (eps.candidate_name_aliases). Staff with cast.write add
-- one with public.eps_add_name_alias (checked, idempotent, never twice); both searches then find the person by it and
-- say reason 'alias'; the profile's own name keys, duplicate links and other people's results do not change.
-- Disposable replica only (development/c17/fresh-replica.sh plus the c19 migrations). Synthetic people only (made-up
-- names that no real person has); rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
create temp table c19_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C19_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c19_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.fails(p_user uuid,p_sql text) returns text language plpgsql as $$begin
 perform pg_temp.as_user(p_user,p_sql);return null;
exception when others then execute 'reset role';return sqlerrm;
end$$;
create function pg_temp.add_sql(p_candidate uuid,p_input jsonb,p_key text) returns text language sql as $$
 select format('select public.eps_add_name_alias(%L::uuid,%L::jsonb,%L)',p_candidate,p_input,p_key)
$$;
create function pg_temp.add(p_candidate uuid,p_input jsonb,p_key text) returns jsonb language sql as $$
 select pg_temp.as_user('c19b0000-0000-4000-8000-0000000000aa',pg_temp.add_sql(p_candidate,p_input,p_key))
$$;
-- First rows (tiers 0-4) of the single search, and of the list search, in one shape.
create function pg_temp.single(q text) returns jsonb language sql as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',x->>'id','match',x->'match','other',x->'other_profiles') order by n),'[]')
 from jsonb_array_elements(pg_temp.as_user('c19b0000-0000-4000-8000-0000000000aa',format('select public.eps_search_candidates(%L::jsonb)',jsonb_build_object('q',q,'limit',3)))->'data')
  with ordinality t(x,n) where (x->'match'->>'tier')::int<5
$$;
create function pg_temp.batch(q text) returns jsonb language sql as $$
 select pg_temp.as_user('c19b0000-0000-4000-8000-0000000000aa',format('select public.eps_search_candidates_batch(%L::jsonb,%L::jsonb)',jsonb_build_array(q),'{}'))->'data'->0
$$;
create function pg_temp.options(p_block jsonb) returns jsonb language sql as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',o->>'candidate_id','match',o->'match','other',o->'other_profiles') order by n),'[]')
 from jsonb_array_elements(p_block->'options') with ordinality t(o,n)
$$;

set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email)values
 ('c19b0000-0000-4000-8000-0000000000aa','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c19-alias-editor@example.invalid'),
 ('c19b0000-0000-4000-8000-0000000000bb','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c19-alias-reader@example.invalid'),
 ('c19b0000-0000-4000-8000-0000000000cc','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c19-alias-nocast@example.invalid');
insert into public.app_capability_grants(principal_id,capability) select 'c19b0000-0000-4000-8000-0000000000aa',c from unnest(array['cast.read','cast.write'])c;
insert into public.app_capability_grants(principal_id,capability) values('c19b0000-0000-4000-8000-0000000000bb','cast.read');
insert into public.app_capability_grants(principal_id,capability) values('c19b0000-0000-4000-8000-0000000000cc','projects.read');
set local session_replication_role=origin;

-- Synthetic people (made-up names): n, name, gender, age band, minutes old.
create temp table c19_people(n integer,name text,gender text,age text,mins integer);
insert into c19_people values
 (1,'Orvessa Talquin','Female','Age 25-34',10),
 (2,'Orvessa Talquin','Female','Age 25-34',20),   -- a duplicate profile of 1 (same name + gender + band)
 (3,'Brenwick Malthorpe','Male','Age 35-44',30),
 (4,'Idrunel Faskov','Male','Age 18-24',40),       -- linked into 3 below
 (5,'Kestaline Vourn','Female','Age 45-54',50);
insert into eps.candidates(id,casting_id,facts,source_kind,created_by,created_at)
select ('c19b1000-0000-4000-8000-'||lpad(p.n::text,12,'0'))::uuid,'C19B-T-'||p.n,
 jsonb_build_object('name',p.name,'casting_id','C19B-T-'||p.n,'stated_gender',p.gender,'age_or_range',p.age,'languages','[]'::jsonb,'accents','[]'::jsonb),
 'archive','c19b0000-0000-4000-8000-0000000000aa',now()-make_interval(mins=>p.mins)
from c19_people p;
select count(eps.refresh_candidate_projection(id)) from eps.candidates where id::text like 'c19b1000%' \g /dev/null
set local session_replication_role=replica;
update eps.candidates set archived_at=now(),merged_into_candidate_id='c19b1000-0000-4000-8000-000000000003' where id='c19b1000-0000-4000-8000-000000000004';
set local session_replication_role=origin;

do $test$declare r jsonb;b jsonb;s jsonb;p text:='c19b1000-0000-4000-8000-';ed uuid:='c19b0000-0000-4000-8000-0000000000aa';
 rd uuid:='c19b0000-0000-4000-8000-0000000000bb';nc uuid:='c19b0000-0000-4000-8000-0000000000cc';
 c1 uuid:='c19b1000-0000-4000-8000-000000000001';c3 uuid:='c19b1000-0000-4000-8000-000000000003';c5 uuid:='c19b1000-0000-4000-8000-000000000005';
 keys_before jsonb;keys_after jsonb;groups_before jsonb;other_before jsonb;begin
 select jsonb_agg(to_jsonb(k) - 'updated_at' order by k.candidate_id) into keys_before from eps.candidate_name_keys k where k.candidate_id::text like 'c19b1000%';
 select jsonb_agg(jsonb_build_object('id',k.candidate_id,'g',k.group_keys) order by k.candidate_id) into groups_before from eps.candidate_name_keys k where k.candidate_id::text like 'c19b1000%';
 other_before:=pg_temp.single('Kestaline Vourn');
 -- 0. Not found before: the deck spelling finds nobody at tiers 0-3.
 perform pg_temp.ok('before:not-found',coalesce((select bool_and((x->'match'->>'tier')::int>=4 or x->>'id'<>c1::text) from jsonb_array_elements(pg_temp.single('Zhalvenko Prastir')) x),true));

 -- 1. Add a spelling: added, listed, keys refreshed.
 r:=pg_temp.add(c1,'{"alias":"  Zhalvenko   Prastir ","source":"deck","note":"Client deck spelling"}','c19-alias-key-0000000001');
 perform pg_temp.ok('add:added',r->>'outcome'='added' and r->'alias'->>'alias'='Zhalvenko Prastir' and r->'alias'->>'source'='deck'
  and r->'alias'->>'note'='Client deck spelling' and jsonb_array_length(r->'aliases')=1 and r->>'candidate_id'=c1::text,r);
 perform pg_temp.ok('add:row',(select count(*) from eps.candidate_name_aliases where candidate_id=c1 and created_by=ed and alias_norm=eps.name_search_norm('zhalvenko prastir'))=1);
 perform pg_temp.ok('add:alias-keys',exists(select 1 from eps.candidate_alias_keys where candidate_id=c1));
 perform pg_temp.ok('add:audit',exists(select 1 from eps.audit_events where action='cast.add_name_alias' and resource_id=c1));
 -- 2. Idempotency: same key + same input replays; same key + other input is refused.
 s:=pg_temp.add(c1,'{"alias":"Zhalvenko Prastir","source":"deck","note":"Client deck spelling"}','c19-alias-key-0000000001');
 perform pg_temp.ok('idem:replay',s=r,jsonb_build_object('first',r,'again',s));
 perform pg_temp.ok('idem:conflict',pg_temp.fails(ed,pg_temp.add_sql(c1,'{"alias":"Other Spelling","source":"deck"}','c19-alias-key-0000000001')) like 'IDEMPOTENCY%');
 -- 3. No duplicates: the same spelling (any case/spacing/diacritics) under a new key is already listed; the own name is not stored.
 r:=pg_temp.add(c1,'{"alias":"ZHALVENKO prastir","source":"staff"}','c19-alias-key-0000000002');
 perform pg_temp.ok('dup:already-listed',r->>'outcome'='already_listed' and r->'alias'='null' and jsonb_array_length(r->'aliases')=1,r);
 r:=pg_temp.add(c1,'{"alias":"orvessa talquin","source":"staff"}','c19-alias-key-0000000003');
 perform pg_temp.ok('dup:same-as-name',r->>'outcome'='same_as_name' and jsonb_array_length(r->'aliases')=1,r);
 perform pg_temp.ok('dup:one-row',(select count(*) from eps.candidate_name_aliases where candidate_id=c1)=1);

 -- 4. Both searches find the person by the spelling, reason 'alias', and agree.
 s:=pg_temp.single('Zhalvenko Prastir');
 perform pg_temp.ok('single:found',s->0->>'id'=c1::text and s->0->'match'->>'reason'='alias' and (s->0->'match'->>'tier')::int<=1,s);
 perform pg_temp.ok('single:other-profile',s->0->'other'->0->>'id'=p||'000000000002',s);
 b:=pg_temp.batch('Zhalvenko Prastir');
 perform pg_temp.ok('batch:same-as-single',pg_temp.options(b)=s,jsonb_build_object('batch',pg_temp.options(b),'single',s));
 perform pg_temp.ok('batch:confidence',b->>'confidence'=coalesce(b->'options'->0->'match'->>'confidence','not_found') and b->>'confidence'<>'not_found',b);
 -- Part of the spelling and a typo also find the person.
 s:=pg_temp.single('Zhalvenko');
 perform pg_temp.ok('single:first-word',s->0->>'id'=c1::text,s);
 perform pg_temp.ok('batch:first-word',pg_temp.options(pg_temp.batch('Zhalvenko'))=s);
 s:=pg_temp.single('Zhalvenko Prastiir');
 perform pg_temp.ok('single:typo',s->0->>'id'=c1::text,s);
 perform pg_temp.ok('batch:typo',pg_temp.options(pg_temp.batch('Zhalvenko Prastiir'))=s);
 -- The real name still wins with its own reason; other people are unchanged.
 s:=pg_temp.single('Orvessa Talquin');
 perform pg_temp.ok('name:still-exact',s->0->'match'->>'reason'<>'alias' and s->0->>'id' in(c1::text,p||'000000000002'),s);
 perform pg_temp.ok('other-person:unchanged',pg_temp.single('Kestaline Vourn')=other_before);

 -- 5. The profile's own name keys and duplicate links do not change (aliases are search-only).
 select jsonb_agg(jsonb_build_object('id',k.candidate_id,'g',k.group_keys) order by k.candidate_id) into keys_after from eps.candidate_name_keys k where k.candidate_id::text like 'c19b1000%';
 perform pg_temp.ok('groups:unchanged',keys_after=groups_before,jsonb_build_object('before',groups_before,'after',keys_after));
 perform pg_temp.ok('keys:other-people-unchanged',(select jsonb_agg(to_jsonb(k) - 'updated_at' order by k.candidate_id) from eps.candidate_name_keys k
  where k.candidate_id::text like 'c19b1000%' and k.candidate_id<>c1)=(select jsonb_agg(x order by x->>'candidate_id') from jsonb_array_elements(keys_before) x where x->>'candidate_id'<>c1::text));
 -- A spelling shared with another person does not link the two profiles.
 r:=pg_temp.add(c5,'{"alias":"Brenwick Malthorpe","source":"import"}','c19-alias-key-0000000004');
 perform pg_temp.ok('shared:added',r->>'outcome'='added',r);
 perform pg_temp.ok('shared:no-link',(select to_jsonb(group_keys) from eps.candidate_name_keys where candidate_id=c5)=(select x->'g' from jsonb_array_elements(groups_before) x where x->>'id'=c5::text));
 s:=pg_temp.single('Brenwick Malthorpe');
 perform pg_temp.ok('shared:own-name-first',s->0->>'id'=c3::text and s->0->'match'->>'reason'<>'alias',s);
 perform pg_temp.ok('shared:alias-listed',exists(select 1 from jsonb_array_elements(s) x where x->>'id'=c5::text and x->'match'->>'reason'='alias'),s);

 -- 6. Removing the spelling takes it out of search.
 delete from eps.candidate_name_aliases where candidate_id=c1;
 perform pg_temp.ok('delete:keys-gone',not exists(select 1 from eps.candidate_alias_keys where candidate_id=c1));
 perform pg_temp.ok('delete:not-found',coalesce((select bool_and(x->>'id'<>c1::text or x->'match'->>'reason'<>'alias') from jsonb_array_elements(pg_temp.single('Zhalvenko Prastir')) x),true));
 perform pg_temp.ok('delete:keys-back',(select jsonb_agg(to_jsonb(k) - 'updated_at' order by k.candidate_id) from eps.candidate_name_keys k where k.candidate_id=c1)
  =(select jsonb_agg(x) from jsonb_array_elements(keys_before) x where x->>'candidate_id'=c1::text));

 -- 7. Bad input, merged and missing profiles, access.
 perform pg_temp.ok('input:no-key',pg_temp.fails(ed,pg_temp.add_sql(c1,'{"alias":"Valid Name","source":"deck"}',null)) like 'IDEMPOTENCY_KEY_REQUIRED%');
 perform pg_temp.ok('input:short-key',pg_temp.fails(ed,pg_temp.add_sql(c1,'{"alias":"Valid Name","source":"deck"}','short')) like 'IDEMPOTENCY_KEY_REQUIRED%');
 perform pg_temp.ok('input:blank',pg_temp.fails(ed,pg_temp.add_sql(c1,'{"alias":"   ","source":"deck"}','c19-alias-key-1000000001')) like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:no-letter',pg_temp.fails(ed,pg_temp.add_sql(c1,'{"alias":"12345","source":"deck"}','c19-alias-key-1000000002')) like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:long',pg_temp.fails(ed,pg_temp.add_sql(c1,jsonb_build_object('alias',repeat('z',201),'source','deck'),'c19-alias-key-1000000003')) like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:nine-words',pg_temp.fails(ed,pg_temp.add_sql(c1,'{"alias":"a b c d e f g h i","source":"deck"}','c19-alias-key-1000000004')) like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:source',pg_temp.fails(ed,pg_temp.add_sql(c1,'{"alias":"Valid Name","source":"guess"}','c19-alias-key-1000000005')) like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:unknown-field',pg_temp.fails(ed,pg_temp.add_sql(c1,'{"alias":"Valid Name","source":"deck","phone":"1"}','c19-alias-key-1000000006')) is not null);
 perform pg_temp.ok('input:control-char',pg_temp.fails(ed,pg_temp.add_sql(c1,jsonb_build_object('alias','Valid'||chr(7)||'Name','source','deck'),'c19-alias-key-1000000007')) like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:long-note',pg_temp.fails(ed,pg_temp.add_sql(c1,jsonb_build_object('alias','Valid Name','source','deck','note',repeat('n',201)),'c19-alias-key-1000000008')) like 'INVALID_REQUEST%');
 perform pg_temp.ok('input:alias-number',pg_temp.fails(ed,pg_temp.add_sql(c1,'{"alias":5,"source":"deck"}','c19-alias-key-1000000009')) like 'INVALID_REQUEST%');
 perform pg_temp.ok('merged:409',pg_temp.fails(ed,pg_temp.add_sql(('c19b1000-0000-4000-8000-000000000004')::uuid,'{"alias":"Valid Name","source":"deck"}','c19-alias-key-1000000010')) like 'INVALID_TRANSITION%');
 perform pg_temp.ok('missing:404',pg_temp.fails(ed,pg_temp.add_sql(('c19b1000-0000-4000-8000-000000000999')::uuid,'{"alias":"Valid Name","source":"deck"}','c19-alias-key-1000000011')) like 'RESOURCE_NOT_FOUND%');
 perform pg_temp.ok('access:read-only',pg_temp.fails(rd,pg_temp.add_sql(c1,'{"alias":"Valid Name","source":"deck"}','c19-alias-key-1000000012')) is not null);
 perform pg_temp.ok('access:no-cast',pg_temp.fails(nc,pg_temp.add_sql(c1,'{"alias":"Valid Name","source":"deck"}','c19-alias-key-1000000013')) is not null);
 perform pg_temp.ok('access:nothing-written',(select count(*) from eps.candidate_name_aliases where candidate_id=c1)=0);
 -- Unicode names: an Arabic spelling is accepted and found.
 r:=pg_temp.add(c3,jsonb_build_object('alias','برنويك مالثورب','source','staff'),'c19-alias-key-0000000005');
 perform pg_temp.ok('arabic:added',r->>'outcome'='added',r);
 s:=pg_temp.single('برنويك مالثورب');
 perform pg_temp.ok('arabic:found',s->0->>'id'=c3::text,s);
 perform pg_temp.ok('arabic:batch',pg_temp.options(pg_temp.batch('برنويك مالثورب'))=s);

 -- 8. Tables: no direct access for app roles; grants and owners.
 perform pg_temp.ok('table:no-direct-select',pg_temp.fails(rd,'select to_jsonb(count(*)) from eps.candidate_name_aliases') is not null);
 perform pg_temp.ok('table:no-direct-insert',not has_table_privilege('authenticated','eps.candidate_name_aliases','insert')
  and not has_table_privilege('anon','eps.candidate_name_aliases','select') and not has_table_privilege('authenticated','eps.candidate_alias_keys','select'));
 perform pg_temp.ok('table:rls',(select relrowsecurity from pg_class where oid='eps.candidate_name_aliases'::regclass)
  and (select relrowsecurity from pg_class where oid='eps.candidate_alias_keys'::regclass));
 perform pg_temp.ok('grants',has_function_privilege('authenticated','public.eps_add_name_alias(uuid,jsonb,text)','execute')
  and not has_function_privilege('anon','public.eps_add_name_alias(uuid,jsonb,text)','execute')
  and not has_function_privilege('authenticated','eps.name_search_keys_aliased(text,text,text,text[])','execute'));
 perform pg_temp.ok('owners',(select pg_get_userbyid(proowner) from pg_proc where oid='public.eps_add_name_alias(uuid,jsonb,text)'::regprocedure)='eps_cast_owner'
  and (select pg_get_userbyid(proowner) from pg_proc where oid='eps.name_alias_trigger()'::regprocedure)='eps_appearance_owner');
 perform pg_temp.ok('security-definer',(select prosecdef and proconfig@>array['search_path=""'] from pg_proc where oid='public.eps_add_name_alias(uuid,jsonb,text)'::regprocedure));
end$test$;
select json_build_object('result','passed','checks',(select count(*) from c19_result))::text;
rollback;
