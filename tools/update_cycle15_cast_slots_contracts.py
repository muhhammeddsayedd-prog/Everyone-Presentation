"""Cycle 15 (MCP speed, WP3): many slots in one call. Source generation only; idempotent (safe to run again).

  cast_slots_bulk  POST /workspaces/{workspace_id}/slot-batches  workspaces.write AND cast.read  up to 30 slots, each one
                   cast_slot_bulk (own transaction and idempotency key), answered per slot

cast_people (journey) keeps its input; its description says the slides are now written in one call.

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import copy
import json
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
CRLF = bytes([13, 10])
LF = bytes([10])


def write_source(path, value):
    previous = path.read_bytes()
    ending = CRLF if CRLF in previous else LF
    path.write_bytes(value.encode('utf-8').replace(CRLF, LF).replace(LF, ending))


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
ID = R('Id')
KEY = {'type': 'string', 'minLength': 16, 'maxLength': 200}
body = lambda props, required=(): {'type': 'object', 'additionalProperties': False, 'properties': props, **({'required': list(required)} if required else {})}

SCHEMAS = {
    'CastSlotsBulkGroup': {**body({
        'body': {**R('CastSlotBulk'), 'description': 'One slot, exactly as cast_slot_bulk takes it.'},
        'idempotency_key': {**KEY, 'description': 'This slot\'s own key: the same key and body returns the first result, also through cast_slot_bulk.'},
    }, ['body', 'idempotency_key']), 'description': 'One slot of the batch.'},
    'CastSlotsBulk': {**body({
        'groups': {'type': 'array', 'minItems': 1, 'maxItems': 30, 'items': R('CastSlotsBulkGroup'), 'description': 'Up to 30 slots, written in this order.'},
        'stop_on_error': {'type': 'boolean', 'default': True,
                          'description': 'true: the first refused slot (other than people who do not fit the role) stops the later slots, which answer skipped. '
                                         'false: every slot is tried.'},
    }, ['groups']), 'description': 'Many slots in one call. Each slot is its own transaction: a refused slot changes nothing of its own; the others are written.'},
    'CastSlotsBulkGroupError': body({'code': {'type': 'string'}, 'message': {'type': 'string'}, 'status': {'type': 'integer', 'minimum': 400, 'maximum': 599},
                                     'details': {'type': 'object'}}, ['code', 'message', 'status', 'details']),
    'CastSlotsBulkGroupResult': {**body({
        'index': {'type': 'integer', 'minimum': 0},
        'status': {'type': 'string', 'enum': ['ok', 'error', 'skipped']},
        'result': R('CastSlotBulkResult'),
        'error': R('CastSlotsBulkGroupError'),
    }, ['index', 'status']), 'description': 'ok with the slot result, error with the refusal (ROLE_REQUIREMENTS_NOT_MET names the people by index in details.people), or skipped.'},
    'CastSlotsBulkResult': body({'workspace_id': ID, 'groups': {'type': 'array', 'items': R('CastSlotsBulkGroupResult')}}, ['workspace_id', 'groups']),
}

P = {'name': 'workspace_id', 'in': 'path', 'required': True, 'schema': ID}
TOOL_KEY = {**KEY, 'description': 'Reuse it to retry the same change safely (each slot also carries its own key).'}
BOTH = 'workspaces.write AND cast.read'
OP = ('cast_slots_bulk', '/workspaces/{workspace_id}/slot-batches', BOTH, 'castSlotsBulk', 'packages/central/src/casting.ts', 'apps/web/lib/casting-http.ts',
      'CastSlotsBulk', 'CastSlotsBulkResult', 'Cast many slots', True,
      'Up to 30 slots in one call. Each slot is exactly one cast_slot_bulk (same rules, its own transaction and idempotency key) and is answered on its own: '
      'ok with the slot result, error with the refusal, or skipped after an earlier refusal when stop_on_error is true. People who do not fit the role '
      '(ROLE_REQUIREMENTS_NOT_MET) never stop the later slots.')

CAST_PEOPLE = ('Place people in roles and lanes in one batch (Shortlist ⊇ Selection ⊇ Final). Each move puts a person in a role or, better, a slot (slot ids are in '
               'project_status) with a lane and a position: shortlist keeps them on the Shortlist only (it unpicks them from Selection and Final), selection picks them, '
               'final picks them as Main or Backup (Option is refused). Main replaces the slot\'s Main, who becomes Backup. remove: true with assignment_id takes a '
               'casting choice out (ask first). All slides are written in one call, one transaction per slide; for a whole role or slot with notes, cast_slot is '
               'simpler. Answers the new lane counts.')

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
template = api['paths']['/workspaces/{workspace_id}/assignment-batches']['post']


def envelope(data):
    return {'type': 'object', 'additionalProperties': False, 'properties': {'request_id': {'type': 'string'}, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}},
            'required': ['request_id', 'data']}


name, route, capability, symbol, _source, _http, input_name, data_name, title, destructive, description = OP
op = copy.deepcopy(template)
op.update({'operationId': name, 'summary': title, 'description': description, 'tags': ['workspaces'], 'x-capability': capability,
           'x-mcp-exposed': True, 'x-shared-service-operation': symbol, 'parameters': plain([P, {'$ref': '#/components/parameters/IdempotencyKey'}])})
op['requestBody'] = {'required': True, 'content': {'application/json': {'schema': R(input_name)}}}
op['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(R(data_name))}}},
                   **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
api['paths'].setdefault(route, {})['post'] = plain(op)
api['paths']['/workspaces/{workspace_id}/casting-moves']['post']['description'] = CAST_PEOPLE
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
catalog['tools'] = [t for t in catalog['tools'] if t['name'] != name]
props = {'workspace_id': ID, 'body': R(input_name), 'idempotency_key': TOOL_KEY}
input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': ['workspace_id', 'body', 'idempotency_key']})
input_schema['$defs'] = closure(refs(props))
output = envelope(R(data_name))
output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
catalog['tools'].append({'name': name, 'title': title, 'description': description, 'operationId': name,
                         'http': {'method': 'POST', 'path': route}, 'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
                         'annotations': {'readOnlyHint': False, 'destructiveHint': destructive, 'idempotentHint': True, 'openWorldHint': False}})
for tool in catalog['tools']:
    if tool['name'] == 'cast_people':
        tool['description'] = CAST_PEOPLE
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'casting-bulk-slots']
parity['groups'].append({'id': 'casting-bulk-slots', 'label': 'Bulk casting: many slots in one call, each its own transaction (cycle 15)',
                         'ui_sources': ['apps/web/lib/casting-http.ts'],
                         'operations': [{'operation': name, 'domain_symbol': symbol, 'domain_source': OP[4], 'http_source': OP[5]}]})
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tools': len(catalog['tools']), 'added': name}))
