#!/usr/bin/env bash
# c17: a fresh replica container from the name-only snapshot image, with the c17 migrations applied in order.
# Usage: [C17_IMAGE=eps-c17-base:m76] development/c17/fresh-replica.sh <container> [--no-trgm]   (run from the worktree root;
# the default image holds the name-only snapshot, eps-c17-base:m76 is the same database without any people)
set -euo pipefail
name=${1:?container name}; skip_trgm=${2:-}
docker rm -f "$name" >/dev/null 2>&1 || true
MSYS_NO_PATHCONV=1 docker run -d --name "$name" -e POSTGRES_PASSWORD=c17-local-only "${C17_IMAGE:-eps-c17-snapshot:m76}" postgres -D /etc/postgresql >/dev/null
for i in $(seq 1 60); do docker exec "$name" pg_isready -U postgres -h localhost >/dev/null 2>&1 && break; sleep 1; done
for f in supabase/migrations/2026121510*.sql supabase/migrations/2026121511*.sql supabase/migrations/2026121512*.sql supabase/migrations/2026121513*.sql supabase/migrations/2026121514*.sql supabase/migrations/2026121515*.sql; do
  [ -e "$f" ] || continue
  if [ "$skip_trgm" = "--no-trgm" ] && [[ "$f" == *m77a_pg_trgm* ]]; then echo "skip $f"; continue; fi
  start=$(date +%s)
  docker exec -i "$name" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 -q < "$f" >/dev/null
  echo "applied $(basename "$f") in $(( $(date +%s) - start ))s"
done
