"""Cycle 13: project teams on the folders and view-only profiles of other people (m53). Source generation only; idempotent.

  list_project_teams   GET  /project-teams?project_ids=a,b   projects.read   creator + invited people of up to 100 projects
  get_person_profile   GET  /people/{principal_id}/profile   projects.read   another person's profile, view only (contacts included)

GET /people/{principal_id}/profile/photo streams that person's photo for the folders and the profile page (display only, not a tool).
The team leaves out accounts enrolled through the organisation's email domain. A profile is readable when the caller shares an
active project with that person, or both are organisation members; otherwise 404 PERSON_NOT_FOUND.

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
maybe_text = lambda n: {'anyOf': [{'type': 'string', 'minLength': 1, 'maxLength': n}, {'type': 'null'}]}
plain = lambda value: json.loads(json.dumps(value))
VERSION = {'anyOf': [{'type': 'string', 'pattern': '^(google|[0-9]{20})$'}, {'type': 'null'}],
           'description': 'Changes when the photo changes; pass it as ?v= on the photo URL. null when there is no photo.'}

SCHEMAS = {
    'TeamPerson': {**obj({
        'principal_id': R('Id'),
        'name': {'type': 'string', 'minLength': 1, 'maxLength': 120},
        'has_photo': {'type': 'boolean', 'description': 'True when GET /people/{principal_id}/profile/photo returns an image (their own photo or their Google picture).'},
        'photo_version': VERSION}),
        'description': 'One person on a project team.'},
    'ProjectTeam': {**obj({
        'project_id': R('Id'),
        'creator': {'anyOf': [R('TeamPerson'), {'type': 'null'}], 'description': 'Who created the project; null for projects older than creator tracking.'},
        'members': {'type': 'array', 'maxItems': 50, 'items': R('TeamPerson'), 'description': 'The creator first, then by name (at most 50).'},
        'total': {'type': 'integer', 'minimum': 0, 'description': 'Everyone on the team, also beyond the 50 listed.'}}),
        'description': 'A project team: the creator and the people invited to it. Accounts enrolled through the organisation domain are left out.'},
    'PersonProfile': {**obj({
        'principal_id': R('Id'),
        'is_self': {'type': 'boolean'},
        **{k: maybe_text(n) for k, n in FIELDS.items()},
        'email': {'anyOf': [STR, {'type': 'null'}], 'description': 'Their sign-in email.'},
        'has_photo': {'type': 'boolean'},
        'photo_version': VERSION,
        'google_picture_url': {'anyOf': [{'type': 'string', 'pattern': '^https://[a-z0-9-]+\\.googleusercontent\\.com/'}, {'type': 'null'}],
                               'description': 'Their Google picture while they have not set a photo (shown through the app).'}}),
        'description': "Another person's profile, view only. Display only; it never grants anything."},
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
template = api['paths']['/settings']['get']

IDS = {'type': 'string', 'minLength': 1, 'maxLength': 4000, 'pattern': '^[^,]+(,[^,]+){0,99}$'}
OPS = [
    ('list_project_teams', '/project-teams', None, [('project_ids', IDS, 'Comma-separated project ids (1 to 100). Projects you are not an active member of are left out.')],
     'List project teams', 'The creator and the invited people of each project, for the faces on the Projects page folders. Accounts enrolled '
     'through the organisation email domain are left out. Projects the caller is not an active member of are left out silently.',
     {'type': 'array', 'items': R('ProjectTeam')}),
    ('get_person_profile', '/people/{principal_id}/profile', 'principal_id', [],
     "Read another person's profile", "View only: their display and full name, job title, department, location, bio, phone and sign-in email, and "
     "whether they have a photo. Readable when you share an active project with them or you are both organisation members; otherwise 404 "
     "PERSON_NOT_FOUND. Before their first save the names come from their sign-in.", R('PersonProfile')),
]


def envelope(data):
    return obj({'request_id': STR, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])


for name, route, param, query, summary, description, data in OPS:
    base = copy.deepcopy(template)
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['profile'], 'x-capability': 'projects.read', 'x-mcp-exposed': True,
                 'x-shared-service-operation': name})
    parameters = [] if param is None else [{'name': param, 'in': 'path', 'required': True, 'schema': R('Id')}]
    parameters += [{'name': q, 'in': 'query', 'required': True, 'schema': s, 'description': d} for q, s, d in query]
    base['parameters'] = parameters
    base.pop('requestBody', None)
    base['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(data)}}},
                         **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    api['paths'].setdefault(route, {})['get'] = plain(base)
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
for name, route, param, query, summary, description, data in OPS:
    props = {} if param is None else {param: R('Id')}
    props.update({q: {**s, 'description': d} for q, s, d in query})
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props)})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(data)
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    catalog['tools'].append({'name': name, 'description': f'{summary}. {description}', 'operationId': name, 'http': {'method': 'GET', 'path': route}, 'capability': 'projects.read',
                             'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': True, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}})
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'project-teams']
parity['groups'].append({'id': 'project-teams', 'label': "Project teams on the folders and other people's profiles, view only",
                         'ui_sources': ['apps/web/components/projects/FolderTeam.tsx', 'apps/web/components/profile/PersonProfileView.tsx'],
                         'operations': [{'operation': 'list_project_teams', 'domain_symbol': 'listProjectTeams', 'domain_source': 'packages/central/src/project-teams.ts', 'http_source': 'apps/web/lib/project-teams-http.ts'},
                                        {'operation': 'get_person_profile', 'domain_symbol': 'getPersonProfile', 'domain_source': 'packages/central/src/project-teams.ts', 'http_source': 'apps/web/lib/project-teams-http.ts'}]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(names)}))
