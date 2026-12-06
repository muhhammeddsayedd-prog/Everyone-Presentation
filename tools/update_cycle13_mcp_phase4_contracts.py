"""Cycle 13, MCP journey layer phase 4 (docs/mcp-journey-layer-plan.md). Source generation only; idempotent.

Nine journey writes (apps/web/lib/journey/writes-*.ts), each composed from existing operations with one idempotency
key per step, served over /api/v1 and MCP. Member writes get a write gate: projects.read AND workspaces.write
(accept_project_invitation stays projects.read: the invitee is not a member yet).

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
IDS = lambda most: {'type': 'array', 'items': ID, 'minItems': 1, 'maxItems': most}
body = lambda props, required=(): {'type': 'object', 'additionalProperties': False, 'properties': props, **({'required': list(required)} if required else {})}

SCHEMAS = {
    'JourneyWriteResult': {'type': 'object', 'additionalProperties': True, 'required': ['summary', 'next_actions'],
                           'properties': {'summary': STR, 'next_actions': {'type': 'array', 'items': R('NextAction')}, 'status': STR},
                           'description': 'What changed, in words, plus ready-to-send next steps. status needs_confirmation means nothing destructive was applied yet.'},
    'StartPresentationInput': body({'project_id': ID, 'name': {'type': 'string', 'minLength': 1, 'maxLength': 200}, 'client_id': ID,
                                    'presentation_type': {'type': 'string', 'default': 'casting'}, 'lane': LANE,
                                    'brief_text': {'type': 'string', 'minLength': 1, 'maxLength': 60000, 'description': 'The breakdown or brief as text (read it from the attached file first).'}}),
    'RoleChange': {'type': 'object', 'additionalProperties': True, 'required': ['action'], 'properties': {
        'action': {'type': 'string', 'enum': ['add', 'update', 'resolve_questions', 'set_headcount', 'archive']}, 'role_id': ID,
        'name': STR, 'headcount': {'type': 'integer', 'minimum': 0, 'maximum': 200}, 'requirements': OBJ, 'cast_filters': OBJ, 'presentation_note': {'anyOf': [STR, {'type': 'null'}]},
        'field_paths': {'type': 'array', 'items': STR, 'description': 'resolve_questions: which open questions; all when omitted.'}}},
    'AdjustRolesInput': body({'changes': {'type': 'array', 'minItems': 1, 'maxItems': 20, 'items': R('RoleChange')},
                              'confirm_token': {'type': 'string', 'description': 'From a needs_confirmation answer, after the person agreed to the removal.'}}, ['changes']),
    'AddPersonInput': body({'facts': {'type': 'object', 'required': ['name'], 'properties': {'name': {'type': 'string', 'minLength': 1}}, 'additionalProperties': True,
                                      'description': 'name plus any of casting_id, age_or_range, stated_gender, height_measurements, languages, accents, skills_experience, city, previous_projects_roles, classification. Never invent values.'},
                            'profile': {'type': 'object', 'description': 'Structured profile values by key (see find_operations name=update_candidate_profile).'},
                            'role_id': ID, 'slot_id': ID, 'override_requirements': {'type': 'boolean'}}, ['facts']),
    'CastingMove': {'type': 'object', 'additionalProperties': False, 'properties': {
        'candidate_id': ID, 'workspace_candidate_id': ID, 'role_id': ID, 'slot_id': ID, 'lane': LANE,
        'position': {'type': 'string', 'enum': ['main', 'backup', 'option']}, 'override_requirements': {'type': 'boolean'},
        'remove': {'type': 'boolean', 'description': 'true with assignment_id takes the casting choice out.'}, 'assignment_id': ID}},
    'CastPeopleInput': body({'moves': {'type': 'array', 'minItems': 1, 'maxItems': 30, 'items': R('CastingMove')}}, ['moves']),
    'SetPictureInput': body({'candidate_id': ID, 'photo_id': ID, 'frame_asset_id': ID, 'candidate_media_id': ID, 'timestamp_ms': {'type': 'integer', 'minimum': 0},
                             'crop': {'anyOf': [{'type': 'string', 'enum': ['auto']}, OBJ], 'description': "'auto' or {focal_x, focal_y, zoom}."}}, ['candidate_id']),
    'OrganiseSlidesInput': body({'hide_slot_ids': IDS(200), 'show_slot_ids': IDS(200), 'role_order': IDS(200)}),
    'ShareWithClientInput': body({'action': {'type': 'string', 'enum': ['create', 'hold', 'release', 'rotate', 'revoke'], 'default': 'create'}, 'lane': LANE, 'link_id': ID,
                                  'label': {'type': 'string', 'maxLength': 120}, 'expires_in_days': {'type': 'integer', 'minimum': 1, 'maximum': 180, 'default': 30},
                                  'never_expires': {'type': 'boolean'}, 'downloads': {'type': 'boolean'}, 'feedback_visibility': {'type': 'string', 'enum': ['private', 'shared']},
                                  'reason': {'type': 'string', 'maxLength': 500}}),
    'InvitePeopleInput': body({'emails': {'type': 'array', 'minItems': 1, 'maxItems': 20, 'items': {'type': 'string', 'maxLength': 254}},
                               'role': {'type': 'string', 'enum': ['viewer', 'editor', 'manager']}, 'access_days': {'type': 'integer', 'minimum': 1, 'maximum': 1825},
                               'access_never_expires': {'type': 'boolean'}, 'message': {'type': 'string', 'maxLength': 1000}}, ['emails', 'role']),
    'ReplyToClientInput': body({'assignment_id': ID, 'comment': {'type': 'string', 'minLength': 1, 'maxLength': 2000}, 'reply_to': ID,
                                'visibility': {'type': 'string', 'enum': ['internal', 'external']}, 'staff_pick': {'anyOf': [{'type': 'string', 'enum': ['like', 'dislike']}, {'type': 'null'}]},
                                'availability': {'type': 'string', 'enum': ['available', 'not_available', 'checking']}, 'note': {'type': 'string', 'maxLength': 1000},
                                'row_version': {'type': 'integer', 'minimum': 1}}, ['assignment_id']),
}

P = lambda name: {'name': name, 'in': 'path', 'required': True, 'schema': ID}
OPS = [
    ('start_presentation', 'POST', '/presentations', None, 'workspaces.write', 'startPresentation', 'apps/web/lib/journey/writes-setup.ts', 'StartPresentationInput', False, 'Start a presentation',
     'Start a presentation: creates the project (or continues project_id) and its workspace, and with brief_text reads the brief into roles. '
     'Paste the brief\'s text (read the attached file first). Then wait_for_job, then project_status.'),
    ('adjust_roles', 'POST', '/workspaces/{workspace_id}/role-changes', 'workspace_id', 'workspaces.write', 'adjustRoles', 'apps/web/lib/journey/writes-setup.ts', 'AdjustRolesInput', True, 'Adjust roles',
     'Change roles in one batch: add, update (name, requirements, cast filters, note), resolve open questions, set headcount, archive. Removing a role or slots first answers '
     'needs_confirmation with who would be removed and a confirm_token; ask the person, then send the same changes with confirm_token.'),
    ('add_person', 'POST', '/workspaces/{workspace_id}/people', 'workspace_id', 'workspaces.write AND cast.read', 'addPerson', 'apps/web/lib/journey/writes-setup.ts', 'AddPersonInput', False, 'Add a person',
     'Add a person by hand: creates them with the given facts (never invent values), sets profile values, adds them to the presentation and, with role_id or slot_id, '
     'places them. If they do not meet the role requirements it answers needs_confirmation.'),
    ('cast_people', 'POST', '/workspaces/{workspace_id}/casting-moves', 'workspace_id', 'workspaces.write AND cast.read', 'castPeople', 'apps/web/lib/journey/writes-casting.ts', 'CastPeopleInput', True, 'Cast people',
     'Place people in roles and lanes in one batch: each move puts a person in a role or slot, in Shortlist, Selection (picked) or Final, as Main, Backup or Option, '
     'or removes a casting choice (remove: true with assignment_id). Answers the new lane counts.'),
    ('set_picture', 'PUT', '/workspaces/{workspace_id}/picture', 'workspace_id', 'workspaces.write AND cast.read', 'setPicture', 'apps/web/lib/journey/writes-casting.ts', 'SetPictureInput', False, 'Set a picture',
     'Choose a person\'s picture in this presentation: a photo (photo_id), a frame (frame_asset_id) or a moment in a tape (candidate_media_id + timestamp_ms, extracted first), '
     'with optional framing. Look at the options with contact_sheet candidate_id first.'),
    ('organise_slides', 'POST', '/workspaces/{workspace_id}/slide-changes', 'workspace_id', 'workspaces.write', 'organiseSlides', 'apps/web/lib/journey/writes-casting.ts', 'OrganiseSlidesInput', False, 'Organise slides',
     'Hide or show slides (by slot id) and reorder the roles. Hidden slides stay in the workspace but leave every review link and download.'),
    ('share_with_client', 'POST', '/workspaces/{workspace_id}/client-links', 'workspace_id', 'review_links.manage', 'shareWithClient', 'apps/web/lib/journey/writes-sharing.ts', 'ShareWithClientInput', True, 'Share with client',
     'Live client links for a lane: create one (default 30 days, up to 180, or never_expires) and get its URL to send; or hold (freeze what the client sees), release, rotate '
     '(new address) or revoke a link. Clients like, dislike, comment and answer availability per person; read it with review_digest.'),
    ('invite_people', 'POST', '/projects/{project_id}/invitation-batches', 'project_id', 'projects.read AND workspaces.write', 'invitePeople', 'apps/web/lib/journey/writes-sharing.ts', 'InvitePeopleInput', False, 'Invite people',
     'Invite up to 20 email addresses to a project as viewer, editor or manager, with access for access_days or access_never_expires. Everyone addresses join the team; others are guests.'),
    ('reply_to_client', 'POST', '/presentation-series/{series_id}/client-replies', 'series_id', 'workspaces.write', 'replyToClient', 'apps/web/lib/journey/writes-sharing.ts', 'ReplyToClientInput', False, 'Reply to client',
     'Answer client feedback on a person: a comment or reply (reply_to a comment id; external is visible to guests), a staff like/dislike, or an availability answer. Use review_digest first.'),
]
MEMBER_WRITES = ['invite_to_project', 'update_project_member', 'revoke_project_member', 'revoke_project_invitation', 'resend_project_invite']

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
template = api['paths']['/settings']['patch']
key_param = {'$ref': '#/components/parameters/IdempotencyKey'}


def envelope(data):
    return {'type': 'object', 'additionalProperties': False, 'properties': {'request_id': STR, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}},
            'required': ['request_id', 'data']}


for name, method, route, path_param, capability, symbol, source, input_name, destructive, title, description in OPS:
    op = copy.deepcopy(template)
    op.update({'operationId': name, 'summary': title, 'description': description, 'tags': ['journey'], 'x-capability': capability, 'x-mcp-exposed': True,
               'x-shared-service-operation': symbol, 'parameters': plain(([P(path_param)] if path_param else []) + [key_param]),
               'requestBody': {'required': True, 'content': {'application/json': {'schema': R(input_name)}}}})
    op['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(R('JourneyWriteResult'))}}},
                       **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    api['paths'].setdefault(route, {})[method.lower()] = plain(op)
operations = {op['operationId']: op for item in api['paths'].values() for op in item.values() if isinstance(op, dict) and 'operationId' in op}
for name in MEMBER_WRITES:
    operations[name]['x-capability'] = 'projects.read AND workspaces.write'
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
for tool in catalog['tools']:
    if tool['name'] in MEMBER_WRITES:
        tool['capability'] = 'projects.read AND workspaces.write'
for name, method, route, path_param, capability, symbol, source, input_name, destructive, title, description in OPS:
    props = {**({path_param: ID} if path_param else {}), 'body': R(input_name),
             'idempotency_key': {'type': 'string', 'minLength': 16, 'maxLength': 200, 'description': 'Reuse it to retry the same change safely; each step keeps its own derived key.'}}
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': [*([path_param] if path_param else []), 'body', 'idempotency_key']})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(R('JourneyWriteResult'))
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    catalog['tools'].append({'name': name, 'title': title, 'toolset': 'journey', 'description': description, 'operationId': name, 'http': {'method': method, 'path': route},
                             'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': False, 'destructiveHint': destructive, 'idempotentHint': True, 'openWorldHint': name == 'start_presentation'}})
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'journey-writes']
parity['groups'].append({'id': 'journey-writes', 'label': 'Journey changes for Claude (start, roles, people, casting, pictures, slides, client links, invitations, replies)',
                         'ui_sources': ['apps/web/lib/journey-http.ts'],
                         'operations': [{'operation': op[0], 'domain_symbol': op[5], 'domain_source': op[6], 'http_source': 'apps/web/lib/journey-http.ts'} for op in OPS]})
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tools': len(catalog['tools']), 'journey_writes': sorted(names)}))
