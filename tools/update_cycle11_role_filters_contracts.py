"""Cycle 11 (m38): role cast filters. Source generation only; idempotent.

  update_role / create_assignment / add_workspace_candidate / search_candidates gain the m38 fields
  get_candidate_role_fits   GET /workspaces/{workspace_id}/role-fits   cast.read  (?candidate_ids=a,b,…)
  get_cast_filter_options   GET /cast-filter-options                   cast.read

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import copy
import json
import re
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
FILTERS = json.loads((ROOT / 'contracts/role-cast-filters.json').read_text(encoding='utf-8'))
FILTER_KEYS = [f['key'] for f in FILTERS['fields']]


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
obj = lambda props, required=None: {'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props) if required is None else required}
STR = {'type': 'string'}
plain = lambda value: json.loads(json.dumps(value))


def filter_schema(field):
    if field['kind'] == 'flag':
        return {'description': f"{field['label']}: yes only.", 'type': 'boolean', 'enum': [True]}
    if field['kind'] == 'range':
        bound = {'anyOf': [{'type': 'integer', 'minimum': field['min'], 'maximum': field['max']}, {'type': 'null'}]}
        return {'description': f"{field['label']} ({field.get('unit', '')}): whole-number minimum and/or maximum.".replace(' ()', ''),
                'type': 'object', 'additionalProperties': False, 'minProperties': 1, 'properties': {'min': bound, 'max': bound}}
    item = {'type': 'string', 'enum': [o['key'] for o in field['options']]} if field['kind'] == 'enum' else {'type': 'string', 'minLength': 1, 'maxLength': 200}
    note = 'any of these options' if field['kind'] == 'enum' else 'any of these stored library values (get_cast_filter_options)'
    return {'description': f"{field['label']}: {note}.", 'type': 'array', 'minItems': 1, 'maxItems': 50, 'uniqueItems': True, 'items': item}


FIT_KEY = {'type': 'string', 'enum': FILTER_KEYS}
SCHEMAS = {
    'RoleCastFilters': {'description': FILTERS['description'], 'type': 'object', 'additionalProperties': False,
                        'properties': {f['key']: filter_schema(f) for f in FILTERS['fields']}},
    'RoleFit': obj({'fits': {'type': 'boolean'}, 'failed': {'type': 'array', 'items': FIT_KEY}, 'unknown': {'type': 'array', 'items': FIT_KEY}}),
    'RoleFilterSummary': obj({'hidden_count': {'anyOf': [{'type': 'integer', 'minimum': 0}, {'type': 'null'}], 'description': 'People hidden by the role filter (first page only).'},
                              'show_all': {'type': 'boolean'}}),
    'CandidateRoleFits': obj({'candidate_id': R('Id'), 'roles': {'type': 'array', 'items': obj({'role_id': R('Id'), 'fit': R('RoleFit')})}}),
    'CastFilterOptions': obj({'version': STR, 'values': obj({k: {'type': 'array', 'maxItems': 300, 'items': obj({'value': {'type': 'string', 'minLength': 1, 'maxLength': 200},
                                                                                                                 'count': {'type': 'integer', 'minimum': 1}})}
                                                             for k in ['nationality', 'lookalike', 'languages', 'accents']})}),
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
filters_ref = R('RoleCastFilters')
schemas['Role']['properties']['cast_filters'] = plain(filters_ref)
schemas['RolePatch']['properties']['cast_filters'] = plain(filters_ref)
schemas['LibraryCandidate']['properties']['role_fit'] = plain(R('RoleFit'))
schemas['LibraryCandidate']['properties']['fitting_role_ids'] = {'type': 'array', 'items': plain(R('Id'))}
schemas['WorkspaceCandidateCreate']['properties']['slot_id'] = {**plain(R('Id'))}
schemas['WorkspaceCandidateCreate']['properties']['override_requirements'] = {'type': 'boolean', 'description': 'Add although the person fits no open role (or not the slot_id role). Only after the producer confirmed.'}
schemas['AssignmentCreate']['properties']['override_requirements'] = {'type': 'boolean', 'description': "Place the person although they do not fit the slot's role requirements. Only after the producer confirmed; recorded with the change."}

search = api['paths']['/candidates']['get']
names = [p.get('name') for p in search['parameters']]
for name, schema in [('role_id', plain(R('Id'))), ('fits_any_role', {'type': 'boolean'}), ('show_all', {'type': 'boolean', 'default': False})]:
    if name not in names:
        search['parameters'].insert(names.index('cursor'), {'name': name, 'in': 'query', 'schema': schema})
        names = [p.get('name') for p in search['parameters']]
search_ok = search['responses']['200']['content']['application/json']['schema']
search_ok['properties']['role_filter'] = plain(R('RoleFilterSummary'))
search['description'] = (search.get('description', '') .split('\n\nRole filters (m38)')[0] +
    '\n\nRole filters (m38): with workspace_id and role_id only people who fit that role are returned (each row has role_fit); with fits_any_role only people '
    'who fit at least one open role (each row has fitting_role_ids). A person whose profile lacks a filtered value does not fit. show_all keeps everyone, '
    'labelled. role_filter.hidden_count counts the people hidden on the first page.')

template_get = api['paths']['/candidates/{candidate_id}/photos']['get']
OPS = [
    ('get_candidate_role_fits', '/workspaces/{workspace_id}/role-fits', 'workspace_id', [{'name': 'candidate_ids', 'in': 'query', 'required': True,
      'schema': {'type': 'string', 'minLength': 1, 'maxLength': 21000, 'description': 'Comma-separated candidate IDs (1 to 100).'}}],
     {'type': 'array', 'items': R('CandidateRoleFits')}, 'How people fit the project roles',
     "For up to 100 library people, how each fits every open role of the project: fits, the filters they fail and the filters their profile does not "
     "provide. Roles without cast filters fit everyone. Use before create_assignment or add_workspace_candidate; a person who does not fit is refused unless "
     "override_requirements is true after the producer confirmed."),
    ('get_cast_filter_options', '/cast-filter-options', None, [], R('CastFilterOptions'), 'Stored values for role cast filters',
     'The stored library values (most common first, up to 300 each) that the nationality, lookalike, languages and accents role filters can use, with how '
     'many people have each. Closed options for the other filters are in contracts/role-cast-filters.json.'),
]
for name, route, param, query, data, summary, description in OPS:
    base = copy.deepcopy(template_get)
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['candidates'], 'x-capability': 'cast.read', 'x-mcp-exposed': True,
                 'x-shared-service-operation': name})
    base['parameters'] = ([{'name': param, 'in': 'path', 'required': True, 'schema': R('Id')}] if param else []) + query
    base.pop('requestBody', None)
    success = obj({'request_id': STR, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])
    base['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': success}}},
                         **{k: copy.deepcopy(v) for k, v in template_get['responses'].items() if k != '200'}}
    api['paths'].setdefault(route, {})['get'] = plain(base)
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))


def closure(names):
    seen, todo = set(), list(names)
    while todo:
        current = todo.pop()
        if current in seen:
            continue
        seen.add(current)
        todo.extend(refs(schemas[current]))
    return {n: converted(copy.deepcopy(schemas[n])) for n in sorted(seen)}


# MCP catalog: refresh every inlined definition the m38 schemas touched, extend search_candidates, add the two reads.
path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
new_names = {op[0] for op in OPS}
catalog['tools'] = [t for t in catalog['tools'] if t['name'] not in new_names]
TOUCHED = {'Role', 'RolePatch', 'LibraryCandidate', 'WorkspaceCandidateCreate', 'AssignmentCreate'}
for tool in catalog['tools']:
    for side in ('inputSchema', 'outputSchema'):
        defs = tool[side].get('$defs', {})
        if TOUCHED & set(defs):
            needed = closure(refs(tool[side]) | {n for n in defs if n in schemas} | refs({k: schemas[k] for k in TOUCHED & set(defs)}))
            tool[side]['$defs'] = {**defs, **needed}
    if tool['name'] == 'search_candidates':
        props = tool['inputSchema']['properties']
        props['role_id'] = {'$ref': '#/$defs/Id', 'description': 'With workspace_id: only people who fit this role (rows carry role_fit).'}
        props['fits_any_role'] = {'type': 'boolean', 'description': 'With workspace_id: only people who fit at least one open role (rows carry fitting_role_ids).'}
        props['show_all'] = {'type': 'boolean', 'default': False, 'description': 'Keep people who do not fit, labelled.'}
        tool['description'] = search['summary'] + '. ' + search['description'].split('\n\n')[-1]
        output = tool['outputSchema']
        output['properties']['role_filter'] = {'$ref': '#/$defs/RoleFilterSummary'}
        output.setdefault('$defs', {}).update(closure({'RoleFilterSummary'}))
for name, route, param, query, data, summary, description in OPS:
    properties, required = {}, []
    if param:
        properties[param] = R('Id'); required.append(param)
    for q in query:
        properties[q['name']] = copy.deepcopy(q['schema']); required.append(q['name'])
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': properties, 'required': required})
    defs = closure(refs({'p': properties}))
    if defs:
        input_schema['$defs'] = defs
    output = obj({'request_id': STR, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    catalog['tools'].append({'name': name, 'description': description, 'operationId': name, 'http': {'method': 'GET', 'path': route}, 'capability': 'cast.read',
                             'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': True, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}})
for tool in catalog['tools']:
    if tool['name'] == 'create_assignment':
        tool['description'] = tool['description'].split(' Role requirements (m38):')[0] + (
            " Role requirements (m38): a person who does not fit the slot's role cast filters is refused with ROLE_REQUIREMENTS_NOT_MET (409) naming the "
            'requirements; set override_requirements only after the producer confirmed.')
    if tool['name'] == 'add_workspace_candidate':
        tool['description'] = tool['description'].split(' Role requirements (m38):')[0] + (
            ' Role requirements (m38): the person must fit at least one open role (or the role of slot_id); otherwise ROLE_REQUIREMENTS_NOT_MET (409) unless '
            'override_requirements is set after the producer confirmed.')
    if tool['name'] == 'update_role':
        tool['description'] = tool['description'].split(' Cast filters (m38):')[0] + (
            ' Cast filters (m38): cast_filters holds the structured requirements (closed options, stored values, ranges, yes-only flags; see '
            'contracts/role-cast-filters.json and get_cast_filter_options). While a role has filters its age range, gender, languages, accents and skills '
            'wording is derived from them; other requirement lines are role notes.')
write_source(path, json.dumps(catalog, indent=2) + '\n')

# Parity inventory ------------------------------------------------------------------------------------------------------
path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'role_filters']
parity['groups'].append({'id': 'role_filters', 'label': 'Role cast filters (who fits a role)', 'ui_sources': ['apps/web/components/slide-editor/CastMode.tsx', 'apps/web/components/RoleCastFilters.tsx'],
                         'operations': [{'operation': 'get_candidate_role_fits', 'domain_symbol': 'candidateRoleFits', 'domain_source': 'packages/central/src/candidates.ts', 'http_source': 'apps/web/lib/candidates-http.ts'},
                                        {'operation': 'get_cast_filter_options', 'domain_symbol': 'castFilterOptions', 'domain_source': 'packages/central/src/candidates.ts', 'http_source': 'apps/web/lib/candidates-http.ts'}]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(new_names)}))
