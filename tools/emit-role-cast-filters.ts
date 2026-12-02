/** Writes contracts/role-cast-filters.json from packages/domain/src/role-cast-filters.ts (run: npx tsx tools/emit-role-cast-filters.ts). */
import { writeFileSync } from 'node:fs';
import { ROLE_CAST_FILTER_FIELDS, ROLE_CAST_FILTER_GROUPS, ROLE_CAST_FILTERS_VERSION } from '../packages/domain/src/role-cast-filters.ts';

const contract = {
  version: ROLE_CAST_FILTERS_VERSION,
  description: 'Structured role requirements that decide which cast fit a role (cycle 11, m38). Chosen from closed options, stored library values, ranges and yes-only flags; never free text. OR within a field, AND across fields. A person whose profile lacks a filtered value does not fit. Nationality and lookalike come only from stated or supplied values and are never inferred.',
  rules: [
    'enum: choose one or more closed options; the person fits when their value (or any of their values) is chosen.',
    'value: choose one or more values that exist in the library (GET /api/v1/cast-filter-options); compared case- and space-insensitively.',
    'range: whole-number minimum and/or maximum; age overlaps the person\'s current age or stated age range.',
    'flag: yes only; the person fits when they stated yes.',
  ],
  groups: ROLE_CAST_FILTER_GROUPS,
  fields: ROLE_CAST_FILTER_FIELDS.map(field => ({ key: field.key, group: field.group, label: field.label, kind: field.kind,
    ...(field.options ? { options: field.options.map(option => ({ key: option.key, label: option.label })) } : {}),
    ...(field.min !== undefined ? { min: field.min, max: field.max } : {}), ...(field.unit ? { unit: field.unit } : {}) })),
};
writeFileSync(new URL('../contracts/role-cast-filters.json', import.meta.url), JSON.stringify(contract, null, 2) + '\n');
console.log(JSON.stringify(contract));
