"""Work package E, item 20: delete slides (and undo) through organise_slides, the same plan as the slide editor's Delete.
Source generation only; idempotent.

organise_slides gains delete_slot_ids (with delete_empty_roles and confirm_token: a removal is previewed first and applied
only with the returned token) and restore_role_ids (undo a deletion from its recorded removal). The tool becomes
destructive.

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import json
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
DESCRIPTION = ('Hide or show slides (by slot id), reorder the roles, delete slides and undo a deletion. Hidden slides stay in the workspace but leave '
               'every review link and download. delete_slot_ids first answers needs_confirmation with the slides and casting choices removed (people stay '
               'in the cast library) and a confirm_token; when a role would lose its last slide, ask whether to delete the role too (delete_empty_roles: '
               'true) or keep it with its first slide (false). Send the same body with the confirm_token and the same idempotency_key to apply. '
               'restore_role_ids (from deleted_role_ids) puts a deletion back.')


def write_source(path, value):
    previous = path.read_bytes()
    ending = b'\r\n' if b'\r\n' in previous else b'\n'
    path.write_bytes(value.replace('\r\n', '\n').encode('utf-8').replace(b'\n', ending))


def properties(ref):
    ids = lambda most: {'type': 'array', 'items': {'$ref': ref}, 'minItems': 1, 'maxItems': most}
    return {'hide_slot_ids': ids(200), 'show_slot_ids': ids(200), 'role_order': ids(200), 'delete_slot_ids': ids(200),
            'delete_empty_roles': {'type': 'boolean', 'description': 'When a role would lose its last slide: true deletes the role too, false keeps it with its first slide.'},
            'confirm_token': {'type': 'string', 'maxLength': 100, 'description': 'From the needs_confirmation answer to the same delete_slot_ids.'},
            'restore_role_ids': ids(20)}


path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
api['components']['schemas']['OrganiseSlidesInput']['properties'] = properties('#/components/schemas/Id')
op = api['paths']['/workspaces/{workspace_id}/slide-changes']['post']
op['description'] = DESCRIPTION
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))

path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
tool = next(t for t in catalog['tools'] if t['name'] == 'organise_slides')
tool['description'] = DESCRIPTION
tool['inputSchema']['$defs']['OrganiseSlidesInput']['properties'] = properties('#/$defs/Id')
tool['annotations']['destructiveHint'] = True
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tool': 'organise_slides', 'fields': sorted(properties('#')), 'destructive': True}))
