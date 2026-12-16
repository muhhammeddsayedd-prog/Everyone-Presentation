"""c19 S8: MCP call timing (migration m84). Source generation only; idempotent.

  tool_call_report  GET  /workspaces/{workspace_id}/tool-calls?from=&to=  workspaces.read
      per tool, per agent and per agent+tool: calls, failures by code, p50/p95 duration, total time, first/last call
  Role, Slot, Assignment: optional created_at (list_roles, list_slots and list_assignments rows carry it from m84 on).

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
nullable = lambda schema: {'anyOf': [schema, {'type': 'null'}]}
plain = lambda value: json.loads(json.dumps(value))
STAMP = {'type': 'string', 'format': 'date-time'}
COUNT = {'type': 'integer', 'minimum': 0}
MS = {**nullable({'type': 'integer', 'minimum': 0}), 'description': 'Milliseconds; null when there were no calls.'}
CREATED = {'type': 'string', 'format': 'date-time', 'description': 'When it was made (UTC). On list reads from m84 (c19) on.'}

STATS = {'calls': COUNT, 'failures': {**COUNT, 'description': 'Calls whose result was an error.'},
         'failures_by_code': {'type': 'object', 'additionalProperties': {'type': 'integer', 'minimum': 1},
                              'description': 'Failed calls per public error code, e.g. {"DATABASE_BUSY": 2}.'},
         'p50_ms': MS, 'p95_ms': MS, 'total_ms': {**COUNT, 'description': 'Time spent in these calls, summed (wait time).'},
         'first_call_at': nullable(STAMP), 'last_call_at': nullable(STAMP)}
TOOL = {'type': 'string', 'minLength': 1, 'maxLength': 64, 'description': 'The tool, or for read_operation/run_operation the operation it ran.'}
AGENT = {'type': 'string', 'minLength': 1, 'maxLength': 64,
         'description': 'The X-EPS-Agent label (e.g. matcher); without one, session-<8 hex> of the MCP session; unlabelled for a local call.'}
SCHEMAS = {
    'ToolCallStats': {**obj(STATS), 'description': 'Calls, failures by code, p50/p95 duration, total time, first and last call.'},
    'ToolCallToolStats': {**obj({'tool': TOOL, **STATS}), 'description': 'One tool.'},
    'ToolCallAgentStats': {**obj({'agent': AGENT, **STATS}), 'description': 'One agent.'},
    'ToolCallAgentToolStats': {**obj({'agent': AGENT, 'tool': TOOL, **STATS}), 'description': 'One agent and one tool.'},
    'ToolCallReport': {**obj({'workspace_id': R('Id'), 'from': STAMP, 'to': STAMP,
                              'retention_days': {**COUNT, 'description': 'Calls are kept this many days.'},
                              'totals': R('ToolCallStats'),
                              'by_tool': {'type': 'array', 'items': R('ToolCallToolStats')},
                              'by_agent': {'type': 'array', 'items': R('ToolCallAgentStats')},
                              'by_agent_tool': {'type': 'array', 'maxItems': 500, 'items': R('ToolCallAgentToolStats')}}),
                       'description': "Timing of the MCP calls on this workspace in the window (newest 30 days are kept). Calls of a session that "
                                      "worked on this workspace and named no project are counted too. No arguments, names or people are recorded."},
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
for name in ['Role', 'Slot', 'Assignment']:
    schemas[name]['properties']['created_at'] = plain(CREATED)
template = api['paths']['/workspaces/{workspace_id}/availability']['get']


def envelope(data):
    return obj({'request_id': {'type': 'string'}, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])


QUERY = {'from': {**STAMP, 'description': 'Window start (ISO date-time). Default: 24 hours before to.'},
         'to': {**STAMP, 'description': 'Window end (ISO date-time). Default: now. At most 31 days after from.'}}
NAME = 'tool_call_report'
ROUTE = '/workspaces/{workspace_id}/tool-calls'
SUMMARY = 'Report MCP call timing per tool and per agent'
DESCRIPTION = ('Timing evidence for agent runs on one project: per tool, per agent (X-EPS-Agent label, or the MCP session) and per agent and '
               'tool: calls, failures by error code, p50/p95 duration, total time and the first/last call, in a window of at most 31 days '
               '(default the last 24 hours). Calls are kept 30 days. Needs read access to the project.')
base = copy.deepcopy(template)
base.update({'operationId': NAME, 'summary': SUMMARY, 'description': DESCRIPTION, 'tags': ['workspaces'], 'x-capability': 'workspaces.read',
             'x-mcp-exposed': True, 'x-shared-service-operation': NAME})
base['parameters'] = [{'name': 'workspace_id', 'in': 'path', 'required': True, 'schema': R('Id')}] + [{'name': k, 'in': 'query', 'schema': v} for k, v in QUERY.items()]
base['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(R('ToolCallReport'))}}},
                     **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2')}}
api['paths'].setdefault(ROUTE, {})['get'] = plain(base)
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
catalog['tools'] = [t for t in catalog['tools'] if t['name'] != NAME]
# Every copy of Role/Slot/Assignment in other tools' $defs follows OpenAPI.
for tool in catalog['tools']:
    for side in ['inputSchema', 'outputSchema']:
        defs = tool[side].get('$defs', {})
        for name in ['Role', 'Slot', 'Assignment']:
            if name in defs:
                defs[name] = converted(copy.deepcopy(schemas[name]))
props = {'workspace_id': R('Id'), **plain(QUERY)}
input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': ['workspace_id']})
input_schema['$defs'] = closure(refs(props))
output = envelope(R('ToolCallReport'))
output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
catalog['tools'].append({'name': NAME, 'title': 'Call timing report', 'description': f'{SUMMARY}. {DESCRIPTION}', 'operationId': NAME,
                         'http': {'method': 'GET', 'path': ROUTE}, 'capability': 'workspaces.read', 'inputSchema': input_schema, 'outputSchema': output_schema,
                         'annotations': {'readOnlyHint': True, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}})
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'call-timing']
parity['groups'].append({'id': 'call-timing', 'label': 'MCP call timing per tool and per agent (c19, for agent run reports; no screen)',
                         'ui_sources': ['apps/web/lib/call-log-http.ts'],
                         'operations': [{'operation': NAME, 'domain_symbol': 'toolCallReport', 'domain_source': 'packages/central/src/call-log.ts',
                                         'http_source': 'apps/web/lib/call-log-http.ts'}]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': [NAME]}))
