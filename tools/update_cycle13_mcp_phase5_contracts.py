"""Cycle 13, MCP journey layer phase 5 (docs/mcp-journey-layer-plan.md). Source generation only; idempotent.

  export         POST /workspaces/{workspace_id}/exports   presentations.generate   PDF / PowerPoint / Keynote + download link
  check_export   GET  /export-checks                       workspaces.read          slide outline, freshness, slide pictures
  bring_in_file  POST /workspaces/{workspace_id}/files     workspaces.write         import from a shared link, or the upload page

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import copy
import json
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
            if k == '$ref' and isinstance(v, str) and v.startswith(('#/components/schemas/', '#/$defs/')):
                found.add(v.rsplit('/', 1)[1])
            else:
                refs(v, found)
    elif isinstance(value, list):
        for v in value:
            refs(v, found)
    return found


R = lambda name: {'$ref': f'#/components/schemas/{name}'}
plain = lambda value: json.loads(json.dumps(value))
STR = {'type': 'string'}
ID = R('Id')
OBJ = {'type': 'object'}
LANE = {'type': 'string', 'enum': ['shortlist', 'selection', 'final']}
body = lambda props, required=(): {'type': 'object', 'additionalProperties': False, 'properties': props, **({'required': list(required)} if required else {})}

SCHEMAS = {
    'ExportInput': body({'lane': LANE, 'format': {'type': 'string', 'enum': ['pdf', 'pptx', 'keynote'], 'default': 'pdf'}}),
    'BringInFileInput': body({'kind': {'type': 'string', 'enum': ['breakdown', 'logo', 'agency_logo', 'video', 'supporting_file']},
                              'link': {'type': 'string', 'minLength': 8, 'maxLength': 2048, 'description': 'A Google Drive ("anyone with the link"), Dropbox or public https link to the file. Leave out to get the upload page instead.'},
                              'candidate_id': {**ID, 'description': 'The person a tape or supporting file belongs to (a tape without it becomes a new person).'}}, ['kind']),
    'CheckExportResult': {'type': 'object', 'additionalProperties': True, 'required': ['summary', 'next_actions', 'version', 'slides', 'image'],
                          'properties': {'summary': STR, 'next_actions': {'type': 'array', 'items': R('NextAction')}, 'version': OBJ, 'up_to_date': {'anyOf': [{'type': 'boolean'}, {'type': 'null'}]},
                                         'slides': {'type': 'array', 'items': OBJ}, 'missing_pictures': {'type': 'array', 'items': STR}, 'current_issues': {'type': 'array', 'items': OBJ},
                                         'legend': {'type': 'array', 'items': OBJ}, 'image': {'anyOf': [R('JourneyImage'), {'type': 'null'}]}}},
}

P = lambda name: {'name': name, 'in': 'path', 'required': True, 'schema': ID}
Q = lambda name, schema: {'name': name, 'in': 'query', 'required': False, 'schema': schema}
OPS = [
    ('export', 'POST', '/workspaces/{workspace_id}/exports', 'workspace_id', 'presentations.generate', 'exportPresentation', 'apps/web/lib/journey/export.ts',
     'ExportInput', 'JourneyWriteResult', None, False, 'Export',
     'Download a lane at any time as PDF, PowerPoint or Keynote (lane defaults to selection, format to pdf). Measures and renders when needed, reuses what is already rendered, '
     'and answers a download link to give the person (it opens for anyone signed in to Studio who may see the project). If it says pending, wait_for_job, then call export again with the same key.'),
    ('check_export', 'GET', '/export-checks', None, 'workspaces.read', 'checkExport', 'apps/web/lib/journey/export.ts', None, 'CheckExportResult',
     [Q('version_id', ID), Q('workspace_id', ID), Q('lane', LANE), Q('pictures', {'type': 'boolean', 'default': True})], True, 'Check an export',
     'What the client will see in an exported version: slide by slide (person, role, fields), people without a picture, whether the presentation changed since, '
     'and the slides\' pictures as one image. Give version_id, or workspace_id with a lane for its latest export.'),
    ('bring_in_file', 'POST', '/workspaces/{workspace_id}/files', 'workspace_id', 'workspaces.write', 'bringInFile', 'apps/web/lib/journey/files.ts', 'BringInFileInput', 'JourneyWriteResult', None, False,
     'Bring in a file',
     'Import a file someone shared by link: a breakdown (PDF, Word, text; then read into roles), a client or agency logo, a tape (scanned into a person, up to 100 MB), '
     'or a supporting file for a person. Files attached in this chat cannot be sent here: ask for a Google Drive or Dropbox link, or leave out link to get the Studio upload page.'),
]

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
write_template = api['paths']['/settings']['patch']; read_template = api['paths']['/settings']['get']
key_param = {'$ref': '#/components/parameters/IdempotencyKey'}


def envelope(data):
    return {'type': 'object', 'additionalProperties': False, 'properties': {'request_id': STR, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}},
            'required': ['request_id', 'data']}


for name, method, route, path_param, capability, symbol, source, input_name, data_name, query, read, title, description in OPS:
    template = read_template if read else write_template
    op = copy.deepcopy(template)
    params = ([P(path_param)] if path_param else []) + (query or []) + ([] if read else [key_param])
    op.update({'operationId': name, 'summary': title, 'description': description, 'tags': ['journey'], 'x-capability': capability, 'x-mcp-exposed': True,
               'x-shared-service-operation': symbol, 'parameters': plain(params)})
    if read: op.pop('requestBody', None)
    else: op['requestBody'] = {'required': True, 'content': {'application/json': {'schema': R(input_name)}}}
    op['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(R(data_name))}}},
                       **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    api['paths'].setdefault(route, {})[method.lower()] = plain(op)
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
for name, method, route, path_param, capability, symbol, source, input_name, data_name, query, read, title, description in OPS:
    if read:
        props = {p['name']: p['schema'] for p in query}; required = []
    else:
        props = {**({path_param: ID} if path_param else {}), 'body': R(input_name),
                 'idempotency_key': {'type': 'string', 'minLength': 16, 'maxLength': 200, 'description': 'Reuse it to retry the same change safely.'}}
        required = [*([path_param] if path_param else []), 'body', 'idempotency_key']
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': required})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(R(data_name))
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    catalog['tools'].append({'name': name, 'title': title, 'toolset': 'journey', 'description': description, 'operationId': name, 'http': {'method': method, 'path': route},
                             'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': read, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': name == 'bring_in_file'}})
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'journey-files-export']
parity['groups'].append({'id': 'journey-files-export', 'label': 'Journey files and export for Claude (export, check an export, import a shared file)',
                         'ui_sources': ['apps/web/lib/journey-http.ts'],
                         'operations': [{'operation': op[0], 'domain_symbol': op[5], 'domain_source': op[6], 'http_source': 'apps/web/lib/journey-http.ts'} for op in OPS]})
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tools': len(catalog['tools']), 'added': sorted(names)}))
