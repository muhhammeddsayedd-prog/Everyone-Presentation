"""c25 private projects (c25a/c25b/c25c): contract side. Source generation only; idempotent.

New operations (apps/web/lib/private-access-http.ts, packages/central/src/private-access.ts):
  get_my_access                GET  /me/access                                       signed-in
  transfer_project_ownership   POST /projects/{project_id}/owner                     projects.read AND workspaces.write  (owner or admin; SQL)
  note_project_open            POST /projects/{project_id}/opened                    signed-in  (guest activity, deduplicated 10 min)
  list_my_notifications        GET  /notifications                                   signed-in
  mark_notifications_read      POST /notifications/read                              signed-in
  admin_list_people            GET  /admin/people                                    projects.read  (admins only; SQL ADMIN_REQUIRED)
  admin_get_person             GET  /admin/people/{principal_id}                     projects.read
  admin_remove_person          POST /admin/people/{principal_id}/remove              projects.read AND workspaces.write
  admin_transfer_projects      POST /admin/people/{principal_id}/transfer-projects   projects.read AND workspaces.write
  admin_list_guests            GET  /admin/guests                                    projects.read

Changed: create_project takes owner_email and members (answer gains people); invitations answer delivery (added | link),
invite_url null when added, email_sent; access_expires_at optional (a guest defaults to 30 days, team never ends);
members list gains owner and per-member is_owner / can_transfer; folders gain hidden, shared_row_version and access;
groups gain can_manage; list_project_folders takes filter and sort; update_project_folder takes hidden;
start_presentation takes owner_email and members.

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


def read_source(path):
    return path.read_bytes().replace(CRLF, LF).decode('utf-8')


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
            if k == '$ref' and isinstance(v, str) and (v.startswith('#/components/schemas/') or v.startswith('#/$defs/')):
                found.add(v.rsplit('/', 1)[1])
            else:
                refs(v, found)
    elif isinstance(value, list):
        for v in value:
            refs(v, found)
    return found


plain = lambda value: json.loads(json.dumps(value))
R = lambda name: {'$ref': f'#/components/schemas/{name}'}
obj = lambda props, required=None: {'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props) if required is None else required}
nullable = lambda schema: {'anyOf': [schema, {'type': 'null'}]}
STAMP = {'type': 'string', 'format': 'date-time'}
NULL_STAMP = nullable(STAMP)
TEXT = {'type': 'string'}
NULL_TEXT = nullable(TEXT)
COUNT = {'type': 'integer', 'minimum': 0}
ROLE = {'type': 'string', 'enum': ['viewer', 'editor', 'manager']}
KIND = {'type': 'string', 'enum': ['internal', 'external'], 'description': 'internal = Team (organisation domain); external = Guest.'}
SCOPE_TYPE = {'type': 'string', 'enum': ['project', 'folder', 'presentation']}
DELIVERY = {'type': 'string', 'enum': ['added', 'link'],
            'description': 'added = a colleague with a Studio account got access at once (no link); link = a single-use invite link was made.'}
NAMED = obj({'id': R('Id'), 'name': TEXT})
EMAIL = {'type': 'string', 'maxLength': 254}
PAGE_PARAMS = [
    ('cursor', {'type': 'string', 'pattern': '^[1-9][0-9]{0,5}$'}, 'next_cursor of the previous page.'),
    ('limit', {'type': 'integer', 'minimum': 1, 'maximum': 100}, 'Page size (default 20 for notifications, 50 for people).'),
]

SCHEMAS = {
    'MyAccess': {**obj({'principal_id': R('Id'), 'kind': KIND, 'is_admin': {'type': 'boolean', 'description': 'One of the admins who see and manage every project.'}}),
                 'description': 'Who you are in Studio: Team or Guest, and whether you are an admin.'},
    'OwnershipTransferInput': {**obj({'principal_id': {**R('Id'), 'description': 'The new owner: an active team member (a Guest cannot own a project).'},
                                      'row_version': {**COUNT, 'description': 'owner.row_version from list_project_members (0 when the project has no owner).'}}),
                               'description': 'Hand the project to another team member. The owner or an admin. The old owner stays a manager.'},
    'ProjectOwner': {**obj({'principal_id': R('Id'), 'name': NULL_TEXT, 'row_version': {'type': 'integer', 'minimum': 1}}),
                     'description': 'Who owns the project. Send row_version with transfer_project_ownership.'},
    'NotificationDetail': {**obj({'role': ROLE, 'expires_at': NULL_STAMP, 'scope': nullable(obj({'type': SCOPE_TYPE, 'id': R('Id'), 'name': NULL_TEXT})),
                                  'scope_type': SCOPE_TYPE, 'scope_name': NULL_TEXT}, []),
                           'description': 'What the notice is about: the role given, when access ends, and the folder or presentation for scope notices.'},
    'UserNotification': {**obj({'id': R('Id'), 'kind': {'type': 'string', 'enum': ['access_added', 'access_removed', 'ownership_transferred', 'access_ending']},
                                'created_at': STAMP, 'read_at': NULL_STAMP, 'project': nullable(NAMED),
                                'actor': nullable(obj({'name': NULL_TEXT})), 'detail': R('NotificationDetail')}),
                         'description': 'One notice in your bell: access given or removed, ownership handed to you, or guest access ending within 3 days.'},
    'MarkNotificationsReadInput': {**obj({'ids': {'type': 'array', 'minItems': 1, 'maxItems': 200, 'items': R('Id')}, 'all': {'type': 'boolean', 'enum': [True]}}, []),
                                   'description': 'Send ids (1 to 200), or all: true. Not both.'},
    'UnreadCount': {**obj({'unread_count': COUNT}), 'description': 'Your unread notices after the change.'},
    'ProjectOpenResult': {**obj({'recorded': {'type': 'boolean', 'description': 'false for team members and for a repeat within 10 minutes.'}}),
                          'description': 'Whether a guest opening the project was recorded for the admin People page.'},
    'AdminPerson': {**obj({'principal_id': R('Id'), 'name': NULL_TEXT, 'email': TEXT, 'kind': KIND, 'is_admin': {'type': 'boolean'},
                           'last_active_at': NULL_STAMP, 'project_count': COUNT, 'owned_count': COUNT,
                           'guest_ends_at': {**NULL_STAMP, 'description': "A guest's earliest access end; null for team."}}),
                    'description': 'One person on the admin People page.'},
    'PersonAccessRow': {**obj({'type': SCOPE_TYPE, 'id': R('Id'), 'name': NULL_TEXT, 'role': ROLE,
                               'source': {'type': 'string', 'description': 'How it is held: creator, invitation, folder, domain, legacy, owner ...'},
                               'expires_at': NULL_STAMP, 'invited_by': nullable(obj({'id': R('Id'), 'name': NULL_TEXT})), 'is_owner': {'type': 'boolean'}}),
                        'description': 'One project, folder or presentation a person can open.'},
    'PersonActivity': {**obj({'kind': TEXT, 'at': STAMP, 'project': nullable(NAMED), 'presentation': nullable(obj({'id': R('Id'), 'title': TEXT}))}),
                       'description': 'Recent activity. For now only guests opening projects (kind project_open); presentation is null.'},
    'AdminPersonDetail': {**obj({'person': R('AdminPerson'), 'access': {'type': 'array', 'items': R('PersonAccessRow')},
                                 'activity': {'type': 'array', 'items': R('PersonActivity')}}),
                          'description': 'A person, everything they can open, and their last 50 activity rows.'},
    'AdminGuest': {**obj({'principal_id': R('Id'), 'name': NULL_TEXT, 'email': TEXT, 'last_active_at': NULL_STAMP,
                          'access': {'type': 'array', 'items': R('PersonAccessRow')}, 'last_opened_at': NULL_STAMP}),
                   'description': 'A guest with access to at least one project, folder or presentation.'},
    'AdminRemoveInput': {**obj({'transfer_to': {**R('Id'), 'description': 'The team member who takes the projects this person owns (required when they own any).'}}, []),
                         'description': 'End all of a person\'s access. Their account stays.'},
    'AdminRemoveResult': {**obj({'moved': COUNT, 'ended_projects': COUNT, 'ended_grants': COUNT}),
                          'description': 'moved = projects handed over; ended_projects = project memberships ended; ended_grants = folder/presentation access ended.'},
    'AdminTransferInput': {**obj({'to_principal_id': {**R('Id'), 'description': 'An active team member.'}}), 'description': 'Move every project a person owns.'},
    'MovedResult': {**obj({'moved': COUNT}), 'description': 'How many projects changed owner.'},
    'ProjectMemberInvite': {**obj({'email': EMAIL, 'role': ROLE,
                                   'access_expires_at': {**STAMP, 'description': "A guest's access end (leave out for 30 days). Team access never ends."}}, ['email', 'role']),
                            'description': 'One person to add while creating the project.'},
    'ProjectPerson': {**obj({'email': TEXT, 'delivery': DELIVERY, 'invitation_id': nullable(R('Id')),
                             'invite_url': {**nullable({'type': 'string', 'format': 'uri'}), 'description': 'For a link: the invite link, shown once. null when added.'},
                             'email_sent': {'type': 'boolean', 'description': 'For a link: whether the invite email went out.'}},
                            ['email', 'delivery', 'invitation_id', 'invite_url']),
                      'description': 'One person of a project created with people.'},
    'InviteResult': {**obj({'invitation': R('ProjectInvitation'), 'invite_url': {**nullable({'type': 'string', 'format': 'uri'}),
                                                                               'description': 'For a link: the invite link, shown once. null when added at once.'},
                            'delivery': DELIVERY, 'member': {**nullable(R('ProjectMember')), 'description': 'When added: the new member.'},
                            'email_sent': {'type': 'boolean', 'description': 'For a link: whether the invite email went out.'}},
                           ['invitation', 'invite_url', 'delivery']),
                     'description': 'A colleague with an account is added at once; anyone else gets a single-use link, emailed to them.'},
    'ScopeInviteResult': {**obj({'invitation': R('ScopeInvitation'), 'invite_url': {**nullable({'type': 'string', 'format': 'uri'}),
                                                                                   'description': 'For a link: the invite link, shown once. null when added at once.'},
                                 'delivery': DELIVERY, 'email_sent': {'type': 'boolean', 'description': 'For a link: whether the invite email went out.'}},
                                ['invitation', 'invite_url', 'delivery']),
                          'description': 'A colleague with an account is added at once; anyone else gets a single-use link, emailed to them.'},
    'ProjectFolderAccess': {**obj({'role': nullable(ROLE), 'source': NULL_TEXT, 'is_owner': {'type': 'boolean'},
                                   'owner': nullable(obj({'principal_id': R('Id'), 'name': NULL_TEXT})),
                                   'can_manage': {'type': 'boolean', 'description': 'Owner, manager or admin: invite, change roles, move in or out of a group.'},
                                   'can_archive': {'type': 'boolean', 'description': 'Owner or admin: archive or restore for everyone (others hide it for themselves).'}}),
                            'description': 'Your own access to this project.'},
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(read_source(path))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
project = schemas['Project']
schemas['ProjectWithPeople'] = plain({**copy.deepcopy(project), 'properties': {**project['properties'], 'people': {'type': 'array', 'maxItems': 20, 'items': R('ProjectPerson')}},
                                      'required': [*project['required'], 'people'],
                                      'description': 'The new project and its people (c25c: created with its owner and people in one step).'})
create = schemas['ProjectCreate']
create['properties']['owner_email'] = {**EMAIL, 'description': 'c25: the owner, an existing team account. Someone else needs an admin caller (who keeps only hidden admin access).'}
create['properties']['members'] = {'type': 'array', 'maxItems': 20, 'items': R('ProjectMemberInvite'),
                                   'description': 'c25: up to 20 people to add (a member repeating the owner is skipped).'}
invite = schemas['InviteCreate']
invite['required'] = ['email', 'role']
invite['properties']['access_expires_at'] = {**NULL_STAMP, 'description': "A guest's access end (future, within five years); leave out for 30 days. Team access never ends (sent values are ignored)."}
link = schemas['InvitationLink']
link['properties']['email_sent'] = {'type': 'boolean', 'description': 'c25: whether the invite email went out.'}
link['properties']['invite_url']['description'] = 'The invite link, shown once.'
member = schemas['ProjectMember']
member['properties']['is_owner'] = {'type': 'boolean', 'description': 'c25: the project owner.'}
member['properties']['can_transfer'] = {'type': 'boolean', 'description': 'c25: you may make this member the owner (transfer_project_ownership).'}
schemas['ProjectMembers']['properties']['owner'] = {**nullable(R('ProjectOwner')), 'description': 'c25: the owner (null when the project has none).'}
state = schemas['ProjectFolderState']
state['properties']['hidden'] = {'type': 'boolean', 'description': 'c25: hidden for you only (listed with filter=hidden).'}
state['properties']['shared_row_version'] = {**COUNT, 'description': 'c25: the shared row version (archive and group moves). Colour, pin, order and hidden are yours.'}
schemas['ProjectFolderItem']['properties']['access'] = R('ProjectFolderAccess')
schemas['ProjectGroup']['properties']['can_manage'] = {'type': 'boolean', 'description': 'c25: you may rename, archive and move projects in or out of this group.'}
schemas['ProjectFolderPatch']['properties']['hidden'] = {'type': 'boolean', 'description': 'c25: hide for me (or show again); nobody else is affected.'}
start = schemas['StartPresentationInput']
start['properties']['owner_email'] = {**EMAIL, 'description': 'c25, new project only: the owner, an existing team account (an admin can create a project for someone else).'}
start['properties']['members'] = {'type': 'array', 'maxItems': 20, 'description': 'c25, new project only: up to 20 people to add. Colleagues with an account are added at once; '
                                  'anyone else gets an invite link by email. A guest ends after access_days (default 30).',
                                  'items': obj({'email': EMAIL, 'role': ROLE, 'access_days': {'type': 'integer', 'minimum': 1, 'maximum': 1825},
                                                'access_expires_at': STAMP}, ['email', 'role'])}
people = schemas['InvitePeopleInput']
people['properties']['access_days'] = {'type': 'integer', 'minimum': 1, 'maximum': 1825, 'description': "A guest's access in days (default 30). Team access never ends."}
people['properties']['access_never_expires'] = {'type': 'boolean', 'description': 'Team-only: guests always have an end. Not with access_days.'}

for route, item in api['paths'].items():
    for method, op in item.items():
        if not isinstance(op, dict):
            continue
        name = op.get('operationId')
        success = next((r for c, r in op.get('responses', {}).items() if str(c).startswith('2')), None)
        data = success and success.get('content', {}).get('application/json', {}).get('schema', {}).get('properties', {})
        if name == 'create_project':
            data['data'] = {'anyOf': [R('Project'), R('ProjectWithPeople')], 'description': 'With owner_email or members: the project and its people.'}
        if name == 'invite_to_project':
            data['data'] = R('InviteResult')
        if name in ('invite_to_folder', 'invite_to_presentation'):
            data['data'] = R('ScopeInviteResult')
        if name == 'list_project_folders':
            op['parameters'] = [p for p in op['parameters'] if p.get('name') not in ('filter', 'sort')] + [
                {'name': 'filter', 'in': 'query', 'schema': {'type': 'string', 'enum': ['all', 'mine', 'shared', 'hidden']},
                 'description': 'c25: all (default, not hidden) | mine (I own) | shared (others\' projects) | hidden (hidden for me).'},
                {'name': 'sort', 'in': 'query', 'schema': {'type': 'string', 'enum': ['manual', 'last_edited', 'created', 'name', 'client']},
                 'description': 'c25: manual (default, my own order) | last_edited | created | name | client. Pinned first.'}]

template = api['paths']['/workspaces/{workspace_id}/scenes']['post']


def envelope(data, extra=None, required=None):
    props = {'request_id': {'type': 'string'}, **(extra or {}), 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}
    return obj(props, required or ['request_id', 'data'])


def operation(name, params, query, summary, description, output, body, capability, keyed):
    base = copy.deepcopy(template)
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['members'], 'x-capability': capability,
                 'x-mcp-exposed': True, 'x-shared-service-operation': name})
    base['parameters'] = ([{'name': p, 'in': 'path', 'required': True, 'schema': R('Id')} for p in params]
                          + [{'name': q, 'in': 'query', 'schema': s, 'description': d} for q, s, d in query]
                          + ([{'$ref': '#/components/parameters/IdempotencyKey'}] if keyed else []))
    if body is None:
        base.pop('requestBody', None)
    else:
        base['requestBody'] = {'required': True, 'content': {'application/json': {'schema': body}}}
    base['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': output}}},
                         **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    return plain(base)


MANAGE = 'projects.read AND workspaces.write'
SIGNED_IN = 'signed-in'
PAGED = lambda item, extra=None: envelope({'type': 'array', 'items': R(item)}, {**(extra or {}), 'page': R('Page')}, ['request_id', 'data', 'page', *list(extra or {})])
# name, method, route, params, query, title, summary, description, output, body, capability, keyed, symbol
OPS = [
    ('get_my_access', 'GET', '/me/access', [], [], 'My access', 'Read your own access',
     'Whether you are Team or a Guest, and whether you are one of the admins who see and manage every project.', envelope(R('MyAccess')), None, SIGNED_IN, False, 'getMyAccess'),
    ('transfer_project_ownership', 'POST', '/projects/{project_id}/owner', ['project_id'], [], 'Transfer ownership', 'Make another team member the project owner',
     'The owner or an admin hands the project to an active team member (a Guest cannot own a project). The old owner stays a manager. '
     'Send owner.row_version from list_project_members. Returns the members list.', envelope(R('ProjectMembers')), R('OwnershipTransferInput'), MANAGE, True, 'transferProjectOwnership'),
    ('note_project_open', 'POST', '/projects/{project_id}/opened', ['project_id'], [], 'Note project opened', 'Record that a guest opened a project',
     'Shown to admins on the People page. Recorded for guests only, at most once per 10 minutes; a no-op for team.', envelope(R('ProjectOpenResult')), None, SIGNED_IN, False, 'noteProjectOpen'),
    ('list_my_notifications', 'GET', '/notifications', [], [*PAGE_PARAMS, ('unread_only', {'type': 'boolean'}, 'Only unread notices.')], 'My notifications', 'List your notifications',
     'Your bell, newest first: access given or removed, ownership handed to you, guest access ending within 3 days. unread_count counts every unread notice.',
     PAGED('UserNotification', {'unread_count': COUNT}), None, SIGNED_IN, False, 'listMyNotifications'),
    ('mark_notifications_read', 'POST', '/notifications/read', [], [], 'Mark notifications read', 'Mark notifications read',
     'Send ids (1 to 200) or all: true. Returns your unread count.', envelope(R('UnreadCount')), R('MarkNotificationsReadInput'), SIGNED_IN, False, 'markNotificationsRead'),
    ('admin_list_people', 'GET', '/admin/people', [], [('q', {'type': 'string', 'maxLength': 200}, 'Matches name or email.'),
                                                      ('kind', {'type': 'string', 'enum': ['all', 'team', 'guest']}, 'all (default), team or guest.'), *PAGE_PARAMS],
     'People (admin)', 'List everyone with a Studio account (admins only)',
     'Team and guests with how many projects each can open and owns, when they were last active and when a guest\'s access ends.', PAGED('AdminPerson'), None, 'projects.read', False, 'adminListPeople'),
    ('admin_get_person', 'GET', '/admin/people/{principal_id}', ['principal_id'], [], 'Person (admin)', 'Read one person (admins only)',
     'Everything the person can open (projects, folders, presentations: role, how, until when, who invited them) and recent activity.',
     envelope(R('AdminPersonDetail')), None, 'projects.read', False, 'adminGetPerson'),
    ('admin_remove_person', 'POST', '/admin/people/{principal_id}/remove', ['principal_id'], [], 'Remove person (admin)', 'End all of a person\'s access (admins only)',
     'Ends every project membership, folder and presentation access and pending invitation of the person. Their account stays. '
     'If they own projects, name transfer_to (an active team member) or the call is refused with TRANSFER_TARGET_REQUIRED. Admins cannot be removed here.',
     envelope(R('AdminRemoveResult')), R('AdminRemoveInput'), MANAGE, True, 'adminRemovePerson'),
    ('admin_transfer_projects', 'POST', '/admin/people/{principal_id}/transfer-projects', ['principal_id'], [], 'Move projects (admin)', 'Move every project a person owns (admins only)',
     'Makes to_principal_id (an active team member) the owner of every project the person owns; they are added as manager where needed.',
     envelope(R('MovedResult')), R('AdminTransferInput'), MANAGE, True, 'adminTransferProjects'),
    ('admin_list_guests', 'GET', '/admin/guests', [], [*PAGE_PARAMS], 'Guests (admin)', 'List guests and what they can open (admins only)',
     'Every guest with access to at least one project, folder or presentation, with when they last opened something.', PAGED('AdminGuest'), None, 'projects.read', False, 'adminListGuests'),
]
for name, method, route, params, query, title, summary, description, output, body, capability, keyed, symbol in OPS:
    api['paths'].setdefault(route, {})[method.lower()] = operation(name, params, query, summary, description, output, body, capability, keyed)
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


operations = {op['operationId']: (m.upper(), p, op) for p, item in api['paths'].items() for m, op in item.items() if isinstance(op, dict) and 'operationId' in op}


def success_of(op):
    return next(r['content']['application/json']['schema'] for c, r in op['responses'].items() if str(c).startswith('2') and 'application/json' in r.get('content', {}))


path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(read_source(path))
names = {op[0] for op in OPS}
previous = {t['name']: t for t in catalog['tools']}
catalog['tools'] = [t for t in catalog['tools'] if t['name'] not in names]
DESTRUCTIVE = {'admin_remove_person'}
for name, method, route, params, query, title, summary, description, output, body, capability, keyed, symbol in OPS:
    props = {p: R('Id') for p in params}
    props.update({q: {**s, 'description': d} for q, s, d in query})
    if keyed:
        props['idempotency_key'] = {'type': 'string', 'minLength': 16, 'maxLength': 200}
    if body is not None:
        props['body'] = body
    required = [*params, *(['idempotency_key'] if keyed else []), *(['body'] if body is not None else [])]
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': required})
    input_schema['$defs'] = closure(refs(props))
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    read = method == 'GET'
    catalog['tools'].append({'name': name, 'title': previous.get(name, {}).get('title', title), 'description': f'{summary}. {description}', 'operationId': name,
                             'http': {'method': method, 'path': route}, 'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': read, 'destructiveHint': name in DESTRUCTIVE, 'idempotentHint': read or name == 'mark_notifications_read', 'openWorldHint': False}})

by_name = {t['name']: t for t in catalog['tools']}
# Changed operations: their envelopes and query inputs follow the OpenAPI.
for name in ['create_project', 'invite_to_project', 'invite_to_folder', 'invite_to_presentation']:
    tool = by_name[name]; out = converted(success_of(operations[name][2])); out['$defs'] = closure(refs(success_of(operations[name][2]))); tool['outputSchema'] = out
folders = by_name['list_project_folders']
for p in operations['list_project_folders'][2]['parameters']:
    if p.get('name') in ('filter', 'sort'):
        folders['inputSchema']['properties'][p['name']] = {**converted(p['schema']), 'description': p['description']}
# Every tool's $defs follow the OpenAPI components (closure over the names it already embeds, plus new references).
for tool in catalog['tools']:
    for side in ['inputSchema', 'outputSchema']:
        schema = tool[side]
        if '$defs' not in schema:
            continue
        own = {k: v for k, v in schema.items() if k != '$defs'}
        needed = refs(own) | set(schema['$defs'])
        if all(n in schemas for n in needed):
            schema['$defs'] = closure(needed)
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(read_source(path))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'private-access']
parity['groups'].append({'id': 'private-access', 'label': 'Private projects: my access, ownership transfer, the bell, guest activity and the admin People page',
                         'ui_sources': ['apps/web/components/access/access-api.ts', 'apps/web/components/access/MyAccess.tsx', 'apps/web/components/access/ProjectOpenNote.tsx',
                                        'apps/web/components/admin/AdminPeople.tsx', 'apps/web/components/members/ProjectMembers.tsx'],
                         'operations': [{'operation': op[0], 'domain_symbol': op[12], 'domain_source': 'packages/central/src/private-access.ts',
                                         'http_source': 'apps/web/lib/private-access-http.ts'} for op in OPS]})
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tools': len(catalog['tools']), 'operations': len(operations), 'added': sorted(names)}))
