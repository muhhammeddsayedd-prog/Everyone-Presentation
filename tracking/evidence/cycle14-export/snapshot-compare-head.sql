-- cycle 14 export dry-run harness (rolled back). Replace ACTOR-UUID-HERE with an active, writable member of the Breadfast project; run from the main checkout with npx supabase@2.122.0 db query --linked --file <file>. Build the file as: <head> + supabase/migrations/20261207120000_m65_export_speed.sql + <tail> (the generate-timing tail uses the head line 'begin; set local lock_timeout=''3s''; set local statement_timeout=''60s'';').
begin; set local lock_timeout='3s'; set local statement_timeout='120s';
create temp table tm(step text, ms numeric, info text) on commit drop;
grant all on tm to public;
do $$declare d text;begin
 d:=replace(pg_get_functiondef('eps.review_snapshot_data(uuid,uuid,text)'::regprocedure),'FUNCTION eps.review_snapshot_data(','FUNCTION eps.m65_old_snapshot(');
 execute d; grant create on schema eps to eps_review_owner; execute 'alter function eps.m65_old_snapshot(uuid,uuid,text) owner to eps_review_owner'; revoke create on schema eps from eps_review_owner;
end$$;
