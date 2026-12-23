#!/usr/bin/env python3
"""Run the Sam4 production-source gates; never starts Flash or writes SWF files."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
BASELINE = '2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95'


def describe(name, candidate_only):
    """Failure ownership is separate from the type of contract being tested."""
    domain = 'SAM'
    contract = 'engineering'
    repair = 'Inspect the named assertion and repair the current source relationship; keep author values configurable.'
    if name.startswith('existing-') or name == 'game-frame-pause':
        domain = 'ADJACENT'
        repair = 'Reproduce this adjacent fixture alone; check real source dependencies before changing gameplay. Non-SAM governance belongs to #552.'
    elif name.startswith('bom-') or name == 'whitespace':
        domain = 'GLOBAL_FORMAT'
        repair = 'Fix the reported encoding/whitespace in the owning change; do not remove the SAM regression.'
    elif name in ('boot-assembly', 'module-projects', 'module-api', 'equipment-boot-coverage'):
        domain = 'SHARED_INFRA'
        repair = 'Check module ownership, generated project inputs and the existing generator --check output.'
    if name in ('xpml-a24', 'projectile-trail', 'xl2', 'sbc'):
        contract = 'current-behavior + fixed-fixtures' + ('' if candidate_only else ' + historical-fixtures')
    elif name == 'sam4-art-history':
        contract = 'current-reproducibility' if candidate_only else 'current-reproducibility + historical-fixtures'
        repair = 'Regenerate from the current assembly for current drift; historical replay must use its matching frozen dependency closure.'
    elif name == 'sam4-art-source':
        contract = 'current-reproducibility'
        repair = 'Run python tools/sam4-weapons-assets/build.py, review only the intended generated source delta, then rerun --check.'
    return domain, contract, repair


def command_line(command):
    return subprocess.list2cmdline(command) if os.name == 'nt' else shlex.join(command)


def failure_excerpt(output):
    lines = output.decode('utf-8', errors='replace').splitlines()
    selected = [line for line in lines if re.search(r'AssertionError|(?:^|\s)(?:FAIL|ERROR|Error:)|TIMEOUT|ModuleNotFound|TypeError', line)]
    return '\n'.join((selected[-6:] + lines[-8:])[-12:])[-3000:]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--candidate-only', action='store_true',
                        help='Skip immutable Git historical counterexamples in shallow CI clones.')
    parser.add_argument('--output', default='tmp/issue462-cloud', help='Evidence directory, relative to repository.')
    parser.add_argument('--only', action='append', default=[], metavar='GATE', help='Run one named gate; repeat for multiple gates. Unselected gates are not credited.')
    parser.add_argument('--list', action='store_true', help='List gates, failure ownership and exact child commands without running them.')
    args = parser.parse_args()
    out = (ROOT / args.output).resolve()
    out.mkdir(parents=True, exist_ok=True)
    tests = [
        ('boot-assembly', ['node', 'tools/assemble-collapsed-frame.js', '--check']),
        ('module-projects', [sys.executable, 'tools/build-asloader-modules.py', '--check-projects']),
        ('module-api', [sys.executable, 'tools/test_asloader_module_api.py']),
        ('bom-module', ['node', 'tools/check-bom.js', '--module-scope']),
        ('bom-compile', ['node', 'tools/check-bom.js', '--compile-scope']),
        ('bom-negative-controls', ['node', 'tools/test-check-bom.js']),
        ('equipment-boot-coverage', ['node', 'tools/validate-equip-fn-coverage.js']),
        ('sam4-art-source', [sys.executable, 'tools/sam4-weapons-assets/build.py', '--check']),
        ('sam4-art-history', [sys.executable, 'tools/issue462/audit-sbc-assets.py']),
        ('antigravity-xfl', [sys.executable, 'scripts/tools/xfl/audit.py', 'flashswf/arts/new/Antigravity专用素材']),
        ('source-adapter', ['node', 'tools/tests/issue462-as2-runtime.cjs']),
        ('retirement-publication-closure', [sys.executable, 'tools/issue462/check-closure.py']),
        ('publication-closure-negative-controls', [sys.executable, 'tools/issue462/test-closure.py']),
        ('production-entry', ['node', 'tools/tests/issue462-production-entry.cjs']),
        ('xpml-a24', ['node', 'tools/tests/issue462-xpml-a24.cjs']),
        ('projectile-trail', ['node', 'tools/tests/issue462-xpml-a24-trail.cjs']),
        ('xl2', ['node', 'tools/tests/issue462-xl2.cjs']),
        ('sbc', ['node', 'tools/tests/issue462-sbc.cjs']),
        ('game-frame-pause', ['node', 'tools/test-game-frame-pause.js']),
        ('existing-cadence-timer', ['node', 'tools/fire-cadence/timer-tests.js']),
        ('existing-cadence-consumers', ['node', 'tools/fire-cadence/consumer-tests.js']),
        ('existing-combo-focused', ['node', 'tools/cfn-396/test-focused-source.js']),
        ('existing-combo', ['node', 'tools/cfn-396/test-combo.js']),
        ('existing-eligibility', ['node', 'tools/cfn-396/test-eligibility.js']),
        ('whitespace', ['git', 'show', '--format=', '--check', '--first-parent', 'HEAD']
         if args.candidate_only else ['git', 'diff', '--check']),
    ]
    if args.candidate_only:
        for name, command in tests:
            if name in ('xpml-a24', 'projectile-trail', 'xl2', 'sbc', 'sam4-art-history'):
                command.append('--candidate-only')
    names = {name for name, _ in tests}
    if set(args.only) - names:
        parser.error('unknown gate(s): ' + ', '.join(sorted(set(args.only) - names)))
    all_gate_names = [name for name, _ in tests]
    if args.only:
        tests = [(name, command) for name, command in tests if name in args.only]
    if args.list:
        for name, command in tests:
            domain, contract, _ = describe(name, args.candidate_only)
            print(f'{name}: [{domain}] [{contract}] {command_line(command)}')
        return 0
    env = {**os.environ, 'PYTHONIOENCODING': 'utf-8', 'PYTHONUTF8': '1'}
    results = []
    for name, command in tests:
        start = time.perf_counter()
        try:
            result = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, timeout=180)
            output = result.stdout + (b'\n[stderr]\n' + result.stderr if result.stderr else b'')
            code = result.returncode
        except subprocess.TimeoutExpired as error:
            output = (error.stdout or b'') + b'\nTIMEOUT: 180 seconds\n' + (error.stderr or b'')
            code = 124
        filename = name + '.log'
        (out / filename).write_bytes(output)
        domain, contract, repair = describe(name, args.candidate_only)
        row = {'name': name, 'command': command, 'exitCode': code, 'domain': domain, 'contract': contract,
               'status': 'pass' if code == 0 else 'fail', 'seconds': round(time.perf_counter() - start, 4),
               'log': filename, 'logSha256': hashlib.sha256(output).hexdigest(),
               'reproduce': command_line(command), 'repairHint': repair}
        results.append(row)
        print(f"{row['status'].upper():4} [{domain}] {name} ({row['seconds']}s)", flush=True)
        if code:
            row['failureExcerpt'] = failure_excerpt(output)
            print(row['failureExcerpt'] + '\nRepair: ' + repair + '\nReproduce: ' + row['reproduce']
                  + '\nFull log: ' + str(out / filename), flush=True)
    # A clean shallow CI checkout is identified by its exact commit/tree. For a
    # local candidate-only run also record its uncommitted overlay, not just new files.
    # Historical inputs are recorded by their own replay fixtures. Today's
    # receipt needs only the current commit/tree and uncommitted input overlay.
    changed = subprocess.check_output(['git', 'diff', '--name-only', '-z', 'HEAD'], cwd=ROOT)
    untracked = subprocess.check_output(['git', 'ls-files', '--others', '--exclude-standard', '-z'], cwd=ROOT)
    paths = sorted(set(p.decode('utf-8') for p in (changed + untracked).split(b'\0') if p))
    inputs = {}
    for relative in paths:
        if relative.startswith('tmp/') or (relative.startswith('docs/') and relative not in (
                'docs/issue-462/behavior-decisions.json', 'docs/issue-462/publication-closure.json',
                'docs/issue-462/evidence/history.json', 'docs/issue-541/publication-closure.json',
                'docs/issue-541/native-acceptance-template.json')):
            continue
        file = ROOT / relative
        inputs[relative] = hashlib.sha256(file.read_bytes()).hexdigest() if file.is_file() else None
    summary = {'schema': 'cfn462-cloud-checks.v2', 'historicalBaseline': BASELINE,
               'checkoutHead': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
               'checkoutTree': subprocess.check_output(['git', 'rev-parse', 'HEAD^{tree}'], cwd=ROOT, text=True).strip(),
               'inputIdentity': 'exact checkout commit/tree plus recorded changed and untracked input overlay',
               'candidateOnly': args.candidate_only, 'nativeExecuted': False,
               'completeSuite': not args.only, 'availableGates': all_gate_names,
               'notSelected': [name for name in all_gate_names if args.only and name not in args.only],
               'scope': 'configuration, XFL source graph and original AS2 source execution through explicit host ports',
               'passed': sum(r['exitCode'] == 0 for r in results), 'failed': sum(r['exitCode'] != 0 for r in results),
               'results': results, 'changedInputSha256': inputs,
               'failureDomains': {domain: sum(r['exitCode'] != 0 and r['domain'] == domain for r in results)
                                  for domain in ('SAM', 'ADJACENT', 'GLOBAL_FORMAT', 'SHARED_INFRA')},
               'nativePending': ['standard CS6 three modules and Antigravity publish', 'AVM1/FP20 focused suites',
                                 'standard game paths, rendering, audio, native frame timing', 'fresh SWF artifact ownership gates']}
    (out / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'passed': summary['passed'], 'failed': summary['failed'], 'nativeExecuted': False,
                      'summary': str(out / 'summary.json')}, ensure_ascii=False))
    return int(summary['failed'] != 0)


if __name__ == '__main__':
    raise SystemExit(main())
