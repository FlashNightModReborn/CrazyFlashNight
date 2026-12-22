#!/usr/bin/env python3
"""Compare CFN-521 inventories without silently forgiving new/changed write sites.

Historical supported findings and historical coverage gaps remain visible debt.
New high-risk fingerprints fail. New coverage regressions are INCONCLUSIVE.
This command is optional; it does not modify CI, source, policy or baseline.
"""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import sys

import enemy_motion_scan as scan
import hurtbox_audit as shared


def read_lines(path):
    return [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines() if line]


def compare(baseline, candidate, allowlist=None):
    before = json.loads((baseline/'summary.json').read_text(encoding='utf-8'))
    after = json.loads((candidate/'summary.json').read_text(encoding='utf-8'))
    for folder, summary in ((baseline,before),(candidate,after)):
        for name, identity in summary.get('outputs',{}).items():
            if hashlib.sha256((folder/name).read_bytes()).hexdigest() != identity['sha256']:
                raise ValueError('audit output identity changed: '+str(folder/name))
    old = read_lines(baseline/'findings.jsonl'); new = read_lines(candidate/'findings.jsonl')
    previous = {r['fingerprint']: r for r in old if r['risk'] == 'HIGH'}
    current = {r['fingerprint']: r for r in new if r['risk'] == 'HIGH'}
    previous_counts = Counter(r['fingerprint'] for r in old if r['risk'] == 'HIGH')
    current_counts = Counter(r['fingerprint'] for r in new if r['risk'] == 'HIGH')
    previous_locations = {r['locationKey'] for r in previous.values()}
    exceptions = {}
    for row in (allowlist or {}).get('exceptions', []):
        if not all(isinstance(row.get(k), str) and row[k].strip() for k in ('fingerprint', 'reason', 'owner')):
            raise ValueError('exception requires exact fingerprint, nonempty reason and owner')
        if row['fingerprint'] in exceptions: raise ValueError('duplicate exception fingerprint')
        exceptions[row['fingerprint']] = row
    new_high = []
    allowed = []
    for fingerprint in sorted(current):
        added = current_counts[fingerprint] - previous_counts[fingerprint]
        if added <= 0: continue
        row = current[fingerprint]
        item = dict(row, change='ADDED_IDENTICAL_OCCURRENCE' if fingerprint in previous else
                    'MODIFIED_EXISTING_SITE' if row['locationKey'] in previous_locations else 'NEW_SITE',
                    additionalOccurrences=added,previousOccurrences=previous_counts[fingerprint],currentOccurrences=current_counts[fingerprint])
        if fingerprint in exceptions:
            maximum = exceptions[fingerprint].get('maxAdditionalOccurrences',1)
            if not isinstance(maximum,int) or isinstance(maximum,bool) or maximum < 1:
                raise ValueError('maxAdditionalOccurrences must be a positive integer')
            if added > maximum: new_high.append(dict(item,exceptionOccurrenceLimit=maximum))
            else: allowed.append(dict(finding=item, exception=exceptions[fingerprint]))
        else:
            new_high.append(item)
    old_gaps = {scan.digest(r): r for r in read_lines(baseline/'gaps.jsonl')}
    new_gaps = {scan.digest(r): r for r in read_lines(candidate/'gaps.jsonl')}
    regressions = [new_gaps[k] for k in sorted(new_gaps.keys()-old_gaps.keys())]
    candidate_inventory = read_lines(candidate/'inventory.jsonl')
    input_hashes = {r['path']:r.get('sha256') for r in candidate_inventory}
    coverage_policy = {}
    for entry in (allowlist or {}).get('coverageExceptions',[]):
        if not all(isinstance(entry.get(k),str) and entry[k].strip() for k in
                   ('path','sourceSha256','gapKind','reason','owner')):
            raise ValueError('coverage exception requires exact path/sourceSha256/gapKind/reason/owner')
        if not re.fullmatch('[0-9a-f]{64}',entry['sourceSha256']):
            raise ValueError('coverage sourceSha256 must be a lowercase SHA-256')
        # This policy acknowledges an inspected offline generator only. It
        # cannot waive missing bytes, parse errors, binary programs or closure.
        if entry['gapKind'] != 'DYNAMIC_TEMPLATE_EXPANSION_REQUIRES_REVIEW':
            raise ValueError('coverage exception kind is not supported')
        key=(entry['path'],entry['sourceSha256'],entry['gapKind'])
        if key in coverage_policy: raise ValueError('duplicate coverage exception identity')
        coverage_policy[key]=entry
    accepted_coverage=[]; pending_regressions=[]
    for gap in regressions:
        key=(gap.get('path'),input_hashes.get(gap.get('path')),gap.get('reason'))
        if key in coverage_policy:
            accepted_coverage.append(dict(gap=gap,exception=coverage_policy[key],
                                          interpretation='REVIEW_ACKNOWLEDGED; original gap retained, not parser coverage'))
        else: pending_regressions.append(gap)
    # Source rules cannot certify edited binary programs. Reused byte-identical
    # historical partial programs remain debt; changed partial or motion-bearing
    # SWFs require explicit review even when their gap counts happen to match.
    binary_review = []
    before_swf = {r['path']:r for r in read_lines(baseline/'swf.jsonl')} if (baseline/'swf.jsonl').exists() else {}
    after_swf = read_lines(candidate/'swf.jsonl') if (candidate/'swf.jsonl').exists() else []
    for row in after_swf:
        prior = before_swf.get(row['path'])
        if prior and prior['sha256'] == row['sha256']: continue
        if row.get('assignments') or row.get('status') != 'PARSED':
            binary_review.append(dict(path=row['path'],reason='NEW_OR_CHANGED_SWF_MOTION_OR_PARTIAL_PROGRAM',
                                      beforeSha256=prior.get('sha256') if prior else None,
                                      afterSha256=row['sha256'],nativeStatus='NOT_RUN'))
    scope_errors = []
    for key in ('schema', 'toolVersion', 'scope', 'inputCommit', 'inputTree'):
        if before.get(key) != after.get(key): scope_errors.append('incomparable_'+key)
    if before.get('toolInputs') != after.get('toolInputs'):
        scope_errors.append('incomparable_tool_source_hashes')
    if before['scope'] == 'full' and after['denominator']['selectedPaths'] < before['denominator']['selectedPaths']:
        scope_errors.append('selected_denominator_shrank_requires_review')
    unreadable = [r for r in candidate_inventory if r.get('status') == 'ERROR' and 'sha256' not in r]
    old_unreadable = {r['path'] for r in read_lines(baseline/'inventory.jsonl') if r.get('status') == 'ERROR' and 'sha256' not in r}
    new_unreadable = [r for r in unreadable if r['path'] not in old_unreadable]
    status = 'FAIL_NEW_HIGH_RISK' if new_high else 'INCONCLUSIVE_COVERAGE_REGRESSION' if pending_regressions or new_unreadable or scope_errors or binary_review else 'PASS_INCREMENT_ONLY'
    return dict(schema='cfn521.enemy-motion-gate.v1', status=status,
                baselineCommit=before['inputCommit'], candidateBaseCommit=after['inputCommit'],
                newHighRisk=new_high, acceptedExceptions=allowed,
                newCoverageGaps=regressions, newUnreadableInputs=new_unreadable, scopeErrors=scope_errors,
                unacceptedCoverageGaps=pending_regressions,acceptedCoverageExceptions=accepted_coverage,
                changedBinaryProgramsRequiringReview=binary_review,
                retainedHistoricalHighRisk=sum(min(n,current_counts[k]) for k,n in previous_counts.items()),
                removedHistoricalHighRisk=sum(max(0,n-current_counts[k]) for k,n in previous_counts.items()),
                retainedHistoricalHighRiskFingerprints=len(current.keys() & previous.keys()),
                removedHistoricalHighRiskFingerprints=len(previous.keys()-current.keys()),
                retainedHistoricalCoverageGaps=len(new_gaps.keys() & old_gaps.keys()),
                candidateCategories=dict(Counter(r['category'] for r in new)),
                nativeStatus='NOT_RUN',
                interpretation='PASS means supported incremental rule only; historical debt, dynamic dispatch and native behavior remain separately gated.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', required=True, type=Path); parser.add_argument('--candidate', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path); parser.add_argument('--allowlist', type=Path)
    args = parser.parse_args()
    policy = json.loads(args.allowlist.read_text(encoding='utf-8')) if args.allowlist else None
    try:
        report = compare(args.baseline, args.candidate, policy)
    except (ValueError, OSError, KeyError) as exc:
        report = dict(schema='cfn521.enemy-motion-gate.v1',status='ERROR_EVIDENCE',error=str(exc),nativeStatus='NOT_RUN')
        shared.write_json(args.out,report)
        print(json.dumps(report,ensure_ascii=False))
        return 3
    shared.write_json(args.out, report)
    print(json.dumps({k: report[k] for k in ('status', 'retainedHistoricalHighRisk', 'removedHistoricalHighRisk', 'nativeStatus')}, ensure_ascii=False))
    return 1 if report['newHighRisk'] else 2 if report['status'].startswith('INCONCLUSIVE') else 0


if __name__ == '__main__':
    sys.exit(main())
