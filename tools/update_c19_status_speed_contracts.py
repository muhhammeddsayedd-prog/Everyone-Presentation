"""c19 (agent speed) S3b, contract side. Source generation only; idempotent.

  get_workspace_job_counts   GET /workspaces/{workspace_id}/job-counts (m86): the workspace's queued, running and waiting jobs
                             counted by kind and state, with up to 5 examples (list_jobs' Job DTOs), in one grouped read.
  project_status             views counts and slides: jobs = { total, complete, by_state, by_kind }, active_jobs = at most 5
                             examples (the full view keeps its job lists by state and failed_last_24h).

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
STATES = ['queued', 'retrying', 'running', 'stalled', 'waiting_for_input']
JOB_COUNTS = {
    'type': 'object', 'additionalProperties': False, 'required': ['workspace_id', 'total', 'counts', 'examples'],
    'description': "c19 (m86): the workspace's queued, running and waiting jobs this person may read (the jobs list_jobs would page through), "
                   'counted by kind and state in one grouped read, with up to 5 examples.',
    'properties': {
        'workspace_id': UUID,
        'total': {**COUNT, 'description': 'All counted jobs (the sum of counts).'},
        'counts': {'type': 'array', 'description': 'Per kind and state, largest first. retrying = queued again after an error; stalled = running past its stage lease.',
                   'items': {'type': 'object', 'additionalProperties': False, 'required': ['kind', 'state', 'count'],
                             'properties': {'kind': {'type': 'string'}, 'state': {'type': 'string', 'enum': STATES},
                                            'count': {'type': 'integer', 'minimum': 1, 'maximum': 9007199254740991}}}},
        'examples': {'type': 'array', 'maxItems': 5, 'items': {'$ref': '#/components/schemas/Job'},
                     'description': 'Up to 5 jobs as list_jobs answers them: running first, then waiting for input, then the oldest queued.'},
    },
}
DESCRIPTION = ("The workspace's active jobs counted in one grouped read: queued, running and waiting jobs this person may read (exactly what "
               'list_jobs would page through) per kind and state (queued, retrying after an error, running, stalled past its lease, '
               'waiting_for_input), total, and up to 5 examples as Job records (running first). Use it instead of paging list_jobs to see how much '
               'work is waiting; follow one job with wait_for_job. Same access as list_jobs. No mutation or provider call. c19 (m86).')
JOBS_FIELD = ('view full: work in progress by state: queued, retrying (queued again after an error; note says "retrying after <reason>"), running, '
              'stalled (running with no word from the worker for 5 minutes) and waiting_for_input; each job has job_id, kind, state, stage, progress, '
              'note. Views counts and slides: counts only: total, complete (false when counted from a full page of list_jobs), by_state '
              '(queued, retrying, running, stalled, waiting_for_input) and by_kind (kind, state, count); the jobs themselves are not listed.')
ACTIVE_FIELD = ('Jobs in progress (job_id, kind, status, state, stage, progress, note). View full: every queued, running, stalled and waiting job '
                'read; views counts and slides: at most 5 examples (running first), the rest are counted in jobs.')
STATUS_SUFFIX = ' Views counts and slides count jobs by kind and state (jobs) and show at most 5 in active_jobs.'

openapi = ROOT / 'contracts/openapi.yaml'
text = read_source(openapi)
api = yaml.safe_load(text)
list_jobs = next(op for item in api['paths'].values() for op in item.values() if isinstance(op, dict) and op.get('operationId') == 'list_jobs')
JOBS_CAPABILITY = list_jobs['x-capability']

# Path: modelled on GET /workspaces/{workspace_id}/role-counts (m82), after /slide-roster.
if '\n  /workspaces/{workspace_id}/job-counts:\n' not in text:
    start = text.index('\n  /workspaces/{workspace_id}/role-counts:\n')
    end = text.index('\n  /', start + 5)
    block = text[start:end]
    block = block.replace('/workspaces/{workspace_id}/role-counts:', '/workspaces/{workspace_id}/job-counts:')
    block = block.replace('operationId: get_workspace_role_counts', 'operationId: get_workspace_job_counts')
    block = block.replace('x-shared-service-operation: get_workspace_role_counts', 'x-shared-service-operation: get_workspace_job_counts')
    block = block.replace('summary: Read per-role slot and people counts', "summary: Count the workspace's active jobs by kind and state")
    block = block.replace("$ref: '#/components/schemas/WorkspaceRoleCounts'", "$ref: '#/components/schemas/WorkspaceJobCounts'")
    block = block.replace('      x-capability: workspaces.read\n', '      x-capability: ' + yaml.safe_dump(JOBS_CAPABILITY, width=1000).strip().removesuffix('\n...') + '\n')
    description_at = block.index('\n      description: ')
    block = block[:description_at] + '\n' + dump({'description': DESCRIPTION}, '      ').rstrip('\n')
    roster = text.index('\n  /workspaces/{workspace_id}/slide-roster:\n')
    after = text.index('\n  /', roster + 5)
    text = text[:after] + block + text[after:]

if '\n    WorkspaceJobCounts:\n' not in text:
    at = text.index('\n    WorkspaceRoleCounts:\n')
    text = text[:at] + '\n' + dump({'WorkspaceJobCounts': JOB_COUNTS}, '    ').rstrip('\n') + text[at:]


def replace_component(text, name, schema):
    start = text.index(f'\n    {name}:\n')
    end = next(i for i in range(start + 1, len(text)) if text.startswith('\n    ', i) and not text.startswith('\n     ', i))
    return text[:start] + '\n' + dump({name: schema}, '    ').rstrip('\n') + text[end:]


status_result = copy.deepcopy(api['components']['schemas']['ProjectStatusResult'])
status_result['properties']['jobs']['description'] = JOBS_FIELD
status_result['properties']['active_jobs']['description'] = ACTIVE_FIELD
text = replace_component(text, 'ProjectStatusResult', status_result)

# project_status description (a folded scalar: rewrite its block).
api = yaml.safe_load(text)
status_op = next(op for item in api['paths'].values() for op in item.values() if isinstance(op, dict) and op.get('operationId') == 'project_status')
if STATUS_SUFFIX.strip() not in status_op['description']:
    new = status_op['description'].rstrip() + STATUS_SUFFIX
    at = text.index('      operationId: project_status\n')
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
method, path, op = operations['get_workspace_job_counts']
tool = copy.deepcopy(tools['get_workspace_role_counts'])
tool.update({'name': 'get_workspace_job_counts', 'title': 'Get job counts', 'description': op['description'], 'operationId': 'get_workspace_job_counts',
             'http': {'method': method, 'path': path}, 'capability': tools['list_jobs']['capability']})
tool['outputSchema'] = {**convert(op['responses']['200']['content']['application/json']['schema']), '$defs': {}}
names = [t['name'] for t in catalog['tools']]
if 'get_workspace_job_counts' in tools:
    catalog['tools'][names.index('get_workspace_job_counts')] = tool
else:
    catalog['tools'].insert(names.index('get_workspace_slide_roster') + 1, tool)
tools['get_workspace_job_counts'] = tool
status_tool = tools['project_status']
if STATUS_SUFFIX.strip() not in status_tool['description']:
    status_tool['description'] = status_tool['description'].rstrip() + STATUS_SUFFIX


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


for entry in catalog['tools']:
    for side in ('inputSchema', 'outputSchema'):
        if entry['name'] == 'get_workspace_job_counts' or 'ProjectStatusResult' in entry[side].get('$defs', {}):
            close_defs(entry[side])
write_source(catalog_path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

# Parity: next to the m82 reads (same shared service and HTTP handler).
parity_path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(read_source(parity_path))
for group in parity['groups']:
    names = [row['operation'] for row in group['operations']]
    if 'get_workspace_slide_roster' in names and 'get_workspace_job_counts' not in names:
        group['operations'].insert(names.index('get_workspace_slide_roster') + 1, {
            'operation': 'get_workspace_job_counts', 'domain_symbol': 'getWorkspaceJobCounts', 'domain_source': 'packages/central/src/studio.ts',
            'http_source': 'apps/web/lib/workspace-summary-http.ts'})
write_source(parity_path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
