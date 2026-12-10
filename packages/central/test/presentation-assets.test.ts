import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { DomainError, type MediaAsset } from '@eps/domain';
import { createBearerUserClient } from '../src/client.ts';
import { createCentralPresentations } from '../src/presentation.ts';
import { presentationFixture, presentationId, presentationVersionFixture } from '../../../tests/fixtures/presentation.ts';

const actor = { principal_id: presentationId(51) }; const origin = 'https://synthetic-version-assets.invalid';
const now = Date.parse('2026-10-29T22:00:00Z'); const jpeg = Buffer.from([255, 216, 255, 1, 2, 3]);
const pdf = Buffer.from('%PDF-1.7\nSynthetic bounded transport fixture\n%%EOF');
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const code = (name: string) => (error: unknown) => error instanceof DomainError && error.code === name;
async function fixture(options: { foreignSign?: boolean; corrupt?: boolean; storageDenied?: boolean } = {}) {
  const snapshot = presentationFixture(); snapshot.slides[1].frames[0].sha256 = hash(jpeg);
  const version = { ...presentationVersionFixture(snapshot), status: 'ready' as const, pdf_asset_id: presentationId(60), manifest_asset_id: presentationId(61), ready_at: new Date(now).toISOString() };
  const records = new Map<string, { asset: MediaAsset; bucket: string; object_key: string }>();
  for (const asset of snapshot.asset_inventory) records.set(asset.asset_id, { asset: { id: asset.asset_id, purpose: asset.asset_kind,
    filename: asset.asset_kind === 'candidate_frame' ? 'synthetic-frame.jpg' : 'synthetic-original.mp4', mime_type: asset.mime_type,
    size_bytes: asset.asset_kind === 'candidate_frame' ? jpeg.length : asset.byte_size, sha256: asset.asset_kind === 'candidate_frame' ? hash(jpeg) : asset.sha256,
    status: 'ready', duration_ms: asset.duration_ms, width: asset.width, height: asset.height, source_asset_id: asset.source_asset_id,
    source_timestamp_ms: asset.timestamp_ms, created_at: snapshot.created_at }, bucket: asset.bucket, object_key: asset.object_key });
  records.set(version.pdf_asset_id, { asset: { id: version.pdf_asset_id, purpose: 'presentation_pdf', filename: 'synthetic.pdf', mime_type: 'application/pdf',
    size_bytes: pdf.length, sha256: hash(pdf), status: 'ready', duration_ms: null, width: null, height: null, source_asset_id: null, source_timestamp_ms: null, created_at: snapshot.created_at },
    bucket: 'eps-presentations', object_key: `versions/${version.id}/${version.pdf_asset_id}.pdf` });
  const calls: { path: string; method: string; body: unknown }[] = []; let authorized = true;
  const client = createBearerUserClient({ url: origin, publishableKey: 'sb_publishable_synthetic', accessToken: 'synthetic-user-token' }, { fetch: async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input)); const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path: url.pathname, method: init?.method ?? 'GET', body });
    if (url.pathname === '/auth/v1/user') return Response.json({ id: actor.principal_id, role: 'authenticated', aud: 'authenticated', is_anonymous: false });
    if (url.pathname.endsWith('/eps_get_version')) return Response.json(version);
    if (url.pathname.endsWith('/eps_get_version_asset')) return authorized ? Response.json(records.get(body.p_asset_id)) : Response.json({ code: 'P0001', message: 'ACCESS_DENIED' }, { status: 400 });
    const item = [...records.values()].find(record => url.pathname.endsWith(`/${record.bucket}/${record.object_key}`));
    if (!item) return Response.json({ message: 'Unmatched synthetic route' }, { status: 500 });
    if (options.storageDenied) return Response.json({ statusCode: '403', message: 'Private denial' }, { status: 403 });
    if (url.pathname.includes('/object/info/')) return Response.json({ id: item.asset.id, name: item.object_key, bucket_id: item.bucket, version: 'synthetic', size: item.asset.size_bytes, content_type: item.asset.mime_type });
    if (url.pathname.includes('/object/sign/')) return Response.json({ signedURL: options.foreignSign ? 'https://foreign.invalid/object?token=synthetic' : `/object/sign/${item.bucket}/${item.object_key}?token=synthetic` });
    return new Response(options.corrupt ? new Uint8Array(item.asset.size_bytes) : item.asset.purpose === 'presentation_pdf' ? pdf : jpeg,
      { headers: { 'content-type': item.asset.mime_type } });
  } });
  return { api: await createCentralPresentations(client, { storageOrigin: origin, now: () => now }), version, snapshot, calls, revoke: () => { authorized = false; } };
}
test('fixed-version frame/PDF bytes are hash checked; playback signs only its retained original for90seconds', async () => {
  const h = await fixture(); const frame = h.snapshot.slides[1].frames[0].asset_id; const video = h.snapshot.slides[1].video_asset_id!;
  assert.deepEqual(await h.api.getVersionMediaContent(actor, h.version.id, frame), { bytes: jpeg, mimeType: 'image/jpeg' });
  const content = await h.api.getVersionPdfContent(actor, h.version.id); assert.deepEqual(content.bytes, pdf); assert.equal(content.mimeType, 'application/pdf');
  const playback = await h.api.playVersionMedia(actor, h.version.id, video); assert.equal(playback.source_version_id, h.version.id); assert.equal(Date.parse(playback.expires_at), now + 90000);
  const download = await h.api.downloadVersionPdf(actor, h.version.id); assert.equal(download.size_bytes, pdf.length); assert.equal(download.version_id, h.version.id);
  assert.equal(new URL(download.download_url).searchParams.get('download'), download.filename);
  const signed = h.calls.filter(call => call.path.includes('/object/sign/')); assert.equal(signed.length, 2); assert.ok(signed.every(call => (call.body as { expiresIn: number }).expiresIn === 90));
  const before = h.calls.length; await assert.rejects(h.api.playVersionMedia(actor, h.version.id, presentationId(999)), code('RESOURCE_NOT_FOUND'));
  assert.equal(h.calls.slice(before).some(call => call.path.includes('/storage/')), false);
});
test('revoked scope, foreign signed destinations and changed bytes never fall back to broader media access', async () => {
  const corrupt = await fixture({ corrupt: true }); await assert.rejects(corrupt.api.getVersionPdfContent(actor, corrupt.version.id), code('SOURCE_UNREADABLE'));
  const foreign = await fixture({ foreignSign: true }); await assert.rejects(foreign.api.downloadVersionPdf(actor, foreign.version.id), code('CENTRAL_RESPONSE_INVALID'));
  const denied = await fixture({ storageDenied: true }); await assert.rejects(denied.api.downloadVersionPdf(actor, denied.version.id), code('ACCESS_DENIED'));
  const revoked = await fixture(); revoked.revoke(); await assert.rejects(revoked.api.playVersionMedia(actor, revoked.version.id, revoked.snapshot.slides[1].video_asset_id!), code('ACCESS_DENIED'));
  assert.equal(revoked.calls.some(call => call.path.includes('/storage/')), false);
});
test('m65: an image or PDF read of a version already read in this request does not read the version again', async () => {
  const h = await fixture(); const frame = h.snapshot.slides[1].frames[0].asset_id;
  const version = await h.api.getVersion(actor, h.version.id); const before = h.calls.filter(call => call.path.endsWith('/eps_get_version')).length;
  assert.deepEqual(await h.api.getVersionMediaContent(actor, h.version.id, frame, version), { bytes: jpeg, mimeType: 'image/jpeg' });
  const download = await h.api.downloadVersionPdf(actor, h.version.id, version); assert.equal(download.version_id, h.version.id);
  assert.equal(h.calls.filter(call => call.path.endsWith('/eps_get_version')).length, before, 'no extra eps_get_version');
  // A different version id never borrows the known one.
  await h.api.getVersionMediaContent(actor, h.version.id, frame, { ...version, id: presentationId(99) });
  assert.equal(h.calls.filter(call => call.path.endsWith('/eps_get_version')).length, before + 1);
});
test('c15: an image read is one version-asset call and one Storage download (no separate info request), still hash checked', async () => {
  const h = await fixture(); const frame = h.snapshot.slides[1].frames[0].asset_id; const version = await h.api.getVersion(actor, h.version.id);
  const before = h.calls.length; await h.api.getVersionMediaContent(actor, h.version.id, frame, version);
  const storage = h.calls.slice(before).filter(call => call.path.includes('/storage/'));
  assert.equal(storage.length, 1); assert.equal(storage.some(call => call.path.includes('/object/info/')), false);
  const corrupt = await fixture({ corrupt: true }); await assert.rejects(corrupt.api.getVersionMediaContent(actor, corrupt.version.id, frame), code('SOURCE_UNREADABLE'));
  // The ready PDF link carries the PDF's hash for a direct, checked browser download.
  const download = await h.api.downloadVersionPdf(actor, h.version.id, version); assert.equal(download.sha256, hash(pdf));
});
test('c15 deck cache: private bucket path from the version and a keyed name only; any Storage problem answers null/false', async () => {
  const { exportCachePath, EXPORT_CACHE_BUCKET } = await import('../src/presentation.ts');
  const version = presentationId(70); const name = `pptx-c15-1-${'A'.repeat(43)}`;
  assert.equal(EXPORT_CACHE_BUCKET, 'eps-export-cache'); assert.equal(exportCachePath(version, name), `${version}/${name}.pptx`);
  for (const bad of ['../x', `pptx-${'A'.repeat(42)}`, 'UPPER-' + 'A'.repeat(43), `a/b-${'A'.repeat(43)}`]) assert.equal(exportCachePath(version, bad), null, bad);
  assert.equal(exportCachePath('not-a-uuid', name), null);
  const stored = new Map<string, Uint8Array>(); const seen: string[] = []; let down = false;
  const client = createBearerUserClient({ url: origin, publishableKey: 'sb_publishable_synthetic', accessToken: 'synthetic-user-token' }, { fetch: async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input)); seen.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: actor.principal_id, role: 'authenticated', aud: 'authenticated', is_anonymous: false });
    if (down) return Response.json({ statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' }, { status: 400 });
    const key = url.pathname.replace(/^\/storage\/v1\/object\/(?:authenticated\/)?/u, '');
    if ((init?.method ?? 'GET') === 'POST') {
      if (stored.has(key)) return Response.json({ statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }, { status: 409 });
      const body = init?.body; const bytes = body instanceof Uint8Array ? body : body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : new Uint8Array(await new Response(body as BodyInit).arrayBuffer());
      stored.set(key, bytes); return Response.json({ Key: key, Id: presentationId(71) });
    }
    const hit = stored.get(key); return hit ? new Response(Buffer.from(hit), { headers: { 'content-type': 'application/octet-stream' } }) : Response.json({ statusCode: '404', error: 'not_found', message: 'Object not found' }, { status: 400 });
  } });
  const api = await createCentralPresentations(client, { storageOrigin: origin, now: () => now });
  const deck = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4]);
  assert.equal(await api.readExportCache!(actor, version, name), null, 'nothing cached yet');
  assert.equal(await api.writeExportCache!(actor, version, name, deck), true);
  assert.ok(seen.some(line => line === `POST /storage/v1/object/eps-export-cache/${version}/${name}.pptx`), seen.join('\n'));
  assert.deepEqual(await api.readExportCache!(actor, version, name), deck);
  assert.equal(await api.writeExportCache!(actor, version, name, deck), false, 'never overwritten');
  stored.set(`eps-export-cache/${version}/${name}.pptx`, new Uint8Array([1, 2, 3, 4, 5, 6])); assert.equal(await api.readExportCache!(actor, version, name), null, 'not a zip: ignored');
  assert.equal(await api.readExportCache!(actor, version, '../escape'), null); assert.equal(await api.writeExportCache!(actor, version, '../escape', deck), false);
  down = true; assert.equal(await api.readExportCache!(actor, version, name), null); assert.equal(await api.writeExportCache!(actor, version, name, deck), false);
  await assert.rejects(api.readExportCache!({ principal_id: presentationId(99) }, version, name), code('ACCESS_DENIED'));
});
