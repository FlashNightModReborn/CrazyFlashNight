"""Cloud negative controls; synthetic CS6 receipts never constitute native evidence."""
import copy
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import asloader_settings_compat as compat
import asloader_artifact_set as artifact
from asloader_toolchain import identity

ROOT = Path(__file__).resolve().parents[1]
DOTNET = os.environ.get('CF7_DOTNET_EXE') or shutil.which('dotnet')


def fixture(root):
    files = {compat.SCHEMA_SOURCE: (ROOT/compat.SCHEMA_SOURCE).read_bytes(),
             compat.BOOTSTRAP_SOURCE: (ROOT/compat.BOOTSTRAP_SOURCE).read_bytes().replace(b'\r\n', b'\n')}
    records = {'resident': {'fixture.as': 'a'*64},
               'shared': {compat.SCHEMA_SOURCE: artifact.sha(files[compat.SCHEMA_SOURCE])},
               'boot': {compat.BOOTSTRAP_SOURCE: artifact.sha(files[compat.BOOTSTRAP_SOURCE])}}
    captured = compat.capture(files, records)
    run = '20261219T000000Z-' + 'e'*32
    modules = {}
    for name, file in [('resident', 'asLoader.swf'), ('shared', 'asLoaderShared.swf'), ('boot', 'asLoaderLogic.swf')]:
        raw = ('synthetic-not-a-native-SWF:' + name).encode()
        write(root/'scripts'/file, raw)
        proof = {'run': run, 'module': name, 'sha256': artifact.sha(raw), 'buildKey': 'b'*64,
                 'compilerErrors': 0, 'compilerWarnings': 0, 'retry32K': 0,
                 'compilerSha256': 'c'*64, 'outputSha256': 'd'*64, 'consoleSha256': 'e'*64,
                 'effectiveInputsSha256': identity(records[name])}
        modules[name] = {'sha256': artifact.sha(raw), 'buildKey': 'b'*64,
                         'origin': {'proof': proof, 'proofHash': identity(proof)}}
    record = {'sourceSnapshotId': 'a'*64, 'modules': modules}
    write(root/'lab/runs'/run/'effective-inputs.json', json.dumps(records).encode())
    status = {'active': record, 'installed': {k: v['sha256'] for k, v in modules.items()}}
    with patch.object(artifact, 'read_status', return_value=status):
        evidence = compat.export(root, root/'lab', record, records, captured, lambda *args: True)
    return files, records, captured, record, status, evidence


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


class CompileEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.files, self.records, self.captured, self.record, self.status, self.evidence = fixture(self.root)

    def test_frozen_schema_is_captured_with_unique_real_owner(self):
        self.assertEqual(self.captured['contract']['canonicalSchema'], 2)
        self.assertEqual(self.captured['contract']['receiptSchema'], 1)
        self.assertEqual(self.captured['compiledInputs']['schema']['module'], 'shared')
        self.assertEqual(set(self.evidence['modules']), {'resident', 'shared', 'boot'})
        self.assertNotIn('target', json.dumps(self.evidence))

    def test_missing_or_ambiguous_compiled_owner_is_rejected(self):
        for mode in ('missing', 'duplicate', 'stub'):
            rows = copy.deepcopy(self.records)
            if mode == 'duplicate': rows['resident'][compat.SCHEMA_SOURCE] = rows['shared'][compat.SCHEMA_SOURCE]
            elif mode == 'stub': rows['shared'][compat.SCHEMA_SOURCE] = '0'*64
            else: del rows['shared'][compat.SCHEMA_SOURCE]
            with self.subTest(mode=mode), self.assertRaisesRegex(ValueError, 'compiled owner'):
                compat.capture(self.files, rows)

    def test_legacy_schema_cannot_be_signed_as_current(self):
        files = dict(self.files)
        files[compat.SCHEMA_SOURCE] = b'\xef\xbb\xbfclass SettingsCanonicalSchema {}'
        with self.assertRaisesRegex(ValueError, 'Missing generated'):
            compat.capture(files, self.records)

    def test_original_compile_inputs_and_logs_are_required_for_reuse(self):
        with patch.object(artifact, 'read_status', return_value=self.status):
            with self.assertRaisesRegex(ValueError, 'Unverified original'):
                compat.export(self.root, self.root/'lab', self.record, self.records, self.captured, lambda *args: False)
            changed = copy.deepcopy(self.records)
            changed['shared'][compat.SCHEMA_SOURCE] = '0'*64
            with self.assertRaisesRegex(ValueError, 'provenance mismatch'):
                compat.export(self.root, self.root/'lab', self.record, changed, self.captured, lambda *args: True)

    def test_set_change_cannot_gain_new_proof(self):
        changed = copy.deepcopy(self.status)
        changed['installed']['boot'] = '0'*64
        with patch.object(artifact, 'read_status', return_value=changed), self.assertRaisesRegex(ValueError, 'set changed'):
            compat.export(self.root, self.root/'lab', self.record, self.records, self.captured, lambda *args: True)


@unittest.skipUnless(DOTNET, 'requires the existing .NET 10 SDK for real managed PE fixtures')
class ActualManagedArtifactTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.tmp.name).resolve()
        frozen, _, _, _, _, cls.evidence = fixture(cls.root)
        for relative, data in frozen.items(): write(cls.root/relative, data)
        cls.schema = (ROOT/'launcher/src/Save/SettingsCanonical.Schema.cs').read_bytes()
        write(cls.root/'launcher/src/Save/SettingsCanonical.Schema.cs', cls.schema)
        cls.handshake = (b'namespace CF7Launcher.Guardian;\npublic partial class GameLaunchFlow {\n'
                         b'    internal const int SaveStoreProtocol = 1;\n}\n')
        write(cls.root/'launcher/src/Guardian/GameLaunchFlow.SettingsRecovery.cs', cls.handshake)
        write(cls.root/'managed/Store.cs', cls.handshake)
        for rel, data in {
            'bootstrap.html': '<script src="bootstrap-main.js"></script>',
            'overlay.html': '<script src="modules/panels-lazy-registry.js"></script>',
            'bootstrap-main.js': '// synthetic known-current Web',
            'modules/panels-lazy-registry.js': "Panels.registerLazy('settings',['modules/settings-runtime.js'],noop);",
            'modules/settings-runtime.js': '// synthetic known-current settings'
        }.items(): write(cls.root/'launcher/web'/rel, data.encode())
        subprocess.run(['git', 'init', '-q', str(cls.root)], check=True, capture_output=True)
        subprocess.run(['git', '-C', str(cls.root), 'add', compat.OUTPUT, 'launcher', compat.SCHEMA_SOURCE, compat.BOOTSTRAP_SOURCE], check=True, capture_output=True)
        subprocess.run(['git', '-C', str(cls.root), '-c', 'user.name=CF7 fixture', '-c', 'user.email=fixture@example.invalid',
                        'commit', '-qm', 'synthetic frozen settings inputs'], check=True, capture_output=True)
        cls.commit = subprocess.check_output(['git', '-C', str(cls.root), 'rev-parse', 'HEAD'], text=True).strip()
        project = cls.root/'managed/Core.csproj'
        write(project, b'<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework><AssemblyName>CRAZYFLASHER7MercenaryEmpire.Core</AssemblyName></PropertyGroup></Project>')
        write(cls.root/'managed/Schema.cs', cls.schema)
        built = subprocess.run([DOTNET, 'build', str(project), '-c', 'Release', '-o', str(cls.root/'runtime'), '--nologo'], capture_output=True, text=True, timeout=120)
        if built.returncode: raise AssertionError(built.stdout + built.stderr)
        cls.pe = (cls.root/'runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll').read_bytes()
        write(cls.root/'managed/Schema.cs', cls.schema.replace(b'CanonicalSchema = 2;', b'CanonicalSchema = 1;'))
        old_build = subprocess.run([DOTNET, 'build', str(project), '-c', 'Release', '-o', str(cls.root/'old-runtime'), '--nologo'], capture_output=True, text=True, timeout=120)
        if old_build.returncode: raise AssertionError(old_build.stdout + old_build.stderr)
        cls.old_pe = (cls.root/'old-runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll').read_bytes()
        # Pre-cutover Host has exactly the current settings constants.
        write(cls.root/'managed/Schema.cs', cls.schema)
        (cls.root/'managed/Store.cs').unlink()
        legacy = subprocess.run([DOTNET, 'build', str(project), '-c', 'Release', '-o', str(cls.root/'legacy'), '--nologo'],
                                capture_output=True, text=True, timeout=120)
        if legacy.returncode: raise AssertionError(legacy.stdout + legacy.stderr)
        cls.legacy_pe = (cls.root/'legacy/CRAZYFLASHER7MercenaryEmpire.Core.dll').read_bytes()
        cls.payload = cls.root/'payload'
        shutil.copytree(cls.root/'launcher', cls.payload/'launcher')
        shutil.copytree(cls.root/'scripts', cls.payload/'scripts')
        shutil.copytree(cls.root/'runtime', cls.payload/'runtime')

    @classmethod
    def tearDownClass(cls): cls.tmp.cleanup()

    def run_gate(self, revision=None):
        return subprocess.run([DOTNET, 'run', str(ROOT/'tools/assert-settings-compat.cs'), '--',
            str(self.root), str(self.payload), str(self.payload), *([revision] if revision else [])], capture_output=True, text=True, timeout=120)

    def test_actual_managed_pe_and_compiled_receipt_accept_matching_artifacts(self):
        result = self.run_gate()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_actual_old_swf_rejects_current_json(self):
        file = self.payload/'scripts/asLoaderLogic.swf'
        old = file.read_bytes()
        try:
            file.write_bytes(b'older uncompiled artifact')
            result = self.run_gate()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Actual SWF differs', result.stderr)
        finally: file.write_bytes(old)

    def test_actual_old_core_is_rejected_with_new_swf_evidence(self):
        file = self.payload/'runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll'
        try:
            file.write_bytes(self.old_pe)
            result = self.run_gate()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('protocol_mismatch', result.stderr)
        finally: file.write_bytes(self.pe)

    def test_current_settings_without_a_store_handshake_cannot_ship(self):
        file = self.payload/'runtime/CRAZYFLASHER7MercenaryEmpire.Core.dll'
        try:
            file.write_bytes(self.legacy_pe)
            result = self.run_gate()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('save store protocol', result.stderr)
        finally: file.write_bytes(self.pe)

    def test_frozen_host_protocol_is_not_inferred_from_settings(self):
        source = self.root/'launcher/src/Guardian/GameLaunchFlow.SettingsRecovery.cs'
        try:
            source.write_bytes(self.handshake.replace(b'Protocol = 1', b'Protocol = 2'))
            result = self.run_gate()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('save store protocol', result.stderr)
        finally: source.write_bytes(self.handshake)

    def test_wrong_or_missing_capability_and_fingerprint_reject(self):
        file = self.payload/compat.OUTPUT
        original = file.read_bytes()
        for field, value in [('canonicalSchema', 1), ('canonicalSchema', 99), ('contractFingerprint', '0'*64)]:
            changed = copy.deepcopy(self.evidence)
            changed['contract'][field] = value
            try:
                file.write_bytes(artifact.json_bytes(changed))
                (self.root/compat.OUTPUT).write_bytes(file.read_bytes())
                subprocess.run(['git', '-C', str(self.root), 'add', compat.OUTPUT], check=True, capture_output=True)
                result = self.run_gate()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('protocol_mismatch', result.stderr)
            finally:
                file.write_bytes(original)
                (self.root/compat.OUTPUT).write_bytes(original)
                subprocess.run(['git', '-C', str(self.root), 'add', compat.OUTPUT], check=True, capture_output=True)

    def test_missing_compile_receipt_fails_closed(self):
        file = self.payload/compat.OUTPUT
        original = file.read_bytes()
        try:
            file.unlink()
            result = self.run_gate()
            self.assertNotEqual(result.returncode, 0)
        finally: file.write_bytes(original)

    def test_changed_bootstrap_same_contract_is_rejected_and_crlf_is_equivalent(self):
        source = self.root/compat.BOOTSTRAP_SOURCE
        original = source.read_bytes()
        try:
            source.write_bytes(original + b'// newer handshake, unchanged schema\n')
            result = self.run_gate()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Compiled settings input differs', result.stderr)
            source.write_bytes(original.replace(b'\n', b'\r\n'))
            result = self.run_gate()
            self.assertEqual(result.returncode, 0, result.stderr)
        finally: source.write_bytes(original)

    def test_uncompiled_placeholder_and_untracked_receipt_fail_closed(self):
        file = self.payload/compat.OUTPUT
        source = self.root/compat.OUTPUT
        original = file.read_bytes()
        placeholder = b'{"schema":"cf7-asloader-settings-compatibility.v1","state":"uncompiled"}\n'
        try:
            file.write_bytes(placeholder)
            result = self.run_gate()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('tracked frozen input', result.stderr)
            source.write_bytes(placeholder)
            subprocess.run(['git', '-C', str(self.root), 'add', compat.OUTPUT], check=True, capture_output=True)
            result = self.run_gate()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Missing supported CS6', result.stderr)
        finally:
            file.write_bytes(original)
            source.write_bytes(original)
            subprocess.run(['git', '-C', str(self.root), 'add', compat.OUTPUT], check=True, capture_output=True)

    def test_old_web_is_rejected_but_coherent_ordinary_web_update_passes(self):
        file = self.payload/'launcher/web/bootstrap-main.js'
        source = self.root/'launcher/web/bootstrap-main.js'
        original = file.read_bytes()
        try:
            file.write_bytes(b'old number-only quota consumer')
            result = self.run_gate()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Web consumer differs', result.stderr)
            source.write_bytes(file.read_bytes())
            result = self.run_gate()
            self.assertEqual(result.returncode, 0, result.stderr)
        finally:
            file.write_bytes(original)
            source.write_bytes(original)

    def test_coherent_tag_ignores_newer_worktree_but_rejects_bad_payload(self):
        source = self.root/'launcher/web/bootstrap-main.js'
        swf = self.payload/'scripts/asLoaderLogic.swf'
        original_source, original_swf = source.read_bytes(), swf.read_bytes()
        try:
            source.write_bytes(b'newer worktree Web; tag has its own frozen consumers')
            current = self.run_gate()
            self.assertNotEqual(current.returncode, 0)
            tagged = self.run_gate(self.commit)
            self.assertEqual(tagged.returncode, 0, tagged.stderr)
            swf.write_bytes(b'incorrect tag SWF')
            tagged = self.run_gate(self.commit)
            self.assertNotEqual(tagged.returncode, 0)
            self.assertIn('Actual SWF differs', tagged.stderr)
        finally:
            source.write_bytes(original_source)
            swf.write_bytes(original_swf)


if __name__ == '__main__': unittest.main()
