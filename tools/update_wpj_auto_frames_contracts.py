"""Package J: background "Auto" frames. Source generation only; idempotent.

  request_auto_frames  POST /candidates/{candidate_id}/auto-frames  cast.read  start or read the auto-frames run per tape

When a tape is uploaded or opened, one background job per tape finds 6-12 real frames with a sharp, clear face and adds
them to the person's frames marked `auto`. Asking again never starts a second job for the same tape; readers see each
tape's status, and only the person who started a job gets its job id (to follow it in notifications). Frame gains the
read-only `auto` flag; FrameExtractionOutcome gains `auto` (requested_count is then the candidate frames looked at).

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import copy
import json
import re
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


def refs(value, found=None):
    found = set() if found is None else found
    if isinstance(value, dict):
        for k, v in value.items():
            if k == '$ref' and v.startswith('#/components/schemas/'):
                found.add(v.rsplit('/', 1)[1])
            else:
                refs(v, found)
    elif isinstance(value, list):
        for v in value:
            refs(v, found)
    return found


R = lambda name: {'$ref': f'#/components/schemas/{name}'}
obj = lambda props, required=None: {'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props) if required is None else required}
plain = lambda value: json.loads(json.dumps(value))
STATUSES = ['queued', 'running', 'waiting_for_input', 'succeeded', 'failed', 'cancelled', 'not_started', 'unavailable']

SCHEMAS = {
    'AutoFramesItem': {**obj({
        'candidate_media_id': R('Id'),
        'status': {'type': 'string', 'enum': STATUSES, 'description': 'Where the tape\'s auto-frames run stands. not_started: nobody who may start it has asked yet (starting needs cast.upload); unavailable: frame extraction is switched off.'},
        'created': {'type': 'boolean', 'description': 'True when this request started the job.'},
        'job_id': {'anyOf': [R('Id'), {'type': 'null'}], 'description': 'Only for the person who started the job; follow it with get_job. Others see the status.'},
        'progress_completed': {'type': 'integer', 'minimum': 0},
        'progress_total': {'anyOf': [{'type': 'integer', 'minimum': 0}, {'type': 'null'}]}}),
        'description': 'One tape (introduction) of the person and its background auto-frames run.'},
    'AutoFramesResult': {**obj({'candidate_id': R('Id'), 'items': {'type': 'array', 'maxItems': 5, 'items': R('AutoFramesItem')}}),
                         'description': 'The person\'s Ready tapes (at most five) and their auto-frames runs.'},
}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']
schemas.update(plain(SCHEMAS))
schemas['Frame']['properties']['auto'] = {'type': 'boolean', 'description': 'Found by the background auto-frames run: a real frame of the tape with a sharp, clear face.'}
outcome = schemas['FrameExtractionOutcome']
outcome['properties']['auto'] = {'type': 'boolean', 'const': True, 'description': 'A background auto-frames run: requested_count is the candidate frames looked at, extracted_count the frames added.'}
outcome['properties']['requested_count'].update({'minimum': 0, 'maximum': 200})
outcome['properties']['extracted_count'].update({'maximum': 12})
template = api['paths']['/candidate-media/{candidate_media_id}/frames/extract']['post']


def envelope(data):
    return obj({'request_id': {'type': 'string'}, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])


NAME = 'request_auto_frames'
ROUTE = '/candidates/{candidate_id}/auto-frames'
SUMMARY = 'Find good frames in this person\'s tapes in the background'
DESCRIPTION = ('Starts, once per tape, a background job that pulls 6-12 real frames with a sharp, clear face from each of the person\'s Ready '
               'tapes (at most five) and adds them to the frames marked auto; then answers where each tape stands. Safe to call again: a tape '
               'that has a run (queued, running, finished or failed) is never run twice. Starting needs cast.upload; with cast.read only, the '
               'status is returned. Frames are real frames of the tape, never generated. Use get_candidate_media to see them.')
operation = copy.deepcopy(template)
operation.update({'operationId': NAME, 'summary': SUMMARY, 'description': DESCRIPTION, 'tags': ['candidate-media'], 'x-capability': 'cast.read',
                  'x-mcp-exposed': True, 'x-shared-service-operation': NAME})
operation['parameters'] = [{'name': 'candidate_id', 'in': 'path', 'required': True, 'schema': R('Id')}]
operation.pop('requestBody', None)
operation['responses'] = {'200': {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(R('AutoFramesResult'))}}},
                          **{k: copy.deepcopy(v) for k, v in template['responses'].items() if not str(k).startswith('2') and str(k) not in ('409', '422')}}
api['paths'].setdefault(ROUTE, {})['post'] = plain(operation)
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))


def closure(names):
    seen, todo = set(), list(names)
    while todo:
        current = todo.pop()
        if current in seen:
            continue
        seen.add(current)
        todo.extend(refs(schemas[current]))
    return {n: converted(copy.deepcopy(schemas[n])) for n in sorted(seen)}


path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
catalog['tools'] = [t for t in catalog['tools'] if t['name'] != NAME]
props = {'candidate_id': R('Id')}
input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': list(props)})
input_schema['$defs'] = closure(refs(props))
output = envelope(R('AutoFramesResult'))
output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
catalog['tools'].append({'name': NAME, 'description': f'{SUMMARY}. {DESCRIPTION}', 'operationId': NAME, 'http': {'method': 'POST', 'path': ROUTE},
                         'capability': 'cast.read', 'inputSchema': input_schema, 'outputSchema': output_schema,
                         'annotations': {'readOnlyHint': False, 'destructiveHint': False, 'idempotentHint': True, 'openWorldHint': False}})
# Tools that carry Frame or FrameExtractionOutcome in their own $defs get the new definitions.
for name in ('Frame', 'FrameExtractionOutcome'):
    fresh = converted(copy.deepcopy(schemas[name]))
    for tool in catalog['tools']:
        for schema in (tool.get('inputSchema', {}), tool.get('outputSchema', {})):
            if name in schema.get('$defs', {}):
                schema['$defs'][name] = copy.deepcopy(fresh)
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
parity['groups'] = [g for g in parity['groups'] if g['id'] != 'auto-frames']
parity['groups'].append({'id': 'auto-frames', 'label': 'Background auto frames: 6-12 real frames with a clear, sharp face per tape, marked Auto',
                         'ui_sources': ['apps/web/components/auto-frames/useAutoFrames.ts'],
                         'operations': [{'operation': NAME, 'domain_symbol': 'requestAutoFrames', 'domain_source': 'packages/central/src/auto-frames.ts',
                                         'http_source': 'apps/web/lib/candidates-http.ts'}]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': [NAME]}))
