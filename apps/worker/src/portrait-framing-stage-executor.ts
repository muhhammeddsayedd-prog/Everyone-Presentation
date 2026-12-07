import { randomUUID } from 'node:crypto';
import type { JobEvent, JobEventReceipt, JsonObject, StageLease } from '@eps/jobs';
import { ReadError, readImage, type AppearanceFilesPort } from './appearance-stage-executor.ts';
import { CandidateCallbackError, deliverCandidateCallback } from './candidate-callback.ts';
import { SUBJECT_DETECTOR, type SubjectMediaResult } from './portrait-subject.ts';
import { runOwnedNativeMedia } from './video-container.ts';
import { NativeSandboxError } from './native-sandbox.ts';
import { VideoPreparationError } from './video-types.ts';

/** portrait_framing / detect_subjects: read the frozen portrait images through one-minute read grants, find the face in
 * each with the pinned native detector (no network, no AI provider), and post the validated geometry through the
 * existing job-event path. The database validates the result again and stores it once per image and detector. */
export interface FramingStageScope { job_id: string; attempt_id: string; lease_token: string }
export interface FramingStageGateway { getInput(scope: FramingStageScope, signal: AbortSignal): Promise<unknown>; recordEvent(event: JobEvent, signal: AbortSignal): Promise<JobEventReceipt> }
export interface FramingNativeImage { media_ref: string; asset_id: string; sha256: string; width: number; height: number; bytes: Uint8Array }
export interface FramingStageOptions {
  files: AppearanceFilesPort; imageId: string; signal?: AbortSignal; heartbeatMs?: number; gatewayTimeoutMs?: number;
  /** Offline seams only. */ fetch?: typeof fetch; detect?: (images: FramingNativeImage[], options: { imageId: string; signal: AbortSignal }) => Promise<unknown>;
}
export class FramingExecutionError extends Error {
  constructor(readonly code: 'INVALID_STAGE_SCOPE' | 'STAGE_INPUT_INVALID' | 'CALLBACK_UNCONFIRMED' | 'LEASE_STALE' | 'PROCESSING_CANCELLED') { super('Face detection could not be confirmed. Durable state determines recovery.'); this.name = 'FramingExecutionError'; }
}
class NativeResultError extends Error { constructor(readonly code: string) { super('The native detector result was rejected.'); this.name = 'NativeResultError'; } }
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: unknown, keys: readonly string[]): value is Record<string, unknown> => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const integer = (value: unknown, low: number, high: number) => Number.isSafeInteger(value) && Number(value) >= low && Number(value) <= high;
function fail(code: FramingExecutionError['code']): never { throw new FramingExecutionError(code); }
const INPUT_KEYS = ['schema_version', 'workspace_id', 'configuration', 'media', 'job_id', 'attempt_id', 'stage', 'input_hash'];
const MEDIA_KEYS = ['media_ref', 'asset_id', 'source_kind', 'mime_type', 'size_bytes', 'sha256', 'width', 'height'];
export interface FramingMedia { media_ref: string; asset_id: string; size_bytes: number; sha256: string; width: number; height: number }
export function parseFramingStageInput(value: unknown, lease: StageLease): { native_image_id: string; media: FramingMedia[] } {
  if (!exact(value, INPUT_KEYS) || value.schema_version !== '1.0' || value.job_id !== lease.job_id || value.attempt_id !== lease.attempt_id || value.stage !== 'detect_subjects'
    || value.input_hash !== lease.input.input_hash || typeof value.workspace_id !== 'string' || !UUID.test(value.workspace_id)
    || !exact(value.configuration, ['detector_version', 'native_image_id']) || value.configuration.detector_version !== SUBJECT_DETECTOR.version
    || typeof value.configuration.native_image_id !== 'string' || !/^sha256:[a-f0-9]{64}$/u.test(value.configuration.native_image_id)
    || !Array.isArray(value.media) || !value.media.length || value.media.length > 12) fail('STAGE_INPUT_INVALID');
  const media = (value.media as unknown[]).map((entry, index) => {
    if (!exact(entry, MEDIA_KEYS) || entry.media_ref !== `m${index + 1}` || typeof entry.asset_id !== 'string' || !UUID.test(entry.asset_id) || !['photo', 'frame'].includes(String(entry.source_kind))
      || entry.mime_type !== 'image/jpeg' || !integer(entry.size_bytes, 1, 5 * 1024 * 1024) || typeof entry.sha256 !== 'string' || !HASH.test(entry.sha256)
      || !integer(entry.width, 1, 4096) || !integer(entry.height, 1, 4096)) fail('STAGE_INPUT_INVALID');
    return { media_ref: entry.media_ref as string, asset_id: entry.asset_id as string, size_bytes: Number(entry.size_bytes), sha256: entry.sha256 as string, width: Number(entry.width), height: Number(entry.height) };
  });
  if (new Set(media.map(item => item.asset_id)).size !== media.length) fail('STAGE_INPUT_INVALID');
  return { native_image_id: value.configuration.native_image_id as string, media };
}
/** The native envelope, checked against the frozen media list before anything is posted. */
export function parseNativeSubjects(value: unknown, media: FramingMedia[]): SubjectMediaResult[] {
  if (!object(value)) throw new NativeResultError('SUBJECT_PROCESS_FAILED');
  if (value.ok === false) throw new NativeResultError(typeof value.code === 'string' && /^SUBJECT_[A-Z_]{1,60}$/u.test(value.code) ? value.code : 'SUBJECT_PROCESS_FAILED');
  const result = value.result;
  if (value.ok !== true || !exact(result, ['detector_version', 'model_sha256', 'media']) || result.detector_version !== SUBJECT_DETECTOR.version || result.model_sha256 !== SUBJECT_DETECTOR.model_sha256
    || !Array.isArray(result.media) || result.media.length !== media.length) throw new NativeResultError('SUBJECT_RESULT_REJECTED');
  return (result.media as unknown[]).map((entry, index) => {
    const ok = exact(entry, ['media_ref', 'asset_id', 'status', 'face', 'eyes', 'score', 'faces']) && entry.media_ref === media[index].media_ref && entry.asset_id === media[index].asset_id
      && (entry.status === 'none' ? entry.face === null && entry.eyes === null && entry.score === null && entry.faces === 0
        : entry.status === 'found' && Array.isArray(entry.face) && entry.face.length === 4 && entry.face.every(v => integer(v, 0, 1000)) && Number(entry.face[2]) > 0 && Number(entry.face[3]) > 0
          && integer(entry.score, 0, 1000) && integer(entry.faces, 1, 50)
          && (entry.eyes === null || Array.isArray(entry.eyes) && entry.eyes.length === 2 && entry.eyes.every(point => Array.isArray(point) && point.length === 2 && point.every(v => integer(v, 0, 1000)))));
    if (!ok) throw new NativeResultError('SUBJECT_RESULT_REJECTED');
    return entry as unknown as SubjectMediaResult;
  });
}
async function nativeDetect(images: FramingNativeImage[], options: { imageId: string; signal: AbortSignal }): Promise<unknown> {
  const payload = JSON.stringify({ images: images.map(image => ({ media_ref: image.media_ref, asset_id: image.asset_id, sha256: image.sha256, width: image.width, height: image.height, bytes: Buffer.from(image.bytes).toString('base64') })) });
  const text = await runOwnedNativeMedia(payload, { imageId: options.imageId, signal: options.signal, operation: 'portrait_subject' });
  try { return JSON.parse(text); } catch { throw new NativeResultError('SUBJECT_RESULT_REJECTED'); }
}
/** Every failure the worker can see gets its own job code and a plain-words reason (details.reason) plus the native
 * code it came from (details.reason_code, kept across retries by m60). Only temporary conditions are retryable:
 * a busy detector slot, a timeout, or a storage/provider dependency that was briefly unavailable. Codes, never
 * picture bytes, paths or provider diagnostics, are recorded. eps.record_framing_job_event (m63) admits exactly these. */
export type FramingFailureCode = 'DEPENDENCY_UNAVAILABLE' | 'DETECTOR_BUSY' | 'DETECTOR_TIMEOUT' | 'DETECTOR_IMAGE_MISMATCH' | 'DETECTOR_MODEL_INVALID'
  | 'DETECTOR_UNAVAILABLE' | 'DETECTOR_ISOLATION_FAILED' | 'DETECTOR_OUTPUT_INVALID' | 'DETECTOR_CONFIGURATION_INVALID' | 'DETECTOR_CLEANUP_UNCONFIRMED'
  | 'DETECTOR_INPUT_INVALID' | 'DETECTOR_RUN_FAILED' | 'SOURCE_UNREADABLE' | 'RESULT_INVALID' | 'PROCESSING_FAILED';
export const FRAMING_RETRYABLE_CODES: ReadonlySet<FramingFailureCode> = new Set(['DEPENDENCY_UNAVAILABLE', 'DETECTOR_BUSY', 'DETECTOR_TIMEOUT']);
const FAILURES: Record<FramingFailureCode, string> = {
  DEPENDENCY_UNAVAILABLE: 'A stored picture or the processing service was briefly unavailable; face detection will try again shortly.',
  DETECTOR_BUSY: 'Both face-detector slots on the worker were busy; face detection will try again shortly.',
  DETECTOR_TIMEOUT: 'The face detector ran out of time on this batch; face detection will try again shortly.',
  DETECTOR_IMAGE_MISMATCH: 'The worker runs a different face-detector release than the one this request was queued for. Ask for framing again to queue it on the current release.',
  DETECTOR_MODEL_INVALID: 'The face-detector model on the worker failed its integrity check. The worker needs to be released again.',
  DETECTOR_UNAVAILABLE: 'The face detector could not start on the worker. The worker needs to be released again.',
  DETECTOR_ISOLATION_FAILED: 'The isolated machine that runs the face detector could not be prepared.',
  DETECTOR_OUTPUT_INVALID: 'The face detector returned an unreadable answer.',
  DETECTOR_CONFIGURATION_INVALID: 'The worker is not configured to run the face detector.',
  DETECTOR_CLEANUP_UNCONFIRMED: 'The face detector machine could not be confirmed as cleaned up; the worker paused new detection for safety.',
  DETECTOR_INPUT_INVALID: 'The pictures in this batch are larger or more numerous than the face detector accepts.',
  DETECTOR_RUN_FAILED: 'The face detector stopped before it finished this batch.',
  SOURCE_UNREADABLE: 'A picture could not be decoded for face detection. Replace the picture or choose another frame.',
  RESULT_INVALID: 'The face detector answer did not match the pictures it was given, so it was not saved.',
  PROCESSING_FAILED: 'Face detection stopped for an unexpected reason.',
};
const NATIVE_SANDBOX_CODES: Record<string, FramingFailureCode> = {
  NATIVE_BUSY: 'DETECTOR_BUSY', NATIVE_TIMEOUT: 'DETECTOR_TIMEOUT', NATIVE_ISOLATION_UNAVAILABLE: 'DETECTOR_ISOLATION_FAILED', NATIVE_OUTPUT_INVALID: 'DETECTOR_OUTPUT_INVALID',
  NATIVE_CONFIGURATION_INVALID: 'DETECTOR_CONFIGURATION_INVALID', NATIVE_OWNERSHIP_INVALID: 'DETECTOR_CLEANUP_UNCONFIRMED', NATIVE_CLEANUP_UNCONFIRMED: 'DETECTOR_CLEANUP_UNCONFIRMED',
  NATIVE_INPUT_INVALID: 'DETECTOR_INPUT_INVALID', NATIVE_EXECUTION_UNCONFIRMED: 'DETECTOR_RUN_FAILED', NATIVE_ABORTED: 'DETECTOR_RUN_FAILED',
};
const LOCAL_CONTAINER_CODES: Record<string, FramingFailureCode> = {
  VIDEO_PREPARATION_BUSY: 'DETECTOR_BUSY', VIDEO_PROCESS_TIMEOUT: 'DETECTOR_TIMEOUT', VIDEO_CONTAINER_UNAVAILABLE: 'DEPENDENCY_UNAVAILABLE',
  VIDEO_CONTAINER_CONFIGURATION_INVALID: 'DETECTOR_IMAGE_MISMATCH', VIDEO_CONTAINER_IMAGE_INVALID: 'DETECTOR_IMAGE_MISMATCH', VIDEO_LIMIT_EXCEEDED: 'DETECTOR_INPUT_INVALID',
};
const SUBJECT_CODES: Record<string, FramingFailureCode> = {
  SUBJECT_IMAGE_UNREADABLE: 'SOURCE_UNREADABLE', SUBJECT_MODEL_INVALID: 'DETECTOR_MODEL_INVALID', SUBJECT_MODEL_OUTPUT_INVALID: 'DETECTOR_MODEL_INVALID',
  SUBJECT_DETECTOR_UNAVAILABLE: 'DETECTOR_UNAVAILABLE', SUBJECT_INPUT_INVALID: 'DETECTOR_INPUT_INVALID', SUBJECT_LIMIT_EXCEEDED: 'DETECTOR_INPUT_INVALID',
  SUBJECT_IMAGE_SIZE_INVALID: 'SOURCE_UNREADABLE', SUBJECT_RASTER_INVALID: 'SOURCE_UNREADABLE',
  SUBJECT_RESULT_REJECTED: 'RESULT_INVALID', SUBJECT_PROCESS_FAILED: 'DETECTOR_RUN_FAILED',
};
export function framingFailure(error: unknown): { code: FramingFailureCode; message: string; details: JsonObject; retryable: boolean } {
  let code: FramingFailureCode = 'PROCESSING_FAILED'; let reasonCode = 'UNEXPECTED_ERROR';
  if (error instanceof ReadError) { code = 'DEPENDENCY_UNAVAILABLE'; reasonCode = 'PICTURE_READ_FAILED'; }
  else if (error instanceof NativeSandboxError) { code = NATIVE_SANDBOX_CODES[error.code] ?? 'DETECTOR_RUN_FAILED'; reasonCode = error.code; }
  else if (error instanceof VideoPreparationError) { code = LOCAL_CONTAINER_CODES[error.code] ?? (error.retryable ? 'DETECTOR_BUSY' : 'DETECTOR_RUN_FAILED'); reasonCode = error.code; }
  else if (error instanceof NativeResultError) { code = SUBJECT_CODES[error.code] ?? 'DETECTOR_RUN_FAILED'; reasonCode = error.code; }
  else if (error instanceof FramingMismatchError) { code = 'DETECTOR_IMAGE_MISMATCH'; reasonCode = 'NATIVE_IMAGE_MISMATCH'; }
  if (!/^[A-Z][A-Z0-9_]{1,63}$/u.test(reasonCode)) reasonCode = 'UNEXPECTED_ERROR';
  const reason = FAILURES[code];
  return { code, message: `${reason} Existing framing was kept.`, details: { reason, reason_code: reasonCode }, retryable: FRAMING_RETRYABLE_CODES.has(code) };
}
class FramingMismatchError extends Error { constructor() { super('NATIVE_IMAGE_MISMATCH'); this.name = 'FramingMismatchError'; } }
export async function executeFramingStage(supplied: StageLease, gateway: FramingStageGateway, options: FramingStageOptions) {
  let lease: StageLease; try { lease = structuredClone(supplied); } catch { return fail('INVALID_STAGE_SCOPE'); }
  if (!lease || lease.stage !== 'detect_subjects' || typeof lease.already_completed !== 'boolean' || !UUID.test(String(lease.job_id))) fail('INVALID_STAGE_SCOPE');
  if (lease.already_completed) return { already_completed: true as const, receipt: null };
  if (!UUID.test(String(lease.attempt_id)) || typeof lease.lease_token !== 'string' || !HASH.test(lease.lease_token) || !Number.isFinite(Date.parse(lease.lease_expires_at))
    || Date.parse(lease.lease_expires_at) <= Date.now() || !object(lease.input) || typeof lease.input.input_hash !== 'string' || !HASH.test(lease.input.input_hash)
    || !/^sha256:[a-f0-9]{64}$/u.test(options.imageId)) fail('INVALID_STAGE_SCOPE');
  const timeoutMs = options.gatewayTimeoutMs ?? 15_000; const heartbeatMs = options.heartbeatMs ?? 20_000;
  const controller = new AbortController(); const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  if (signal.aborted) fail('PROCESSING_CANCELLED');
  const scope: FramingStageScope = { job_id: lease.job_id, attempt_id: lease.attempt_id, lease_token: lease.lease_token };
  let input: ReturnType<typeof parseFramingStageInput>;
  try { input = parseFramingStageInput(await gateway.getInput(scope, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])), lease); }
  catch (error) { if (error instanceof FramingExecutionError) throw error; return fail(options.signal?.aborted ? 'PROCESSING_CANCELLED' : 'STAGE_INPUT_INVALID'); }
  let sequence = 0; let leaseDeadlineMs = Date.parse(lease.lease_expires_at); let stopping = false; let timer: ReturnType<typeof setTimeout> | undefined; let pending: Promise<void> = Promise.resolve(); let heartbeatError: unknown;
  async function publish(fields: Pick<JobEvent, 'event_type'> & Partial<Pick<JobEvent, 'result_schema' | 'result' | 'error'>>): Promise<JobEventReceipt> {
    const event: JobEvent = { event_id: randomUUID(), ...scope, stage: 'detect_subjects', input_hash: lease.input.input_hash as string, sequence: ++sequence, ...fields };
    try { const sent = await deliverCandidateCallback(event, gateway, { signal, timeoutMs, leaseDeadlineMs }); if (event.event_type === 'heartbeat') leaseDeadlineMs = Math.max(leaseDeadlineMs, sent.firstSentAt + 90_000); return sent.receipt; }
    catch (error) { if (error instanceof CandidateCallbackError) return fail(error.code); return fail('CALLBACK_UNCONFIRMED'); }
  }
  function beat() { if (stopping) return; timer = setTimeout(() => { pending = publish({ event_type: 'heartbeat' }).then(() => { beat(); }).catch(error => { heartbeatError = error; controller.abort(); }); }, heartbeatMs); }
  async function stop() { stopping = true; clearTimeout(timer); await pending; if (heartbeatError) throw heartbeatError; }
  if (leaseDeadlineMs - 1000 <= Date.now()) fail('LEASE_STALE');
  // The job froze the detector image at enqueue time; a worker running another image must not answer for it.
  if (input.native_image_id !== options.imageId) return { already_completed: false as const, receipt: await publish({ event_type: 'failed', error: framingFailure(new FramingMismatchError()) }) };
  beat();
  try {
    const images: FramingNativeImage[] = [];
    for (const media of input.media) {
      const access = await options.files.getAssetAccess({ ...scope, asset_id: media.asset_id }, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])).catch(() => { throw new ReadError(); });
      images.push({ media_ref: media.media_ref, asset_id: media.asset_id, sha256: media.sha256, width: media.width, height: media.height, bytes: await readImage(access, media, options.fetch ?? fetch, signal) });
    }
    const subjects = parseNativeSubjects(await (options.detect ?? nativeDetect)(images, { imageId: options.imageId, signal }), input.media);
    await stop(); if (signal.aborted) return fail(options.signal?.aborted ? 'PROCESSING_CANCELLED' : 'LEASE_STALE');
    return { already_completed: false as const, receipt: await publish({ event_type: 'succeeded', result_schema: 'portrait-framing-result.v1',
      result: { schema_version: '1.0', detector_version: SUBJECT_DETECTOR.version, model_sha256: SUBJECT_DETECTOR.model_sha256, media: subjects as unknown as JsonObject[] } } as Pick<JobEvent, 'event_type' | 'result_schema' | 'result'>) };
  } catch (error) {
    await stop(); if (signal.aborted) return fail(options.signal?.aborted ? 'PROCESSING_CANCELLED' : 'LEASE_STALE');
    if (error instanceof FramingExecutionError) throw error;
    return { already_completed: false as const, receipt: await publish({ event_type: 'failed', error: framingFailure(error) }) };
  }
}
