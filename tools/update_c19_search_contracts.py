"""c19 (search speed and aliases): contract changes. Source generation only; idempotent.

  * S2: find_people takes detail ("brief" | "full"). Brief answers carry only candidate_id, name, match {confidence, reason},
    gender, age, city, tapes, reviewed, has_picture, other_profiles (FindPeopleBriefPerson / FindPeopleBriefName).
  * S2: CandidateBatchOption gains optional city and reviewed (m 20261216190000).
  * S7: add_name_alias, POST /candidates/{candidate_id}/name-aliases (cast.write): another spelling of a person's name.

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
CONFIDENCE = {'type': 'string', 'enum': ['matched', 'check', 'not_found']}

# S2: brief answers ------------------------------------------------------------------------------------------------------
DETAIL_RULE = ('detail: "brief" answers only what is needed to pick a person (candidate_id, name, match {confidence, reason}, '
               'gender, age, city, tapes, reviewed, has_picture, other_profiles) and short next_actions; use it for long lists and '
               'list-of-names checks, then view_person for the one you need. "full" (default) answers every field as before.')
BRIEF_PERSON = {
    'type': 'object', 'additionalProperties': False,
    'description': 'c19: one person in a brief find_people answer. Values the profile does not have say "Not provided".',
    'required': ['candidate_id', 'name', 'gender', 'age', 'city', 'tapes', 'has_picture'],
    'properties': {
        'candidate_id': R('Id'),
        'name': {'type': 'string'},
        'match': {'type': 'object', 'additionalProperties': False, 'required': ['confidence', 'reason'],
                  'description': 'Name searches only. matched = safe to cast; check = show a person first; not_found = leave the slot empty.',
                  'properties': {'confidence': CONFIDENCE,
                                 'reason': {'type': 'string', 'enum': ['exact', 'alias', 'spelling', 'arabic', 'sounds_like', 'casting_id', 'text']}}},
        'gender': {'type': 'string'},
        'age': {'type': 'string', 'description': 'The age or age band as the profile states it.'},
        'city': {'type': 'string'},
        'tapes': {'type': 'integer', 'minimum': 0, 'description': 'Number of tapes (videos).'},
        'reviewed': {'type': 'boolean', 'description': 'Facts confirmed by staff (not casting approval).'},
        'has_picture': {'type': 'boolean'},
        'other_profiles': {'type': 'array', 'maxItems': 50, 'description': 'Probable duplicate profiles of this person.',
                           'items': {'type': 'object', 'additionalProperties': False, 'required': ['candidate_id', 'name'],
                                     'properties': {'candidate_id': R('Id'), 'name': {'type': 'string'}}}},
        'excluded_by': {'type': 'array', 'minItems': 1, 'items': {'type': 'string', 'enum': ['gender', 'age', 'casting_id', 'role']},
                        'description': 'Only on excluded people: which hints ruled them out.'},
    },
}
BRIEF_NAME = {
    'type': 'object', 'additionalProperties': False,
    'description': 'c19: the brief answer for one name (excluded and hints_ignored only when not empty).',
    'required': ['ref', 'name', 'confidence', 'options'],
    'properties': {
        'ref': {'anyOf': [{'type': 'string'}, {'type': 'number'}, {'type': 'null'}]},
        'name': {'type': 'string'},
        'confidence': CONFIDENCE,
        'options': {'type': 'array', 'maxItems': 3, 'items': R('FindPeopleBriefPerson')},
        'excluded': {'type': 'array', 'maxItems': 3, 'items': R('FindPeopleBriefPerson')},
        'hints_ignored': {'type': 'array', 'items': {'type': 'string', 'enum': ['gender', 'age']}},
    },
}
DETAIL_PARAM = {'name': 'detail', 'in': 'query', 'required': False, 'description': 'c19: ' + DETAIL_RULE,
                'schema': {'type': 'string', 'enum': ['brief', 'full'], 'default': 'full'}}

# S7: other spellings ----------------------------------------------------------------------------------------------------
ALIAS_RULE = ('c19: add another spelling of a person\'s name (as a client deck, a colleague or an import writes it), so both '
              'searches find the person by it (match.reason "alias"). It never links profiles as duplicates and never changes the '
              'profile\'s name. Spaces are collapsed; case, accents and Arabic letter forms do not make a new spelling. outcome: '
              'added (stored, 201), already_listed (the profile already had it, 200) or same_as_name (it is the profile\'s own name; '
              'nothing stored, 200). A profile linked into another one answers 409: add the spelling to the profile it was linked into.')
ALIAS_SOURCE = {'type': 'string', 'enum': ['deck', 'staff', 'import'],
                'description': 'deck = a client deck or brief; staff = a colleague knows it; import = a spreadsheet or import.'}
ALIAS_CREATE = {
    'type': 'object', 'additionalProperties': False, 'required': ['alias', 'source'],
    'description': ALIAS_RULE,
    'properties': {
        'alias': {'type': 'string', 'minLength': 1, 'maxLength': 200, 'description': 'One to eight words with at least one letter.'},
        'source': ALIAS_SOURCE,
        'note': {**nullable({'type': 'string', 'maxLength': 200}), 'description': 'Optional: where it was seen.'},
    },
}
ALIAS = {
    'type': 'object', 'additionalProperties': False, 'required': ['id', 'alias', 'source', 'note', 'created_at'],
    'properties': {'id': R('Id'), 'alias': {'type': 'string'}, 'source': ALIAS_SOURCE, 'note': R('NullableText'), 'created_at': R('DateTime')},
}
ALIAS_RESULT = {
    'type': 'object', 'additionalProperties': False, 'required': ['candidate_id', 'outcome', 'alias', 'aliases'],
    'properties': {
        'candidate_id': R('Id'),
        'outcome': {'type': 'string', 'enum': ['added', 'already_listed', 'same_as_name']},
        'alias': {**nullable(R('NameAlias')), 'description': 'The stored spelling when outcome is added.'},
        'aliases': {'type': 'array', 'items': R('NameAlias'), 'description': 'Every spelling of this profile, oldest first.'},
    },
}
ENVELOPE = {'type': 'object', 'additionalProperties': False, 'required': ['request_id', 'data'],
            'properties': {'request_id': {'type': 'string'}, 'data': R('NameAliasResult'),
                           'warnings': {'type': 'array', 'items': R('Warning')}}}

# OpenAPI -------------------------------------------------------------------------------------------------------------
path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas['FindPeopleBriefPerson'] = plain(BRIEF_PERSON)
schemas['FindPeopleBriefName'] = plain(BRIEF_NAME)
schemas['NameAliasCreate'] = plain(ALIAS_CREATE)
schemas['NameAlias'] = plain(ALIAS)
schemas['NameAliasResult'] = plain(ALIAS_RESULT)
option = schemas['CandidateBatchOption']['properties']
option['city'] = plain({**nullable({'type': 'string'}), 'description': 'c19 (m 20261216190000): the city on the profile.'})
option['reviewed'] = plain({'type': 'boolean', 'description': 'c19 (m 20261216190000): facts confirmed by staff (not casting approval).'})
find_result = schemas['FindPeopleResult']['properties']
find_result['names'] = plain({'type': 'array', 'items': {'anyOf': [R('CandidateBatchResult'), R('FindPeopleBriefName')]},
                              'description': 'c17, with names: one block per name, in the order given (people is then empty). '
                                             'c19: with detail "brief", FindPeopleBriefName blocks.'})
find_result['people'] = plain({'type': 'array', 'items': {'type': 'object'},
                               'description': 'The people found. c19: with detail "brief", FindPeopleBriefPerson rows.'})
people_get = api['paths']['/workspaces/{workspace_id}/people']['get']
if 'detail' not in [parameter.get('name') for parameter in people_get['parameters']]:
    people_get['parameters'].append(plain(DETAIL_PARAM))
if 'detail: "brief"' not in people_get['description']:
    people_get['description'] = people_get['description'].rstrip() + ' c19: ' + DETAIL_RULE

ERR = lambda text: {'description': text, 'content': {'application/json': {'schema': R('ErrorResponse')}}}
OK = lambda text: {'description': text, 'content': {'application/json': {'schema': ENVELOPE}}}
api['paths']['/candidates/{candidate_id}/name-aliases'] = plain({'post': {
    'operationId': 'add_name_alias',
    'summary': 'Add another spelling of a person\'s name',
    'description': ALIAS_RULE,
    'tags': ['candidates'],
    'x-capability': 'cast.write', 'x-mcp-exposed': True, 'x-shared-service-operation': 'add_name_alias',
    'security': [{'InternalBearer': []}],
    'parameters': [{'name': 'candidate_id', 'in': 'path', 'required': True, 'schema': R('Id')}, {'$ref': '#/components/parameters/IdempotencyKey'}],
    'requestBody': {'required': True, 'content': {'application/json': {'schema': R('NameAliasCreate')}}},
    'responses': {
        '200': OK('Already listed, or the profile\'s own name (nothing stored)'),
        '201': OK('Stored'),
        '400': ERR('Malformed input'), '401': ERR('Authentication missing or invalid'), '403': ERR('Required capability or scope absent'),
        '404': ERR('Resource not found in accessible scope'), '409': ERR('Idempotency mismatch, or the profile was linked into another profile'),
        '429': ERR('Rate limit; inspect Retry-After'), '503': ERR('Temporary dependency unavailable'),
    },
}})
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))
print('c19 openapi updated')

# MCP catalog ---------------------------------------------------------------------------------------------------------
path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))


def references(value, found):
    if isinstance(value, dict):
        ref = value.get('$ref')
        if isinstance(ref, str) and ref.startswith('#/$defs/'):
            found.add(ref[len('#/$defs/'):])
        for item in value.values():
            references(item, found)
    elif isinstance(value, list):
        for item in value:
            references(item, found)


C19_DEFS = {'CandidateBatchOption', 'FindPeopleResult', 'FindPeopleBriefPerson', 'FindPeopleBriefName', 'NameAliasCreate', 'NameAlias', 'NameAliasResult'}


def close_defs(side):
    """Refresh the c19 definitions a schema holds and add every definition it reaches, so each tool schema stands on its own."""
    defs = side.setdefault('$defs', {})
    for name in C19_DEFS & set(defs):
        defs[name] = plain(converted(schemas[name]))
    while True:
        found = set()
        references(side, found)
        missing = sorted(name for name in found if name not in defs)
        if not missing:
            break
        for name in missing:
            defs[name] = plain(converted(schemas[name]))


DETAIL_NOTE = ' ' + DETAIL_RULE
for tool in catalog['tools']:
    if tool['name'] == 'find_people':
        tool['inputSchema']['properties']['detail'] = plain({'type': 'string', 'enum': ['brief', 'full'], 'default': 'full', 'description': DETAIL_RULE})
        if DETAIL_NOTE not in tool['description']:
            tool['description'] = tool['description'].rstrip() + DETAIL_NOTE

ALIAS_TOOL = {
    'name': 'add_name_alias',
    'title': 'Add name spelling',
    'description': ALIAS_RULE,
    'operationId': 'add_name_alias',
    'http': {'method': 'POST', 'path': '/candidates/{candidate_id}/name-aliases'},
    'capability': 'cast.write',
    'inputSchema': {'type': 'object', 'additionalProperties': False,
                    'properties': {'candidate_id': {'$ref': '#/$defs/Id'},
                                   'idempotency_key': {'type': 'string', 'minLength': 16, 'maxLength': 200},
                                   'body': {'$ref': '#/$defs/NameAliasCreate'}},
                    'required': ['candidate_id', 'idempotency_key', 'body']},
    'outputSchema': plain(converted(ENVELOPE)),
    'annotations': {'readOnlyHint': False, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False},
}
tools = catalog['tools']
tools[:] = [tool for tool in tools if tool['name'] != 'add_name_alias']
after = next(i for i, tool in enumerate(tools) if tool['name'] == 'resolve_duplicate')
tools.insert(after + 1, plain(ALIAS_TOOL))
for tool in tools:
    for side in ('inputSchema', 'outputSchema'):
        if side in tool and (tool['name'] in ('find_people', 'add_name_alias') or C19_DEFS & set(tool[side].get('$defs', {}))):
            close_defs(tool[side])
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print('c19 catalog updated')

# Operation parity -----------------------------------------------------------------------------------------------------
path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
library = next(group for group in parity['groups'] if group['id'] == 'library')
library['operations'] = [row for row in library['operations'] if row['operation'] != 'add_name_alias']
library['operations'].append({'operation': 'add_name_alias', 'domain_symbol': 'addNameAlias', 'domain_source': 'packages/central/src/candidates.ts',
                              'http_source': 'apps/web/lib/candidates-http.ts'})
NOTE = ('c19 (S7): add_name_alias (another spelling of a person\'s name) has no screen yet; staff and Claude use the API/MCP '
        'operation. The Library search shows alias matches with the same match reason in every client.')
if NOTE not in parity['ui_exceptions']:
    parity['ui_exceptions'].append(NOTE)
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print('c19 parity updated')
