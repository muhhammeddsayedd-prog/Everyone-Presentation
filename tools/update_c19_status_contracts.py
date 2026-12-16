"""c19 (agent speed) S3 + S7.4, contract side. Source generation only; idempotent.

  get_workspace_role_counts   GET /workspaces/{workspace_id}/role-counts (m82): per role its slots and people per lane, one read.
  get_workspace_slide_roster  GET /workspaces/{workspace_id}/slide-roster (m82): every slide with its people in order, one read.
  project_status              view = counts | slides | full (default: full up to 60 people, counts above); studio_url in every view.
  find_project / start_presentation / wait_for_job   studio_url, the project's absolute link in the Studio (APP_BASE_URL).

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


def dump(value, indent):
    text = yaml.safe_dump(json.loads(json.dumps(value)), sort_keys=False, allow_unicode=True, width=140)  # no shared objects, so no anchors
    return ''.join(indent + line + '\n' for line in text.rstrip('\n').split('\n'))


def convert(value):
    if isinstance(value, dict):
        return {k: v.replace('#/components/schemas/', '#/$defs/') if k == '$ref' else convert(v) for k, v in value.items()}
    if isinstance(value, list):
        return [convert(v) for v in value]
    return value


UUID = {'type': 'string', 'format': 'uuid', 'pattern': '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'}
COUNT = {'type': 'integer', 'minimum': 0, 'maximum': 9007199254740991}
NULLABLE = lambda schema: {'anyOf': [schema, {'type': 'null'}]}
STUDIO_URL = {**NULLABLE({'type': 'string', 'format': 'uri'}),
              'description': "c19: the project's absolute link in the Studio (the presentation, in the lane it was last left on, when there is one). "
                             'Give it to the person when they should look or act there. Null when the server does not know its own address.'}

ROLE_COUNTS = {
    'type': 'object', 'additionalProperties': False, 'required': ['workspace_id', 'roles'],
    'description': 'c19 (m82): per active role, in casting order, its slots and people per lane, from one grouped read.',
    'properties': {
        'workspace_id': UUID,
        'roles': {'type': 'array', 'items': {
            'type': 'object', 'additionalProperties': False,
            'required': ['role_id', 'name', 'headcount', 'open_questions', 'slots', 'open_slots', 'hidden_slots', 'people', 'mains'],
            'properties': {
                'role_id': UUID, 'name': {'type': 'string'}, 'headcount': NULLABLE(COUNT),
                'open_questions': {**COUNT, 'description': 'Questions from the brief not yet resolved.'},
                'slots': {**COUNT, 'description': 'Active slots (slides).'},
                'open_slots': {**COUNT, 'description': 'Active slots with nobody on them.'},
                'hidden_slots': {**COUNT, 'description': 'Active slots hidden from the presentation.'},
                'people': {'type': 'object', 'additionalProperties': False, 'required': ['pool', 'picked', 'final'],
                           'description': 'Casting choices per lane: pool = everyone cast (the Selection lane), picked = the Shortlist, final = Final.',
                           'properties': {'pool': COUNT, 'picked': COUNT, 'final': COUNT}},
                'mains': {**COUNT, 'description': 'Mains in Final.'},
            }}},
    },
}
SLIDE_ROSTER = {
    'type': 'object', 'additionalProperties': False, 'required': ['workspace_id', 'names_readable', 'slides'],
    'description': 'c19 (m82): every active slide (slot) in casting order with the people on it in slide order, from one read.',
    'properties': {
        'workspace_id': UUID,
        'names_readable': {'type': 'boolean', 'description': 'False without cast.read: every name is null.'},
        'slides': {'type': 'array', 'items': {
            'type': 'object', 'additionalProperties': False, 'required': ['role_id', 'role', 'slot_id', 'label', 'hidden', 'people'],
            'properties': {
                'role_id': UUID, 'role': {'type': 'string'}, 'slot_id': UUID, 'label': {'type': 'string'}, 'hidden': {'type': 'boolean'},
                'people': {'type': 'array', 'items': {
                    'type': 'object', 'additionalProperties': False,
                    'required': ['assignment_id', 'candidate_id', 'workspace_candidate_id', 'name', 'lane', 'position', 'picture_chosen',
                                 'picture_state', 'portrait_source', 'framed'],
                    'properties': {
                        'assignment_id': UUID, 'candidate_id': UUID, 'workspace_candidate_id': UUID,
                        'name': NULLABLE({'type': 'string'}),
                        'lane': {'type': 'string', 'enum': ['pool', 'picked', 'final']},
                        'position': {**NULLABLE({'type': 'string', 'enum': ['main', 'backup', 'option']}), 'description': 'Set in Final only.'},
                        'picture_chosen': {'type': 'boolean', 'description': 'A picture was chosen for this project (pinned).'},
                        'picture_state': {'type': 'string', 'enum': ['unset', 'pinned', 'intentionally_empty']},
                        'portrait_source': NULLABLE({'type': 'string', 'enum': ['frame', 'photo']}),
                        'framed': {'type': 'boolean', 'description': 'The picture has a saved framing (crop).'},
                    }}},
            }}},
    },
}
VIEW_PARAM = {'name': 'view', 'in': 'query', 'required': False,
              'schema': {'type': 'string', 'enum': ['counts', 'slides', 'full']},
              'description': 'counts: roles with slot and people counts per lane (a few reads at any size); slides: every slide in order with '
                             'its people (candidate_id, name, lane, position, picture state) from one read, for a final check; full: everything '
                             '(slot ids per role, client links and feedback, failed jobs). Default: full up to 60 people in the project, counts above.'}
STATUS_SUFFIX = (' view: counts (default above 60 people) answers roles with slot and people counts; view: slides lists every slide with its people '
                 'in order (name, lane, picture) in one read; view: full is the complete answer. Every view has studio_url, the project\'s link in the Studio.')
FIND_SUFFIX = " Each project has studio_url, its link in the Studio."
START_SUFFIX = ' Answers studio_url, the new presentation\'s link in the Studio: give it to the person.'
WAIT_SUFFIX = ' A finished brief reading also answers studio_url, the presentation\'s link in the Studio.'

openapi = ROOT / 'contracts/openapi.yaml'
text = read_source(openapi)
api = yaml.safe_load(text)

# Paths: the two reads, modelled on GET /workspaces/{workspace_id}/summary.
start = text.index('\n  /workspaces/{workspace_id}/summary:\n')
end = text.index('\n  /', start + 5)
summary_block = text[start:end]
if '\n  /workspaces/{workspace_id}/role-counts:\n' not in text:
    added = ''
    for path, operation_id, title, schema, description in [
        ('role-counts', 'get_workspace_role_counts', 'Read per-role slot and people counts', 'WorkspaceRoleCounts',
         'Per active role, in casting order, its slot and people counts from one grouped read: headcount, open questions from the brief, active, '
         'open and hidden slots, people per lane (pool = every active assignment, picked = the Shortlist, final = Final) and Final Mains. Same '
         'access as get_workspace_summary (workspaces.read and current project access). No mutation or provider call. c19 (m82).'),
        ('slide-roster', 'get_workspace_slide_roster', 'Read every slide with the people on it', 'WorkspaceSlideRoster',
         'Every slide with the people on it, from one read: each active slide (slot) in casting order with its role, label and hidden flag, and '
         'its people in slide order: assignment_id, candidate_id, workspace_candidate_id, name (cast.read only; names_readable says which), lane, '
         'position (Final only), picture_chosen, picture_state, portrait_source and framed. Same access as get_workspace_summary. No mutation or '
         'provider call. c19 (m82).'),
    ]:
        block = summary_block.replace('/workspaces/{workspace_id}/summary:', f'/workspaces/{{workspace_id}}/{path}:')
        block = block.replace('operationId: get_workspace_summary', f'operationId: {operation_id}')
        block = block.replace('x-shared-service-operation: get_workspace_summary', f'x-shared-service-operation: {operation_id}')
        block = block.replace('summary: Read scoped workspace counts and latest Ready series', f'summary: {title}')
        block = block.replace("$ref: '#/components/schemas/WorkspaceSummary'", f"$ref: '#/components/schemas/{schema}'")
        description_at = block.index('\n      description: ')
        block = block[:description_at] + '\n' + dump({'description': description}, '      ').rstrip('\n')
        added += block
    text = text[:end] + added + text[end:]

# Components: the two schemas, before WorkspaceSummary.
if '\n    WorkspaceRoleCounts:\n' not in text:
    at = text.index('\n    WorkspaceSummary:\n')
    text = text[:at] + '\n' + dump({'WorkspaceRoleCounts': ROLE_COUNTS, 'WorkspaceSlideRoster': SLIDE_ROSTER}, '    ').rstrip('\n') + text[at:]


def replace_component(text, name, schema):
    start = text.index(f'\n    {name}:\n')
    end = next(i for i in range(start + 1, len(text)) if text.startswith('\n    ', i) and not text.startswith('\n     ', i))
    return text[:start] + '\n' + dump({name: schema}, '    ').rstrip('\n') + text[end:]


schemas = api['components']['schemas']
status_result = copy.deepcopy(schemas['ProjectStatusResult'])
status_result['properties']['view'] = {'type': 'string', 'enum': ['counts', 'slides', 'full'], 'description': 'Which answer this is (see the view input).'}
status_result['properties']['studio_url'] = STUDIO_URL
status_result['properties']['slides'] = {'type': 'array', 'items': {'type': 'object'},
                                         'description': 'view slides: every slide in casting order: slide number, role_id, role, slot_id, label, hidden, and people '
                                                        '(candidate_id, name, lane, position, picture_chosen, picture_state, portrait_source, framed, assignment_id, workspace_candidate_id).'}
status_result['properties']['roles']['description'] = ('full: roles with slots (slot_id, label, people, open, Mains, cast); counts: roles with slots, open_slots, '
                                                       'hidden_slots, people per lane and mains; slides: roles with their slot_ids.')
text = replace_component(text, 'ProjectStatusResult', status_result)
wait_result = copy.deepcopy(schemas['WaitForJobResult'])
wait_result['properties']['studio_url'] = STUDIO_URL
text = replace_component(text, 'WaitForJobResult', wait_result)

# project_status: the view parameter (after roster) and the description.
start = text.index('\n  /projects/{project_id}/status:\n')
end = text.index('\n  /', start + 5)
section = text[start:end]
if '      - name: view\n' not in section:
    roster_at = section.index('      - name: roster\n')
    roster_end = section.index('\n      description: ', roster_at)
    section = section[:roster_end] + '\n' + dump([VIEW_PARAM], '      ').rstrip('\n') + section[roster_end:]
text = text[:start] + section + text[end:]
write_source(openapi, text)
api = yaml.safe_load(read_source(openapi))


def set_description(api_path, operation_id, suffix):
    for item in api['paths'].values():
        for op in item.values():
            if isinstance(op, dict) and op.get('operationId') == operation_id and suffix.strip() not in op['description']:
                return op['description'].rstrip() + suffix
    return None


# Descriptions are folded YAML scalars: rewrite each operation's description line block.
text = read_source(openapi)
for operation_id, suffix in [('project_status', STATUS_SUFFIX), ('find_project', FIND_SUFFIX), ('start_presentation', START_SUFFIX), ('wait_for_job', WAIT_SUFFIX)]:
    new = set_description(api, operation_id, suffix)
    if new is None:
        continue
    at = text.index(f'      operationId: {operation_id}\n')
    path_start = text.rindex('\n  /', 0, at)
    path_end = text.index('\n  /', at)
    section = text[path_start:path_end]
    d_start = section.rindex('\n      description: ')
    d_end = next((i for i in range(d_start + 1, len(section)) if section.startswith('\n      ', i) and not section.startswith('\n        ', i)), len(section))
    section = section[:d_start] + '\n' + dump({'description': new}, '      ').rstrip('\n') + section[d_end:]
    text = text[:path_start] + section + text[path_end:]
write_source(openapi, text)
api = yaml.safe_load(read_source(openapi))
operations = {op['operationId']: (method.upper(), path, op) for path, item in api['paths'].items() for method, op in item.items() if isinstance(op, dict) and 'operationId' in op}

# MCP catalog ---------------------------------------------------------------------------------------------------------
catalog_path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(read_source(catalog_path))
tools = {tool['name']: tool for tool in catalog['tools']}
summary_tool = tools['get_workspace_summary']
for operation_id, title in [('get_workspace_role_counts', 'Get role counts'), ('get_workspace_slide_roster', 'Get slide roster')]:
    method, path, op = operations[operation_id]
    tool = copy.deepcopy(summary_tool)
    tool.update({'name': operation_id, 'title': title, 'description': op['description'], 'operationId': operation_id, 'http': {'method': method, 'path': path}})
    success = op['responses']['200']['content']['application/json']['schema']
    tool['outputSchema'] = {**convert(success), '$defs': {}}
    if operation_id in tools:
        catalog['tools'][[t['name'] for t in catalog['tools']].index(operation_id)] = tool
    else:
        catalog['tools'].insert([t['name'] for t in catalog['tools']].index('get_workspace_summary') + 1, tool)
    tools[operation_id] = tool
status_tool = tools['project_status']
status_tool['inputSchema']['properties']['view'] = convert({**VIEW_PARAM['schema'], 'description': VIEW_PARAM['description']})
for name, suffix in [('project_status', STATUS_SUFFIX), ('find_project', FIND_SUFFIX), ('start_presentation', START_SUFFIX), ('wait_for_job', WAIT_SUFFIX)]:
    if suffix.strip() not in tools[name]['description']:
        tools[name]['description'] = tools[name]['description'].rstrip() + suffix


def close_defs(schema):
    """Every $defs entry a schema references (transitively), copied from the OpenAPI components."""
    needed, queue = set(), [schema]
    while queue:
        node = queue.pop()
        if isinstance(node, dict):
            ref = node.get('$ref')
            if isinstance(ref, str) and ref.startswith('#/$defs/'):
                key = ref.split('/')[-1]
                if key not in needed:
                    needed.add(key)
                    queue.append(convert(api['components']['schemas'][key]))
            queue.extend(v for k, v in node.items() if k != '$defs')
        elif isinstance(node, list):
            queue.extend(node)
    schema['$defs'] = {key: convert(api['components']['schemas'][key]) for key in sorted(needed)}


for tool in catalog['tools']:
    for side in ('inputSchema', 'outputSchema'):
        if tool['name'] in ('get_workspace_role_counts', 'get_workspace_slide_roster') or any(key in tool[side].get('$defs', {}) for key in ('ProjectStatusResult', 'WaitForJobResult')):
            close_defs(tool[side])
write_source(catalog_path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

# Parity: next to get_workspace_summary (same shared service and HTTP handler).
parity_path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(read_source(parity_path))
for group in parity['groups']:
    names = [row['operation'] for row in group['operations']]
    if 'get_workspace_summary' in names:
        at = names.index('get_workspace_summary') + 1
        for operation_id, symbol in [('get_workspace_slide_roster', 'getWorkspaceSlideRoster'), ('get_workspace_role_counts', 'getWorkspaceRoleCounts')]:
            if operation_id not in names:
                group['operations'].insert(at, {'operation': operation_id, 'domain_symbol': symbol, 'domain_source': 'packages/central/src/studio.ts',
                                                'http_source': 'apps/web/lib/workspace-summary-http.ts'})
write_source(parity_path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print('c19 status contracts updated')
