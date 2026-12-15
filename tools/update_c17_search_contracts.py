"""c17 (cast search fix): contract changes. Source generation only; idempotent.

  * NameMatch: how a name search matched a Cast Library row (tier, score, reason, duplicate_group, confidence).
  * LibraryCandidate gains match and other_profiles (present on name searches).
  * search_candidates / find_people descriptions say what each confidence level allows.

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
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


plain = lambda value: json.loads(json.dumps(value))  # no shared objects, so the YAML dump adds no anchors
R = lambda name: {'$ref': f'#/components/schemas/{name}'}
nullable = lambda schema: {'anyOf': [schema, {'type': 'null'}]}

CONFIDENCE_RULE = ('match.confidence: matched = safe to cast without a person checking (every typed word matched strongly, '
                   'in order from the first name, and nobody else is close); check = show the options to a person (or decide '
                   'with contact_sheet) before casting; not_found = leave the slot empty, do not pick the nearest name.')
NAME_MATCH = {
    'type': 'object', 'additionalProperties': False,
    'description': 'c17: how a name search matched this row. ' + CONFIDENCE_RULE,
    'properties': {
        'tier': {'type': 'integer', 'minimum': 0, 'maximum': 5,
                 'description': '0 exact, 1 starts with, 2 contains, 3 every typed word found (spelling / Arabic / sounds like), '
                                '4 sounds like with a word missing, 5 other profile text.'},
        'score': {'type': 'number', 'minimum': 0, 'maximum': 1, 'description': 'Name similarity, 1 = the exact full name.'},
        'reason': {'type': 'string', 'enum': ['exact', 'alias', 'spelling', 'arabic', 'sounds_like', 'casting_id', 'text']},
        'duplicate_group': {**nullable(R('Id')), 'description': 'Set when other_profiles lists probable duplicates of this person.'},
        'confidence': {'type': 'string', 'enum': ['matched', 'check', 'not_found']},
    },
    'required': ['tier', 'score', 'reason', 'duplicate_group', 'confidence'],
}
OTHER_PROFILES = {
    'type': 'array', 'maxItems': 50,
    'description': 'c17, name searches: other profiles that are probably the same person (same name, gender and age band, or the '
                   'same supplied casting ID), shown as this one row. Open a profile to merge them (resolve_duplicate).',
    'items': {'type': 'object', 'additionalProperties': False,
              'properties': {'id': R('Id'), 'name': nullable({'type': 'string'})}, 'required': ['id', 'name']},
}

# OpenAPI -------------------------------------------------------------------------------------------------------------
path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas['NameMatch'] = plain(NAME_MATCH)
library = schemas['LibraryCandidate']['properties']
library['match'] = plain({**R('NameMatch')})
library['other_profiles'] = plain(OTHER_PROFILES)
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))

# MCP catalog ---------------------------------------------------------------------------------------------------------
path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
library_def = converted(schemas['LibraryCandidate'])
for tool in catalog['tools']:
    for side in ('inputSchema', 'outputSchema'):
        defs = tool.get(side, {}).get('$defs')
        if defs and 'LibraryCandidate' in defs:
            defs['LibraryCandidate'] = plain(library_def)
            defs['NameMatch'] = plain(converted(NAME_MATCH))
SEARCH_NOTE = (' Name searches (q) answer one row per person: probable duplicate profiles fold into other_profiles, and each row has '
               'match {tier, score, reason, duplicate_group, confidence}. ' + CONFIDENCE_RULE)
for tool in catalog['tools']:
    if tool['name'] in ('search_candidates', 'find_people') and SEARCH_NOTE not in tool['description']:
        tool['description'] = tool['description'].rstrip() + SEARCH_NOTE
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print('c17 contracts updated')
