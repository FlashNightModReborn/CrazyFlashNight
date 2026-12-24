"""Regression tests for verifying relocated texture seeds without rebuilding CS6 assets."""
import hashlib
import json
from pathlib import PureWindowsPath
import unittest

from texture_recipe import archived_recipe


LOCAL = PureWindowsPath(r'D:\CF6\资源')
ORIGINAL = PureWindowsPath(r'C:\project with spaces\历史')
OUTPUT = PureWindowsPath(r'work\TextureSeed.xfl')


def recipe(root, png_root=None):
    def line(key, value):
        return f'var {key} = FLfile.platformPathToURI({json.dumps(str(value), ensure_ascii=False)});\n'
    return (line('target', root / OUTPUT)
            + line('png', (png_root or root) / 'seed.png')
            + line('receipt', root / 'receipt.json')
            + 'importTexture(png);\n').encode('utf8')


def record(data):
    return {'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}


class TextureRecipeTests(unittest.TestCase):
    def compare(self, archived, receipt=None):
        return archived_recipe(recipe(LOCAL), LOCAL, LOCAL / OUTPUT,
                               archived, receipt or record(archived))

    def test_matching_and_relocated(self):
        for root in (LOCAL, ORIGINAL):
            with self.subTest(root=root):
                self.assertEqual(self.compare(recipe(root)), recipe(root))

    def test_wrong_receipt_even_in_same_checkout(self):
        data = recipe(LOCAL)
        for stale in (dict(record(data), bytes=0), dict(record(data), sha256='0' * 64)):
            with self.assertRaises(ValueError):
                self.compare(data, stale)

    def test_one_consistent_root_required(self):
        for root in (PureWindowsPath('relative'), ORIGINAL / '..' / 'bad',
                     PureWindowsPath(r'\\host\share\root')):
            with self.subTest(root=root), self.assertRaises(ValueError):
                self.compare(recipe(root))
        with self.assertRaises(ValueError):
            self.compare(recipe(ORIGINAL, LOCAL))

    def test_changed_program_or_suffix_even_with_new_receipt(self):
        for old, new in ((b'importTexture', b'other'), (b'seed.png', b'other.png'),
                         (b'TextureSeed.xfl', b'Other.xfl'), (b'var target', b'var other')):
            with self.subTest(old=old), self.assertRaises(ValueError):
                self.compare(recipe(ORIGINAL).replace(old, new))


if __name__ == '__main__':
    unittest.main()
