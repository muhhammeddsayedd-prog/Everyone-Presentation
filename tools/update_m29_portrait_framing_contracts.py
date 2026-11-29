"""m29 contract parity: portrait framing for editorial template 1.4.3.

Edits contracts/openapi.yaml (the source of truth): PortraitCrop accepts an optional `zoom` (1..4), and the new
`request_portrait_framing` operation (POST /workspaces/{workspace_id}/portrait-framing, no body, no Idempotency-Key:
it is safe to repeat) returns PortraitFraming. Regenerates the runtime schemas, refreshes the MCP catalog's embedded
PortraitCrop copies, adds the MCP tool, the parity row and the operation index line. Idempotent; keeps each file's
newline bytes. Run with an interpreter that has PyYAML (see SKILLS_SETUP.md for the isolated environment)."""
import json
import subprocess
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
NAME = 'request_portrait_framing'
PATH = '/workspaces/{workspace_id}/portrait-framing'
SUMMARY = 'Find the face in every pinned project portrait for consistent framing'
DESCRIPTION = ('Find the face in every pinned project portrait so template 1.4.3 frames them all to one face size and eye line. '
               'Queues detection only where it is missing; safe to repeat. Returns counts and each picture\'s face geometry.')
ZOOM_DESCRIPTION = 'Optional zoom of the person-specific crop: 1 = the plain cover crop, up to 4. Drawn by template 1.4.3 and later.'


def write_source(path, text):
    previous = path.read_bytes()
    ending = b'\r\n' if b'\r\n' in previous else b'\n'
    if ending == b'\r\n':
        assert previous.count(b'\n') == previous.count(b'\r\n'), f'{path}: mixed newlines require explicit reconciliation.'
    path.write_bytes(text.replace('\r\n', '\n').encode('utf-8').replace(b'\n', ending))


def once(text, old, new, done=None):
    if (done or new) in text:
        return text
    assert text.count(old) == 1, old[:120]
    return text.replace(old, new)


def converted(value):
    if isinstance(value, dict):
        return {k: v.replace('#/components/schemas/', '#/$defs/') if k == '$ref' else converted(v) for k, v in value.items()}
    if isinstance(value, list):
        return [converted(v) for v in value]
    return value


ERRORS = ''.join(f"""        '{code}':
          description: {text}
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/ErrorResponse'
""" for code, text in [('400', 'Malformed input'), ('401', 'Authentication missing or invalid'), ('403', 'Required capability or scope absent'),
                       ('404', 'Resource not found in accessible scope'), ('429', 'Rate limit; inspect Retry-After'),
                       ('503', 'Temporary dependency unavailable')])
PATH_ITEM = f"""  {PATH}:
    post:
      operationId: {NAME}
      summary: {SUMMARY}
      description: "{DESCRIPTION}"
      tags:
      - review
      responses:
        '200':
          description: Successful operation
          content:
            application/json:
              schema:
                type: object
                additionalProperties: false
                properties:
                  request_id:
                    type: string
                  data:
                    $ref: '#/components/schemas/PortraitFraming'
                  warnings:
                    type: array
                    items:
                      $ref: '#/components/schemas/Warning'
                required:
                - request_id
                - data
{ERRORS}      x-capability: workspaces.write
      x-mcp-exposed: true
      x-shared-service-operation: {NAME}
      security:
      - InternalBearer: []
      parameters:
      - name: workspace_id
        in: path
        required: true
        schema:
          $ref: '#/components/schemas/Id'
"""
THOUSANDTH = "              type: integer\n              minimum: 0\n              maximum: 1000\n"
SCHEMAS = f"""    PortraitSubject:
      type: object
      additionalProperties: false
      description: Where the face is in one pinned project portrait (technical cropping geometry, never identity). face and eyes are in
        thousandths (0..1000) of the picture's width/height; both are null unless status is found, and eyes may be null even then.
      properties:
        asset_id:
          $ref: '#/components/schemas/Id'
        status:
          type: string
          enum:
          - found
          - none
          - pending
          description: found = a face was detected; none = no face (plain cover crop); pending = detection queued, running or not available.
        width:
          type: integer
          minimum: 1
          maximum: 4096
          description: Picture width in pixels
        height:
          type: integer
          minimum: 1
          maximum: 4096
          description: Picture height in pixels
        face:
          anyOf:
          - type: array
            description: '[x, y, width, height] of the face box'
            minItems: 4
            maxItems: 4
            items:
{THOUSANDTH}          - type: 'null'
        eyes:
          anyOf:
          - type: array
            description: '[[x, y], [x, y]] eye points'
            minItems: 2
            maxItems: 2
            items:
              type: array
              minItems: 2
              maxItems: 2
              items:
                type: integer
                minimum: 0
                maximum: 1000
          - type: 'null'
      required:
      - asset_id
      - status
      - width
      - height
      - face
      - eyes
    PortraitFraming:
      type: object
      additionalProperties: false
      description: Portrait framing state of a project's pinned portraits (active cast). framed + no_face + pending equals the number of
        subjects; queued_jobs counts detection jobs created by this call (0 when detection is disabled).
      properties:
        enabled:
          type: boolean
          description: Whether face detection is switched on; when false nothing is queued and pictures use their plain cover crop.
        detector_version:
          anyOf:
          - type: string
            pattern: '^portrait-subject\\.v[1-9][0-9]{{0,3}}$'
          - type: 'null'
        portraits:
          type: integer
          minimum: 0
          maximum: 1000
        framed:
          type: integer
          minimum: 0
          maximum: 1000
        no_face:
          type: integer
          minimum: 0
          maximum: 1000
        pending:
          type: integer
          minimum: 0
          maximum: 1000
        queued_jobs:
          type: integer
          minimum: 0
          maximum: 1000
        subjects:
          type: array
          maxItems: 1000
          items:
            $ref: '#/components/schemas/PortraitSubject'
      required:
      - enabled
      - detector_version
      - portraits
      - framed
      - no_face
      - pending
      - queued_jobs
      - subjects
"""

openapi = ROOT / 'contracts/openapi.yaml'
text = openapi.read_bytes().decode('utf-8').replace('\r\n', '\n')
crop_old = """    PortraitCrop:
      type: object
      additionalProperties: false
      description: Focus point (0..1 of width/height), used identically by preview, PDF and PowerPoint. No other keys (no crop rectangle).
      properties:
        focal_x:
          type: number
          minimum: 0
          maximum: 1
        focal_y:
          type: number
          minimum: 0
          maximum: 1
      required:
"""
crop_new = f"""    PortraitCrop:
      type: object
      additionalProperties: false
      description: Focus point (0..1 of width/height) and optional zoom, used identically by preview, PDF and PowerPoint. No other keys (no
        crop rectangle).
      properties:
        focal_x:
          type: number
          minimum: 0
          maximum: 1
        focal_y:
          type: number
          minimum: 0
          maximum: 1
        zoom:
          type: number
          minimum: 1
          maximum: 4
          description: '{ZOOM_DESCRIPTION}'
      required:
"""
text = once(text, crop_old, crop_new)
text = once(text, "    WorkspaceCandidateAdded:\n", SCHEMAS + "    WorkspaceCandidateAdded:\n", done='    PortraitFraming:\n')
text = once(text, "  /workspaces/{workspace_id}/retirements/{resource_id}:\n", PATH_ITEM + "  /workspaces/{workspace_id}/retirements/{resource_id}:\n", done=f'  {PATH}:\n')
write_source(openapi, text)

api = yaml.safe_load(openapi.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
assert schemas['PortraitCrop']['properties']['zoom'] == {'type': 'number', 'minimum': 1, 'maximum': 4, 'description': ZOOM_DESCRIPTION}
assert schemas['PortraitCrop']['required'] == ['focal_x', 'focal_y']
assert schemas['PortraitFraming']['properties']['detector_version']['anyOf'][0]['pattern'] == '^portrait-subject\\.v[1-9][0-9]{0,3}$'
operation = api['paths'][PATH]['post']
assert operation['operationId'] == NAME and operation['description'] == DESCRIPTION and 'requestBody' not in operation
subprocess.run([sys.executable, str(ROOT / 'tools/generate_runtime_contracts.py')], check=True)

path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
for tool in catalog['tools']:
    for side in ('inputSchema', 'outputSchema'):
        defs = tool.get(side, {}).get('$defs')
        if defs and 'PortraitCrop' in defs:
            defs['PortraitCrop'] = converted(schemas['PortraitCrop'])
success = operation['responses']['200']['content']['application/json']['schema']
entry = {
    'name': NAME, 'description': DESCRIPTION, 'operationId': NAME, 'http': {'method': 'POST', 'path': PATH}, 'capability': 'workspaces.write',
    'inputSchema': {'type': 'object', 'additionalProperties': False, 'properties': {'workspace_id': {'$ref': '#/$defs/Id'}},
                    'required': ['workspace_id'], '$defs': {'Id': converted(schemas['Id'])}},
    'outputSchema': {**converted(success), '$defs': {name: converted(schemas[name]) for name in ('Id', 'PortraitFraming', 'PortraitSubject', 'Warning')}},
    'annotations': {'readOnlyHint': False, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False},
}
tools = catalog['tools']
index = next((i for i, tool in enumerate(tools) if tool['name'] == NAME), None)
if index is None:
    after = next(i for i, tool in enumerate(tools) if tool['name'] == 'request_workspace_review_fit')
    tools.insert(after + 1, entry)
else:
    tools[index] = entry
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
group = next(group for group in parity['groups'] if group['id'] == 'review')
row = {'operation': NAME, 'domain_symbol': 'requestPortraitFraming', 'domain_source': 'packages/central/src/review.ts', 'http_source': 'apps/web/lib/review-http.ts'}
rows = [item for item in group['operations'] if item['operation'] != NAME]
after = next(i for i, item in enumerate(rows) if item['operation'] == 'request_workspace_review_fit')
group['operations'] = rows[:after + 1] + [row] + rows[after + 1:]
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'docs/integrations/OPERATION_INDEX.md'
index_text = path.read_bytes().decode('utf-8').replace('\r\n', '\n')
anchor = '| `request_workspace_review_fit` | `POST /workspaces/{workspace_id}/review/fit` | workspaces.write | Yes |'
line = f'| `{NAME}` | `POST {PATH}` | workspaces.write; safe to repeat (queues only missing face detection) | Yes |'
index_text = once(index_text, anchor, anchor + '\n' + line, done=line)
write_source(path, index_text)
print('updated', openapi, ROOT / 'contracts/mcp-tool-catalog.json', ROOT / 'contracts/operation-parity.json', path)
