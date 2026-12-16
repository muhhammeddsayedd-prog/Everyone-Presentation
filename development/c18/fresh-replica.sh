#!/usr/bin/env bash
# c18: a fresh replica with the c17 migrations (development/c17/fresh-replica.sh) plus every later migration (c18 welcome m81, c19, c18 cast intake), in version order.
# Usage: [C17_IMAGE=eps-c17-base:m76] development/c18/fresh-replica.sh <container>   (run from the worktree root)
set -euo pipefail
name=${1:?container name}
development/c17/fresh-replica.sh "$name"
# The replica's storage.objects is a stub; hosted Supabase also has the metadata column (size, mimetype, eTag) that
# c18 upload speed reads, and grants the API roles table access (RLS decides).
docker exec -i "$name" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q <<'SQL'
alter table storage.objects add column if not exists metadata jsonb;
grant select,insert,update,delete on storage.objects to authenticated,anon;
SQL
for f in supabase/migrations/2026121[67]*.sql; do
  [ -e "$f" ] || continue
  start=$(date +%s)
  docker exec -i "$name" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 -q < "$f" >/dev/null
  echo "applied $(basename "$f") in $(( $(date +%s) - start ))s"
done
