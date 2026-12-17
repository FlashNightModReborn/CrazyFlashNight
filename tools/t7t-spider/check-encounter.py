"""核验禁区场景、战斗动作和发布物之间的接线。真实命中和通关另跑隔离候选。"""
import hashlib
import json
import re
from pathlib import Path
from xml.etree import ElementTree as ET
import zlib

ROOT = Path(__file__).resolve().parents[2]
ART = ROOT / "flashswf/arts/new"
SOURCE = ART / "Codex素材源稿"
MOVIE = ROOT / "flashswf/movies/禁区清洗"


def source(file):
    data = file.read_bytes()
    if file.suffix == ".as":
        assert data[:3] == b"\xef\xbb\xbf" and data[3:6] != data[:3], file
    return data.decode("utf-8-sig")


def movie(path, required, forbidden=()):
    content = path.read_bytes()
    assert content[:3] in (b"CWS", b"FWS")
    raw = zlib.decompress(content[8:]) if content.startswith(b"CWS") else content[8:]
    assert len(raw) + 8 == int.from_bytes(content[4:8], "little")
    for word in required:
        assert word.encode() in raw, (path, word)
    for word in forbidden:
        assert word.encode() not in raw, (path, word)
    print(path.name, len(content), hashlib.sha256(content).hexdigest())
    return raw


def sound_bank(files):
    """核对实际装载的 ID、编译产物、导出目录和清单。配方逐字节比对另见 audio/build.py。"""
    manifest = json.loads((Path(__file__).parent / "audio/bank.json").read_bytes())
    ids = set()
    for swf, scripts in files:
        text = "\n".join(source(p) for p in scripts)
        needed = set(re.findall(r"\bdz_[a-z]+\.wav", text))
        present = set(re.findall(rb"\bdz_[a-z]+\.wav", swf))
        assert needed and {x.encode() for x in needed} == present, (scripts, needed, present)
        ids.update(needed)
    assert ids == set(manifest["cues"]), ids ^ set(manifest["cues"])
    export = ROOT / "sounds/export"
    assert ids == {p.name for p in (export / "特效").glob("dz_*.wav")}
    for name in ids:
        paths = list(export.glob("*/" + name))
        assert paths == [export / "特效" / name], (name, paths)
        assert hashlib.sha256(paths[0].read_bytes()).hexdigest() == manifest["cues"][name]["sha256"], name
    print(len(ids), "sound IDs verified from source to SWF and export")


def check():
    rooms = ET.parse(ROOT / "data/stages/地下2层/深入禁区.xml").findall("SubStage")
    assert len(rooms) == 7
    lift, = rooms[5].findall("Instances/Instance")
    assert lift.findtext("url") == "flashswf/movies/禁区升降梯.swf"
    assert lift.find("Parameters") is None and lift.findtext("DepthPolicy") == "Background"
    assert rooms[5].findtext("BasicInformation/Environment/SpaceCondition") == "室内"
    assert rooms[4].find("Instances") is None and rooms[4].find("Lights") is None
    assert rooms[4].find("BasicInformation/EarlyExtraction") is not None
    assert rooms[5].find("Lights") is None
    orders = [(1, "patrol", "none"), (2, "attack", "none"), (3, "attack", "watch"),
              (4, "attack", "attack"), (6, "attack", "attack")]
    for room, (i, air_order, tank_order) in zip(rooms[:4] + rooms[6:], orders, strict=True):
        node, = room.findall("./Instances/Instance")
        assert node.get("id") == "0" and node.findtext("url") == "flashswf/movies/禁区清洗.swf"
        assert int(node.findtext("Parameters/hkRoom")) == i
        assert node.findtext("Parameters/hkAirOrder") == air_order
        assert node.findtext("Parameters/hkTankOrder") == tank_order
        assert (node.findtext("x"), node.findtext("y")) == ("0", "-1")
        light, = room.findall("./Lights/Light[Key='hk-search']")
        assert node.findtext('LightKey') == light.findtext('AttachTo') == 'hk-sky'
        assert light.findtext('Anchor') == "searchBeam" and light.findtext('StatePath') == "beamWeight"
        assert light.findtext('RenderMode') == "realtime"
        assert light.findtext('Preset') == "street" and float(light.findtext("Angle")) == 0
        assert float(light.findtext("Length")) == 640 and float(light.findtext("HalfWidth")) > 0
        assert float(light.findtext("Energy")) > 0
        assert light.findtext('FollowRotation') == light.findtext('FollowScale') == "true"
    roster = [node.findtext("Type") for node in rooms[-1].iter("Enemy")]
    assert roster == ["天网.猎杀摩托"] * 2 + ["天网.T7T蜘蛛机甲"]
    data = json.loads((SOURCE / "天网重型机械-R01/cutscene-events.json").read_bytes())
    assert data["fps"] == 30 and data["frameBase"] == 1
    events = {
        "hk_aerial": {"机首扫射": (26, [7, 10, 13, 16, 19]), "俯冲轰炸": (34, [12, 15, 18])},
        "hk_tank": {"平射齐射": (18, [7, 12, 15]), "过载双光束": (42, [15])},
    }
    links = []
    for unit, actions in events.items():
        item = data["units"][unit]
        links.append(item["linkage"])
        for name, (slot, times) in actions.items():
            action = item["actions"][name]
            assert action["selectorFrame"] == slot
            assert [e["frame"] for e in action["events"] if e["event"]["type"] == "fire"] == times
    movie(ROOT / data["url"], links)
    driver = source(MOVIE / "Encounter.as")
    skyline = source(MOVIE / "Skyline.as")
    assert '#include "Skyline.as"' in source(MOVIE / "DOMDocument.xml")
    assert "host.createEmptyMovieClip(" in skyline and "sky.getDepth()<w.getDepth()" in skyline
    assert "this.hkTank=ridge.createEmptyMovieClip(" in skyline and "this.hkPostX-w._x*(1-parallax)/z" in skyline
    assert "sky.bgLayerList[1]" in skyline and "host.getDepth()<sky.bgLayerList[3].getDepth()" in skyline
    assert "this.hkRidgeHost=host" in skyline and "hkBuildFront(this.hkTank)" in skyline
    assert '#include "Front.as"' in source(MOVIE / "DOMDocument.xml")
    front = source(MOVIE / "Front.as")
    assert "hkFrontHull(hull)" in front and "portL" in front and "portR" in front
    assert "cacheAsBitmap=true" in front and "hkPulse(" in front
    dom = source(MOVIE / "DOMDocument.xml")
    glass = source(MOVIE / "Glass.as")
    effects = source(MOVIE / "Refraction.as")
    ion = source(MOVIE / "Ion.as")
    assert '#include "Ion.as"' in dom and "this.hkLift(g,b,t)" in effects and "this.hkDrive(" in effects
    assert "shell.gotoAndStop(k)" in effects and "hkShellL.gotoAndStop(1)" in driver
    assert "hkShellL._visible=this.hkShellR._visible=false" in driver
    assert not re.search(r"hkBranch\(|hkFallFlash\(", skyline)
    ns = "{http://ns.adobe.com/xfl/2008/}"
    stage = ET.fromstring(dom)
    assert [i.get("href") for i in stage.iter(ns+"Include")].count("HK脉冲波.xml") == 1
    assert sorted(i.get("name") for i in stage.iter(ns+"DOMSymbolInstance")
                  if i.get("libraryItemName") == "HK脉冲波") == ["hkShellL", "hkShellR"]
    shell = ET.parse(MOVIE / "LIBRARY/HK脉冲波.xml")
    assert shell.getroot().get("name") == "HK脉冲波" and shell.find(".//"+ns+"Actionscript") is None
    frames = list(shell.iter(ns+"DOMFrame"))
    assert [int(i.get("index")) for i in frames] == list(range(11))
    assert all(any(True for _ in i.iter(ns+"DOMShape")) for i in frames)
    assert not list(shell.iter(ns+"DOMSymbolInstance"))
    assert '#include "Glass.as"' in dom and '#include "Refraction.as"' in dom
    assert "this.hkTankAction(g,k)" in driver and "this.hkPrepareTank(kind)" in driver
    assert "this.hkSchedule[4]+420*(index-4)" in driver and "index==3?2:4" in driver
    assert "this.hkHoldEnd=this.hkClock+duration" in glass and "this.hkHoldEnd-this.hkClock" in driver
    assert "this.hkTrain(b,t)" in glass and "this.hkArea(b,1,true)" in glass
    assert "this.hkArea(p,r,false)" in glass and "this.hkConduct(b,t)" in glass
    assert "this.hkSource(b.l)" in skyline and "this.hkSource(b.r)" in skyline
    assert "this.hkOriginX+pod._x*s" in skyline and "this.hkOriginY+pod._y*s" in skyline
    assert "this.hkBehindCover(x,y)" in skyline and "this.hkBlade(g,b,t)" in skyline
    scroll = source(ROOT / "scripts/逻辑/关卡系统/关卡系统_lsy_add2map_加载背景.as")
    assert scroll.index("HorizontalScroller.update()") < scroll.index("stageFx.onCameraSettled()")
    assert "this.hkProjectSky(true)" in skyline and "this.hkRenderRays()" in skyline
    assert "this.hkProjectSky(false)" in driver and "this.hkReleaseSky()" in driver
    assert "this.hkEntry+(dir" not in driver and "scale:Number=.26" not in driver
    assert "this.hkTankPose(k,kind)" in driver and "this.hkFrontPose(k,kind)" in skyline
    # 视角变化只能重画。落点、节奏、受击和声音不能在渲染层推进。
    for part in ["AirStrike", "Shutter", "Ground", "Finale"]:
        assert '#include "' + part + '.as"' in dom
    trigger = source(MOVIE / "Finale.as")
    strike = source(MOVIE / "AirStrike.as")
    assert "this.hkFinalEmpty(m,w)" in driver and "this.hkStandDown()" in driver
    assert "m.spawner.getEnemyCount()>alive" in driver
    assert "this.hkCamera.pushFocus(this," in trigger and "releaseFocus(this.hkFocus)" in trigger
    assert not re.search(r"hkHit\(|injectHit\(|hkApply\(|hkResolve\(|finishStage\(|clearStage\(", trigger)
    assert "strafe?10:6" in strike and "this.hkResolve(p)" in strike
    assert "this.hkFlyShadow(" in driver and "this.hkQuiet" in driver
    visual = skyline + front + effects + ion + source(MOVIE / "Ground.as") + source(MOVIE / "Shutter.as")
    assert not re.search(r"(?:hkHit|injectHit|hkApply|hkResolve|hkMachine|hkTrain|hkArea|hkConduct|播放音效)\(", visual)
    assert "控制目标" not in visual and "控制目标" in glass
    assert "this.hkCut=undefined" in driver and "this.hkKind=-1" in driver
    body = driver + visual + glass + strike + trigger
    impact = source(MOVIE / "Impact.as")
    sky = source(MOVIE / "Overflight.as")
    assert data["url"] not in body and all(link not in body + sky + front for link in links)
    assert "this.hkShowTank && this.hkClock>=this.hkRevealAt" in body
    assert 'this.hkAirOrder!="attack"' in driver and 'this.hkTankOrder!="attack"' in driver
    assert "cacheAsBitmap=true" in sky and "hkBuildShadow" in sky
    assert "Math.sqrt(dx*dx+dy*dy)/640" in sky and "this.beamWeight=f" in sky
    assert "this.hkAirEnd()" in body and "this.searchBeam._visible=false" in sky
    assert "setWeather(" not in body + sky and "getTimer(" not in sky
    assert not re.search(r"hkHit\(|injectHit\(|hkResolve\(", sky)
    assert '#include "Overflight.as"' in source(MOVIE / "DOMDocument.xml")
    assert "getTimer(" not in body and "hkStamp==stamp" in body
    assert not re.search(r"(?:setInterval|setTimeout|getTimer|Math\.random)\(", body + impact + sky)
    assert '魔法伤害属性:"波"' in impact and '魔法伤害属性:"电"' not in impact
    assert "this.hkWavePower(u,power)" in impact
    assert "createSettlementBullet" in impact and "injectHit" in impact
    assert not re.search(r"\.hp\s*[-+*/]?=", body + impact)
    assert "consumeCapacity" not in impact and "友军伤害:true" in impact
    assert "var impact:Number=playerBeam?100:0;" in impact and "c.next=k+(u===hero?45:15)" in impact
    assert "this.hkApply(target,power,p.x,p.z,cut && target===hero)" in impact
    assert "target.dispatcher!==a.id" in impact and "target.是否为敌人!==true" in impact
    assert "this.hkWaveStart>0" in impact and "target.宠物属性!=null" in impact
    assert "hkResolve(this.hkShots[0],true)" not in driver
    patrol_swf = movie(MOVIE.with_suffix(".swf"), ["hkStandDown", "hkNext", "hkGateRuin", "hkGateLeaf", "hkBreach",
          "hkFinalEmpty", "hkCloseGate", "hkAirAction", "hkFlyShadow", "hkWavePower", "hkContact",
          "hkAirOrder", "hkTankOrder", "hkAirBolt", "hkFurrow", "hkShellL", "hkShellR", "hkIon", "hkDrive", "hkIntake", "hkLens",
          "hkLift", "hkComet", "hkFallFlash", "hkFrontHull", "onCameraSettled", "hkRenderRays", "hkFrontPose", "hkSource", "hkTrain", "hkTankAction",
          "hkPrepareTank", "hkHoldEnd", "hkBolt", "hkSheet", "hkBlade", "hkRift", "hkBranch", "hkSpread", "hkArea",
          "hkConduct", "hkInside", "hkApply", "hkPose", "hkResolve", "hkScar", "hkFrame", "hkRoom",
          "injectHit", "searchBeam", "beamWeight", "hkShadow", "hkOverflight", "hkProjectSky", "hkReleaseSky", "hkTankPose", "__deepZoneRidge", "hkBehindCover", "hkPodCovered"], links + ["hkSweep"])
    spider = ART / "Codex蜘蛛机甲素材"
    moto = ART / "Codex猎杀摩托素材"
    script = source(spider / "LIBRARY/敌人-天网T7T蜘蛛机甲.xml")
    for skill, count in {"近战": 2, "冲撞扑击": 1, "电锯钻切": 6, "静电停滞射线": 1}.items():
        matches = re.findall(r"t7Kit\." + skill + r"\.contacts\[\d+\]=\[(\d+),", script)
        assert len(set(matches)) == count, (skill, matches)
    assert 'b.魔法伤害属性=ranged?"立场":"首领"' in script
    assert 'b.击倒率=0;b.伤害类型="破击";b.魔法伤害属性="立场"' in script
    assert "shieldBreaker" not in script and "consumeCapacity" not in script
    script = source(moto / "LIBRARY/敌人-终结者猎杀摩托.xml")
    cross = script.split("motoSkills.cross={")[1].split("};")[0]
    assert 'label:"空手跳"' in cross and "frames:28" in cross and "impact:" not in cross
    assert "motoSkills.cross.rounds[" not in script and "!source.hkEmitter" in script
    spider_swf = movie(spider.with_suffix(".swf"), ["vehicleCue", "t7Connect", "电锯钻切", "t7CloseIndex", "vLockUntil", "立场", "t7GroundArc", "t7InterceptAt"], ["t7ShieldBreaker"])
    moto_swf = movie(moto.with_suffix(".swf"), ["vehicleCue", "motoCrossCount", "motoCrossSpeed", "hkEmitter", "vLockUntil"])

    elevator = MOVIE.parent / "禁区升降梯"
    lift_swf = movie(elevator.with_suffix(".swf"), ["liftSound", "liftTicks"])
    shared = movie(ROOT / "scripts/asLoaderShared.swf", ["dz_radio.wav"])
    sound_bank([
        (patrol_swf, list(MOVIE.glob("*.as"))),
        (lift_swf, [elevator / "Lift.as"]),
        (spider_swf, [spider / "LIBRARY/敌人-天网T7T蜘蛛机甲.xml"]),
        (moto_swf, [moto / "LIBRARY/敌人-终结者猎杀摩托.xml"]),
        (shared, [ROOT / "scripts/类定义/org/flashNight/arki/scene/StageManager.as"]),
    ])


if __name__ == "__main__":
    check()
