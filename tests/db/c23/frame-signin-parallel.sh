#!/usr/bin/env bash
# c23: two windows (or a double poll) redeem the same ready hand-over at the same moment: exactly one gets it.
# Disposable replica only. Usage: tests/db/c23/frame-signin-parallel.sh <container>
set -euo pipefail
name=${1:?container name}
key=$(printf 'c%.0s' $(seq 1 64))
box="v1.k1.$(printf 'A%.0s' $(seq 1 16)).$(printf 'B%.0s' $(seq 1 30)).$(printf 'C%.0s' $(seq 1 22))"
psql_() { docker exec -i "$name" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -qtA "$@"; }
psql_ -c "delete from eps.frame_signin_handoffs where handoff_key='$key'" >/dev/null
psql_ -c "set role anon; select public.eps_frame_signin_start('$key','$box'); select public.eps_frame_signin_deposit('$key','$box',null);" >/dev/null
# A takes the row and holds its transaction open for 2 s; B asks meanwhile and must wait, then see it consumed.
psql_ -c "begin; set local role anon; select public.eps_frame_signin_redeem('$key')->>'state'; select pg_sleep(2); commit;" > /tmp/c23-a.out &
sleep 0.5
b=$(psql_ -c "set role anon; select public.eps_frame_signin_redeem('$key')->>'state';")
wait
a=$(grep -v '^$' /tmp/c23-a.out | head -1)
psql_ -c "delete from eps.frame_signin_handoffs where handoff_key='$key'" >/dev/null
echo "{\"first\":\"$a\",\"second\":\"$b\"}"
[ "$a" = ready ] && [ "$b" = consumed ]
