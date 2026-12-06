"""Cycle 13, MCP journey layer phase 3 (docs/mcp-journey-layer-plan.md). Source generation only; idempotent.

Seven journey reads, composed from existing operations (apps/web/lib/journey/*), served over /api/v1 and MCP:
  find_project     GET /journey/projects                       projects.read
  project_status   GET /projects/{project_id}/status            projects.read
  find_people      GET /workspaces/{workspace_id}/people        cast.read
  view_person      GET /cast-people/{candidate_id}              cast.read
  contact_sheet    GET /contact-sheets                          workspaces.read OR cast.read
  review_digest    GET /workspaces/{workspace_id}/review-digest workspaces.read
  wait_for_job     GET /jobs/{job_id}/wait                      operations.read OR owning workspace read
Result objects allow additional properties: clients cache output schemas, and journey results grow.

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
NSTR = {'anyOf': [STR, {'type': 'null'}]}
INT = {'type': 'integer', 'minimum': 0}
BOOL = {'type': 'boolean'}
OBJ = {'type': 'object'}
NOBJ = {'anyOf': [OBJ, {'type': 'null'}]}
ARR_OBJ = {'type': 'array', 'items': OBJ}
LANE = {'type': 'string', 'enum': ['shortlist', 'selection', 'final']}


def result(props, required):
    """Open object: listed fields are guaranteed; new fields may appear."""
    return {'type': 'object', 'additionalProperties': True, 'properties': props, 'required': ['summary', 'next_actions', *required]}


SCHEMAS = {
    'NextAction': {'type': 'object', 'additionalProperties': False, 'required': ['tool', 'arguments', 'why'],
                   'properties': {'tool': STR, 'arguments': OBJ, 'why': STR},
                   'description': 'A suggested next call. Arguments are ready to send; add text or keys the why mentions.'},
    'JourneyImage': {'type': 'object', 'additionalProperties': True, 'required': ['mime_type', 'width', 'height', 'bytes', 'caption'],
                     'properties': {'mime_type': {'type': 'string', 'enum': ['image/jpeg']}, 'base64': {'type': 'string', 'description': 'Image bytes over HTTP. MCP sends the image as an image content block instead.'},
                                    'width': INT, 'height': INT, 'bytes': INT, 'caption': STR}},
}
COMMON = {'summary': {'type': 'string', 'description': 'One or two sentences for the person you are helping.'},
          'next_actions': {'type': 'array', 'items': R('NextAction')}}
NIMAGE = {'anyOf': [R('JourneyImage'), {'type': 'null'}]}
SCHEMAS.update({
    'FindProjectResult': result({**COMMON, 'projects': ARR_OBJ}, ['projects']),
    'ProjectStatusResult': result({**COMMON, 'project': OBJ, 'workspace': NOBJ, 'roles': ARR_OBJ, 'counts': NOBJ, 'lanes': ARR_OBJ, 'active_jobs': ARR_OBJ},
                                  ['project', 'workspace', 'roles', 'lanes', 'active_jobs']),
    'FindPeopleResult': result({**COMMON, 'people': ARR_OBJ}, ['people']),
    'ViewPersonResult': result({**COMMON, 'person': OBJ, 'profile': NOBJ, 'in_project': NOBJ, 'picture': NOBJ, 'photos': ARR_OBJ, 'tapes': ARR_OBJ, 'frames': ARR_OBJ, 'image': NIMAGE},
                               ['person', 'photos', 'frames', 'image']),
    'ContactSheetResult': result({**COMMON, 'title': STR, 'legend': ARR_OBJ, 'shown': INT, 'total': INT, 'image': NIMAGE}, ['title', 'legend', 'shown', 'total', 'image']),
    'ReviewDigestResult': result({**COMMON, 'lanes': {'type': 'array', 'items': LANE}, 'series_ids': {'type': 'array', 'items': STR}, 'totals': NOBJ, 'people': ARR_OBJ, 'more_people': INT},
                                 ['lanes', 'people']),
    'WaitForJobResult': result({**COMMON, 'job': OBJ, 'outcome': NOBJ}, ['job', 'outcome']),
})

ID = R('Id')
P = lambda name, schema, required=False, where='query', description=None: {'name': name, 'in': where, 'required': required, 'schema': schema,
                                                                            **({'description': description} if description else {})}
OPS = [
    ('find_project', '/journey/projects', 'projects.read', 'findProject', 'apps/web/lib/journey/projects.ts', 'FindProjectResult', 'Find a project',
     'Find projects by name or client (newest first). Use first when the person names a project; then call project_status with its project_id.',
     [P('q', {'type': 'string', 'minLength': 1, 'maxLength': 200}), P('limit', {'type': 'integer', 'minimum': 1, 'maximum': 25, 'default': 10})]),
    ('project_status', '/projects/{project_id}/status', 'projects.read', 'projectStatus', 'apps/web/lib/journey/projects.ts', 'ProjectStatusResult', 'Project status',
     'Where a project stands in one read: roles and open questions from the brief, people per lane (Shortlist, Selection, Final), live client links with feedback counts, '
     'and running jobs, plus suggested next steps. Start here for any project.',
     [P('project_id', ID, True, 'path')]),
    ('find_people', '/workspaces/{workspace_id}/people', 'cast.read', 'findPeople', 'apps/web/lib/journey/people.ts', 'FindPeopleResult', 'Find people for a role',
     'Search the cast library for a presentation, optionally for one role: by default only people who fit the role\'s filters, with what is missing or unknown. '
     'Then compare faces with contact_sheet or open one with view_person.',
     [P('workspace_id', ID, True, 'path'), P('role_id', ID), P('q', {'type': 'string', 'minLength': 1, 'maxLength': 200}), P('fits_role', BOOL, description='false includes people who do not fit.'),
      P('limit', {'type': 'integer', 'minimum': 1, 'maximum': 25, 'default': 12})]),
    ('view_person', '/cast-people/{candidate_id}', 'cast.read', 'viewPerson', 'apps/web/lib/journey/people.ts', 'ViewPersonResult', 'View a person',
     'One person\'s facts, profile values (with their source), tapes, photos and frames, and their current picture as an image you can look at. '
     'Give workspace_id to use the picture chosen for that presentation.',
     [P('candidate_id', ID, True, 'path'), P('workspace_id', ID)]),
    ('contact_sheet', '/contact-sheets', 'workspaces.read OR cast.read', 'contactSheet', 'apps/web/lib/journey/people.ts', 'ContactSheetResult', 'Contact sheet',
     'One labelled grid image (up to 16 numbered pictures) to compare faces, with a legend. Choose one: lane (and optionally role_id) for the people cast in a '
     'presentation, candidate_ids for several people, or candidate_id for all of one person\'s photos and frames.',
     [P('workspace_id', ID), P('lane', LANE), P('role_id', ID), P('candidate_ids', {'type': 'array', 'items': ID, 'minItems': 1, 'maxItems': 16}), P('candidate_id', ID)]),
    ('review_digest', '/workspaces/{workspace_id}/review-digest', 'workspaces.read', 'reviewDigest', 'apps/web/lib/journey/feedback.ts', 'ReviewDigestResult', 'Client feedback digest',
     'Client feedback from live review links in one read: per person likes, dislikes, comments (newest first), availability answers and staff picks. '
     'Optionally one lane and only feedback since a date-time.',
     [P('workspace_id', ID, True, 'path'), P('lane', LANE), P('since', {'type': 'string', 'format': 'date-time'})]),
    ('wait_for_job', '/jobs/{job_id}/wait', 'operations.read OR owning workspace read', 'waitForJob', 'apps/web/lib/journey/jobs.ts', 'WaitForJobResult', 'Wait for a job',
     'The way to follow long-running work (reading a brief, processing a tape, extracting frames, rendering): waits up to wait_seconds, then says what happened '
     'and what to do next. Call again while it is still running.',
     [P('job_id', ID, True, 'path'), P('wait_seconds', {'type': 'integer', 'minimum': 0, 'maximum': 45, 'default': 25})]),
]

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
template = api['paths']['/settings']['get']


def envelope(data):
    return {'type': 'object', 'additionalProperties': False, 'properties': {'request_id': STR, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}},
            'required': ['request_id', 'data']}


for name, route, capability, symbol, source, data, title, description, params in OPS:
    op = copy.deepcopy(template)
    op.update({'operationId': name, 'summary': title, 'description': description, 'tags': ['journey'], 'x-capability': capability, 'x-mcp-exposed': True,
               'x-shared-service-operation': symbol, 'parameters': plain(params)})
    op.pop('requestBody', None)
    op['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(R(data))}}},
                       **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    api['paths'].setdefault(route, {})['get'] = plain(op)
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
for name, route, capability, symbol, source, data, title, description, params in OPS:
    props = {p['name']: p['schema'] for p in params}
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': [p['name'] for p in params if p['required']]})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(R(data))
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    catalog['tools'].append({'name': name, 'title': title, 'toolset': 'journey', 'description': description, 'operationId': name, 'http': {'method': 'GET', 'path': route},
                             'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': True, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}})
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'journey-reads']
parity['groups'].append({'id': 'journey-reads', 'label': 'Journey reads for Claude (project status, people, contact sheets, feedback digest, job follow-up)',
                         'ui_sources': ['apps/web/lib/journey-http.ts'],
                         'operations': [{'operation': op[0], 'domain_symbol': op[3], 'domain_source': op[4], 'http_source': 'apps/web/lib/journey-http.ts'} for op in OPS]})
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tools': len(catalog['tools']), 'journey': sorted(names)}))
