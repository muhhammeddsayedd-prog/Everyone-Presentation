"""Cycle 13: the user's own Claude prompt memory (m52). Source generation only; idempotent.

  get_prompt_memory      GET   /me/prompt-memory   projects.read   recent values used in Claude prompt blanks
  update_prompt_memory   PATCH /me/prompt-memory   projects.read   remember values or clear them (own row only)

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import copy
import json
import re
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
KINDS = ['project', 'role', 'person', 'number', 'link']
REF_KEYS = ['project_id', 'workspace_id', 'role_id', 'candidate_id', 'link_id']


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
STAMP = {'type': 'string', 'format': 'date-time'}
MAYBE_STAMP = {'anyOf': [STAMP, {'type': 'null'}]}
KIND = {'type': 'string', 'enum': KINDS}
LABEL = {'type': 'string', 'minLength': 1, 'maxLength': 200, 'description': 'What goes into the prompt (a project or role name, a person, a number, who a link was made for).'}
REF = {'type': 'object', 'additionalProperties': False, 'properties': {k: R('Id') for k in REF_KEYS},
       'description': 'Ids used only to load the right roles and people later; never copied into a prompt.'}
plain = lambda value: json.loads(json.dumps(value))

SCHEMAS = {
    'PromptMemoryEntry': obj({'label': LABEL, 'ref': {'anyOf': [R('PromptMemoryRef'), {'type': 'null'}]}, 'used_at': STAMP}),
    'PromptMemoryRef': REF,
    'PromptMemory': {**obj({
        'entries': {'type': 'object', 'additionalProperties': False,
                    'properties': {k: {'type': 'array', 'maxItems': 5, 'items': R('PromptMemoryEntry')} for k in KINDS},
                    'description': 'Up to 5 values per kind, newest first.'},
        'row_version': {'type': 'integer', 'minimum': 0, 'description': '0 before the first save.'}, 'updated_at': MAYBE_STAMP}),
        'description': "The acting user's own recent prompt values. Suggestions only: they never fill a prompt by themselves and never grant anything."},
    'PromptMemoryValue': obj({'kind': KIND, 'label': LABEL, 'ref': {'anyOf': [R('PromptMemoryRef'), {'type': 'null'}]}}, ['kind', 'label']),
    'PromptMemoryPatch': {'oneOf': [
        obj({'row_version': {'type': 'integer', 'minimum': 0, 'description': 'The row_version you read (0 before the first save); stale writes return 409.'},
             'remember': {'type': 'array', 'minItems': 1, 'maxItems': 12, 'items': R('PromptMemoryValue'),
                          'description': 'Each value moves to the front of its kind; the same label and reference count once.'}}),
        obj({'row_version': {'type': 'integer', 'minimum': 0}, 'clear': {'type': 'boolean', 'const': True, 'description': 'Remove every remembered value.'}})],
        'description': 'Remember the values just used, or clear everything.'},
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
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['home'], 'x-capability': 'projects.read', 'x-mcp-exposed': True,
                 'x-shared-service-operation': name})
    base.pop('parameters', None)
    if body is None:
        base.pop('requestBody', None)
    else:
        base['requestBody'] = {'required': True, 'content': {'application/json': {'schema': body}}}
    base['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(data)}}},
                         **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    return plain(base)


OPS = [
    ('get_prompt_memory', 'GET', '/me/prompt-memory', "Read the user's recent prompt values",
     "The values the acting user last used to fill Claude prompt blanks (projects, roles, people, numbers, review links), up to 5 per kind, "
     "newest first. The prompt popup offers them as suggestions; row_version is 0 before anything was saved.", R('PromptMemory'), None),
    ('update_prompt_memory', 'PATCH', '/me/prompt-memory', "Remember or clear the user's prompt values",
     "Remember the values just used in a prompt (each moves to the front of its kind; 5 per kind are kept) or clear them all. "
     "Clearing also removes this operation's earlier replies. Own record only; send the row_version you read.", R('PromptMemory'), R('PromptMemoryPatch')),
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
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'prompt-memory']
parity['groups'].append({'id': 'prompt-memory', 'label': 'Claude prompt memory (recent values suggested in prompt blanks)',
                         'ui_sources': ['apps/web/components/claude-prompts/usePromptMemory.ts'],
                         'operations': [{'operation': 'get_prompt_memory', 'domain_symbol': 'getPromptMemory', 'domain_source': 'packages/central/src/prompt-memory.ts', 'http_source': 'apps/web/lib/home-http.ts'},
                                        {'operation': 'update_prompt_memory', 'domain_symbol': 'updatePromptMemory', 'domain_source': 'packages/central/src/prompt-memory.ts', 'http_source': 'apps/web/lib/home-http.ts'}]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(names)}))
