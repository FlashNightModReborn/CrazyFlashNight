#!/usr/bin/env python3
"""Reproduce the #438 AS2 field-reference ledger; assets/FLA/SWF use the asset inventory.

The scanner indexes lexical references, including comments and generic dynamic
access sites. Manual reachability decisions stay in as2_review.md. A keyword hit
is not counted as a production button or proof that a call can execute.
"""
import argparse
import collections
import csv
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[2]
BASELINE = "45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1"
TERMS = ('全鼠标控制', '控制目标全自动', '集中攻击目标', '攻击目标', '命令',
         '查看详细菜单', '修改详细菜单', '查看用户ID', '菜单MC对应名', '手型攻击',
         'gameworld鼠标横向位置', 'gameworld鼠标纵向位置')
DYNAMIC = re.compile(r'(?:_root\s*\[|EvalParser\.(?:setPropertyValue|getPropertyValue)|PrattEvaluator|__nativeMenu\.(?:attach|detach))')


def without_comments(text):
    # Keep string literals and line numbers; comments are evidence but not readers.
    token = re.compile(r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|//[^\n]*|/\*[\s\S]*?\*/')
    return token.sub(lambda m: re.sub(r'[^\n]', ' ', m.group(0))
                     if m.group(0).startswith(('//', '/*')) else m.group(0), text)


def scope(path):
    low = path.lower()
    if '/unused/' in low or any(x in low for x in ('/evidence/', '/archive/', '/original/')):
        return 'historical'
    if ('fixture' in low or '/test-runners/' in low or '/test/' in low or '/tests/' in low
            or re.search(r'(?:Tests?|Probe|TestSuite|TestHost|TestData|TestFactory)\.as$', path) or low.endswith('.as.template')):
        return 'test'
    if path.startswith(('scripts/asLoader/', 'scripts/asLoaderShared/', 'scripts/asLoaderModuleRoots/',
                        'scripts/asLoaderManifest/', 'scripts/asLoaderBootstrap/')):
        return 'derived'
    if path.startswith('scripts/'):
        return 'production_source'
    if path.startswith('flashswf/'):
        return 'production_asset_source'
    if '/assets/' in low or re.search(r'tools/[^/]*-assets/', path):
        return 'asset_generator_source'
    return 'tool_or_fixture_review'


def read_blob(ref, relative):
    return subprocess.check_output(['git', 'show', f'{ref}:{relative}'], cwd=ROOT)


def build(ref):
    tracked = subprocess.check_output(['git', 'ls-tree', '-r', '-z', '--name-only', ref or BASELINE], cwd=ROOT)
    paths = sorted(p for p in tracked.decode().split('\0') if p.endswith(('.as', '.as.template')))
    rows, files, missing = [], [], []
    for relative in paths:
        target = ROOT / relative
        origin = 'frozen_git_blob' if ref else 'worktree'
        try:
            if ref:
                raw = read_blob(ref, relative)
            elif target.is_file():
                raw = target.read_bytes()
            else:
                # Partial cloud checkout: omitted unchanged sources are still
                # audited from their exact frozen Git objects and labelled so.
                raw = read_blob(BASELINE, relative)
                origin = 'frozen_blob_not_materialized'
            text = raw.decode('utf-8-sig')
        except (OSError, UnicodeError, subprocess.CalledProcessError) as exc:
            missing.append({'path': relative, 'reason': str(exc)})
            continue
        kind = scope(relative)
        digest = hashlib.sha256(raw).hexdigest()
        files.append({'path': relative, 'sha256': digest, 'scope': kind, 'read_from': origin})
        live = without_comments(text).split('\n')
        for line_no, line in enumerate(text.split('\n'), 1):
            code = live[line_no - 1]
            for term in TERMS:
                if term not in line:
                    continue
                access = 'comment' if term not in code else 'reader_or_literal'
                if term in code and re.search(re.escape(term) + r'(?:["\']\])?\s*(?:=(?!=)|\+=|-=|\+\+|--)', code):
                    access = 'writer'
                if term in code and re.search(r'\[\s*["\']' + re.escape(term) + r'["\']\s*\]', code):
                    access = 'named_dynamic_' + access
                rows.append({'path': relative, 'line': line_no, 'term': term, 'scope': kind,
                             'access': access, 'read_from': origin, 'source_sha256': digest,
                             'text': line.strip()})
            if DYNAMIC.search(code):
                rows.append({'path': relative, 'line': line_no, 'term': '__dynamic_access__', 'scope': kind,
                             'access': 'review_generic_or_alias', 'read_from': origin,
                             'source_sha256': digest, 'text': line.strip()})
    counts = collections.Counter((row['scope'], row['term'], row['access']) for row in rows)
    summary = {'schema': 'cf7.438.as2-reference-ledger.v1', 'baseline': subprocess.check_output(
        ['git', 'rev-parse', ref or BASELINE], cwd=ROOT, text=True).strip(),
        'worktree_head': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
        'source': ref or 'worktree', 'coverage': {'tracked_as2_and_templates': len(paths),
            'read': len(files), 'missing': len(missing)},
        'boundary': 'All frozen Git-tracked AS2/templates, across repository roots. Path-based scopes guide review, not execution reachability. Not embedded XFL/FLA/SWF; see as2_review.md.',
        'counts': [{'scope': a, 'term': b, 'access': c, 'references': count}
                   for (a, b, c), count in sorted(counts.items())], 'missing': missing, 'files': files}
    return rows, summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ref', help='Read every file from this frozen Git ref, without mutating the worktree')
    parser.add_argument('--output-prefix', type=Path, default=ROOT / 'tools/legacy-mouse-retirement/as2-inventory')
    args = parser.parse_args()
    rows, summary = build(args.ref)
    args.output_prefix.parent.mkdir(parents=True, exist_ok=True)
    with Path(str(args.output_prefix) + '.csv').open('w', encoding='utf-8', newline='') as output:
        writer = csv.DictWriter(output, fieldnames=('path', 'line', 'term', 'scope', 'access', 'read_from', 'source_sha256', 'text'))
        writer.writeheader()
        writer.writerows(rows)
    Path(str(args.output_prefix) + '.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'coverage': summary['coverage'], 'references': len(rows), 'output_prefix': str(args.output_prefix)}, ensure_ascii=False))
    raise SystemExit(bool(summary['missing']))


if __name__ == '__main__':
    main()
