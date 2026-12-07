import OpenAI from 'openai';
import type { ResponseCreateParamsNonStreaming } from 'openai/resources/responses/responses';
import { IntegrationError, record, retryAfterMs, safeIdentifier } from './errors.ts';
import { SPECS_PROMPT, SPECS_PROMPT_VERSION } from './prompts/specs-v1.ts';
import { SPECS_V2_PROMPT, SPECS_V2_PROMPT_VERSION } from './prompts/specs-v2.ts';
import {
  sha256, SPECS_PROVIDER_SCHEMA, SPECS_PROVIDER_SCHEMA_SHA256, SPECS_SCHEMA_SHA256,
  SPECS_V2_PROVIDER_SCHEMA, SPECS_V2_PROVIDER_SCHEMA_SHA256, SPECS_V2_SCHEMA_SHA256,
  validateSpecsExtraction, validateSpecsExtractionV2,
} from './specs-schema.ts';
import type { SpecsExtractionInput, SpecsExtractionOutput } from './specs-types.ts';
import { sendBoundedSpecsStream } from './specs-stream.ts';

export interface OpenAISpecsConfig {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
  /** Explicit specs profile or evaluation setting; omission preserves the provider default. */
  reasoningEffort?: 'low';
  /** Explicit daemon specs admission; existing direct/injected callers stay buffered. */
  transportMode?: 'bounded_stream';
  /** Job-frozen extraction contract; omission keeps v1 for existing callers. */
  promptVersion?: SpecsPromptVersion;
}

export type SpecsPromptVersion = typeof SPECS_PROMPT_VERSION | typeof SPECS_V2_PROMPT_VERSION;
/** Reviewed prompt/schema pairs. Hashes are pinned in SQL (v1: m02, v2: m17). */
const SPECS_PROFILES = {
  [SPECS_PROMPT_VERSION]: { prompt: SPECS_PROMPT, schemaName: 'specs_extraction_v1', schemaVersion: '1.0',
    schema: SPECS_PROVIDER_SCHEMA, schemaSha256: SPECS_SCHEMA_SHA256, providerSchemaSha256: SPECS_PROVIDER_SCHEMA_SHA256,
    validate: validateSpecsExtraction },
  [SPECS_V2_PROMPT_VERSION]: { prompt: SPECS_V2_PROMPT, schemaName: 'specs_extraction_v2', schemaVersion: '2.0',
    schema: SPECS_V2_PROVIDER_SCHEMA, schemaSha256: SPECS_V2_SCHEMA_SHA256, providerSchemaSha256: SPECS_V2_PROVIDER_SCHEMA_SHA256,
    validate: validateSpecsExtractionV2 },
} as const;
/** Result schema version that a job configuration must pair with each prompt version. */
export const SPECS_RESULT_SCHEMA_VERSIONS: Readonly<Record<SpecsPromptVersion, '1.0' | '2.0'>> = Object.freeze({
  [SPECS_PROMPT_VERSION]: '1.0', [SPECS_V2_PROMPT_VERSION]: '2.0' });

/** Injection is for deterministic adapter tests; it does not imply a real provider call. */
export type SpecsTransport = (request: ResponseCreateParamsNonStreaming, signal?: AbortSignal) => Promise<unknown>;

export function openAISpecsConfigFromEnv(environment: Readonly<Record<string, string | undefined>> = process.env): OpenAISpecsConfig {
  return checkedConfig({ apiKey: environment.OPENAI_API_KEY ?? '', model: environment.OPENAI_EXTRACTION_MODEL ?? '' });
}

/** Reviewed specs-only production profile; no new environment switches or model default. */
export function boundedStreamingSpecsConfigFromEnv(environment: Readonly<Record<string, string | undefined>> = process.env): OpenAISpecsConfig {
  return checkedConfig({ apiKey: environment.OPENAI_API_KEY ?? '', model: environment.OPENAI_EXTRACTION_MODEL ?? '',
    transportMode: 'bounded_stream', timeoutMs: 300_000, maxOutputTokens: 32_768, reasoningEffort: 'low' });
}

function checkedConfig(config: OpenAISpecsConfig): OpenAISpecsConfig & { timeoutMs: number; maxOutputTokens: number } {
  if (!config.apiKey.trim()) {
    throw new IntegrationError('OPENAI_KEY_REQUIRED', 'Configure OPENAI_API_KEY in the server secret environment.');
  }
  if (!config.model.trim()) {
    throw new IntegrationError('OPENAI_EXTRACTION_MODEL_REQUIRED', 'Configure and evaluate OPENAI_EXTRACTION_MODEL for strict specs extraction.');
  }
  if (/\s/.test(config.model) || config.model.length > 200 || /[\r\n]/.test(config.apiKey)) {
    throw new IntegrationError('OPENAI_CONFIGURATION_INVALID', 'OpenAI server configuration is invalid.');
  }
  const timeoutMs = config.timeoutMs ?? 60_000;
  const maxOutputTokens = config.maxOutputTokens ?? 16_384;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > (config.transportMode === 'bounded_stream' ? 300_000 : 70_000)
    || !Number.isInteger(maxOutputTokens) || maxOutputTokens < 256 || maxOutputTokens > 32_768
    || (config.reasoningEffort !== undefined && config.reasoningEffort !== 'low')
    || (config.transportMode !== undefined && config.transportMode !== 'bounded_stream')
    || (config.promptVersion !== undefined && !Object.hasOwn(SPECS_PROFILES, config.promptVersion))) {
    throw new IntegrationError('OPENAI_CONFIGURATION_INVALID', 'OpenAI extraction timeout or output budget is invalid.');
  }
  return { apiKey: config.apiKey.trim(), model: config.model, timeoutMs, maxOutputTokens,
    ...(config.reasoningEffort === 'low' ? { reasoningEffort: 'low' as const } : {}),
    ...(config.transportMode === 'bounded_stream' ? { transportMode: 'bounded_stream' as const } : {}),
    ...(config.promptVersion !== undefined ? { promptVersion: config.promptVersion } : {}) };
}

function isolatedSDKHeaders(apiKey: string): Record<string, string | null> {
  // SDK7.45.1 merges OPENAI_CUSTOM_HEADERS into its defaults. Its supported
  // null overrides remove inherited values; inspect names only, never log them.
  const inheritedNames = (process.env.OPENAI_CUSTOM_HEADERS ?? '').split('\n')
    .filter(line => line.includes(':')).map(line => line.slice(0, line.indexOf(':')).trim().toLowerCase());
  return {
    ...Object.fromEntries(inheritedNames.map(name => [name, null])),
    authorization: `Bearer ${apiKey}`, 'api-key': null,
    'openai-organization': null, 'openai-project': null,
    'content-type': 'application/json', accept: 'application/json',
  };
}

function validateInput(input: SpecsExtractionInput): string {
  if (!input || typeof input !== 'object' || !safeIdentifier(input.correlationId) || !/^[a-f0-9]{64}$/.test(input.inputHash)
    || (input.sourceAssetId !== null && !safeIdentifier(input.sourceAssetId))
    || !Array.isArray(input.paragraphs) || !input.paragraphs.length || input.paragraphs.length > 10_000) {
    throw new IntegrationError('SPECS_SOURCE_INVALID', 'Prepared specs require valid identity, fingerprint and source paragraphs.');
  }
  const indexes = new Set<number>();
  for (const paragraph of input.paragraphs) {
    if (!paragraph || typeof paragraph !== 'object' || !Number.isSafeInteger(paragraph.index) || paragraph.index < 0 || indexes.has(paragraph.index)
      || (paragraph.page !== null && (!Number.isSafeInteger(paragraph.page) || paragraph.page < 1))
      || typeof paragraph.text !== 'string') {
      throw new IntegrationError('SPECS_SOURCE_INVALID', 'Prepared document paragraph mapping is invalid.');
    }
    indexes.add(paragraph.index);
  }
  const source = JSON.stringify({ source_asset_id: input.sourceAssetId, paragraphs: input.paragraphs });
  if (!input.paragraphs.some((paragraph) => paragraph.text.trim()) || Buffer.byteLength(source, 'utf8') > 2_000_000) {
    throw new IntegrationError('SPECS_SOURCE_UNREADABLE', 'Specs text is empty or exceeds the configured preparation limit.');
  }
  return source;
}

const STREAM_REJECTED = new Set(['context_length_exceeded', 'invalid_prompt', 'invalid_request_error', 'invalid_value', 'invalid_type',
  'invalid_json_schema', 'invalid_image', 'invalid_file', 'string_above_max_length', 'empty_array', 'unsupported_parameter',
  'unsupported_value', 'model_not_found', 'content_policy_violation', 'content_filter', 'response_too_large']);
const STREAM_QUOTA = new Set(['insufficient_quota', 'billing_hard_limit_reached', 'billing_not_active']);
const STREAM_ACCESS = new Set(['invalid_api_key', 'unauthorized', 'permission_denied', 'model_access_denied']);
const STREAM_RATE = new Set(['rate_limit_exceeded', 'rate_limit', 'tokens_exceeded', 'requests_exceeded']);
const STREAM_UNAVAILABLE = new Set(['server_error', 'internal_error', 'service_unavailable', 'overloaded', 'server_is_overloaded', 'timeout']);

/** Classifies the provider code of a streamed `error` event. Unknown codes stay unclassified (temporary unavailability). */
export function streamErrorClass(value: unknown): { code: string; message: string; retryable: boolean; providerCode: string } | null {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_.-]{0,63}$/u.test(value)) return null;
  const providerCode = value;
  if (STREAM_QUOTA.has(value)) return { code: 'OPENAI_QUOTA_EXCEEDED', message: 'The configured OpenAI account quota needs attention.', retryable: false, providerCode };
  if (STREAM_ACCESS.has(value)) return { code: 'OPENAI_ACCESS_DENIED', message: 'OpenAI credentials or model access need attention.', retryable: false, providerCode };
  if (STREAM_RATE.has(value)) return { code: 'OPENAI_RATE_LIMITED', message: 'OpenAI rate limit reached; the job can retry.', retryable: true, providerCode };
  if (STREAM_REJECTED.has(value) || value.startsWith('invalid_')) {
    return { code: 'OPENAI_REQUEST_REJECTED', message: 'OpenAI rejected the configured extraction request.', retryable: false, providerCode };
  }
  if (STREAM_UNAVAILABLE.has(value)) return { code: 'OPENAI_UNAVAILABLE', message: 'OpenAI extraction is temporarily unavailable.', retryable: true, providerCode };
  return null;
}

function providerError(error: unknown, signal?: AbortSignal, deadlineExpired = false): IntegrationError {
  if (signal?.aborted) return new IntegrationError('PROCESSING_CANCELLED', 'The extraction attempt was cancelled.');
  if (error instanceof IntegrationError) return error;
  const details = record(error);
  const status = typeof details?.status === 'number' ? details.status : null;
  const name = typeof details?.name === 'string' ? details.name : '';
  const headers = details?.headers;
  const retryHeader = headers instanceof Headers ? headers.get('retry-after') : record(headers)?.['retry-after'];
  const requestId = [details?.request_id, details?.requestID].map(safeIdentifier)
    .find((value): value is string => value !== null && /^req_[A-Za-z0-9_-]{1,128}$/u.test(value)) ?? null;
  const diagnostic = { http_status: status !== null && Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    request_id: requestId && /^req_[A-Za-z0-9_-]{1,128}$/u.test(requestId) ? requestId : null,
    retry_after_ms: retryAfterMs(typeof retryHeader === 'string' ? retryHeader : null) };
  // SDK7.45.1 subclasses inherit Error.name. The internal deadline may surface
  // as APIUserAbortError; an external cancellation was handled above.
  if (deadlineExpired || error instanceof OpenAI.APIConnectionTimeoutError || name.includes('Timeout') || name === 'AbortError') {
    return new IntegrationError('OPENAI_TIMEOUT', 'OpenAI extraction timed out; the job can retry.', true, diagnostic);
  }
  if (status === 401 || status === 403) {
    return new IntegrationError('OPENAI_ACCESS_DENIED', 'OpenAI credentials or model access need attention.', false, diagnostic);
  }
  if (status === 429) {
    if (details?.code === 'insufficient_quota' || details?.code === 'billing_hard_limit_reached') {
      return new IntegrationError('OPENAI_QUOTA_EXCEEDED', 'The configured OpenAI account quota needs attention.', false, diagnostic);
    }
    return new IntegrationError('OPENAI_RATE_LIMITED', 'OpenAI rate limit reached; the job can retry.', true, diagnostic);
  }
  if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 409) {
    return new IntegrationError('OPENAI_REQUEST_REJECTED', 'OpenAI rejected the configured extraction request.', false, diagnostic);
  }
  // A streamed `error` event arrives after HTTP 200, so the SDK raises APIError without a status. Its provider code
  // still says what happened: a rejected request must not be retried three times as if OpenAI were down.
  const streamed = status === null ? streamErrorClass(details?.code ?? details?.type) : null;
  if (streamed) return new IntegrationError(streamed.code, streamed.message, streamed.retryable, { ...diagnostic, provider_code: streamed.providerCode });
  return new IntegrationError('OPENAI_UNAVAILABLE', 'OpenAI extraction is temporarily unavailable.', true,
    diagnostic);
}

function parseResponse(value: unknown): {
  payload: unknown; id: string; model: string; requestId: string | null;
  usage: SpecsExtractionOutput['metadata']['usage'];
} {
  const response = record(value);
  if (!response || !Array.isArray(response.output)) {
    throw new IntegrationError('AI_RESPONSE_INVALID', 'OpenAI returned an unsupported response envelope.');
  }
  if (response.status === 'incomplete') {
    throw new IntegrationError('AI_RESPONSE_INCOMPLETE', 'OpenAI extraction was incomplete; review the source or output budget.');
  }
  if (response.status !== 'completed' || response.error) {
    throw new IntegrationError('AI_RESPONSE_NOT_COMPLETE', 'OpenAI extraction did not complete successfully.');
  }
  const text: string[] = [];
  for (const rawItem of response.output) {
    const item = record(rawItem);
    if (item?.type === 'reasoning') continue;
    if (!item || item.type !== 'message' || item.role !== 'assistant' || item.status !== 'completed' || !Array.isArray(item.content)) {
      throw new IntegrationError('AI_OUTPUT_UNEXPECTED', 'OpenAI returned an unexpected output type.');
    }
    for (const rawContent of item.content) {
      const content = record(rawContent);
      if (content?.type === 'refusal') {
        throw new IntegrationError('AI_REFUSAL', 'OpenAI declined this extraction; manual requirements entry remains available.');
      }
      if (content?.type !== 'output_text' || typeof content.text !== 'string') {
        throw new IntegrationError('AI_OUTPUT_UNEXPECTED', 'OpenAI returned an unexpected content type.');
      }
      text.push(content.text);
    }
  }
  if (text.length !== 1 || Buffer.byteLength(text[0], 'utf8') > 4_000_000) {
    throw new IntegrationError('AI_RESPONSE_INVALID', 'OpenAI extraction did not contain one bounded structured result.');
  }
  const id = safeIdentifier(response.id);
  const model = safeIdentifier(response.model);
  if (!id || !model) throw new IntegrationError('AI_RESPONSE_INVALID', 'OpenAI response identity or model metadata is invalid.');
  let payload: unknown;
  try { payload = JSON.parse(text[0]); }
  catch { throw new IntegrationError('AI_RESULT_INVALID', 'OpenAI extraction was not valid JSON.'); }
  const rawUsage = record(response.usage);
  const usageValues = [rawUsage?.input_tokens, rawUsage?.output_tokens, rawUsage?.total_tokens];
  const usage = usageValues.every((count) => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0)
    ? { input_tokens: usageValues[0] as number, output_tokens: usageValues[1] as number, total_tokens: usageValues[2] as number } : null;
  return { payload, id, model, requestId: safeIdentifier(response._request_id), usage };
}

export async function extractSpecs(
  input: SpecsExtractionInput,
  configuration: OpenAISpecsConfig,
  transport?: SpecsTransport,
  signal?: AbortSignal,
): Promise<SpecsExtractionOutput> {
  const config = checkedConfig(configuration);
  const promptVersion = config.promptVersion ?? SPECS_PROMPT_VERSION;
  const profile = SPECS_PROFILES[promptVersion];
  const source = validateInput(input);
  if (signal?.aborted) throw new IntegrationError('PROCESSING_CANCELLED', 'The extraction attempt was cancelled.');
  // Official Responses strict schema path. No tools, network destinations or executable source instructions.
  // https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses
  const request: ResponseCreateParamsNonStreaming = {
    model: config.model, stream: false, store: false, tools: [],
    ...(config.reasoningEffort ? { reasoning: { effort: config.reasoningEffort } } : {}),
    instructions: profile.prompt,
    input: [{ role: 'user', content: [{ type: 'input_text', text: source }] }],
    text: { format: { type: 'json_schema', name: profile.schemaName, strict: true, schema: structuredClone(profile.schema) } },
    max_output_tokens: config.maxOutputTokens,
  };
  // Application jobs own retries. Do not multiply attempts inside the SDK.
  const send = transport ?? ((body, requestSignal) => new OpenAI({
    apiKey: config.apiKey, adminAPIKey: null, organization: null, project: null, webhookSecret: null,
    baseURL: 'https://api.openai.com/v1', logLevel: 'off', defaultHeaders: isolatedSDKHeaders(config.apiKey),
    timeout: config.timeoutMs, maxRetries: 0,
  }).responses.create(body, { signal: requestSignal }));
  const deadline = AbortSignal.timeout(config.timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let response: unknown; let streamMetadata: { requestId: string | null; httpStatus: number | null } | undefined;
  try {
    if (!transport && config.transportMode === 'bounded_stream') {
      const received = await sendBoundedSpecsStream(request, { apiKey: config.apiKey, timeoutMs: config.timeoutMs,
        headers: isolatedSDKHeaders(config.apiKey) }, { request: requestSignal, deadline, caller: signal },
      error => providerError(error, signal, deadline.aborted));
      response = received.response; streamMetadata = received;
    } else response = await send(request, requestSignal);
  }
  catch (error) { throw providerError(error, signal, deadline.aborted); }
  if (signal?.aborted) throw new IntegrationError('PROCESSING_CANCELLED', 'The extraction attempt was cancelled.');
  if (deadline.aborted) throw new IntegrationError('OPENAI_TIMEOUT', 'OpenAI extraction timed out; the job can retry.', true);
  let parsed: ReturnType<typeof parseResponse>; let result: SpecsExtractionOutput['result'];
  try { parsed = parseResponse(response); result = profile.validate(parsed.payload, input); }
  catch (error) {
    if (streamMetadata && error instanceof IntegrationError) throw new IntegrationError(error.code, error.message, error.retryable,
      { ...error.details, http_status: streamMetadata.httpStatus, request_id: streamMetadata.requestId });
    throw error;
  }
  return { result, metadata: {
    provider: 'openai', sdk_version: '7.45.1', requested_model: config.model, resolved_model: parsed.model,
    response_id: parsed.id, request_id: streamMetadata !== undefined ? streamMetadata.requestId : parsed.requestId, correlation_id: input.correlationId,
    input_sha256: input.inputHash, prepared_source_sha256: sha256(source),
    prompt_version: promptVersion, prompt_sha256: sha256(profile.prompt),
    schema_version: profile.schemaVersion, schema_sha256: profile.schemaSha256, provider_schema_sha256: profile.providerSchemaSha256,
    usage: parsed.usage,
  } };
}
