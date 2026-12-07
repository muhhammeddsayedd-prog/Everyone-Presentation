"""Cycle 14 (Breadfast test, 2026-12-07), export agent, contract side. Source generation only; idempotent.

  export        every call is recorded as an export attempt (m65); a database timeout is reported with what to do next.
  check_export  lists the lane's recent export attempts (stage, milliseconds per stage, error) and, for a lane that was never
                exported, says what the last try ran into. CheckExportResult gains the optional `attempts` list.

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py
  python tools/check_m07_parity.py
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


DESCRIPTIONS = {
    'export': ('Download a lane at any time as PDF, PowerPoint or Keynote (lane defaults to selection, format to pdf). Measures and renders '
               'when needed, reuses what is already rendered, and answers a download link to give the person (it opens only for people signed in '
               'to Studio who may see the project; for a client use share_with_client). If it says pending, wait_for_job, then call export again '
               'with the same arguments and key. Every call is recorded (attempt_id); check_export lists recent attempts and why one stopped.'),
    'check_export': ('What the client will see in an exported version: slide by slide (person, role, fields), people without a picture, whether '
                     'the presentation changed since, and the slides\' pictures as one image. Give version_id, or workspace_id with a lane for its '
                     'latest export. Also lists the lane\'s recent export attempts (how far each got, seconds per step, the error if it stopped); '
                     'for a lane never exported it says what the last try ran into.'),
}
ATTEMPTS = {
    'type': 'array',
    'description': 'Cycle 14 (m65): recent export attempts of this lane, newest first. status ready, pending (still rendering when the call '
                   'ended), blocked, failed, running or abandoned (the call was cut off); summary says it in words.',
    'items': {'type': 'object', 'additionalProperties': True, 'required': ['id', 'status', 'stage', 'summary'], 'properties': {
        'id': {'type': 'string'}, 'lane': {'type': 'string'}, 'format': {'type': 'string'}, 'status': {'type': 'string'}, 'stage': {'type': 'string'},
        'started_at': {'type': 'string'}, 'duration_ms': {'anyOf': [{'type': 'integer'}, {'type': 'null'}]},
        'stage_ms': {'type': 'object', 'additionalProperties': {'type': 'number'}},
        'error': {'anyOf': [{'type': 'object', 'additionalProperties': True}, {'type': 'null'}]},
        'version_id': {'anyOf': [{'type': 'string'}, {'type': 'null'}]}, 'job_id': {'anyOf': [{'type': 'string'}, {'type': 'null'}]},
        'summary': {'type': 'string'}}},
}

# MCP catalog.
path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(read_source(path))
changed = []
for tool in catalog['tools']:
    if tool['name'] in DESCRIPTIONS:
        tool['description'] = DESCRIPTIONS[tool['name']]
        changed.append(tool['name'])
    if tool['name'] == 'check_export':
        result = tool['outputSchema']['$defs']['CheckExportResult']
        result['properties']['attempts'] = json.loads(json.dumps(ATTEMPTS))
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

# OpenAPI: the operation descriptions (text edit keeps the rest of the file's layout) and CheckExportResult.attempts.
openapi = ROOT / 'contracts/openapi.yaml'
text = read_source(openapi)
for operation, description in DESCRIPTIONS.items():
    anchor = text.index(f'\n      operationId: {operation}\n')
    block_end = text.index('\n  /', anchor)
    start = text.index('\n      description: ', anchor, block_end)
    end = start + 1
    lines = text[start + 1:block_end].split('\n')
    count = 1
    while count < len(lines) and lines[count].startswith('        '):
        count += 1
    end = start + 1 + len('\n'.join(lines[:count]))
    dumped = yaml.safe_dump({'description': description}, sort_keys=False, allow_unicode=True, width=140).rstrip('\n')
    new_block = '\n'.join('      ' + line for line in dumped.split('\n'))
    text = text[:start + 1] + new_block + text[end:]
lines = text.split('\n')
if '    CheckExportResult:' in lines:
    head = lines.index('    CheckExportResult:')
    stop = next(i for i in range(head + 1, len(lines)) if lines[i].startswith('    ') and not lines[i].startswith('     '))
    props = next((i for i in range(head + 1, stop) if lines[i] == '      properties:'), None)
    if props is not None and not any(line == '        attempts:' for line in lines[head:stop]):
        dumped = yaml.safe_dump({'attempts': ATTEMPTS}, sort_keys=False, allow_unicode=True, width=140)
        lines[props + 1:props + 1] = ['        ' + line for line in dumped.rstrip('\n').split('\n')]
        changed.append('CheckExportResult.attempts')
text = '\n'.join(lines)
write_source(openapi, text)
print(json.dumps({'changed': changed}))
