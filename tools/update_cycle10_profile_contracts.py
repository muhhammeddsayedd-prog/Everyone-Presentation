"""Cycle 10 (m26): structured candidate profile. Source generation only; idempotent.

  get_candidate_profile           GET   /candidates/{candidate_id}/profile   cast.read
  update_candidate_profile        PATCH /candidates/{candidate_id}/profile   cast.write  (Idempotency-Key)
  list_candidate_profile_fields   GET   /candidate-profile-fields            cast.read   (the field registry)

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import copy
import json
import re
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = json.loads((ROOT / 'contracts/candidate-profile-fields.json').read_text(encoding='utf-8'))
KEYS = [f['key'] for f in REGISTRY['fields']]
SOURCES = [s['key'] for s in REGISTRY['sources']]


def write_source(path, value):
    previous = path.read_bytes()
    ending = b'\r\n' if b'\r\n' in previous else b'\n'
    path.write_bytes(value.replace('\r\n', '\n').encode('utf-8').replace(b'\n', ending))


def converted(value):
    if isinstance(value, dict):
        return {k: v.replace('#/components/schemas/', '#/$defs/') if k == '$ref' else converted(v) for k, v in value.items()}
    if isinstance(value, list):
        return [converted(v) for v in value]
    return value


def refs(value, found=None):
    found = set() if found is None else found
    if isinstance(value, dict):
        for k, v in value.items():
            if k == '$ref' and v.startswith('#/components/schemas/'):
                found.add(v.rsplit('/', 1)[1])
            else:
                refs(v, found)
    elif isinstance(value, list):
        for v in value:
            refs(v, found)
    return found


R = lambda name: {'$ref': f'#/components/schemas/{name}'}
nullable = lambda schema: {'anyOf': [schema, {'type': 'null'}]}
obj = lambda props, required=None: {'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props) if required is None else required}
STR = {'type': 'string'}
DATE = {'type': 'string', 'pattern': r'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'}
KEY = {'type': 'string', 'enum': KEYS}
SCHEMAS = {
    'ProfileValue': {'description': 'A value in the unit or size system of its field (registry): number (cm, kg or years), text, listed key, '
                                    'list of listed keys, yes/no, date, {system, value} size, or a list of typed items.',
                     'anyOf': [{'type': 'number'}, {'type': 'string', 'minLength': 1, 'maxLength': 1000}, {'type': 'boolean'},
                               {'type': 'array', 'minItems': 1, 'maxItems': 100, 'items': {'type': 'string', 'minLength': 1, 'maxLength': 200}},
                               obj({'system': {'type': 'string', 'enum': sorted(REGISTRY['size_systems'])}, 'value': {'anyOf': [{'type': 'string', 'minLength': 1, 'maxLength': 20}, {'type': 'number'}]}}),
                               {'type': 'array', 'minItems': 1, 'maxItems': 100, 'items': {'type': 'object', 'minProperties': 1, 'maxProperties': 10,
                                                                                       'additionalProperties': {'anyOf': [{'type': 'string', 'maxLength': 1000}, {'type': 'number'}]}}}]},
    'ProfileEvidence': {'oneOf': [
        obj({'kind': {'type': 'string', 'enum': ['transcript']}, 'candidate_media_id': R('Id'), 'segment_index': {'type': 'integer', 'minimum': 0}, 'quote': STR}),
        obj({'kind': {'type': 'string', 'enum': ['frame']}, 'asset_id': R('Id'), 'text': STR}),
        obj({'kind': {'type': 'string', 'enum': ['archive']}, 'source_project': nullable(STR), 'source_id': nullable(STR)}),
        obj({'kind': {'type': 'string', 'enum': ['observation']}, 'observation_id': R('Id')}),
        obj({'kind': {'type': 'string', 'enum': ['facts']}, 'text': STR})]},
    'ProfileEntry': obj({'source': {'type': 'string', 'enum': SOURCES}, 'value': nullable(R('ProfileValue')), 'raw': nullable(STR), 'as_of': nullable(DATE),
                         'evidence': nullable(R('ProfileEvidence')), 'set_by': nullable(R('Id')), 'set_at': R('DateTime')}),
    'ProfileFieldState': obj({'key': KEY, 'effective': nullable(R('ProfileEntry')), 'entries': {'type': 'array', 'maxItems': len(SOURCES), 'items': R('ProfileEntry')}}),
    'CandidateProfile': obj({'candidate_id': R('Id'), 'row_version': R('RowVersion'), 'registry_version': STR,
                             'fields': {'type': 'array', 'minItems': len(KEYS), 'maxItems': len(KEYS), 'items': R('ProfileFieldState')}}),
    'ProfileChange': {'oneOf': [
        {'type': 'object', 'additionalProperties': False, 'required': ['key', 'action', 'value'], 'properties': {
            'key': KEY, 'action': {'type': 'string', 'enum': ['set']}, 'value': R('ProfileValue'),
            'raw': nullable({'type': 'string', 'minLength': 1, 'maxLength': 1000}), 'as_of': nullable(DATE)}},
        obj({'key': KEY, 'action': {'type': 'string', 'enum': ['not_provided', 'clear']}})]},
    'ProfileUpdate': obj({'row_version': R('RowVersion'), 'changes': {'type': 'array', 'minItems': 1, 'maxItems': 100, 'items': R('ProfileChange')}}),
    'ProfileFieldRegistry': obj({
        'version': STR, 'rules': {'type': 'array', 'items': STR},
        'sources': {'type': 'array', 'items': obj({'key': {'type': 'string', 'enum': SOURCES}, 'label': STR, 'rank': {'type': 'integer', 'minimum': 1}})},
        'groups': {'type': 'array', 'items': {'type': 'object', 'required': ['key', 'label'], 'properties': {'key': STR, 'label': STR, 'internal_note': STR}, 'additionalProperties': False}},
        'size_systems': {'type': 'object', 'additionalProperties': {'type': 'object', 'required': ['label', 'kind'], 'properties': {'label': STR, 'kind': {'type': 'string', 'enum': ['list', 'number', 'pattern']}}}},
        'fields': {'type': 'array', 'items': {'type': 'object', 'required': ['key', 'group', 'label', 'type', 'visibility', 'sources', 'filter'], 'properties': {
            'key': KEY, 'group': STR, 'label': STR, 'type': {'type': 'string', 'enum': ['number', 'text', 'enum', 'multi_enum', 'boolean3', 'date', 'size', 'list']},
            'visibility': {'type': 'string', 'enum': ['client', 'internal']}, 'sources': {'type': 'array', 'items': {'type': 'string', 'enum': SOURCES}},
            'filter': {'type': 'string', 'enum': ['facet', 'range', 'none']}, 'unit': {'type': 'string', 'enum': ['cm', 'kg', 'years']}}}}}),
}
OPS = [
    ('get_candidate_profile', 'get', '/candidates/{candidate_id}/profile', 'cast.read', 'candidate_id', None, 'CandidateProfile',
     'Read a candidate profile',
     'Every structured profile field (identity, body measurements in cm/kg, clothing sizes with their system, appearance, languages and dialects, skills, '
     'experience, internal willingness) with the effective value and every source behind it: staff entry, said on video (with the quote), slate, confirmed '
     'appearance, cast archive, or read from the height/measurements text. Precedence: staff > stated > confirmed appearance > archive > parsed text. '
     'Measurements and sizes are never estimated from appearance. Willingness and every value except height are internal and never reach slides or guests.',
     {'readOnlyHint': True, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}, 'getCandidateProfile'),
    ('update_candidate_profile', 'patch', '/candidates/{candidate_id}/profile', 'cast.write', 'candidate_id', 'ProfileUpdate', 'CandidateProfile',
     'Edit candidate profile fields',
     'Staff entries only, for one or more fields: set a value (in the field unit: cm, kg, years; sizes as {system, value}; with optional original wording in raw '
     'and the date it was true in as_of, required for age), mark a field Not provided (hides every other source), or clear the staff entry so the stated, '
     'archive, appearance or parsed value shows again. Archive data is corrected this way; the import record is kept. row_version is the profile version; '
     'a stale version returns 409. Unchanged changes do not bump the version. The same Idempotency-Key and body returns the first response.',
     {'readOnlyHint': False, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}, 'updateCandidateProfile'),
    ('list_candidate_profile_fields', 'get', '/candidate-profile-fields', 'cast.read', None, None, 'ProfileFieldRegistry',
     'List candidate profile fields',
     'The profile field registry: groups, each field with its type, unit (cm, kg or years) or size systems, bounds, allowed values, visibility (only height is '
     'client-visible), allowed sources and filter kind, plus the rules (no estimation from appearance; staff entries win). Read-only and static per release.',
     {'readOnlyHint': True, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}, 'PROFILE_FIELDS'),
]
UI = ['apps/web/components/candidate/CandidateProfile.tsx']
DOMAIN = {'getCandidateProfile': 'packages/central/src/profile.ts', 'updateCandidateProfile': 'packages/central/src/profile.ts', 'PROFILE_FIELDS': 'packages/domain/src/profile.ts'}

# OpenAPI ---------------------------------------------------------------------------------------------------------------
path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
plain = lambda value: json.loads(json.dumps(value))  # no shared objects, so the YAML dump adds no anchors
schemas.update(plain(SCHEMAS))
# Library facets (m27): the taxonomy's facet list now includes the profile facets; keep both facet schemas in step.
FACETS = [f['key'] for f in json.loads((ROOT / 'contracts/appearance-taxonomy.json').read_text(encoding='utf-8'))['facets']]
facet_props = schemas['FacetFilters']['properties']['facets']['properties']
template_values = next(iter(facet_props.values()))
schemas['FacetFilters']['properties']['facets']['properties'] = {f: copy.deepcopy(facet_props.get(f, template_values)) for f in FACETS}
schemas['CandidateFacets']['properties']['facets']['items']['properties']['key']['enum'] = list(FACETS)
template_patch = api['paths']['/candidates/{candidate_id}']['patch']
template_get = api['paths']['/candidates/{candidate_id}/photos']['get']
for name, method, route, capability, param, body, data, summary, description, _annotations, _symbol in OPS:
    base = copy.deepcopy(template_patch if method == 'patch' else template_get)
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['candidates'], 'x-capability': capability, 'x-mcp-exposed': True,
                 'x-shared-service-operation': name})
    parameters = [{'name': param, 'in': 'path', 'required': True, 'schema': R('Id')}] if param else []
    if method == 'patch':
        parameters.append({'$ref': '#/components/parameters/IdempotencyKey'})
    base['parameters'] = parameters
    if body:
        base['requestBody'] = {'required': True, 'content': {'application/json': {'schema': R(body)}}}
    else:
        base.pop('requestBody', None)
    success = obj({'request_id': STR, 'data': R(data), 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])
    base['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': success}}},
                         **{k: copy.deepcopy(v) for k, v in template_patch['responses'].items() if k != '200'}}
    api['paths'].setdefault(route, {})[method] = plain(base)
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))


# MCP catalog -------------------------------------------------------------------------------------------------------------
def closure(names):
    seen, todo = set(), list(names)
    while todo:
        current = todo.pop()
        if current in seen:
            continue
        seen.add(current)
        todo.extend(refs(schemas[current]))
    return {n: converted(copy.deepcopy(schemas[n])) for n in sorted(seen)}


path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
names = {op[0] for op in OPS}
catalog['tools'] = [t for t in catalog['tools'] if t['name'] not in names]
for tool in catalog['tools']:
    for side in ('inputSchema', 'outputSchema'):
        defs = tool[side].get('$defs', {})
        for name in ('FacetFilters', 'CandidateFacets'):
            if name in defs:
                defs[name] = converted(copy.deepcopy(schemas[name]))
for name, method, route, capability, param, body, data, summary, description, annotations, _symbol in OPS:
    properties, required = {}, []
    if param:
        properties[param] = R('Id'); required.append(param)
    if method == 'patch':
        properties['idempotency_key'] = {'type': 'string', 'minLength': 16, 'maxLength': 200}; required.append('idempotency_key')
    if body:
        properties['body'] = R(body); required.append('body')
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': properties, 'required': required})
    defs = closure(refs({'p': properties}))
    if defs:
        input_schema['$defs'] = defs
    output = obj({'request_id': STR, 'data': R(data), 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    catalog['tools'].append({'name': name, 'description': description, 'operationId': name, 'http': {'method': method.upper(), 'path': route}, 'capability': capability,
                             'inputSchema': input_schema, 'outputSchema': output_schema, 'annotations': annotations})
write_source(path, json.dumps(catalog, indent=2) + '\n')

# Parity inventory ------------------------------------------------------------------------------------------------------
path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'profile']
parity['groups'].append({'id': 'profile', 'label': 'Candidate profile (measurements, sizes, appearance, languages, skills, experience, willingness)', 'ui_sources': UI,
                         'operations': [{'operation': op[0], 'domain_symbol': op[10], 'domain_source': DOMAIN[op[10]], 'http_source': 'apps/web/lib/profile-http.ts'} for op in OPS]})
write_source(path, json.dumps(parity, indent=2) + '\n')

# Parity checker counts ---------------------------------------------------------------------------------------------------
path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(names)}))
