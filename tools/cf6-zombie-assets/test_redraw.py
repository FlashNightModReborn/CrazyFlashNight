"""Read-only regressions for the twenty live graphics and shared female head."""
import unittest
from unittest.mock import patch

from lxml import etree as ET
import redraw as art


class BodyArtTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.inputs, cls.files, cls.rows = art.plan()

    def test_reproduction(self):
        self.assertEqual(len(self.rows), 21)
        self.assertEqual(len({p for p in self.inputs if p.suffix == '.svg'}), 20)
        for p, data in self.files.items():
            self.assertEqual(self.inputs[p], data, str(p))

    def test_shared_graphics(self):
        refs = []
        for p, data in self.files.items():
            if p.suffix != '.xml':
                continue
            root = ET.fromstring(data)
            self.assertEqual(root.get('symbolType'), 'graphic')
            self.assertEqual(len(root.findall('.//x:DOMFrame', art.NS)), 1)
            self.assertFalse(root.findall('.//x:DOMBitmapInstance', art.NS))
            self.assertFalse(root.findall('.//x:DOMLayer[@layerType="mask"]', art.NS))
            refs.extend(root.findall('.//x:DOMSymbolInstance', art.NS))
            if root.get('name') != art.HEAD:
                self.assertTrue(root.findall('.//x:Edge', art.NS), p)
        self.assertEqual([r.get('libraryItemName') for r in refs], [art.HEAD+'母版'])
        matrix = refs[0].find('x:matrix/x:Matrix', art.NS)
        self.assertEqual((float(matrix.get('tx')), float(matrix.get('ty'))), (-186.2, -175.85))

    def test_manual_change_rejected(self):
        target = art.LIB / (art.MALE + '393-脚靴.xml')
        read = type(target).read_bytes
        def change(path):
            raw = read(path)
            return raw + b' ' if path == target else raw
        with patch.object(type(target), 'read_bytes', change):
            with self.assertRaisesRegex(ValueError, 'Unrecorded native edit'):
                art.plan()


if __name__ == '__main__':
    unittest.main()
