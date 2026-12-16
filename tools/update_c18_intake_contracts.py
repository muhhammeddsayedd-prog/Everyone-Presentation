"""c18 (Bring in cast): contract changes. Source generation only; idempotent.

  * CastIntake* schemas; POST /cast-intake/check: a dropped folder's listing (paths, sizes, fingerprints) answered person by
    person (known / new / skip, decided automatically) and file by file (already there / new tape / new photo / repeat). Nothing is written.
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

RULES = ('Decided automatically; no person checks anything (owner 2026-12-16). A person is known when the library already holds '
         'one of their tapes (sha256 or quick fingerprint) or two of their photos (perceptual hash within 6 bits) on one profile '
         '(most files wins; the confident name breaks a tie), or when the best name source is a confident c17 match nothing '
         'contradicts (not a one-word name). Otherwise they are new; when something pointed at library profiles (a likely name, '
         'namesakes, one photo, a one-word name, a lesser name source, a file on several profiles) those are listed in '
         'maybe_same and the new profile is linked to them as a probable duplicate. Several names in one file and unnamed '
         'loose photos are skipped.')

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
    'required': ['ref', 'verdict', 'candidate_id', 'matched_by', 'maybe_same', 'reasons', 'files', 'layout', 'name', 'name_ar', 'name_latin',
                 'sources', 'labels', 'flags', 'merged_refs', 'similar_refs'],
    'properties': {
        'ref': {'type': 'string', 'description': 'The person folder path, or the loose file path.'},
        'verdict': {'type': 'string', 'enum': ['known', 'new', 'skip']},
        'candidate_id': {**nullable(R('Id')), 'description': 'The library profile of a known person (the kept profile of a merged one).'},
        'matched_by': {'type': 'array', 'items': {'type': 'string', 'enum': ['file', 'name']}},
        'maybe_same': {'type': 'array', 'maxItems': 4, 'items': R('Id'), 'description': 'New people: library profiles they may also be, best first (linked as probable duplicates at start).'},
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
                   'required': ['files', 'people', 'known', 'new', 'skipped_people', 'maybe_same', 'new_tapes', 'new_photos', 'already_there', 'repeats', 'skipped'],
                   'properties': {k: COUNT for k in ['files', 'people', 'known', 'new', 'skipped_people', 'maybe_same', 'new_tapes', 'new_photos', 'already_there', 'repeats', 'skipped']}},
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

# Start, batch status and photo uploads (migration 20261217120000). -------------------------------------------------
ID = R('Id')
START_PERSON = {
    'type': 'object', 'additionalProperties': False, 'required': ['ref', 'action', 'has_tapes'],
    'description': 'c18: one person of the check, as decided automatically.',
    'properties': {
        'ref': {'type': 'string', 'minLength': 1, 'maxLength': 1000, 'description': 'people[].ref of the check.'},
        'action': {'type': 'string', 'enum': ['existing', 'new']},
        'candidate_id': {**ID, 'description': 'existing: the profile the files go to.'},
        'name': {'type': 'string', 'minLength': 1, 'maxLength': 200, 'description': 'new: the name the profile is created with.'},
        'name_ar': {'type': 'string', 'maxLength': 500, 'description': 'new: the Arabic name, when there is one.'},
        'gender': {'type': 'string', 'enum': ['male', 'female'], 'description': 'new: a folder label the user kept on.'},
        'country': {'type': 'string', 'maxLength': 200, 'description': 'new: a country folder label the user turned on (country of residence).'},
        'has_tapes': {'type': 'boolean', 'description': 'This person has tapes to upload in this batch: they join the project when the tape is scanned.'},
        'maybe_same': {'type': 'array', 'maxItems': 4, 'items': ID, 'description': 'new: library profiles this person may also be; linked as probable duplicates (Merge / Different person in the library).'},
    },
}
START = {
    'type': 'object', 'additionalProperties': False, 'required': ['batch_id', 'people'],
    'properties': {'workspace_id': {**ID, 'description': 'The project; omit to bring the people into the Cast Library only (internal staff with cast.upload).'}, 'batch_id': {**ID, 'description': 'One id per folder, made by the client; reuse it to retry (finished steps are not repeated).'},
                   'people': {'type': 'array', 'minItems': 1, 'maxItems': 1000, 'items': R('CastIntakeStartPerson')}},
}
START_ROW = {
    'type': 'object', 'additionalProperties': False, 'required': ['ref', 'candidate_id', 'created', 'project', 'error'],
    'properties': {
        'ref': STR, 'candidate_id': nullable(ID), 'created': {'type': 'boolean'},
        'linked': {'type': 'integer', 'minimum': 0, 'description': 'new with maybe_same: probable-duplicate links made (0 when they could not be made; never blocks).'},
        'project': {'type': 'string', 'enum': ['added', 'already_member', 'with_tape', 'refused', 'not_done', 'library'],
                    'description': 'with_tape: joins when the tape is scanned; refused: see error (for example ROLE_REQUIREMENTS_NOT_MET); library: brought into the library only (no project).'},
        'error': nullable({'type': 'object', 'additionalProperties': False, 'required': ['code', 'message'], 'properties': {'code': STR, 'message': STR}}),
    },
}
PHOTO_CREATE = {
    'type': 'object', 'additionalProperties': False,
    'required': ['candidate_id', 'filename', 'size_bytes', 'sha256', 'width', 'height', 'thumb_size_bytes', 'thumb_sha256', 'thumb_width', 'thumb_height'],
    'description': 'c18: one profile photo, converted to JPEG by the client (at most 5 MB and 4096 px) with a JPEG thumbnail (at most 1 MB and 1024 px).',
    'properties': {
        'workspace_id': {**ID, 'description': 'The project; omit for the Cast Library (the library\'s own storage, internal staff only).'}, 'candidate_id': ID, 'batch_id': ID,
        'filename': {'type': 'string', 'minLength': 1, 'maxLength': 500, 'description': 'The path inside the dropped folder.'},
        'size_bytes': {'type': 'integer', 'minimum': 1, 'maximum': 5242880}, 'sha256': HEX64,
        'width': {'type': 'integer', 'minimum': 1, 'maximum': 4096}, 'height': {'type': 'integer', 'minimum': 1, 'maximum': 4096},
        'thumb_size_bytes': {'type': 'integer', 'minimum': 1, 'maximum': 1048576}, 'thumb_sha256': HEX64,
        'thumb_width': {'type': 'integer', 'minimum': 1, 'maximum': 1024}, 'thumb_height': {'type': 'integer', 'minimum': 1, 'maximum': 1024},
        'perceptual_hash': {'type': 'string', 'pattern': '^[a-f0-9]{16}$', 'description': 'dHash of the original, as in CastIntakeFile.'},
        'md5': {'type': 'string', 'pattern': '^[a-f0-9]{32}$', 'description': 'c18 upload speed: md5 of the original JPEG; completion compares it with the checksum Storage records.'},
        'thumb_md5': {'type': 'string', 'pattern': '^[a-f0-9]{32}$', 'description': 'md5 of the thumbnail JPEG.'},
    },
}
PHOTO_OBJECT = {
    'type': 'object', 'additionalProperties': False, 'required': ['asset_id', 'object_key', 'size_bytes', 'sha256', 'width', 'height', 'upload_url'],
    'properties': {'asset_id': ID, 'object_key': STR, 'size_bytes': {'type': 'integer', 'minimum': 1}, 'sha256': HEX64,
                   'width': {'type': 'integer', 'minimum': 1}, 'height': {'type': 'integer', 'minimum': 1},
                   'upload_url': {**nullable({'type': 'string', 'format': 'uri'}), 'description': 'While open: PUT the JPEG here with upload_headers.'}},
}
PHOTO_SESSION = {
    'type': 'object', 'additionalProperties': False,
    'required': ['upload_id', 'candidate_id', 'workspace_id', 'batch_id', 'status', 'expires_at', 'photo_id', 'source_key', 'original', 'thumb', 'upload_headers'],
    'properties': {
        'upload_id': ID, 'candidate_id': ID, 'workspace_id': ID, 'batch_id': nullable(ID),
        'status': {'type': 'string', 'enum': ['open', 'completed', 'cancelled', 'expired']}, 'expires_at': {'type': 'string', 'format': 'date-time'},
        'photo_id': nullable(ID), 'source_key': STR, 'original': R('CastPhotoUploadObject'), 'thumb': R('CastPhotoUploadObject'),
        'upload_headers': {'type': 'object', 'additionalProperties': {'type': 'string'}},
    },
}
STATUS = {
    'type': 'object', 'additionalProperties': False, 'required': ['batch_id', 'tapes', 'photos'],
    'description': 'c18: the caller\'s uploads of one batch.',
    'properties': {
        'batch_id': ID,
        'tapes': {'type': 'array', 'items': {'type': 'object', 'additionalProperties': False,
                  'required': ['upload_id', 'candidate_id', 'workspace_id', 'filename', 'status', 'job_id', 'job_status', 'job_stage', 'error_code'],
                  'properties': {'upload_id': ID, 'candidate_id': nullable(ID), 'workspace_id': ID, 'filename': STR,
                                 'status': {'type': 'string', 'enum': ['open', 'completed', 'cancelled', 'expired']}, 'job_id': nullable(ID),
                                 'job_status': nullable(STR), 'job_stage': nullable(STR), 'error_code': nullable(STR)}}},
        'photos': {'type': 'array', 'items': {'type': 'object', 'additionalProperties': False,
                   'required': ['upload_id', 'candidate_id', 'workspace_id', 'source_key', 'status', 'photo_id'],
                   'properties': {'upload_id': ID, 'candidate_id': ID, 'workspace_id': ID, 'source_key': STR,
                                  'status': {'type': 'string', 'enum': ['open', 'completed', 'cancelled', 'expired']}, 'photo_id': nullable(ID)}}},
    },
}
for name, value in [('CastIntakeStartPerson', START_PERSON), ('CastIntakeStart', START), ('CastIntakeStartRow', START_ROW), ('CastPhotoUploadCreate', PHOTO_CREATE),
                    ('CastPhotoUploadObject', PHOTO_OBJECT), ('CastPhotoUploadSession', PHOTO_SESSION), ('CastIntakeStatus', STATUS)]:
    schemas[name] = plain(value)
ok = lambda schema, text='Successful operation': {'description': text, 'content': {'application/json': {'schema': {
    'type': 'object', 'additionalProperties': False, 'required': ['request_id', 'data'], 'properties': {'request_id': STR, 'data': schema}}}}}
COMMON = {'400': ERR('Malformed input'), '401': ERR('Authentication missing or invalid'), '403': ERR('Required capability or scope absent'),
          '429': ERR('Rate limit; inspect Retry-After'), '503': ERR('Central data operation unavailable')}
KEY = {'name': 'Idempotency-Key', 'in': 'header', 'required': True, 'schema': {'type': 'string', 'minLength': 16, 'maxLength': 200}}
UPLOAD_ID = {'name': 'upload_id', 'in': 'path', 'required': True, 'schema': ID}
api['paths']['/cast-intake/start'] = plain({'post': {
    'operationId': 'start_cast_intake', 'summary': 'Create the new people of a checked folder and add people without tapes to the project',
    'description': 'c18. After the check, with its automatic decisions. Each step of each row has its own idempotency key derived from batch_id and ref, so the same '
                   'call can be repeated after a failure. One row failing never stops the others. People with tapes join the project when '
                   'the tape is scanned (upload the tape with candidate_id and batch_id). Existing people\'s facts are never changed here.',
    'x-mcp-exposed': False, 'x-capability': 'cast.write',
    'requestBody': {'required': True, 'content': {'application/json': {'schema': R('CastIntakeStart')}}},
    'responses': {'200': ok({'type': 'object', 'additionalProperties': False, 'required': ['batch_id', 'people'],
                             'properties': {'batch_id': ID, 'people': {'type': 'array', 'items': R('CastIntakeStartRow')}}}), **COMMON}}})
api['paths']['/cast-intake/{batch_id}'] = plain({'get': {
    'operationId': 'get_cast_intake_status', 'summary': 'The caller\'s tape and photo uploads of one intake batch',
    'x-mcp-exposed': False, 'x-capability': 'cast.read',
    'parameters': [{'name': 'batch_id', 'in': 'path', 'required': True, 'schema': ID}],
    'responses': {'200': ok(R('CastIntakeStatus')), **COMMON}}})
api['paths']['/candidate-photo-uploads'] = plain({'post': {
    'operationId': 'create_photo_upload', 'summary': 'Reserve a profile photo upload (original + thumbnail JPEG)',
    'description': 'c18. Same access as a tape upload. A photo whose bytes the profile already holds is refused (409 PHOTO_ALREADY_THERE). '
                   'PUT each JPEG to its upload_url with upload_headers, then complete.',
    'x-mcp-exposed': False, 'x-capability': 'cast.upload', 'parameters': [KEY],
    'requestBody': {'required': True, 'content': {'application/json': {'schema': R('CastPhotoUploadCreate')}}},
    'responses': {'201': ok(R('CastPhotoUploadSession'), 'Reserved'), '404': ERR('Project or person not found in writable scope'),
                  '409': ERR('Photo already on the profile, or key reused'), **COMMON}}})
api['paths']['/candidate-photo-uploads/{upload_id}'] = plain({'get': {
    'operationId': 'get_photo_upload', 'summary': 'A photo upload (fresh upload links while open)', 'x-mcp-exposed': False, 'x-capability': 'cast.read',
    'parameters': [UPLOAD_ID], 'responses': {'200': ok(R('CastPhotoUploadSession')), '404': ERR('Not found'), **COMMON}}})
api['paths']['/candidate-photo-uploads/{upload_id}/complete'] = plain({'post': {
    'operationId': 'complete_photo_upload', 'summary': 'Check both stored JPEGs and add the photo to the profile',
    'x-mcp-exposed': False, 'x-capability': 'cast.upload', 'parameters': [UPLOAD_ID, KEY],
    'responses': {'200': ok(R('CastPhotoUploadSession')), '404': ERR('Not found'), '409': ERR('Not yet in storage, or the upload is closed'),
                  '422': ERR('Stored bytes differ from the reservation'), **COMMON}}})
api['paths']['/candidate-photo-uploads/{upload_id}/cancel'] = plain({'post': {
    'operationId': 'cancel_photo_upload', 'summary': 'Cancel an open photo upload', 'x-mcp-exposed': False, 'x-capability': 'cast.upload',
    'parameters': [UPLOAD_ID, KEY],
    'responses': {'200': ok({'type': 'object', 'additionalProperties': False, 'required': ['success', 'affected_ids'],
                             'properties': {'success': {'type': 'boolean', 'const': True}, 'affected_ids': {'type': 'array', 'items': ID}}}),
                  '404': ERR('Not found'), '409': ERR('Already closed'), **COMMON}}})

# c18 upload speed: many photos per call, the caller's leftovers, and the library photo fingerprints the check uses.
BATCH_ERROR = {'type': 'object', 'additionalProperties': False, 'required': ['code', 'message', 'status', 'retryable'],
               'properties': {'code': STR, 'message': STR, 'status': {'type': 'integer'}, 'retryable': {'type': 'boolean'}}}
def batch_result(schema):
    return {'type': 'array', 'items': {'oneOf': [
        {'type': 'object', 'additionalProperties': False, 'required': ['ok', 'data'], 'properties': {'ok': {'type': 'boolean', 'const': True}, 'data': schema}},
        {'type': 'object', 'additionalProperties': False, 'required': ['ok', 'error'], 'properties': {'ok': {'type': 'boolean', 'const': False}, 'error': BATCH_ERROR}}]},
        'description': 'One result per item, in the same order; one item failing never stops the others.'}
KEYED = {'type': 'string', 'minLength': 16, 'maxLength': 200}
api['paths']['/candidate-photo-uploads/batch'] = plain({'post': {
    'operationId': 'create_photo_uploads', 'summary': 'Reserve up to 100 profile photo uploads in one call',
    'description': 'c18 upload speed. Each item is a CastPhotoUploadCreate plus its own idempotency_key; results are per item (PHOTO_ALREADY_THERE per item).',
    'x-mcp-exposed': False, 'x-capability': 'cast.upload',
    'requestBody': {'required': True, 'content': {'application/json': {'schema': {'type': 'object', 'additionalProperties': False, 'required': ['items'],
        'properties': {'items': {'type': 'array', 'minItems': 1, 'maxItems': 100, 'items': {'allOf': [R('CastPhotoUploadCreate')],
            'description': 'A CastPhotoUploadCreate with idempotency_key (16-200 characters).'}}}}}}},
    'responses': {'200': ok(batch_result(R('CastPhotoUploadSession'))), **COMMON}}})
api['paths']['/candidate-photo-uploads/complete-batch'] = plain({'post': {
    'operationId': 'complete_photo_uploads', 'summary': 'Complete up to 100 photo uploads in one call',
    'description': 'c18 upload speed. Both JPEGs of each must be in Storage with the reserved size, type and checksum (the database reads Storage\'s records; nothing is downloaded).',
    'x-mcp-exposed': False, 'x-capability': 'cast.upload',
    'requestBody': {'required': True, 'content': {'application/json': {'schema': {'type': 'object', 'additionalProperties': False, 'required': ['items'],
        'properties': {'items': {'type': 'array', 'minItems': 1, 'maxItems': 100, 'items': {'type': 'object', 'additionalProperties': False,
            'required': ['upload_id', 'idempotency_key'], 'properties': {'upload_id': ID, 'idempotency_key': KEYED}}}}}}}},
    'responses': {'200': ok(batch_result(R('CastPhotoUploadSession'))), **COMMON}}})
api['paths']['/cast-intake/clean-leftovers'] = plain({'post': {
    'operationId': 'clean_cast_photo_leftovers', 'summary': 'Remove your own expired or cancelled photo reservations and their stored files',
    'description': 'c18 upload speed. Only the caller\'s own reservations that can no longer complete (up to 200 per call); completed and open ones are never touched.',
    'x-mcp-exposed': False, 'x-capability': 'cast.upload',
    'responses': {'200': ok({'type': 'object', 'additionalProperties': False, 'required': ['removed_files', 'forgotten'],
                             'properties': {'removed_files': {'type': 'integer', 'minimum': 0}, 'forgotten': {'type': 'integer', 'minimum': 0}}}), **COMMON}}})
api['paths']['/cast-intake/fingerprint-targets'] = plain({'post': {
    'operationId': 'get_cast_photo_fingerprint_targets', 'summary': 'Library photos of up to 200 people that have no fingerprint yet',
    'description': 'c18 upload speed. Internal staff with cast.read and cast.upload. Sign the thumbnails (POST /media/sign), hash them as CastIntakeFile.perceptual_hash, then store the hashes.',
    'x-mcp-exposed': False, 'x-capability': 'cast.upload',
    'requestBody': {'required': True, 'content': {'application/json': {'schema': {'type': 'object', 'additionalProperties': False, 'required': ['candidate_ids'],
        'properties': {'candidate_ids': {'type': 'array', 'minItems': 1, 'maxItems': 200, 'items': ID}}}}}},
    'responses': {'200': ok({'type': 'array', 'items': {'type': 'object', 'additionalProperties': False, 'required': ['candidate_id', 'photo_id', 'asset_id', 'thumb_asset_id'],
        'properties': {'candidate_id': ID, 'photo_id': ID, 'asset_id': ID, 'thumb_asset_id': ID}}}), **COMMON}}})
api['paths']['/cast-intake/photo-fingerprints'] = plain({'post': {
    'operationId': 'set_cast_photo_fingerprints', 'summary': 'Store fingerprints for library photos that have none',
    'description': 'c18 upload speed. Up to 500; a photo that already has a fingerprint is never changed.',
    'x-mcp-exposed': False, 'x-capability': 'cast.upload',
    'requestBody': {'required': True, 'content': {'application/json': {'schema': {'type': 'object', 'additionalProperties': False, 'required': ['items'],
        'properties': {'items': {'type': 'array', 'minItems': 1, 'maxItems': 500, 'items': {'type': 'object', 'additionalProperties': False,
            'required': ['asset_id', 'perceptual_hash'], 'properties': {'asset_id': ID, 'perceptual_hash': {'type': 'string', 'pattern': '^[a-f0-9]{16}$'}}}}}}}}},
    'responses': {'200': ok({'type': 'object', 'additionalProperties': False, 'required': ['updated'], 'properties': {'updated': {'type': 'integer', 'minimum': 0}}}), **COMMON}}})
api['paths']['/candidate-photo-uploads/{upload_id}/complete']['post']['summary'] = 'Check both stored JPEGs (Storage\'s records) and add the photo to the profile'

write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))

path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
if not any(row['operation_id'] == 'check_cast_files' for row in catalog['excluded_operations']):
    catalog['excluded_operations'].append({'operation_id': 'check_cast_files',
        'reason': 'c18 Bring in cast: reached by Claude through the journey tool of the same name (phase 4), which calls the same shared check.'})
JOURNEY = {'start_cast_intake': 'bring_in_cast', 'get_cast_intake_status': 'cast_intake_status', 'create_photo_upload': 'bring_in_cast',
           'get_photo_upload': 'bring_in_cast', 'complete_photo_upload': 'bring_in_cast', 'cancel_photo_upload': 'bring_in_cast',
           'create_photo_uploads': 'bring_in_cast', 'complete_photo_uploads': 'bring_in_cast', 'clean_cast_photo_leftovers': 'bring_in_cast'}
# The library photo fingerprints are an automatic step of the browser's check (no one presses anything); Claude's check
# runs the same shared lookup and treats those photos as new until the browser (or a later script step) has fingerprinted them.
CHECK_STEP = ['get_cast_photo_fingerprint_targets', 'set_cast_photo_fingerprints']
for operation in CHECK_STEP:
    if not any(row['operation_id'] == operation for row in catalog['excluded_operations']):
        catalog['excluded_operations'].append({'operation_id': operation,
            'reason': 'c18 upload speed: an automatic step of the browser\'s folder check (thumbnail fingerprints made in the browser), not a user action; Claude\'s check_cast_files uses the stored result.'})
for operation, tool in JOURNEY.items():
    if not any(row['operation_id'] == operation for row in catalog['excluded_operations']):
        catalog['excluded_operations'].append({'operation_id': operation,
            'reason': f'c18 Bring in cast: reached by Claude through the journey tool {tool} (phase 4), which calls the same shared operation.'})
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
for operation, tool in JOURNEY.items():
    parity['excluded_operations'][operation] = {
        'implementation': f'journey_tool_{tool}',
        'reason': f'c18: one shared central operation (packages/central/src/cast-intake.ts) used by the browser over HTTP and by Claude through the {tool} journey tool.',
        'introduced_m07': False,
        'sources': ['apps/web/lib/candidates-http.ts', 'packages/central/src/cast-intake.ts', 'packages/domain/src/cast-intake.ts'],
    }
for operation in CHECK_STEP:
    parity['excluded_operations'][operation] = {
        'implementation': 'browser_check_step',
        'reason': 'c18 upload speed: an automatic step of the browser folder check (no user action): the library photos of people already in the library get '
                  'thumbnail fingerprints once, so their photos are not sent again. Claude\'s check_cast_files uses the same stored fingerprints.',
        'introduced_m07': False,
        'sources': ['apps/web/lib/cast-intake/library-fingerprints.ts', 'apps/web/lib/candidates-http.ts', 'packages/central/src/cast-intake.ts'],
    }
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')
print('c18 contracts updated')
