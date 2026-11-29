"""Disposable replica for cycle-10 migrations (candidate profile).

Builds the canonical live state exactly like the cycle-7 replica (m08 + fit fix, m09-m14), applies every later
migration in order (cycle 7/8 m15-m24, cycle 9 m25/m25b, then cycle 10), and runs the SQL checks under
tests/db/cycle10/*.sql (each must print a final JSON line {"result":"passed",...}).

Run from the repository root:  python -X utf8 development/cycle10/staging/replica.py apply
Optional: EPS_REPLICA_CONTAINER (default eps-c10-profile-replica). Never point this at a shared or cloud database:
it only talks to its own container.
"""
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
os.environ.setdefault('EPS_REPLICA_CONTAINER', 'eps-c10-profile-replica')
sys.path.insert(0, str(ROOT / 'development/cycle7/staging'))
import replica as c7  # noqa: E402

MIGRATIONS = ROOT / 'supabase/migrations'
# Version order is production order: everything already live (through m29 portraits and m30/m30b auto-merge), then
# this branch's m26-m28 (versions moved after m30b) and m31-m35.
LATER = sorted(p for p in MIGRATIONS.glob('*_m*.sql') if p.name >= '20261116')
SUITES = ('tests/db/cycle10', 'tests/db/cycle10-merge')
OUT = ROOT / '.local/cycle10'


def mirror():
    """eps.profile_parse_measurements must equal parseLegacyMeasurements on the shared corpus."""
    cases = json.loads((ROOT / 'tests/fixtures/profile/legacy-measurements.json').read_text(encoding='utf-8'))['cases']
    literal = c7.base.literal(json.dumps([c['text'] for c in cases], ensure_ascii=False))
    out = c7.base.psql(f"select jsonb_agg(eps.profile_parse_measurements(t) order by n)::text from jsonb_array_elements_text({literal}::jsonb) with ordinality x(t,n);", 'supabase_admin')
    actual = json.loads(out.strip().splitlines()[-1])
    mismatches = [{'text': c['text'], 'expected': c['expected'], 'sql': a} for c, a in zip(cases, actual) if a != c['expected']]
    assert not mismatches, mismatches
    return {'cases': len(cases)}


def apply(only_tests=False):
    if not only_tests:
        c7.live()
        before = c7.base.catalogue()
        for path in LATER:
            c7.m14.apply(path.stem, path.read_bytes())
        after = c7.base.catalogue()
    results = {}
    for test in [t for suite in SUITES for t in sorted((ROOT / suite).glob('*.sql'))]:
        out = c7.base.psql(test.read_bytes(), 'supabase_admin', single=False)
        line = [x for x in out.splitlines() if x.startswith('{')][-1]
        results[test.stem] = json.loads(line)
        assert results[test.stem].get('result') == 'passed', (test.stem, results[test.stem])
    report = {'result': 'passed', 'tests': results, 'parser_mirror': mirror()}
    if not only_tests:
        report.update(migrations=[p.name for p in LATER],
                      added=sorted(k for k in after['functions'] if k not in before['functions']),
                      changed=sorted(k for k in before['functions'] if before['functions'][k] != after['functions'].get(k)))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'replica-report.json').write_text(json.dumps(report, indent=1), encoding='utf-8')
    print(json.dumps({k: (v if k != 'tests' else list(v)) for k, v in report.items()}))


if __name__ == '__main__':
    command = sys.argv[1] if len(sys.argv) > 1 else 'apply'
    if command == 'apply':
        apply()
    elif command == 'tests':  # re-run SQL checks against an already applied replica
        apply(only_tests=True)
    else:
        raise SystemExit('usage: replica.py apply|tests')
