"""Measure the two live XFL drivers, then use the project's v2 workbook implementation."""
from pathlib import Path
import argparse
import json
import math
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from unit_registry import preserve_unit_key

BALANCE = ROOT / "tools/cf7-balance-tool"
CENSUS = json.loads((BALANCE / "data/monster-census.json").read_bytes())
ASSETS = ROOT / "flashswf/arts/new"
UNITS = ROOT / "data/units/units.json"
PROPS = ROOT / "data/enemy_properties/天网.xml"
CONFIG = HERE / "vehicles.json"


def measure(row):
    spider = row["kind"] == "spider"
    bank = "Codex蜘蛛机甲素材" if spider else "Codex猎杀摩托素材"
    body = (ASSETS / bank / "LIBRARY" / (row["link"]+".xml")).read_text("utf-8-sig")
    assert "刚体=true;免疫击退=true;" in body
    moves = []

    def values(pattern):
        matches = re.findall(pattern, body)
        if len(matches) != 1:
            raise ValueError(f"{bank}: expected one coefficient definition for {pattern}")
        return tuple(float(v) for v in matches[0])

    def push(name, total, hits, power):
        assert hits and max(hits) <= total and min(hits) > 0
        segments = len(hits) / max(1, (max(hits)-min(hits)+1) / CENSUS["attackSegmentWindowFrames"])
        moves.append(dict(name=name, frames=total, hits=hits, power=power,
                          segments=segments, windup=min(hits)-1, tail=total-max(hits)))
    # Multi-frame contact boxes use a single latch. Count actual emissions, not pose frames.
    if spider:
        assert "this.t7Struck=true" in body
        heavy, contact, plasma = values(r"heavy\?([0-9.]+):close\?([0-9.]+):([0-9.]+)\)")
        # The workbook stores base output. Read charging modifiers separately for review.
        offline, online = values(r"b\.子弹威力\*=this\.vOffline\?([0-9.]+):([0-9.]+);")
        sky, sweep = values(r"high\?([0-9.]+):fan\?([0-9.]+):heavy")
        power_map = {"平射":plasma, "仰射":sky, "扇形扫射":sweep, "蓄能重炮":heavy}
        saw, ray, pincers = values(r"saw\?([0-9.]+):ray\?([0-9.]+):([0-9.]+)\)")
        power_map.update({"静电停滞射线":ray, "电锯钻切":saw, "近战":pincers})
        for label in (*power_map, "扑跃锁钳","震地重压","扫尾甩击","电磁脉冲波",
                      "冲撞扑击","空手攻击","空手跳","潜伏暴起"):
            key = "t7Kit."+label
            s = body.split(key+"={")[1].split("};")[0]
            hits = [int(n) for n in re.findall(re.escape(key)+r"\.rounds\[(\d+)\]=", body)]
            if "contacts:[]" in s:
                first = {}
                for frame, group in re.findall(re.escape(key)+r"\.contacts\[(\d+)\]=\[(\d+),",body):
                    first.setdefault(group,int(frame))
                hits = list(first.values())
                assert hits
            if not hits:
                hits = [int(re.search(r"impact:(\d+)",s)[1])]
            push(label,int(re.search(r"frames:(\d+)",s)[1]),hits,
                 power_map.get(label, contact))
    else:
        assert "this.motoHitSent=true" in body
        contact, sweep, burst = values(r"contact\?([0-9.]+):\(this\.motoSolo \|\| this\.motoGuard\?([0-9.]+):([0-9.]+)\)")
        missile = float(re.search(r"b\.子弹威力=this\.空手攻击力\*([0-9.]+);", body)[1])
        offline, online = values(r"b\.子弹威力\*=this\.vOffline\?([0-9.]+):([0-9.]+);")
        rescue, surge = values(r"b\.子弹威力\*=this\.motoRescue\?([0-9.]+):([0-9.]+);")
        print("飞轮反击/接应系数", surge, rescue)
        cue = {k:int(v) for k,v in re.findall(r"(\w+):(\d+)",body.split("motoCue={")[1].split("};")[0])}
        fire = [int(n) for n in re.findall(r"motoCue.fire\[(\d+)\]=",body)]
        push("掠射",cue["burst"],[f for f in fire if f<=cue["burst"]],burst)
        push("扫射",cue["sweep"],fire,sweep)
        push("氮气冲锋",cue["windup"]+cue["rush"],[cue["windup"]+1],contact)
        for label in ("slam","tail","vault","flat","up"):
            key="motoSkills."+label
            s=body.split(key+"={")[1].split("};")[0]
            hits=[int(n) for n in re.findall(re.escape(key)+r"\.rounds\[(\d+)\].push",body)]
            if not hits:
                hits=[int(re.search(r"impact:(\d+)",s)[1])]
            push(re.search('label:"([^"]+)"',s)[1],int(re.search(r"frames:(\d+)",s)[1]),hits,
                 missile if label=="up" else sweep if label=="flat" else contact)
    print("无盾/有盾接触倍率", round(contact*offline,4), round(contact*online,4))

    def mean(key):
        return sum(m[key] for m in moves)/len(moves)
    tail=CENSUS["attackTempoTailFactor"]
    tempo=(mean("windup")+mean("tail")*tail)/(1+tail)
    band=next(b["factor"] for b in CENSUS["attackTempoBands"] if tempo<b["maxWindupFrames"])
    assert CENSUS["stageChapterOverrides"]["深入禁区"]==5
    return dict(stage=5,tierFactor=row["tier"],growthFactor=row["growth"],atkSpeedFactor=band,
                atkMultiplier=round(mean("power"),7),segmentFactor=round(mean("segments"),7),
                highAtkFactor=row["offense"],highDefFactor=row["armor"],superArmorFactor=5),moves


def build(row, units):
    params, moves=measure(row)
    expr="""import {computeMonsterRow} from './packages/core/src/formulas/monsters.ts';
import {speedFactorFromMoveSpeed} from './packages/core/src/formulas/monster-solve.ts';
const params=%s;
params.speedFactor=speedFactorFromMoveSpeed(...%s).value;
console.log(JSON.stringify([params,computeMonsterRow(params)]));""" % (json.dumps(params),json.dumps(row["speed"]))
    cli=BALANCE/"node_modules/tsx/dist/cli.mjs"
    params, values=json.loads(subprocess.check_output(["node",str(cli),"-e",expr],cwd=BALANCE))
    node=ET.Element(row["link"])
    def put(k,v,base=node):
        ET.SubElement(base,k).text=str(v)
    put("displayname",row["name"])
    put("battleRecordAppearance","fixed")
    for name,key in CENSUS["panelFields"].items():
        put(name,math.floor(values[key]+0.5))
    for k,v in [("速度",row["speed"]),("躲闪率",row["dodge"])]:
        put(k+"_min",v[0])
        put(k+"_max",v[1])
    put("装备防御力",0)
    put("性别","男")
    put("重量",row["mass"])
    put("韧性系数",1)
    label=ET.SubElement(node,"label")
    for k in ["非生物","机械"]:
        put(k,"true",label)
    put("死亡动作必播","true")
    resist=ET.SubElement(node,"魔法抗性")
    for k,v in row["resist"].items():
        put(k,v,resist)
    flags=ET.SubElement(node,"标识")
    factors = ["stage","tierFactor","growthFactor","atkSpeedFactor","atkMultiplier",
               "segmentFactor","speedFactor","highAtkFactor","superArmorFactor","highDefFactor"]
    for k,v in zip(CENSUS["flagFields"], factors, strict=True):
        put(k,params[v],flags)
    record=dict(id=row["id"],spritename=row["link"],level=35,name=row["name"],is_hostile=True,
                height=175,data=dict(primary=None,secondary=None,secondary2=None,melee=None))
    unit=preserve_unit_key(record,units,new_key=row["key"])
    assert unit["key"]==row["key"]
    ET.indent(node, space="    ",level=1)
    print(row["name"],params,[(a["name"],a["hits"]) for a in moves])
    print({x:math.floor(float(node.findtext(x+"_min")) + (float(node.findtext(x+"_max"))-float(node.findtext(x+"_min")))*35/59)
           for x in ["hp","空手攻击力","基本防御力"]})
    return unit,"    "+ET.tostring(node, encoding="unicode")


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--write",action="store_true")
    args=parser.parse_args()
    units=json.loads(UNITS.read_bytes())
    xml=PROPS.read_text("utf-8-sig")
    assert len(CENSUS["flagFields"]) == 10
    for row in json.loads(CONFIG.read_bytes()):
        unit,entry=build(row,units)
        old=next((u for u in units if u["id"]==unit["id"]),None)
        if old is not None:
            assert old["spritename"]==row["link"] and old["key"]==row["key"]
            units[units.index(old)] = unit
        else:
            assert row["id"]>max(u["id"] for u in units) and not any(u["key"]==row["key"] for u in units)
            units.append(unit)
        pattern=r"    <"+row["link"]+r">.*?</"+row["link"]+r">"
        if re.search(pattern,xml,re.S):
            xml=re.sub(pattern,entry,xml,flags=re.S)
        else:
            xml=xml.replace("</root>",entry+"\n</root>")
        assert len(ET.fromstring(xml).findall(row["link"]))==1
    for f,s in [(UNITS,json.dumps(units,ensure_ascii=False,indent=2)+"\n"),(PROPS,xml)]:
        current=f.read_bytes()
        # The registry uses Git's checkout line endings. Preserve CRLF on Windows.
        if f==UNITS and b"\r\n" in current:
            s=s.replace("\n","\r\n")
        expected=s.encode()
        if current!=expected:
            if not args.write:
                raise SystemExit("Stale "+str(f))
            f.write_bytes(expected)


if __name__=="__main__":
    main()
