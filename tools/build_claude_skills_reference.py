"""Generate the Claude skills' operation reference from the contracts (never hand-edited).

  claude-skills/everyone-studio-operations/references/operations.md   every atomic operation, grouped by area
  claude-skills/everyone-studio/references/tools.md (table section)    the default toolset at a glance

Run with an interpreter that has PyYAML (the main checkout's .venv-skills):
  python tools/build_claude_skills_reference.py
Then: node tools/check-claude-skills.mjs
"""
import json
import re
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
api = yaml.safe_load((ROOT / 'contracts/openapi.yaml').read_text(encoding='utf-8'))
catalog = json.loads((ROOT / 'contracts/mcp-tool-catalog.json').read_text(encoding='utf-8'))

tag_of = {}
for item in api['paths'].values():
    for op in item.values():
        if isinstance(op, dict) and 'operationId' in op:
            tag_of[op['operationId']] = (op.get('tags') or ['other'])[0]

AREAS = [
    ('Projects, home and your profile', ['projects', 'home', 'profile', 'capabilities']),
    ('Workspace, brief and settings', ['workspaces', 'settings', 'audience-presets']),
    ('Roles, slots and scenes', ['roles', 'slots', 'scenes']),
    ('Cast library, media and uploads', ['candidates', 'candidate-media', 'media', 'uploads']),
    ('Casting: people in the project and their places', ['workspace-candidates', 'assignments']),
    ('Slides, copies, checks and wording', ['slides', 'copies', 'review', 'ai-suggestions']),
    ('Presentation series, versions and files', ['presentation-series', 'versions', 'pdf-exports']),
    ('Client links and feedback', ['review-links', 'feedback', 'comments']),
    ('Project members and invitations', ['members']),
    ('Jobs (long-running work)', ['jobs']),
]
ASYNC = re.compile(r'\b(queue|queues|queued|job_id|processing_job_id|job\b|jobs\b|202)', re.I)


def first_sentence(text, limit=260):
    text = ' '.join(str(text).split())
    match = re.match(r'(.+?[.!?])(\s|$)', text)
    sentence = match.group(1) if match else text
    return sentence if len(sentence) <= limit else sentence[:limit - 1].rstrip() + '…'


def required_args(tool):
    schema = tool['inputSchema']
    out = [name for name in schema.get('required', []) if name != 'body']
    body = schema.get('properties', {}).get('body')
    if body and '$ref' in body:
        ref = schema.get('$defs', {}).get(body['$ref'].rsplit('/', 1)[1], {})
        out += [f'body.{name}' for name in ref.get('required', [])]
    return out


atomic = [tool for tool in catalog['tools'] if tool.get('toolset') != 'journey']
journey = [tool for tool in catalog['tools'] if tool.get('toolset') == 'journey']
used = set()
lines = ['# Studio operations (every atomic operation)', '',
         f'Generated from `contracts/mcp-tool-catalog.json` and `contracts/openapi.yaml` by `tools/build_claude_skills_reference.py`. '
         f'{len(atomic)} operations. Do not edit by hand.', '',
         'How to read a row:', '',
         '- **Call with:** `read_operation` for reads, `run_operation` for changes. Look up the full input schema first with `find_operations` `{ "name": "<operation>" }`.',
         '- **Needs:** the capability your account must have (`A AND B`, `A OR B`).',
         '- **Flags:** `destructive` means the change removes or replaces something, so ask the person first. `async` means it starts a job: follow it with `wait_for_job`.',
         '- **Required:** the arguments that must be present. Most changes also need the `row_version` you read and an `idempotency_key`.', '']
for title, tags in AREAS:
    rows = sorted([tool for tool in atomic if tag_of.get(tool['name']) in tags], key=lambda tool: tool['name'])
    if not rows:
        continue
    lines += [f'## {title}', '', '| Operation | Call with | Needs | Flags | Required | What it does |', '|---|---|---|---|---|---|']
    for tool in rows:
        used.add(tool['name'])
        read = tool['annotations'].get('readOnlyHint') is True
        flags = [flag for flag, on in (('destructive', tool['annotations'].get('destructiveHint') is True),
                                       ('async', bool(ASYNC.search(tool['description'])) and not read)) if on]
        req = ', '.join(f'`{name}`' for name in required_args(tool)) or '—'
        desc = first_sentence(tool['description']).replace('|', '/')
        lines.append(f"| `{tool['name']}` | {'read_operation' if read else 'run_operation'} | {tool['capability']} | {' '.join(flags) or '—'} | {req} | {desc} |")
    lines.append('')
rest = sorted([tool for tool in atomic if tool['name'] not in used], key=lambda tool: tool['name'])
if rest:
    lines += ['## Other', '', '| Operation | Call with | Needs | What it does |', '|---|---|---|---|']
    for tool in rest:
        read = tool['annotations'].get('readOnlyHint') is True
        lines.append(f"| `{tool['name']}` | {'read_operation' if read else 'run_operation'} | {tool['capability']} | {first_sentence(tool['description']).replace('|', '/')} |")
    lines.append('')

out = ROOT / 'claude-skills/everyone-studio-operations/references/operations.md'
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text('\n'.join(lines), encoding='utf-8')

table = ['| Tool | Reads or changes | Needs | Required |', '|---|---|---|---|']
for tool in sorted(journey, key=lambda tool: tool['name']):
    read = tool['annotations'].get('readOnlyHint') is True
    table.append(f"| `{tool['name']}` | {'reads' if read else 'changes'} | {tool['capability']} | {', '.join(f'`{n}`' for n in required_args(tool)) or '—'} |")
(ROOT / 'claude-skills/everyone-studio/references').mkdir(parents=True, exist_ok=True)
(ROOT / 'claude-skills/everyone-studio/references/tool-table.generated.md').write_text(
    '<!-- Generated by tools/build_claude_skills_reference.py from contracts/mcp-tool-catalog.json. Do not edit. -->\n\n'
    + '\n'.join(table) + '\n', encoding='utf-8')
print(json.dumps({'operations': len(atomic), 'grouped': len(used), 'other': len(rest), 'journey': len(journey)}))
