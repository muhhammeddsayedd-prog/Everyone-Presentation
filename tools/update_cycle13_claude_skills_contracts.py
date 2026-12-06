"""Cycle 13, MCP/API audit fixes (docs/MCP_API_AUDIT.md). Source generation only; idempotent.

Rewrites tool descriptions that disagreed with behaviour or left out what a caller needs (slot ids, lane
semantics, invite links, the since filter), corrects stale template wording on four atomic operations, and
marks invite_people as reaching outside the Studio (it produces links meant for real people).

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


DESCRIPTIONS = {
    'project_status': (
        'Where a project stands in one read: roles with their slots (slot_id, label, open, Main) and open questions from the brief, people per lane '
        '(Shortlist ⊇ Selection ⊇ Final), live client links with feedback counts, and running jobs, plus suggested next steps. Start here for any project; '
        'use the slot ids with cast_people, set_picture and organise_slides. live_links_readable false means you may not manage links, not that there are none.'),
    'contact_sheet': (
        'One labelled grid image (up to 16 numbered pictures) to compare faces, with a legend. Choose one: lane (and optionally role_id) for the people cast in '
        'a presentation (legend rows carry candidate_id, assignment_id, role_id and slot_id), candidate_ids for several people, or candidate_id for all of one '
        'person\'s photos and frames (legend rows carry what set_picture needs).'),
    'review_digest': (
        'Client feedback from live review links in one read: per person likes, dislikes, comments (newest first), availability answers and staff picks. '
        'Optionally one lane, and since (a date-time) to limit the comments listed; likes, dislikes, availability and picks are always totals. '
        'Answer with reply_to_client, using the comment\'s series_id.'),
    'start_presentation': (
        'Start a presentation: creates the project (or continues project_id) and its workspace, and with brief_text reads the brief into roles. '
        'Paste the brief\'s text (read the attached file first). Then wait_for_job, then project_status. For a project that already has roles, '
        'change them with adjust_roles; send brief_text again only for a new breakdown.'),
    'adjust_roles': (
        'Change roles in one batch: add, update (name, requirements, cast filters, note), resolve open questions, set headcount, archive. '
        'Removing a role or slots (any headcount below the role\'s current slots) first answers needs_confirmation with who would be removed and a '
        'confirm_token; ask the person, then send the same changes with confirm_token and the same idempotency_key.'),
    'cast_people': (
        'Place people in roles and lanes in one batch (Shortlist ⊇ Selection ⊇ Final). Each move puts a person in a role or, better, a slot (slot ids are in '
        'project_status) with a lane and a position: shortlist keeps them on the Shortlist only (it unpicks them from Selection and Final), selection picks '
        'them, final picks them as Main or Backup (Option is refused). Main replaces the slot\'s Main, who becomes Backup; Backup or Option for the current '
        'Main clears the Main first. remove: true with assignment_id takes a casting choice out (ask first). Answers the new lane counts.'),
    'invite_people': (
        'Invite up to 20 email addresses to a project as viewer, editor or manager, with access for access_days or access_never_expires. '
        'Addresses at the Everyone domain join as Team, others as Guests. The app sends no email: each result carries a single-use invite_url '
        '(valid 14 days and shown only this once) to give to that person.'),
    'share_with_client': (
        'Live client links for a lane: create one (default 30 days, up to 180, or never_expires only after the person confirms) and get its URL to send; '
        'or hold (freeze what the client sees), release, rotate (new address, the old one stops) or revoke a link. The URL is returned only at create and '
        'rotate. Clients like, dislike, comment and answer availability per person; read it with review_digest.'),
    'export': (
        'Download a lane at any time as PDF, PowerPoint or Keynote (lane defaults to selection, format to pdf). Measures and renders when needed, reuses '
        'what is already rendered, and answers a download link to give the person (it opens only for people signed in to Studio who may see the project; '
        'for a client use share_with_client). If it says pending, wait_for_job, then call export again with the same arguments and key.'),
    'bring_in_file': (
        'Import a file someone shared by link: a breakdown (PDF, Word, text; then read into roles), a client or agency logo, a tape (scanned into a person, '
        'up to 100 MB), or a supporting file for a person. Files attached in this chat cannot be sent here: ask for a Google Drive or Dropbox link set to '
        '"anyone with the link", or leave out link to get the Studio page where the person uploads it themselves.'),
}

TEXT_FIXES = {
    'update_role': ('set its template 1.4.0 presentation note', 'set its presentation note (printed on the role\'s slides)'),
    'update_slot': ('set its template 1.4.0 presentation note', 'set its presentation note (printed on its slide)'),
    'update_presentation_series': ('set its template 1.4.0 cover note', 'set its cover note'),
    'request_portrait_framing': ('so template 1.4.3 frames them all', 'so the slides frame them all'),
}

ANNOTATIONS = {'invite_people': {'openWorldHint': True}}

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
found = set()
for route in api['paths'].values():
    for op in route.values():
        if not isinstance(op, dict):
            continue
        name = op.get('operationId')
        if name in DESCRIPTIONS:
            op['description'] = DESCRIPTIONS[name]; found.add(name)
        if name in TEXT_FIXES:
            old, new = TEXT_FIXES[name]
            for field in ('summary', 'description'):
                if isinstance(op.get(field), str):
                    op[field] = op[field].replace(old, new)
            found.add(name)
missing = (set(DESCRIPTIONS) | set(TEXT_FIXES)) - found
assert not missing, f'operations not found in openapi: {sorted(missing)}'
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))

path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
changed = []
for tool in catalog['tools']:
    name = tool['name']
    before = json.dumps(tool, sort_keys=True)
    if name in DESCRIPTIONS:
        tool['description'] = DESCRIPTIONS[name]
    if name in TEXT_FIXES:
        old, new = TEXT_FIXES[name]
        tool['description'] = tool['description'].replace(old, new)
    if name in ANNOTATIONS:
        tool['annotations'].update(ANNOTATIONS[name])
    if json.dumps(tool, sort_keys=True) != before:
        changed.append(name)
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'tools': len(catalog['tools']), 'changed': sorted(changed)}))
