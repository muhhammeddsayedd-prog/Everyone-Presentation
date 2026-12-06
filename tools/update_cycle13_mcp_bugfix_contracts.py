"""Cycle 13 MCP bug report (2026-12-06), contract side. Source generation only; idempotent.

  EPS-07  adjust_roles RoleChange.requirements lists the 11 requirement keys, all optional (missing keys default to
          empty), so a caller no longer has to guess them.
  EPS-09  search_candidates (MCP catalog only) accepts facets as an object as well as a JSON string; the HTTP query
          parameter stays a JSON string.

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py
"""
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


TEXT = {'anyOf': [{'type': 'string', 'maxLength': 2000}, {'type': 'null'}]}
LIST = {'description': 'A list of short strings (a single string is accepted as a one-item list).',
        'anyOf': [{'type': 'array', 'maxItems': 50, 'items': {'type': 'string', 'maxLength': 500}}, {'type': 'string', 'maxLength': 500}, {'type': 'null'}]}
REQUIREMENTS = {
    'type': 'object',
    'additionalProperties': False,
    'description': 'Any of the 11 role requirement keys; keys left out are empty on add and unchanged on update.',
    'properties': {
        'age_range': TEXT, 'gender_requirement': TEXT, 'appearance_performance': TEXT, 'languages': LIST, 'accents': LIST,
        'skills': LIST, 'scene_references': LIST, 'shoot_dates': LIST, 'location': TEXT, 'availability_requirements': TEXT,
        'other_instructions': TEXT,
    },
}
FACETS_DESCRIPTION = ('Appearance/profile facet filters as an object {facet_key: [values]} (or the same object JSON-encoded), using '
                      'get_candidate_facets keys such as playing_age, stated_gender, city. OR within a facet, AND across facets. '
                      'age_or_range is not a facet: pass it as its own filter.')

# OpenAPI: RoleChange.requirements (text edit keeps the rest of the file's layout).
openapi = ROOT / 'contracts/openapi.yaml'
text = read_source(openapi)
start = text.index('\n    RoleChange:\n')
end = text.index('\n    AdjustRolesInput:\n')
loaded = yaml.safe_load(text[start:end])['RoleChange']
loaded['properties']['requirements'] = json.loads(json.dumps(REQUIREMENTS))
dumped = yaml.safe_dump({'RoleChange': loaded}, sort_keys=False, allow_unicode=True, width=140)
new_block = '\n' + '\n'.join('    ' + line for line in dumped.rstrip('\n').split('\n'))
write_source(openapi, text[:start] + new_block + text[end:])

# MCP catalog.
path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(read_source(path))
changed = []
for tool in catalog['tools']:
    if tool['name'] == 'adjust_roles':
        tool['inputSchema']['$defs']['RoleChange']['properties']['requirements'] = json.loads(json.dumps(REQUIREMENTS))
        changed.append('adjust_roles')
    if tool['name'] == 'search_candidates' and 'facets' in tool['inputSchema']['properties']:
        tool['inputSchema']['properties']['facets'] = {
            'anyOf': [{'type': 'object', 'maxProperties': 40, 'additionalProperties': {'type': 'array', 'maxItems': 50, 'items': {'type': 'string', 'maxLength': 100}}},
                      {'type': 'string', 'maxLength': 4000}],
            'description': FACETS_DESCRIPTION}
        changed.append('search_candidates')

# EPS-08: Job.last_attempt_error (m60), returned to cycle 13 clients for jobs that retried or failed.
LAST_ATTEMPT = {
    'description': 'Cycle 13 (m60): the error of the previous attempt of a job that retried or failed (codes only); null when none was kept. '
                   'Absent for earlier clients.',
    'anyOf': [{'type': 'object', 'additionalProperties': False, 'required': ['code', 'attempt', 'at'], 'properties': {
        'code': {'type': 'string', 'pattern': '^[A-Z][A-Z0-9_]{1,63}$'},
        'reason_code': {'type': 'string', 'pattern': '^[A-Z][A-Z0-9_]{1,63}$'},
        'attempt': {'type': 'integer', 'minimum': 0},
        'at': {'type': 'string', 'maxLength': 40}}}, {'type': 'null'}],
}
jobs_touched = 0
for tool in catalog['tools']:
    for schema in (tool.get('outputSchema'), tool.get('inputSchema')):
        job = (schema or {}).get('$defs', {}).get('Job')
        if isinstance(job, dict) and 'properties' in job:
            job['properties']['last_attempt_error'] = json.loads(json.dumps(LAST_ATTEMPT))
            jobs_touched += 1
changed.append(f'Job x{jobs_touched}')
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

# OpenAPI Job: the file uses YAML anchors, so the property is inserted as text under Job's own `properties:`.
text = read_source(openapi)
lines = text.split('\n')
job_line = lines.index('    Job:')
job_end = next(i for i in range(job_line + 1, len(lines)) if lines[i].startswith('    ') and not lines[i].startswith('     '))
props_line = next(i for i in range(job_line + 1, job_end) if lines[i] == '      properties:')
if not any(line == '        last_attempt_error:' for line in lines[job_line:job_end]):
    dumped = yaml.safe_dump({'last_attempt_error': LAST_ATTEMPT}, sort_keys=False, allow_unicode=True, width=140)
    lines[props_line + 1:props_line + 1] = ['        ' + line for line in dumped.rstrip('\n').split('\n')]
    write_source(openapi, '\n'.join(lines))
print(json.dumps({'changed': changed}))
