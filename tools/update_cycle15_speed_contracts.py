"""Cycle 15 MCP speed (WP2), contract side. Source generation only; idempotent.

  find_people     role_ids (several roles in one call), cursor, limit up to 50, gender, language, skill, city, review_status;
                  rows say in_project (and workspace_candidate_id); next_cursor and hidden_count are returned.
  project_status  roster = ids (default) | names | none: who is on each slide.
  wait_for_job    wait_seconds up to 120 (default 90); a finished brief reading returns role and slot ids.
  set_picture     pictures: up to 30 people in one call.
  share_with_client  lane is required to create a link.
  export          no lane = the most advanced lane with people; waits up to about 140 s in one call.

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import copy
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


def dump(value, indent):
    text = yaml.safe_dump(value, sort_keys=False, allow_unicode=True, width=140)
    return ''.join(indent + line + '\n' for line in text.rstrip('\n').split('\n'))


def param(name, schema, description=None, required=False):
    item = {'name': name, 'in': 'query', 'required': required, 'schema': schema}
    if description:
        item['description'] = description
    return item


ID = {'$ref': '#/components/schemas/Id'}
LANES = ['pool', 'picked', 'final', 'shortlist', 'selection']

FIND_PARAMS = [
    param('role_ids', {'type': 'array', 'items': ID, 'minItems': 1, 'maxItems': 6},
          'Several roles in one call (comma-separated): each role is searched on its own, with its own fit. Answers roles: [{role_id, role, people, next_cursor, hidden_count}]. Not with role_id or cursor.'),
    param('cursor', {'type': 'string', 'maxLength': 4000}, 'next_cursor from the previous page (one role or the whole library).'),
    param('gender', {'type': 'string', 'enum': ['female', 'male']}, 'Only people of this stated gender.'),
    param('language', {'type': 'string', 'maxLength': 200}, 'Only people who speak this language.'),
    param('skill', {'type': 'string', 'maxLength': 200}, 'Only people with this skill or experience (text match).'),
    param('city', {'type': 'string', 'maxLength': 200}, 'Only people in this city.'),
    param('review_status', {'type': 'string', 'enum': ['reviewed', 'unreviewed']}, 'Only people whose facts were (or were not) confirmed.'),
]
FIND_DESCRIPTION = ("Search the cast library for a presentation: for one role (role_id; by default only people who fit the role's filters, "
                    "with what is missing or unknown) or several roles at once (role_ids, up to 6). Filter by age_or_range, exact_age_only, gender, "
                    "language, skill, city and review_status; page with cursor (next_cursor). hidden_count says how many matched but not the role's filters. "
                    'Each person shows how reliable their age is ("34 (exact)", "25–34 (range)"), possible_minor when they may be under 18, and '
                    'in_project (with workspace_candidate_id) when they are already in this presentation. Then compare faces with contact_sheet '
                    'or open one with view_person.')
ROSTER = param('roster', {'type': 'string', 'enum': ['ids', 'names', 'none'], 'default': 'ids'},
               "Who is on each slide (slots[].cast: assignment_id, candidate_id, lane, position, picture_chosen). ids costs nothing extra; names adds each person's name (one read per person, up to 60); none leaves it out.")
STATUS_SUFFIX = ' Each slot lists who is on it (cast; roster: names adds their names).'
WAIT_SCHEMA = {'type': 'integer', 'minimum': 0, 'maximum': 120, 'default': 90}
WAIT_DESCRIPTION = ('The way to follow long-running work (reading a brief, processing a tape, extracting frames, rendering): waits up to wait_seconds '
                    '(default 90, at most 120), then says what happened and what to do next. A finished brief reading lists the roles with their '
                    'role_id and slot_ids, ready for find_people role_ids and cast_people. Call again while it is still running.')
USE = {'type': 'string', 'enum': ['library'], 'description': "The person's library picture: their cover photo, else their first photo, else the first frame of a tape. No ids needed."}
PICTURE_ITEM_KEYS = ['candidate_id', 'photo_id', 'frame_asset_id', 'candidate_media_id', 'timestamp_ms', 'use', 'crop']
PICTURE_SUFFIX = (' use: library takes their library picture (cover photo, else first photo, else first tape frame) without any ids. To choose pictures for many people at once, send pictures: [{candidate_id, photo_id | frame_asset_id | candidate_media_id + timestamp_ms | use: library, crop}] '
                  '(up to 30); each person is answered on their own row and a retry with the same idempotency_key replays the ones already done.')
SHARE_SUFFIX = ' Creating a link needs lane.'
EXPORT_LANE_DESC = ('Lane: pool = everyone cast (the Selection lane), picked = the Shortlist lane, final = Final. The older ids still work with their old '
                    'meaning: shortlist = everyone (pool), selection = picked. Leave it out for the most advanced lane that has people (Final, then the '
                    'Shortlist, then the Selection).')
EXPORT_DESCRIPTION_FROM = 'lane defaults to picked, the Shortlist; format to pdf'
EXPORT_DESCRIPTION_TO = 'lane defaults to the most advanced lane with people: Final, then the Shortlist, then the Selection; format to pdf. Waits up to about 140 s, so most exports finish in this one call'


def set_picture_schema(schema):
    """SetPictureInput gains use: library and pictures (1-30 people); one of candidate_id or pictures."""
    schema = copy.deepcopy(schema)
    props = schema['properties']
    if 'use' not in props:
        rebuilt = {}
        for key, value in props.items():
            rebuilt[key] = value
            if key == 'timestamp_ms':
                rebuilt['use'] = dict(USE)
        props = schema['properties'] = rebuilt
    if 'pictures' in props:
        props['pictures']['items']['properties'] = {key: copy.deepcopy(props[key]) for key in PICTURE_ITEM_KEYS if key in props}
        return schema
    item = {'type': 'object', 'additionalProperties': False, 'required': ['candidate_id'],
            'properties': {key: copy.deepcopy(props[key]) for key in PICTURE_ITEM_KEYS if key in props}}
    props['pictures'] = {'type': 'array', 'minItems': 1, 'maxItems': 30, 'items': item,
                         'description': 'Pictures for up to 30 people in one call (instead of candidate_id). Each item is one person, with the same fields.'}
    if 'candidate_id' in schema.get('required', []):
        schema['required'] = [key for key in schema['required'] if key != 'candidate_id']
        if not schema['required']:
            del schema['required']
    schema['anyOf'] = [{'required': ['candidate_id']}, {'required': ['pictures']}]
    return schema


def share_schema(schema):
    schema = copy.deepcopy(schema)
    schema['anyOf'] = [{'required': ['lane']}, {'required': ['action'], 'properties': {'action': {'enum': ['hold', 'release', 'rotate', 'revoke']}}}]
    return schema


def export_schema(schema):
    schema = copy.deepcopy(schema)
    schema['properties']['lane']['description'] = EXPORT_LANE_DESC
    return schema


# ---------- OpenAPI ----------
openapi = ROOT / 'contracts/openapi.yaml'
text = read_source(openapi)
api = yaml.safe_load(text)


def replace_component(text, name, schema):
    start = text.index(f'\n    {name}:\n')
    end = next(i for i in range(start + 1, len(text)) if text.startswith('\n    ', i) and not text.startswith('\n     ', i))
    return text[:start] + '\n' + dump({name: schema}, '    ').rstrip('\n') + text[end:]


def path_section(text, path):
    start = text.index(f'\n  {path}:\n')
    end = text.index('\n  /', start + 5)
    return start, end


def add_params(text, path, params, after_name=None):
    start, end = path_section(text, path)
    section = text[start:end]
    missing = [item for item in params if f'      - name: {item["name"]}\n' not in section]
    if not missing:
        return text
    get_start = section.index('\n    get:\n')
    if '\n      parameters:\n' not in section[get_start:]:
        raise SystemExit(f'{path}: no parameters list')
    param_start = section.index('\n      parameters:\n', get_start) + len('\n      parameters:\n')
    # Insert after the last parameter of the GET (before the next 6-space key).
    cursor = param_start
    while True:
        nxt = section.find('\n', cursor)
        line = section[cursor:nxt]
        if line.startswith('      - ') or line.startswith('        '):
            cursor = nxt + 1
            continue
        break
    insert = dump(missing, '      ')
    section = section[:cursor] + insert + section[cursor:]
    return text[:start] + section + text[end:]


def set_param_schema(text, path, name, schema):
    start, end = path_section(text, path)
    section = text[start:end]
    at = section.index(f'      - name: {name}\n')
    block_end = at + len(f'      - name: {name}\n')
    while True:
        nxt = section.find('\n', block_end)
        line = section[block_end:nxt]
        if line.startswith('        '):
            block_end = nxt + 1
            continue
        break
    item = next(p for p in api['paths'][path]['get']['parameters'] if p.get('name') == name)
    item = dict(item)
    item['schema'] = schema
    section = section[:at] + dump([item], '      ') + section[block_end:]
    return text[:start] + section + text[end:]


schemas = api['components']['schemas']
text = replace_component(text, 'SetPictureInput', set_picture_schema(schemas['SetPictureInput']))
text = replace_component(text, 'ShareWithClientInput', share_schema(schemas['ShareWithClientInput']) if 'anyOf' not in schemas['ShareWithClientInput'] else schemas['ShareWithClientInput'])
text = replace_component(text, 'ExportInput', export_schema(schemas['ExportInput']))
text = add_params(text, '/workspaces/{workspace_id}/people', FIND_PARAMS)
limit = next(p for p in api['paths']['/workspaces/{workspace_id}/people']['get']['parameters'] if p.get('name') == 'limit')
text = set_param_schema(text, '/workspaces/{workspace_id}/people', 'limit', {**limit['schema'], 'maximum': 50})
text = add_params(text, '/projects/{project_id}/status', [ROSTER])
text = set_param_schema(text, '/jobs/{job_id}/wait', 'wait_seconds', WAIT_SCHEMA)
api = yaml.safe_load(text)  # still valid YAML
write_source(openapi, text)


def convert(value):
    if isinstance(value, dict):
        return {k: v.replace('#/components/schemas/', '#/$defs/') if k == '$ref' else convert(v) for k, v in value.items()}
    if isinstance(value, list):
        return [convert(v) for v in value]
    return value


# ---------- MCP catalog ----------
path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(read_source(path))
changed = []
for tool in catalog['tools']:
    for side in ('inputSchema', 'outputSchema'):
        defs = tool.get(side, {}).get('$defs', {})
        for name in ('SetPictureInput', 'ShareWithClientInput', 'ExportInput'):
            if name in defs:
                defs[name] = convert(api['components']['schemas'][name])
                changed.append(f'{tool["name"]}.{name}')
    props = tool['inputSchema'].get('properties', {})
    if tool['name'] == 'find_people':
        for item in FIND_PARAMS:
            props[item['name']] = convert({**item['schema'], 'description': item['description']})
        props['limit'] = {**props['limit'], 'maximum': 50}
        tool['description'] = FIND_DESCRIPTION
        changed.append('find_people')
    if tool['name'] == 'project_status':
        props['roster'] = {**ROSTER['schema'], 'description': ROSTER['description']}
        if STATUS_SUFFIX not in tool['description']:
            tool['description'] += STATUS_SUFFIX
        changed.append('project_status')
    if tool['name'] == 'wait_for_job':
        props['wait_seconds'] = dict(WAIT_SCHEMA)
        tool['description'] = WAIT_DESCRIPTION
        changed.append('wait_for_job')
    if tool['name'] == 'set_picture' and PICTURE_SUFFIX not in tool['description']:
        for marker in (' use: library takes', ' To choose pictures for many people at once'):
            if marker in tool['description']:
                tool['description'] = tool['description'][:tool['description'].index(marker)]
        tool['description'] += PICTURE_SUFFIX
    if tool['name'] == 'share_with_client' and SHARE_SUFFIX not in tool['description']:
        tool['description'] += SHARE_SUFFIX
    if tool['name'] == 'export':
        tool['description'] = tool['description'].replace(EXPORT_DESCRIPTION_FROM, EXPORT_DESCRIPTION_TO)
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print('updated:', ', '.join(sorted(set(changed))))
