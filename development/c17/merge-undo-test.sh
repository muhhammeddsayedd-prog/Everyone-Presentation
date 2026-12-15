#!/usr/bin/env bash
# c17 Part D: prove a merge batch and its undo on a disposable local replica (never a cloud target).
# Usage: development/c17/merge-undo-test.sh <container> [batch]   (run from the worktree root after
#        `node tools/c17-merge-batches.mjs plan`; the container is built by development/c17/fresh-replica.sh and is changed)
# Steps: synthetic staff user + project with three of the batch's people cast in slots; fingerprint every row a link can
# change; apply the batch; undo it; the fingerprint must match the first one (row_version/updated_at aside); re-apply works.
set -euo pipefail
name=${1:?container}; batch=${2:-1}
dir=tmp/cast-cleanup/merge/replica-test; mkdir -p "$dir"
b=$(printf '%02d' "$batch")
actor=c17e0000-0000-4000-8000-0000000000a1
psql_admin() { docker exec -i -u postgres "$name" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q -At "$@"; }
psql_owner() { docker exec -i "$name" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -At "$@"; }
pairs=$(node -e "const b=require('./tmp/cast-cleanup/merge/batches.json').find(x=>x.batch===$batch);process.stdout.write(JSON.stringify(b.pairs.map(p=>({s:p.source,t:p.target}))))")

# 1. Synthetic staff user and one project: pair 1 source + target both picked (the source sits in slot A, the target in
#    slot B), pair 2 source alone in slot C, so the link has to re-key, archive and merge project picks.
psql_admin <<SQL
begin;
set local session_replication_role=replica;
insert into auth.users(id,instance_id,aud,role,email) values('$actor','00000000-0000-0000-0000-000000000000','authenticated','authenticated','c17-merge-staff@example.invalid') on conflict do nothing;
insert into public.app_capability_grants(principal_id,capability) select '$actor',c from unnest(array['projects.read','workspaces.read','workspaces.write','cast.read','cast.write','cast.review']) c on conflict do nothing;
insert into public.projects(id,name) values('c17e0000-0000-4000-8000-00000000c001','C17 merge test project') on conflict do nothing;
insert into public.project_memberships(project_id,principal_id,can_write) values('c17e0000-0000-4000-8000-00000000c001','$actor',true) on conflict do nothing;
set local session_replication_role=origin;
insert into eps.workspaces(id,project_id,draft_revision) values('c17e0000-0000-4000-8000-00000000d001','c17e0000-0000-4000-8000-00000000c001',1) on conflict do nothing;
insert into eps.roles(id,workspace_id,name,requirements,sort_order) values('c17e0000-0000-4000-8000-0000000e0101','c17e0000-0000-4000-8000-00000000d001','Lead','{}',0) on conflict do nothing;
insert into eps.slots(id,workspace_id,role_id,ordinal,label,sort_order) select ('c17e0000-0000-4000-8000-0000000e020'||n)::uuid,'c17e0000-0000-4000-8000-00000000d001','c17e0000-0000-4000-8000-0000000e0101',n,'Slot '||n,n
 from generate_series(1,3) n on conflict do nothing;
with p as (select value v,ordinality n from jsonb_array_elements('$pairs'::jsonb) with ordinality)
insert into eps.workspace_candidates(id,workspace_id,candidate_id) values
 ('c17e0000-0000-4000-8000-0000000f0001','c17e0000-0000-4000-8000-00000000d001',((select v from p where n=1)->>'s')::uuid),
 ('c17e0000-0000-4000-8000-0000000f0002','c17e0000-0000-4000-8000-00000000d001',((select v from p where n=1)->>'t')::uuid),
 ('c17e0000-0000-4000-8000-0000000f0003','c17e0000-0000-4000-8000-00000000d001',((select v from p where n=2)->>'s')::uuid) on conflict do nothing;
insert into eps.assignments(id,workspace_id,slot_id,workspace_candidate_id,position,shortlist_included,sort_order) values
 ('c17e0000-0000-4000-8000-0000000a0001','c17e0000-0000-4000-8000-00000000d001','c17e0000-0000-4000-8000-0000000e0201','c17e0000-0000-4000-8000-0000000f0001','main',true,0),
 ('c17e0000-0000-4000-8000-0000000a0002','c17e0000-0000-4000-8000-00000000d001','c17e0000-0000-4000-8000-0000000e0201','c17e0000-0000-4000-8000-0000000f0002','option',false,1),
 ('c17e0000-0000-4000-8000-0000000a0003','c17e0000-0000-4000-8000-00000000d001','c17e0000-0000-4000-8000-0000000e0203','c17e0000-0000-4000-8000-0000000f0003','backup',true,0) on conflict do nothing;
commit;
SQL

# Fingerprint: every state row of the batch's people and their projects, without row_version/updated_at.
fingerprint() {
  psql_admin <<SQL
with ids as (select array_agg(distinct x)::uuid[] v from (select (p->>'s')::uuid x from jsonb_array_elements('$pairs'::jsonb) p union select (p->>'t')::uuid from jsonb_array_elements('$pairs'::jsonb) p) s),
spaces as (select coalesce(array_agg(distinct workspace_id),'{}') v from eps.workspace_candidates, ids where candidate_id=any(ids.v)),
rows as (
 select 'candidates' t,to_jsonb(x)-'row_version'-'updated_at' r from eps.candidates x,ids where id=any(ids.v)
 union all select 'candidate_media',to_jsonb(x)-'row_version'-'updated_at' from eps.candidate_media x,ids where candidate_id=any(ids.v)
 union all select 'candidate_photos',to_jsonb(x)-'row_version'-'updated_at' from eps.candidate_photos x,ids where candidate_id=any(ids.v)
 union all select 'candidate_attributes',to_jsonb(x)-'row_version'-'updated_at' from eps.candidate_attributes x,ids where candidate_id=any(ids.v)
 union all select 'candidate_profile_values',to_jsonb(x)-'row_version'-'updated_at' from eps.candidate_profile_values x,ids where candidate_id=any(ids.v)
 union all select 'candidate_support',to_jsonb(x)-'row_version'-'updated_at' from eps.candidate_support x,ids where candidate_id=any(ids.v)
 union all select 'candidate_observation_media',to_jsonb(x)-'row_version'-'updated_at' from eps.candidate_observation_media x,ids where candidate_id=any(ids.v)
 union all select 'workspace_candidates',to_jsonb(x)-'row_version'-'updated_at' from eps.workspace_candidates x,ids where candidate_id=any(ids.v)
 union all select 'assignments',to_jsonb(x)-'row_version'-'updated_at' from eps.assignments x,spaces where workspace_id=any(spaces.v)
 union all select 'name_keys',to_jsonb(x)-'updated_at' from eps.candidate_name_keys x,ids where candidate_id=any(ids.v)
 union all select 'duplicate_edges',to_jsonb(x) from eps.candidate_duplicate_edges x,ids where x.a=any(ids.v) or x.b=any(ids.v))
select t,count(*),md5(string_agg(r::text,'|' order by r::text)) from rows group by t order by t;
SQL
}
fingerprint > "$dir/fp-before-$b.txt"

# 2. Apply.
node tools/c17-merge-batches.mjs apply --batch "$batch" --actor "$actor" --run "test$(date +%s)" >/dev/null
start=$(date +%s%N)
psql_owner < "tmp/cast-cleanup/merge/apply-$b.sql" > "$dir/result-$b.json"
echo "apply batch $b: $(( ($(date +%s%N)-start)/1000000 )) ms; $(node -e "const r=require('./$dir/result-$b.json');console.log(JSON.stringify({merged:r.merged.length,skipped:r.skipped}))")"
fingerprint > "$dir/fp-merged-$b.txt"
psql_admin -c "select 'project after merge: active picks='||count(*) filter(where archived_at is null)||', archived='||count(*) filter(where archived_at is not null) from eps.workspace_candidates where workspace_id='c17e0000-0000-4000-8000-00000000d001'"

# 3. Undo, then compare.
node tools/c17-merge-batches.mjs undo --result "$dir/result-$b.json" >/dev/null
start=$(date +%s%N)
psql_owner < "tmp/cast-cleanup/merge/undo-$b.sql"
echo "undo batch $b: $(( ($(date +%s%N)-start)/1000000 )) ms"
fingerprint > "$dir/fp-undone-$b.txt"
if diff "$dir/fp-before-$b.txt" "$dir/fp-undone-$b.txt"; then echo "UNDO_RESTORED_EVERYTHING"; else echo "UNDO_DIFFERS"; exit 1; fi

# 4. Re-apply after undo (new run id) links the same pairs again.
node tools/c17-merge-batches.mjs apply --batch "$batch" --actor "$actor" --run "again$(date +%s)" >/dev/null
psql_owner < "tmp/cast-cleanup/merge/apply-$b.sql" > "$dir/result-again-$b.json"
node -e "const r=require('./$dir/result-again-$b.json');console.log('re-apply merged='+r.merged.length+' skipped='+r.skipped.length)"
