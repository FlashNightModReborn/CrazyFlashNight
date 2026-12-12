"""Read-only checks for the two libraries' independent surface imports.

Inject a changed byte stream into the normal production readers. Never write
damaged data into either live XFL or the mounted shared library.
"""
from contextlib import contextmanager, redirect_stdout
from importlib.util import module_from_spec, spec_from_file_location
import io
from pathlib import Path
import unittest
from unittest.mock import patch


HERE = Path(__file__).resolve().parent


def load(family):
    name = 'cf6-' + family + '-assets'
    spec = spec_from_file_location(name, HERE.parent/name/'build.py')
    mod = module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


HEAD = load('headbot')
ELDER = load('elder')


@contextmanager
def drift(path):
    actual = Path.read_bytes

    def edited(self):
        data = actual(self)
        return data + b'\n' if self == path else data

    with (patch.object(Path, 'read_bytes', edited),
          patch.object(Path, 'write_bytes', side_effect=AssertionError('unexpected binary write')),
          patch.object(Path, 'write_text', side_effect=AssertionError('unexpected text write')),
          redirect_stdout(io.StringIO())):
        yield


class SurfaceGuards(unittest.TestCase):
    def test_edited_leaf_and_non_art_are_protected(self):
        for owner, parts in [(HEAD, ('分件/929', '动作/悬浮')),
                             (ELDER, ('分件/989', '变身/角色演出'))]:
            for name in parts:
                file = owner.OWNER/'LIBRARY'/owner.PREFIX/(name + '.xml')
                with self.subTest(file=file), drift(file):
                    with self.assertRaisesRegex(ValueError, 'sha256 drift'):
                        owner.check()
                    with patch.object(owner, 'build_symbols', side_effect=AssertionError('unexpected rebuild')):
                        with self.assertRaisesRegex(RuntimeError, 'sha256 drift'):
                            owner.import_surface()

    def test_private_edit_is_local(self):
        for source, owner, untouched in [(HEAD.surface.SOURCE, HEAD, ELDER),
                                         (ELDER.surface.PLATES['robot'], ELDER, HEAD)]:
            with self.subTest(source=source), drift(source):
                with self.assertRaisesRegex(ValueError, 'Generator'):
                    owner.check()
                untouched.check()

    def test_shared_contour_changes_stale_both_libraries(self):
        with drift(HERE/'contour.py'):
            for module in (HEAD, ELDER):
                with self.subTest(module=module.ANCHOR), self.assertRaisesRegex(ValueError, 'Generator'):
                    module.check()

    def test_missing_shared_mount_rejected_before_assembly(self):
        for owner in (HEAD, ELDER):
            with (self.subTest(owner=owner.ANCHOR),
                  patch.object(owner, 'shared_mount_present', return_value=False),
                  patch.object(owner, 'build_symbols', side_effect=AssertionError('unexpected rebuild'))):
                with self.assertRaisesRegex(ValueError, 'shared'):
                    owner.check()
                with self.assertRaisesRegex(ValueError, 'shared'):
                    owner.import_surface()


if __name__ == '__main__':
    unittest.main()
