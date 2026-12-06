import type { Tool } from '@modelcontextprotocol/server';

/** The escape hatch: with these three, a client served the small default toolset can still find and use every
 * operation. Each call goes through the operation's own input check, capability gate and dispatch. */
export const META_TOOL_NAMES = new Set(['find_operations', 'read_operation', 'run_operation']);

export const META_TOOLS: Tool[] = [
  { name: 'find_operations', title: 'Find operations',
    description: 'Search every Studio operation beyond the default tools (roles, slots, casting, copies, links, members, settings…). '
      + 'Give query words to list matches, or name to get one operation\'s full input schema. Then call it with read_operation (reads) or run_operation (changes).',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      query: { type: 'string', minLength: 1, maxLength: 100, description: 'Words to match in operation names and descriptions, e.g. "assign main slot".' },
      name: { type: 'string', minLength: 1, maxLength: 64, description: 'Exact operation name: returns its full input schema.' },
      limit: { type: 'integer', minimum: 1, maximum: 20, default: 8 } } },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  { name: 'read_operation', title: 'Read with any operation',
    description: 'Run one read-only Studio operation by name with its arguments (see find_operations). Changes nothing.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['name'], properties: {
      name: { type: 'string', minLength: 1, maxLength: 64 }, arguments: { type: 'object', description: 'The operation\'s input, as its schema describes.' } } },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  { name: 'run_operation', title: 'Change with any operation',
    description: 'Run one Studio operation that changes data, by name with its arguments (see find_operations). '
      + 'Send the row_version you read. If you leave out idempotency_key, one is derived from the operation and arguments, so an identical retry within 10 minutes is not applied twice.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['name'], properties: {
      name: { type: 'string', minLength: 1, maxLength: 64 }, arguments: { type: 'object', description: 'The operation\'s input, as its schema describes.' } } },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } },
] as unknown as Tool[];

/** Words in a query matched against an operation; higher is better, 0 is no match. */
export function operationScore(query: string, tool: { name: string; title?: string; description: string }): number {
  const words = query.toLowerCase().split(/[^a-z0-9]+/u).filter(word => word.length > 1);
  if (!words.length) return 0;
  const name = tool.name.toLowerCase(); const text = `${tool.title ?? ''} ${tool.description}`.toLowerCase();
  let score = 0;
  for (const word of words) { if (name.includes(word)) score += 3; else if (text.includes(word)) score += 1; else score -= 1; }
  return Math.max(0, score);
}
