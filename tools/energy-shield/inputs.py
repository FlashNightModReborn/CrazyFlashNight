"""Read the live skill definition and XFL frame scripts without an XML dependency."""
import json
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
skills = ET.parse(ROOT / "data/skills/skills.xml")
fields = ("Name", "Type", "UnlockLevel", "MaxLevel", "UnlockSP", "UpgradeSP", "CD", "MP")


def read_config(skill_id, name):
    skill, = [s for s in skills.findall("Skill")
              if s.get("id") == skill_id or s.findtext("Name") == name]
    return {"id": skill.get("id"), **{k: skill.findtext(k) for k in fields}}


def read_container(filename):
    xfl = ET.parse(ROOT / ("flashswf/arts/things0/LIBRARY/容器/技能容器/" + filename))
    # XFL indices are zero based. The child onClipEvent(load) follows the cast frame.
    cast, = xfl.findall(".//{*}DOMFrame[@index='8']/{*}Actionscript/{*}script")
    shot, = xfl.findall(
        ".//{*}DOMFrame[@index='9']/{*}elements/{*}DOMSymbolInstance/{*}Actionscript/{*}script")
    return cast.text, shot.text


cast, shot = read_container("技能容器-能量盾.xml")
new_cast, new_shot = read_container("技能容器-新能量盾.xml")
print(json.dumps(dict(
    config=read_config("57", "能量盾"), cast=cast, shot=shot,
    newConfig=read_config("99", "新能量盾"), newCast=new_cast, newShot=new_shot,
)))
