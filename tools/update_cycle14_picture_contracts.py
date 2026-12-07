"""Cycle 14 picture tools (crop and zoom), contract side. Source generation only; idempotent (safe to rerun).

  set_picture   crop is 'auto' | 'head_to_chest' | {focal_x 0-1, focal_y 0-1, zoom 1-4}, explained in plain words; a crop
                alone reframes the picture already chosen.
  view_person   picture carries crop (focal + zoom as the slide draws it) and framing (manual/auto/pending/no_face/...).
  contact_sheet tiles are drawn with the slide crop.
  parity        set_picture's shared operation now lives in apps/web/lib/journey/picture.ts.

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py
  python tools/check_m07_parity.py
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


def copy(value):
    return json.loads(json.dumps(value))


CROP = {
    'description': ("How the picture is framed in its portrait frame. 'auto' (default): framed automatically from the detected face "
                    "(head and shoulders). 'head_to_chest': computed now from this picture's detected face, showing head to chest "
                    "(if the face is not detected yet the result says so; then use a manual crop). Or a manual crop "
                    "{focal_x, focal_y, zoom}: zoom 1 = the whole picture fits the frame (as much as the frame's shape allows), "
                    "2 = twice as close, up to 4; focal_x/focal_y (0-1) choose which part is shown, like CSS object-position: "
                    "0 = left/top edge, 0.5 = centre, 1 = right/bottom edge. Example: {focal_x: 0.5, focal_y: 0.25, zoom: 1.8} "
                    "is a closer crop centred left-right and high on the picture. The same crop is drawn by the slide editor, "
                    "the PDF and PowerPoint. Send crop without a picture to reframe the picture already chosen."),
    'anyOf': [
        {'type': 'string', 'enum': ['auto', 'head_to_chest']},
        {'type': 'object', 'additionalProperties': False, 'required': ['focal_x', 'focal_y'], 'properties': {
            'focal_x': {'type': 'number', 'minimum': 0, 'maximum': 1, 'description': 'Which part is shown left to right: 0 = left edge, 0.5 = centre, 1 = right edge.'},
            'focal_y': {'type': 'number', 'minimum': 0, 'maximum': 1, 'description': 'Which part is shown top to bottom: 0 = top edge, 0.5 = centre, 1 = bottom edge.'},
            'zoom': {'type': 'number', 'minimum': 1, 'maximum': 4, 'description': '1 = the whole picture fits the frame (default); 2 = twice as close, centred on the focal point; up to 4.'},
        }},
    ],
}
SET_PICTURE_DESCRIPTION = ("Choose a person's picture in this presentation and/or how it is framed: a photo (photo_id), a frame "
                           "(frame_asset_id) or a moment in a tape (candidate_media_id + timestamp_ms, extracted first), with optional "
                           "crop. Send only candidate_id + crop to zoom or reframe the picture already chosen. crop 'head_to_chest' "
                           "uses the detected face; view_person shows the current crop and where it comes from. Look at the options "
                           "with contact_sheet candidate_id first.")
VIEW_PERSON_DESCRIPTION = ("One person's facts, profile values (with their source), tapes, photos and frames, and their current picture "
                           "as an image you can look at. Give workspace_id to use the picture chosen for that presentation; then "
                           "picture.crop is the framing the slide draws ({focal_x, focal_y, zoom}) and picture.framing says where it "
                           "comes from: manual (a chosen crop), auto (from the detected face), pending (face detection not finished), "
                           "no_face, not_chosen or unknown.")
CONTACT_SHEET_DESCRIPTION_TAIL = ' Pictures chosen for a presentation are drawn with the same crop and zoom as the slides.'
PICTURE_OUTPUT = {
    'anyOf': [{'type': 'object', 'properties': {
        'kind': {'type': 'string', 'enum': ['photo', 'frame']},
        'asset_id': {'type': 'string'},
        'crop': {'anyOf': [{'type': 'object', 'properties': {'focal_x': {'type': 'number'}, 'focal_y': {'type': 'number'}, 'zoom': {'type': 'number'}}},
                           {'type': 'null'}],
                 'description': 'The framing the slide draws: focal point (0-1) and zoom (1 = whole picture fits, up to 4). Null when no picture is chosen or framing is unknown.'},
        'framing': {'type': 'string', 'enum': ['manual', 'auto', 'pending', 'no_face', 'not_chosen', 'unknown']},
        'framing_note': {'type': 'string'}}}, {'type': 'null'}],
    'description': 'The picture shown. With workspace_id and a chosen picture, crop and framing say how the slide frames it.',
}

changed = []

# ---- OpenAPI -------------------------------------------------------------------------------------------------------
openapi = ROOT / 'contracts/openapi.yaml'
text = read_source(openapi)


def schema_block(text, name):
    start = text.index(f'\n    {name}:\n')
    match = re.compile(r'\n    \S').search(text, start + 1 + len(name) + 6)
    return start, match.start()


def put_schema(text, name, edit):
    start, end = schema_block(text, name)
    loaded = yaml.safe_load(text[start:end])[name]
    edit(loaded)
    dumped = yaml.safe_dump({name: loaded}, sort_keys=False, allow_unicode=True, width=140)
    return text[:start] + '\n' + '\n'.join('    ' + line for line in dumped.rstrip('\n').split('\n')) + text[end:]


def set_crop(schema):
    schema['properties']['crop'] = copy(CROP)


def set_picture_out(schema):
    schema['properties']['picture'] = copy(PICTURE_OUTPUT)


text = put_schema(text, 'SetPictureInput', set_crop)
text = put_schema(text, 'ViewPersonResult', set_picture_out)


def set_operation_description(text, operation_id, description=None, tail=None):
    """Replace the operation-level `description:` (6-space indent, possibly folded) of one operation."""
    lines = text.split('\n')
    at = lines.index(f'      operationId: {operation_id}')
    # The operation ends at the next line indented 4 spaces or less.
    end = next(i for i in range(at + 1, len(lines)) if lines[i] and not lines[i].startswith('     '))
    begin = at - 1
    found = None
    for i in range(begin, end):
        if lines[i].startswith('      description:'):
            found = i
    assert found is not None, operation_id
    stop = found + 1
    while stop < end and lines[stop].startswith('        ') and not lines[stop].lstrip().startswith('- '):
        stop += 1
    current = yaml.safe_load('\n'.join(lines[found:stop]).strip())['description']
    value = description if description is not None else (current if current.endswith(tail) else current + tail)
    dumped = yaml.safe_dump({'description': value}, sort_keys=False, allow_unicode=True, width=140).rstrip('\n').split('\n')
    lines[found:stop] = ['      ' + line for line in dumped]
    return '\n'.join(lines), value


text, _ = set_operation_description(text, 'set_picture', SET_PICTURE_DESCRIPTION)
text, _ = set_operation_description(text, 'view_person', VIEW_PERSON_DESCRIPTION)
text, contact_description = set_operation_description(text, 'contact_sheet', tail=CONTACT_SHEET_DESCRIPTION_TAIL)
write_source(openapi, text)
changed += ['openapi SetPictureInput.crop', 'openapi ViewPersonResult.picture', 'openapi descriptions']

# ---- MCP catalog ---------------------------------------------------------------------------------------------------
path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(read_source(path))
for tool in catalog['tools']:
    if tool['name'] == 'set_picture':
        tool['description'] = SET_PICTURE_DESCRIPTION
        tool['inputSchema']['$defs']['SetPictureInput']['properties']['crop'] = copy(CROP)
        changed.append('catalog set_picture')
    if tool['name'] == 'view_person':
        tool['description'] = VIEW_PERSON_DESCRIPTION
        result = tool.get('outputSchema', {}).get('$defs', {}).get('ViewPersonResult')
        if result:
            result['properties']['picture'] = copy(PICTURE_OUTPUT)
        changed.append('catalog view_person')
    if tool['name'] == 'contact_sheet':
        tool['description'] = contact_description
        changed.append('catalog contact_sheet')
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

# ---- Operation parity: the shared operation moved (writes-casting.ts still re-exports it) ---------------------------
parity_path = ROOT / 'contracts/operation-parity.json'
parity_text = read_source(parity_path)
old = '"operation": "set_picture",\n          "domain_symbol": "setPicture",\n          "domain_source": "apps/web/lib/journey/writes-casting.ts"'
new = '"operation": "set_picture",\n          "domain_symbol": "setPicture",\n          "domain_source": "apps/web/lib/journey/picture.ts"'
if old in parity_text:
    write_source(parity_path, parity_text.replace(old, new))
    changed.append('parity set_picture source')
print(json.dumps({'changed': changed}))
