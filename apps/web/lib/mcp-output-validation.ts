import Ajv2020 from 'ajv/dist/2020';
import type { ErrorObject, ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import { DomainError } from '@eps/domain';
import catalog from '../../../contracts/mcp-tool-catalog.json';

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validators = new Map<string, ValidateFunction>();

function validator(name: string): ValidateFunction | undefined {
  let validate = validators.get(name);
  if (!validate) {
    const tool = catalog.tools.find(tool => tool.name === name);
    if (tool) { validate = ajv.compile(tool.outputSchema); validators.set(name, validate); }
  }
  return validate;
}

/** Call only for successful operations. Error results retain their separate
 * published ErrorResponse envelope; invalid private output is never returned. */
export function validateMcpSuccess(name: string, value: unknown): Record<string, unknown> {
  const validate = validator(name);
  if (!validate || !validate(value)) throw new DomainError('OPERATION_RESPONSE_INVALID', 'The operation result did not match its published contract.', 503);
  return value as Record<string, unknown>;
}

export type McpOutputCheckMode = 'strict' | 'lenient';
/** Strict everywhere except a production build, unless MCP_OUTPUT_CHECK says otherwise.
 * Tests and CI therefore keep failing on any drift between the database and the contract. */
export function outputCheckMode(env: Record<string, string | undefined> = process.env): McpOutputCheckMode {
  if (env.MCP_OUTPUT_CHECK === 'strict' || env.MCP_OUTPUT_CHECK === 'lenient') return env.MCP_OUTPUT_CHECK;
  return env.NODE_ENV === 'production' ? 'lenient' : 'strict';
}

export interface McpContractWarning { code: 'OUTPUT_CONTRACT_MISMATCH'; paths: string[] }
/** A mismatch on an identifier or concurrency field would let a client write against
 * the wrong row, so it always fails, even in lenient mode. */
const IDENTITY_FIELD = /(?:^|\/)(?:id|[a-z_]+_id|row_version|[a-z_]+_row_version|draft_revision)(?:\/|$)/u;
function touchesIdentity(error: ErrorObject): boolean {
  const path = error.keyword === 'required' ? `${error.instancePath}/${String(error.params.missingProperty)}` : error.instancePath;
  return IDENTITY_FIELD.test(path);
}

/** Strict: same as validateMcpSuccess. Lenient: an unknown tool or an identity mismatch
 * still fails; any other mismatch returns the data with a warning that is logged. */
export function checkMcpSuccess(name: string, value: unknown, mode: McpOutputCheckMode,
  log: (event: Record<string, unknown>) => void = event => console.warn('EPS MCP output contract', JSON.stringify(event))):
  { value: Record<string, unknown>; warning?: McpContractWarning } {
  if (mode === 'strict') return { value: validateMcpSuccess(name, value) };
  const validate = validator(name);
  if (!validate) throw new DomainError('OPERATION_RESPONSE_INVALID', 'The operation result did not match its published contract.', 503);
  if (validate(value)) return { value: value as Record<string, unknown> };
  const errors = validate.errors ?? [];
  if (!value || typeof value !== 'object' || Array.isArray(value) || errors.length === 0 || errors.some(touchesIdentity)) {
    throw new DomainError('OPERATION_RESPONSE_INVALID', 'The operation result did not match its published contract.', 503);
  }
  const paths = [...new Set(errors.map(error => error.instancePath || '/'))].slice(0, 20);
  try { log({ event: 'eps.mcp.output_contract_mismatch', tool: name, paths, keywords: [...new Set(errors.map(error => error.keyword))].slice(0, 10) }); }
  catch { /* Logging must never change the returned result. */ }
  return { value: value as Record<string, unknown>, warning: { code: 'OUTPUT_CONTRACT_MISMATCH', paths } };
}
