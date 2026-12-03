"""Cycle 12: Home overview and the user's own guide progress. Source generation only; idempotent.

  get_home_overview   GET   /home            projects.read   ranked attention, pulse, recent workspaces, jobs, guest links
  get_onboarding      GET   /me/onboarding   projects.read   the acting user's welcome/tutorial/checklist progress
  update_onboarding   PATCH /me/onboarding   projects.read   record progress (own row only, row_version + Idempotency-Key)

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import copy
import json
import re
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
TOURS = ['workspace', 'cast', 'presentation', 'share', 'library']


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
COUNT = {'type': 'integer', 'minimum': 0}
MAYBE = {'anyOf': [COUNT, {'type': 'null'}]}
STAMP = {'type': 'string', 'format': 'date-time'}
MAYBE_STAMP = {'anyOf': [STAMP, {'type': 'null'}]}
LANE = {'type': 'string', 'enum': ['shortlist', 'selection', 'final']}
TOUR = {'type': 'string', 'enum': TOURS}
TIP = {'type': 'string', 'pattern': '^[a-z][a-z0-9-]{0,47}$'}
plain = lambda value: json.loads(json.dumps(value))

SCHEMAS = {
    'HomeAttention': obj({
        'kind': {'type': 'string', 'enum': ['job_failed', 'job_waiting', 'roles_unclear', 'cast_unreviewed', 'open_slots', 'link_expiring', 'feedback_unresolved', 'unpublished_changes']},
        'tone': {'type': 'string', 'enum': ['danger', 'warning', 'info']}, 'count': COUNT,
        'title': {'type': 'string', 'description': 'Plain sentence, e.g. "3 roles need clarification".'},
        'project_name': {'anyOf': [STR, {'type': 'null'}], 'description': 'Project (or guest link label) the item belongs to, when it belongs to one.'},
        'href': {'type': 'string', 'description': 'Studio address that resolves the item.'}}),
    'HomeWorkspace': obj({
        'id': R('Id'), 'project_id': R('Id'), 'project_name': STR, 'client_name': {'anyOf': [STR, {'type': 'null'}]}, 'logo_asset_id': {'anyOf': [R('Id'), {'type': 'null'}]},
        'active_output': LANE, 'updated_at': STAMP, 'has_unpublished_changes': {'type': 'boolean'}, 'href': STR,
        'lanes': {'anyOf': [obj({'shortlist': COUNT, 'selection': COUNT, 'final': MAYBE}), {'type': 'null'}], 'description': 'Null when the workspace summary was not read.'},
        'open_slots': MAYBE, 'roles_needing_clarification': MAYBE, 'unreviewed_candidates': MAYBE, 'cast_count': MAYBE,
        'latest_ready': {'type': 'array', 'items': obj({'series_id': R('Id'), 'output_type': LANE, 'version_no': {'type': 'integer', 'minimum': 1}})}}),
    'HomeJob': obj({
        'id': R('Id'), 'kind': STR, 'status': {'type': 'string', 'enum': ['queued', 'running', 'waiting_for_input', 'failed']}, 'stage': STR,
        'progress_completed': COUNT, 'progress_total': MAYBE, 'updated_at': STAMP, 'href': STR}),
    'HomeFeedbackCounts': obj({'preferred': COUNT, 'maybe': COUNT, 'not_preferred': COUNT, 'comment_count': COUNT, 'unresolved_count': COUNT}),
    'HomeLink': obj({
        'id': R('Id'), 'series_id': R('Id'), 'label': STR, 'expires_at': STAMP, 'expires_in_days': COUNT,
        'latest_ready_version_id': {'anyOf': [R('Id'), {'type': 'null'}]}, 'href': STR,
        'feedback': {'anyOf': [R('HomeFeedbackCounts'), {'type': 'null'}], 'description': 'Totals for the version the link shows; null when unread.'}}),
    'HomeOverview': {**obj({
        'generated_at': STAMP,
        'available': obj({k: {'type': 'boolean'} for k in ['projects', 'workspaces', 'jobs', 'sharing']}),
        'pulse': obj({k: MAYBE for k in ['projects', 'open_slots', 'unreviewed_candidates', 'ready_versions', 'active_links', 'jobs_running']}),
        'attention': {'type': 'array', 'maxItems': 8, 'items': R('HomeAttention')},
        'workspaces': {'type': 'array', 'maxItems': 8, 'items': R('HomeWorkspace')},
        'jobs': {'type': 'array', 'maxItems': 6, 'items': R('HomeJob')},
        'links': {'type': 'array', 'maxItems': 6, 'items': R('HomeLink')}}),
        'description': 'The Studio dashboard, composed from the acting user\'s existing scoped reads. An unavailable source gives null counts (never zero).'},
    'Onboarding': {**obj({
        'is_new': {'type': 'boolean', 'description': 'True until the user has saved any guide progress; the welcome guide opens on Home.'},
        'welcome_completed_at': MAYBE_STAMP, 'checklist_dismissed_at': MAYBE_STAMP,
        'tours': {'type': 'object', 'additionalProperties': False, 'properties': {t: STAMP for t in TOURS}, 'description': 'Completed workspace tutorials and when.'},
        'dismissed_tips': {'type': 'array', 'maxItems': 100, 'items': TIP},
        'row_version': {'type': 'integer', 'minimum': 0, 'description': '0 before the first save.'}, 'updated_at': MAYBE_STAMP}),
        'description': "The acting user's own guide progress. It never grants anything; it only decides what guidance is shown."},
    'OnboardingPatch': {**obj({
        'row_version': {'type': 'integer', 'minimum': 0, 'description': 'The row_version you read (0 before the first save); stale writes return 409.'},
        'welcome_completed': {'type': 'boolean'}, 'checklist_dismissed': {'type': 'boolean'},
        'complete_tours': {'type': 'array', 'minItems': 1, 'maxItems': 5, 'uniqueItems': True, 'items': TOUR},
        'reset_tours': {'type': 'array', 'minItems': 1, 'maxItems': 5, 'uniqueItems': True, 'items': TOUR},
        'dismiss_tips': {'type': 'array', 'minItems': 1, 'maxItems': 20, 'uniqueItems': True, 'items': TIP},
        'reset': {'type': 'boolean', 'const': True, 'description': 'Start over; sent alone with row_version.'}}, ['row_version']),
        'minProperties': 2, 'description': 'Say what happened; the server stamps the times.'},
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
    base.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['home'], 'x-capability': 'projects.read', 'x-mcp-exposed': True,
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
    ('get_home_overview', 'GET', '/home', 'Read the Home dashboard',
     "What needs the acting user now (failed or waiting jobs, roles needing clarification, people not reviewed, open slots, guest links expiring "
     "within 7 days, unresolved guest comments), the pulse counts, the most recently changed workspaces with their Shortlist/Selection/Final sizes, "
     "running processing and active guest links. Composed from the user's existing scoped reads; a source the user cannot read is unavailable and its "
     "counts are null, never zero.", R('HomeOverview'), None),
    ('get_onboarding', 'GET', '/me/onboarding', "Read the user's guide progress",
     "The acting user's own welcome guide, workspace tutorials, Home checklist and dismissed tips. is_new is true before anything was saved.",
     R('Onboarding'), None),
    ('update_onboarding', 'PATCH', '/me/onboarding', "Record the user's guide progress",
     "Record what the acting user did with the guidance: finished or reopened the welcome guide, completed or reset tutorials (workspace, cast, "
     "presentation, share, library), dismissed the checklist or tips, or reset everything. Own record only; send the row_version you read.",
     R('Onboarding'), R('OnboardingPatch')),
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
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'home']
parity['groups'].append({'id': 'home', 'label': 'Home dashboard and guide progress (welcome, tutorials, checklist)',
                         'ui_sources': ['apps/web/components/home/HomeView.tsx', 'apps/web/components/onboarding/useOnboarding.tsx'],
                         'operations': [{'operation': 'get_home_overview', 'domain_symbol': 'getHomeOverview', 'domain_source': 'apps/web/lib/home.ts', 'http_source': 'apps/web/lib/home-http.ts'},
                                        {'operation': 'get_onboarding', 'domain_symbol': 'getOnboarding', 'domain_source': 'packages/central/src/onboarding.ts', 'http_source': 'apps/web/lib/home-http.ts'},
                                        {'operation': 'update_onboarding', 'domain_symbol': 'updateOnboarding', 'domain_source': 'packages/central/src/onboarding.ts', 'http_source': 'apps/web/lib/home-http.ts'}]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(names)}))
