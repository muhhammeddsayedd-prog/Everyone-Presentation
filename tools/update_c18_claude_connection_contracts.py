"""c18: whether the signed-in user's Claude is connected to the Studio (m81). Source generation only; idempotent.

  get_my_claude_connection  GET  /me/claude-connection  projects.read  own Claude connector use (m81 notes): connected + count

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
STR = {'type': 'string'}
plain = lambda value: json.loads(json.dumps(value))

SCHEMAS = {
    'ClaudeConnection': {**obj({
        'connected': {'type': 'boolean', 'description': 'True when a Claude connector signed in as the user has called the Studio through an enabled connector client in the last 60 days, and its sign-in has not expired.'},
        'sessions': {'type': 'integer', 'minimum': 0, 'maximum': 99, 'description': 'Claude connector sessions of this user seen calling the Studio in the last 60 days, capped at 99.'}}),
        'description': "Whether the acting user's Claude is connected to the Studio. The Studio notes each Claude connector call (at most every 5 minutes); this reads "
                       "the user's own notes only. Guidance only, it never grants anything. Removing the connector in Claude can still read as connected "
                       "until its sign-in expires or 60 days pass without use."},
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
get_template = api['paths']['/settings']['get']
patch_template = api['paths']['/settings']['patch']


def envelope(data):
    return obj({'request_id': STR, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])


def operation(template, name, summary, description, data, body=None):
    base = copy.deepcopy(template)
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['profile'], 'x-capability': 'projects.read', 'x-mcp-exposed': True,
                 'x-shared-service-operation': name})
    if body is None:
        base.pop('parameters', None)
        base.pop('requestBody', None)
    else:
        base['requestBody'] = {'required': True, 'content': {'application/json': {'schema': body}}}
    base['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(data)}}},
                         **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    return plain(base)


OPS = [
    ('get_my_claude_connection', 'GET', '/me/claude-connection', "Read whether the user's Claude is connected",
     "Whether the acting user's Claude connector has been calling the Studio (connected, and how many sessions). Own records only. "
     "The welcome guide and the account menu use it to show the Connect Claude steps.", R('ClaudeConnection'), None),
]
for name, method, route, summary, description, data, body in OPS:
    api['paths'].setdefault(route, {})[method.lower()] = operation(patch_template if body else get_template, name, summary, description, data, body)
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
for name, method, route, summary, description, data, body in OPS:
    if body is None:
        input_schema = {'type': 'object', 'additionalProperties': False, 'properties': {}, 'required': [], '$defs': {}}
    else:
        props = {'body': body, 'idempotency_key': {'type': 'string', 'minLength': 16, 'maxLength': 200}}
        input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': ['body', 'idempotency_key']})
        input_schema['$defs'] = closure(refs(props))
    output = envelope(data)
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    read = method == 'GET'
    catalog['tools'].append({'name': name, 'description': f'{summary}. {description}', 'operationId': name, 'http': {'method': method, 'path': route}, 'capability': 'projects.read',
                             'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': read, 'destructiveHint': False, 'idempotentHint': read, 'openWorldHint': False}})
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'claude-connection']
parity['groups'].append({'id': 'claude-connection', 'label': "Whether the signed-in user's Claude is connected to the Studio",
                         'ui_sources': ['apps/web/components/claude/useClaudeConnection.ts'],
                         'operations': [{'operation': 'get_my_claude_connection', 'domain_symbol': 'getClaudeConnection', 'domain_source': 'packages/central/src/claude-connection.ts', 'http_source': 'apps/web/lib/claude-connection-http.ts'}]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(names)}))
