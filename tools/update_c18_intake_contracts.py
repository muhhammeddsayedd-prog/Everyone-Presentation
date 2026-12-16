"""c18 (Bring in cast): contract changes. Source generation only; idempotent.

  * CastIntake* schemas; POST /cast-intake/check: a dropped folder's listing (paths, sizes, fingerprints) answered person by
    person (known / new / check) and file by file (already there / new tape / new photo / repeat). Nothing is written.
    HTTP only for now; Claude reaches the same check through the journey tool check_cast_files (c18 phase 4).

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


plain = lambda value: json.loads(json.dumps(value))
R = lambda name: {'$ref': f'#/components/schemas/{name}'}
nullable = lambda schema: {'anyOf': [schema, {'type': 'null'}]}
HEX64 = {'type': 'string', 'pattern': '^[a-f0-9]{64}$'}
STR = {'type': 'string'}

RULES = ('A person is known when one of their files is already on exactly one profile (tape sha256 or quick fingerprint, '
         'photo perceptual hash within 6 bits) or the best name source is a confident c17 match nothing contradicts; new when '
         'no name source or file points at anyone; check otherwise (namesakes, folder and tape names that disagree, a file on '
         'several profiles, a one-word name, several names in one file). A check row is decided by a person before upload.')

FILE = {
    'type': 'object', 'additionalProperties': False, 'required': ['path', 'size'],
    'description': 'c18: one file of the dropped folder. Send the fingerprints you made; without them only names are checked.',
    'properties': {
        'path': {'type': 'string', 'minLength': 1, 'maxLength': 1000, 'description': 'Relative path inside the dropped folder (no "..").'},
        'size': {'type': 'integer', 'minimum': 0, 'description': 'Bytes.'},
        'sha256': {**HEX64, 'description': 'Lower-case hex of the whole file (tapes; photos for repeats inside the batch).'},
        'quick_fingerprint': {**HEX64, 'description': 'Tapes over 64 MB: sha256 of size + first and last 1 MiB.'},
        'perceptual_hash': {'type': 'string', 'pattern': '^[a-f0-9]{16}$', 'description': 'Photos: 64-bit dHash (9x8 grey) as hex.'},
        'duration_ms': {'type': 'integer', 'minimum': 0, 'description': 'Tapes: length, to recognise a re-saved copy.'},
    },
}
CHECK = {
    'type': 'object', 'additionalProperties': False, 'required': ['files'],
    'description': 'c18: the listing of one dropped folder (up to 5000 files).',
    'properties': {
        'files': {'type': 'array', 'minItems': 1, 'maxItems': 5000, 'items': R('CastIntakeFile')},
        'workspace_id': {**R('Id'), 'description': 'The project the folder is brought into (omit from the Cast Library).'},
    },
}
LABEL = {
    'type': 'object', 'additionalProperties': False, 'required': ['kind', 'value', 'from', 'on'],
    'description': 'c18: a fact suggested by a category folder name. Gender is on by default, a country only offered; never applied without a yes.',
    'properties': {'kind': {'type': 'string', 'enum': ['gender', 'country']}, 'value': STR, 'from': {'type': 'string', 'description': 'The folder name.'},
                   'on': {'type': 'boolean'}},
}
SOURCE = {
    'type': 'object', 'additionalProperties': False, 'required': ['kind', 'text', 'arabic', 'words'],
    'properties': {'kind': {'type': 'string', 'enum': ['tape', 'folder', 'photo']}, 'text': STR, 'arabic': {'type': 'boolean'},
                   'words': {'type': 'integer', 'minimum': 0}},
}
PERSON_ROW = {
    'type': 'object', 'additionalProperties': False,
    'description': 'c18: one person of the folder. ' + RULES,
    'required': ['ref', 'verdict', 'candidate_id', 'matched_by', 'alternatives', 'reasons', 'files', 'layout', 'name', 'name_ar', 'name_latin',
                 'sources', 'labels', 'flags', 'merged_refs', 'similar_refs'],
    'properties': {
        'ref': {'type': 'string', 'description': 'The person folder path, or the loose file path.'},
        'verdict': {'type': 'string', 'enum': ['known', 'new', 'check']},
        'candidate_id': {**nullable(R('Id')), 'description': 'The library profile of a known person (the kept profile of a merged one).'},
        'matched_by': {'type': 'array', 'items': {'type': 'string', 'enum': ['file', 'name']}},
        'alternatives': {'type': 'array', 'maxItems': 4, 'items': R('Id'), 'description': 'Check rows: the profiles worth comparing, best first.'},
        'reasons': {'type': 'array', 'items': {'type': 'string', 'enum': ['several_names', 'sources_disagree', 'name_uncertain', 'namesakes',
                                                                          'files_on_several_profiles', 'files_and_name_disagree', 'no_name', 'one_word_name']}},
        'files': {'type': 'array', 'items': {'type': 'object', 'additionalProperties': False, 'required': ['path', 'kind', 'verdict'],
                  'properties': {'path': STR, 'kind': {'type': 'string', 'enum': ['tape', 'photo', 'other']},
                                 'verdict': {'type': 'string', 'enum': ['already_there', 'new_tape', 'new_photo', 'repeat_in_batch']}}}},
        'layout': {'type': 'string', 'enum': ['person_folder', 'loose_tape', 'loose_photos']},
        'name': nullable(STR), 'name_ar': nullable(STR), 'name_latin': nullable(STR),
        'sources': {'type': 'array', 'items': R('CastIntakeNameSource'), 'description': 'Where the name came from, best first.'},
        'labels': {'type': 'array', 'items': R('CastIntakeLabel')},
        'flags': {'type': 'array', 'items': {'type': 'string', 'enum': ['several_names', 'sources_disagree', 'one_word_name', 'no_name']}},
        'merged_refs': {'type': 'array', 'items': STR, 'description': 'The same person found elsewhere in the folder, folded into this row.'},
        'similar_refs': {'type': 'array', 'items': STR, 'description': 'Rows whose name only sounds like this one (never merged automatically).'},
    },
}
LIBRARY_PERSON = {
    'type': 'object', 'additionalProperties': False, 'required': ['candidate_id', 'name', 'name_ar', 'thumbnail_asset_id', 'tape_count'],
    'properties': {'candidate_id': R('Id'), 'name': nullable(STR), 'name_ar': nullable(STR), 'thumbnail_asset_id': nullable(R('Id')),
                   'tape_count': nullable({'type': 'integer', 'minimum': 0})},
}
COUNT = {'type': 'integer', 'minimum': 0}
RESULT = {
    'type': 'object', 'additionalProperties': False, 'required': ['people', 'library', 'skipped', 'categories', 'counts'],
    'properties': {
        'people': {'type': 'array', 'items': R('CastIntakePeopleRow')},
        'library': {'type': 'object', 'additionalProperties': R('CastIntakeLibraryPerson'), 'description': 'The profiles people rows name, by id.'},
        'skipped': {'type': 'array', 'items': {'type': 'object', 'additionalProperties': False, 'required': ['path', 'reason'],
                    'properties': {'path': STR, 'reason': {'type': 'string', 'enum': ['too_big', 'unsupported', 'empty'],
                                   'description': 'too_big: tapes over 256 MB or 30 min, photos over 40 MB.'}}}},
        'categories': {'type': 'array', 'items': {'type': 'object', 'additionalProperties': False, 'required': ['path', 'labels'],
                       'properties': {'path': STR, 'labels': {'type': 'array', 'items': R('CastIntakeLabel')}}}},
        'counts': {'type': 'object', 'additionalProperties': False,
                   'required': ['files', 'people', 'known', 'new', 'check', 'new_tapes', 'new_photos', 'already_there', 'repeats', 'skipped'],
                   'properties': {k: COUNT for k in ['files', 'people', 'known', 'new', 'check', 'new_tapes', 'new_photos', 'already_there', 'repeats', 'skipped']}},
    },
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
for name, value in [('CastIntakeFile', FILE), ('CastIntakeCheck', CHECK), ('CastIntakeLabel', LABEL), ('CastIntakeNameSource', SOURCE),
                    ('CastIntakePeopleRow', PERSON_ROW), ('CastIntakeLibraryPerson', LIBRARY_PERSON), ('CastIntakeCheckResult', RESULT)]:
    schemas[name] = plain(value)
ERR = lambda text: {'description': text, 'content': {'application/json': {'schema': R('ErrorResponse')}}}
api['paths']['/cast-intake/check'] = plain({'post': {
    'operationId': 'check_cast_files',
    'summary': 'Check a dropped folder against the Cast Library before uploading anything',
    'description': 'c18. Groups the files into people (person folders, loose tapes named after the person, category folders as '
                   'suggested labels), folds repeats inside the folder, and answers each person and file. ' + RULES +
                   ' Nothing is written; send only paths, sizes and fingerprints, never the files.',
    'x-mcp-exposed': False, 'x-capability': 'cast.read',
    'requestBody': {'required': True, 'content': {'application/json': {'schema': R('CastIntakeCheck')}}},
    'responses': {
        '200': {'description': 'Successful operation', 'content': {'application/json': {'schema': {
            'type': 'object', 'additionalProperties': False, 'required': ['request_id', 'data'],
            'properties': {'request_id': STR, 'data': R('CastIntakeCheckResult')}}}}},
        '400': ERR('Malformed input (more than 5000 files: split the folder)'), '401': ERR('Authentication missing or invalid'),
        '403': ERR('Required capability or scope absent'), '413': ERR('Listing over 4 MB'),
        '429': ERR('Rate limit; inspect Retry-After'), '503': ERR('Central data operation unavailable'),
    },
}})
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))

path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
if not any(row['operation_id'] == 'check_cast_files' for row in catalog['excluded_operations']):
    catalog['excluded_operations'].append({'operation_id': 'check_cast_files',
        'reason': 'c18 Bring in cast: reached by Claude through the journey tool of the same name (phase 4), which calls the same shared check.'})
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['excluded_operations']['check_cast_files'] = {
    'implementation': 'journey_tool_check_cast_files',
    'reason': 'c18: the folder check is one shared central operation (checkCastIntake). The browser calls it over HTTP; Claude calls it '
              'through the check_cast_files journey tool with the listing its cast-folder script makes from a local folder.',
    'introduced_m07': False,
    'sources': ['apps/web/lib/candidates-http.ts', 'packages/central/src/candidates.ts', 'packages/domain/src/cast-intake.ts'],
}
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print('c18 contracts updated')
