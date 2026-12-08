"""Package K (item 19): project availability (migration wp_k). Source generation only; idempotent.

  list_project_availability  GET  /workspaces/{workspace_id}/availability  workspaces.read   every set status of the project's people
  set_project_availability   POST /workspaces/{workspace_id}/availability  workspaces.write  one or several people; status null clears

Availability is per project (the same person can be free for one shoot and not another): Available / Not available /
Checking, an internal note and an optional date range, with who changed it and when. Client links show the status and the
dates (never the note).

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import copy
import json
import re
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]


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
STAMP = {'type': 'string', 'format': 'date-time'}
VERSION = {'type': 'integer', 'minimum': 1, 'description': 'The WORKSPACE row_version you read; a stale value returns 409 STALE_RESOURCE_VERSION.'}
plain = lambda value: json.loads(json.dumps(value))
text_in = lambda limit, what: {'anyOf': [{'type': 'string', 'maxLength': limit}, {'type': 'null'}],
                               'description': f'{what}: trimmed; blank or null clears it.'}
text_out = lambda limit: {'anyOf': [{'type': 'string', 'minLength': 1, 'maxLength': limit}, {'type': 'null'}]}
SLOTS = lambda minimum: {'type': 'array', 'minItems': minimum, 'maxItems': 200, 'uniqueItems': True, 'items': R('Id')}

STATUS = {'type': 'string', 'enum': ['available', 'not_available', 'checking']}
DATE = {'type': 'string', 'format': 'date', 'pattern': '^\\d{4}-\\d{2}-\\d{2}$'}
nullable = lambda schema: {'anyOf': [schema, {'type': 'null'}]}
SCHEMAS = {
    'ProjectAvailability': {**obj({'workspace_candidate_id': {**R('Id'), 'description': 'The project person (workspace candidate).'},
                                   'status': STATUS,
                                   'note': {**nullable({'type': 'string', 'minLength': 1, 'maxLength': 1000}), 'description': 'Internal note; never shown on client links.'},
                                   'available_from': nullable(DATE), 'available_until': nullable(DATE),
                                   'changed_by_name': {'type': 'string', 'minLength': 1, 'maxLength': 200}, 'changed_at': STAMP,
                                   'row_version': {'type': 'integer', 'minimum': 1}}),
                            'description': "A project person's availability for this project, with who changed it last and when."},
    'ProjectAvailabilityList': {**obj({'workspace_id': R('Id'), 'items': {'type': 'array', 'items': R('ProjectAvailability')}}),
                                'description': "Every set availability of the project's active people (people with none set are not listed)."},
    'ProjectAvailabilitySet': {**obj({'workspace_candidate_ids': {'type': 'array', 'minItems': 1, 'maxItems': 200, 'uniqueItems': True, 'items': R('Id'),
                                                                  'description': 'Project people (workspace candidate ids) of this workspace.'},
                                      'status': {**nullable(STATUS), 'description': 'Available, Not available or Checking; null clears the availability.'},
                                      'note': {**nullable({'type': 'string', 'maxLength': 1000}), 'description': 'Internal note. Absent keeps the saved note; blank or null clears it.'},
                                      'available_from': {**nullable(DATE), 'description': 'First day. Absent keeps the saved date; null clears it.'},
                                      'available_until': {**nullable(DATE), 'description': 'Last day (on or after available_from). Absent keeps; null clears.'}},
                                     ['workspace_candidate_ids', 'status']),
                               'description': 'Set (or clear) the availability of one or several people of this project.'},
    'ProjectAvailabilityResult': {**obj({'workspace_id': R('Id'), 'status': nullable(STATUS),
                                         'people': {'type': 'array', 'items': obj({'workspace_candidate_id': R('Id'), 'availability': nullable(R('ProjectAvailability'))})}}),
                                  'description': 'Each requested person as they are now (availability null = cleared).'},
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
template = api['paths']['/workspaces/{workspace_id}/scenes']['post']


def envelope(data):
    return obj({'request_id': {'type': 'string'}, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])


def operation(name, method, param, summary, description, data, body, capability):
    base = copy.deepcopy(template)
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['workspace-candidates'], 'x-capability': capability,
                 'x-mcp-exposed': True, 'x-shared-service-operation': name})
    base['parameters'] = [{'name': param, 'in': 'path', 'required': True, 'schema': R('Id')}] + ([] if body is None else [{'$ref': '#/components/parameters/IdempotencyKey'}])
    if body is None:
        base.pop('requestBody', None)
    else:
        base['requestBody'] = {'required': True, 'content': {'application/json': {'schema': body}}}
    code = '200'
    base['responses'] = {code: {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(data)}}},
                         **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    return plain(base)


OPS = [
    ('list_project_availability', 'GET', '/workspaces/{workspace_id}/availability', 'workspace_id', 'workspaces.read', "List availability of the project's people",
     "Availability of the project's people, per project: Available, Not available or Checking, an internal note, an optional date range, "
     'and who changed it last and when. People with no availability set are not listed.', R('ProjectAvailabilityList'), None),
    ('set_project_availability', 'POST', '/workspaces/{workspace_id}/availability', 'workspace_id', 'workspaces.write', "Set people's availability in this project",
     'Sets Available, Not available or Checking for one or several people of this project (1-200), with an optional internal note and date '
     'range; status null clears it. An absent note or date keeps what was saved. The status and the dates show on every client link of the '
     "project (the note stays internal); a client's earlier availability question is answered by it.", R('ProjectAvailabilityResult'), R('ProjectAvailabilitySet')),
]
for name, method, route, param, capability, summary, description, data, body in OPS:
    api['paths'].setdefault(route, {})[method.lower()] = operation(name, method, param, summary, description, data, body, capability)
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


path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
names = {op[0] for op in OPS}
catalog['tools'] = [t for t in catalog['tools'] if t['name'] not in names]
for name, method, route, param, capability, summary, description, data, body in OPS:
    props = {param: R('Id')}
    if body is not None:
        props.update({'idempotency_key': {'type': 'string', 'minLength': 16, 'maxLength': 200}, 'body': body})
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props)})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(data)
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    read = method == 'GET'
    catalog['tools'].append({'name': name, 'description': f'{summary}. {description}', 'operationId': name, 'http': {'method': method, 'path': route},
                             'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': read, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}})
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'project-availability']
symbols = {'list_project_availability': 'listProjectAvailability', 'set_project_availability': 'setProjectAvailability'}
parity['groups'].append({'id': 'project-availability', 'label': 'Project availability: Available / Not available / Checking per project person, note and dates',
                         'ui_sources': ['apps/web/components/availability/Availability.tsx', 'apps/web/components/availability/availability-store.ts'],
                         'operations': [{'operation': op, 'domain_symbol': symbol, 'domain_source': 'packages/central/src/project-availability.ts',
                                         'http_source': 'apps/web/lib/project-availability-http.ts'} for op, symbol in symbols.items()]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(names)}))
