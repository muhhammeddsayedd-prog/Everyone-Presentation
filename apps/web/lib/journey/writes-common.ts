import { createHash } from 'node:crypto';
import { DomainError } from '@eps/domain';
import { invalid } from './context';

/** Each step of a journey write gets its own key derived from the caller's key, so retrying the whole journey
 * replays every finished step instead of repeating it, and resumes at the first unfinished one. */
export function stepKey(key: string, ...step: (string | number)[]): string {
  return 'j-' + createHash('sha256').update([key, ...step].join('\u001f')).digest('hex').slice(0, 40);
}
export function requireKey(key: string | undefined): string {
  if (typeof key !== 'string' || key.length < 16 || key.length > 200) invalid('Send an idempotency_key (16–200 characters) for this change.');
  return key;
}
export function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(`${name} must be an object.`);
  return value as Record<string, unknown>;
}
/** Status code of a failed step, for the cases a journey handles itself. */
export const failedWith = (error: unknown, ...codes: string[]) => error instanceof DomainError && codes.includes(error.code);
