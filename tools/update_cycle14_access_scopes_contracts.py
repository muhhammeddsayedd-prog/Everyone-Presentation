"""Cycle 14 work package G: invite scopes (m69g). Source generation only; idempotent.

  invite_to_folder           POST /folders/{group_id}/invitations               projects.read AND workspaces.write
  list_folder_access         GET  /folders/{group_id}/access                    projects.read
  invite_to_presentation     POST /presentation-series/{series_id}/invitations  projects.read AND workspaces.write  (view + comment only)
  list_presentation_access   GET  /presentation-series/{series_id}/access       projects.read
  revoke_access_grant        POST /access-grants/{grant_id}/revoke              projects.read AND workspaces.write
  revoke_scope_invitation    POST /scope-invitations/{invitation_id}/revoke     projects.read AND workspaces.write
  list_invite_scopes         GET  /projects/{project_id}/invite-scopes          projects.read
  list_shared_presentations  GET  /shared-presentations                         signed-in  (a presentation-only guest holds no capability)
  open_shared_presentation   POST /shared-presentations/{series_id}/open        signed-in
  accept_project_invitation  POST /invitations/accept                           signed-in  now accepts a project, folder or presentation link

Also: ProjectMember.source gains 'folder' and an optional via_folder (sent to the cycle-14 contract only).
Manager, email, single-use, expiry and audience rules are enforced by central SQL; the catalogue gate is preliminary.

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
NULL_STAMP = {'anyOf': [STAMP, {'type': 'null'}]}
ROLE = {'type': 'string', 'enum': ['viewer', 'editor', 'manager']}
STATUS = {'type': 'string', 'enum': ['pending', 'accepted', 'revoked', 'expired']}
KIND = {'type': 'string', 'enum': ['internal', 'external']}
plain = lambda value: json.loads(json.dumps(value))
NAMED = obj({'id': R('Id'), 'name': {'type': 'string'}})

SCHEMAS = {
    'ScopeRef': {**obj({'type': {'type': 'string', 'enum': ['folder', 'presentation']}, 'id': R('Id'), 'name': {'type': 'string'}}),
                 'description': 'folder = a group folder and every workspace in it; presentation = one client-facing presentation only.'},
    'ScopeInvitation': {**obj({
        'id': R('Id'), 'scope': R('ScopeRef'), 'email': {'type': 'string', 'maxLength': 254},
        'label': {'type': 'string', 'enum': ['team', 'guest'], 'description': 'team = an address at the organisation domain; guest = anyone else.'},
        'role': ROLE, 'access_expires_at': {**NULL_STAMP, 'description': "When the invitee's access will end; null = never."},
        'invite_expires_at': {**STAMP, 'description': 'When this link stops working (14 days after creation).'},
        'status': STATUS, 'message': {'anyOf': [{'type': 'string', 'maxLength': 1000}, {'type': 'null'}]},
        'invited_by': R('MemberPerson'), 'created_at': STAMP, 'accepted_at': NULL_STAMP, 'row_version': {'type': 'integer', 'minimum': 1}}),
        'description': 'A single-use folder or presentation invitation. Only the digest of its link token is stored.'},
    'ScopeInvitationLink': {**obj({'invitation': R('ScopeInvitation'), 'invite_url': {'type': 'string', 'format': 'uri',
                                   'description': 'The invite link, shown once. Copy it to the invitee; the app sends no email.'}}),
                            'description': 'The invitation and its copy-once link.'},
    'ScopePerson': {**obj({
        'grant_id': R('Id'), 'principal_id': R('Id'), 'name': {'type': 'string'}, 'email': {'anyOf': [{'type': 'string'}, {'type': 'null'}]},
        'kind': KIND, 'role': ROLE, 'expires_at': NULL_STAMP, 'status': {'type': 'string', 'enum': ['active', 'expired']},
        'invited_by': {'anyOf': [R('MemberPerson'), {'type': 'null'}]}, 'row_version': {'type': 'integer', 'minimum': 1},
        'is_self': {'type': 'boolean'}, 'can_revoke': {'type': 'boolean'}}),
        'description': 'Someone with access on this folder or presentation; remove it with revoke_access_grant.'},
    'ScopeAccess': {**obj({'scope': R('ScopeRef'), 'can_manage': {'type': 'boolean'}, 'people': {'type': 'array', 'items': R('ScopePerson')},
                           'invitations': {'type': 'array', 'items': R('ScopeInvitation')}}),
                    'description': 'Who has access on a folder or presentation, and pending invitations.'},
    'ScopeInvitationAccepted': {**obj({'scope': R('ScopeRef'), 'grant_id': R('Id'), 'role': ROLE, 'expires_at': NULL_STAMP, 'kind': KIND, 'invitation_id': R('Id')}),
                                'description': 'The folder or presentation access the invitation granted.'},
    'InviteScopes': {**obj({
        'folder': {'anyOf': [obj({'id': R('Id'), 'name': {'type': 'string'}, 'can_invite': {'type': 'boolean'}}), {'type': 'null'}],
                   'description': 'The group folder the project is filed in, if any.'},
        'workspace': obj({'id': R('Id'), 'name': {'type': 'string'}, 'can_invite': {'type': 'boolean'}}),
        'presentations': {'type': 'array', 'items': obj({'id': R('Id'), 'title': {'type': 'string'}, 'can_invite': {'type': 'boolean'}}),
                          'description': 'Client-facing presentations that can be shared with one person.'}}),
        'description': 'What the invite form offers: the folder, this workspace, or one presentation.'},
    'SharedPresentations': {**obj({'presentations': {'type': 'array', 'items': obj({
        'id': R('Id'), 'title': {'type': 'string'}, 'expires_at': NULL_STAMP, 'inviter_name': {'anyOf': [{'type': 'string'}, {'type': 'null'}]},
        'has_version': {'type': 'boolean', 'description': 'false until a ready version exists to view.'}})}}),
        'description': 'Presentations shared with you one by one.'},
    'SharedPresentationSession': {**obj({
        'access_token': {'type': 'string', 'description': 'Send as X-Review-Session to the review API. Browsers get it as an HttpOnly cookie instead.'},
        'expires_at': STAMP, 'series_id': R('Id'), 'version_id': {'anyOf': [R('Id'), {'type': 'null'}]}, 'download_enabled': {'type': 'boolean'},
        'display_name': {'anyOf': [{'type': 'string'}, {'type': 'null'}]}, 'guest_session_id': R('Id'),
        'feedback_visibility': {'type': 'string', 'enum': ['private', 'shared']}},
        ['expires_at', 'series_id', 'version_id', 'download_enabled', 'display_name', 'guest_session_id']),
        'description': 'A review session on one shared presentation: view it and give feedback.'},
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
member = schemas['ProjectMember']
member['properties']['source'] = {'type': 'string', 'enum': ['domain', 'invitation', 'legacy', 'creator', 'folder'],
                                  'description': 'folder = access that flows down from a folder; change it on the folder (m69g).'}
member['properties']['via_folder'] = {'anyOf': [plain(NAMED), {'type': 'null'}], 'description': 'The folder a folder-sourced membership comes from.'}
schemas['InvitationAcceptedAny'] = {'anyOf': [R('InvitationAccepted'), R('ScopeInvitationAccepted')],
                                    'description': 'A project membership (project_id) or folder/presentation access (scope).'}
template = api['paths']['/workspaces/{workspace_id}/scenes']['post']


def envelope(data):
    return obj({'request_id': {'type': 'string'}, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])


def operation(name, params, summary, description, data, body, capability, code='200', keyed=None):
    base = copy.deepcopy(template)
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['members'], 'x-capability': capability,
                 'x-mcp-exposed': True, 'x-shared-service-operation': name})
    keyed = body is not None if keyed is None else keyed
    base['parameters'] = [{'name': p, 'in': 'path', 'required': True, 'schema': R('Id')} for p in params] + ([{'$ref': '#/components/parameters/IdempotencyKey'}] if keyed else [])
    if body is None:
        base.pop('requestBody', None)
    else:
        base['requestBody'] = {'required': True, 'content': {'application/json': {'schema': body}}}
    base['responses'] = {code: {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(data)}}},
                         **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    return plain(base)


MANAGE = 'projects.read AND workspaces.write'
SIGNED_IN = 'signed-in'
# name, method, route, params, title, summary, description, data, body, code, capability
OPS = [
    ('invite_to_folder', 'POST', '/folders/{group_id}/invitations', ['group_id'], 'Invite to folder', 'Invite someone to a folder',
     'Gives one email address access to every workspace in a group folder (now and later) and their presentations, with a role and an access end. '
     'Returns the invitation and its single-use invite_url, shown once: copy it to the invitee (the app sends no email). Folder managers only.',
     R('ScopeInvitationLink'), R('InviteCreate'), '201', MANAGE),
    ('list_folder_access', 'GET', '/folders/{group_id}/access', ['group_id'], 'Folder access', 'List who has access to a folder',
     'People with access on the folder and pending folder invitations; each says whether you may remove it.', R('ScopeAccess'), None, '200', 'projects.read'),
    ('invite_to_presentation', 'POST', '/presentation-series/{series_id}/invitations', ['series_id'], 'Invite to presentation', 'Share one presentation with someone',
     'Lets one email address view and comment on this client-facing presentation only: no workspace, library, jobs or settings. Role must be viewer. '
     'Returns the invitation and its single-use invite_url, shown once.', R('ScopeInvitationLink'), R('InviteCreate'), '201', MANAGE),
    ('list_presentation_access', 'GET', '/presentation-series/{series_id}/access', ['series_id'], 'Presentation access', 'List who a presentation is shared with',
     'People this presentation is shared with one by one, and pending invitations.', R('ScopeAccess'), None, '200', 'projects.read'),
    ('revoke_access_grant', 'POST', '/access-grants/{grant_id}/revoke', ['grant_id'], 'Remove folder or presentation access', 'Remove folder or presentation access',
     'Removes one person\'s folder or presentation access at once (their open review sessions end too). The inviter or a manager. Send the row_version.',
     R('ScopeAccess'), R('MemberVersionInput'), '200', MANAGE),
    ('revoke_scope_invitation', 'POST', '/scope-invitations/{invitation_id}/revoke', ['invitation_id'], 'Withdraw folder or presentation invitation',
     'Withdraw a folder or presentation invitation', 'The inviter or a manager withdraws a pending invitation; its link stops working. Send the row_version.',
     R('ScopeInvitation'), R('MemberVersionInput'), '200', MANAGE),
    ('list_invite_scopes', 'GET', '/projects/{project_id}/invite-scopes', ['project_id'], 'Invite scopes', 'What you can invite someone to',
     'From a project: its folder, this workspace, or one client-facing presentation, each with whether you may invite to it.', R('InviteScopes'), None, '200', 'projects.read'),
    ('list_shared_presentations', 'GET', '/shared-presentations', [], 'Shared with me', 'List presentations shared with you',
     'Presentations shared with you one by one (not through a project or folder).', R('SharedPresentations'), None, '200', SIGNED_IN),
    ('open_shared_presentation', 'POST', '/shared-presentations/{series_id}/open', ['series_id'], 'Open shared presentation', 'Open a presentation shared with you',
     'Starts a review session on that one presentation. Send the returned access_token as X-Review-Session to the review API to view it and give feedback.',
     R('SharedPresentationSession'), None, '200', SIGNED_IN),
    ('accept_project_invitation', 'POST', '/invitations/accept', [], 'Accept invitation', 'Accept an invitation',
     'Accepts a project, folder or presentation invitation with the token from the invite link. The signed-in account\'s confirmed email must be the '
     'invited address; each link works once. The result names the project (project_id) or the folder/presentation (scope).',
     R('InvitationAcceptedAny'), R('InvitationAcceptInput'), '200', SIGNED_IN),
]
for name, method, route, params, title, summary, description, data, body, code, capability in OPS:
    api['paths'].setdefault(route, {})[method.lower()] = operation(name, params, summary, description, data, body, capability, code)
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
previous = {t['name']: t for t in catalog['tools']}
catalog['tools'] = [t for t in catalog['tools'] if t['name'] not in names]
DESTRUCTIVE = {'revoke_access_grant', 'revoke_scope_invitation'}
for name, method, route, params, title, summary, description, data, body, code, capability in OPS:
    props = {p: R('Id') for p in params}
    if body is not None:
        props.update({'idempotency_key': {'type': 'string', 'minLength': 16, 'maxLength': 200}, 'body': body})
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props)})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(data)
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    read = method == 'GET'
    tool = {'name': name, 'title': previous.get(name, {}).get('title', title), 'description': f'{summary}. {description}', 'operationId': name,
            'http': {'method': method, 'path': route}, 'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
            'annotations': {'readOnlyHint': read, 'destructiveHint': name in DESTRUCTIVE, 'idempotentHint': read, 'openWorldHint': False}}
    catalog['tools'].append(tool)
# Every tool that embeds ProjectMember gets the folder source and via_folder.
for tool in catalog['tools']:
    for side in ['inputSchema', 'outputSchema']:
        if 'ProjectMember' in tool[side].get('$defs', {}):
            tool[side]['$defs']['ProjectMember'] = converted(copy.deepcopy(member))
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'access-scopes']
symbols = {'invite_to_folder': 'inviteToScope', 'list_folder_access': 'listScopeAccess', 'invite_to_presentation': 'inviteToScope',
           'list_presentation_access': 'listScopeAccess', 'revoke_access_grant': 'revokeAccessGrant', 'revoke_scope_invitation': 'revokeScopeInvitation',
           'list_invite_scopes': 'listInviteScopes', 'list_shared_presentations': 'listSharedPresentations', 'open_shared_presentation': 'openSharedPresentation'}
parity['groups'].append({'id': 'access-scopes', 'label': 'Invite scopes: invite to a folder, a workspace or one presentation; list and remove access; presentations shared with me',
                         'ui_sources': ['apps/web/components/members/InviteForm.tsx', 'apps/web/components/members/ScopeAccess.tsx',
                                        'apps/web/components/members/SharedPresentations.tsx'],
                         'operations': [{'operation': op, 'domain_symbol': symbol, 'domain_source': 'packages/central/src/members.ts', 'http_source': 'apps/web/lib/access-http.ts'}
                                        for op, symbol in symbols.items()]})
for group in parity['groups']:
    for row in group['operations']:
        if row['operation'] == 'accept_project_invitation':
            row['http_source'] = 'apps/web/lib/access-http.ts'
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(names)}))
