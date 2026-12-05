"""Cycle 12: live review links and feedback on people (m42-m44). Source generation only; idempotent.

Staff (MCP-exposed, acting user only):
  list_person_feedback  GET   /presentation-series/{series_id}/person-feedback   review link scope   guest feedback per person, across snapshots
  create_person_comment POST  /presentation-series/{series_id}/person-comments   workspaces.write    internal note, message to guests, or reply to any comment
  set_staff_pick        PUT   /presentation-series/{series_id}/staff-picks       workspaces.write    the team's private Like/Dislike
  answer_availability   PUT   /presentation-series/{series_id}/availability      workspaces.write    Available / Not available / Checking (+ note)
  hold_review_link      POST  /review-links/{review_link_id}/hold                review_links.manage freeze a link on the current moment, or release it
Guest (review gateway, not MCP): reopen, reviewer, live, people-feedback, reaction, comments, availability, person-comments.
Link schemas gain Never (confirmed), feedback visibility and hold; guest slides carry person keys instead of internal ids.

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
nullable = lambda schema: {'anyOf': [schema, {'type': 'null'}]}
STAMP = R('DateTime')
COUNT = {'type': 'integer', 'minimum': 0}
KEY = {'type': 'string', 'pattern': '^[A-Za-z0-9_-]{32}$', 'description': 'Opaque person key for this link (HMAC of link and assignment); never an internal id.'}
REACTION = {'type': 'string', 'enum': ['like', 'dislike']}
STATUS = {'type': 'string', 'enum': ['requested', 'available', 'not_available', 'checking']}
VISIBILITY = {'type': 'string', 'enum': ['private', 'shared'], 'description': 'Private: guests see only feedback from their own link (plus the team\'s replies). Shared: every link of the lane.'}
CURSOR = {'type': 'string', 'pattern': '^[0-9]{13}\\|[a-f0-9-]{36}$'}
plain = lambda value: json.loads(json.dumps(value))

path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
schemas = api['components']['schemas']

# Link settings: Never (confirmed), feedback visibility, hold.
link = schemas['ReviewLink']
link['properties'].update({'expires_at': {**nullable(STAMP), 'description': 'Null when the link never expires.'}, 'never_expires': {'type': 'boolean'},
                           'feedback_visibility': VISIBILITY, 'held': {'type': 'boolean', 'description': 'Held links show one frozen snapshot instead of the live lane.'},
                           'held_snapshot_id': nullable(R('Id'))})
link['required'] = list(dict.fromkeys(link['required'] + ['never_expires', 'feedback_visibility', 'held', 'held_snapshot_id']))
for name in ('ReviewLinkCreate', 'ReviewLinkPatch'):
    schemas[name]['properties'].update({
        'expires_at': {**nullable(STAMP), 'description': 'At most 180 days ahead (default 30 on create). Null = never expires and needs confirm_never: true.'},
        'confirm_never': {'type': 'boolean', 'const': True, 'description': 'Required with expires_at: null.'},
        'feedback_visibility': VISIBILITY})
schemas['GuestAccess']['properties']['feedback_visibility'] = VISIBILITY

# Guest slides: no internal ids, a person key on people.
guest_slide = copy.deepcopy(schemas['VersionSlide'])
for key in ('assignment_id', 'candidate_id'):
    guest_slide['properties'].pop(key, None)
    if key in guest_slide.get('required', []):
        guest_slide['required'].remove(key)
guest_slide['properties']['person_key'] = nullable(KEY)
guest_slide['required'] = list(dict.fromkeys(guest_slide.get('required', []) + ['person_key']))
guest_slide['description'] = 'A shared slide: candidate slides carry a person key for this link instead of internal assignment/candidate ids.'
schemas['GuestVersionSlide'] = guest_slide
version = schemas['ExternalPresentationVersion']
version['properties']['slides'] = {'type': 'array', 'items': R('GuestVersionSlide')}
version['properties']['version_no'] = {**nullable({'type': 'integer', 'minimum': 1}), 'description': 'Null for a live snapshot.'}
version['properties']['live'] = {'type': 'boolean', 'description': 'True when this is the live lane (no version number).'}
version['required'] = list(dict.fromkeys(version['required'] + ['live']))

SCHEMAS = {
    'Availability': obj({'status': STATUS, 'note': R('NullableText'), 'requested_at': STAMP, 'answered_at': nullable(STAMP), 'row_version': {'type': 'integer', 'minimum': 1}}),
    'GuestPerson': {**obj({'person_key': KEY, 'my_reaction': nullable(REACTION), 'likes': COUNT, 'dislikes': COUNT, 'comment_count': COUNT, 'availability': nullable(R('Availability'))}),
                    'description': "What this guest sees about one person: their own reaction, the Like/Dislike counts and comments visible to the link, and the team's availability answer."},
    'PersonComment': obj({'id': R('Id'), 'person_key': KEY, 'snapshot_id': R('Id'), 'parent_comment_id': nullable(R('Id')), 'author_display_name': {'type': 'string'},
                          'company': R('NullableText'), 'from_team': {'type': 'boolean'}, 'own': {'type': 'boolean'}, 'body': {'type': 'string'},
                          'row_version': {'type': 'integer', 'minimum': 1}, 'created_at': STAMP, 'updated_at': STAMP}),
    'PersonFeedbackPage': obj({'snapshot_id': R('Id'), 'comments': {'type': 'array', 'items': R('PersonComment')}, 'people': {'type': 'array', 'items': R('GuestPerson')},
                               'page': obj({'next_cursor': nullable({'type': 'string'})})}),
    'LivePresentation': {'allOf': [R('ExternalPresentationVersion'), {'type': 'object', 'properties': {
        'snapshot_id': R('Id'), 'held': {'type': 'boolean'}, 'updated_at': STAMP, 'feedback_visibility': VISIBILITY, 'people': {'type': 'array', 'items': R('GuestPerson')}},
        'required': ['snapshot_id', 'held', 'updated_at', 'feedback_visibility', 'people']}],
        'description': "The lane as it is now (or the held snapshot) with what the guest sees about each person. Captured without Generate."},
    'StaffAvailability': {'allOf': [R('Availability'), {'type': 'object', 'properties': {'request_count': {'type': 'integer', 'minimum': 1}, 'answered_by': R('NullableText')},
                                                          'required': ['request_count', 'answered_by']}]},
    'StaffPerson': obj({'assignment_id': R('Id'), 'likes': COUNT, 'dislikes': COUNT, 'old_maybe': COUNT,
                        'reactions': {'type': 'array', 'items': obj({'name': {'type': 'string'}, 'value': {'type': 'string', 'enum': ['like', 'dislike', 'maybe']}, 'link_label': R('NullableText'), 'updated_at': STAMP})},
                        'comment_count': COUNT, 'unresolved_count': COUNT, 'my_pick': nullable(REACTION),
                        'picks': {'type': 'array', 'items': obj({'name': {'type': 'string'}, 'value': REACTION})}, 'availability': nullable(R('StaffAvailability'))}),
    'StaffPersonComment': obj({'id': R('Id'), 'assignment_id': R('Id'), 'snapshot_id': R('Id'), 'snapshot_kind': nullable({'type': 'string', 'enum': ['live', 'rendered']}),
                               'version_no': nullable({'type': 'integer', 'minimum': 1}), 'from_earlier_snapshot': {'type': 'boolean'}, 'parent_comment_id': nullable(R('Id')),
                               'author_display_name': {'type': 'string'}, 'company': R('NullableText'), 'from_team': {'type': 'boolean'}, 'own': {'type': 'boolean'},
                               'visibility': {'type': 'string', 'enum': ['internal', 'external']}, 'link_id': nullable(R('Id')), 'link_label': R('NullableText'), 'body': {'type': 'string'},
                               'resolved': {'type': 'boolean'}, 'row_version': {'type': 'integer', 'minimum': 1}, 'created_at': STAMP, 'updated_at': STAMP},
                              ['id', 'assignment_id', 'snapshot_id', 'parent_comment_id', 'author_display_name', 'from_team', 'own', 'visibility', 'link_id', 'body', 'resolved', 'row_version', 'created_at', 'updated_at']),
    'StaffPersonFeedback': obj({'series_id': R('Id'), 'latest_snapshot_id': nullable(R('Id')), 'comments': {'type': 'array', 'items': R('StaffPersonComment')},
                                'people': {'type': 'array', 'items': R('StaffPerson')}, 'page': obj({'next_cursor': nullable({'type': 'string'})})}),
    'StaffPersonCommentCreate': {**obj({'assignment_id': R('Id'), 'body': {'type': 'string', 'minLength': 1, 'maxLength': 2000},
                                        'visibility': {'type': 'string', 'enum': ['internal', 'external'], 'default': 'internal'}, 'parent_comment_id': nullable(R('Id'))},
                                       ['assignment_id', 'body']),
                                 'description': 'A new note (internal by default) or a message to guests, or a reply to any comment (the reply keeps its visibility). Signed with your name.'},
    'StaffPickSet': obj({'assignment_id': R('Id'), 'value': nullable(REACTION)}),
    'AvailabilityAnswer': obj({'assignment_id': R('Id'), 'status': {'type': 'string', 'enum': ['available', 'not_available', 'checking']},
                               'note': {**R('NullableText'), 'description': 'Optional note guests see (max 1000).'}, 'row_version': {'type': 'integer', 'minimum': 1}}, ['assignment_id', 'status']),
    'AvailabilityAnswered': obj({'assignment_id': R('Id'), 'availability': R('StaffAvailability')}),
    'ReviewLinkHold': {**obj({'held': {'type': 'boolean'}, 'row_version': R('RowVersion')}), 'description': 'Hold freezes what guests see on the current moment; release shows the live lane again.'},
    'PackageRequest': {**obj({'format': {'type': 'string', 'enum': ['pdf', 'pptx', 'keynote'], 'description': 'keynote = a .pptx tuned for Keynote.'}}),
                       'description': 'Package the lane as it is now in one format.'},
    'PackageStatus': {**obj({'state': {'type': 'string', 'enum': ['measuring', 'rendering', 'ready', 'blocked', 'failed']}, 'format': {'type': 'string', 'enum': ['pdf', 'pptx', 'keynote']},
                             'series_id': R('Id'), 'version_id': nullable(R('Id')), 'version_no': nullable({'type': 'integer', 'minimum': 1}), 'job_id': nullable(R('Id')),
                             'download': nullable(obj({'content_url': {'type': 'string'}, 'filename': {'type': 'string'}, 'download_url': {'type': 'string'}, 'expires_at': STAMP}, ['content_url', 'filename'])),
                             'blocking': {'type': 'array', 'items': obj({'code': {'type': 'string'}, 'message': {'type': 'string'}, 'entity_id': nullable(R('Id'))})}}),
                      'description': 'measuring/rendering: wait for job_id (get_job), then call again. ready: download.content_url (signed-in session) or, for PDF, download_url (a 90 s direct link). '
                                     'blocked: fix the listed slides first. The same draft is never rendered twice.'},
    'GuestReaction': obj({'value': nullable(REACTION)}),
    'PersonCommentCreate': obj({'body': {'type': 'string', 'minLength': 1, 'maxLength': 2000}, 'parent_comment_id': nullable(R('Id'))}, ['body']),
    'PersonCommentPatch': obj({'body': {'type': 'string', 'minLength': 1, 'maxLength': 2000}, 'row_version': {'type': 'integer', 'minimum': 1}}),
    'AvailabilityResult': obj({'person_key': KEY, 'availability': R('Availability')}),
}
schemas.update(plain(SCHEMAS))

template = api['paths']['/review-links/{review_link_id}/revoke']['post']
query_template = api['paths']['/versions/{version_id}/feedback']['get']
guest_template = api['paths']['/review/presentation']['get']


def envelope(data):
    return obj({'request_id': {'type': 'string'}, 'data': data, 'warnings': {'type': 'array', 'items': R('Warning')}}, ['request_id', 'data'])


def errors(source):
    return {k: copy.deepcopy(v) for k, v in source['responses'].items() if not str(k).startswith('2')}


def operation(name, method, params, summary, description, data, body, capability, query=(), keyed=False, exposed=True, code='200', base=None):
    item = copy.deepcopy(base or template)
    item.update({'operationId': name, 'summary': summary, 'description': description, 'tags': ['review'] if not exposed else ['feedback']})
    if exposed:
        item.update({'x-capability': capability, 'x-mcp-exposed': True, 'x-shared-service-operation': name})
    else:
        for key in ('x-capability', 'x-shared-service-operation'):
            item.pop(key, None)
        item['x-mcp-exposed'] = False
    item['parameters'] = [{'name': p, 'in': 'path', 'required': True, 'schema': KEY if p == 'person_key' else R('Id')} for p in params] \
        + [{'name': q, 'in': 'query', 'required': False, 'schema': s} for q, s in query] + ([{'$ref': '#/components/parameters/IdempotencyKey'}] if keyed else [])
    if body is None:
        item.pop('requestBody', None)
    else:
        item['requestBody'] = {'required': True, 'content': {'application/json': {'schema': body}}}
    item['responses'] = {code: {'description': 'Successful operation', 'content': {'application/json': {'schema': envelope(data)}}}, **errors(base or template)}
    return plain(item)


STAFF = [
    ('list_person_feedback', 'GET', '/presentation-series/{series_id}/person-feedback', ['series_id'], 'workspaces.read', 'List guest feedback on people',
     "Everything said about each person on this lane's review links, across snapshots: comments (internal notes included, with link, snapshot and "
     "'from an earlier version'), Like/Dislike counts and who reacted, old Maybe votes, the team's private picks and the availability answer.",
     R('StaffPersonFeedback'), None, [('assignment_id', R('Id')), ('cursor', CURSOR), ('limit', {'type': 'integer', 'minimum': 1, 'maximum': 200, 'default': 100})], False, '200'),
    ('create_person_comment', 'POST', '/presentation-series/{series_id}/person-comments', ['series_id'], 'workspaces.write', 'Comment on a person or reply',
     'Adds an internal note (default) or a message guests can read about one person, or replies to a specific comment (the reply keeps its '
     "visibility and reaches the link the comment came from). Signed with the acting user's name.", R('StaffPersonComment'), R('StaffPersonCommentCreate'), (), True, '201'),
    ('set_staff_pick', 'PUT', '/presentation-series/{series_id}/staff-picks', ['series_id'], 'workspaces.write', "Set the team's private pick",
     "The acting user's Like/Dislike on a person (null clears it). Picks are internal: guests never see them.", R('StaffPickSet'), R('StaffPickSet'), (), False, '200'),
    ('answer_availability', 'PUT', '/presentation-series/{series_id}/availability', ['series_id'], 'workspaces.write', 'Answer an availability question',
     'Sets Available, Not available or Checking (with an optional note) for a person; guests of every link on the lane see it on that person.',
     R('AvailabilityAnswered'), R('AvailabilityAnswer'), (), False, '200'),
    ('package_presentation', 'POST', '/presentation-series/{series_id}/packages', ['series_id'], 'presentations.generate', 'Download the presentation',
     'Packages the lane as it is now as PDF, PowerPoint or Keynote (download anytime; there is no separate Generate step). Measures the layout when '
     'needed and reuses a version that already captured exactly this draft. Repeat after each returned job finishes until state is ready.',
     R('PackageStatus'), R('PackageRequest'), (), True, '200'),
    ('hold_review_link', 'POST', '/review-links/{review_link_id}/hold', ['review_link_id'], 'review_links.manage', 'Hold or release a review link',
     'Hold captures the lane now and keeps guests on that snapshot while you keep editing; release shows the live lane again.', R('ReviewLink'), R('ReviewLinkHold'), (), False, '200'),
]
for name, method, route, params, capability, summary, description, data, body, query, keyed, code in STAFF:
    api['paths'].setdefault(route, {})[method.lower()] = operation(name, method, params, summary, description, data, body, capability, query, keyed, True, code,
                                                                   query_template if method == 'GET' else template)

GUEST = [
    ('guest_reopen', 'POST', '/review/reopen', [], 'Reopen an ended guest session', 'Browser only: reopens the same link from the HttpOnly reopen cookie of the ended session (X-Review-Context).', R('GuestAccess'), None, (), False),
    ('guest_claim_reviewer', 'POST', '/review/reviewer', [], 'Remember this reviewer', 'Binds the browser\'s reviewer key (X-Review-Reviewer) to the session so reactions, comments and the name carry across reopened sessions.', R('GuestAccess'), None, (), False),
    ('guest_get_live_presentation', 'GET', '/review/live', [], 'Open the live presentation', 'The lane as it is now (or the held snapshot), with person keys and what the guest sees about each person; null while nothing can be shown yet.', nullable(R('LivePresentation')), None, (), False),
    ('guest_list_person_feedback', 'GET', '/review/snapshots/{snapshot_id}/people-feedback', ['snapshot_id'], 'Guest feedback on people', 'Comments visible to this link on the people of the snapshot, oldest first, with each person\'s counts.', R('PersonFeedbackPage'), None, [('cursor', CURSOR), ('limit', {'type': 'integer', 'minimum': 1, 'maximum': 200})], False),
    ('guest_react', 'PUT', '/review/snapshots/{snapshot_id}/people/{person_key}/reaction', ['snapshot_id', 'person_key'], 'Like or dislike a person', 'One reaction per reviewer per person (Like and Dislike are exclusive; null clears).', R('GuestPerson'), R('GuestReaction'), (), True),
    ('guest_comment_on_person', 'POST', '/review/snapshots/{snapshot_id}/people/{person_key}/comments', ['snapshot_id', 'person_key'], 'Comment on a person', 'A comment or a reply to a visible comment on this person.', R('PersonComment'), R('PersonCommentCreate'), (), True),
    ('guest_request_availability', 'POST', '/review/snapshots/{snapshot_id}/people/{person_key}/availability', ['snapshot_id', 'person_key'], 'Ask whether a person is available', 'Asks the team; the answer appears on the person.', R('AvailabilityResult'), None, (), True),
    ('guest_edit_person_comment', 'PATCH', '/review/person-comments/{comment_id}', ['comment_id'], 'Edit your comment', 'Edits a comment this reviewer wrote.', R('PersonComment'), R('PersonCommentPatch'), (), True),
]
for name, method, route, params, summary, description, data, body, query, keyed in GUEST:
    api['paths'].setdefault(route, {})[method.lower()] = operation(name, method, params, summary, description, data, body, None, query, keyed, False, '201' if name == 'guest_comment_on_person' else '200', guest_template)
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
names = {op[0] for op in STAFF}
catalog['tools'] = [t for t in catalog['tools'] if t['name'] not in names]
# Existing tools whose schemas changed (links, guest versions) pick up the new definitions.
for tool in catalog['tools']:
    for key in ('inputSchema', 'outputSchema'):
        schema = tool.get(key)
        if isinstance(schema, dict) and isinstance(schema.get('$defs'), dict):
            wanted = {k for k in schema['$defs']} | {'GuestVersionSlide'} if 'ExternalPresentationVersion' in schema['$defs'] else set(schema['$defs'])
            schema['$defs'] = closure(wanted)
    if tool['name'] == 'download_version_pptx':
        tool['description'] = re.sub(r'1\.2\.0[^.]*?1\.4\.3', '1.2.0 to 1.4.5', tool['description'])
    if tool['name'] == 'generate_version' and 'package_presentation' not in tool['description']:
        tool['description'] += ' Prefer package_presentation: it measures the layout, reuses captured content and returns the download.'
for name, method, route, params, capability, summary, description, data, body, query, keyed, code in STAFF:
    props = {p: R('Id') for p in params}
    props.update({q: s for q, s in query})
    if keyed:
        props['idempotency_key'] = {'type': 'string', 'minLength': 16, 'maxLength': 200}
    if body is not None:
        props['body'] = body
    required = list(params) + (['idempotency_key'] if keyed else []) + (['body'] if body is not None else [])
    input_schema = converted({'type': 'object', 'additionalProperties': False, 'properties': props, 'required': required})
    input_schema['$defs'] = closure(refs(props))
    output = envelope(data)
    output_schema = converted(output); output_schema['$defs'] = closure(refs(output))
    read = method == 'GET'
    catalog['tools'].append({'name': name, 'description': f'{summary}. {description}', 'operationId': name, 'http': {'method': method, 'path': route},
                             'capability': capability, 'inputSchema': input_schema, 'outputSchema': output_schema,
                             'annotations': {'readOnlyHint': read, 'destructiveHint': False, 'idempotentHint': read or method == 'PUT', 'openWorldHint': False}})
write_source(path, json.dumps(catalog, indent=2) + '\n')

path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
# Download anytime replaced the Generate panel (WorkspacePresentationView.tsx is gone): its operations are reached from
# the Download dialog and the share popup now.
for group in parity['groups']:
    group['ui_sources'] = list(dict.fromkeys('apps/web/components/slide-editor/DownloadDialog.tsx' if source == 'apps/web/components/WorkspacePresentationView.tsx' else source
                                             for source in group['ui_sources']))
for name, *_ in GUEST:
    parity['excluded_operations'][name] = {'implementation': 'external_review_or_pdf_grant_identity',
        'reason': 'External audience/session scope (live review link), intentionally separate from delegated internal users.', 'introduced_m07': False,
        'sources': ['apps/web/lib/guest-http.ts']}
parity['groups'] = [g for g in parity['groups'] if g['id'] not in ('person_feedback', 'download_anytime')]
parity['groups'].append({'id': 'download_anytime', 'label': 'Download anytime: package the lane as PDF, PowerPoint or Keynote',
                         'ui_sources': ['apps/web/components/slide-editor/DownloadDialog.tsx'],
                         'operations': [{'operation': 'package_presentation', 'domain_symbol': 'packagePresentation', 'domain_source': 'apps/web/lib/package-http.ts', 'http_source': 'apps/web/lib/package-http.ts'}]})
symbols = {'list_person_feedback': 'listPersonFeedback', 'create_person_comment': 'createPersonComment', 'set_staff_pick': 'setStaffPick',
           'answer_availability': 'answerAvailability', 'hold_review_link': 'holdReviewLink'}
parity['groups'].append({'id': 'person_feedback', 'label': 'Live review links: guest feedback on people, team replies, picks, availability, hold',
                         'ui_sources': ['apps/web/components/slide-editor/ShareMode.tsx', 'apps/web/components/ReviewLinksPanel.tsx'],
                         'operations': [{'operation': op, 'domain_symbol': symbol, 'domain_source': 'packages/central/src/guest-reviews.ts', 'http_source': 'apps/web/lib/guest-http.ts'}
                                        for op, symbol in symbols.items()]})
write_source(path, json.dumps(parity, indent=2) + '\n')

path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
count = len(catalog['tools'])
text = re.sub(r"len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'",
              f"len(runtime) == len(tools) == {count}, 'Runtime/catalog must contain{count} implemented user tools.'", text)
text = re.sub(r"len\(\{row\['operation'\] for row in rows\}\) == \d+,", f"len({{row['operation'] for row in rows}}) == {count},", text)
write_source(path, text)
print(json.dumps({'tools': count, 'operations': len(api['paths']), 'added': sorted(names)}))
