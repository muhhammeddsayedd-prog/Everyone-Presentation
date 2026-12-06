"""Zip each Claude skill for upload (claude-skills/dist/<skill>.zip), with portable forward-slash paths.

  python tools/package_claude_skills.py

Windows PowerShell's Compress-Archive writes backslashes into entry names, which other unzip tools
read as part of the file name; zipfile writes the standard form. Each zip holds one folder with SKILL.md.
"""
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
skills = ROOT / 'claude-skills'
dist = skills / 'dist'
dist.mkdir(exist_ok=True)
built = []
for folder in sorted(path for path in skills.iterdir() if path.is_dir() and path.name != 'dist'):
    if not (folder / 'SKILL.md').exists():
        raise SystemExit(f'{folder.name} has no SKILL.md')
    target = dist / f'{folder.name}.zip'
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
        for file in sorted(folder.rglob('*')):
            if file.is_file():
                archive.write(file, file.relative_to(skills).as_posix())
    built.append(f'{target.name} ({len(zipfile.ZipFile(target).namelist())} files)')
print('\n'.join(built))
