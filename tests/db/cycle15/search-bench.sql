-- Read-only timings on the throwaway container (7000 synthetic people). Warm runs: each query runs 3 times, last kept.
\pset pager off
\o /dev/null
select count(*) from eps.cast_library_ranked('{"q":"ahmed"}');
select count(*) from eps.cast_library_ranked('{}');
\o
\echo '=== 1 ranked q=ahmed (full plan)'
explain (analyze, buffers, verbose off) select * from eps.cast_library_ranked('{"q":"ahmed"}');
\echo '=== 2 ranked q=Mohamed Hassan'
explain (analyze, buffers, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{"q":"Mohamed Hassan"}');
explain (analyze, buffers, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{"q":"Mohamed Hassan"}');
\echo '=== 3 ranked q=zzqq (no match: tier-5 path for everyone)'
explain (analyze, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{"q":"zzqq"}');
explain (analyze, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{"q":"zzqq"}');
\echo '=== 4 ranked no q'
explain (analyze, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{}');
explain (analyze, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{}');
\echo '=== 5 role fit scan (gender female, age 25-35)'
explain (analyze, buffers, summary on) select count(*) from eps.candidate_fit_values v
 where eps.role_fit_quick(v.vals,'{"gender":["female"],"age":{"min":25,"max":35}}'::jsonb)
  and (eps.role_cast_fit(v.vals,'{"gender":["female"],"age":{"min":25,"max":35}}'::jsonb)->>'fits')::boolean;
explain (analyze, summary on, costs off, timing off) select count(*) from eps.candidate_fit_values v
 where eps.role_fit_quick(v.vals,'{"gender":["female"],"age":{"min":25,"max":35}}'::jsonb)
  and (eps.role_cast_fit(v.vals,'{"gender":["female"],"age":{"min":25,"max":35}}'::jsonb)->>'fits')::boolean;
\echo '=== 5b role fit scan with languages (value field)'
explain (analyze, summary on, costs off, timing off) select count(*) from eps.candidate_fit_values v
 where eps.role_fit_quick(v.vals,'{"gender":["female"],"age":{"min":25,"max":35},"languages":["Arabic"]}'::jsonb)
  and (eps.role_cast_fit(v.vals,'{"gender":["female"],"age":{"min":25,"max":35},"languages":["Arabic"]}'::jsonb)->>'fits')::boolean;
\echo '=== 6 hidden_count second pass: cast_library_matches(no q)'
explain (analyze, summary on, costs off, timing off) select count(*) from eps.cast_library_matches('{}');
\echo '=== 7 exact_age_only subquery'
explain (analyze, summary on, costs off, timing off) select count(*) from eps.candidate_fit_values v where eps.search_age_exact(v.vals) and eps.search_age_reliability(v.vals)->>'age_kind'='exact';
\echo '=== 8 full public.eps_search_candidates as an internal user'
begin;
select set_config('request.jwt.claims',json_build_object('sub','5eed0000-0000-4000-8000-000000000001','role','authenticated')::text,true);
select set_config('request.jwt.claim.sub','5eed0000-0000-4000-8000-000000000001',true);
\timing on
\o /dev/null
select public.eps_search_candidates('{"q":"ahmed","limit":25,"age_reliability":true}');
select public.eps_search_candidates('{"q":"ahmed","limit":25,"age_reliability":true}');
\o
\echo '--- q=ahmed limit 25 (warm)'
select jsonb_array_length(public.eps_search_candidates('{"q":"ahmed","limit":25,"age_reliability":true}')->'data');
\echo '--- no q limit 25 (warm)'
select jsonb_array_length(public.eps_search_candidates('{"limit":25,"age_reliability":true}')->'data');
select jsonb_array_length(public.eps_search_candidates('{"limit":25,"age_reliability":true}')->'data');
\echo '--- q=zzqq'
select jsonb_array_length(public.eps_search_candidates('{"q":"zzqq","limit":25}')->'data');
\echo '--- q=Mohamed Hassan limit 50'
select jsonb_array_length(public.eps_search_candidates('{"q":"Mohamed Hassan","limit":50}')->'data');
\echo '--- city+gender filters, no q'
select jsonb_array_length(public.eps_search_candidates('{"city":"cairo","stated_gender":"female","limit":25}')->'data');
\timing off
rollback;
