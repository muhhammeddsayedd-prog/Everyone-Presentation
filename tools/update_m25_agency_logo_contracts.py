"""m25 contract parity: the agency logo (workspace field, cover snapshot) and editorial template 1.4.2.

Edits contracts/openapi.yaml (the source of truth): Workspace gains `agency_logo_asset_id` (nullable, always sent by
this release), WorkspacePatch accepts it, ReviewCover carries it only when one is selected, and 1.4.2 versions can be
exported as an editable PowerPoint. Regenerates the runtime schemas and refreshes the MCP catalog's embedded copies of
those schemas so API and MCP stay identical. Idempotent; keeps each file's newline bytes."""
import json
import subprocess
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
OLD, NEW = '(1.2.0, 1.3.0, 1.4.0 or 1.4.1)', '(1.2.0, 1.3.0, 1.4.0, 1.4.1 or 1.4.2)'
NULLABLE_ID = "          anyOf:\n          - $ref: '#/components/schemas/Id'\n          - type: 'null'\n"


def write_source(path, text):
    previous = path.read_bytes()
    ending = b'\r\n' if b'\r\n' in previous else b'\n'
    path.write_bytes(text.replace('\r\n', '\n').encode('utf-8').replace(b'\n', ending))


def once(text, old, new):
    if new in text:
        return text
    assert text.count(old) == 1, old[:80]
    return text.replace(old, new)


openapi = ROOT / 'contracts/openapi.yaml'
text = openapi.read_bytes().decode('utf-8').replace('\r\n', '\n')
text = text.replace('template ' + OLD[1:], 'template ' + NEW[1:]).replace('template ' + OLD, 'template ' + NEW)
enum = '        template_version:\n          type: string\n          enum:\n          - 1.2.0\n          - 1.3.0\n          - 1.4.0\n          - 1.4.1\n      required:\n      - version_id\n'
if enum in text:
    text = text.replace(enum, enum.replace('          - 1.4.1\n', '          - 1.4.1\n          - 1.4.2\n'))

# Workspace: the agency logo is always present (null when none is selected).
workspace_logo = "          description: Read-only canonical project display name; edit through update_project\n        logo_asset_id:\n" + NULLABLE_ID
text = once(text, workspace_logo, workspace_logo + "        agency_logo_asset_id:\n          description: Agency logo shown lower left on the cover (template 1.4.2); null when none is selected\n" + NULLABLE_ID)
text = once(text, "      - logo_asset_id\n      - logo_placement\n      - active_output\n      - row_version\n      - draft_revision\n",
            "      - logo_asset_id\n      - agency_logo_asset_id\n      - logo_placement\n      - active_output\n      - row_version\n      - draft_revision\n")
# WorkspacePatch: optional.
patch_logo = "    WorkspacePatch:\n      type: object\n      additionalProperties: false\n      properties:\n        row_version:\n          $ref: '#/components/schemas/RowVersion'\n        logo_asset_id:\n" + NULLABLE_ID
text = once(text, patch_logo, patch_logo + "        agency_logo_asset_id:\n          description: Select (asset id of a ready logo upload) or clear (null) the agency logo\n" + NULLABLE_ID)
write_source(openapi, text)

api = yaml.safe_load(openapi.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
# ReviewCover: the agency logo is captured only when one is selected (optional, never null).
COVER_LOGO = ("          - shortlist\n        logo_asset_id:\n          anyOf:\n          - *id008\n          - type: 'null'\n"
              "        logo_placement:\n          type: string\n          enum:\n          - cover\n          - every_slide\n      required:\n      - project_name\n")
AGENCY = ("        agency_logo_asset_id:\n          description: Agency logo (template 1.4.2 cover, lower left); present only when one is selected\n"
          "          allOf:\n          - *id008\n")
text = once(text, COVER_LOGO, COVER_LOGO.replace("        logo_placement:\n", AGENCY + "        logo_placement:\n"))
write_source(openapi, text)
api = yaml.safe_load(openapi.read_text(encoding='utf-8'))
schemas = api['components']['schemas']

assert 'agency_logo_asset_id' in schemas['Workspace']['required']
assert 'agency_logo_asset_id' in schemas['WorkspacePatch']['properties']
assert 'agency_logo_asset_id' in schemas['ReviewCover']['properties'] and 'agency_logo_asset_id' not in schemas['ReviewCover']['required']
# Later releases (1.4.3) extend the list; a re-run keeps them.
assert schemas['PptxDownload']['properties']['template_version']['enum'][:5] == ['1.2.0', '1.3.0', '1.4.0', '1.4.1', '1.4.2']
subprocess.run([sys.executable, str(ROOT / 'tools/generate_runtime_contracts.py')], check=True)


def converted(value):
    if isinstance(value, dict):
        return {k: v.replace('#/components/schemas/', '#/$defs/') if k == '$ref' else converted(v) for k, v in value.items()}
    if isinstance(value, list):
        return [converted(v) for v in value]
    return value


path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
refreshed = {name: converted(schemas[name]) for name in ('Workspace', 'WorkspacePatch', 'ReviewCover', 'PptxDownload')}
touched = set()
for tool in catalog['tools']:
    if OLD in tool.get('description', ''):
        tool['description'] = tool['description'].replace(OLD, NEW)
    for side in ('inputSchema', 'outputSchema'):
        defs = tool.get(side, {}).get('$defs')
        if defs:
            for name, schema in refreshed.items():
                if name in defs:
                    defs[name] = schema; touched.add(name)
write_source(path, json.dumps(catalog, indent=2) + '\n')
print('updated', openapi, path, sorted(touched))
