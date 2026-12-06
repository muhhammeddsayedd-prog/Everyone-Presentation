"""Cycle 13, MCP journey layer phase 1 (docs/mcp-journey-layer-plan.md). Source generation only; idempotent.

get_capabilities gains an optional `server` block (deploy parity): build SHA, central contract, schema level
(m55 `eps_schema_level`: latest, total and which required migrations are missing) and tool counts.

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


VERSION = {'type': 'string', 'pattern': '^[0-9]{14}$'}
SERVER_INFO = {
    'type': 'object', 'additionalProperties': False,
    'description': 'What is deployed and against which database level, for deploy-parity checks.',
    'properties': {
        'build_sha': {'anyOf': [{'type': 'string', 'pattern': '^[0-9a-f]{7,40}$'}, {'type': 'null'}]},
        'contract': {'type': 'string', 'description': 'Central response contract this build declares.'},
        'schema': {'type': 'object', 'additionalProperties': False, 'properties': {
            'status': {'type': 'string', 'enum': ['ok', 'missing_migrations', 'unavailable'],
                       'description': 'unavailable means the database cannot report its level (before m55).'},
            'latest': {'anyOf': [VERSION, {'type': 'null'}]},
            'total': {'anyOf': [{'type': 'integer', 'minimum': 0}, {'type': 'null'}]},
            'missing': {'type': 'array', 'items': VERSION, 'description': 'Required migrations this database does not have.'},
            'required_latest': VERSION},
            'required': ['status', 'latest', 'total', 'missing', 'required_latest']},
        'tool_counts': {'type': 'object', 'additionalProperties': {'type': 'integer', 'minimum': 0},
                        'description': 'MCP tools per toolset.'},
    },
    'required': ['build_sha', 'contract', 'schema', 'tool_counts'],
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas['ServerInfo'] = SERVER_INFO
schemas['Capabilities']['properties']['server'] = {'$ref': '#/components/schemas/ServerInfo'}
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
touched = []
for tool in catalog['tools']:
    for side in ('inputSchema', 'outputSchema'):
        defs = tool[side].get('$defs', {})
        if 'Capabilities' in defs:
            body = {k: v for k, v in tool[side].items() if k != '$defs'}
            tool[side]['$defs'] = closure(refs(body) | set(defs))
            touched.append(tool['name'])
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'refreshed': touched}))
