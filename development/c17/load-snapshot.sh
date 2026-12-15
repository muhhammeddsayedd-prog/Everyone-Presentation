#!/usr/bin/env bash
# c17: load the git-ignored name-only snapshot (.local/c17-snapshot/people.json) into a throwaway local replica.
# Usage: development/c17/load-snapshot.sh <container-name>   (local docker only; never a cloud target)
set -euo pipefail
export MSYS_NO_PATHCONV=1
name="${1:?container name required}"
root="$(cygpath -m "$(cd "$(dirname "$0")/../.." && pwd)")"
docker cp "$root/.local/c17-snapshot/people.json" "$name:/tmp/c17-people.json"
docker cp "$root/development/c17/load-snapshot.sql" "$name:/tmp/c17-load.sql"
docker exec "$name" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q -f /tmp/c17-load.sql
docker exec "$name" rm -f /tmp/c17-people.json /tmp/c17-load.sql
