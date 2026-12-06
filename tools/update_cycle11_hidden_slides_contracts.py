"""Cycle 11: hidden slides (m49). Source generation only; idempotent.

  set_slides_hidden  POST /workspaces/{workspace_id}/slides/hidden  workspaces.write  hide or show slides (slots)

A hidden slide stays in the editor but is left out of every review and generated version, in every lane. The write sends
the WORKSPACE row_version and an Idempotency-Key and answers with the new row_version and the changed slots. The Slot
schema gains the read-only `hidden` flag.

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

SCHEMAS = {
    'SlidesHiddenSet': {**obj({'row_version': VERSION,
                               'slot_ids': {'type': 'array', 'minItems': 1, 'maxItems': 200, 'uniqueItems': True, 'items': R('Id'),
                                            'description': 'Active slots of the workspace (one slide each).'},
                               'hidden': {'type': 'boolean', 'description': 'true hides the slides, false shows them again.'}}),
                        'description': 'Hide or show slides. Hidden slides stay in the editor but are left out of every generated version, in every lane.'},
    'SlidesHiddenResult': {**obj({'workspace_id': R('Id'), 'workspace_row_version': {'type': 'integer', 'minimum': 1},
                                  'hidden': {'type': 'boolean'}, 'slots': {'type': 'array', 'items': R('Slot')}}),
                           'description': "The workspace's new row_version and the requested slots as they are now."},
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
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['slides'], 'x-capability': capability,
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
    ('set_slides_hidden', 'POST', '/workspaces/{workspace_id}/slides/hidden', 'workspace_id', 'workspaces.write', 'Hide or show slides',
     'Hides (hidden=true) or shows (hidden=false) slides, given as their slot ids. A hidden slide stays in the workspace and the editor, '
     'but every review and generated PDF/PPTX leaves it out, in the Shortlist, Selection and Final lanes alike; saved versions keep what they '
     'captured. Send the workspace row_version; the draft gets unpublished changes.', R('SlidesHiddenResult'), R('SlidesHiddenSet')),
]
for name, method, route, param, capability, summary, description, data, body in OPS:
    api['paths'].setdefault(route, {})[method.lower()] = operation(name, method, param, summary, description, data, body, capability)
slot = schemas['Slot']
slot['properties']['hidden'] = {'type': 'boolean', 'description': 'Hidden slide (m49): kept in the editor, left out of every generated version. Change it with set_slides_hidden.'}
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
    props = {param: R('Id'), 'idempotency_key': {'type': 'string', 'minLength': 16, 'maxLength': 200}, 'body': body}
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props)})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(data)
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    catalog['tools'].append({'name': name, 'description': f'{summary}. {description}', 'operationId': name, 'http': {'method': method, 'path': route},
                             'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': False, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}})
# Other tools that return a Slot carry the Slot definition in their own $defs: refresh it there too.
fresh = converted(copy.deepcopy(slot))
for tool in catalog['tools']:
    for schema in (tool.get('inputSchema', {}), tool.get('outputSchema', {})):
        if 'Slot' in schema.get('$defs', {}):
            schema['$defs']['Slot'] = copy.deepcopy(fresh)
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'slides-hidden']
parity['groups'].append({'id': 'slides-hidden', 'label': 'Hide or show slides: hidden slides stay in the editor and leave every generated version',
                         'ui_sources': ['apps/web/components/slide-editor/useSlideOrganizer.tsx', 'apps/web/components/slide-editor/copy-ops.ts'],
                         'operations': [{'operation': 'set_slides_hidden', 'domain_symbol': 'setSlidesHidden', 'domain_source': 'packages/central/src/copies.ts',
                                         'http_source': 'apps/web/lib/copies-http.ts'}]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(names)}))
