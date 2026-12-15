"""c17: m78's public.eps_search_candidates is m77's with one change: the page rows are built for the whole page at once
(eps.cast_library_dtos) instead of one eps.cast_library_dto call per row. This copies the m77 body into m78 between
the generated markers and applies that change, so the two never drift. Run from the worktree root after editing m77:
    python development/c17/build-m78-search.py
then refresh m78's md5 pin of the m77 body (the guard prints the expected value when it differs)."""
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
M77 = ROOT / 'supabase/migrations/20261215110000_m77_cast_search_score.sql'
M78 = ROOT / 'supabase/migrations/20261215120000_m78_cast_library_speed.sql'
BEGIN = '-- @generated-begin: m77 eps_search_candidates with page rows from eps.cast_library_dtos (development/c17/build-m78-search.py)\n'
END = '-- @generated-end\n'

m77 = M77.read_text(encoding='utf-8')
start = m77.index('create or replace function public.eps_search_candidates(')
stop = m77.index('end $$;\n', start) + len('end $$;\n')
body = m77[start:stop]

OLD_ACTIVE = """ active as (select eps.candidate_scans_active(array(select page.rep_id from page)) ids)
 select array_agg(eps.cast_library_dto(page.rep_id,
     coalesce(eps.cast_search_match(c.facts,base),case when has_q then eps.cast_search_match(c.facts,base-'q') end),ws,page.rep_id=any(active.ids))
"""
NEW_ACTIVE = """ active as (select eps.candidate_scans_active(array(select page.rep_id from page)) ids),
 -- m78: the card fields for the whole page in one statement (same values as eps.cast_library_dto per row).
 page_rows as (select d.id,d.dto from active cross join lateral eps.cast_library_dtos(array(select page.rep_id from page),ws,active.ids) d)
 select array_agg(page_rows.dto||jsonb_build_object('search_match',
     coalesce(eps.cast_search_match(c.facts,base),case when has_q then eps.cast_search_match(c.facts,base-'q') end))
"""
OLD_FROM = " from page join eps.candidates c on c.id=page.rep_id cross join active cross join top_ok;\n"
NEW_FROM = " from page join eps.candidates c on c.id=page.rep_id join page_rows on page_rows.id=page.rep_id cross join top_ok;\n"
for old, new in ((OLD_ACTIVE, NEW_ACTIVE), (OLD_FROM, NEW_FROM)):
    if body.count(old) != 1:
        sys.exit(f'm77 body changed: cannot find {old[:60]!r}')
    body = body.replace(old, new)

m78 = M78.read_text(encoding='utf-8')
i = m78.index(BEGIN) + len(BEGIN)
j = m78.index(END, i)
M78.write_text(m78[:i] + body + m78[j:], encoding='utf-8', newline='\n')
print('m78 search body regenerated')
