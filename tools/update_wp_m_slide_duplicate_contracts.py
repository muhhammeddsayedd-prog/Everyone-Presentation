"""Work package M, item 13: add a slide above or below another through organise_slides, the same step as the slide
editor's + buttons. Source generation only; idempotent.

organise_slides gains duplicate_slot_id, duplicate_position (before | after) and carry_assignment_ids (casting choices of
that slide to carry over: they keep their picture and slide wording and start in the Selection). The role's headcount goes
up by one and the new slot takes the next label. Undo is delete_slot_ids with the new slot.

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import json
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
DESCRIPTION = ('Hide or show slides (by slot id), reorder the roles, add a slide, delete slides and undo a deletion. Hidden slides stay in the workspace but leave '
               'every review link and download. duplicate_slot_id adds a new slide of the same role just before or after that slide '
               '(duplicate_position, default after; the role\'s headcount goes up by one and the slide takes the next label; it joins the slide\'s copy). '
               'carry_assignment_ids carries those casting choices of that slide over: they keep their picture and slide wording and start in the '
               'Selection. Ask the person which cast to carry (none is fine). Send it on its own; undo it with delete_slot_ids and the new slot id. '
               'delete_slot_ids first answers needs_confirmation with the slides and casting choices removed (people stay '
               'in the cast library) and a confirm_token; when a role would lose its last slide, ask whether to delete the role too (delete_empty_roles: '
               'true) or keep it with its first slide (false). Send the same body with the confirm_token and the same idempotency_key to apply. '
               'restore_role_ids (from deleted_role_ids) puts a deletion back.')


def write_source(path, value):
    previous = path.read_bytes()
    ending = b'\r\n' if b'\r\n' in previous else b'\n'
    path.write_bytes(value.replace('\r\n', '\n').encode('utf-8').replace(b'\n', ending))


def added(ref):
    return {'duplicate_slot_id': {'$ref': ref},
            'duplicate_position': {'type': 'string', 'enum': ['before', 'after'], 'description': 'Where the new slide goes: just before or just after duplicate_slot_id (default after).'},
            'carry_assignment_ids': {'type': 'array', 'items': {'$ref': ref}, 'maxItems': 50,
                                     'description': 'Casting choices on duplicate_slot_id to carry onto the new slide (empty: an empty slide).'}}


path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
props = api['components']['schemas']['OrganiseSlidesInput']['properties']
props.update(added('#/components/schemas/Id'))
op = api['paths']['/workspaces/{workspace_id}/slide-changes']['post']
op['description'] = DESCRIPTION
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))

path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
tool = next(t for t in catalog['tools'] if t['name'] == 'organise_slides')
tool['description'] = DESCRIPTION
tool['inputSchema']['$defs']['OrganiseSlidesInput']['properties'].update(added('#/$defs/Id'))
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tool': 'organise_slides', 'added': sorted(added('#'))}))
