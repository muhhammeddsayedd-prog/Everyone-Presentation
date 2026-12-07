"""Cycle 14 briefs (Breadfast MCP test 2026-12-07), contract side. Source generation only; idempotent.

  m67  search_candidates gains exact_age_only and age_reliability; LibraryCandidate rows may carry age_kind, age_span
       and possible_minor (only when asked, so earlier clients see no change).
       find_people gains age_or_range and exact_age_only and shows how reliable each age is.

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import json
import re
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


EXACT_DESC = ('Only people whose age is exact: a date of birth, a stated age, or a supplied age that is one number. Most library ages '
              'are bands such as "Age 25-34". Rows carry age_kind, age_span and possible_minor.')
RELIABILITY_DESC = 'Rows carry age_kind, age_span and possible_minor (how reliable each age is).'
AGE_PROPS = {
    'age_kind': {'type': 'string', 'enum': ['exact', 'range', 'playing_age', 'unknown'],
                 'description': 'm67, when asked: exact = date of birth, stated age or one supplied number; range = a supplied band; '
                                'playing_age = only playing-age options; unknown = no age.'},
    'age_span': {'anyOf': [{'type': 'array', 'minItems': 2, 'maxItems': 2, 'items': {'type': 'integer', 'minimum': 0, 'maximum': 130}}, {'type': 'null'}],
                 'description': 'm67, when asked: [youngest, oldest] years today; null when unknown. 110 means "and older".'},
    'possible_minor': {'type': 'boolean', 'description': 'm67, when asked: the youngest age in age_span is under 18.'},
}
FIND_AGE_DESC = 'Only people whose age matches, e.g. "30" or "25-35" (people whose stated band overlaps it match).'
FIND_EXACT_DESC = 'Only people with an exact age (date of birth, stated age or one number). Most library ages are wide bands.'
FIND_DESCRIPTION = ("Search the cast library for a presentation, optionally for one role: by default only people who fit the role's filters, "
                    'with what is missing or unknown. Each person shows how reliable their age is ("34 (exact)", "25–34 (range)") and '
                    'is flagged possible_minor when they may be under 18. Filter with age_or_range and exact_age_only. Then compare faces '
                    'with contact_sheet or open one with view_person.')


def block(name, schema, description=None, indent='      ', required=None):
    item = {'name': name, 'in': 'query'}
    if required is not None:
        item['required'] = required
    item['schema'] = schema
    if description:
        item['description'] = description
    dumped = yaml.safe_dump([item], sort_keys=False, allow_unicode=True, width=140)
    return ''.join(indent + line + '\n' for line in dumped.rstrip('\n').split('\n'))


openapi = ROOT / 'contracts/openapi.yaml'
text = read_source(openapi)

# 1. search_candidates query parameters, after show_all (inside the /candidates GET only).
start = text.index('\n  /candidates:\n')
end = text.index('\n  /', start + 5)
section = text[start:end]
if 'name: exact_age_only' not in section:
    anchor = '      - name: show_all\n        in: query\n        schema:\n          type: boolean\n          default: false\n'
    assert section.count(anchor) == 1, 'search_candidates show_all anchor'
    section = section.replace(anchor, anchor + block('exact_age_only', {'type': 'boolean'}, EXACT_DESC)
                              + block('age_reliability', {'type': 'boolean'}, RELIABILITY_DESC))
    text = text[:start] + section + text[end:]

# 2. LibraryCandidate row properties.
start = text.index('\n    LibraryCandidate:\n')
end = next(i for i in range(start + 1, len(text)) if text.startswith('\n    ', i) and not text.startswith('\n     ', i))
section = text[start:end]
if '        age_kind:\n' not in section:
    anchor = "        fitting_role_ids:\n          type: array\n          items:\n            $ref: '#/components/schemas/Id'\n"
    assert section.count(anchor) == 1, 'LibraryCandidate anchor'
    dumped = yaml.safe_dump(AGE_PROPS, sort_keys=False, allow_unicode=True, width=140)
    section = section.replace(anchor, anchor + ''.join('        ' + line + '\n' for line in dumped.rstrip('\n').split('\n')))
    text = text[:start] + section + text[end:]

# 3. find_people query parameters and description.
start = text.index('\n  /workspaces/{workspace_id}/people:\n')
end = text.index('\n  /', start + 5)
section = text[start:end]
if 'name: exact_age_only' not in section:
    anchor = '      - name: fits_role\n        in: query\n        required: false\n        schema:\n          type: boolean\n        description: false includes people who do not fit.\n'
    assert section.count(anchor) == 1, 'find_people fits_role anchor'
    section = section.replace(anchor, anchor + block('age_or_range', {'type': 'string', 'minLength': 1, 'maxLength': 100}, FIND_AGE_DESC, required=False)
                              + block('exact_age_only', {'type': 'boolean'}, FIND_EXACT_DESC, required=False))
get_start = section.index('\n    get:\n')
get_end = section.index('\n    post:\n') if '\n    post:\n' in section else len(section)
get_part = section[get_start:get_end]
match = re.search(r'\n      description: .*?(?=\n      [^ ]|\Z)', get_part, flags=re.S)
assert match, 'find_people description'
dumped = yaml.safe_dump({'description': FIND_DESCRIPTION}, sort_keys=False, allow_unicode=True, width=140).rstrip('\n')
get_part = get_part[:match.start()] + '\n' + '\n'.join('      ' + line for line in dumped.split('\n')) + get_part[match.end():]
section = section[:get_start] + get_part + section[get_end:]
text = text[:start] + section + text[end:]
yaml.safe_load(text)  # still valid YAML
write_source(openapi, text)

# MCP catalog.
path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(read_source(path))
changed = []
for tool in catalog['tools']:
    for side in ('inputSchema', 'outputSchema'):
        row = tool.get(side, {}).get('$defs', {}).get('LibraryCandidate')
        if isinstance(row, dict) and 'properties' in row:
            row['properties'].update(json.loads(json.dumps(AGE_PROPS)))
            changed.append(f'{tool["name"]}.LibraryCandidate')
    if tool['name'] == 'search_candidates':
        props = tool['inputSchema']['properties']
        props['exact_age_only'] = {'type': 'boolean', 'description': EXACT_DESC}
        props['age_reliability'] = {'type': 'boolean', 'description': RELIABILITY_DESC}
        changed.append('search_candidates')
    if tool['name'] == 'find_people':
        props = tool['inputSchema']['properties']
        props['age_or_range'] = {'type': 'string', 'minLength': 1, 'maxLength': 100, 'description': FIND_AGE_DESC}
        props['exact_age_only'] = {'type': 'boolean', 'description': FIND_EXACT_DESC}
        tool['description'] = FIND_DESCRIPTION
        changed.append('find_people')
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print('updated:', ', '.join(changed))
