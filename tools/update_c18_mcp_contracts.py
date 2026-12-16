"""c18 (Bring in cast), phase 4: Claude's journey tools and the folder hand-over routes. Source generation only; idempotent.

  bring_in_cast       POST /workspaces/{workspace_id}/cast-intake          cast.upload   ticket / start / finish / cancel
  check_cast_files    POST /cast-intake-tickets/{ticket_id}/check          cast.read     check the handed-over folder (reads)
  cast_intake_status  GET  /cast-intake-batches/{batch_id}                 cast.read     each tape's scan, photos added

  HTTP only (the script, with the ticket in X-EPS-Intake-Ticket; it acts as nobody):
  put_cast_intake_listing  PUT /cast-intake-tickets/listing
  get_cast_intake_targets  GET /cast-intake-tickets/targets

The phase-1 HTTP check (POST /cast-intake/check) is renamed check_cast_intake so the journey tool can keep the name.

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
body = lambda props, required=(): {'type': 'object', 'additionalProperties': False, 'properties': props, **({'required': list(required)} if required else {})}

DECISION = body({'ref': {'type': 'string', 'minLength': 1, 'maxLength': 1000, 'description': 'The row ref check_cast_files gave.'},
                 'action': {'type': 'string', 'enum': ['existing', 'new', 'skip']},
                 'candidate_id': {**ID, 'description': 'With existing: the library person (one of the row\'s options, or one you found with find_people).'},
                 'name': {'type': 'string', 'maxLength': 200, 'description': 'With new: the profile name (defaults to the folder or file name).'},
                 'name_ar': {'type': 'string', 'maxLength': 200}}, ['ref', 'action'])
LABEL = body({'from': {'type': 'string', 'maxLength': 1000}, 'label': {'type': 'string', 'maxLength': 200}}, ['from', 'label'])
SCHEMAS = {
    'CastIntakeDecision': DECISION,
    'BringInCastInput': body({
        'step': {'type': 'string', 'enum': ['ticket', 'start', 'finish', 'cancel'],
                 'description': 'ticket: a hand-over ticket and the scan command. start: create/add people and reserve uploads (repeat while more). '
                                'finish: complete what the script sent (repeat while more). cancel: close the hand-over.'},
        'ticket_id': ID,
        'decisions': {'type': 'array', 'maxItems': 5000, 'items': R('CastIntakeDecision'),
                      'description': 'With start: a decision for every check row; known and new rows default to existing and new (give skip to leave one out).'},
        'labels': {'anyOf': [{'type': 'string', 'enum': ['suggested', 'none']}, {'type': 'array', 'maxItems': 200, 'items': R('CastIntakeLabelChoice')}],
                   'description': 'Folder labels for new people: suggested (gender folders on, country off; the default), none, or the exact list to apply.'},
    }, ['step']),
    'CastIntakeLabelChoice': LABEL,
    'CheckCastFilesInput': body({'show': {'type': 'string', 'enum': ['default', 'check', 'new', 'known_new', 'known_nothing'],
                                          'description': 'One group, 200 rows from offset (default: every check row and the first 100 new and known-with-new-material rows).'},
                                 'offset': {'type': 'integer', 'minimum': 0}}),
    'CastIntakeTicketView': {'type': 'object', 'additionalProperties': True, 'required': ['ticket_id', 'status', 'files', 'expires_at'],
                             'description': 'c18: a folder hand-over as its holder sees it; targets only once the owner has started it.',
                             'properties': {'ticket_id': ID, 'workspace_id': ID, 'status': {'type': 'string', 'enum': ['waiting', 'listed', 'checked', 'started', 'finished', 'cancelled']},
                                            'batch_id': {'anyOf': [ID, {'type': 'null'}]}, 'files': {'type': 'integer'}, 'listed_at': {'anyOf': [STR, {'type': 'null'}]},
                                            'expires_at': STR, 'created_at': STR, 'targets': {'type': 'array', 'items': {'type': 'object'}}}},
    'CastIntakeListing': {'type': 'object', 'additionalProperties': False, 'required': ['files'],
                          'description': 'c18: the cast-folder script\'s listing: the check\'s files plus each photo\'s prepared JPEG original and thumbnail.',
                          'properties': {'version': {'type': 'integer', 'const': 1}, 'tool': {'type': 'string', 'maxLength': 100},
                                         'files': {'type': 'array', 'minItems': 1, 'maxItems': 5000, 'items': R('CastIntakeFile')},
                                         'photos': {'type': 'object', 'additionalProperties': R('CastIntakePreparedPhoto')}}},
    'CastIntakePreparedPhoto': body({'size_bytes': {'type': 'integer', 'minimum': 1, 'maximum': 5242880}, 'sha256': {'type': 'string', 'pattern': '^[a-f0-9]{64}$'},
                                     'width': {'type': 'integer', 'minimum': 1, 'maximum': 4096}, 'height': {'type': 'integer', 'minimum': 1, 'maximum': 4096},
                                     'thumb_size_bytes': {'type': 'integer', 'minimum': 1, 'maximum': 1048576}, 'thumb_sha256': {'type': 'string', 'pattern': '^[a-f0-9]{64}$'},
                                     'thumb_width': {'type': 'integer', 'minimum': 1, 'maximum': 1024}, 'thumb_height': {'type': 'integer', 'minimum': 1, 'maximum': 1024}},
                                    ['size_bytes', 'sha256', 'width', 'height', 'thumb_size_bytes', 'thumb_sha256', 'thumb_width', 'thumb_height']),
}

FLOW = ('Claude Code with a local cast folder: 1) bring_in_cast {step: ticket} gives a ticket and a scan command; run it (it sends names, sizes and '
        'fingerprints, never files). 2) check_cast_files {ticket_id}: who is known, new or to check. 3) bring_in_cast {step: start} with a decision '
        'for every check row (repeat while more). 4) run the upload command with the same ticket. 5) bring_in_cast {step: finish} (repeat while more). '
        '6) cast_intake_status {batch_id}. The ticket only hands over the listing and reads upload links; every change runs as the person.')
OPS = [
    ('bring_in_cast', 'POST', '/workspaces/{workspace_id}/cast-intake', 'workspace_id', 'cast.upload', 'bringInCast', 'BringInCastInput', False, True, 'Bring in cast from a folder',
     'Bring a local cast folder (person folders, tapes named after people, category folders) into a project and the library, uploading only what is new. ' + FLOW),
    ('check_cast_files', 'POST', '/cast-intake-tickets/{ticket_id}/check', 'ticket_id', 'cast.read', 'checkCastFiles', 'CheckCastFilesInput', True, False, 'Check a cast folder',
     'Check a handed-over cast folder against the library, person by person (known / new / check) and file by file (already there / new). Reads only; '
     'the result is kept on the ticket for bring_in_cast start. Check rows list their options: compare with view_person or contact_sheet before deciding.'),
    ('cast_intake_status', 'GET', '/cast-intake-batches/{batch_id}', 'batch_id', 'cast.read', 'castIntakeStatus', None, True, False, 'Cast folder progress',
     'A brought-in batch: each tape\'s scan (people with tapes join the project when it finishes) and the photos added.'),
]

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
check_op = api['paths']['/cast-intake/check']['post']
check_op['operationId'] = 'check_cast_intake'
check_op['description'] = check_op['description'].replace('the journey tool check_cast_files', 'the journey tool check_cast_files (ticket hand-over)')
write_template = api['paths']['/settings']['patch']; read_template = api['paths']['/settings']['get']
key_param = {'$ref': '#/components/parameters/IdempotencyKey'}
P = lambda name: {'name': name, 'in': 'path', 'required': True, 'schema': ID}


def envelope(data):
    return {'type': 'object', 'additionalProperties': False, 'properties': {'request_id': STR, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}},
            'required': ['request_id', 'data']}


for name, method, route, path_param, capability, symbol, input_name, read, keyed, title, description in OPS:
    template = read_template if method == 'GET' else write_template
    op = copy.deepcopy(template)
    params = [P(path_param)] + ([key_param] if keyed else [])
    op.update({'operationId': name, 'summary': title, 'description': description, 'tags': ['journey'], 'x-capability': capability, 'x-mcp-exposed': True,
               'x-shared-service-operation': symbol, 'parameters': plain(params)})
    if input_name: op['requestBody'] = {'required': True, 'content': {'application/json': {'schema': R(input_name)}}}
    else: op.pop('requestBody', None)
    op['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(R('JourneyWriteResult'))}}},
                       **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    api['paths'].setdefault(route, {})[method.lower()] = plain(op)

lookup = api['paths']['/invitations/lookup']['get']
ticket_header = {'name': 'X-EPS-Intake-Ticket', 'in': 'header', 'required': True, 'schema': {'type': 'string', 'pattern': '^cit_[A-Za-z0-9_-]{43}$'},
                 'description': 'The ticket bring_in_cast {step: ticket} returned (shown once; only its digest is stored).'}
for route, method, operation, summary, request in [
        ('/cast-intake-tickets/listing', 'put', 'put_cast_intake_listing', 'Hand over a cast folder listing (until it is checked)', R('CastIntakeListing')),
        ('/cast-intake-tickets/targets', 'get', 'get_cast_intake_targets', 'Read the upload targets of a started hand-over', None)]:
    op = {'operationId': operation, 'summary': summary, 'description': 'c18: Claude\'s cast-folder script, with a ticket that acts as nobody: it only hands over '
          'the listing and reads the upload links the person\'s own session saved.', 'tags': ['candidates'], 'x-capability': 'none (ticket)', 'x-mcp-exposed': False,
          'x-shared-service-operation': 'createCentralIntakeTicketHolder', 'security': [], 'parameters': [ticket_header],
          'responses': {'200': {'description': 'The hand-over', 'content': {'application/json': {'schema': envelope(R('CastIntakeTicketView'))}}},
                        **{k: copy.deepcopy(v) for k, v in lookup['responses'].items() if not str(k).startswith('2')}}}
    if request: op['requestBody'] = {'required': True, 'content': {'application/json': {'schema': request}}}
    api['paths'][route] = {method: plain(op)}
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
for name, method, route, path_param, capability, symbol, input_name, read, keyed, title, description in OPS:
    props = {path_param: ID}; required = [path_param]
    if input_name: props['body'] = R(input_name); required.append('body')
    if keyed:
        props['idempotency_key'] = {'type': 'string', 'minLength': 16, 'maxLength': 200, 'description': 'Reuse it to retry the same step safely.'}; required.append('idempotency_key')
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': required})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(R('JourneyWriteResult'))
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    catalog['tools'].append({'name': name, 'title': title, 'toolset': 'journey', 'description': description, 'operationId': name, 'http': {'method': method, 'path': route},
                             'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': read, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}})
excluded = catalog['excluded_operations']
for row in excluded:
    if row['operation_id'] == 'check_cast_files':
        row['operation_id'] = 'check_cast_intake'
        row['reason'] = 'c18 Bring in cast: the browser\'s folder check; Claude reaches the same shared check through the check_cast_files journey tool (ticket hand-over).'
for operation, reason in [('put_cast_intake_listing', 'c18: the cast-folder script\'s ticket route (no user session); Claude\'s side is bring_in_cast and check_cast_files.'),
                          ('get_cast_intake_targets', 'c18: the cast-folder script\'s ticket route (no user session); Claude\'s side is bring_in_cast.')]:
    if not any(row['operation_id'] == operation for row in excluded):
        excluded.append({'operation_id': operation, 'reason': reason})
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
ex = parity['excluded_operations']
if 'check_cast_files' in ex:
    entry = ex.pop('check_cast_files'); entry['implementation'] = 'journey_tool_check_cast_files'; ex['check_cast_intake'] = entry
for operation in ('put_cast_intake_listing', 'get_cast_intake_targets'):
    ex[operation] = {'implementation': 'cast_folder_script_ticket_route',
                     'reason': 'c18: Claude\'s cast-folder script hands over the listing and reads upload links with a ticket that acts as nobody; '
                               'every change runs in the person\'s own session through the bring_in_cast and check_cast_files journey tools.',
                     'introduced_m07': False, 'sources': ['apps/web/lib/intake-ticket-http.ts', 'packages/central/src/cast-intake.ts']}
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'journey-cast-intake']
parity['groups'].append({'id': 'journey-cast-intake', 'label': 'Bring in cast for Claude (local cast folders: hand-over ticket, check, start, finish, progress)',
                         'ui_sources': ['apps/web/lib/journey-http.ts', 'apps/web/components/cast-intake/CastIntakeSheet.tsx'],
                         'operations': [{'operation': op[0], 'domain_symbol': op[5], 'domain_source': 'apps/web/lib/journey/cast-intake.ts', 'http_source': 'apps/web/lib/journey-http.ts'} for op in OPS]})
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tools': len(catalog['tools']), 'added': sorted(names)}))
