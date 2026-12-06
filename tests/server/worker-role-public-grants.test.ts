import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// The worker's login role (eps_specs_runtime) verifies at every claim that it can execute exactly its function allowlist
// (identitySql in packages/central/src/specs-runtime-gateway.ts). PUBLIC includes that role, so a function granted to PUBLIC,
// or created without revoking PUBLIC's default execute, stops every background job. That happened with m47/m47b/m48 on
// 2026-12-05 (fixed by m50). Migrations after m50 must grant helpers to the roles that need them, never to PUBLIC.
const dir = path.resolve(import.meta.dirname, '../../supabase/migrations');
const AFTER = '20261206130000';

test('no migration after m50 grants a function to PUBLIC', () => {
  const offenders = readdirSync(dir).filter(name => name.endsWith('.sql') && name.slice(0, 14) > AFTER)
    .filter(name => /grant\s+execute\s+on\s+function[\s\S]*?\bto\s+public\b/iu.test(readFileSync(path.join(dir, name), 'utf8').replace(/--[^\n]*/gu, '')));
  assert.deepEqual(offenders, []);
});

test('m50 restores the worker allowlist and checks it before committing', () => {
  const sql = readFileSync(path.join(dir, '20261206130000_m50_worker_role_function_isolation.sql'), 'utf8');
  for (const helper of ['viewer_is_internal()', 'external_candidate_linked(uuid)', 'external_media_linked(uuid)', 'client_project_member(uuid)', 'library_require_internal()', 'cycle12_client()'])
    assert.ok(sql.includes(`eps.${helper}`), helper);
  assert.match(sql, /revoke all on function %s from public/u);
  assert.match(sql, /not pg_catalog\.pg_has_role\('eps_specs_runtime', r\.oid, 'USAGE'\)/u);
  assert.match(sql, /M50_WORKER_ALLOWLIST_MISMATCH/u);
});
