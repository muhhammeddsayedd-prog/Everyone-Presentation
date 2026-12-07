"""Cycle 14, bulk casting (m66). Source generation only; idempotent (safe to run again on an updated file).

  cast_slot_bulk             POST /workspaces/{workspace_id}/assignment-batches  workspaces.write AND cast.read  a whole slot in one transaction
  set_assignment_notes_bulk  POST /workspaces/{workspace_id}/assignment-notes    workspaces.write                notes for up to 200 casting choices
  cast_slot   (journey)      POST /workspaces/{workspace_id}/slot-casting        workspaces.write AND cast.read  the same, worded for Claude
  set_notes   (journey)      POST /workspaces/{workspace_id}/notes               workspaces.write                the same, worded for Claude

cast_people and add_person keep their inputs; their descriptions now say what changed (one call per slot; add_person
with role_id/slot_id really places the person).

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
LANE = {'type': 'string', 'enum': ['shortlist', 'selection', 'final']}
NOTE = lambda what: {'anyOf': [{'type': 'string', 'maxLength': 65536}, {'type': 'null'}], 'description': f'{what}: trimmed; blank or null clears it. Leave out to keep it.'}
body = lambda props, required=(): {'type': 'object', 'additionalProperties': False, 'properties': props, **({'required': list(required)} if required else {})}

SCHEMAS = {
    'CastSlotPerson': {**body({
        'candidate_id': {**ID, 'description': 'The person in the library. Someone not yet in the presentation is added to it.'},
        'workspace_candidate_id': {**ID, 'description': 'Instead of candidate_id: the person in this presentation.'},
        'position': {'type': 'string', 'enum': ['option', 'main', 'backup'],
                     'description': 'At most one main per slot; a new Main moves the previous Main to Backup. Leave out to keep it (new people start as option, or backup in Final).'},
        'lane': {**LANE, 'description': 'shortlist only, selection (picked) or final (picked as Main or Backup). Leave out to keep it (new people start on the Shortlist).'},
        'sort_order': {'type': 'integer', 'minimum': 0, 'description': 'Order in the slot (0 first). Leave out to keep it; new people go last.'},
        'presentation_notes': NOTE('Note shown on the slide'),
        'internal_notes': NOTE('Private team note, never shown to the client'),
        'override_requirements': {'type': 'boolean', 'description': 'Only after the person agreed: place them although they do not fit the role requirements.'},
        'row_version': {'type': 'integer', 'minimum': 1, 'description': 'Optional: their casting choice\'s row_version you read; a newer one refuses with STALE_RESOURCE_VERSION.'},
    }), 'description': 'One person in a slot. Give candidate_id or workspace_candidate_id.'},
    'CastSlotBulk': {**body({
        'slot_id': {**ID, 'description': 'The slot (slot ids are in project_status).'},
        'role_id': {**ID, 'description': 'Instead of slot_id: the role. Its slot is chosen: where these people already are, then a slot without a Main when a Main is asked, then an empty slot, then the first slot.'},
        'people': {'type': 'array', 'maxItems': 50, 'items': R('CastSlotPerson'), 'description': 'Up to 50 people, each listed once.'},
        'lane': {**LANE, 'description': 'Lane for every listed person who has no lane of their own.'},
        'replace': {'type': 'boolean', 'default': False, 'description': 'true: take out every casting choice in this slot that is not listed (ask first). People stay in the library and the presentation.'},
        'remove_assignment_ids': {'type': 'array', 'maxItems': 200, 'items': ID, 'description': 'Casting choices in this slot to take out (ask first).'},
        'expected_slot_row_version': {'type': 'integer', 'minimum': 1, 'description': 'Optional: the slot row_version you read; a newer one refuses with STALE_RESOURCE_VERSION.'},
    }), 'description': 'A whole slot in one transaction: it all applies or nothing does.'},
    'CastSlotOutcome': body({'index': {'type': 'integer', 'minimum': 0}, 'candidate_id': ID, 'workspace_candidate_id': ID, 'assignment_id': ID,
                             'outcome': {'type': 'string', 'enum': ['created', 'updated', 'unchanged']}, 'added_to_presentation': {'type': 'boolean'}},
                            ['index', 'candidate_id', 'workspace_candidate_id', 'assignment_id', 'outcome', 'added_to_presentation']),
    'CastSlotBulkResult': {**body({'slot': R('Slot'), 'changed': {'type': 'boolean'}, 'people': {'type': 'array', 'items': R('CastSlotOutcome')},
                                   'removed_assignment_ids': {'type': 'array', 'items': ID}, 'demoted_assignment_ids': {'type': 'array', 'items': ID},
                                   'assignments': {'type': 'array', 'items': R('Assignment'), 'description': 'Every active casting choice in the slot now, in order.'}},
                                  ['slot', 'changed', 'people', 'removed_assignment_ids', 'demoted_assignment_ids', 'assignments']),
                           'description': 'The slot after the change: what happened to each listed person (by index), who was taken out or moved to Backup.'},
    'AssignmentNote': {**body({'assignment_id': ID, 'row_version': {'type': 'integer', 'minimum': 1, 'description': 'Optional: the row_version you read.'},
                               'presentation_notes': NOTE('Note shown on the slide'), 'internal_notes': NOTE('Private team note, never shown to the client')},
                              ['assignment_id']), 'description': 'Notes for one casting choice: give presentation_notes, internal_notes or both.'},
    'AssignmentNotesBulk': body({'notes': {'type': 'array', 'minItems': 1, 'maxItems': 200, 'items': R('AssignmentNote')}}, ['notes']),
    'AssignmentNotesBulkResult': body({'workspace_id': ID, 'changed_count': {'type': 'integer', 'minimum': 0}, 'assignments': {'type': 'array', 'items': R('Assignment')}},
                                      ['workspace_id', 'changed_count', 'assignments']),
}

P = {'name': 'workspace_id', 'in': 'path', 'required': True, 'schema': ID}
KEY = {'type': 'string', 'minLength': 16, 'maxLength': 200, 'description': 'Reuse it to retry the same change safely.'}
BOTH = 'workspaces.write AND cast.read'
# name, route, capability, symbol, domain source, http source, input, output, title, journey, destructive, description
OPS = [
    ('cast_slot_bulk', '/workspaces/{workspace_id}/assignment-batches', BOTH, 'castSlotBulk', 'packages/central/src/casting.ts', 'apps/web/lib/casting-http.ts',
     'CastSlotBulk', 'CastSlotBulkResult', 'Cast a whole slot', False, True,
     'A whole slot in one transaction: up to 50 people with position, lane, order and notes. People not yet in the presentation are added. '
     'One Main per slot (a new Main moves the previous one to Backup), one casting choice per person per slot. replace=true or remove_assignment_ids take '
     'casting choices out. Role requirements are checked for every new person first; those who do not fit are named and nothing changes. '
     'The same Idempotency-Key and body returns the first result.'),
    ('set_assignment_notes_bulk', '/workspaces/{workspace_id}/assignment-notes', 'workspaces.write', 'setAssignmentNotesBulk', 'packages/central/src/casting.ts',
     'apps/web/lib/casting-http.ts', 'AssignmentNotesBulk', 'AssignmentNotesBulkResult', 'Set notes on many casting choices', False, False,
     'Presentation and internal notes for up to 200 casting choices of one presentation, in one transaction: all are saved or none is.'),
    ('cast_slot', '/workspaces/{workspace_id}/slot-casting', BOTH, 'castSlot', 'apps/web/lib/journey/cast-bulk.ts', 'apps/web/lib/journey-http.ts',
     'CastSlotBulk', 'JourneyWriteResult', 'Cast a whole slot', True, True,
     'Fill or update a whole slot (or a role, whose slot is chosen for you) in ONE call: up to 50 people, each with position (main, backup, option), lane '
     '(shortlist, selection, final), order and notes. People not yet in the presentation are added. It all applies or nothing does, and repeating it with the '
     'same idempotency_key is safe. Prefer this over cast_people for more than a few people in one role. replace: true takes out everyone in the slot you did '
     'not list (ask first). If some people do not fit the role requirements it changes nothing and answers needs_confirmation naming them.'),
    ('set_notes', '/workspaces/{workspace_id}/notes', 'workspaces.write', 'setNotes', 'apps/web/lib/journey/cast-bulk.ts', 'apps/web/lib/journey-http.ts',
     'AssignmentNotesBulk', 'JourneyWriteResult', 'Set notes', True, False,
     'Notes for many people at once: up to 200 casting choices (assignment_id, from cast_slot, cast_people or project_status) with presentation_notes (on the '
     'slide) and/or internal_notes (team only). null clears a note. All are saved in one go or none is.'),
]

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
template = api['paths']['/workspaces/{workspace_id}/assignments']['post']


def envelope(data):
    return {'type': 'object', 'additionalProperties': False, 'properties': {'request_id': {'type': 'string'}, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}},
            'required': ['request_id', 'data']}


for name, route, capability, symbol, _source, _http, input_name, data_name, title, journey, _destructive, description in OPS:
    op = copy.deepcopy(template)
    op.update({'operationId': name, 'summary': title, 'description': description, 'tags': ['journey' if journey else 'workspaces'], 'x-capability': capability,
               'x-mcp-exposed': True, 'x-shared-service-operation': symbol, 'parameters': plain([P, {'$ref': '#/components/parameters/IdempotencyKey'}])})
    op['requestBody'] = {'required': True, 'content': {'application/json': {'schema': R(input_name)}}}
    op['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(R(data_name))}}},
                       **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    api['paths'].setdefault(route, {})['post'] = plain(op)

# The existing journeys, as they now behave.
CAST_PEOPLE = ('Place people in roles and lanes in one batch (Shortlist ⊇ Selection ⊇ Final). Each move puts a person in a role or, better, a slot (slot ids are in '
               'project_status) with a lane and a position: shortlist keeps them on the Shortlist only (it unpicks them from Selection and Final), selection picks them, '
               'final picks them as Main or Backup (Option is refused). Main replaces the slot\'s Main, who becomes Backup. remove: true with assignment_id takes a '
               'casting choice out (ask first). The moves are written slot by slot, one transaction per slot; for a whole role or slot with notes, cast_slot is '
               'simpler. Answers the new lane counts.')
ADD_PERSON = ('Add a person by hand: creates them with the given facts (never invent values), sets profile values and adds them to the presentation. With role_id or '
              'slot_id they are also placed there (on the Shortlist) in the same step. If they do not meet the role requirements it answers needs_confirmation.')
for route, text in [('/workspaces/{workspace_id}/casting-moves', CAST_PEOPLE), ('/workspaces/{workspace_id}/people', ADD_PERSON)]:
    api['paths'][route]['post']['description'] = text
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
for name, route, capability, symbol, _source, _http, input_name, data_name, title, journey, destructive, description in OPS:
    props = {'workspace_id': ID, 'body': R(input_name), 'idempotency_key': KEY}
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': ['workspace_id', 'body', 'idempotency_key']})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(R(data_name))
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    entry = {'name': name, 'title': title, **({'toolset': 'journey'} if journey else {}), 'description': description, 'operationId': name,
             'http': {'method': 'POST', 'path': route}, 'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
             'annotations': {'readOnlyHint': False, 'destructiveHint': destructive, 'idempotentHint': True, 'openWorldHint': False}}
    catalog['tools'].append(entry)
for tool in catalog['tools']:
    if tool['name'] == 'cast_people':
        tool['description'] = CAST_PEOPLE
    elif tool['name'] == 'add_person':
        tool['description'] = ADD_PERSON
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] not in ('casting-bulk', 'journey-casting-bulk')]
row = lambda op: {'operation': op[0], 'domain_symbol': op[3], 'domain_source': op[4], 'http_source': op[5]}
parity['groups'].append({'id': 'casting-bulk', 'label': 'Bulk casting: a whole slot, or notes for many casting choices, in one transaction (m66)',
                         'ui_sources': ['apps/web/lib/casting-http.ts'], 'operations': [row(op) for op in OPS if not op[9]]})
parity['groups'].append({'id': 'journey-casting-bulk', 'label': 'Journey bulk casting for Claude (cast a whole slot, set many notes)',
                         'ui_sources': ['apps/web/lib/journey-http.ts'], 'operations': [row(op) for op in OPS if op[9]]})
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tools': len(catalog['tools']), 'added': sorted(names)}))
