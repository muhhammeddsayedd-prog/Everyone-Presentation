/**
 * Builds a small value that satisfies a tool's JSON Schema (2020-12 subset used by the
 * catalog): required properties only, first usable branch of anyOf/oneOf, $defs refs.
 * Strings are chosen from candidates and checked against format, pattern and length.
 */
type Schema = Record<string, unknown>;

const UUID = '20000000-0000-4000-8000-000000000001';
const STRING_CANDIDATES = (minLength: number) => [
  UUID, 'Synthetic', 'synthetic', '2026-12-06T10:00:00Z', '2026-12-06', 'person@example.com', 'https://example.com/file.pdf',
  '#336699', 'casting', 'a'.repeat(Math.max(minLength, 1)), 'k'.repeat(Math.max(minLength, 16)), 'A1', 'en', '00:00:01', '1',
];

function formatOk(value: string, format: unknown): boolean {
  switch (format) {
    case 'uuid': return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value);
    case 'date-time': return !Number.isNaN(Date.parse(value)) && value.includes('T');
    case 'date': return /^\d{4}-\d{2}-\d{2}$/u.test(value);
    case 'email': return /^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(value);
    case 'uri': case 'url': return /^https?:\/\//u.test(value);
    default: return true;
  }
}

function stringFor(schema: Schema): string {
  const minLength = typeof schema.minLength === 'number' ? schema.minLength : 0;
  const maxLength = typeof schema.maxLength === 'number' ? schema.maxLength : Infinity;
  const pattern = typeof schema.pattern === 'string' ? new RegExp(schema.pattern, 'u') : undefined;
  // Fixed-length patterns such as ^[a-f0-9]{64}$ or ^[A-Za-z0-9_-]{43}$.
  const fixed = typeof schema.pattern === 'string' ? [...schema.pattern.matchAll(/\{(\d+)\}/gu)].map(match => Number(match[1])) : [];
  for (const candidate of [...STRING_CANDIDATES(minLength), ...fixed.flatMap(length => ['a'.repeat(length), '0'.repeat(length)])]) {
    if (candidate.length >= minLength && candidate.length <= maxLength && formatOk(candidate, schema.format) && (!pattern || pattern.test(candidate))) return candidate;
  }
  return 'a'.repeat(Math.max(minLength, 1));
}

function resolve(schema: Schema, root: Schema): Schema {
  let current = schema;
  for (let depth = 0; typeof current.$ref === 'string' && depth < 20; depth++) {
    const name = current.$ref.replace(/^#\/\$defs\//u, '');
    const target = (root.$defs as Record<string, Schema> | undefined)?.[name];
    if (!target) throw new Error(`Unresolved schema reference ${current.$ref}.`);
    current = { ...target, ...Object.fromEntries(Object.entries(current).filter(([key]) => key !== '$ref')) };
  }
  return current;
}

/** Union of required/properties, so merging a branch never drops a parent's requirements. */
function merge(base: Schema, extra: Schema): Schema {
  const required = [...new Set([...(Array.isArray(base.required) ? base.required : []), ...(Array.isArray(extra.required) ? extra.required : [])])];
  const properties = { ...(base.properties as Schema | undefined ?? {}), ...(extra.properties as Schema | undefined ?? {}) };
  return { ...base, ...extra, ...(required.length ? { required } : {}), ...(Object.keys(properties).length ? { properties } : {}) };
}

function build(input: Schema, root: Schema, depth: number): unknown {
  if (depth > 12) return null;
  let schema = resolve(input, root);
  if (Array.isArray(schema.allOf)) {
    const { allOf, ...rest } = schema;
    schema = (allOf as Schema[]).reduce((merged, part) => merge(merged, resolve(part, root)), rest as Schema);
  }
  // Conditional requirements: satisfy the stricter 'then' side too (extra fields are declared properties).
  if (schema.then && typeof schema.then === 'object') {
    const rest = Object.fromEntries(Object.entries(schema).filter(([key]) => key !== 'if' && key !== 'then'));
    schema = merge(rest, resolve(schema.then as Schema, root));
  }
  if ('const' in schema) return schema.const;
  if (Array.isArray(schema.enum)) return schema.enum.find(value => value !== null) ?? schema.enum[0];
  for (const key of ['oneOf', 'anyOf'] as const) {
    const branches = schema[key];
    if (Array.isArray(branches)) {
      const usable = branches.map(branch => resolve(branch as Schema, root)).find(branch => branch.type !== 'null') ?? branches[0];
      const merged = merge(Object.fromEntries(Object.entries(schema).filter(([name]) => name !== key)), usable as Schema);
      return build(merged, root, depth + 1);
    }
  }
  const type = Array.isArray(schema.type) ? schema.type.find(value => value !== 'null') : schema.type;
  switch (type) {
    case 'string': return stringFor(schema);
    case 'integer': case 'number': {
      const minimum = typeof schema.minimum === 'number' ? schema.minimum : typeof schema.exclusiveMinimum === 'number' ? schema.exclusiveMinimum + 1 : 1;
      const maximum = typeof schema.maximum === 'number' ? schema.maximum : Infinity;
      return Math.min(Math.max(minimum, 1), maximum);
    }
    case 'boolean': return false;
    case 'array': {
      const count = typeof schema.minItems === 'number' ? schema.minItems : 0;
      const items = (schema.items ?? {}) as Schema;
      const values = Array.from({ length: count }, (_value, index) => {
        const value = build(items, root, depth + 1);
        // Unique string items: vary them so uniqueItems holds.
        return typeof value === 'string' && index > 0 && value === UUID ? UUID.slice(0, -1) + String(index + 1) : value;
      });
      return values;
    }
    case 'object': case undefined: {
      const properties = (schema.properties ?? {}) as Record<string, Schema>;
      const required = Array.isArray(schema.required) ? schema.required as string[] : [];
      const minProperties = typeof schema.minProperties === 'number' ? schema.minProperties : 0;
      const keys = [...required];
      for (const key of Object.keys(properties)) { if (keys.length >= minProperties) break; if (!keys.includes(key)) keys.push(key); }
      return Object.fromEntries(keys.filter(key => properties[key]).map(key => [key, build(properties[key], root, depth + 1)]));
    }
    default: return null;
  }
}

export function exampleFor(schema: Schema): unknown { return build(schema, schema, 0); }
