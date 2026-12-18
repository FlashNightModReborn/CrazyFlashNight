"""Read the live skill definition and XFL frame scripts without an XML dependency."""
import json
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
skills = ET.parse(ROOT / "data/skills/skills.xml")
skill, = [s for s in skills.findall("Skill")
          if s.get("id") == "57" or s.findtext("Name") == "能量盾"]
fields = ("Name", "Type", "UnlockLevel", "MaxLevel", "UnlockSP", "UpgradeSP", "CD", "MP")
config = {"id": skill.get("id"), **{k: skill.findtext(k) for k in fields}}

xfl = ET.parse(ROOT / "flashswf/arts/things0/LIBRARY/容器/技能容器/技能容器-能量盾.xml")
# XFL indices are zero based. The child onClipEvent(load) follows the cast frame.
cast, = xfl.findall(".//{*}DOMFrame[@index='8']/{*}Actionscript/{*}script")
shot, = xfl.findall(".//{*}DOMFrame[@index='9']/{*}elements/{*}DOMSymbolInstance/{*}Actionscript/{*}script")
print(json.dumps(dict(config=config, cast=cast.text, shot=shot.text)))
