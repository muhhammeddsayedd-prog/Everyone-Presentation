import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor, type MutationContext } from '@eps/domain';
import { AUTO_FRAMES_STATUSES, type AutoFramesItem, type AutoFramesResult, type AutoFramesStatus } from '../../domain/src/auto-frames.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

/** Package J: asks for background "Auto" frames for every Ready tape of one person (at most five). Idempotent: one job
 * per tape, whoever asks first; asking again returns where each tape stands. Reading needs cast.read; starting a job
 * also needs cast.upload, otherwise the tape reports not_started. */
const id = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(value);
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
function invalidResponse(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Auto frames did not return a valid answer.', 503); }
export function parseAutoFramesResult(value: unknown, candidateId: string): AutoFramesResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalidResponse();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join(',') !== 'candidate_id,items' || row.candidate_id !== candidateId || !Array.isArray(row.items) || row.items.length > 5) invalidResponse();
  const items = (row.items as unknown[]).map((raw): AutoFramesItem => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalidResponse();
    const item = raw as Record<string, unknown>;
    if (Object.keys(item).sort().join(',') !== 'candidate_media_id,created,job_id,progress_completed,progress_total,status' || !id(item.candidate_media_id)
      || !AUTO_FRAMES_STATUSES.includes(item.status as AutoFramesStatus) || typeof item.created !== 'boolean' || !(item.job_id === null || id(item.job_id))
      || !count(item.progress_completed) || !(item.progress_total === null || count(item.progress_total) && item.progress_total >= item.progress_completed)
      || item.created && item.job_id === null) invalidResponse();
    return { candidate_media_id: item.candidate_media_id as string, status: item.status as AutoFramesStatus, created: item.created as boolean, job_id: item.job_id as string | null,
      progress_completed: item.progress_completed as number, progress_total: item.progress_total as number | null };
  });
  return { candidate_id: candidateId, items };
}
export async function createCentralAutoFrames(client: SupabaseClient) {
  const identity = await verifyCentralUser(client);
  return {
    async requestAutoFrames(actor: Actor, candidateId: string, context?: MutationContext): Promise<AutoFramesResult> {
      if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The auto frames actor does not match this verified session.', 403);
      if (!id(candidateId)) throw new DomainError('INVALID_REQUEST', 'Provide the person ID.', 400);
      try {
        let request = client.rpc('eps_request_auto_frames', { p_candidate_id: candidateId });
        if (context?.requestId && /^[A-Za-z0-9._:-]{1,128}$/u.test(context.requestId)) request = request.setHeader('X-EPS-Request-ID', context.requestId);
        if (context?.clientType && ['browser', 'api', 'mcp'].includes(context.clientType)) request = request.setHeader('X-EPS-Client-Type', context.clientType);
        const { data, error } = await request;
        if (error) throw centralRpcError(error);
        return parseAutoFramesResult(data, candidateId);
      } catch (error) { if (error instanceof DomainError) throw error; throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Auto frames are temporarily unavailable.', 503, {}, true); }
    },
  };
}
