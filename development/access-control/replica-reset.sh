#!/usr/bin/env bash
# Recreates a disposable local replica for package G (access control). Local docker only; never a cloud target.
# Usage: development/access-control/replica-reset.sh <container-name> [last-migration-prefix]
#   Starts from image eps-c11-hidden-base:m48 and applies every migration after m48, in timestamp order,
#   up to and including [last-migration-prefix] (default: all files in supabase/migrations).
set -euo pipefail
export MSYS_NO_PATHCONV=1
name="${1:?container name required}"
last="${2:-}"
root="$(cygpath -m "$(cd "$(dirname "$0")/../.." && pwd)")"
docker rm -f "$name" >/dev/null 2>&1 || true
docker run -d --name "$name" eps-c11-hidden-base:m48 >/dev/null
for i in $(seq 1 60); do docker exec "$name" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 2
after=0
for file in $(ls "$root/supabase/migrations" | sort); do
  if [ "$after" = 0 ]; then case "$file" in *_m48_*) after=1;; esac; continue; fi
  # m63 requires exactly one frame extraction config row; live has it, the m48 base image does not.
  case "$file" in *_m63_*) docker exec "$name" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -c \
    "insert into eps.frame_extraction_config(id) select true where not exists(select 1 from eps.frame_extraction_config)";; esac
  docker cp "$root/supabase/migrations/$file" "$name:/tmp/migration.sql"
  docker exec "$name" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -1 -f /tmp/migration.sql >/dev/null
  echo "applied $file"
  if [ -n "$last" ] && [ "${file#"$last"}" != "$file" ]; then break; fi
done
echo "replica $name ready"
