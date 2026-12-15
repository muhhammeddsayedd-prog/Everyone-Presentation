-- c17 (m77) scored cast search: the database scoring equals packages/domain/src/name-search.ts on the shared cases
-- (tests/fixtures/name-search-cases.json "scores", embedded below; tests/domain/name-search.test.ts fails when the two
-- copies differ), and public.eps_search_candidates folds probable duplicates into one row, says how sure each row is,
-- pages without repeats (v3 cursor, v2 still accepted) and keeps search_match for name hits.
-- Disposable replica only (development/c17/fresh-replica.sh). Synthetic people only (made-up names that no real person
-- has); rolled back; the last line is one JSON result.
\set ON_ERROR_STOP on
begin;
create temp table c17_result(key text primary key,value jsonb not null);
create function pg_temp.ok(p_key text,p_condition boolean,p_detail jsonb default null) returns void language plpgsql as $$begin
 if p_condition is distinct from true then raise exception 'C17_CHECK_FAILED:% %',p_key,coalesce(p_detail::text,'');end if;
 insert into c17_result values(p_key,coalesce(p_detail,'true'::jsonb)) on conflict(key) do update set value=excluded.value;
end$$;
create function pg_temp.as_user(p_user uuid,p_sql text) returns jsonb language plpgsql as $$declare r jsonb;begin
 perform set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 execute 'set local role authenticated';execute p_sql into r;execute 'reset role';
 perform set_config('request.jwt.claims','',true);perform set_config('request.jwt.claim.sub','',true);
 return r;
end$$;
create function pg_temp.search(p jsonb) returns jsonb language sql as $$
 select pg_temp.as_user('c1710000-0000-4000-8000-0000000000aa',format('select public.eps_search_candidates(%L::jsonb)',p))
$$;
create temp table c17_cases as select $cases${
 "fold": [
  [
   "ahmeed",
   "ahmid"
  ],
  [
   "eslam",
   "islam"
  ],
  [
   "hossameldin",
   "husamildin"
  ],
  [
   "islam",
   "islam"
  ],
  [
   "mohamed",
   "muhamid"
  ],
  [
   "mohammed",
   "muhamid"
  ],
  [
   "mostafa",
   "mustafa"
  ],
  [
   "moustafa",
   "mustafa"
  ],
  [
   "muhammad",
   "muhamad"
  ],
  [
   "noha",
   "nuha"
  ],
  [
   "philip",
   "filip"
  ],
  [
   "qadry",
   "kadri"
  ],
  [
   "sherif",
   "shirif"
  ],
  [
   "youssef",
   "iusif"
  ],
  [
   "yusuf",
   "iusuf"
  ],
  [
   "فاطمة",
   "فاطمه"
  ],
  [
   "مُحَمَّد",
   "محمد"
  ],
  [
   "مصطفى",
   "مصطفي"
  ],
  [
   "هبه",
   "هبه"
  ],
  [
   "يوسف",
   "يوسف"
  ],
  [
   "133",
   "133"
  ],
  [
   "Mohammed",
   "muhamid"
  ]
 ],
 "words": [
  [
   "ahmed",
   "ahmad",
   0.855,
   "spelling",
   true
  ],
  [
   "ahmed",
   "احمد",
   0.6,
   "sounds",
   false
  ],
  [
   "elsayed",
   "sayed",
   1.0,
   "exact",
   true
  ],
  [
   "hassan",
   "hasan",
   0.95,
   "spelling",
   true
  ],
  [
   "hossam",
   "hussam",
   0.95,
   "spelling",
   true
  ],
  [
   "hossam",
   "حسام",
   0.6,
   "sounds",
   false
  ],
  [
   "islam",
   "اسلام",
   0.6,
   "sounds",
   false
  ],
  [
   "karim",
   "kareem",
   0.95,
   "spelling",
   true
  ],
  [
   "m",
   "mohamed",
   0.4,
   "initial",
   false
  ],
  [
   "mo",
   "mona",
   0.4,
   "initial",
   false
  ],
  [
   "moh",
   "mohamed",
   0.8,
   "prefix",
   false
  ],
  [
   "mohamed",
   "mahmoud",
   0.6,
   "spelling",
   false
  ],
  [
   "mohamed",
   "muhammad",
   0.882143,
   "spelling",
   true
  ],
  [
   "mohamed",
   "محمد",
   0.6,
   "sounds",
   false
  ],
  [
   "mostafa",
   "moustafa",
   0.95,
   "spelling",
   true
  ],
  [
   "nour",
   "noura",
   0.8,
   "prefix",
   false
  ],
  [
   "nour",
   "نور",
   0.6,
   "sounds",
   false
  ],
  [
   "omar",
   "amr",
   0.0,
   null,
   false
  ],
  [
   "salah",
   "محمد",
   0.0,
   null,
   false
  ],
  [
   "sherif",
   "ashraf",
   0.0,
   null,
   false
  ],
  [
   "tyler",
   "taylor",
   0.633333,
   "spelling",
   false
  ],
  [
   "youssef",
   "yusuf",
   0.855,
   "spelling",
   true
  ],
  [
   "احمد",
   "حامد",
   0.0,
   null,
   false
  ],
  [
   "عبدالله",
   "عبدالله",
   1.0,
   "exact",
   true
  ],
  [
   "محمد",
   "محمود",
   0.68,
   "spelling",
   false
  ],
  [
   "مصطفي",
   "مصطفى",
   1.0,
   "exact",
   true
  ],
  [
   "ميدو",
   "مودي",
   0.6,
   "spelling",
   false
  ],
  [
   "نور",
   "نورا",
   0.8,
   "prefix",
   false
  ],
  [
   "يوسف",
   "يوسف",
   1.0,
   "exact",
   true
  ]
 ],
 "people": [
  {
   "q": "Abdel Rahman Nasser",
   "name": "Abdelrahman Naser",
   "score": 0.952717,
   "prefix": true,
   "reason": "spelling",
   "strong": true,
   "missing": 0,
   "name_ar": "عبدالرحمن ناصر",
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": true
  },
  {
   "q": "Ahmed",
   "name": "Ahmed Ahmed",
   "score": 0.98,
   "prefix": true,
   "reason": "exact",
   "strong": true,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": true
  },
  {
   "q": "Ahmed Ahmed",
   "name": "Ahmed Ali",
   "score": 0.571667,
   "prefix": false,
   "reason": null,
   "strong": false,
   "missing": 1,
   "name_ar": null,
   "variant": "en",
   "in_order": false,
   "exact_full": false,
   "first_strong": true
  },
  {
   "q": "Ali Hassan",
   "name": "Hassan Ali",
   "score": 0.65,
   "prefix": false,
   "reason": "exact",
   "strong": true,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": false,
   "exact_full": false,
   "first_strong": false
  },
  {
   "q": "Elsayed Ali",
   "name": "Sayed Ali",
   "score": 1.0,
   "prefix": true,
   "reason": "exact",
   "strong": true,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": true,
   "exact_full": true,
   "first_strong": true
  },
  {
   "q": "Hana Mostafa",
   "name": "Hanaa Moustafa Kamel",
   "score": 0.876667,
   "prefix": true,
   "reason": "spelling",
   "strong": true,
   "missing": 0,
   "name_ar": "هناء مصطفى كامل",
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": true
  },
  {
   "q": "Karim",
   "name": "Kareem Adel",
   "score": 0.855,
   "prefix": true,
   "reason": "spelling",
   "strong": true,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": true
  },
  {
   "q": "M Salah",
   "name": "Mohamed Salah",
   "score": 0.631667,
   "prefix": true,
   "reason": "exact",
   "strong": false,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": false
  },
  {
   "q": "Mahmoud Salah",
   "name": "Mohamed Salah",
   "score": 0.723333,
   "prefix": true,
   "reason": "spelling",
   "strong": false,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": false
  },
  {
   "q": "Mohamed Salah",
   "name": "Mohamed Salah",
   "score": 1.0,
   "prefix": true,
   "reason": "exact",
   "strong": true,
   "missing": 0,
   "name_ar": "محمد صلاح",
   "variant": "en",
   "in_order": true,
   "exact_full": true,
   "first_strong": true
  },
  {
   "q": "Mohamed Salah",
   "name": "Mohamed Salah Ali",
   "score": 0.957778,
   "prefix": true,
   "reason": "exact",
   "strong": true,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": true
  },
  {
   "q": "Mona Ahmed Hassan",
   "name": "Mona Hassan",
   "score": 0.716667,
   "prefix": false,
   "reason": null,
   "strong": false,
   "missing": 1,
   "name_ar": null,
   "variant": "en",
   "in_order": false,
   "exact_full": false,
   "first_strong": true
  },
  {
   "q": "Mona Hassan",
   "name": "Mona Ahmed Hassan",
   "score": 0.916667,
   "prefix": false,
   "reason": "exact",
   "strong": true,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": true
  },
  {
   "q": "Muhammad Salah",
   "name": "Mohamed Salah",
   "score": 0.87622,
   "prefix": true,
   "reason": "spelling",
   "strong": true,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": true
  },
  {
   "q": "Nour El Din",
   "name": "Noureldin Samy",
   "score": 0.428571,
   "prefix": false,
   "reason": null,
   "strong": false,
   "missing": 1,
   "name_ar": null,
   "variant": "en",
   "in_order": false,
   "exact_full": false,
   "first_strong": false
  },
  {
   "q": "Salah Mohamed",
   "name": "Mohamed Salah",
   "score": 0.65,
   "prefix": false,
   "reason": "exact",
   "strong": true,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": false,
   "exact_full": false,
   "first_strong": false
  },
  {
   "q": "Sara",
   "name": "Sarah Nabil",
   "score": 0.865769,
   "prefix": true,
   "reason": "spelling",
   "strong": true,
   "missing": 0,
   "name_ar": "ساره نبيل",
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": true
  },
  {
   "q": "Tyler Harvey",
   "name": "Taylor Harvey",
   "score": 0.749605,
   "prefix": true,
   "reason": "spelling",
   "strong": false,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": false
  },
  {
   "q": "Youssef Ali",
   "name": "Yusuf Ali",
   "score": 0.853287,
   "prefix": true,
   "reason": "spelling",
   "strong": true,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": true
  },
  {
   "q": "محمد صلاح",
   "name": "Mohamed Salah",
   "score": 1.0,
   "prefix": true,
   "reason": "arabic",
   "strong": true,
   "missing": 0,
   "name_ar": "محمد صلاح",
   "variant": "ar",
   "in_order": true,
   "exact_full": true,
   "first_strong": true
  },
  {
   "q": "محمد صلاح",
   "name": "Mohamed Salah",
   "score": 0.54,
   "prefix": true,
   "reason": "sounds_like",
   "strong": false,
   "missing": 0,
   "name_ar": null,
   "variant": "en",
   "in_order": true,
   "exact_full": false,
   "first_strong": false
  },
  {
   "q": "نور",
   "name": null,
   "score": 0.73,
   "prefix": true,
   "reason": "arabic",
   "strong": false,
   "missing": 0,
   "name_ar": "نورا علي",
   "variant": "ar",
   "in_order": true,
   "exact_full": false,
   "first_strong": false
  }
 ],
 "$comment": "c17 (m77): scored name match. eps.name_match_* = nameMatch* in packages/domain/src/name-search.ts. Synthetic names only. Scores rounded to 6 places."
}$cases$::jsonb f;

insert into auth.users(id,instance_id,aud,role,email)values
 ('c1710000-0000-4000-8000-0000000000aa','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c17-name-match-test@example.invalid');
insert into public.app_capability_grants(principal_id,capability,active)values('c1710000-0000-4000-8000-0000000000aa','cast.read',true);

-- Synthetic people (made-up names): n, name, gender, age band, source casting id, minutes old.
create temp table c17_people(n integer,name text,gender text,age text,src text,mins integer);
insert into c17_people values
 (1,'Zorvan Kelthis','Male','Age 25-34',null,10),
 (2,'Zorvan Kelthis','Male','Age 25-34, Age 35-44',null,20),   -- same person as 1 (name + gender + band)
 (3,'Zorvan Kelthis','Female','Age 25-34',null,30),             -- different gender: a different person
 (4,'Quillon Ardemis','Female','Age 18-24',null,40),            -- unique name
 (5,'Quillon Ardemis Vey','Female','Age 18-24',null,50),        -- longer name that starts the same
 (6,'Taveno Prusk','Male','Age 35-44',null,60),
 (7,'Taveno Prusk','Male','Age 35-44',null,70),                 -- marked "Different person" below
 (8,'Merilyn Oxtave','Female','Age 25-34','c17-src-1',80),
 (9,'Marilyn Okstave','Female','Age 45-54','c17-src-1',90),      -- same supplied casting id as 8
 (10,'Xandrel Fumio','Male','Age 55-64',null,100);
insert into eps.candidates(id,casting_id,source_casting_id,facts,source_kind,created_by,created_at)
select ('c1720000-0000-4000-8000-'||lpad(p.n::text,12,'0'))::uuid,'C17-T-'||p.n,p.src,
 jsonb_build_object('name',p.name,'casting_id','C17-T-'||p.n,'stated_gender',p.gender,'age_or_range',p.age,'languages','[]'::jsonb,'accents','[]'::jsonb),
 'archive','c1710000-0000-4000-8000-0000000000aa',now()-make_interval(mins=>p.mins)
from c17_people p;
select eps.refresh_candidate_projection(id) from eps.candidates where id::text like 'c1720000%';
update eps.candidates set duplicate_resolution='keep_new' where id='c1720000-0000-4000-8000-000000000007';

do $test$declare fx jsonb;item jsonb;r record;w record;page jsonb;rows jsonb;cursor text;listed uuid[]:='{}';keys jsonb:='[]';top jsonb;v2 text;begin
 select f into fx from c17_cases;
 -- 1. Same fold, word similarity and person score as TypeScript.
 for item in select jsonb_array_elements(fx->'fold') loop
  perform pg_temp.ok('fold:'||(item->>0),eps.name_match_fold(eps.name_match_bare(eps.name_search_norm(item->>0)))=item->>1);
 end loop;
 for item in select jsonb_array_elements(fx->'words') loop
  select * into w from eps.name_match_word(eps.name_search_norm(item->>0),eps.name_search_norm(item->>1),
   eps.name_search_skeleton(eps.name_search_norm(item->>0)),eps.name_search_skeleton(eps.name_search_norm(item->>1)));
  perform pg_temp.ok('word:'||(item->>0)||'/'||(item->>1),abs(w.sim-(item->>2)::double precision)<1e-6 and w.kind is not distinct from item->>3 and w.strong=(item->>4)::boolean,
   jsonb_build_object('db',to_jsonb(w),'ts',item));
 end loop;
 for item in select jsonb_array_elements(fx->'people') loop
  select * into r from eps.name_match_person(item->>'q',item->>'name',item->>'name_ar');
  perform pg_temp.ok('person:'||(item->>'q')||'/'||coalesce(item->>'name',item->>'name_ar'),
   r.variant=item->>'variant' and abs(r.score-(item->>'score')::double precision)<1e-6 and r.missing=(item->>'missing')::integer and r.strong=(item->>'strong')::boolean
   and r.first_strong=(item->>'first_strong')::boolean and r.in_order=(item->>'in_order')::boolean and r.prefix=(item->>'prefix')::boolean
   and r.exact_full=(item->>'exact_full')::boolean and r.reason is not distinct from item->>'reason',jsonb_build_object('db',to_jsonb(r),'ts',item));
 end loop;

 -- 2. Probable duplicates: same name + gender + overlapping band (1,2); casting id (8,9); never "Different person" (7).
 perform pg_temp.ok('edges:name',exists(select 1 from eps.candidate_duplicate_edges where a='c1720000-0000-4000-8000-000000000001' and b='c1720000-0000-4000-8000-000000000002'));
 perform pg_temp.ok('edges:gender',not exists(select 1 from eps.candidate_duplicate_edges where a='c1720000-0000-4000-8000-000000000001' and b='c1720000-0000-4000-8000-000000000003'));
 perform pg_temp.ok('edges:casting-id',exists(select 1 from eps.candidate_duplicate_edges where a='c1720000-0000-4000-8000-000000000008' and b='c1720000-0000-4000-8000-000000000009'));
 perform pg_temp.ok('edges:keep-new',not exists(select 1 from eps.candidate_duplicate_edges where a in('c1720000-0000-4000-8000-000000000006','c1720000-0000-4000-8000-000000000007')));
 -- 2b. possible_duplicate and the duplicate list use the same groups.
 perform pg_temp.ok('dup:flag',eps.cast_duplicate_exists('c1720000-0000-4000-8000-000000000001',null,null));
 perform pg_temp.ok('dup:namesake-no-flag',not eps.cast_duplicate_exists('c1720000-0000-4000-8000-000000000003',null,null));
 perform pg_temp.ok('dup:kept-apart-no-flag',not eps.cast_duplicate_exists('c1720000-0000-4000-8000-000000000006',null,null));
 perform pg_temp.ok('dup:unique-no-flag',not eps.cast_duplicate_exists('c1720000-0000-4000-8000-000000000004',null,null));
 rows:=pg_temp.as_user('c1710000-0000-4000-8000-0000000000aa','select public.eps_find_candidate_duplicates(''c1720000-0000-4000-8000-000000000001'')');
 perform pg_temp.ok('dup:list-name',jsonb_array_length(rows)=1 and rows->0->>'candidate_id'='c1720000-0000-4000-8000-000000000002'
  and rows->0->'match_reasons'->>0 like 'Same name, gender and age band%',rows);
 rows:=pg_temp.as_user('c1710000-0000-4000-8000-0000000000aa','select public.eps_find_candidate_duplicates(''c1720000-0000-4000-8000-000000000008'')');
 perform pg_temp.ok('dup:list-casting-id',jsonb_array_length(rows)=1 and rows->0->>'candidate_id'='c1720000-0000-4000-8000-000000000009'
  and rows->0->'match_reasons'->>0 like 'Same supplied casting ID%',rows);
 rows:=pg_temp.as_user('c1710000-0000-4000-8000-0000000000aa','select public.eps_find_candidate_duplicates(''c1720000-0000-4000-8000-000000000003'')');
 perform pg_temp.ok('dup:list-namesake-empty',rows='[]'::jsonb,rows);

 -- 3. One row per person; a namesake of another gender stays its own row and keeps the result at "check".
 page:=pg_temp.search('{"q":"Zorvan Kelthis","limit":10}');rows:=page->'data';
 top:=rows->0;
 perform pg_temp.ok('group:one-row',(select count(*) from jsonb_array_elements(rows) x where x->>'id' in('c1720000-0000-4000-8000-000000000001','c1720000-0000-4000-8000-000000000002'))=1,rows);
 perform pg_temp.ok('group:other-profiles',jsonb_array_length(top->'other_profiles')=1 and top->'match'->>'duplicate_group' is not null,top);
 perform pg_temp.ok('group:namesake-row',exists(select 1 from jsonb_array_elements(rows) x where x->>'id'='c1720000-0000-4000-8000-000000000003'),rows);
 perform pg_temp.ok('confidence:namesake-check',top->'match'->>'confidence'='check',top->'match');
 perform pg_temp.ok('match:search_match',top->'search_match' is not null and top->'search_match'<>'null'::jsonb,top);
 perform pg_temp.ok('match:shape',(select array_agg(k order by k) from jsonb_object_keys(top->'match') k)=array['confidence','duplicate_group','reason','score','tier'],top->'match');

 -- 4. A unique full name is "matched"; a longer name that only starts the same is a row below it, not a blocker.
 page:=pg_temp.search('{"q":"Xandrel Fumio","limit":5}');top:=page->'data'->0;
 perform pg_temp.ok('confidence:unique',top->>'id'='c1720000-0000-4000-8000-000000000010' and top->'match'->>'confidence'='matched' and top->'match'->>'reason'='exact',top);
 page:=pg_temp.search('{"q":"Xandrel Fumyo","limit":5}');top:=page->'data'->0;
 perform pg_temp.ok('confidence:spelling',top->>'id'='c1720000-0000-4000-8000-000000000010' and top->'match'->>'reason'='spelling',top);
 page:=pg_temp.search('{"q":"Quillon Ardemis","limit":5}');top:=page->'data'->0;
 perform pg_temp.ok('order:exact-first',top->>'id'='c1720000-0000-4000-8000-000000000004' and (page->'data'->1->>'id')='c1720000-0000-4000-8000-000000000005',page->'data');
 page:=pg_temp.search('{"q":"Fumio Xandrel","limit":5}');top:=page->'data'->0;
 perform pg_temp.ok('confidence:reordered-check',top->>'id'='c1720000-0000-4000-8000-000000000010' and top->'match'->>'confidence'='check',top);
 page:=pg_temp.search('{"q":"Vlorpqueen Zzyx","limit":5}');
 perform pg_temp.ok('confidence:nobody',coalesce((page->'data'->0->'match'->>'confidence'),'not_found')='not_found',page->'data'->0);
 -- Duplicates linked by casting id answer as one row whichever profile's name was typed.
 page:=pg_temp.search('{"q":"Marilyn Okstave","limit":5}');top:=page->'data'->0;
 perform pg_temp.ok('group:casting-id',(select count(*) from jsonb_array_elements(page->'data') x where x->>'id' in('c1720000-0000-4000-8000-000000000008','c1720000-0000-4000-8000-000000000009'))=1
  and jsonb_array_length(top->'other_profiles')=1,page->'data');

 -- 5. Paging (one row a page): no repeats, everyone, best first; a v2 cursor (from before m77) still resumes.
 cursor:=null;
 loop
  page:=pg_temp.search(jsonb_build_object('q','zorvan','limit',1)||case when cursor is null then '{}'::jsonb else jsonb_build_object('cursor',cursor) end);
  listed:=listed||array(select (x->>'id')::uuid from jsonb_array_elements(page->'data') x);
  keys:=keys||coalesce((select jsonb_agg(jsonb_build_array((x->'match'->>'tier')::integer,-(x->'match'->>'score')::numeric)) from jsonb_array_elements(page->'data') x),'[]');
  cursor:=page#>>'{page,next_cursor}';
  exit when cursor is null or cardinality(listed)>50;
 end loop;
 perform pg_temp.ok('paging:no-repeats',cardinality(listed)=(select count(distinct x) from unnest(listed) x),to_jsonb(listed));
 perform pg_temp.ok('paging:both-people',cardinality(listed)>=2 and 'c1720000-0000-4000-8000-000000000003'=any(listed),to_jsonb(listed));
 perform pg_temp.ok('paging:best-first',(select bool_and(a.k<=b.k) from (select x k,n from jsonb_array_elements(keys) with ordinality t(x,n)) a
  join (select x k,n from jsonb_array_elements(keys) with ordinality t(x,n)) b on b.n=a.n+1),keys);
 v2:=eps.cast_cursor_encode((select created_at from eps.candidates where id=listed[1]),listed[1],
  encode(sha256(convert_to(('{"q":"zorvan","limit":1}'::jsonb-'cursor'-'limit')::text,'UTF8')),'hex'));
 page:=pg_temp.search(jsonb_build_object('q','zorvan','limit',1,'cursor',v2));
 perform pg_temp.ok('cursor:v2',page->'data'->0->>'id'=listed[2]::text,jsonb_build_object('got',page->'data'->0->>'id','expected',listed[2]));

 -- 6. The facet / hidden-count matcher returns the same people as the list.
 perform pg_temp.ok('matches=scored',(select array_agg(m order by m) from eps.cast_library_matches('{"q":"Zorvan Kelthis"}') m)
  =(select array_agg(s.id order by s.id) from eps.cast_library_scored('{"q":"Zorvan Kelthis"}') s));
 -- 7. Keys follow edits: a rename regroups through the projection trigger; "Different person" stays apart.
 update eps.candidates set facts=jsonb_set(facts,'{name}','"Zorvan Kelthis"') where id='c1720000-0000-4000-8000-000000000010';
 perform pg_temp.ok('trigger:rename-unlinked',not exists(select 1 from eps.candidate_duplicate_edges where a='c1720000-0000-4000-8000-000000000010'));
 update eps.candidates set facts=facts||'{"age_or_range":"Age 25-34"}' where id='c1720000-0000-4000-8000-000000000010';
 perform pg_temp.ok('trigger:rename-linked',exists(select 1 from eps.candidate_duplicate_edges where a='c1720000-0000-4000-8000-000000000010' and b='c1720000-0000-4000-8000-000000000001'));
 update eps.candidates set duplicate_resolution='keep_new' where id='c1720000-0000-4000-8000-000000000010';
 perform pg_temp.ok('trigger:keep-new',not exists(select 1 from eps.candidate_duplicate_edges where a='c1720000-0000-4000-8000-000000000010'));
 -- 8. Nothing new is open to app roles.
 perform pg_temp.ok('grants:tables',not has_table_privilege('authenticated','eps.candidate_duplicate_edges','select') and not has_table_privilege('authenticated','eps.name_search_vocab','select'));
 perform pg_temp.ok('grants:functions',not has_function_privilege('authenticated','eps.cast_library_scored(jsonb)','execute')
  and not has_function_privilege('anon','eps.name_match_word(text,text,text,text)','execute'));
 perform pg_temp.ok('budget',exists(select 1 from pg_proc where oid='public.eps_search_candidates(jsonb)'::regprocedure and 'statement_timeout=15s'=any(proconfig)));
end$test$;
select json_build_object('result','passed','checks',(select count(*) from c17_result))::text;
rollback;
