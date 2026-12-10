-- Cycle 15 (WP3, 20261210120000_c15_search_speed): the stored fact text stays current through the triggers, the matcher
-- finds the same people with the same tiers when a row has no stored text or no name keys (restore without triggers),
-- and the policies keep their meaning. Disposable replica only, after the migration. Synthetic people only; rolled
-- back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
create temp table c15_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C15_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c15_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
insert into auth.users(id,instance_id,aud,role,email)values('c1500000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c15-reader@example.invalid');
insert into eps.candidates(id,casting_id,facts,source_kind,created_by)
select ('c1500000-0000-4000-9000-'||lpad(n::text,12,'0'))::uuid,'C15-'||n,
 jsonb_build_object('name',(array['Quorra Vantelle','Ilsabet Moravek','قمر الزهراوي'])[n],'casting_id','C15-'||n,'skills_experience',(array['Fencing, archery','Unicycle',null])[n],'languages','["Arabic","English"]'::jsonb),
 'archive','c1500000-0000-4000-8000-000000000001'
from generate_series(1,3) n;

do $test$declare one uuid:='c1500000-0000-4000-9000-000000000001';two uuid:='c1500000-0000-4000-9000-000000000002';
 found smallint;before jsonb;after jsonb;begin
 -- 1. Stored text equals the live text, at insert and after a facts change.
 perform pg_temp.ok('stored_at_insert',not exists(select 1 from eps.candidate_search_projection p join eps.candidates c on c.id=p.candidate_id
  where c.casting_id like 'C15-%' and p.search_text is distinct from eps.cast_facts_text(c.facts)));
 update eps.candidates set facts=facts||'{"skills_experience":"Glassblowing"}'::jsonb where id=two;
 perform pg_temp.ok('stored_after_update',(select search_text from eps.candidate_search_projection where candidate_id=two) like '%glassblowing%'
  and (select search_text from eps.candidate_search_projection where candidate_id=two) not like '%unicycle%');
 select tier into found from eps.cast_library_ranked('{"q":"glassblow"}') where id=two;
 perform pg_temp.ok('tier5_after_update',found=5,to_jsonb(found));
 perform pg_temp.ok('old_text_gone',not exists(select 1 from eps.cast_library_ranked('{"q":"unicycle"}') where id=two));
 -- 2. A row without stored text (written with triggers off) is still found by its live text, with the same tier.
 select jsonb_agg(jsonb_build_array(id,tier) order by id) into before from eps.cast_library_ranked('{"q":"archery"}') where id::text like 'c1500000-%';
 alter table eps.candidate_search_projection disable trigger cast_search_text;
 update eps.candidate_search_projection set search_text=null where candidate_id=one;
 alter table eps.candidate_search_projection enable trigger cast_search_text;
 select jsonb_agg(jsonb_build_array(id,tier) order by id) into after from eps.cast_library_ranked('{"q":"archery"}') where id::text like 'c1500000-%';
 perform pg_temp.ok('fallback_text',before=after and after is not null,jsonb_build_object('before',before,'after',after));
 -- 3. A person without name keys is still ranked by the keys worked out on the spot (tier 0 for the exact name).
 delete from eps.candidate_name_keys where candidate_id=one;
 select tier into found from eps.cast_library_ranked('{"q":"Quorra Vantelle"}') where id=one;
 perform pg_temp.ok('fallback_keys_exact',found=0,to_jsonb(found));
 select tier into found from eps.cast_library_ranked('{"q":"quor"}') where id=one;
 perform pg_temp.ok('fallback_keys_prefix',found=1,to_jsonb(found));
 -- 4. Without q everyone is tier 0; Arabic still matches.
 perform pg_temp.ok('no_q_tier0',not exists(select 1 from eps.cast_library_ranked('{}') where tier<>0));
 perform pg_temp.ok('arabic',exists(select 1 from eps.cast_library_ranked('{"q":"قمر"}') where id='c1500000-0000-4000-9000-000000000003'));
 -- 5. Policies: the capability check is evaluated once per statement, same meaning.
 perform pg_temp.ok('policies',(select bool_and(qual like '(( SELECT eps.has_capability(''cast.read''::text)%') from pg_policies
  where schemaname='eps' and policyname in('cast_media_read','cast_photos_read')));
 -- 6. Helpers are private.
 perform pg_temp.ok('helpers_private',not has_function_privilege('authenticated','eps.cast_facts_text(jsonb)','execute'));
end$test$;
select jsonb_build_object('result','passed','checks',count(*),'names',jsonb_agg(key order by key)) from c15_result;
rollback;
