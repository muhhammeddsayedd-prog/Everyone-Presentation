"""Cycle 12 phase 4: project members and invitations (m46). Source generation only; idempotent.

  invite_to_project          POST   /projects/{project_id}/invitations             projects.read  invite by email (copy-once link)
  list_project_members       GET    /projects/{project_id}/members                 projects.read  members + pending invitations
  update_project_member      PATCH  /projects/{project_id}/members/{principal_id}  projects.read  role (managers) / access end (inviter or manager)
  revoke_project_member      DELETE /projects/{project_id}/members/{principal_id}  projects.read  remove access (inviter or manager)
  get_my_project_access      GET    /projects/{project_id}/access                  projects.read  the caller's own access (ended / revoked)
  revoke_project_invitation  POST   /invitations/{invitation_id}/revoke            projects.read  withdraw a pending invitation
  resend_project_invite      POST   /invitations/{invitation_id}/resend            projects.read  a new copy-once link (the old one stops)
  accept_project_invitation  POST   /invitations/accept                            projects.read  accept with the link token (UI: any signed-in user)
  (not MCP) lookup_project_invitation GET /invitations/lookup                      none           accept-page preview, token in X-Invite-Token

Manager/inviter/email rules are enforced by central SQL, so the catalogue gate is projects.read. Also adds the m46
org_domain_auto_project_access switch to the Settings schemas. Writes send an Idempotency-Key.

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
VERSION = {'type': 'integer', 'minimum': 1, 'description': 'The row_version you read; a stale value returns 409 STALE_RESOURCE_VERSION.'}
ROLE = {'type': 'string', 'enum': ['viewer', 'editor', 'manager']}
STATUS = {'type': 'string', 'enum': ['pending', 'accepted', 'revoked', 'expired']}
plain = lambda value: json.loads(json.dumps(value))
PERSON = obj({'id': R('Id'), 'name': {'type': 'string'}})

SCHEMAS = {
    'MemberPerson': {**PERSON, 'description': 'A person by id and display name.'},
    'ProjectInvitation': {**obj({
        'id': R('Id'), 'project_id': R('Id'), 'email': {'type': 'string', 'maxLength': 254},
        'label': {'type': 'string', 'enum': ['team', 'guest'], 'description': 'team = an address at the organisation domain; guest = anyone else.'},
        'role': ROLE, 'access_expires_at': {**NULL_STAMP, 'description': 'When the invitee\'s access will end; null = never.'},
        'invite_expires_at': {**STAMP, 'description': 'When this link stops working (14 days after creation or the last resend).'},
        'status': STATUS, 'message': {'anyOf': [{'type': 'string', 'maxLength': 1000}, {'type': 'null'}]},
        'invited_by': R('MemberPerson'), 'created_at': STAMP, 'accepted_at': NULL_STAMP, 'row_version': {'type': 'integer', 'minimum': 1}}),
        'description': 'A single-use project invitation. Only the digest of its link token is stored.'},
    'InvitationLink': {**obj({'invitation': R('ProjectInvitation'), 'invite_url': {'type': 'string', 'format': 'uri',
                              'description': 'The invite link, shown once. Copy it to the invitee; the app sends no email.'}}),
                       'description': 'The invitation and its copy-once link.'},
    'ProjectMember': {**obj({
        'principal_id': R('Id'), 'name': {'type': 'string'}, 'email': {'anyOf': [{'type': 'string'}, {'type': 'null'}], 'description': 'Visible to managers and to the member themselves.'},
        'kind': {'type': 'string', 'enum': ['internal', 'external'], 'description': 'internal = Team (organisation domain); external = Guest.'},
        'role': ROLE, 'expires_at': {**NULL_STAMP, 'description': 'Access end; null = never.'}, 'status': {'type': 'string', 'enum': ['active', 'expired']},
        'source': {'type': 'string', 'enum': ['domain', 'invitation', 'legacy', 'creator']},
        'invited_by': {'anyOf': [R('MemberPerson'), {'type': 'null'}]}, 'last_active_at': NULL_STAMP, 'row_version': {'type': 'integer', 'minimum': 1},
        'is_self': {'type': 'boolean'}, 'can_change_role': {'type': 'boolean'}, 'can_change_expiry': {'type': 'boolean'}, 'can_revoke': {'type': 'boolean'}}),
        'description': 'A project member with what the caller may change.'},
    'ProjectMembers': {**obj({'project_id': R('Id'), 'can_manage': {'type': 'boolean'}, 'members': {'type': 'array', 'items': R('ProjectMember')},
                              'invitations': {'type': 'array', 'items': R('ProjectInvitation')}}),
                       'description': 'Members and pending invitations (all for managers; the caller\'s own otherwise).'},
    'InviteCreate': {**obj({'email': {'type': 'string', 'maxLength': 254}, 'role': ROLE,
                            'access_expires_at': {**NULL_STAMP, 'description': 'Access end (future, within five years) or null for never.'},
                            'message': {'anyOf': [{'type': 'string', 'maxLength': 1000}, {'type': 'null'}], 'description': 'Optional note shown on the accept page.'}},
                           ['email', 'role', 'access_expires_at']),
                     'description': 'Invite one email address. A pending invitation for the same address is replaced.'},
    'MemberPatch': {**obj({'row_version': VERSION, 'role': ROLE, 'expires_at': {**NULL_STAMP, 'description': 'New access end, or null for never.'}}, ['row_version']),
                    'minProperties': 2, 'description': 'Change the role (managers) and/or the access end (the inviter or a manager).'},
    'MemberVersionInput': {**obj({'row_version': VERSION}), 'description': 'The row_version you read.'},
    'InvitationAcceptInput': {**obj({'token': {'type': 'string', 'pattern': '^[A-Za-z0-9_-]{43}$', 'description': 'The token from the invite link.'}}),
                              'description': 'Accept with the signed-in account whose confirmed email is the invited address.'},
    'InvitationAccepted': {**obj({'project_id': R('Id'), 'role': ROLE, 'expires_at': NULL_STAMP, 'kind': {'type': 'string', 'enum': ['internal', 'external']},
                                  'invitation_id': R('Id')}), 'description': 'The membership the invitation granted.'},
    'InvitationPreview': {**obj({'project': obj({'id': R('Id'), 'name': {'type': 'string'}}), 'inviter_name': {'type': 'string'}, 'role': ROLE,
                                 'label': {'type': 'string', 'enum': ['team', 'guest']}, 'email_hint': {'type': 'string'}, 'access_expires_at': NULL_STAMP,
                                 'invite_expires_at': STAMP, 'status': STATUS, 'message': {'anyOf': [{'type': 'string'}, {'type': 'null'}]},
                                 'signed_in': {'type': 'boolean'}, 'email_matches': {'anyOf': [{'type': 'boolean'}, {'type': 'null'}]}}),
                          'description': 'What the accept page shows to anyone holding the link.'},
    'MyProjectAccess': {**obj({'project_id': R('Id'), 'status': {'type': 'string', 'enum': ['active', 'expired', 'revoked', 'none']},
                               'project_name': {'type': 'string'}, 'role': ROLE, 'expires_at': NULL_STAMP, 'inviter': {'anyOf': [R('MemberPerson'), {'type': 'null'}]}},
                              ['project_id', 'status']),
                        'description': "The caller's own access to a project (none: never a member)."},
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
AUTO = {'type': 'boolean', 'description': 'm46: true = confirmed organisation-domain members join every project automatically; false stops new automatic memberships (existing ones stay).'}
for name in ['Settings', 'SettingsPatch']:
    schemas[name]['properties']['org_domain_auto_project_access'] = plain(AUTO)
template = api['paths']['/workspaces/{workspace_id}/scenes']['post']


def envelope(data):
    return obj({'request_id': {'type': 'string'}, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])


def operation(name, params, summary, description, data, body, capability, exposed=True, code='200'):
    base = copy.deepcopy(template)
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['members'], 'x-capability': capability,
                 'x-mcp-exposed': exposed, 'x-shared-service-operation': name})
    base['parameters'] = [{'name': p, 'in': 'path', 'required': True, 'schema': R('Id')} for p in params] + ([] if body is None else [{'$ref': '#/components/parameters/IdempotencyKey'}])
    if body is None:
        base.pop('requestBody', None)
    else:
        base['requestBody'] = {'required': True, 'content': {'application/json': {'schema': body}}}
    base['responses'] = {code: {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(data)}}},
                         **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    return plain(base)


OPS = [
    ('invite_to_project', 'POST', '/projects/{project_id}/invitations', ['project_id'], 'Invite someone to a project',
     'Project managers invite one email address with a role (viewer, editor or manager) and an access end (or null for never). Returns the invitation '
     'and its single-use invite_url, shown once: copy it to the invitee (the app sends no email). The link expires after 14 days. Addresses at the '
     'organisation domain are labelled Team, others Guest; Guests get building rights inside invited projects only, never the talent library.',
     R('InvitationLink'), R('InviteCreate'), '201'),
    ('list_project_members', 'GET', '/projects/{project_id}/members', ['project_id'], 'List project members',
     'Members with Team/Guest kind, role, access end (or never), who invited them and last activity (managers see emails, inviters and activity), '
     'plus pending invitations. Each member says whether the caller may change the role, the access end or remove them.', R('ProjectMembers'), None, '200'),
    ('update_project_member', 'PATCH', '/projects/{project_id}/members/{principal_id}', ['project_id', 'principal_id'], 'Change a member\'s role or access end',
     'Managers change roles; the person who invited the member or a manager changes when access ends (null = never). Nobody changes their own access. '
     'Send the member row_version.', R('ProjectMembers'), R('MemberPatch'), '200'),
    ('revoke_project_member', 'DELETE', '/projects/{project_id}/members/{principal_id}', ['project_id', 'principal_id'], 'Remove a member',
     'The person who invited the member or a manager removes their access to this project. Send the member row_version.', R('ProjectMembers'), R('MemberVersionInput'), '200'),
    ('get_my_project_access', 'GET', '/projects/{project_id}/access', ['project_id'], 'Read your own access to a project',
     'Whether your access is active, ended (with the date and who to ask) or removed.', R('MyProjectAccess'), None, '200'),
    ('revoke_project_invitation', 'POST', '/invitations/{invitation_id}/revoke', ['invitation_id'], 'Withdraw an invitation',
     'The inviter or a manager withdraws a pending invitation; its link stops working. Send the invitation row_version.', R('ProjectInvitation'), R('MemberVersionInput'), '200'),
    ('resend_project_invite', 'POST', '/invitations/{invitation_id}/resend', ['invitation_id'], 'Get a new invite link',
     'Rotates the invitation link: the old link stops working, a new single-use invite_url is returned once and the 14 days start again.',
     R('InvitationLink'), R('MemberVersionInput'), '200'),
    ('accept_project_invitation', 'POST', '/invitations/accept', [], 'Accept a project invitation',
     'Accepts with the token from the invite link. The signed-in account\'s confirmed email must be the invited address; each link works once.',
     R('InvitationAccepted'), R('InvitationAcceptInput'), '200'),
]
for name, method, route, params, summary, description, data, body, code in OPS:
    api['paths'].setdefault(route, {})[method.lower()] = operation(name, params, summary, description, data, body, 'projects.read', True, code)
lookup = operation('lookup_project_invitation', [], 'Preview an invitation', 'The accept page preview: project, inviter, role and dates. The link token travels '
                   'only in the X-Invite-Token header (never the URL). Works before sign-in.', R('InvitationPreview'), None, 'none', False, '200')
lookup['parameters'] = [{'name': 'X-Invite-Token', 'in': 'header', 'required': True, 'schema': {'type': 'string', 'pattern': '^[A-Za-z0-9_-]{43}$'}}]
api['paths'].setdefault('/invitations/lookup', {})['get'] = lookup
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
for name, method, route, params, summary, description, data, body, code in OPS:
    props = {p: R('Id') for p in params}
    if body is not None:
        props.update({'idempotency_key': {'type': 'string', 'minLength': 16, 'maxLength': 200}, 'body': body})
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props)})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(data)
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    read = method == 'GET'
    catalog['tools'].append({'name': name, 'description': f'{summary}. {description}', 'operationId': name, 'http': {'method': method, 'path': route},
                             'capability': 'projects.read', 'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': read, 'destructiveHint': name in ('revoke_project_member', 'revoke_project_invitation'),
                                             'idempotentHint': read, 'openWorldHint': False}})
# Tools that already carry the Settings schemas get the m46 field too.
for tool in catalog['tools']:
    for side in ['inputSchema', 'outputSchema']:
        for definition in list(tool[side].get('$defs', {})):
            if definition in ('Settings', 'SettingsPatch'):
                tool[side]['$defs'][definition] = converted(copy.deepcopy(schemas[definition]))
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'members']
parity['excluded_operations']['lookup_project_invitation'] = {
    'implementation': 'pre_sign_in_invitation_preview',
    'reason': 'Read before anyone signs in (the accept page); the bearer is the single-use link token in X-Invite-Token, not a delegated user.',
    'introduced_m07': False, 'sources': ['apps/web/lib/members-http.ts']}
symbols = {'invite_to_project': 'inviteToProject', 'list_project_members': 'listProjectMembers', 'update_project_member': 'updateProjectMember',
           'revoke_project_member': 'revokeProjectMember', 'get_my_project_access': 'getMyProjectAccess', 'revoke_project_invitation': 'revokeInvitation',
           'resend_project_invite': 'resendInvitation', 'accept_project_invitation': 'acceptInvitation'}
parity['groups'].append({'id': 'members', 'label': 'Project members: invite by copy-link, accept, list, change role or access end, remove, withdraw or renew an invitation',
                         'ui_sources': ['apps/web/components/members/ProjectMembers.tsx', 'apps/web/components/members/InviteForm.tsx',
                                        'apps/web/components/members/InviteAccept.tsx', 'apps/web/components/members/AccessEnded.tsx'],
                         'operations': [{'operation': op, 'domain_symbol': symbol, 'domain_source': 'packages/central/src/members.ts', 'http_source': 'apps/web/lib/members-http.ts'}
                                        for op, symbol in symbols.items()]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(names)}))
