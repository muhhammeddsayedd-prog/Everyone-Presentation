"""Cycle 11: presentation copies (m41). Source generation only; idempotent.

  list_copies     GET   /workspaces/{workspace_id}/copies   workspaces.read   active copies of the workspace
  create_copy     POST  /workspaces/{workspace_id}/copies   workspaces.write  group slots (taken out of any other copy)
  update_copy     PATCH /copies/{copy_id}                    workspaces.write  title / subtitle (null = automatic "Copy N")
  set_copy_slots  PUT   /copies/{copy_id}/slots              workspaces.write  replace the copy's slots (empty = ungroup)
  ungroup_copy    POST  /copies/{copy_id}/ungroup            workspaces.write  ungroup (archive) the copy

Every write sends the WORKSPACE row_version and an Idempotency-Key and answers with the full copy list.
Also repoints the review/audiences parity UI sources from the deleted WorkspaceReviewView.tsx (cycle 11 folded review into
the presentation view) to WorkspacePresentationView.tsx, so tools/check_m07_parity.py can run again.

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
VERSION = {'type': 'integer', 'minimum': 1, 'description': 'The WORKSPACE row_version you read; a stale value returns 409 STALE_RESOURCE_VERSION.'}
plain = lambda value: json.loads(json.dumps(value))
text_in = lambda limit, what: {'anyOf': [{'type': 'string', 'maxLength': limit}, {'type': 'null'}],
                               'description': f'{what}: trimmed; blank or null clears it.'}
text_out = lambda limit: {'anyOf': [{'type': 'string', 'minLength': 1, 'maxLength': limit}, {'type': 'null'}]}
SLOTS = lambda minimum: {'type': 'array', 'minItems': minimum, 'maxItems': 200, 'uniqueItems': True, 'items': R('Id')}

SCHEMAS = {
    'PresentationCopy': {**obj({
        'id': R('Id'), 'workspace_id': R('Id'),
        'title': {**text_out(120), 'description': 'Null = the automatic name "Copy N" (N = order of appearance in the deck).'},
        'subtitle': text_out(240),
        'slot_ids': {'type': 'array', 'minItems': 1, 'items': R('Id'), 'description': 'Active slots of the workspace, in no particular order (the deck orders them).'},
        'row_version': {'type': 'integer', 'minimum': 1}, 'created_at': STAMP, 'updated_at': STAMP}),
        'description': 'A named group of slot slides printed after a Copy title slide (template 1.4.5+). A slot is in at most one copy.'},
    'CopyList': {**obj({'workspace_id': R('Id'), 'workspace_row_version': {'type': 'integer', 'minimum': 1},
                        'copies': {'type': 'array', 'items': R('PresentationCopy')}}),
                 'description': "The workspace's active copies and its current row_version (send it with the next copy write)."},
    'CopyCreated': {**obj({'workspace_id': R('Id'), 'workspace_row_version': {'type': 'integer', 'minimum': 1},
                           'copies': {'type': 'array', 'items': R('PresentationCopy')}, 'copy_id': R('Id')}),
                    'description': 'CopyList plus the id of the new copy.'},
    'CopyCreate': {**obj({'row_version': VERSION, 'slot_ids': SLOTS(1), 'title': text_in(120, 'Copy title (null = automatic "Copy N")'),
                          'subtitle': text_in(240, 'Copy subtitle')}, ['row_version', 'slot_ids']),
                   'description': 'Group active slots of the workspace. Slots already in another copy move here; a copy left empty is ungrouped.'},
    'CopyPatch': {**obj({'row_version': VERSION, 'title': text_in(120, 'Copy title (null = automatic "Copy N")'),
                         'subtitle': text_in(240, 'Copy subtitle')}, ['row_version']),
                  'minProperties': 2, 'description': 'Rename the copy or change its subtitle.'},
    'CopySlotsSet': {**obj({'row_version': VERSION, 'slot_ids': SLOTS(0)}),
                     'description': "Replace the copy's slots. Slots in another copy move here; an empty list ungroups the copy."},
    'CopyUngroup': {**obj({'row_version': VERSION}), 'description': 'Ungroup the copy; its slides stay in the deck.'},
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
template = api['paths']['/workspaces/{workspace_id}/scenes']['post']


def envelope(data):
    return obj({'request_id': {'type': 'string'}, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])


def operation(name, method, param, summary, description, data, body, capability):
    base = copy.deepcopy(template)
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['copies'], 'x-capability': capability,
                 'x-mcp-exposed': True, 'x-shared-service-operation': name})
    base['parameters'] = [{'name': param, 'in': 'path', 'required': True, 'schema': R('Id')}] + ([] if body is None else [{'$ref': '#/components/parameters/IdempotencyKey'}])
    if body is None:
        base.pop('requestBody', None)
    else:
        base['requestBody'] = {'required': True, 'content': {'application/json': {'schema': body}}}
    code = '201' if name == 'create_copy' else '200'
    base['responses'] = {code: {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(data)}}},
                         **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
    return plain(base)


OPS = [
    ('list_copies', 'GET', '/workspaces/{workspace_id}/copies', 'workspace_id', 'workspaces.read', 'List the presentation copies',
     "The workspace's copies: named groups of slot slides that the deck (template 1.4.5+) prints after a Copy title slide. Copies are shared by the "
     "Shortlist, Selection and Final lanes; a slot is in at most one copy. Also returns the workspace row_version every copy write needs.",
     R('CopyList'), None),
    ('create_copy', 'POST', '/workspaces/{workspace_id}/copies', 'workspace_id', 'workspaces.write', 'Group slots into a copy',
     'Creates a copy of the given active slots (1-200) with an optional title and subtitle (no title = automatic "Copy N"). Slots already in another '
     'copy move into the new one; a copy left with no slot is ungrouped. Send the workspace row_version; the draft gets unpublished changes.',
     R('CopyCreated'), R('CopyCreate')),
    ('update_copy', 'PATCH', '/copies/{copy_id}', 'copy_id', 'workspaces.write', 'Rename a copy',
     'Changes the title and/or subtitle printed on the Copy title slide. A blank or null title returns to the automatic "Copy N". '
     'Send the workspace row_version.', R('CopyList'), R('CopyPatch')),
    ('set_copy_slots', 'PUT', '/copies/{copy_id}/slots', 'copy_id', 'workspaces.write', "Replace a copy's slots",
     'Sets exactly which active slots belong to the copy. Slots in another copy move here (an emptied copy is ungrouped); an empty list '
     'ungroups this copy. Send the workspace row_version.', R('CopyList'), R('CopySlotsSet')),
    ('ungroup_copy', 'POST', '/copies/{copy_id}/ungroup', 'copy_id', 'workspaces.write', 'Ungroup a copy',
     'Removes the copy and its title slide; the slides stay in the deck. Send the workspace row_version.', R('CopyList'), R('CopyUngroup')),
]
for name, method, route, param, capability, summary, description, data, body in OPS:
    api['paths'].setdefault(route, {})[method.lower()] = operation(name, method, param, summary, description, data, body, capability)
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
for name, method, route, param, capability, summary, description, data, body in OPS:
    props = {param: R('Id')}
    if body is not None:
        props.update({'idempotency_key': {'type': 'string', 'minLength': 16, 'maxLength': 200}, 'body': body})
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props)})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(data)
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    read = method == 'GET'
    catalog['tools'].append({'name': name, 'description': f'{summary}. {description}', 'operationId': name, 'http': {'method': method, 'path': route},
                             'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': read, 'destructiveHint': name == 'ungroup_copy', 'idempotentHint': read or method == 'PUT', 'openWorldHint': False}})
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
for group in parity['groups']:
    group['ui_sources'] = list(dict.fromkeys('apps/web/components/WorkspacePresentationView.tsx' if source == 'apps/web/components/WorkspaceReviewView.tsx' else source
                                             for source in group['ui_sources']))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'copies']
symbols = {'list_copies': 'listCopies', 'create_copy': 'createCopy', 'update_copy': 'updateCopy', 'set_copy_slots': 'setCopySlots', 'ungroup_copy': 'ungroupCopy'}
parity['groups'].append({'id': 'copies', 'label': 'Presentation copies: group slides under a Copy title slide, rename, regroup, ungroup',
                         'ui_sources': ['apps/web/components/slide-editor/CopyLayer.tsx', 'apps/web/components/slide-editor/copy-ops.ts'],
                         'operations': [{'operation': op, 'domain_symbol': symbol, 'domain_source': 'packages/central/src/copies.ts', 'http_source': 'apps/web/lib/copies-http.ts'}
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
