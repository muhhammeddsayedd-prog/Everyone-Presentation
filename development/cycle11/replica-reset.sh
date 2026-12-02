#!/usr/bin/env bash
# Recreates the disposable m35 replica clone and applies m38 (local docker only; never a cloud target).
set -euo pipefail
export MSYS_NO_PATHCONV=1
root="$(cygpath -m "$(cd "$(dirname "$0")/../.." && pwd)")"
docker rm -f eps-c11-filters-replica >/dev/null 2>&1 || true
docker run -d --name eps-c11-filters-replica eps-c11-filters-base:m35 >/dev/null
for i in $(seq 1 30); do docker exec eps-c11-filters-replica pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 2
docker cp "$root/supabase/migrations/20261202120000_m38_role_cast_filters.sql" eps-c11-filters-replica:/tmp/m38.sql
docker exec eps-c11-filters-replica psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -1 -f /tmp/m38.sql
echo "replica ready with m38"
# m39 presentation lanes (Shortlist ⊇ Selection ⊇ Final).
docker cp "$root/supabase/migrations/20261203120000_m39_presentation_lanes.sql" eps-c11-filters-replica:/tmp/m39.sql
docker exec eps-c11-filters-replica psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -1 -f /tmp/m39.sql
echo "replica ready with m39"
