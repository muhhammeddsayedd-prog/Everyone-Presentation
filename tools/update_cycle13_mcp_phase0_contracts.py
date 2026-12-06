"""Cycle 13, MCP journey layer phase 0 (docs/mcp-journey-layer-plan.md). Source generation only; idempotent.

- package_presentation leaves MCP: it was listed but never routed. The HTTP route stays for the
  Download dialog until the export operation (phase 5) replaces it.
- Every tool gets a title.
- Stale descriptions follow the current rules: lanes (m39), live review links (m44/m45),
  templates up to 1.4.5, no Generate step.
- update_workspace, update_specs, update_role, update_slot and update_audience_preset accept an
  optional idempotency key (their services already take one).
- OpenAPI gains GET /me/profile/photo and the PowerPoint `variant=keynote` query.
- The parity checker no longer hard-codes the tool count.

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


plain = lambda value: json.loads(json.dumps(value))
OPTIONAL_KEY_TOOLS = ['update_workspace', 'update_specs', 'update_role', 'update_slot', 'update_audience_preset']
KEY_SCHEMA = {'type': 'string', 'minLength': 16, 'maxLength': 200,
              'description': 'Optional. Reuse the same key to retry the same change safely; a different change with the same key returns 409.'}

DESCRIPTIONS = {
    'list_assignments': 'List active assignments for one lane. output_type shortlist (the default) returns every active assignment; '
                        'selection returns the picked ones (shortlist_included); final returns picked Main and Backup assignments.',
    'create_review_link': 'Create a live review link for a presentation series (30 days by default, at most 180, or never with confirm_never). '
                          'Guests see the lane as it is now and follow later edits, unless the link is held with hold_review_link.',
    'generate_version': 'Capture immutable input and enqueue validated presentation rendering. Used for saved versions; '
                        'the app has no separate Generate step and downloads a lane at any time.',
}
TITLE_WORDS = {'pdf': 'PDF', 'pptx': 'PowerPoint', 'ai': 'AI', 'mcp': 'MCP', 'my': 'my', 'id': 'ID'}


def title(name):
    words = [TITLE_WORDS.get(word, word) for word in name.split('_')]
    return ' '.join([words[0][:1].upper() + words[0][1:]] + words[1:])


# ---- OpenAPI ----
path = ROOT / 'contracts/openapi.yaml'
api = yaml.safe_load(path.read_text(encoding='utf-8'))
operations = {op['operationId']: op for item in api['paths'].values() for op in item.values() if isinstance(op, dict) and 'operationId' in op}
package = operations['package_presentation']
package['x-mcp-exposed'] = False
package['description'] = (package.get('description', '') + ' Used by the in-app Download dialog; not an MCP tool. '
                          'The single export operation replaces it for MCP clients.').strip()
for name in OPTIONAL_KEY_TOOLS:
    op = operations[name]
    params = [p for p in op.get('parameters', []) if not (isinstance(p, dict) and p.get('name') == 'Idempotency-Key')]
    params.append({'name': 'Idempotency-Key', 'in': 'header', 'required': False, 'schema': {'type': 'string', 'minLength': 16, 'maxLength': 200},
                   'description': 'Optional. Scoped to actor+operation; replaying the same body returns the original response.'})
    op['parameters'] = params
pptx = operations['get_version_pptx_content']
pptx['summary'] = ('Compose an editable PowerPoint (or its Keynote variant) of a Ready Everyone Film editorial version from its frozen content, '
                   "using the caller's own version and media access")
pptx['parameters'] = [p for p in pptx.get('parameters', []) if not (isinstance(p, dict) and p.get('name') == 'variant')] + [
    {'name': 'variant', 'in': 'query', 'required': False, 'schema': {'type': 'string', 'enum': ['keynote']},
     'description': 'keynote returns the same slides named and labelled for Apple Keynote, which opens PowerPoint files natively.'}]
photo_template = operations['get_candidate_photo_content']
photo = copy.deepcopy(photo_template)
photo.update({'operationId': 'get_my_profile_photo_content', 'summary': "Read the user's own profile photo (or the Google picture before one is set)",
              'tags': ['profile'], 'x-mcp-exposed': False, 'x-capability': 'projects.read'})
photo['parameters'] = [{'name': 'v', 'in': 'query', 'required': False, 'schema': {'type': 'string', 'maxLength': 64},
                        'description': 'Version marker that only busts the browser cache.'}]
photo['responses']['200'] = {'description': 'Private WebP bytes; short private cache, nosniff and a sandboxing CSP.',
                             'content': {'image/webp': {'schema': {'type': 'string', 'format': 'binary'}}}}
api['paths']['/me/profile/photo']['get'] = plain(photo)
api['paths']['/me/profile/photo'] = {'get': api['paths']['/me/profile/photo'].pop('get'), **api['paths']['/me/profile/photo']}
write_source(path, yaml.safe_dump(api, sort_keys=False, allow_unicode=True, width=140))

# ---- MCP catalog ----
path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(path.read_text(encoding='utf-8'))
catalog['tools'] = [tool for tool in catalog['tools'] if tool['name'] != 'package_presentation']
excluded = [row for row in catalog.get('excluded_operations', []) if row['operation_id'] not in ('package_presentation', 'get_my_profile_photo_content')]
excluded += [{'operation_id': 'package_presentation', 'reason': 'In-app Download dialog only; the single export operation replaces it for MCP clients'},
             {'operation_id': 'get_my_profile_photo_content', 'reason': 'Binary companion of get_my_profile; image bytes for the signed-in browser'}]
catalog['excluded_operations'] = excluded
for tool in catalog['tools']:
    tool['title'] = tool.get('title') or title(tool['name'])
    if tool['name'] in DESCRIPTIONS:
        tool['description'] = DESCRIPTIONS[tool['name']]
    if tool['name'] in OPTIONAL_KEY_TOOLS:
        tool['inputSchema']['properties']['idempotency_key'] = KEY_SCHEMA
summary = next(tool for tool in catalog['tools'] if tool['name'] == 'get_workspace_summary')
summary['description'] = summary['description'].replace(
    'Selection includes every active Option/Main/Backup assignment; Shortlist is explicit. Open slots have no Selection assignment, including provisional slots.',
    'assignment_count follows the lanes: shortlist counts every active assignment, selection the picked ones and final the picked Main and Backup. '
    'Open slots have no active assignment, including provisional slots.')
pptx_tool = next(tool for tool in catalog['tools'] if tool['name'] == 'download_version_pptx')
pptx_tool['description'] = re.sub(r'\(1\.2\.0, 1\.3\.0, [0-9., or]+\)', '(1.2.0 or later)', pptx_tool['description'])
# Keep a stable order: titles sit right after the name.
catalog['tools'] = [{'name': t['name'], 'title': t['title'], **{k: v for k, v in t.items() if k not in ('name', 'title')}} for t in catalog['tools']]
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')

# ---- Parity inventory ----
path = ROOT / 'contracts/operation-parity.json'
parity = json.loads(path.read_text(encoding='utf-8'))
for group in parity['groups']:
    group['operations'] = [row for row in group['operations'] if row['operation'] != 'package_presentation']
parity['groups'] = [group for group in parity['groups'] if group['operations']]
parity['excluded_operations']['package_presentation'] = {
    'implementation': 'in_app_download_dialog', 'introduced_m07': False,
    'reason': 'The Download dialog packages a lane through this route. It was never routed for MCP; the single export operation replaces it there.',
    'sources': ['apps/web/lib/package-http.ts', 'apps/web/components/slide-editor/DownloadDialog.tsx']}
parity['excluded_operations']['get_my_profile_photo_content'] = {
    'implementation': 'authorized_binary_companion', 'introduced_m07': False,
    'reason': "Image bytes of the user's own profile photo for the signed-in browser; get_my_profile is the user tool.",
    'sources': ['apps/web/lib/user-profile-http.ts']}
write_source(path, json.dumps(parity, indent=2, ensure_ascii=False) + '\n')

# ---- Parity checker: count from the catalog, not a literal ----
path = ROOT / 'tools/check_m07_parity.py'
text = path.read_text(encoding='utf-8')
text = re.sub(r"check\(len\(runtime\) == len\(tools\) == \d+, 'Runtime/catalog must contain\d+ implemented user tools.'\)",
              "check(len(runtime) == len(tools), 'Runtime and catalog must contain the same number of implemented user tools.')", text)
text = re.sub(r"check\(len\(rows\) == len\(\{row\['operation'\] for row in rows\}\) == \d+, ",
              "check(len(rows) == len({row['operation'] for row in rows}) == len(tools), ", text)
write_source(path, text)
print(json.dumps({'tools': len(catalog['tools']), 'excluded': len(parity['excluded_operations'])}))
