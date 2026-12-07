"""Package D (casting model, m69d). Source generation only; idempotent (a second run leaves the files byte-identical).

- Lanes read Selection -> Shortlist -> Final (owner decision 2026-12-07). Stored ids are unchanged (output_type
  'shortlist' = everyone, 'selection' = picked) so old links and scripts keep their meaning; every `lane` input also
  takes the neutral ids pool (everyone, the Selection lane), picked (the Shortlist lane) and final.
- Assignments gain final_included (in Final; implies shortlist_included). Main/Backup are set only in Final, any number
  of Mains per slot, nobody is moved to Backup automatically.
- Adding a person to a slide they are already on answers ALREADY_ON_SLIDE.

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py
"""
import json
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
CRLF = bytes([13, 10])
LF = bytes([10])
STORED_LANES = ['shortlist', 'selection', 'final']
LANE_ENUM = ['pool', 'picked', 'final', 'shortlist', 'selection']
LANE_NOTE = ('Lane: pool = everyone cast (the Selection lane), picked = the Shortlist lane, final = Final. '
             'The older ids still work with their old meaning: shortlist = everyone (pool), selection = picked.')
PICKED = ('Picked: in the Shortlist lane (historical column name). Every active assignment is in the Selection lane; '
          'Final holds final_included assignments.')
FINAL = ('In the Final lane (m69d). Implies shortlist_included. Main/Backup are shown and set only in Final, and a slot '
         'may have any number of Mains. Entering Final keeps a remembered Main/Backup, else Main when the slot has none, else Backup.')

TEXT = [
    ('List active assignments; Selection is all of these', 'List active assignments of one lane (output_type shortlist = everyone, the Selection lane; selection = picked, the Shortlist lane; final = Final)'),
    ('Assign candidate to slot as Option, optionally explicitly Shortlisted', 'Assign candidate to slot as Option (Selection lane), optionally picked for the Shortlist. A person already on this slide answers ALREADY_ON_SLIDE (409)'),
    ('Edit Option/Backup, explicit Shortlist and slide wording', 'Edit picked (Shortlist), Final, Main/Backup (only in Final) and slide wording'),
    ('Atomically set or clear the one Main in a slot', 'Make a person in Final a Main (other Mains stay), or turn every Main of the slot into a Backup'),
    ('Selection includes every active Option/Main/Backup assignment; Shortlist is explicit. Open slots have no Selection assignment,',
     'The Selection lane holds every active assignment; the Shortlist lane is the picked ones and Final the final_included ones. Open slots have no assignment,'),
    ('all occurrences of a role share its slots, Main/Option/Backup and shortlist.', 'all occurrences of a role share its slots, lanes and Main/Backup.'),
    ('Every occurrence of one role shares its slots, Main/Option/Backup and shortlist.', 'Every occurrence of one role shares its slots, lanes and Main/Backup.'),
    ('with their Shortlist/Selection/Final sizes', 'with their Selection/Shortlist/Final sizes'),
    ('Copies are shared by the Shortlist, Selection and Final lanes;', 'Copies are shared by the Selection, Shortlist and Final lanes;'),
    ('in the Shortlist, Selection and Final lanes alike;', 'in the Selection, Shortlist and Final lanes alike;'),
    ('(slot_id, label, open, Main)', '(slot_id, label, open, Mains)'),
    ('people per lane (Shortlist ⊇ Selection ⊇ Final)', 'people per lane (Selection ⊇ Shortlist ⊇ Final; counts keyed pool, picked, final)'),
    ('With role_id or slot_id they are also placed there (on the Shortlist) in the same step.', 'With role_id or slot_id they are also placed there (in the Selection lane) in the same step.'),
    ("Place people in roles and lanes in one batch (Shortlist ⊇ Selection ⊇ Final). Each move puts a person in a role or, better, a slot (slot ids are in project_status) with a lane and a position: shortlist keeps them on the Shortlist only (it unpicks them from Selection and Final), selection picks them, final picks them as Main or Backup (Option is refused). Main replaces the slot's Main, who becomes Backup.",
     "Place people in roles and lanes in one batch (Selection ⊇ Shortlist ⊇ Final). Each move puts a person in a role or, better, a slot (slot ids are in project_status) with a lane and a position: pool keeps them in the Selection lane only (it takes them out of the Shortlist and Final), picked puts them on the Shortlist, final puts them in Final as Main or Backup (Option is refused; with no position they become Main when the slot has none, else Backup). A slot may have several Mains; nobody is moved to Backup. A person is on a slide once: someone already on that slide is reported, the rest are still placed."),
    ('(lane defaults to selection, format to pdf)', '(lane defaults to picked, the Shortlist; format to pdf)'),
    ('One Main per slot (a new Main moves the previous one to Backup), one casting choice per person per slot.',
     'Any number of Mains per slot (nobody is moved to Backup); Main/Backup put a person in Final. One casting choice per person per slot.'),
    ('each with position (main, backup, option), lane (shortlist, selection, final), order and notes.',
     'each with position (main, backup, option; main and backup put the person in Final), lane (pool = Selection, picked = Shortlist, final), order and notes.'),
    ('Picked for the Selection lane (historical name). Shortlist holds every active assignment; Final holds picked Main and Backup assignments.', PICKED),
    ('Picked Main and Backup assignments (Final lane). Null when the database predates the lanes migration (m39).',
     'final_included assignments (Final lane, m69d). Null when the database predates the lanes migration (m39).'),
    ('At most one main per slot; a new Main moves the previous Main to Backup. Leave out to keep it (new people start as option, or backup in Final).',
     'main or backup puts the person in Final (any number of Mains; nobody is moved to Backup). Leave out to keep it (new people start as option; entering Final they become Main when the slot has none, else Backup).'),
    ('shortlist only, selection (picked) or final (picked as Main or Backup). Leave out to keep it (new people start on the Shortlist).',
     'pool (the Selection lane only), picked (the Shortlist) or final (Main or Backup). Leave out to keep it (new people start in the Selection lane).'),
    ('then a slot without a Main when a Main is asked,', 'then a slot without a Main when a Main is asked,'),
]


def write_source(path, value):
    previous = path.read_bytes()
    ending = CRLF if CRLF in previous else LF
    path.write_bytes(value.encode('utf-8').replace(CRLF, LF).replace(LF, ending))


def text(value):
    for old, new in TEXT:
        value = value.replace(old, new)
    return value


def lane_schema(schema):
    """A `lane` input: neutral ids first, old ids still accepted."""
    if isinstance(schema, dict) and schema.get('enum') == STORED_LANES:
        schema['enum'] = list(LANE_ENUM)
        if 'description' in schema and LANE_NOTE not in schema['description']:
            schema['description'] = schema['description'] + ' ' + LANE_NOTE
        elif 'description' not in schema:
            schema['description'] = LANE_NOTE


def assignment(props, required):
    """Assignment DTOs gain final_included right after shortlist_included."""
    if 'final_included' in props:
        return
    items = list(props.items())
    at = [k for k, _ in items].index('shortlist_included') + 1
    items.insert(at, ('final_included', {'description': FINAL, 'type': 'boolean'}))
    props.clear(); props.update(items)
    if required is not None and 'shortlist_included' in required and 'final_included' not in required:
        required.insert(required.index('shortlist_included') + 1, 'final_included')


def walk(value, key=None):
    if isinstance(value, dict):
        props = value.get('properties')
        if isinstance(props, dict):
            if 'lane' in props:
                lane_schema(props['lane'])
            names = set(props)
            if {'shortlist_included', 'position', 'archived', 'slot_id'} <= names:
                assignment(props, value.get('required'))
            elif {'row_version', 'position', 'shortlist_included', 'presentation_notes'} <= names and 'archived' not in names:
                # AssignmentPatch: Main allowed (only in Final), plus final_included.
                props['position'] = {'type': 'string', 'enum': ['option', 'main', 'backup'],
                                     'description': 'Main and Backup are set only in Final (FINAL_REQUIRED otherwise); any number of Mains per slot.'}
                assignment(props, None)
            if 'replacement_behavior' in props and {'assignment_id', 'expected_slot_row_version'} <= names:
                props['replacement_behavior'] = {'type': 'string', 'enum': ['move_previous_to_backup', 'keep_other_mains'],
                                                 'description': 'Historical name: since m69d nobody is moved to Backup and other Mains stay. Either value works.'}
        if value.get('name') == 'lane' and isinstance(value.get('schema'), dict):
            lane_schema(value['schema'])
        for k, v in list(value.items()):
            if isinstance(v, str):
                value[k] = text(v)
            else:
                walk(v, k)
    elif isinstance(value, list):
        for i, v in enumerate(value):
            if isinstance(v, str):
                value[i] = text(v)
            else:
                walk(v)


path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
walk(api)
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))

path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
walk(catalog)
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tools': len(catalog['tools'])}))
