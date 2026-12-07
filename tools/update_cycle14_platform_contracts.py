"""Cycle 14, platform (Breadfast test, m68). Source generation only; idempotent (safe to run again).

  set_project_label  POST /projects/{project_id}/labels          projects.write  add or take off the Studio 'test' label
  archive_project    POST /projects/{project_id}/archive         projects.write  journey: archive (Projects page archive) or restore
  label_project      POST /projects/{project_id}/label-changes   projects.write  journey: the 'test' label
  list_project_folders  + query label, project_id; ProjectFolderItem + labels
  find_project          + query archived, label; leaves archived projects out
  project_status        documents jobs (queued / retrying / running / stalled / waiting_for_input) and failed_last_24h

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
LABEL = {'type': 'string', 'enum': ['test'], 'description': 'A Studio project label. test marks a trial or rehearsal project.'}
LABELS = {'type': 'array', 'maxItems': 1, 'items': LABEL, 'description': 'Studio labels of the project (m68). Never changes the central project.'}
body = lambda props, required=(): {'type': 'object', 'additionalProperties': False, 'properties': props, **({'required': list(required)} if required else {})}

SCHEMAS = {
    'ProjectLabelChange': {**body({'label': LABEL, 'on': {'type': 'boolean', 'description': 'true adds the label, false takes it off.'}}, ['label', 'on']),
                           'description': 'Add or take off a Studio project label.'},
    'ArchiveProjectInput': body({'restore': {'type': 'boolean', 'default': False, 'description': 'true brings an archived project back to Projects.'}}),
    'LabelProjectInput': body({'label': {**LABEL, 'default': 'test'}, 'on': {'type': 'boolean', 'default': True, 'description': 'false takes the label off.'}}),
}
FOLDER_QUERY = [
    ('label', LABEL, 'm68: only projects with this label.'),
    ('project_id', ID, 'm68: that one project\'s folder, archived or not (view, scope and group_id are ignored).'),
]
FIND_QUERY = [
    ('archived', {'type': 'boolean', 'default': False}, 'true lists archived projects (to restore one with archive_project) instead of active ones.'),
    ('label', LABEL, 'Only projects with this label (test).'),
]
FIND_DESCRIPTION = ('Find projects by name or client. Archived projects (archived on the Projects page or with archive_project) are left out unless '
                    'archived: true; label: test lists only projects labelled test. Use first when the person names a project; then call project_status '
                    'with its project_id. Each project says whether it is archived and its labels.')
STATUS_PROPS = {
    'jobs': {'type': 'object', 'description': 'Work in progress by state: queued, retrying (queued again after an error; note says "retrying after <reason>"), '
             'running, stalled (running with no word from the worker for 5 minutes) and waiting_for_input. Each job has job_id, kind, state, stage, progress, note.'},
    'failed_last_24h': {'type': 'object', 'description': 'Jobs that failed in the last 24 hours: total, by_kind (count and reasons with counts) and latest (up to 5, '
                        'with reason, message and can_retry). complete is false when more than 500 failed jobs exist.'},
    'recent_exports': {'type': 'array', 'items': {'type': 'object'}, 'description': 'Recent export attempts of the presentation (empty without a presentation).'},
}
STATUS_DESCRIPTION_TAIL = (' Jobs are reported by state (queued, retrying after an error, running, stalled, waiting for input) and failed jobs of the '
                           'last 24 hours are grouped by kind and reason.')

P = lambda name: {'name': name, 'in': 'path', 'required': True, 'schema': ID}
JOURNEY_OPS = [
    ('archive_project', 'POST', '/projects/{project_id}/archive', 'archiveProject', 'ArchiveProjectInput', 'Archive a project',
     'Archive a project: it leaves the Projects page and find_project for everyone, with its casting and presentations kept (the shared central '
     'project is never deleted or changed). restore: true brings it back. Needs edit access to the project; when refused, the error says who can do it.'),
    ('label_project', 'POST', '/projects/{project_id}/label-changes', 'labelProject', 'LabelProjectInput', 'Label a project as test',
     'Mark a project as a test (trial or rehearsal) run, or take the label off with on: false. find_project with label: test lists them, for example '
     'to archive old test runs. Needs edit access to the project.'),
]
SET_LABEL = ('set_project_label', 'POST', '/projects/{project_id}/labels', 'Set a project label',
             'Add (on: true) or take off (on: false) a Studio project label; the only label is test. Studio display only: the central project is not '
             'changed. Needs write access to the project. Returns the project folder with its labels.')


def envelope(data):
    return {'type': 'object', 'additionalProperties': False, 'properties': {'request_id': STR, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}},
            'required': ['request_id', 'data']}


def set_query(params, rows):
    names = {row[0] for row in rows}
    kept = [p for p in params if not (isinstance(p, dict) and p.get('in') == 'query' and p.get('name') in names)]
    insert_at = next((i for i, p in enumerate(kept) if isinstance(p, dict) and '$ref' in p), len(kept))
    return kept[:insert_at] + [{'name': n, 'in': 'query', 'required': False, 'schema': s, 'description': d} for n, s, d in rows] + kept[insert_at:]


# ---------------------------------------------------------------- OpenAPI
path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
item = schemas['ProjectFolderItem']
item['properties']['labels'] = plain(LABELS)
if 'labels' not in item['required']:
    item['required'].append('labels')
status = schemas['ProjectStatusResult']
status['properties'].update(plain(STATUS_PROPS))

folders_get = api['paths']['/project-folders']['get']
folders_get['parameters'] = plain(set_query(folders_get['parameters'], FOLDER_QUERY))
find = api['paths']['/journey/projects']['get']
find['parameters'] = plain(set_query(find['parameters'], FIND_QUERY))
find['description'] = FIND_DESCRIPTION
status_op = api['paths']['/projects/{project_id}/status']['get']
if STATUS_DESCRIPTION_TAIL.strip() not in status_op['description']:
    status_op['description'] = status_op['description'].rstrip() + STATUS_DESCRIPTION_TAIL

write_template = api['paths']['/settings']['patch']
key_param = {'$ref': '#/components/parameters/IdempotencyKey'}


def write_op(name, title, description, input_name, data, tags, symbol):
    op = copy.deepcopy(write_template)
    op.update({'operationId': name, 'summary': title, 'description': description, 'tags': tags, 'x-capability': 'projects.write', 'x-mcp-exposed': True,
               'x-shared-service-operation': symbol, 'parameters': plain([P('project_id'), key_param])})
    op['requestBody'] = {'required': True, 'content': {'application/json': {'schema': R(input_name)}}}
    op['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(data)}}},
                       **{k: copy.deepcopy(v) for k, v in write_template['responses'].items() if not str(k).startswith('2')}}
    return plain(op)


name, method, route, title, description = SET_LABEL
api['paths'].setdefault(route, {})['post'] = write_op(name, title, description, 'ProjectLabelChange', R('ProjectFolderItem'), ['projects'], 'setProjectLabel')
for name, method, route, symbol, input_name, title, description in JOURNEY_OPS:
    api['paths'].setdefault(route, {})['post'] = write_op(name, title, description, input_name, R('JourneyWriteResult'), ['journey'], symbol)
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))


# ---------------------------------------------------------------- MCP catalog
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
new_names = {SET_LABEL[0], *(op[0] for op in JOURNEY_OPS)}
catalog['tools'] = [t for t in catalog['tools'] if t['name'] not in new_names]
touched = 0
for tool in catalog['tools']:
    for schema in (tool.get('inputSchema'), tool.get('outputSchema')):
        defs = (schema or {}).get('$defs', {})
        if 'ProjectFolderItem' in defs:
            defs['ProjectFolderItem'] = converted(copy.deepcopy(schemas['ProjectFolderItem']))
            touched += 1
        if 'ProjectStatusResult' in defs:
            defs['ProjectStatusResult'] = converted(copy.deepcopy(schemas['ProjectStatusResult']))
    if tool['name'] == 'list_project_folders':
        for n, s, d in FOLDER_QUERY:
            tool['inputSchema']['properties'][n] = converted({**s, 'description': d})
        tool['inputSchema'].setdefault('$defs', {}).update(closure(refs(tool['inputSchema']['properties'])))
    if tool['name'] == 'find_project':
        for n, s, d in FIND_QUERY:
            tool['inputSchema']['properties'][n] = converted({**s, 'description': d})
        tool['description'] = FIND_DESCRIPTION
    if tool['name'] == 'project_status' and STATUS_DESCRIPTION_TAIL.strip() not in tool['description']:
        tool['description'] = tool['description'].rstrip() + STATUS_DESCRIPTION_TAIL

idem = {'type': 'string', 'minLength': 16, 'maxLength': 200, 'description': 'Reuse it to retry the same change safely.'}


def catalog_tool(name, route, title, description, input_name, data, toolset):
    props = {'project_id': ID, 'body': R(input_name), 'idempotency_key': idem}
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': ['project_id', 'body', 'idempotency_key']})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(data)
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    tool = {'name': name, 'title': title, **({'toolset': toolset} if toolset else {}), 'description': description if toolset else f'{title}. {description}',
            'operationId': name, 'http': {'method': 'POST', 'path': route}, 'capability': 'projects.write', 'inputSchema': input_schema, 'outputSchema': output_schema,
            'annotations': {'readOnlyHint': False, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}}
    if not toolset:
        tool.pop('title')
    return tool


catalog['tools'].append(catalog_tool(SET_LABEL[0], SET_LABEL[2], SET_LABEL[3], SET_LABEL[4], 'ProjectLabelChange', R('ProjectFolderItem'), None))
for name, method, route, symbol, input_name, title, description in JOURNEY_OPS:
    catalog['tools'].append(catalog_tool(name, route, title, description, input_name, R('JourneyWriteResult'), 'journey'))
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

# ---------------------------------------------------------------- Parity
path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'cycle14-project-lifecycle']
parity['groups'].append({'id': 'cycle14-project-lifecycle', 'label': 'Project lifecycle: archive/restore and the test label (Projects page and Claude)',
                         'ui_sources': ['apps/web/components/ProjectList.tsx', 'apps/web/components/projects/folder-api.ts', 'apps/web/lib/journey-http.ts'],
                         'operations': [
                             {'operation': 'set_project_label', 'domain_symbol': 'setProjectLabel', 'domain_source': 'packages/central/src/project-folders.ts', 'http_source': 'apps/web/lib/project-folders-http.ts'},
                             *[{'operation': op[0], 'domain_symbol': op[3], 'domain_source': 'apps/web/lib/journey/lifecycle.ts', 'http_source': 'apps/web/lib/journey-http.ts'} for op in JOURNEY_OPS]]})
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tools': len(catalog['tools']), 'added': sorted(new_names), 'folder_items_updated': touched}))
