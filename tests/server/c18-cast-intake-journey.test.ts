import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError, checkCastFiles as runCheck, parseCastIntakeCheck, parseCastIntakeListing, type CastIntakePerson } from '@eps/domain';
import { intakeTicketDigest, newIntakeTicket, type IntakeTicket } from '@eps/central';
import type { JourneyContext, NextAction, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { bringInCast, castIntakeStatus, checkCastFiles, type IntakePorts, type IntakeTarget } from '../../apps/web/lib/journey/cast-intake.ts';
import { handleIntakeTicketRequest, isIntakeTicketRoute } from '../../apps/web/lib/intake-ticket-http.ts';
import { assertOperationInput } from './journey-contract.ts';

// c18 phase 4: Claude's local cast folders. Synthetic people only; the check is the shipped domain check over fake library ports.
const W = 'c18d0000-0000-4000-8000-00000000d001';
const K = 'c18d0000-0000-4000-8000-0000000000a1'; const S = 'c18d0000-0000-4000-8000-0000000000a2';
const O1 = 'c18d0000-0000-4000-8000-0000000000b1'; const O2 = 'c18d0000-0000-4000-8000-0000000000b2'; const NEW = 'c18d0000-0000-4000-8000-0000000000c1';
const hex = (c: string) => c.repeat(64);
const person = (id: string, name: string): CastIntakePerson => ({ candidate_id: id, name, name_ar: null, thumbnail_asset_id: null, tape_count: 1 });
const prepared = (c: string) => ({ size_bytes: 1000, sha256: hex(c), width: 600, height: 800, thumb_size_bytes: 100, thumb_sha256: hex('e'), thumb_width: 384, thumb_height: 512 });
const LISTING = parseCastIntakeListing({ version: 1, tool: 'cast-folder/1', files: [
  { path: 'Batch/Female/Rana Synthetic/IMG_0001.jpg', size: 900, sha256: hex('1'), perceptual_hash: '0f0f0f0f0f0f0f0f' },
  { path: 'Batch/Female/Rana Synthetic/IMG_0002.jpg', size: 901, sha256: hex('2'), perceptual_hash: 'f0f0f0f0f0f0f0f0' },
  { path: 'Batch/Male/Karim Synthetic.mp4', size: 40, sha256: hex('3'), duration_ms: 20_000 },
  { path: 'Batch/Male/Samir Synthetic.mp4', size: 41, sha256: hex('4') },
  { path: 'Batch/Male/Omar Ashraf Synthetic.mp4', size: 42, sha256: hex('5') },
], photos: { 'Batch/Female/Rana Synthetic/IMG_0001.jpg': prepared('6') } });

function fake(options: { incomplete?: Set<string> } = {}) {
  let ticket: IntakeTicket & { listing?: unknown; result?: unknown; targets?: unknown[] } | null = null;
  const log: string[] = []; const sessions: Record<string, unknown>[] = []; const photos: Record<string, unknown>[] = []; const starts: unknown[] = [];
  const intake: IntakePorts = {
    principalId: 'c18d0000-0000-4000-8000-0000000000ff',
    async createTicket(workspaceId) {
      ticket = { ticket_id: 'c18d0000-0000-4000-8000-0000000000e1', workspace_id: workspaceId, status: 'waiting', batch_id: null, files: 0, listed_at: null, expires_at: '2026-12-17T00:00:00Z', created_at: '2026-12-16T12:00:00Z' };
      return { ...ticket, ticket: newIntakeTicket().ticket };
    },
    async getTicket(id) { assert.equal(id, ticket!.ticket_id); return structuredClone(ticket!) as IntakeTicket; },
    async saveTicket(_id, input) { log.push(`save:${input.status}`); ticket = { ...ticket!, ...input } as typeof ticket; return ticket! as IntakeTicket; },
    async check(input) {
      log.push('check');
      return runCheck(parseCastIntakeCheck(input), {
        async searchNames(names) { return names.map(n => n.name === 'Karim Synthetic' ? { ref: n.ref, confidence: 'matched' as const, options: [person(K, 'Karim Synthetic')] }
          : n.name === 'Omar Ashraf Synthetic' ? { ref: n.ref, confidence: 'check' as const, options: [person(O1, 'Omar Ashraf Synthetic Attia'), person(O2, 'Omar Ashraf Synthetic Nour')] }
          : { ref: n.ref, confidence: 'not_found' as const, options: [] }); },
        async lookup(files) { return { hits: files.filter(f => f.sha256 === hex('4')).map(f => ({ ref: f.ref, how: 'sha256' as const, candidate_ids: [S] })), tapes: [] }; },
        async people(ids) { return ids.map(id => person(id, 'Samir Synthetic')); },
      });
    },
    async start(input) {
      log.push('start'); starts.push(structuredClone(input.people));
      return { batch_id: (input as { batch_id: string }).batch_id, people: (input.people as { ref: string; action: string; candidate_id?: string; has_tapes: boolean }[])
        .map(p => ({ ref: p.ref, candidate_id: p.action === 'existing' ? p.candidate_id! : NEW, created: p.action === 'new', project: p.has_tapes ? 'with_tape' as const : 'added' as const, error: null })) };
    },
    async reservePhoto(input) { photos.push(input); return { upload_id: `photo-${photos.length}`, status: 'open', original: { upload_url: 'https://storage.example/o' }, thumb: { upload_url: 'https://storage.example/t' }, upload_headers: { 'x-upsert': 'false' } }; },
    async completePhoto(id) { log.push(`photo-complete:${id}`); return { status: 'completed', photo_id: 'p' }; },
    async status(batchId) { return { batch_id: batchId, tapes: [{ filename: 'Karim Synthetic.mp4', status: 'completed', job_id: 'j1', job_status: 'succeeded', error_code: null, candidate_id: K },
      { filename: 'Omar Ashraf Synthetic.mp4', status: 'completed', job_id: 'j2', job_status: 'running', error_code: null, candidate_id: O1 }], photos: [{ source_key: 'x', status: 'completed', candidate_id: NEW }] }; },
  };
  const call: OperationCall = async (name, input = {}) => {
    assertOperationInput(name, input);
    if (name === 'create_upload_session') {
      sessions.push(input.body as Record<string, unknown>);
      return { data: { id: `upload-${sessions.length}`, asset_id: 'a', protocol: 'tus', status: 'open', upload_url: 'https://storage.example/tus', upload_headers: { 'x-signature': 's' }, upload_metadata: {}, chunk_size: 6291456 } } as never;
    }
    if (name === 'complete_upload') {
      if (options.incomplete?.has(String(input.upload_id))) throw new DomainError('UPLOAD_INCOMPLETE', 'The video transfer has not finished.', 409);
      return { data: { processing_job_id: `job-${input.upload_id}` } } as never;
    }
    throw new Error(`unexpected ${name}`);
  };
  const ctx: JourneyContext = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() }, appOrigin: 'https://studio.example', intake };
  return { ctx, log, sessions, photos, starts, list: () => ticket!, putListing: () => { ticket = { ...ticket!, status: 'listed', listing: LISTING, files: LISTING.files.length }; } };
}

test('Claude brings in a local folder: ticket, check, start (automatic, targets for the script), finish, status', async () => {
  const { ctx, log, sessions, photos, starts, list, putListing } = fake({ incomplete: new Set(['upload-2']) });
  const made = await bringInCast(ctx, W, { step: 'ticket' });
  assert.match(String(made.ticket), /^cit_[A-Za-z0-9_-]{43}$/u);
  assert.match(String(made.scan_command), /cast-folder\.mjs scan "<folder>" --server https:\/\/studio\.example --ticket cit_/u);
  const tid = String(made.ticket_id);

  assert.equal((await checkCastFiles(ctx, tid, {})).status, 'waiting', 'nothing handed over yet');
  putListing();
  const checked = await checkCastFiles(ctx, tid, {});
  assert.equal(checked.status, 'checked'); assert.deepEqual(log, ['check', 'save:checked']);
  assert.match(String(checked.summary), /^4 people in 5 files: 2 already in the library, 2 new \(1 of them may also be someone in the library: they are linked as probable duplicates\)\./u);
  const people = checked.people as Record<string, { ref: string; name: string; maybe_same?: { candidate_id: string }[] }[]>;
  assert.equal(people.check, undefined, 'nothing asks a person');
  const omarRow = people.new!.find(p => p.name === 'Omar Ashraf Synthetic')!;
  assert.deepEqual(omarRow.maybe_same!.map(o => o.candidate_id), [O1, O2]);
  await checkCastFiles(ctx, tid, {}); assert.equal(log.filter(l => l === 'check').length, 1, 'a checked ticket is not checked again');

  await assert.rejects(bringInCast(ctx, W, { step: 'start', ticket_id: tid, decisions: [] }), /automatically/u);
  const started = await bringInCast(ctx, W, { step: 'start', ticket_id: tid });
  assert.equal(started.status, 'ready_to_send');
  const omarStart = (starts[0] as { ref: string; action: string; maybe_same?: string[] }[]).find(p => p.ref === omarRow.ref)!;
  assert.deepEqual([omarStart.action, omarStart.maybe_same], ['new', [O1, O2]], 'unsure: a new person linked to the namesakes');
  assert.deepEqual(sessions.map(s => [s.candidate_id, s.filename]).sort(), [[K, 'Karim Synthetic.mp4'], [NEW, 'Omar Ashraf Synthetic.mp4']].sort(), 'Samir\'s tape is already there');
  assert.ok(sessions.every(s => s.batch_id === list().batch_id && s.purpose === 'candidate_video'));
  assert.deepEqual(photos.map(p => p.candidate_id), [NEW], 'only the prepared photo is reserved');
  assert.equal(photos[0]!.perceptual_hash, '0f0f0f0f0f0f0f0f', 'the photo keeps its fingerprint, so later checks find it');
  const targets = list().targets as IntakeTarget[];
  assert.equal(targets.find(t => t.path.endsWith('IMG_0002.jpg'))!.status, 'not_prepared');
  assert.equal(targets.find(t => t.path.endsWith('Karim Synthetic.mp4'))!.tus!.upload_url, 'https://storage.example/tus');

  // Same body again: nothing new to reserve (links are fresh), and start ran with the same batch.
  await bringInCast(ctx, W, { step: 'start', ticket_id: tid });
  assert.equal(sessions.length, 2);

  const finished = await bringInCast(ctx, W, { step: 'finish', ticket_id: tid });
  assert.equal(finished.status, 'finishing', 'one tape has not arrived yet');
  assert.match(String(finished.summary), /1 tape sent and queued for scanning, 1 photo added to profiles\. 1 file not sent yet/u);
  assert.equal((list().targets as IntakeTarget[]).find(t => t.upload_id === 'upload-2')!.status, 'not_sent');

  const status = await castIntakeStatus(ctx, String(list().batch_id));
  assert.match(String(status.summary), /^2 tapes: 1 scanned, 1 still processing\. 1 photo added\./u);
  await assert.rejects(castIntakeStatus(ctx, 'not-an-id'), /batch_id/u);
});

test('Claude brings a folder into the library only: workspace_id "library", no project anywhere', async () => {
  const { ctx, sessions, photos, starts, list, putListing } = fake();
  const made = await bringInCast(ctx, 'library', { step: 'ticket' });
  assert.equal(list().workspace_id, null, 'a library hand-over');
  const tid = String(made.ticket_id);
  putListing();
  const checked = await checkCastFiles(ctx, tid, {});
  assert.equal(checked.workspace_id, 'library');
  assert.deepEqual((checked.next_actions as NextAction[])[0]!.arguments, { workspace_id: 'library', body: { step: 'start', ticket_id: tid } });
  await assert.rejects(bringInCast(ctx, W, { step: 'start', ticket_id: tid }), /library hand-over/u);
  const started = await bringInCast(ctx, 'library', { step: 'start', ticket_id: tid });
  assert.equal(started.status, 'ready_to_send');
  assert.match(String(started.summary), /in the library \(no project\)/u);
  assert.equal(starts.length, 1);
  assert.ok(sessions.length > 0 && sessions.every(s => !('workspace_id' in s)), 'tapes go to the library: no workspace_id');
  assert.ok(photos.length > 0 && photos.every(p => !('workspace_id' in p)), 'photos too');
  assert.equal(((started.next_actions as NextAction[])[0]!.arguments as { workspace_id: string }).workspace_id, 'library');
});

test('the listing: only photos in files may be prepared, sizes and hex are checked, unknown keys refused', () => {
  const files = [{ path: 'B/P/IMG_1.jpg', size: 10 }, { path: 'B/P/tape.mp4', size: 10 }];
  assert.throws(() => parseCastIntakeListing({ files, photos: { 'B/P/tape.mp4': prepared('1') } }), /not a photo/u);
  assert.throws(() => parseCastIntakeListing({ files, photos: { 'B/P/IMG_1.jpg': { ...prepared('1'), width: 5000 } } }), /4096/u);
  assert.throws(() => parseCastIntakeListing({ files, photos: { 'B/P/IMG_1.jpg': { ...prepared('1'), extra: 1 } } }), /exactly/u);
  assert.throws(() => parseCastIntakeListing({ files, secret: 1 }), /Only version/u);
  assert.throws(() => parseCastIntakeListing({ version: 2, files }), /version/u);
  assert.equal(Object.keys(parseCastIntakeListing({ files, photos: { 'B\\P\\IMG_1.jpg': prepared('1') } }).photos)[0], 'B/P/IMG_1.jpg');
});

test('ticket route: header only, PUT listing / GET targets, digest of the ticket, no query', async () => {
  const { ticket } = newIntakeTicket();
  assert.equal(intakeTicketDigest(ticket).length, 64);
  assert.throws(() => intakeTicketDigest('cit_short'), /ticket/u);
  assert.ok(isIntakeTicketRoute(['cast-intake-tickets', 'listing']) && !isIntakeTicketRoute(['cast-intake-tickets', 'x', 'check']));
  const seen: unknown[] = [];
  const holder = async () => ({ putListing: async (t: unknown, raw: unknown) => { seen.push(t, raw); return { status: 'listed' } as never; }, getTargets: async () => ({ targets: [] }) as never });
  const at = (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) => new Request(`https://studio.example/api/v1/${path}`,
    { method, headers: { 'content-type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal((await handleIntakeTicketRequest(at('GET', 'cast-intake-tickets/targets'), ['cast-intake-tickets', 'targets'], holder, 'r')).status, 401);
  assert.equal((await handleIntakeTicketRequest(at('GET', 'cast-intake-tickets/targets?x=1', { 'x-eps-intake-ticket': ticket }), ['cast-intake-tickets', 'targets'], holder, 'r')).status, 400);
  assert.equal((await handleIntakeTicketRequest(at('GET', 'cast-intake-tickets/listing', { 'x-eps-intake-ticket': ticket }), ['cast-intake-tickets', 'listing'], holder, 'r')).status, 405);
  const put = await handleIntakeTicketRequest(at('PUT', 'cast-intake-tickets/listing', { 'x-eps-intake-ticket': ticket }, { files: [] }), ['cast-intake-tickets', 'listing'], holder, 'r');
  assert.equal(put.status, 200); assert.equal(put.headers.get('cache-control'), 'no-store'); assert.equal(seen[0], ticket);
  assert.equal((await handleIntakeTicketRequest(at('GET', 'cast-intake-tickets/targets', { 'x-eps-intake-ticket': ticket }), ['cast-intake-tickets', 'targets'], holder, 'r')).status, 200);
});
