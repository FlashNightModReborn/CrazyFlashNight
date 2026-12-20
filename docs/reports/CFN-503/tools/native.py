"""Authorized Windows B stage; canonical CS6 compilation and isolated evidence only."""
from __future__ import annotations

import os
import re
import subprocess
import time
import uuid
from pathlib import Path

from collector import Collector
from common import PACKAGE, baseline_guard, read_json, sha256, write_json
from prepare import prepare


def _persist(path, receipt):
    """Never expose half a JSON receipt while replacing this run's own receipt."""
    path = Path(path)
    temporary = path.with_name(path.name + '.tmp-' + uuid.uuid4().hex)
    write_json(temporary, receipt)
    os.replace(temporary, path)


def _text(value):
    return value.decode('utf8', errors='replace') if isinstance(value, bytes) else (value or '')


def _fingerprint(path):
    path = Path(path)
    try:
        return {'path': str(path), 'present': path.is_file(),
                'sha256': sha256(path) if path.is_file() else None}
    except OSError as error:
        return {'path': str(path), 'present': False, 'sha256': None,
                'error': type(error).__name__ + ': ' + str(error)}


def _input_checks(out, manifest):
    rows = []
    for item in manifest.get('generated_inputs', []):
        path = (out / item['path']).resolve()
        if not path.is_relative_to(out):
            raise ValueError('GENERATED_INPUT_OUTSIDE_RUN: ' + item['path'])
        actual = _fingerprint(path)
        actual.update(expected_sha256=item['sha256'], matches=actual['sha256'] == item['sha256'])
        rows.append(actual)
    return rows


def _resource_checks(resources):
    result = []
    for item in resources:
        actual = _fingerprint(item['path'])
        expected = item.get('sha256')
        actual.update(repository_path=item['repository_path'], expected_sha256=expected,
                      matches=expected is not None and actual['sha256'] == expected)
        result.append(actual)
    return result


def _envelope_problems(value, manifest, nonce):
    """Bind actual events to this exact generated run; leave semantic analysis separate."""
    problems = []
    identity = manifest['identity']
    if value.get('run_id') != identity['run_id'] or value.get('nonce') != nonce:
        return ['COLLECTOR_ENVELOPE_IDENTITY_MISMATCH']
    events = value.get('events')
    if not isinstance(events, list) or not events:
        return ['NATIVE_EVENT_LIST_EMPTY']
    sequence = 0
    for event in events:
        if not isinstance(event, dict):
            problems.append('NATIVE_EVENT_NOT_OBJECT')
            break
        if any(event.get(key) != identity[key] for key in ('run_id', 'build_id', 'source_commit', 'fixture_digest')):
            problems.append('NATIVE_EVENT_IDENTITY_MISMATCH')
            break
        current = event.get('sequence')
        if not isinstance(current, (int, float)) or isinstance(current, bool) or current != sequence + 1:
            problems.append('NATIVE_EVENT_SEQUENCE_NOT_EXACT')
            break
        sequence = current
    starts = [e for e in events if isinstance(e, dict) and e.get('event') == 'suite_begin']
    ends = [e for e in events if isinstance(e, dict) and e.get('event') == 'suite_end']
    if len(starts) != 1 or len(ends) != 1:
        problems.append('EXACT_SUITE_START_END_MISSING')
    elif events.index(starts[0]) >= events.index(ends[0]):
        problems.append('SUITE_END_PRECEDES_START')
    else:
        fields = starts[0].get('fields', {})
        version = fields.get('version', fields.get('player'))
        player_type = fields.get('player_type', fields.get('playerType'))
        if version != value.get('version') or player_type != value.get('player_type'):
            problems.append('RUNTIME_IDENTITY_DISAGREES_WITH_SUITE')
    expected = {r['case_id'] for r in manifest['cases']}
    for marker in ('case_begin', 'case_end'):
        found = [e.get('case_id') for e in events if isinstance(e, dict) and e.get('event') == marker]
        if set(found) != expected or len(found) != len(expected):
            problems.append('EXACT_CASE_SET_MISSING_' + marker)
    return problems


def run_native(repo, lane, scope, player, output, authorization_ref, timeout=300, resources=None):
    # Validate ownership before writing even a failure receipt. Never overwrite an earlier run.
    repo = Path(repo).resolve()
    out = Path(output).resolve()
    allowed = repo / 'tmp/cfn-503'
    if not out.is_relative_to(allowed) or out == allowed:
        raise ValueError('OUTPUT_MUST_BE_UNIQUE_CHILD_OF_REPO_TMP_CFN503')
    if out.exists():
        raise ValueError('OUTPUT_EXISTS: preserve original run; use a new run id')
    player = Path(player).resolve()
    run_id, nonce = uuid.uuid4().hex, uuid.uuid4().hex
    receipt = {'schema_version': 1, 'evidence_kind': 'native_attempt',
               'identity': {'run_id': run_id}, 'authorization_ref': authorization_ref,
               'lane': lane, 'scope': scope, 'attempt_started_ns': time.time_ns(),
               'player': {'path': str(player)}, 'native_started': False, 'native_completed': False,
               'first_error': None, 'secondary_errors': [], 'cleanup_errors': [],
               'resource_source_verified': False,
               'resource_source_note': 'Independent source-binding evidence is a separate mandatory decision gate; binary equality cannot supply it.',
               'production_authorized': False, 'production_qualification': 'HOLD'}
    collector = process = manifest = None
    owns_output = False
    stage = 'preflight'
    failure = None
    swf = None

    def fail_record(error, where):
        item = {'stage': where, 'type': type(error).__name__, 'message': str(error), 'time_ns': time.time_ns()}
        if receipt['first_error'] is None:
            receipt['first_error'] = item
        else:
            receipt['secondary_errors'].append(item)

    try:
        if os.name != 'nt':
            raise ValueError('WINDOWS_CS6_FP20_REQUIRED: cloud A does not run native experiments')
        if not isinstance(authorization_ref, str) or not authorization_ref.strip():
            raise ValueError('B_AUTHORIZATION_REFERENCE_REQUIRED: a reference records existing permission; it does not grant it')
        if not isinstance(timeout, (int, float)) or isinstance(timeout, bool) or not 0 < timeout <= 3600:
            raise ValueError('BOUNDED_NATIVE_TIMEOUT_REQUIRED')
        if not player.is_file():
            raise ValueError('EXPLICIT_PLAYER_MISSING')
        receipt['identity'].update(baseline_guard(repo))
        receipt['player']['sha256'] = sha256(player)
        collector = Collector(run_id, nonce, out / 'raw-native.json', timeout)
        stage = 'prepare'
        manifest = prepare(repo, out, lane, scope, run_id, collector.port, nonce, resources=resources)
        owns_output = True
        receipt['identity'] = manifest['identity']
        receipt['manifest_sha256'] = sha256(out / 'manifest.json')
        build = manifest['build']
        swf = Path(build['swf'])
        receipt['compile_target'] = build['xfl']
        receipt['swf'] = {'path': str(swf)}
        receipt['resources'] = build.get('resources', [])
        receipt['resource_map'] = manifest.get('resource_map')
        receipt['resources_before'] = _resource_checks(receipt['resources'])
        evidence = out / 'evidence'
        evidence.mkdir()
        _persist(out / 'receipt.json', receipt)
        if not all(r['matches'] for r in receipt['resources_before']):
            raise ValueError('RSL_MISSING_OR_CHANGED_SINCE_PREPARATION')

        stage = 'compile'
        command = ['powershell.exe', '-NoProfile', '-InputFormat', 'None', '-ExecutionPolicy', 'Bypass',
                   '-File', str(PACKAGE / 'tools/compile-native.ps1'), '-RepoRoot', str(repo),
                   '-ManifestPath', str(out / 'manifest.json'), '-EvidenceDirectory', str(evidence),
                   '-TimeoutSeconds', '600', '-LockWaitSeconds', '300']
        receipt['compile_started_ns'] = time.time_ns()
        _persist(out / 'receipt.json', receipt)
        try:
            # The wrapper keeps the canonical repository mutex through evidence copies.
            # Budget includes all bounded lock queues plus canonical compile time.
            compiled = subprocess.run(command, cwd=repo, text=True, capture_output=True,
                                      timeout=1620, encoding='utf8', errors='replace')
        except subprocess.TimeoutExpired as error:
            (evidence / 'compile.stdout.txt').write_text(_text(error.stdout), encoding='utf8')
            (evidence / 'compile.stderr.txt').write_text(_text(error.stderr), encoding='utf8')
            receipt['compile_timeout_uncertain'] = True
            # Never copy shared diagnostics outside their owner lock or auto-clear an uncertainty marker.
            raise RuntimeError('ATOMIC_COMPILE_WRAPPER_TIMEOUT: preserve canonical state and inspect the first attempt') from error
        (evidence / 'compile.stdout.txt').write_text(compiled.stdout, encoding='utf8')
        (evidence / 'compile.stderr.txt').write_text(compiled.stderr, encoding='utf8')
        receipt['compile_exit'] = compiled.returncode
        receipt['compile_completed_ns'] = time.time_ns()
        atomic_path = evidence / 'compile-receipt.json'
        if not atomic_path.is_file():
            raise ValueError('ATOMIC_COMPILER_RECEIPT_MISSING: ' + compiled.stderr[:500])
        atomic = read_json(atomic_path)
        receipt['atomic_compile'] = atomic
        receipt['atomic_compile_sha256'] = sha256(atomic_path)
        if atomic.get('schema') != 'cfn503.atomic-compile.v1' or atomic.get('run_id') != run_id:
            raise ValueError('ATOMIC_COMPILER_RECEIPT_IDENTITY_MISMATCH')
        if Path(atomic['target']).resolve() != Path(build['xfl']).resolve() or Path(atomic['swf_path']).resolve() != swf.resolve():
            raise ValueError('ATOMIC_COMPILER_TARGET_MISMATCH')
        if atomic.get('manifest_sha256') != receipt['manifest_sha256']:
            raise ValueError('COMPILE_MANIFEST_IDENTITY_CHANGED')
        if compiled.returncode or atomic.get('status') != 'COMPILED':
            raise ValueError('CS6_COMPILE_INCONCLUSIVE: ' + str(atomic.get('first_error') or compiled.stderr[:500]))
        if not all(atomic.get(key) is True for key in ('compiler_errors_fresh', 'compiler_zero_zero',
                    'evidence_captured_under_repository_mutex', 'compiler_binding_unchanged', 'compile_entry_unchanged')):
            raise ValueError('ATOMIC_COMPILER_PROOF_INCOMPLETE')
        diagnostics = [r for r in atomic['diagnostics'] if r['name'] == 'compiler_errors.txt']
        errors = evidence / 'compiler_errors.txt'
        if len(diagnostics) != 1 or not errors.is_file() or sha256(errors) != diagnostics[0]['sha256']:
            raise ValueError('COPIED_COMPILER_DIAGNOSTICS_CHANGED')
        if not re.fullmatch(r'\s*0\s+[^,\r\n]+,\s*0\s+[^,\r\n]+\s*', errors.read_text(encoding='utf-8-sig')):
            raise ValueError('COPIED_COMPILER_SUMMARY_NOT_EXACT_ZERO_ZERO')
        receipt['compiler_zero_zero'] = True
        receipt['compiler_errors_sha256'] = sha256(errors)
        receipt['compiler'] = atomic['compiler']
        receipt['swf'].update(sha256=atomic['swf']['sha256'], bytes=atomic['swf']['bytes'])
        receipt['generated_inputs_before'] = _input_checks(out, manifest)
        receipt['generated_inputs_verified'] = bool(receipt['generated_inputs_before']) and all(r['matches'] for r in receipt['generated_inputs_before'])
        if not receipt['generated_inputs_verified'] or not swf.is_file() or sha256(swf) != receipt['swf']['sha256']:
            raise ValueError('COMPILED_OR_GENERATED_IDENTITY_NOT_PROVEN')
        if sha256(player) != receipt['player']['sha256']:
            raise ValueError('PLAYER_CHANGED_BEFORE_LAUNCH')

        stage = 'function_size_guard'
        guard = repo / 'tools/swf-function-sizes.js'
        if not guard.is_file():
            raise ValueError('SWF_FUNCTION_SIZE_GUARD_MISSING')
        checked = subprocess.run(['node', str(guard), str(swf), '--max', '60000', '--top', '15'],
                                 cwd=repo, capture_output=True, text=True, timeout=60, encoding='utf8', errors='replace')
        (evidence / 'function-sizes.txt').write_text(checked.stdout + checked.stderr, encoding='utf8')
        receipt['function_size_exit'] = checked.returncode
        if checked.returncode:
            raise ValueError('SWF_FUNCTION_BUDGET_FAILED')
        stage = 'native_execution'
        collector.start()
        process = subprocess.Popen([str(player), str(swf)], cwd=repo, stdin=subprocess.DEVNULL)
        receipt['native_started'] = True
        receipt['player']['pid'] = process.pid
        receipt['native_started_ns'] = time.time_ns()
        _persist(out / 'receipt.json', receipt)
        collector.done.wait(timeout + 5)
        receipt['collector_error'] = collector.error
        receipt['collector_rejected_connections'] = getattr(collector, 'rejected_connections', 0)
        if collector.envelope is None:
            raise ValueError(collector.error or 'NATIVE_COMPLETION_ABSENT')
        stage = 'native_identity'
        receipt['raw_native_sha256'] = sha256(out / 'raw-native.json')
        receipt['native_identity_problems'] = _envelope_problems(collector.envelope, manifest, nonce)
        if receipt['native_identity_problems']:
            raise ValueError('; '.join(receipt['native_identity_problems']))
        receipt['native_completed'] = True
        receipt['observed_version'] = collector.envelope.get('version')
        receipt['observed_player_type'] = collector.envelope.get('player_type')
        fp20 = re.match(r'^WIN 20,', str(receipt['observed_version'])) is not None
        standalone = str(receipt['observed_player_type']).lower() == 'standalone'
        receipt['evidence_kind'] = 'native_fp20' if fp20 and standalone else 'native_other_version_or_host'
    except Exception as error:
        failure = error
        fail_record(error, stage)
        receipt['evidence_kind'] = 'native_environment_inconclusive'
    finally:
        if collector is not None:
            try:
                collector.close()
                receipt['collector_closed'] = True
            except Exception as error:
                receipt['cleanup_errors'].append('collector: ' + str(error))
        # Only the Popen handle created by this attempt is controlled. No foreign player/CS6 operations.
        if process is not None:
            try:
                if process.poll() is None:
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.terminate()
                        process.wait(timeout=10)
                        receipt['owned_player_terminated_after_evidence'] = True
                receipt['player']['exit_code'] = process.poll()
            except Exception as error:
                receipt['cleanup_errors'].append('owned player: ' + str(error))
        stage = 'post_run_identity'
        try:
            receipt['player_after'] = _fingerprint(player)
            receipt['player_unchanged'] = receipt['player_after']['sha256'] == receipt['player'].get('sha256') and receipt['player'].get('sha256') is not None
            if swf is not None:
                receipt['swf_after'] = _fingerprint(swf)
                receipt['swf_unchanged'] = receipt['swf_after']['sha256'] == receipt['swf'].get('sha256') and receipt['swf'].get('sha256') is not None
            if manifest is not None:
                receipt['generated_inputs_after'] = _input_checks(out, manifest)
                receipt['generated_inputs_unchanged'] = bool(receipt['generated_inputs_after']) and all(r['matches'] for r in receipt['generated_inputs_after'])
                receipt['resources_after'] = _resource_checks(receipt['resources'])
                receipt['resources_unchanged'] = all(r['matches'] for r in receipt['resources_after'])
                receipt['manifest_unchanged'] = sha256(out / 'manifest.json') == receipt['manifest_sha256']
                after = baseline_guard(repo)
                receipt['repository_after'] = after
                receipt['repository_identity_unchanged'] = all(after[k] == manifest['identity'][k]
                    for k in ('source_commit', 'source_tree', 'baseline_commit', 'baseline_tree', 'fixture_digest'))
            if receipt.get('compiler') is not None:
                receipt['compiler_after'] = _fingerprint(receipt['compiler']['path'])
                receipt['compiler_unchanged'] = receipt['compiler_after']['sha256'] == receipt['compiler']['sha256']
            if receipt['native_started']:
                keys = ('player_unchanged', 'swf_unchanged', 'generated_inputs_unchanged', 'resources_unchanged',
                        'manifest_unchanged', 'repository_identity_unchanged', 'compiler_unchanged')
                if not all(receipt.get(k) is True for k in keys):
                    raise ValueError('POST_RUN_IDENTITY_CHANGED_OR_UNPROVEN: ' + ','.join(k for k in keys if receipt.get(k) is not True))
        except Exception as error:
            fail_record(error, stage)
            if failure is None:
                failure = error
            receipt['evidence_kind'] = 'native_environment_inconclusive'
        if receipt['cleanup_errors']:
            error = RuntimeError('OWNED_RESOURCE_CLEANUP_INCOMPLETE: ' + '; '.join(receipt['cleanup_errors']))
            fail_record(error, 'cleanup')
            if failure is None:
                failure = error
            receipt['evidence_kind'] = 'native_environment_inconclusive'
        receipt['native_finished_ns'] = time.time_ns()
        try:
            # prepare() creates its own directory. After a partial failure only its
            # exact run-id file proves ownership; a competing attempt is never overwritten.
            if not owns_output:
                if out.exists():
                    identity_path = out / 'identity.json'
                    owns_output = identity_path.is_file() and read_json(identity_path).get('run_id') == run_id
                else:
                    out.mkdir(parents=True, exist_ok=False)
                    owns_output = True
            if not owns_output:
                raise ValueError('FAILURE_RECEIPT_OUTPUT_OWNERSHIP_UNPROVEN: existing attempt preserved')
            _persist(out / 'receipt.json', receipt)
        except Exception as error:
            # A receipt IO error cannot replace the compile/runtime first cause.
            fail_record(error, 'receipt_write')
            if failure is None:
                failure = error
    if failure is not None:
        raise failure
    return receipt
