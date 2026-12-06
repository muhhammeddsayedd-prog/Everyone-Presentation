import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// m62 (2026-12-06): a cast rescan of ~380 people queued ahead of a cast breakdown, and the strictly oldest-first claim
// kept the breakdown waiting for hours ("The reading service is busy"). The newest definition of eps.claim_job_outbox
// must offer bulk media scans only after every other ready dispatch, and keep oldest-first inside each group.
const dir = path.resolve(import.meta.dirname, '../../supabase/migrations');
const BULK = ['candidate_scan', 'frame_extract', 'candidate_appearance', 'portrait_framing'];

function latestClaimDefinition() {
  const files = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
  for (const name of files.reverse()) {
    const sql = readFileSync(path.join(dir, name), 'utf8').replace(/\r/gu, '');
    const start = sql.search(/create (or replace )?function eps\.claim_job_outbox\(/u);
    if (start >= 0) return { name, body: sql.slice(start, sql.indexOf('\n$$;', start)) };
  }
  throw new Error('eps.claim_job_outbox is not defined');
}

test('the claim offers interactive jobs before bulk media scans', () => {
  const { name, body } = latestClaimDefinition();
  assert.ok(name >= '20261206231000', `latest definition is ${name}`);
  const order = /order by (j\.kind in\(([^)]*)\)),o\.available_at,o\.id limit/u.exec(body);
  assert.ok(order, 'claim order must put the bulk-kind test first, then available_at, id');
  assert.deepEqual(order[2].split(',').map(kind => kind.replace(/'/gu, '').trim()).sort(), [...BULK].sort());
});

test('m62 is pinned to the live body and keeps owner and grants', () => {
  const sql = readFileSync(path.join(dir, '20261206231000_m62_interactive_jobs_first.sql'), 'utf8');
  assert.match(sql, /M62_TARGET_CHANGED/u);
  assert.match(sql, /M62_ACL_CHANGED/u);
  assert.match(sql, /for update skip locked/u);
  assert.doesNotMatch(sql.replace(/--[^\n]*/gu, ''), /\bto\s+public\b/iu);
});
