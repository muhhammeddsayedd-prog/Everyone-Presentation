"""Cycle 13: the signed-in user's own profile (m51). Source generation only; idempotent.

  get_my_profile        GET   /me/profile         projects.read   own names, work details, sign-in account and photo state
  update_my_profile     PATCH /me/profile         projects.read   edit own fields or remove the photo (row_version + Idempotency-Key)
  set_my_profile_photo  PUT   /me/profile/photo   projects.read   set own photo from a PNG/JPEG/WebP image (base64, <= 2 MB)

GET /me/profile/photo streams the photo image for the top bar and the Profile page (display only, not a tool).

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import copy
import json
import re
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
FIELDS = {'display_name': 80, 'full_name': 120, 'job_title': 80, 'department': 80, 'phone': 40, 'location': 80, 'bio': 600}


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
maybe_text = lambda n: {'anyOf': [{'type': 'string', 'minLength': 1, 'maxLength': n}, {'type': 'null'}]}
patch_text = lambda n: {'anyOf': [{'type': 'string', 'maxLength': n}, {'type': 'null'}], 'description': f'Up to {n} characters; blank or null clears it.'}
plain = lambda value: json.loads(json.dumps(value))

SCHEMAS = {
    'UserProfile': {**obj({
        **{k: maybe_text(n) for k, n in FIELDS.items()},
        'email': {'anyOf': [STR, {'type': 'null'}], 'description': 'From the sign-in account; read-only.'},
        'provider': {'anyOf': [STR, {'type': 'null'}], 'description': 'Sign-in provider, e.g. google.'},
        'last_sign_in_at': MAYBE_STAMP,
        'google_picture_url': {'anyOf': [{'type': 'string', 'pattern': '^https://[a-z0-9-]+\\.googleusercontent\\.com/'}, {'type': 'null'}],
                               'description': 'The Google profile picture, shown through the app until the user sets a photo.'},
        'has_photo': {'type': 'boolean', 'description': 'True when the user set their own photo.'},
        'photo_updated_at': MAYBE_STAMP,
        'is_prefilled': {'type': 'boolean', 'description': 'True before the first save: names come from the Google sign-in.'},
        'row_version': {'type': 'integer', 'minimum': 0, 'description': '0 before the first save.'},
        'updated_at': MAYBE_STAMP}),
        'description': "The acting user's own profile. Display only; it never grants anything."},
    'UserProfilePatch': {**obj({
        'row_version': {'type': 'integer', 'minimum': 0, 'description': 'The row_version you read (0 before the first save); stale writes return 409.'},
        **{k: patch_text(n) for k, n in FIELDS.items()},
        'remove_photo': {'type': 'boolean', 'const': True, 'description': 'Remove the photo the user set (the Google picture shows again).'}}, ['row_version']),
        'minProperties': 2, 'description': 'Change any of the own profile fields. Phone: digits, spaces and + ( ) . / - only.'},
    'UserProfilePhotoInput': {**obj({
        'row_version': {'type': 'integer', 'minimum': 0, 'description': 'The row_version you read (0 before the first save).'},
        'image_base64': {'type': 'string', 'minLength': 4, 'maxLength': 2796208, 'pattern': '^[A-Za-z0-9+/]+={0,2}$',
                         'description': 'A PNG, JPEG or WebP image up to 2 MB, base64. It is cropped to a centred square and stored as a 512 px WebP.'}}),
        'description': 'Set the acting user\'s own profile photo.'},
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
    base.pop('parameters', None) if body is None else None
    if body is None:
        base.pop('requestBody', None)
    else:
        base['requestBody'] = {'required': True, 'content': {'application/json': {'schema': body}}}
    base['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(data)}}},
                         **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    return plain(base)


OPS = [
    ('get_my_profile', 'GET', '/me/profile', "Read the user's own profile",
     "The acting user's display name, full name, job title, department, phone, location and bio, their sign-in email and provider, and whether "
     "they set a photo. Before the first save the names come from the Google sign-in (is_prefilled is true).", R('UserProfile'), None),
    ('update_my_profile', 'PATCH', '/me/profile', "Update the user's own profile",
     "Change any of the acting user's own profile fields (blank or null clears one) or remove the photo they set. Own profile only; send the "
     "row_version you read.", R('UserProfile'), R('UserProfilePatch')),
    ('set_my_profile_photo', 'PUT', '/me/profile/photo', "Set the user's own profile photo",
     "Set the acting user's own profile photo from a PNG, JPEG or WebP image (base64, up to 2 MB). It is cropped to a centred square, stripped "
     "of metadata and stored as a 512 px WebP. Send the row_version you read.", R('UserProfile'), R('UserProfilePhotoInput')),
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
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'user-profile']
parity['groups'].append({'id': 'user-profile', 'label': "The signed-in user's own profile (names, work details, photo)",
                         'ui_sources': ['apps/web/components/profile/ProfileView.tsx', 'apps/web/components/shell/ProfileMenu.tsx'],
                         'operations': [{'operation': 'get_my_profile', 'domain_symbol': 'getUserProfile', 'domain_source': 'packages/central/src/user-profile.ts', 'http_source': 'apps/web/lib/user-profile-http.ts'},
                                        {'operation': 'update_my_profile', 'domain_symbol': 'updateUserProfile', 'domain_source': 'packages/central/src/user-profile.ts', 'http_source': 'apps/web/lib/user-profile-http.ts'},
                                        {'operation': 'set_my_profile_photo', 'domain_symbol': 'setUserProfilePhoto', 'domain_source': 'packages/central/src/user-profile.ts', 'http_source': 'apps/web/lib/user-profile-http.ts'}]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(names)}))
