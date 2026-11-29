import { createHash } from 'node:crypto';
import type { ResponseCreateParamsNonStreaming } from 'openai/resources/responses/responses';
import { IntegrationError, record, safeIdentifier } from './errors.ts';
import { requestMediaResponse, type OpenAIMediaConfig } from './openai-media.ts';
import { validateMediaScalars } from './media-schema.ts';
import type { MediaProviderMetadata, TranscriptSource } from './media-types.ts';
import { CANDIDATE_PROFILE_PROMPT, CANDIDATE_PROFILE_PROMPT_VERSION } from './prompts/candidate-profile-v1.ts';
import { PROFILE_FIELDS, validateProfileValue, type ProfileValue } from '../../domain/src/profile.ts';

/** Cycle 10: stated profile values from the original-language transcript (registry fields that allow the "video" source).
 * Every value carries the exact quote and original wording, both checked against the transcript segment; the value is
 * validated and normalised by the shared registry rules. Nothing is estimated from appearance or voice. */
export const PROFILE_VIDEO_KEYS = Object.freeze(PROFILE_FIELDS.filter(field => field.sources.includes('video')).map(field => field.key)) as readonly string[];
export interface ProfileExtractionValue { key: string; value: ProfileValue; raw: string; segment_index: number; quote: string }
export interface ProfileExtraction { schema_version: '1.0'; source_asset_id: string; values: ProfileExtractionValue[]; uncertainties: { key: string; reason: string }[] }
export type ProfileTransport = (request: ResponseCreateParamsNonStreaming, configuration: OpenAIMediaConfig, signal?: AbortSignal) => Promise<unknown>;
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const invalid = (message: string): never => { throw new IntegrationError('AI_RESULT_INVALID', message); };
export const CANDIDATE_PROFILE_PROVIDER_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['schema_version', 'source_asset_id', 'values', 'uncertainties'], properties: {
    schema_version: { type: 'string', enum: ['1.0'] }, source_asset_id: { type: 'string' },
    values: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['key', 'value_json', 'raw', 'segment_index', 'quote'], properties: {
      key: { type: 'string', enum: [...PROFILE_VIDEO_KEYS] }, value_json: { type: 'string' }, raw: { type: 'string' }, segment_index: { type: 'integer' }, quote: { type: 'string' } } } },
    uncertainties: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['key', 'reason'], properties: { key: { type: 'string', enum: [...PROFILE_VIDEO_KEYS] }, reason: { type: 'string' } } } },
  },
} as const;

/** Checks a provider payload against the transcript and the registry; returns normalised values. */
export function validateProfileExtraction(payload: unknown, input: TranscriptSource, today = new Date()): ProfileExtraction {
  const value = record(payload);
  if (!value || Object.keys(value).sort().join() !== 'schema_version,source_asset_id,uncertainties,values' || value.schema_version !== '1.0') return invalid('Profile extraction shape is invalid.');
  if (value.source_asset_id !== input.source_asset_id) throw new IntegrationError('AI_SOURCE_MISMATCH', 'Profile extraction names another source.');
  if (!Array.isArray(value.values) || value.values.length > PROFILE_VIDEO_KEYS.length || !Array.isArray(value.uncertainties) || value.uncertainties.length > 200) invalid('Profile extraction lists are invalid.');
  validateMediaScalars(value);
  const seen = new Set<string>();
  const values = (value.values as unknown[]).map(raw => {
    const item = record(raw);
    if (!item || Object.keys(item).sort().join() !== 'key,quote,raw,segment_index,value_json' || typeof item.key !== 'string' || !PROFILE_VIDEO_KEYS.includes(item.key) || seen.has(item.key)) return invalid('Profile value shape is invalid.');
    seen.add(item.key);
    const segment = input.segments.find(entry => entry.index === item.segment_index);
    if (!segment || typeof item.quote !== 'string' || !item.quote.trim() || !segment.text.includes(item.quote) || typeof item.raw !== 'string' || !item.raw.trim()
      || item.raw.length > 1000 || !item.quote.includes(item.raw)) throw new IntegrationError('AI_EVIDENCE_INVALID', 'A profile value is not backed by its transcript quote.');
    let parsed: unknown; try { parsed = JSON.parse(String(item.value_json)); } catch { return invalid('A profile value is not valid JSON.'); }
    let normalised: ProfileValue; try { normalised = validateProfileValue(item.key, parsed, today); } catch { return invalid(`The ${item.key} value does not match its field.`); }
    return { key: item.key, value: normalised, raw: item.raw.trim(), segment_index: segment.index, quote: item.quote };
  });
  const uncertainties = (value.uncertainties as unknown[]).map(raw => {
    const item = record(raw);
    if (!item || typeof item.key !== 'string' || !PROFILE_VIDEO_KEYS.includes(item.key) || typeof item.reason !== 'string' || !item.reason.trim() || item.reason.length > 500) return invalid('Profile uncertainty is invalid.');
    return { key: item.key, reason: item.reason.trim() };
  });
  return { schema_version: '1.0', source_asset_id: input.source_asset_id, values, uncertainties };
}

export async function extractCandidateProfile(input: TranscriptSource & { input_hash: string }, configuration: OpenAIMediaConfig, signal?: AbortSignal,
  transport: ProfileTransport = requestMediaResponse): Promise<{ result: ProfileExtraction; metadata: MediaProviderMetadata }> {
  if (!safeIdentifier(input.source_asset_id) || !/^[a-f0-9]{64}$/u.test(input.input_hash) || !Array.isArray(input.segments) || !input.segments.length || input.segments.length > 1000
    || !input.segments.some(segment => typeof segment.text === 'string' && segment.text.trim())) throw new IntegrationError('CANDIDATE_SOURCE_INVALID', 'Profile extraction requires the verified transcript.');
  if (!safeIdentifier(configuration.model) || typeof configuration.apiKey !== 'string' || !configuration.apiKey.trim()) throw new IntegrationError('OPENAI_CONFIGURATION_INVALID', 'Configure the extraction model.');
  const source = JSON.stringify({ source_asset_id: input.source_asset_id, segments: input.segments });
  if (Buffer.byteLength(source) > 2_000_000) throw new IntegrationError('CANDIDATE_SOURCE_INVALID', 'The candidate transcript is too large.');
  const request: ResponseCreateParamsNonStreaming = { model: configuration.model, stream: false, store: false, tools: [], instructions: CANDIDATE_PROFILE_PROMPT,
    input: [{ role: 'user', content: [{ type: 'input_text', text: source }] }],
    text: { format: { type: 'json_schema', name: CANDIDATE_PROFILE_PROMPT_VERSION, strict: true, schema: structuredClone(CANDIDATE_PROFILE_PROVIDER_SCHEMA) as unknown as Record<string, unknown> } },
    max_output_tokens: Math.min(configuration.maxOutputTokens ?? 8192, 16384) };
  let raw: unknown;
  try { raw = await transport(request, configuration, signal); }
  catch (error) { if (error instanceof IntegrationError) throw error; throw new IntegrationError('OPENAI_UNAVAILABLE', 'Profile extraction is temporarily unavailable.', true); }
  const response = record(raw);
  if (!response || response.status !== 'completed' || response.error || !Array.isArray(response.output) || !safeIdentifier(response.id) || !safeIdentifier(response.model)) throw new IntegrationError('AI_RESPONSE_NOT_COMPLETE', 'Profile extraction did not complete.');
  const texts: string[] = [];
  for (const item of response.output) {
    const message = record(item); if (message?.type === 'reasoning') continue;
    if (message?.type !== 'message' || message.role !== 'assistant' || message.status !== 'completed' || !Array.isArray(message.content)) throw new IntegrationError('AI_OUTPUT_UNEXPECTED', 'Profile extraction returned unexpected output.');
    for (const entry of message.content) { const content = record(entry); if (content?.type === 'refusal') throw new IntegrationError('AI_REFUSAL', 'Profile extraction was declined; manual entry remains available.');
      if (content?.type !== 'output_text' || typeof content.text !== 'string') throw new IntegrationError('AI_OUTPUT_UNEXPECTED', 'Profile extraction returned unexpected content.'); texts.push(content.text); }
  }
  if (texts.length !== 1 || Buffer.byteLength(texts[0]) > 500_000) throw new IntegrationError('AI_RESPONSE_INVALID', 'Profile extraction response is invalid.');
  let payload: unknown; try { payload = JSON.parse(texts[0]); } catch { throw new IntegrationError('AI_RESULT_INVALID', 'Profile extraction was not valid JSON.'); }
  const rawUsage = record(response.usage); const counts = [rawUsage?.input_tokens, rawUsage?.output_tokens, rawUsage?.total_tokens];
  const usage = counts.every(count => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) ? { input_tokens: counts[0] as number, output_tokens: counts[1] as number, total_tokens: counts[2] as number } : null;
  return { result: validateProfileExtraction(payload, input), metadata: { provider: 'openai', sdk_version: '7.45.1', requested_model: configuration.model, resolved_model: response.model as string,
    request_id: safeIdentifier(response._request_id), response_id: response.id as string, prompt_version: CANDIDATE_PROFILE_PROMPT_VERSION, prompt_sha256: sha(CANDIDATE_PROFILE_PROMPT),
    provider_schema_sha256: sha(JSON.stringify(CANDIDATE_PROFILE_PROVIDER_SCHEMA)), input_sha256: input.input_hash, usage } };
}
