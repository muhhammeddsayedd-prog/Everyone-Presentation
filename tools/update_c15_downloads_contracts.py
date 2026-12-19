"""Cycle 15 downloads audit (2026-12-10), contract side. Source generation only; idempotent.

  package_presentation  PackageRequest gains optional follow_version_id and attempt_id (later rounds of one download);
                        PackageStatus gains optional attempt_id, and its ready PDF download gains optional sha256 and size_bytes.
                        PowerPoint and Keynote are ready as soon as the version exists (they never wait for the PDF render).
  PdfDownload           optional sha256 (the retained PDF's hash, for a browser that downloads straight from Storage).

Run with an interpreter that has PyYAML (the main checkout's .venv-skills), then:
  python tools/generate_runtime_contracts.py
  python tools/check_m07_parity.py
"""
import json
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


ID = {'$ref': '#/components/schemas/Id'}
SHA = {'type': 'string', 'pattern': '^[a-f0-9]{64}$', 'description': 'SHA-256 of the retained PDF.'}
REQUEST_FIELDS = {
    'follow_version_id': {**ID, 'description': 'Later rounds of one download: the version_id an earlier answer is rendering. Only its state is read '
                          '(nothing is reviewed or generated again).'},
    'attempt_id': {**ID, 'description': 'Later rounds of one download: the attempt_id of the first answer, so the export attempt record follows the download.'},
}
STATUS_FIELDS = {
    'attempt_id': {'anyOf': [ID, {'type': 'null'}], 'description': 'This download\'s export attempt record (m65); null when it could not be recorded.'},
}
DOWNLOAD_FIELDS = {'sha256': SHA, 'size_bytes': {'type': 'integer', 'minimum': 0}}
DESCRIPTION = ('Packages the lane as it is now as PDF, PowerPoint or Keynote (download anytime; there is no separate Generate step). Measures the '
               'layout when needed and reuses a version that already captured exactly this draft. PowerPoint and Keynote are ready as soon as the '
               'version exists (they are built from its saved content, not from the PDF); the PDF is ready when its render finishes. Repeat after '
               'each returned job finishes until state is ready, sending back attempt_id and, while it renders, follow_version_id. Used by the '
               'in-app Download dialog; not an MCP tool. The single export operation replaces it for MCP clients.')
changed = []


def schema_bounds(lines, name):
    head = lines.index(f'    {name}:')
    stop = next(i for i in range(head + 1, len(lines)) if lines[i].startswith('    ') and not lines[i].startswith('     '))
    return head, stop


def add_properties(lines, name, fields, indent='      ', start=None, stop=None, label=None):
    """Insert properties after the `properties:` line at `indent` within [start, stop) of schema `name`, if missing."""
    if start is None:
        start, stop = schema_bounds(lines, name)
    props = next(i for i in range(start, stop) if lines[i] == f'{indent}properties:')
    child = indent + '  '
    existing = {lines[i].strip().rstrip(':') for i in range(props + 1, stop) if lines[i].startswith(child) and not lines[i].startswith(child + ' ')}
    missing = {key: value for key, value in fields.items() if key not in existing}
    if missing:
        dumped = yaml.safe_dump(missing, sort_keys=False, allow_unicode=True, width=140)
        lines[props + 1:props + 1] = [child + line for line in dumped.rstrip('\n').split('\n')]
        changed.append(f'{label or name}: ' + ', '.join(missing))


openapi = ROOT / 'contracts/openapi.yaml'
text = read_source(openapi)
# package_presentation description (text edit keeps the rest of the file's layout).
anchor = text.index('\n      operationId: package_presentation\n')
block_end = text.index('\n  /', anchor)
start = text.index('\n      description: ', anchor, block_end)
lines = text[start + 1:block_end].split('\n')
count = 1
while count < len(lines) and lines[count].startswith('        '):
    count += 1
end = start + 1 + len('\n'.join(lines[:count]))
dumped = yaml.safe_dump({'description': DESCRIPTION}, sort_keys=False, allow_unicode=True, width=140).rstrip('\n')
new_block = '\n'.join('      ' + line for line in dumped.split('\n'))
if text[start + 1:end] != new_block:
    text = text[:start + 1] + new_block + text[end:]
    changed.append('package_presentation.description')
lines = text.split('\n')
add_properties(lines, 'PackageRequest', REQUEST_FIELDS)
add_properties(lines, 'PackageStatus', STATUS_FIELDS)
# PackageStatus.download (anyOf: object | null): the object's own properties sit deeper.
head, stop = schema_bounds(lines, 'PackageStatus')
download = next(i for i in range(head, stop) if lines[i] == '        download:')
inner_stop = next(i for i in range(download + 1, stop) if lines[i].startswith('        ') and not lines[i].startswith('         '))
add_properties(lines, 'PackageStatus', DOWNLOAD_FIELDS, indent='            ', start=download, stop=inner_stop, label='PackageStatus.download')
add_properties(lines, 'PdfDownload', {'sha256': SHA})
write_source(openapi, '\n'.join(lines))

# MCP catalog: download_version_pdf / download_pdf_export answer PdfDownload too.
path = ROOT / 'contracts/mcp-tool-catalog.json'
catalog = json.loads(read_source(path))
for tool in catalog['tools']:
    defs = tool.get('outputSchema', {}).get('$defs', {})
    pdf = defs.get('PdfDownload')
    if pdf and 'sha256' not in pdf.get('properties', {}):
        pdf['properties']['sha256'] = json.loads(json.dumps(SHA))
        changed.append(f'{tool["name"]}.PdfDownload.sha256')
write_source(path, json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'changed': changed}))
