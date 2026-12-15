"""c17 (cast search fix): contract changes. Source generation only; idempotent.

  * NameMatch: how a name search matched a Cast Library row (tier, score, reason, duplicate_group, confidence).
  * LibraryCandidate gains match and other_profiles (present on name searches).
  * search_candidates / find_people descriptions say what each confidence level allows.
  * B2/B3 (m79): a list of names. CandidateBatch* schemas; POST /candidates/search-batch (HTTP only, not an MCP tool);
    search_candidates and find_people take names (1-100) as an alternative to q, and answer one block per name.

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
NAMES_RULE = ('names (1-100, instead of q): a list of names, each a string or {name, gender?, age?, casting_id?} '
              '(ref echoes back; role_id per name with workspace_id). One call answers one block per name, in the order given: '
              '{ref, name, confidence, options (the best people, as the single search ranks them, each with match and other_profiles), '
              'excluded (people a hint ruled out, each with excluded_by), hints_ignored}. Hints only rule people out (wrong gender, '
              'an age that does not overlap, a different casting ID, failing the role filters); a hint the library cannot read is ignored. '
              'confidence: matched = cast the first option; check = show the options to a person (or decide with contact_sheet) '
              'before casting; not_found = leave the slot empty. More than 100 names: split the list.')
BATCH_NAME = {
    'description': 'c17: one name of a list search: the name alone, or the name with hints that only rule people out.',
    'anyOf': [
        {'type': 'string', 'minLength': 1, 'maxLength': 200},
        {'type': 'object', 'additionalProperties': False, 'required': ['name'], 'properties': {
            'ref': {'anyOf': [{'type': 'string', 'maxLength': 200}, {'type': 'number'}], 'description': 'Your own reference, echoed back.'},
            'name': {'type': 'string', 'minLength': 1, 'maxLength': 200},
            'gender': {'type': 'string', 'maxLength': 40, 'description': 'male/female (man, woman, boy, girl, ذكر, أنثى ...).'},
            'age': {'anyOf': [{'type': 'integer', 'minimum': 0, 'maximum': 120}, {'type': 'string', 'maxLength': 100}],
                    'description': 'An age or band: 28, "25-34", "65+", "child", "teen".'},
            'casting_id': {'type': 'string', 'maxLength': 200, 'description': 'The supplied casting ID; people with a different one are ruled out.'},
            'role_id': {**R('Id'), 'description': 'Only people who pass this role\'s filters (needs workspace_id).'},
        }},
    ],
}
BATCH_SEARCH = {
    'type': 'object', 'additionalProperties': False, 'required': ['names'],
    'description': 'c17: up to 100 names in one call. ' + NAMES_RULE,
    'properties': {
        'names': {'type': 'array', 'minItems': 1, 'maxItems': 100, 'items': R('CandidateBatchName')},
        'workspace_id': R('Id'),
        'role_id': {**R('Id'), 'description': 'With workspace_id: only people who pass this role\'s filters, for every name.'},
        'max_options': {'type': 'integer', 'minimum': 1, 'maximum': 3, 'default': 3, 'description': 'People per name (duplicate profiles count once).'},
    },
}
BATCH_OPTION = {
    'type': 'object', 'additionalProperties': False,
    'description': 'c17: one person for a name (the representative of their duplicate profiles) with compact card fields.',
    'required': ['candidate_id', 'name', 'name_ar', 'gender', 'age_band', 'tape_count', 'thumbnail_asset_id', 'portrait_photo',
                 'portrait_frame_asset_id', 'match', 'other_profiles'],
    'properties': {
        'candidate_id': R('Id'), 'name': nullable({'type': 'string'}), 'name_ar': nullable({'type': 'string'}),
        'gender': nullable({'type': 'string'}), 'age_band': nullable({'type': 'string'}),
        'tape_count': {'type': 'integer', 'minimum': 0},
        'thumbnail_asset_id': {**nullable(R('Id')), 'description': 'The picture to show (chosen frame, else profile photo thumbnail).'},
        'portrait_photo': nullable({'type': 'object', 'additionalProperties': False, 'required': ['photo_id', 'asset_id', 'thumb_asset_id'],
                                    'properties': {'photo_id': R('Id'), 'asset_id': R('Id'), 'thumb_asset_id': R('Id')}}),
        'portrait_frame_asset_id': nullable(R('Id')),
        'match': R('NameMatch'),
        'other_profiles': OTHER_PROFILES,
        'excluded_by': {'type': 'array', 'minItems': 1, 'items': {'type': 'string', 'enum': ['gender', 'age', 'casting_id', 'role']},
                        'description': 'Only on excluded people: which hints ruled them out.'},
    },
}
BATCH_RESULT = {
    'type': 'object', 'additionalProperties': False,
    'description': 'c17: the answer for one name. ' + CONFIDENCE_RULE,
    'required': ['ref', 'name', 'confidence', 'options', 'excluded', 'hints_ignored'],
    'properties': {
        'ref': {'anyOf': [{'type': 'string'}, {'type': 'number'}, {'type': 'null'}]},
        'name': {'type': 'string'},
        'confidence': {'type': 'string', 'enum': ['matched', 'check', 'not_found'], 'description': 'The first option\'s confidence (not_found when there is none).'},
        'options': {'type': 'array', 'maxItems': 3, 'items': R('CandidateBatchOption')},
        'excluded': {'type': 'array', 'maxItems': 3, 'items': R('CandidateBatchOption')},
        'hints_ignored': {'type': 'array', 'items': {'type': 'string', 'enum': ['gender', 'age']},
                          'description': 'Hints that could not be read, so they ruled nobody out.'},
    },
}
BATCH_ENVELOPE = {
    'type': 'object', 'additionalProperties': False, 'required': ['request_id', 'data'],
    'properties': {'request_id': {'type': 'string'}, 'data': {'type': 'array', 'items': R('CandidateBatchResult')}},
}
schemas['CandidateBatchName'] = plain(BATCH_NAME)
schemas['CandidateBatchSearch'] = plain(BATCH_SEARCH)
schemas['CandidateBatchOption'] = plain(BATCH_OPTION)
schemas['CandidateBatchResult'] = plain(BATCH_RESULT)
schemas['CandidateBatchResponse'] = plain(BATCH_ENVELOPE)
find_result = schemas['FindPeopleResult']['properties']
find_result['names'] = plain({'type': 'array', 'items': R('CandidateBatchResult'),
                              'description': 'c17, with names: one block per name, in the order given (people is then empty).'})

ERR = lambda text: {'description': text, 'content': {'application/json': {'schema': R('ErrorResponse')}}}
api['paths']['/candidates/search-batch'] = plain({'post': {
    'operationId': 'search_candidates_batch',
    'summary': 'Search the cast library for a list of names (up to 100) in one call',
    'description': 'c17 (m79). ' + NAMES_RULE + ' Claude reaches this through search_candidates / find_people names.',
    'x-mcp-exposed': False, 'x-capability': 'cast.read',
    'requestBody': {'required': True, 'content': {'application/json': {'schema': R('CandidateBatchSearch')}}},
    'responses': {
        '200': {'description': 'Successful operation', 'content': {'application/json': {'schema': R('CandidateBatchResponse')}}},
        '400': ERR('Malformed input'), '401': ERR('Authentication missing or invalid'), '403': ERR('Required capability or scope absent'),
        '404': ERR('Workspace or role not found in accessible scope'), '413': ERR('More than 100 names: split the list'),
        '429': ERR('Rate limit; inspect Retry-After'), '503': ERR('Central data operation unavailable'),
    },
}})
NAMES_PARAM = {'name': 'names', 'in': 'query', 'required': False,
               'description': 'c17: a JSON-encoded list of names (see CandidateBatchName), instead of q. ' + NAMES_RULE,
               'schema': {'type': 'string', 'maxLength': 100000}}
MAX_PARAM = {'name': 'max_options', 'in': 'query', 'required': False, 'description': 'c17, with names: people per name (1-3).',
             'schema': {'type': 'integer', 'minimum': 1, 'maximum': 3}}
for route in ('/candidates', '/workspaces/{workspace_id}/people'):
    operation = api['paths'][route]['get']
    names = [parameter.get('name') for parameter in operation['parameters']]
    for parameter in (NAMES_PARAM, MAX_PARAM):
        if parameter['name'] not in names:
            operation['parameters'].append(plain(parameter))
# C1 (m80): many profiles (GET /candidates?ids=) and their videos (GET /candidate-media?candidate_ids=) in one call.
IDS_PARAM = {'name': 'ids', 'in': 'query', 'required': False,
             'description': 'c17 (m80): up to 100 comma-separated profile ids, alone (no other parameter). Answers their Library rows in '
                            'the order given; ids that do not exist are listed in missing. Archived and merged profiles are included.',
             'schema': {'type': 'string', 'maxLength': 4000}}
candidates_get = api['paths']['/candidates']['get']
if 'ids' not in [parameter.get('name') for parameter in candidates_get['parameters']]:
    candidates_get['parameters'].append(plain(IDS_PARAM))
list_ok = api['paths']['/candidates']['get']['responses']['200']['content']['application/json']
if 'anyOf' not in list_ok['schema']:
    list_ok['schema'] = {'anyOf': [list_ok['schema'], R('CandidateBatchResponse')],
                         'description': 'The library page; with names, one block per name (CandidateBatchResponse).'}
list_ok['schema'] = plain(list_ok['schema'])
list_ok['schema']['anyOf'][0]['properties']['missing'] = plain({'type': 'array', 'items': R('Id'),
    'description': 'c17 (m80), with ids: the ids that do not exist.'})
list_ok['schema'] = plain(list_ok['schema'])
schemas['CandidateMediaBatch'] = plain({
    'type': 'object', 'additionalProperties': False, 'required': ['candidate_id', 'media'],
    'description': 'c17 (m80): one profile\'s videos, exactly as GET /candidates/{candidate_id}/media lists them.',
    'properties': {'candidate_id': R('Id'), 'media': {'type': 'array', 'items': R('CandidateMedia')}}})
api['paths']['/candidate-media'] = plain({'get': {
    'operationId': 'list_candidates_media',
    'summary': 'The videos of up to 100 profiles in one call',
    'description': 'c17 (m80). The project pages read the people on a draft this way instead of one request per person. '
                   'Same access as get_candidate_media (cast.read).',
    'x-mcp-exposed': False, 'x-capability': 'cast.read',
    'parameters': [{'name': 'candidate_ids', 'in': 'query', 'required': True,
                    'description': 'Up to 100 comma-separated profile ids, alone (no other parameter).', 'schema': {'type': 'string', 'maxLength': 4000}}],
    'responses': {
        '200': {'description': 'Successful operation', 'content': {'application/json': {'schema': {
            'type': 'object', 'additionalProperties': False, 'required': ['request_id', 'data', 'missing'],
            'properties': {'request_id': {'type': 'string'}, 'data': {'type': 'array', 'items': R('CandidateMediaBatch')},
                           'missing': {'type': 'array', 'items': R('Id'), 'description': 'The ids that do not exist.'}}}}}},
        '400': ERR('Malformed input'), '401': ERR('Authentication missing or invalid'), '403': ERR('Required capability or scope absent'),
        '429': ERR('Rate limit; inspect Retry-After'), '503': ERR('Central data operation unavailable'),
    },
}})
# C6: signed Storage links for up to 100 frames/photos (pictures load straight from Storage).
schemas['SignedImage'] = plain({
    'type': 'object', 'additionalProperties': False, 'required': ['kind', 'asset_id', 'url', 'expires_at'],
    'description': 'c17 (C6): a short-lived signed Storage link for one picture.',
    'properties': {'kind': {'type': 'string', 'enum': ['frame', 'photo']}, 'asset_id': R('Id'),
                   'url': {'type': 'string', 'format': 'uri', 'maxLength': 4096}, 'expires_at': {'type': 'string', 'format': 'date-time'}}})
api['paths']['/media/sign'] = plain({'post': {
    'operationId': 'sign_media_images',
    'summary': 'Signed links for up to 100 pictures in one call',
    'description': 'c17 (C6). The app shows video frames and archive photos through short-lived (6 hour) signed Storage links '
                   'instead of streaming each one through this server. Each id is authorized as the caller, exactly as '
                   'GET /media/{id}/content and GET /candidate-photos/{id}/content are (cast.read); ids the caller cannot see '
                   'come back under missing.',
    'x-mcp-exposed': False, 'x-capability': 'cast.read',
    'requestBody': {'required': True, 'content': {'application/json': {'schema': {
        'type': 'object', 'additionalProperties': False,
        'description': '1-100 ids in all.',
        'properties': {'frames': {'type': 'array', 'maxItems': 100, 'items': R('Id')}, 'photos': {'type': 'array', 'maxItems': 100, 'items': R('Id')}}}}}},
    'responses': {
        '200': {'description': 'Successful operation', 'content': {'application/json': {'schema': {
            'type': 'object', 'additionalProperties': False, 'required': ['request_id', 'data', 'missing'],
            'properties': {'request_id': {'type': 'string'}, 'data': {'type': 'array', 'items': R('SignedImage')},
                           'missing': {'type': 'array', 'items': {'type': 'object', 'additionalProperties': False, 'required': ['kind', 'asset_id'],
                                       'properties': {'kind': {'type': 'string', 'enum': ['frame', 'photo']}, 'asset_id': R('Id')}}}}}}}},
        '400': ERR('Malformed input'), '401': ERR('Authentication missing or invalid'), '403': ERR('Required capability or scope absent'),
        '429': ERR('Rate limit; inspect Retry-After'), '503': ERR('Central storage unavailable'),
    },
}})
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


C17_DEFS = {'NameMatch', 'LibraryCandidate', 'FindPeopleResult', 'CandidateBatchName', 'CandidateBatchSearch', 'CandidateBatchOption',
            'CandidateBatchResult', 'CandidateBatchResponse'}


def close_defs(side):
    """Add every definition a schema reaches (OpenAPI copies), so each tool schema stands on its own."""
    defs = side.setdefault('$defs', {})
    for name in C17_DEFS & set(defs):
        defs[name] = plain(converted(schemas[name]))
    while True:
        found = set()
        references(side, found)
        missing = sorted(name for name in found if name not in defs)
        if not missing:
            break
        for name in missing:
            defs[name] = plain(converted(schemas[name]))


NAMES_INPUT = {'type': 'array', 'minItems': 1, 'maxItems': 100, 'items': {'$ref': '#/$defs/CandidateBatchName'},
               'description': NAMES_RULE}
MAX_INPUT = {'type': 'integer', 'minimum': 1, 'maximum': 3, 'description': 'With names: people per name (default 3).'}
NAMES_NOTE = ' ' + NAMES_RULE
for tool in catalog['tools']:
    if tool['name'] in ('search_candidates', 'find_people'):
        properties = tool['inputSchema']['properties']
        properties['names'] = plain(NAMES_INPUT)
        properties['max_options'] = plain(MAX_INPUT)
        if tool['name'] == 'search_candidates':
            properties['ids'] = plain({'type': 'array', 'minItems': 1, 'maxItems': 100, 'items': {'$ref': '#/$defs/Id'},
                                       'description': 'c17 (m80): read up to 100 known profiles in one call (alone, no other input). '
                                                      'Ids that do not exist come back in missing.'})
        if NAMES_NOTE not in tool['description']:
            tool['description'] = tool['description'].rstrip() + NAMES_NOTE
    if tool['name'] == 'search_candidates':
        success = api['paths']['/candidates']['get']['responses']['200']['content']['application/json']['schema']
        tool['outputSchema'] = {**plain(converted(success)), '$defs': tool['outputSchema'].get('$defs', {})}
    for side in ('inputSchema', 'outputSchema'):
        if side in tool:
            close_defs(tool[side])
excluded = catalog['excluded_operations']
if not any(row['operation_id'] == 'list_candidates_media' for row in excluded):
    excluded.append({'operation_id': 'list_candidates_media',
                     'reason': 'UI batch companion of get_candidate_media for project pages (c17 C1); Claude reads videos with view_person.'})
if not any(row['operation_id'] == 'sign_media_images' for row in excluded):
    excluded.append({'operation_id': 'sign_media_images',
                     'reason': 'Browser picture loading only (c17 C6): signed Storage links for <img>; Claude reads pictures with contact_sheet and view_person.'})
if not any(row['operation_id'] == 'search_candidates_batch' for row in excluded):
    excluded.append({'operation_id': 'search_candidates_batch',
                     'reason': 'HTTP companion of search_candidates / find_people names (no new MCP tool, owner decision c17).'})
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print('c17 contracts updated')

# Operation parity -----------------------------------------------------------------------------------------------------
path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['excluded_operations']['search_candidates_batch'] = {
    'implementation': 'reached_through_search_candidates_and_find_people_names',
    'reason': 'c17: the list-of-names HTTP route (POST, JSON body for up to 100 names). MCP callers pass names to search_candidates '
              'or find_people, which call the same shared searchCandidatesBatch; no new MCP tool by owner decision.',
    'introduced_m07': False,
    'sources': ['apps/web/lib/candidates-http.ts', 'packages/central/src/candidates.ts'],
}
parity['excluded_operations']['list_candidates_media'] = {
    'implementation': 'ui_batch_read_companion',
    'reason': 'c17 C1: project pages read the videos of up to 100 people in one call instead of one request per person. Same '
              'shared central read as get_candidate_media (cast.read); Claude reads a person\'s videos with view_person.',
    'introduced_m07': False,
    'sources': ['apps/web/lib/candidates-http.ts', 'packages/central/src/candidates.ts'],
}
parity['excluded_operations']['sign_media_images'] = {
    'implementation': 'ui_image_loading_companion',
    'reason': 'c17 C6: the browser shows frames and archive photos through short-lived signed Storage links, authorized per id '
              'by the same central reads as the /content routes. Claude sees pictures through contact_sheet and view_person.',
    'introduced_m07': False,
    'sources': ['apps/web/lib/media-http.ts', 'packages/central/src/candidate-storage.ts', 'packages/central/src/candidate-photos.ts'],
}
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print('c17 parity updated')
