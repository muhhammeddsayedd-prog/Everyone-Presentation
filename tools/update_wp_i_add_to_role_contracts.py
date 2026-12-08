"""Package I (Add to role from side panels). Source generation only; idempotent (safe to run again on an updated file).

cast_people (POST /workspaces/{workspace_id}/casting-moves) gains `add_only`, which the Studio's Add-to-role popup sends:
  - a person already on the target slide is reported (status already_on_slide) and left exactly as they are;
  - with a role and no slot, a slide of the role the person is not on yet is chosen;
  - a slide that cannot be written is reported on its own moves (status failed, code, reason) while the others are written;
  - removals are refused in the same call (send them separately; the popup's Undo does).
The casting rules (package D, m69d) are unchanged; this only decides which moves are sent.

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import json
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
CRLF = bytes([13, 10])
LF = bytes([10])
ROUTE = '/workspaces/{workspace_id}/casting-moves'
ADD_ONLY = {
    'type': 'boolean',
    'description': 'Add only (the Studio\'s Add to role): people already on the target slide are reported as already_on_slide and left as they '
                   'are; with role_id and no slot_id a slide of the role they are not on yet is chosen; a slide that cannot be saved is reported '
                   'on its own moves (status failed) while the others are saved. Removals are refused in the same call.',
}
SENTENCE = (' With add_only: true nobody already on a slide is changed (they are reported as already_on_slide), and a slide that cannot be '
            'saved is reported as failed on its own moves while the rest are placed.')


def write_source(path, value):
    previous = path.read_bytes()
    ending = CRLF if CRLF in previous else LF
    path.write_bytes(value.encode('utf-8').replace(CRLF, LF).replace(LF, ending))


def with_sentence(text):
    return text if SENTENCE.strip() in text else text.rstrip() + SENTENCE


def add_property(schema):
    schema['properties'] = {**schema['properties'], 'add_only': ADD_ONLY}


path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
add_property(api['components']['schemas']['CastPeopleInput'])
post = api['paths'][ROUTE]['post']
post['description'] = with_sentence(post['description'])
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))

path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
tool = next(t for t in catalog['tools'] if t['name'] == 'cast_people')
add_property(tool['inputSchema']['$defs']['CastPeopleInput'])
tool['description'] = with_sentence(tool['description'])
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'cast_people': 'add_only'}))
