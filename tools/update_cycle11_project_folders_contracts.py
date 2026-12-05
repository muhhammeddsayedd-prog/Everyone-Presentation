"""Cycle 11: project folders and group folders on the Projects page (m42). Source generation only; idempotent.

  list_project_folders   GET   /project-folders               projects.read   folders with papers (saved presentations)
  update_project_folder  PATCH /projects/{project_id}/folder  projects.write  colour, pin, Studio archive, group, reorder
  list_project_groups    GET   /project-groups                projects.read   group folders (active or archived)
  create_project_group   POST  /project-groups                projects.write  new group folder
  update_project_group   PATCH /project-groups/{group_id}     projects.write  rename, colour, archive, reorder

Team-wide display only; the canonical project and client records are never changed. Every write needs an
Idempotency-Key and the row_version read (a folder starts at 0 before its first save).

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import copy
import json
import re
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
COLORS = ['neutral', 'green', 'mint', 'sky', 'violet', 'rose', 'amber', 'ink']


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
nullable = lambda schema: {'anyOf': [schema, {'type': 'null'}]}
plain = lambda value: json.loads(json.dumps(value))
COLOR = {'type': 'string', 'enum': COLORS}
COUNT = {'type': 'integer', 'minimum': 0}
PLACE = {
    'before_id': {**R('Id'), 'description': 'Move next to this folder (it must be active and in the same place); the place is renumbered.'},
    'after_id': {**R('Id'), 'description': 'Like before_id, but after it. Send one of the two.'},
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
project = copy.deepcopy(schemas['Project'])
folder_item = copy.deepcopy(project)
folder_item['properties'].update({
    'folder': R('ProjectFolderState'),
    'workspace_updated_at': {**nullable(STAMP), 'description': 'When the casting workspace last changed (null without a workspace).'},
    'presentations': {'type': 'array', 'maxItems': 6, 'items': R('FolderPresentation'),
                      'description': 'The papers: up to six saved presentation series of the casting workspace, search matches first, then newest.'},
    'presentation_count': COUNT,
    'matched_presentation_ids': {'type': 'array', 'items': R('Id'), 'description': 'Series whose title matches q (empty without a search).'},
})
folder_item['required'] = folder_item['required'] + ['folder', 'workspace_updated_at', 'presentations', 'presentation_count', 'matched_presentation_ids']
folder_item['description'] = 'A project as a folder: the canonical project plus its team-wide folder display and its saved presentations.'

SCHEMAS = {
    'FolderColor': {**COLOR, 'description': 'Folder palette key.'},
    'ProjectFolderState': {**obj({
        'color_key': {**nullable(R('FolderColor')), 'description': 'null = default look.'},
        'pinned': {'type': 'boolean'}, 'pinned_at': nullable(STAMP),
        'archived': {'type': 'boolean', 'description': 'Archived in Studio (restorable); the canonical project is unchanged.'}, 'archived_at': nullable(STAMP),
        'group_id': {**nullable(R('Id')), 'description': 'Group folder; null = top level.'},
        'sort_key': nullable(COUNT),
        'row_version': {'type': 'integer', 'minimum': 0, 'description': '0 before the first save; send it with the next folder change.'}}),
        'description': 'Team-wide display of a project on the Projects page.'},
    'FolderPresentation': {**obj({
        'id': R('Id'), 'title': {'type': 'string'}, 'output_type': {'type': 'string', 'enum': ['selection', 'shortlist', 'final']},
        'latest_ready_version_id': nullable(R('Id')), 'latest_ready_version_no': nullable({'type': 'integer', 'minimum': 1}), 'updated_at': STAMP}),
        'description': 'A saved presentation series shown as a paper in the folder.'},
    'ProjectFolderItem': folder_item,
    'ProjectGroup': {**obj({
        'id': R('Id'), 'name': {'type': 'string', 'minLength': 1, 'maxLength': 120}, 'color_key': R('FolderColor'), 'sort_key': nullable(COUNT),
        'archived': {'type': 'boolean'}, 'archived_at': nullable(STAMP), 'row_version': {'type': 'integer', 'minimum': 1}, 'updated_at': STAMP,
        'project_count': COUNT,
        'projects': {'type': 'array', 'maxItems': 6, 'items': obj({'id': R('Id'), 'name': {'type': 'string'}}),
                     'description': 'Up to six project names in folder order (the group folder papers).'}}),
        'description': 'A team-wide group folder on the Projects page.'},
    'ProjectFolderPatch': {**obj({
        'row_version': {'type': 'integer', 'minimum': 0, 'description': 'The folder row_version you read (0 before the first save); stale writes return 409.'},
        'color_key': {**nullable(R('FolderColor')), 'description': 'null returns to the default look.'},
        'pinned': {'type': 'boolean'}, 'archived': {'type': 'boolean', 'description': 'Archive in Studio for everyone, or restore. Never deletes the project.'},
        'group_id': {**nullable(R('Id')), 'description': 'Move into an active group folder; null = top level.'},
        **PLACE}, ['row_version']), 'minProperties': 2, 'description': 'Change how the project folder looks or where it sits.'},
    'ProjectGroupCreate': {**obj({'name': {'type': 'string', 'minLength': 1, 'maxLength': 120}, 'color_key': R('FolderColor')}, ['name']),
                           'description': 'Create a group folder (added at the end).'},
    'ProjectGroupPatch': {**obj({
        'row_version': {'type': 'integer', 'minimum': 1, 'description': 'The group row_version you read; stale writes return 409.'},
        'name': {'type': 'string', 'minLength': 1, 'maxLength': 120}, 'color_key': R('FolderColor'),
        'archived': {'type': 'boolean', 'description': 'Archive the group (its projects return to the top level) or restore it.'},
        **PLACE}, ['row_version']), 'minProperties': 2, 'description': 'Rename, recolour, archive or move a group folder.'},
}
schemas.update(plain(SCHEMAS))
template = api['paths']['/workspaces/{workspace_id}/scenes']['post']


def envelope(data, paged=False):
    props = {'request_id': {'type': 'string'}, 'data': data}
    if paged:
        props['page'] = R('Page')
    props['warnings'] = {'type': 'array', 'items': R('Warning')}
    return obj(props, ['request_id', 'data'] + (['page'] if paged else []))


QUERY = {
    'list_project_folders': [
        ('q', {'type': 'string', 'maxLength': 500}, 'Matches project name, client name or a saved presentation title.'),
        ('view', {'type': 'string', 'enum': ['active', 'archived']}, 'active (default) or archived folders.'),
        ('group_id', R('Id'), 'List inside this group folder; omitted = top level.'),
        ('scope', {'type': 'string', 'enum': ['group', 'all']}, 'all searches the top level and every group.'),
        ('cursor', {'type': 'string', 'pattern': '^[1-9][0-9]{0,5}$'}, 'next_cursor of the previous page.'),
        ('limit', {'type': 'integer', 'minimum': 1, 'maximum': 100, 'default': 25}, None)],
    'list_project_groups': [('view', {'type': 'string', 'enum': ['active', 'archived']}, 'active (default) or archived groups.')],
}


def operation(name, method, param, summary, description, data, body, capability, paged):
    base = copy.deepcopy(template)
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['projects'], 'x-capability': capability,
                 'x-mcp-exposed': True, 'x-shared-service-operation': name})
    parameters = [] if param is None else [{'name': param, 'in': 'path', 'required': True, 'schema': R('Id')}]
    parameters += [{'name': q, 'in': 'query', 'schema': s, **({'description': d} if d else {})} for q, s, d in QUERY.get(name, [])]
    if body is not None:
        parameters.append({'$ref': '#/components/parameters/IdempotencyKey'})
    base['parameters'] = parameters
    if body is None:
        base.pop('requestBody', None)
    else:
        base['requestBody'] = {'required': True, 'content': {'application/json': {'schema': body}}}
    code = '201' if name == 'create_project_group' else '200'
    base['responses'] = {code: {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(data, paged)}}},
                         **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    return plain(base)


OPS = [
    ('list_project_folders', 'GET', '/project-folders', None, 'projects.read', 'List project folders',
     'Projects as folders for the Projects page: each project with its team-wide folder display (colour, pin, group, order, Studio archive) and '
     'its papers (up to six saved presentations). Ordered pinned first, then saved order. q also matches presentation titles and returns '
     'matched_presentation_ids. Same visibility as list_projects.', {'type': 'array', 'items': R('ProjectFolderItem')}, None, True),
    ('update_project_folder', 'PATCH', '/projects/{project_id}/folder', 'project_id', 'projects.write', 'Change a project folder',
     'Colour, pin, archive or restore (Studio only, for everyone; never deletes the canonical project), move into a group folder or back to the '
     'top level, or move next to another folder (before_id/after_id). Needs write access to the project. Send the folder row_version (0 before '
     'its first save). Rename and client changes stay on update_project.', R('ProjectFolderItem'), R('ProjectFolderPatch'), False),
    ('list_project_groups', 'GET', '/project-groups', None, 'projects.read', 'List group folders',
     'Team-wide group folders on the Projects page, in their saved order, each with its project count and up to six project names.',
     {'type': 'array', 'items': R('ProjectGroup')}, None, True),
    ('create_project_group', 'POST', '/project-groups', None, 'projects.write', 'Create a group folder',
     'Creates a team-wide group folder at the end of the group list. Move projects into it with update_project_folder.', R('ProjectGroup'), R('ProjectGroupCreate'), False),
    ('update_project_group', 'PATCH', '/project-groups/{group_id}', 'group_id', 'projects.write', 'Change a group folder',
     'Rename, recolour, move next to another group, or archive (its projects return to the top level) / restore. Send the group row_version.',
     R('ProjectGroup'), R('ProjectGroupPatch'), False),
]
for name, method, route, param, capability, summary, description, data, body, paged in OPS:
    api['paths'].setdefault(route, {})[method.lower()] = operation(name, method, param, summary, description, data, body, capability, paged)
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
for name, method, route, param, capability, summary, description, data, body, paged in OPS:
    props = {} if param is None else {param: R('Id')}
    for q, s, d in QUERY.get(name, []):
        props[q] = {**s, **({'description': d} if d else {})}
    if body is not None:
        props.update({'idempotency_key': {'type': 'string', 'minLength': 16, 'maxLength': 200}, 'body': body})
    required = ([] if param is None else [param]) + (['idempotency_key', 'body'] if body is not None else [])
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': required})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(data, paged)
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    read = method == 'GET'
    catalog['tools'].append({'name': name, 'description': f'{summary}. {description}', 'operationId': name, 'http': {'method': method, 'path': route},
                             'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': read, 'destructiveHint': False, 'idempotentHint': read, 'openWorldHint': False}})
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'project_folders']
symbols = {'list_project_folders': 'listProjectFolders', 'update_project_folder': 'updateProjectFolder', 'list_project_groups': 'listProjectGroups',
           'create_project_group': 'createProjectGroup', 'update_project_group': 'updateProjectGroup'}
parity['groups'].append({'id': 'project_folders', 'label': 'Projects page folders: colour, pin, archive/restore, group folders, move and reorder',
                         'ui_sources': ['apps/web/components/ProjectList.tsx', 'apps/web/components/projects/folder-api.ts'],
                         'operations': [{'operation': op, 'domain_symbol': symbol, 'domain_source': 'packages/central/src/project-folders.ts', 'http_source': 'apps/web/lib/project-folders-http.ts'}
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
