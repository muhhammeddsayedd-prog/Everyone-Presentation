// Builds supabase/migrations/..._m38_role_cast_filters.sql from the template and contracts/role-cast-filters.json.
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../../', import.meta.url);
const contract = JSON.parse(readFileSync(new URL('contracts/role-cast-filters.json', root), 'utf8'));
const registry = JSON.stringify(contract).replaceAll("'", "''");
const kinds = contract.fields.map(field => `when '${field.key}' then '${field.kind}'`).join(' ');
const sql = readFileSync(new URL('development/cycle11/m38.template.sql', root), 'utf8')
  .replace('__REGISTRY__', () => registry).replace('__KIND_CASE__', () => kinds);
if (sql.includes('__')) throw new Error('Unresolved placeholder.');
writeFileSync(new URL('supabase/migrations/20261202120000_m38_role_cast_filters.sql', root), sql);
console.log('m38 bytes', Buffer.byteLength(sql));
