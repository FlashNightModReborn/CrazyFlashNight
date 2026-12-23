"""Version-scoped #541 migration evidence; never a daily authoring approval.

This checks recorded identities and referenced files. It cannot run AVM1 or
certify that a human recording is genuine. No function fills PASS, overwrites an
old receipt, or promotes a runtime. The eleven + five checks belong only to this
migration acceptance, not to every later weapon edit.
"""
from pathlib import Path
import hashlib
import json
import re
import runpy
import subprocess

PATHS = runpy.run_path(str(Path(__file__).with_name('asset_paths.py')))
NATIVE_GATES = frozenset(('CS6ThreeModules','CS6Antigravity','CS6Things','freshArtifactOwnership',
    'focusedAVM1','localSoundVoices','eightWeaponsGameplay','eightWeaponsVisualAudio',
    'SbcCollisionContract','OverlayForeground','performanceABBA'))
AUDIO_GATES = frozenset(('nativeAttach','nativeStop','nativePauseResume','audition','nativeArtifactRetirement'))
SCOPE = 'CFN-541-migration-acceptance'


def demand(value, label):
    if not value:
        raise AssertionError(label)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def digest(value):
    return sha(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',',':')).encode('utf-8'))


def hash_map(value, label, count=None):
    demand(isinstance(value, dict) and value, label + ' must be a nonempty path/hash map')
    result = {}
    for path, checksum in value.items():
        name = PATHS['relative_name'](path)
        demand(name not in result, label + ' contains duplicate normalized path ' + name)
        demand(isinstance(checksum, str) and re.fullmatch('[0-9a-f]{64}', checksum), label + ' invalid SHA256 ' + name)
        result[name] = checksum
    demand(count is None or len(result) == count, label + ' requires exactly ' + str(count) + ' entries')
    return result


def read_reference(root, reference, label):
    demand(isinstance(reference, dict), label + ' requires a path and SHA256')
    values = hash_map({reference.get('path',''):reference.get('sha256')}, label, 1)
    name, checksum = next(iter(values.items()))
    path = PATHS['source_file'](root, name)
    # References are portable names inside the selected checkout/evidence run.
    demand(path.resolve().is_relative_to(Path(root).resolve()), label + ' escapes the evidence root')
    demand(path.is_file(), label + ' missing file ' + name)
    raw = path.read_bytes()
    demand(raw and sha(raw) == checksum, label + ' missing/changed bytes ' + name)
    return raw, name


def binding(receipt):
    return digest({'scope':SCOPE, 'runId':receipt['runId'],
        'candidateCommit':receipt['candidateCommit'], 'candidateTree':receipt['candidateTree'],
        'artifacts':hash_map(receipt['artifacts'], 'acceptance artifacts', 5),
        'sourceInputs':hash_map(receipt['sourceInputs'], 'acceptance source inputs')})


def verify_evidence(root, references, expected_binding, gate, verify_files):
    demand(isinstance(references, list) and references, 'missing native evidence for ' + gate)
    seen = set()
    files = 0
    for ref in references:
        if not verify_files:
            demand(isinstance(ref,dict), 'native evidence reference ' + gate)
            named=hash_map({ref.get('path',''):ref.get('sha256')}, 'native evidence reference ' + gate, 1)
            name=next(iter(named))
            demand(name not in seen, 'duplicate native evidence ' + gate)
            seen.add(name)
            continue
        raw, name = read_reference(root, ref, 'native evidence ' + gate)
        demand(name not in seen, 'duplicate native evidence ' + gate)
        seen.add(name)
        try:
            evidence = json.loads(raw.decode('utf-8-sig'))
        except (ValueError, UnicodeError) as error:
            raise AssertionError('native evidence must be a bound observation record, not a PASS string: ' + gate) from error
        demand(isinstance(evidence, dict) and evidence.get('schema') == 'cfn541-native-observation.v1', 'native observation schema ' + gate)
        demand(evidence.get('bindingSha256') == expected_binding and evidence.get('gate') == gate, 'native evidence belongs to another run/version/gate: ' + gate)
        demand(evidence.get('status') == 'PASS' and isinstance(evidence.get('observation'), str)
            and evidence['observation'].strip(), 'native observation requires an observed result ' + gate)
        attachments = evidence.get('files')
        demand(isinstance(attachments, list) and attachments, 'native observation requires captured files ' + gate)
        captured = set()
        for attachment in attachments:
            data, file = read_reference(root, attachment, 'captured native file ' + gate)
            demand(file != name and file not in captured, 'native capture must be distinct and unique ' + gate)
            demand(data.strip() not in (b'PASS', b'NOT_RUN', b'{}'), 'a bare status is not captured native evidence ' + gate)
            captured.add(file)
            files += 1
    return files


def verify_git_identity(root, receipt, inputs):
    """Allow later receipt-only commits without a self-referential Git SHA loop."""
    commit=receipt['candidateCommit']
    def git(*arguments, data=None):
        try:
            return subprocess.check_output(['git',*arguments],cwd=root,input=data,stderr=subprocess.PIPE)
        except (OSError,subprocess.CalledProcessError) as error:
            raise AssertionError('native receipt Git identity is unavailable or invalid') from error
    tree=git('rev-parse','--verify',commit+'^{tree}').decode('ascii').strip()
    demand(tree==receipt['candidateTree'], 'native receipt candidate tree does not match its Git commit')
    # Include staged/unstaged changes. Receipt/evidence metadata are intentionally
    # outside publication_inputs, so committing the retirement pointer is legal.
    changed={PATHS['relative_name'](p.decode('utf-8')) for p in
        git('diff','--no-renames','--name-only','-z',commit,'--').split(b'\0') if p}
    demand(not changed.intersection(inputs), 'native receipt source revision differs from current publication inputs')
    names=sorted(inputs)
    output=git('cat-file','--batch-check=%(objecttype)',data=(''.join(commit+':'+p+'\n' for p in names)).encode('utf-8')).decode('utf-8').splitlines()
    demand(len(output)==len(names) and all(kind=='blob' for kind in output), 'native source input missing from the declared Git commit')
    return {'candidateCommit':commit,'candidateTree':tree,
        'currentHead':git('rev-parse','HEAD').decode('ascii').strip(),
        'laterMetadataCommitsAllowed':True}


def verify_acceptance(root, reference, *, expected_outputs=None, expected_inputs=None, compare_artifacts=False):
    """Validate a selected immutable record, optionally against current inputs/SWFs.

    Daily source checks use no current comparisons for the historical carrier
    retirement record. Only the explicit native artifact gate compares the chosen
    version to current files. A later complete build gets its own receipt.
    """
    root = Path(root)
    raw, name = read_reference(root, reference, 'native acceptance receipt')
    try:
        receipt = json.loads(raw.decode('utf-8-sig'))
    except (ValueError, UnicodeError) as error:
        raise AssertionError('invalid native acceptance receipt') from error
    demand(receipt.get('schema') == 'cfn541-native-acceptance.v2'
        and receipt.get('scope') == SCOPE and receipt.get('templateOnly') is False, 'a filled version-scoped native receipt is required')
    demand(receipt.get('nativeStatus') == 'PASS' and receipt.get('releaseAllowed') is False, 'native receipt cannot self-authorize publication')
    for field in ('candidateCommit','candidateTree'):
        demand(isinstance(receipt.get(field),str) and re.fullmatch('[0-9a-f]{40}',receipt[field]), 'native receipt needs exact ' + field)
    for field in ('runId','machine','flashPlayerExactVersion','cs6ExactVersion'):
        demand(isinstance(receipt.get(field),str) and receipt[field].strip(), 'native receipt missing ' + field)
    artifacts = hash_map(receipt.get('artifacts'), 'acceptance artifacts', 5)
    inputs = hash_map(receipt.get('sourceInputs'), 'acceptance source inputs')
    bound = binding(receipt)
    demand(receipt.get('bindingSha256') == bound, 'native acceptance run binding changed')
    if expected_outputs is not None:
        outputs = [PATHS['relative_name'](p) for p in expected_outputs]
        demand(len(outputs) == len(set(outputs)) == 5 and set(artifacts) == set(outputs), 'acceptance must bind exactly the current five outputs')
    if expected_inputs is not None:
        demand(inputs == hash_map(expected_inputs, 'current source inputs'), 'accepted native source inputs changed; select a new version receipt')
    if compare_artifacts:
        if expected_inputs is None:
            current = {path:sha(PATHS['source_file'](root,path).read_bytes()) for path in inputs}
            demand(inputs == current, 'accepted native source inputs changed; select a new version receipt')
        for path, checksum in artifacts.items():
            file = PATHS['source_file'](root, path)
            demand(file.is_file() and sha(file.read_bytes()) == checksum, 'accepted native artifact changed ' + path)
    git_identity=verify_git_identity(root,receipt,inputs) if compare_artifacts else None
    captured_files = 0
    for section, names, prefix in (('nativeGates',NATIVE_GATES,'native:'), ('audio',AUDIO_GATES,'audio:')):
        matrix = receipt.get(section)
        demand(isinstance(matrix,dict) and set(matrix) == names, 'native acceptance requires exact ' + section + ' matrix')
        for gate in sorted(names):
            result = matrix[gate]
            demand(isinstance(result,dict) and result.get('status') == 'PASS', 'complete native acceptance required: ' + gate)
            demand(isinstance(result.get('reviewer'),str) and result['reviewer'].strip(), 'native evidence reviewer missing: ' + gate)
            captured_files += verify_evidence(root, result.get('evidence'), bound, prefix + gate, compare_artifacts)
    retired = receipt.get('legacyAudio',{})
    demand(retired.get('state') == 'RETIRED_AFTER_NATIVE' and retired.get('path') == 'sounds/cfx/charge.swf'
        and retired.get('sha256') == '829390cf57766a24c805273576f1d9080c9888df23533013ecc74066a4e1bfc1', 'native receipt must identify the exact retired carrier')
    return {'path':name, 'sha256':sha(raw), 'runId':receipt['runId'], 'candidateCommit':receipt['candidateCommit'],
        'candidateTree':receipt['candidateTree'], 'bindingSha256':bound, 'artifacts':artifacts,
        'sourceInputs':len(inputs), 'capturedFiles':captured_files, 'nativeExecutedByThisTool':False,
        'gitIdentity':git_identity, 'evidenceFilesVerified':compare_artifacts,
        'comparison':'CURRENT_SOURCE_AND_ARTIFACTS' if compare_artifacts else 'HISTORICAL_RECORD_ONLY'}
