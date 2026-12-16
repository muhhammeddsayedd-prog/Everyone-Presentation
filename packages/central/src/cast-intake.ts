// c18 Bring in cast: the writes after the check. startCastIntake creates the new people (linked to the profiles they may
// also be, as probable duplicates) and adds people
// without tapes to the project (existing operations, one idempotency key per step); photo uploads reserve, transfer
// (signed PUT straight to Storage) and complete a profile photo; castIntakeStatus lists a batch's uploads.
// Tapes keep the existing upload route (with candidate_id and batch_id).
import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CastIntakeInputError, DomainError, parseCastIntakeListing, parseCastIntakeStart, startCastIntake, type Actor, type CandidateFacts, type CastIntakeListing, type MutationContext,
} from '@eps/domain';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';
import { createCentralCandidates } from './candidates.ts';
import { createCentralProfile } from './profile.ts';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const HEX64 = /^[a-f0-9]{64}$/u;
const BUCKET = 'eps-candidate-photos';
const PHOTO_MAXIMUM = 5242880; const THUMB_MAXIMUM = 1048576;
/** c18 upload speed: photos per batch call, and how many of them the server handles at once. */
export const PHOTO_BATCH_MAXIMUM = 100; const BATCH_PARALLEL = 8;
export interface BatchError { code: string; message: string; status: number; retryable: boolean }

export interface PhotoUploadObject { asset_id: string; object_key: string; size_bytes: number; sha256: string; width: number; height: number }
export interface PhotoUploadSession {
  upload_id: string; candidate_id: string; workspace_id: string; batch_id: string | null; status: 'open' | 'completed' | 'cancelled' | 'expired';
  expires_at: string; photo_id: string | null; source_key: string;
  /** While open: where to PUT each JPEG (with upload_headers). */
  original: PhotoUploadObject & { upload_url: string | null }; thumb: PhotoUploadObject & { upload_url: string | null };
  upload_headers: Record<string, string>;
}
export interface CastIntakeStatus {
  batch_id: string;
  tapes: { upload_id: string; candidate_id: string | null; workspace_id: string; filename: string; status: string; job_id: string | null; job_status: string | null; job_stage: string | null; error_code: string | null }[];
  photos: { upload_id: string; candidate_id: string; workspace_id: string; source_key: string; status: string; photo_id: string | null }[];
}

const invalid = (): never => { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The cast intake response did not match its contract.', 503); };
const inputError = (message: string): never => { throw new DomainError('INVALID_REQUEST', message, 400); };
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(); return value as Record<string, unknown>; }
const positive = (value: unknown, maximum: number) => Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= maximum;

/** Width and height of a baseline or progressive JPEG (the first SOF marker), or null when the bytes are not a JPEG. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1]!;
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (length < 2) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const height = (bytes[i + 5]! << 8) | bytes[i + 6]!; const width = (bytes[i + 7]! << 8) | bytes[i + 8]!;
      return width && height ? { width, height } : null;
    }
    i += 2 + length;
  }
  return null;
}

// --- Folder hand-over tickets (Claude's cast-folder script) -----------------------------------------------------------
const TICKET = /^cit_[A-Za-z0-9_-]{43}$/u;
/** A new ticket (shown once) and the digest the database keeps. */
export function newIntakeTicket(): { ticket: string; digest: string } {
  const ticket = `cit_${randomBytes(32).toString('base64url')}`;
  return { ticket, digest: intakeTicketDigest(ticket) };
}
export function intakeTicketDigest(ticket: unknown): string {
  if (typeof ticket !== 'string' || !TICKET.test(ticket)) throw new DomainError('INVALID_REQUEST', 'Send the ticket Claude gave you (cit_…).', 400);
  return createHash('sha256').update(ticket).digest('hex');
}
export type IntakeTicketStatus = 'waiting' | 'listed' | 'checked' | 'started' | 'finished' | 'cancelled';
export interface IntakeTicket {
  /** null: a library hand-over (no project). */
  ticket_id: string; workspace_id: string | null; status: IntakeTicketStatus; batch_id: string | null; files: number;
  listed_at: string | null; expires_at: string; created_at: string;
  listing?: CastIntakeListing | null; result?: Record<string, unknown> | null; targets?: Record<string, unknown>[];
}
function ticketDto(value: unknown): IntakeTicket {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The cast intake response did not match its contract.', 503);
  const item = value as Record<string, unknown>;
  if (typeof item.ticket_id !== 'string' || !UUID.test(item.ticket_id) || !(item.workspace_id === null || typeof item.workspace_id === 'string' && UUID.test(item.workspace_id))
    || !['waiting', 'listed', 'checked', 'started', 'finished', 'cancelled'].includes(String(item.status)) || typeof item.expires_at !== 'string'
    || !(item.batch_id === null || typeof item.batch_id === 'string' && UUID.test(item.batch_id)) || !Number.isSafeInteger(item.files)
    || item.targets !== undefined && !Array.isArray(item.targets)) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The cast intake response did not match its contract.', 503);
  return structuredClone(item) as unknown as IntakeTicket;
}
async function ticketRpc(client: SupabaseClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  try { const result = await client.rpc(name, args); if (result.error) throw centralRpcError(result.error); return result.data as unknown; }
  catch (error) { if (error instanceof DomainError) throw error; throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Cast intake is temporarily unavailable.', 503, {}, true); }
}
/** What a ticket holder (the script, signed in or not) may do: hand over a listing and read the upload targets. */
export function createCentralIntakeTicketHolder(client: SupabaseClient) {
  return {
    async putListing(ticket: unknown, raw: unknown): Promise<IntakeTicket> {
      const digest = intakeTicketDigest(ticket);
      let listing: CastIntakeListing;
      try { listing = parseCastIntakeListing(raw); } catch (error) { if (error instanceof CastIntakeInputError) throw new DomainError('INVALID_REQUEST', error.message, 400); throw error; }
      return ticketDto(await ticketRpc(client, 'eps_put_cast_intake_listing', { p_token_digest: digest, p_listing: { version: 1, ...listing } }));
    },
    async getTargets(ticket: unknown): Promise<IntakeTicket & { targets: Record<string, unknown>[] }> {
      return ticketDto(await ticketRpc(client, 'eps_get_cast_intake_targets', { p_token_digest: intakeTicketDigest(ticket) })) as IntakeTicket & { targets: Record<string, unknown>[] };
    },
  };
}

/** A stable idempotency key per batch, row and step (the row's ref is a path, so it is hashed). */
export function castIntakeKey(batchId: string, ref: string, step: string): string {
  return `cast-intake:${step}:${createHash('sha256').update(`${batchId}\u0000${ref}`).digest('hex').slice(0, 40)}`;
}

export async function createCentralCastIntake(client: SupabaseClient, storageOrigin: string) {
  const identity = await verifyCentralUser(client);
  let origin: URL; try { origin = new URL(storageOrigin); } catch { throw new DomainError('CANDIDATE_STORAGE_CONFIGURATION_REQUIRED', 'Configure the private candidate storage origin.', 503); }
  const candidates = await createCentralCandidates(client);
  const profile = await createCentralProfile(client);
  function actor(value: Actor) { if (value?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The cast intake actor does not match this verified session.', 403); }
  function key(context: MutationContext | undefined): string {
    const value = context?.idempotencyKey;
    if (typeof value !== 'string' || value.trim().length < 16 || value.length > 200) inputError('Provide a stable Idempotency-Key (16-200 characters).');
    return value!;
  }
  async function rpc(name: string, args: Record<string, unknown>, context?: MutationContext) {
    try {
      let query = client.rpc(name, args);
      if (context?.requestId && /^[A-Za-z0-9._:-]{1,128}$/u.test(context.requestId)) query = query.setHeader('X-EPS-Request-ID', context.requestId);
      if (context?.clientType && ['browser', 'api', 'mcp'].includes(context.clientType)) query = query.setHeader('X-EPS-Client-Type', context.clientType);
      const result = await query; if (result.error) throw centralRpcError(result.error); return result.data as unknown;
    } catch (error) { if (error instanceof DomainError) throw error; throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Cast intake is temporarily unavailable.', 503, {}, true); }
  }
  function photoObject(value: unknown, maximum: number, side: number): PhotoUploadObject {
    const item = object(value);
    if (typeof item.asset_id !== 'string' || !UUID.test(item.asset_id) || typeof item.object_key !== 'string' || item.object_key !== `intake/${item.asset_id}.jpg`
      || !positive(item.size_bytes, maximum) || typeof item.sha256 !== 'string' || !HEX64.test(item.sha256) || !positive(item.width, side) || !positive(item.height, side)) invalid();
    return { asset_id: item.asset_id as string, object_key: item.object_key as string, size_bytes: item.size_bytes as number, sha256: item.sha256 as string, width: item.width as number, height: item.height as number };
  }
  async function signedPut(objectKey: string): Promise<string> {
    const { data, error } = await client.storage.from(BUCKET).setHeader('x-upsert', 'false').createSignedUploadUrl(objectKey, { upsert: false });
    if (error || !data) throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Photo storage is temporarily unavailable.', 503, {}, true);
    const target = new URL(data.signedUrl);
    const path = `/storage/v1/object/upload/sign/${BUCKET}/${objectKey.split('/').map(encodeURIComponent).join('/')}`;
    if (target.origin !== origin.origin || target.pathname !== path || target.username || target.password || target.hash
      || [...target.searchParams.keys()].some(name => name !== 'token') || target.searchParams.getAll('token').length !== 1 || data.path !== objectKey) invalid();
    return target.href;
  }
  async function session(value: unknown, sign: boolean): Promise<PhotoUploadSession> {
    const item = object(value);
    if (typeof item.upload_id !== 'string' || !UUID.test(item.upload_id) || typeof item.candidate_id !== 'string' || !UUID.test(item.candidate_id)
      || typeof item.workspace_id !== 'string' || !UUID.test(item.workspace_id) || !(item.batch_id === null || typeof item.batch_id === 'string' && UUID.test(item.batch_id))
      || !['open', 'completed', 'cancelled', 'expired'].includes(String(item.status)) || typeof item.expires_at !== 'string' || !(item.photo_id === null || typeof item.photo_id === 'string' && UUID.test(item.photo_id))
      || typeof item.source_key !== 'string' || item.bucket !== BUCKET || (item.status === 'completed') !== (item.photo_id !== null)) invalid();
    const original = photoObject(item.original, PHOTO_MAXIMUM, 4096); const thumb = photoObject(item.thumb, THUMB_MAXIMUM, 1024);
    const open = item.status === 'open' && sign;
    return {
      upload_id: item.upload_id as string, candidate_id: item.candidate_id as string, workspace_id: item.workspace_id as string, batch_id: item.batch_id as string | null,
      status: item.status as PhotoUploadSession['status'], expires_at: item.expires_at as string, photo_id: item.photo_id as string | null, source_key: item.source_key as string,
      original: { ...original, upload_url: open ? await signedPut(original.object_key) : null }, thumb: { ...thumb, upload_url: open ? await signedPut(thumb.object_key) : null },
      upload_headers: open ? { 'Content-Type': 'image/jpeg', 'x-upsert': 'false' } : {},
    };
  }
  /** c18 upload speed: one item of a batch call; a failure is reported per item and never stops the others. */
  async function each<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<({ ok: true; data: R } | { ok: false; error: BatchError })[]> {
    const out: ({ ok: true; data: R } | { ok: false; error: BatchError })[] = new Array(items.length); let next = 0;
    await Promise.all(Array.from({ length: Math.min(BATCH_PARALLEL, items.length) }, async () => {
      while (next < items.length) {
        const n = next++;
        try { out[n] = { ok: true, data: await work(items[n]!) }; }
        catch (error) {
          out[n] = { ok: false, error: error instanceof DomainError ? { code: error.code, message: error.message, status: error.status, retryable: error.retryable }
            : { code: 'DEPENDENCY_UNAVAILABLE', message: 'This photo could not be handled. Try again.', status: 503, retryable: true } };
        }
      }
    }));
    return out;
  }
  function batchItems(raw: unknown, maximum: number): Record<string, unknown>[] {
    const items = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { items?: unknown }).items : undefined;
    if (!Array.isArray(items) || items.length < 1 || items.length > maximum || Object.keys(raw as object).some(name => name !== 'items')
      || items.some(item => !item || typeof item !== 'object' || Array.isArray(item))) inputError(`Send {items: [...]} with 1-${maximum} items.`);
    return items as Record<string, unknown>[];
  }
  function itemKey(item: Record<string, unknown>): string {
    const value = item.idempotency_key;
    if (typeof value !== 'string' || value.trim().length < 16 || value.length > 200) inputError('Each item needs a stable idempotency_key (16-200 characters).');
    return value as string;
  }
  const withKey = (context: MutationContext | undefined, idempotencyKey: string): MutationContext => ({ ...(context ?? {}), idempotencyKey });
  async function reserveOne(input: unknown, context: MutationContext): Promise<PhotoUploadSession> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) inputError('Send the photo details.');
    return session(await rpc('eps_reserve_candidate_photo_upload', { p_input: input, p_idempotency_key: key(context) }, context), true);
  }
  /** Both JPEGs must be in Storage with the reserved size, type and checksum (the database reads Storage's own table). */
  async function completeOne(uploadId: string, context: MutationContext): Promise<PhotoUploadSession> {
    if (!UUID.test(uploadId)) inputError('Provide a photo upload id.'); const idempotencyKey = key(context);
    const current = await session(await rpc('eps_get_candidate_photo_upload', { p_upload_id: uploadId }), false);
    if (current.status === 'completed') return current;
    if (current.status !== 'open') throw new DomainError('UPLOAD_NOT_OPEN', 'This photo upload is closed. Reserve it again.', 409);
    return session(await rpc('eps_complete_candidate_photo_upload', { p_upload_id: uploadId, p_input: {
      sha256: current.original.sha256, thumb_sha256: current.thumb.sha256, size_bytes: current.original.size_bytes, thumb_size_bytes: current.thumb.size_bytes,
    }, p_idempotency_key: idempotencyKey }, context), false);
  }
  function statusDto(value: unknown, batchId: string): CastIntakeStatus {
    const item = object(value);
    if (item.batch_id !== batchId || !Array.isArray(item.tapes) || !Array.isArray(item.photos)) invalid();
    return structuredClone({ batch_id: batchId, tapes: item.tapes, photos: item.photos }) as CastIntakeStatus;
  }

  return {
    /** After the check: create the new people, add people without tapes to the project. Safe to repeat with the same batch_id. */
    async startCastIntake(acting: Actor, raw: unknown, context?: MutationContext) {
      actor(acting);
      let input; try { input = parseCastIntakeStart(raw); } catch (error) { if (error instanceof CastIntakeInputError) inputError(error.message); throw error; }
      const sub = (k: string): MutationContext => ({ idempotencyKey: k, ...(context?.requestId ? { requestId: context.requestId } : {}), ...(context?.clientType ? { clientType: context.clientType } : {}) });
      return startCastIntake(input!, {
        keyFor: castIntakeKey,
        createPerson: async (person, k) => {
          const facts: CandidateFacts = { name: person.name, casting_id: null, age_or_range: null, stated_gender: person.gender === 'female' ? 'Female' : person.gender === 'male' ? 'Male' : null,
            height_measurements: null, languages: [], accents: [], skills_experience: null, city: null, previous_projects_roles: null, classification: null };
          const made = await candidates.createCandidate(acting, { facts }, sub(k));
          return { candidate_id: made.id, row_version: made.row_version };
        },
        setProfile: async (candidateId, rowVersion, fields, k) => {
          await profile.updateCandidateProfile(acting, candidateId, { row_version: rowVersion,
            changes: Object.entries(fields).map(([field, value]) => ({ key: field, action: 'set', value })) }, sub(k));
        },
        addToProject: async (workspaceId, candidateId, k) => {
          const added = await candidates.addWorkspaceCandidate(acting, workspaceId, { candidate_id: candidateId }, sub(k));
          return { already_member: added.already_member };
        },
        linkMaybeSame: async (candidateId, otherIds, batchId) => {
          const value = object(await rpc('eps_cast_intake_link_maybe', { p_candidate_id: candidateId, p_other_ids: otherIds, p_batch_id: batchId }, context));
          if (!Number.isSafeInteger(value.linked) || (value.linked as number) < 0) invalid();
          return { linked: value.linked as number };
        },
      });
    },
    async reservePhotoUpload(acting: Actor, input: unknown, context?: MutationContext): Promise<PhotoUploadSession> {
      actor(acting); return reserveOne(input, withKey(context, key(context)));
    },
    /** c18 upload speed: up to 100 photos in one call ({items: [{idempotency_key, ...photo}]}); results in the same order. */
    async reservePhotoUploads(acting: Actor, raw: unknown, context?: MutationContext) {
      actor(acting); const items = batchItems(raw, PHOTO_BATCH_MAXIMUM); items.forEach(itemKey);
      return { data: await each(items, async item => { const { idempotency_key: k, ...input } = item; return reserveOne(input, withKey(context, k as string)); }) };
    },
    /** Up to 100 completions in one call ({items: [{upload_id, idempotency_key}]}). */
    async completePhotoUploads(acting: Actor, raw: unknown, context?: MutationContext) {
      actor(acting); const items = batchItems(raw, PHOTO_BATCH_MAXIMUM);
      for (const item of items) { itemKey(item); if (Object.keys(item).some(name => !['upload_id', 'idempotency_key'].includes(name)) || typeof item.upload_id !== 'string') inputError('Each item is {upload_id, idempotency_key}.'); }
      return { data: await each(items, item => completeOne(item.upload_id as string, withKey(context, item.idempotency_key as string))) };
    },
    /** Remove the caller's own expired or cancelled photo reservations and their stored files (as the caller). */
    async cleanPhotoLeftovers(acting: Actor): Promise<{ removed_files: number; forgotten: number }> {
      actor(acting);
      const list = await rpc('eps_list_cast_photo_leftovers', {});
      if (!Array.isArray(list)) invalid();
      const rows = (list as unknown[]).map(object).map(row => {
        if (typeof row.upload_id !== 'string' || !UUID.test(row.upload_id) || !Array.isArray(row.object_keys)
          || row.object_keys.some(k => typeof k !== 'string' || !/^intake\/[a-f0-9-]{36}\.jpg$/u.test(k))) invalid();
        return { id: row.upload_id as string, keys: row.object_keys as string[] };
      });
      if (!rows.length) return { removed_files: 0, forgotten: 0 };
      let removed;
      try { removed = await client.storage.from(BUCKET).remove(rows.flatMap(row => row.keys)); }
      catch { throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Photo storage is temporarily unavailable.', 503, {}, true); }
      if (removed.error) throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Photo storage is temporarily unavailable.', 503, {}, true);
      const value = object(await rpc('eps_forget_cast_photo_leftovers', { p_upload_ids: rows.map(row => row.id) }));
      if (!Number.isSafeInteger(value.forgotten)) invalid();
      return { removed_files: Array.isArray(removed.data) ? removed.data.length : 0, forgotten: value.forgotten as number };
    },
    /** The library photos (no fingerprint yet) of up to 200 people, for the browser to fingerprint from their thumbnails. */
    async photoFingerprintTargets(acting: Actor, raw: unknown): Promise<{ candidate_id: string; photo_id: string; asset_id: string; thumb_asset_id: string }[]> {
      actor(acting);
      const ids = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { candidate_ids?: unknown }).candidate_ids : undefined;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 200 || ids.some(id => typeof id !== 'string' || !UUID.test(id.toLowerCase()))) inputError('Send {candidate_ids: [...]} with 1-200 ids.');
      const value = await rpc('eps_cast_photo_fingerprint_targets', { p_candidate_ids: (ids as string[]).map(id => id.toLowerCase()) });
      if (!Array.isArray(value)) invalid();
      return (value as unknown[]).map(object).map(row => {
        if (![row.candidate_id, row.photo_id, row.asset_id, row.thumb_asset_id].every(id => typeof id === 'string' && UUID.test(id))) invalid();
        return { candidate_id: row.candidate_id as string, photo_id: row.photo_id as string, asset_id: row.asset_id as string, thumb_asset_id: row.thumb_asset_id as string };
      });
    },
    /** Store browser-made fingerprints (16 hex) for library photos that have none; existing ones are never changed. */
    async setPhotoFingerprints(acting: Actor, raw: unknown): Promise<{ updated: number }> {
      actor(acting);
      const items = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { items?: unknown }).items : undefined;
      if (!Array.isArray(items) || items.length < 1 || items.length > 500
        || items.some(item => !item || typeof item !== 'object' || Object.keys(item).some(name => !['asset_id', 'perceptual_hash'].includes(name))
          || typeof item.asset_id !== 'string' || !UUID.test(item.asset_id) || typeof item.perceptual_hash !== 'string' || !/^[a-f0-9]{16}$/u.test(item.perceptual_hash)))
        inputError('Send {items: [{asset_id, perceptual_hash (16 hex)}]} with 1-500 items.');
      const value = object(await rpc('eps_set_cast_photo_fingerprints', { p_items: items }));
      if (!Number.isSafeInteger(value.updated)) invalid();
      return { updated: value.updated as number };
    },
    async getPhotoUpload(acting: Actor, uploadId: string): Promise<PhotoUploadSession> {
      actor(acting); if (!UUID.test(uploadId)) inputError('Provide a photo upload id.');
      return session(await rpc('eps_get_candidate_photo_upload', { p_upload_id: uploadId }), true);
    },
    /** Both JPEGs must be in Storage, byte for byte as reserved; then the photo joins the profile. */
    async completePhotoUpload(acting: Actor, uploadId: string, context?: MutationContext): Promise<PhotoUploadSession> {
      actor(acting); return completeOne(uploadId, withKey(context, key(context)));
    },
    async cancelPhotoUpload(acting: Actor, uploadId: string, context?: MutationContext): Promise<{ success: true; affected_ids: string[] }> {
      actor(acting); if (!UUID.test(uploadId)) inputError('Provide a photo upload id.');
      const value = object(await rpc('eps_cancel_candidate_photo_upload', { p_upload_id: uploadId, p_idempotency_key: key(context) }, context));
      if (value.success !== true || !Array.isArray(value.affected_ids) || !value.affected_ids.includes(uploadId)) invalid();
      return { success: true, affected_ids: value.affected_ids as string[] };
    },
    /** A folder hand-over for Claude's script: the ticket is returned once; only its digest is stored. */
    /** workspaceId null: a library hand-over (no project; the files go to the library's own storage). */
    async createIntakeTicket(acting: Actor, workspaceId: string | null): Promise<IntakeTicket & { ticket: string }> {
      actor(acting); if (workspaceId !== null && !UUID.test(workspaceId)) inputError('Provide the project workspace id, or none for the library.');
      const { ticket, digest } = newIntakeTicket();
      return { ...ticketDto(await rpc('eps_create_cast_intake_ticket', { p_workspace_id: workspaceId, p_token_digest: digest })), ticket };
    },
    async getIntakeTicket(acting: Actor, ticketId: string): Promise<IntakeTicket> {
      actor(acting); if (!UUID.test(ticketId)) inputError('Provide the ticket id.');
      return ticketDto(await rpc('eps_get_cast_intake_ticket', { p_ticket_id: ticketId }));
    },
    async saveIntakeTicket(acting: Actor, ticketId: string, input: { status: Exclude<IntakeTicketStatus, 'waiting' | 'listed'>; result?: unknown; batch_id?: string; targets?: unknown[] }): Promise<IntakeTicket> {
      actor(acting); if (!UUID.test(ticketId)) inputError('Provide the ticket id.');
      return ticketDto(await rpc('eps_save_cast_intake_ticket', { p_ticket_id: ticketId, p_input: input }));
    },
    async castIntakeStatus(acting: Actor, batchId: string): Promise<CastIntakeStatus> {
      actor(acting); if (!UUID.test(batchId)) inputError('Provide the batch id.');
      return statusDto(await rpc('eps_cast_intake_status', { p_batch_id: batchId }), batchId);
    },
  };
}
export type CentralCastIntake = Awaited<ReturnType<typeof createCentralCastIntake>>;
