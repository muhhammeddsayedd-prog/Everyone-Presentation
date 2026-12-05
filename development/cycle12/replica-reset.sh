#!/usr/bin/env bash
# Recreates a disposable local replica for cycle 12 (local docker only; never a cloud target).
# Usage: development/cycle12/replica-reset.sh <container-name> [last-migration-prefix]
#   Starts from image eps-c11-filters-base:m35 and applies every migration after m35, in timestamp order,
#   up to and including [last-migration-prefix] (default: all files in supabase/migrations).
set -euo pipefail
export MSYS_NO_PATHCONV=1
name="${1:?container name required}"
last="${2:-}"
root="$(cygpath -m "$(cd "$(dirname "$0")/../.." && pwd)")"
docker rm -f "$name" >/dev/null 2>&1 || true
docker run -d --name "$name" eps-c11-filters-base:m35 >/dev/null
for i in $(seq 1 60); do docker exec "$name" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 2
# The m35 base image carries an old GoTrue auth.users stub; add the columns current Supabase Auth has (m36 checks them).
docker exec "$name" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q -c "alter table auth.users add column if not exists email_confirmed_at timestamptz,add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz"
after=0
for file in $(ls "$root/supabase/migrations" | sort); do
  if [ "$after" = 0 ]; then case "$file" in *_m35_*) after=1;; esac; continue; fi
  docker cp "$root/supabase/migrations/$file" "$name:/tmp/migration.sql"
  docker exec "$name" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -1 -f /tmp/migration.sql >/dev/null
  echo "applied $file"
  if [ -n "$last" ] && [ "${file#"$last"}" != "$file" ]; then break; fi
done
echo "replica $name ready"
