import { safeLogoErrorDetails } from './logo-error-log';

type ErrorRecord = Record<string, unknown>;
function record(value: unknown): ErrorRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as ErrorRecord : {};
}

/** MCP clients may display only content, without structuredContent. Mirror the
 * already public error fields there, never the failed result or arbitrary details. */
export function mcpErrorText(value: unknown, mutation = false): string {
  const envelope = record(value); const error = record(envelope.error); const source = record(error.details);
  const details: ErrorRecord = {};
  for (const field of ['current_row_version', 'current_workspace_row_version', 'current_draft_revision']) {
    const version = source[field];
    if (typeof version === 'number' && Number.isSafeInteger(version) && version >= (field === 'current_draft_revision' ? 0 : 1)) details[field] = version;
  }
  Object.assign(details, safeLogoErrorDetails(source));
  // Safe, actionable details: which input fields failed their schema (paths and rules, never values), which
  // capability a refusal needs, and how long to wait after a rate limit.
  if (Array.isArray(source.fields)) {
    const text = (item: unknown, max: number) => typeof item === 'string' && item.length <= max ? item : undefined;
    details.fields = source.fields.slice(0, 10).map(record).map(field => Object.fromEntries(Object.entries({
      path: text(field.path, 300), keyword: text(field.keyword, 60), message: text(field.message, 300), property: text(field.property, 100),
      allowed: Array.isArray(field.allowed) && field.allowed.length <= 30 && field.allowed.every(item => typeof item === 'string' && item.length <= 60) ? field.allowed : undefined,
    }).filter(([, item]) => item !== undefined)));
  }
  if (typeof source.capability === 'string' && /^[a-z_]{1,40}\.[a-z_]{1,40}$/u.test(source.capability)) details.capability = source.capability;
  if (typeof source.retry_after_seconds === 'number' && Number.isSafeInteger(source.retry_after_seconds) && source.retry_after_seconds >= 0) details.retry_after_seconds = source.retry_after_seconds;
  // A composed write refused up front: every capability expression it needs and the steps that need them.
  const names = (list: unknown, pattern: RegExp) => Array.isArray(list) && list.length <= 12 && list.every(item => typeof item === 'string' && pattern.test(item)) ? list : undefined;
  const capabilities = names(source.capabilities, /^[a-z_]{1,40}\.[a-z_]{1,40}(?: (?:AND|OR) [a-z_]{1,40}\.[a-z_]{1,40}){0,3}$/u); if (capabilities) details.capabilities = capabilities;
  const operations = names(source.operations, /^[a-z][a-z0-9_]{1,63}$/u); if (operations) details.operations = operations;
  // An unmapped central failure: the database code, the central function, or the kind of error (never its message).
  if (typeof source.database_code === 'string' && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/u.test(source.database_code)) details.database_code = source.database_code;
  if (typeof source.rpc === 'string' && /^eps_[a-z0-9_]{1,80}$/u.test(source.rpc)) details.rpc = source.rpc;
  if (typeof source.error_name === 'string' && /^[A-Za-z]{1,40}$/u.test(source.error_name)) details.error_name = source.error_name;
  // Cycle 14: what to tell the person, who can do it (names and project roles only) and where to upload a file.
  if (typeof source.say === 'string' && source.say.length <= 600) details.say = source.say;
  if (Array.isArray(source.can_do) && source.can_do.length <= 3) {
    const people = source.can_do.map(record).filter(item => typeof item.name === 'string' && item.name.length <= 80 && (item.role === 'manager' || item.role === 'editor'));
    if (people.length === source.can_do.length) details.can_do = people.map(item => ({ name: item.name, role: item.role }));
  }
  if (typeof source.upload_page === 'string' && source.upload_page.length <= 500 && /^(?:https?:\/\/[^\s"<>]+)?\/projects\/[A-Za-z0-9_/-]+$/u.test(source.upload_page)) details.upload_page = source.upload_page;
  const code = typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,99}$/u.test(error.code) ? error.code : 'DEPENDENCY_UNAVAILABLE';
  let message = typeof error.message === 'string' && error.message.length <= 2000 ? error.message : 'The operation could not be completed. Contact the workspace administrator.';
  if (mutation && ['OPERATION_RESPONSE_INVALID', 'CENTRAL_RESPONSE_INVALID', 'DEPENDENCY_UNAVAILABLE'].includes(code)) {
    message += ' A mutation may already have been applied: read the saved state before retrying and keep the same idempotency key for the same intent.';
  }
  return JSON.stringify({
    request_id: typeof envelope.request_id === 'string' && envelope.request_id.length <= 200 ? envelope.request_id : 'unavailable',
    error: {
      code, message,
      details, retryable: error.retryable === true,
    },
  });
}
