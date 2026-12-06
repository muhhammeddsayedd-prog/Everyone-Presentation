import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { DomainError, parseUserProfilePatch, userProfileDto, type Actor } from '@eps/domain';
import { createFixtureUserProfile, fetchGooglePicture, processProfilePhoto } from '../../apps/web/lib/user-profile';
import { handleUserProfileRequest, isUserProfileRoute } from '../../apps/web/lib/user-profile-http';
import { implementedMcpTools, invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

// Synthetic users only. The profile is the signed-in user's own record (m51).
const actor: Actor = { principal_id: 'c1300000-0000-4000-8000-0000000000a1' };
const other: Actor = { principal_id: 'c1300000-0000-4000-8000-0000000000a2' };
const now = new Date('2026-12-06T12:00:00Z');
const seed = () => ({ name: 'Synthetic Producer', email: 'producer@example.test', provider: 'google', picture: 'https://lh3.googleusercontent.com/a/synthetic-picture=s96-c', last_sign_in_at: '2026-12-06T09:00:00.000Z' });
const key = (n: number) => `synthetic-profile-key-${String(n).padStart(4, '0')}`;
const png = (width = 40, height = 30) => sharp({ create: { width, height, channels: 3, background: '#00cd6d' } }).png().toBuffer();

async function store(t: test.TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'eps-user-profile-')); t.after(() => rm(dir, { recursive: true, force: true }));
  return createFixtureUserProfile(dir, seed, () => now);
}

test('a fresh profile reads as the Google sign-in details until the first save', async t => {
  const profiles = await store(t);
  const fresh = await profiles.getUserProfile(actor);
  assert.equal(fresh.is_prefilled, true); assert.equal(fresh.row_version, 0);
  assert.equal(fresh.display_name, 'Synthetic Producer'); assert.equal(fresh.full_name, 'Synthetic Producer');
  assert.equal(fresh.email, 'producer@example.test'); assert.equal(fresh.has_photo, false);
  // Saving one field keeps the prefilled names.
  const saved = await profiles.updateUserProfile(actor, { row_version: 0, job_title: 'Casting producer' }, { idempotencyKey: key(1) });
  assert.equal(saved.row_version, 1); assert.equal(saved.is_prefilled, false);
  assert.equal(saved.display_name, 'Synthetic Producer'); assert.equal(saved.job_title, 'Casting producer');
  // Another user's record is separate.
  assert.equal((await profiles.getUserProfile(other)).row_version, 0);
});

test('profile edits trim, clear, check limits, refuse stale versions and replay by key', async t => {
  const profiles = await store(t);
  const first = await profiles.updateUserProfile(actor, { row_version: 0, display_name: '  Sam  ', phone: '+20 100 000 0000', bio: 'Line one\nLine two' }, { idempotencyKey: key(2) });
  assert.equal(first.display_name, 'Sam'); assert.equal(first.bio, 'Line one\nLine two');
  // The same key and input replays the saved answer; different input with the key is refused.
  assert.deepEqual(await profiles.updateUserProfile(actor, { row_version: 0, display_name: '  Sam  ', phone: '+20 100 000 0000', bio: 'Line one\nLine two' }, { idempotencyKey: key(2) }), first);
  await assert.rejects(profiles.updateUserProfile(actor, { row_version: 0, display_name: 'Other' }, { idempotencyKey: key(2) }), (error: DomainError) => error.code === 'IDEMPOTENCY_KEY_REUSED');
  await assert.rejects(profiles.updateUserProfile(actor, { row_version: 0, location: 'Cairo' }, { idempotencyKey: key(3) }), (error: DomainError) => error.code === 'STALE_RESOURCE_VERSION' && error.status === 409);
  const cleared = await profiles.updateUserProfile(actor, { row_version: 1, phone: '   ', location: null }, { idempotencyKey: key(4) });
  assert.equal(cleared.phone, null); assert.equal(cleared.location, null);
  assert.throws(() => parseUserProfilePatch({ row_version: 1, phone: 'call me' }), (error: DomainError) => error.code === 'INVALID_REQUEST');
  assert.throws(() => parseUserProfilePatch({ row_version: 1, display_name: 'x'.repeat(81) }), (error: DomainError) => error.code === 'INVALID_REQUEST');
  assert.throws(() => parseUserProfilePatch({ row_version: 1, display_name: 'Tab\there' }), (error: DomainError) => error.code === 'INVALID_REQUEST');
  assert.throws(() => parseUserProfilePatch({ row_version: 1, role: 'admin' }), (error: DomainError) => error.code === 'INVALID_REQUEST');
  assert.throws(() => parseUserProfilePatch({ row_version: 1 }), (error: DomainError) => error.code === 'INVALID_REQUEST');
  await assert.rejects(profiles.updateUserProfile(actor, { row_version: 2, job_title: 'Producer' }), (error: DomainError) => error.code === 'IDEMPOTENCY_KEY_REQUIRED');
});

test('a picked image becomes a square metadata-free WebP; anything else is refused', async () => {
  const photo = await processProfilePhoto(await png(800, 400));
  const meta = await sharp(photo).metadata();
  assert.equal(meta.format, 'webp'); assert.equal(meta.width, 512); assert.equal(meta.height, 512);
  assert.equal(meta.exif, undefined);
  await assert.rejects(processProfilePhoto(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), (error: DomainError) => error.code === 'VALIDATION_FAILED');
  await assert.rejects(processProfilePhoto(new Uint8Array([1, 2, 3, 4])), (error: DomainError) => error.code === 'VALIDATION_FAILED');
});

test('the Google picture is fetched only from googleusercontent.com and is re-encoded', async () => {
  let calls = 0;
  const image = await png();
  const fetcher = (async () => { calls += 1; return new Response(image, { headers: { 'content-type': 'image/png' } }); }) as typeof fetch;
  assert.equal(await fetchGooglePicture('https://evil.example.test/a.png', fetcher), null);
  assert.equal(calls, 0);
  const bytes = await fetchGooglePicture('https://lh3.googleusercontent.com/a/synthetic-fetch=s96-c', fetcher);
  assert.equal((await sharp(bytes!).metadata()).format, 'webp');
  const failing = (async () => new Response('nope', { status: 404 })) as unknown as typeof fetch;
  assert.equal(await fetchGooglePicture('https://lh3.googleusercontent.com/a/synthetic-missing=s96-c', failing), null);
});

test('HTTP: read, edit, upload and stream the photo, then remove it and fall back to the Google picture', async t => {
  const profiles = await store(t);
  const context = { requestId: 'synthetic-profile-http', clientType: 'browser' as const };
  const call = (method: string, url: string, body?: unknown, idempotencyKey?: string) => handleUserProfileRequest(
    new Request(`http://127.0.0.1/api/v1${url}`, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
    url.split('?')[0].split('/').filter(Boolean), actor, profiles, { ...context, idempotencyKey }, async () => Uint8Array.from(await processProfilePhoto(await png(), 256)));
  assert.ok(isUserProfileRoute(['me', 'profile'])); assert.ok(isUserProfileRoute(['me', 'profile', 'photo'])); assert.ok(!isUserProfileRoute(['me', 'profile', 'other']));
  const read = await call('GET', '/me/profile');
  assert.equal(read.status, 200); assert.equal((await read.json()).data.row_version, 0);
  // With no photo of their own, the photo address serves the (re-encoded) Google picture.
  const google = await call('GET', '/me/profile/photo?v=google');
  assert.equal(google.status, 200); assert.equal(google.headers.get('content-type'), 'image/webp');
  const upload = await call('PUT', '/me/profile/photo', { row_version: 0, image_base64: (await png(600, 900)).toString('base64') }, key(10));
  assert.equal(upload.status, 200);
  const uploaded = userProfileDto((await upload.json()).data);
  assert.equal(uploaded.has_photo, true); assert.equal(uploaded.row_version, 1); assert.equal(uploaded.photo_updated_at, now.toISOString());
  const stream = await call('GET', `/me/profile/photo?v=${encodeURIComponent(uploaded.photo_updated_at!)}`);
  assert.equal(stream.status, 200); assert.equal((await sharp(Buffer.from(await stream.arrayBuffer())).metadata()).width, 512);
  assert.equal((await call('GET', '/me/profile/photo?other=1')).status, 400);
  const bad = await call('PUT', '/me/profile/photo', { row_version: 1, image_base64: Buffer.from('not an image').toString('base64') }, key(11));
  assert.equal(bad.status, 400); assert.equal((await bad.json()).error.code, 'VALIDATION_FAILED');
  const removed = await call('PATCH', '/me/profile', { row_version: 1, remove_photo: true }, key(12));
  assert.equal(removed.status, 200); assert.equal((await removed.json()).data.has_photo, false);
  assert.equal((await call('DELETE', '/me/profile')).status, 405);
});

test('MCP: get_my_profile, update_my_profile and set_my_profile_photo use the same operations', async t => {
  const names = implementedMcpTools().map(tool => tool.name);
  for (const name of ['get_my_profile', 'update_my_profile', 'set_my_profile_photo']) assert.ok(names.includes(name), name);
  const services = { studio: syntheticMcpStudio(actor.principal_id), userProfile: await store(t) } as unknown as McpServices;
  const read = await invokeMcpTool('get_my_profile', {}, actor, services);
  assert.equal(read.isError, undefined, JSON.stringify(read.structuredContent));
  assert.equal((read.structuredContent as { data: { is_prefilled: boolean } }).data.is_prefilled, true);
  const update = await invokeMcpTool('update_my_profile', { body: { row_version: 0, department: 'Casting' }, idempotency_key: key(20) }, actor, services);
  assert.equal(update.isError, undefined, JSON.stringify(update.structuredContent));
  assert.equal((update.structuredContent as { data: { department: string } }).data.department, 'Casting');
  const photo = await invokeMcpTool('set_my_profile_photo', { body: { row_version: 1, image_base64: (await png()).toString('base64') }, idempotency_key: key(21) }, actor, services);
  assert.equal(photo.isError, undefined, JSON.stringify(photo.structuredContent));
  assert.equal((photo.structuredContent as { data: { has_photo: boolean; row_version: number } }).data.row_version, 2);
  const missing = await invokeMcpTool('get_my_profile', {}, actor, { studio: services.studio } as unknown as McpServices);
  assert.equal(missing.isError, true);
});
