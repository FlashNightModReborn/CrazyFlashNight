import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from xml.etree import ElementTree as ET

if __package__:
    from .equipment import load_multipliers
else:
    from equipment import load_multipliers


def blade(data, tiers="", name="内部名"):
    return (f"<item><name>{name}</name><displayname>展示名</displayname><type>武器</type>"
            f"<use>刀</use><data>{data}</data>{tiers}</item>")


def table(body):
    return f"<skillmultipliers>{body}</skillmultipliers>"


class EquipmentTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.folder = self.root / "data/items"
        self.folder.mkdir(parents=True)
        self.write("list.xml", "<items>装备.xml</items><itemSets>忽略.xml</itemSets>")

    def write(self, name, body):
        (self.folder / name).write_text(f"<root>{body}</root>", encoding="utf8")

    def test_only_registered_blades_with_a_bonus(self):
        self.write("忽略.xml", blade(table("<瞬步斩>99</瞬步斩>")))
        self.write("装备.xml", blade("<power>50</power>", name="普通") * 2
                   + blade(table("<瞬步斩>9</瞬步斩>"), name="非刀").replace("<use>刀", "<use>其他")
                   + blade(table("<瞬步斩>2.5</瞬步斩><龙斩>1</龙斩><凶斩>0.9</凶斩>")))
        self.assertEqual(load_multipliers(self.root), {
            "瞬步斩": {"内部名": {"multiplier": 2.5, "source": "data/items/装备.xml", "tiers": {}}}
        })

    def test_tier_overrides_the_property_as_a_whole(self):
        tiers = ("<data_ice><power>12</power></data_ice>"
                 "<data_fire><skillmultipliers><凶斩>3</凶斩></skillmultipliers></data_fire>"
                 "<data_2><skillmultipliers/></data_2>")
        self.write("装备.xml", blade(table("<龙斩>2</龙斩>"), tiers))
        result = load_multipliers(self.root)
        self.assertEqual(result["龙斩"]["内部名"]["tiers"], {"data_ice": 2, "data_fire": 1, "data_2": 1})
        self.assertEqual(result["凶斩"]["内部名"]["tiers"], {"data_ice": 1, "data_fire": 3, "data_2": 1})
        self.assertEqual(result["凶斩"]["内部名"]["multiplier"], 1)
        self.assertEqual(json.loads(json.dumps(result, allow_nan=False)), result)

    def test_bad_values_duplicate_or_misplaced_fields(self):
        valid = table("<技能>2</技能>")
        cases = [blade(table(f"<技能>{v}</技能>")) for v in ("", "abc", "NaN", "1e999", "1_0")]
        cases += [blade(valid * 2), blade(table("<技能>2</技能><技能>3</技能>")),
                  blade(valid, "<data_2/><data_2/>"), blade("", valid), blade(valid, name=""),
                  blade("<power>1</power>") + blade(valid)]
        for body in cases:
            with self.subTest(body=body), self.assertRaises(ValueError):
                self.write("装备.xml", body)
                load_multipliers(self.root)

    def test_bad_registry(self):
        self.write("装备.xml", blade(""))
        for entries in ("", "<items>../未注册.xml</items>", "<items>缺失.xml</items>", "<items>装备.xml</items>" * 2):
            with self.subTest(entries=entries), self.assertRaises(ValueError):
                self.write("list.xml", entries)
                load_multipliers(self.root)


class RegisteredDataTests(unittest.TestCase):
    def test_current_sources_and_inheritance(self):
        # Compare the current XML directly. Intentional balance edits need no test fixture edits.
        root = Path(__file__).resolve().parents[2]
        actual = load_multipliers(root)
        self.assertTrue(actual)
        for skill, items in actual.items():
            for name, row in items.items():
                file = root / row["source"]
                item, = [it for it in ET.parse(file).findall("item") if it.findtext("name") == name]
                self.assertEqual(item.findtext("use"), "刀")
                path = "skillmultipliers/" + skill
                normal = max(1, float(item.findtext("data/" + path, "1")))
                self.assertEqual(row["multiplier"], normal)
                for key, value in row["tiers"].items():
                    tier = item.find(key)
                    expected = normal if tier.find("skillmultipliers") is None else max(1, float(tier.findtext(path, "1")))
                    self.assertEqual(value, expected)


if __name__ == "__main__":
    unittest.main()
