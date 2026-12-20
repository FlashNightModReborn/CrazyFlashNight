"""Assemble the live drive rig from the existing motorcycle bank. The 21 original
motion clips and the source event sheet remain available for art review.
Run python -B tools/moto-terminator/build.py --write, then CS6 publish the bank.
"""
import argparse
import importlib.util
import json
from pathlib import Path
from lxml import etree as E

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ASSETS = ROOT / "flashswf/arts/new"
BANK = ASSETS / "Codex猎杀摩托素材"
LIB = BANK / "LIBRARY"
UNIT = "敌人-终结者猎杀摩托"
P = "MotoTerminator/"
PREFIX = P + "CF7/"
N = "{http://ns.adobe.com/xfl/2008/}"
spec = importlib.util.spec_from_file_location("native", ROOT / "tools/cf6-zombie-assets/build.py")
n = importlib.util.module_from_spec(spec)
spec.loader.exec_module(n)
n.SHARED_HELPERS = {k: PREFIX+k for k in n.SHARED_HELPERS}
H = n.SHARED_HELPERS
fx_spec = importlib.util.spec_from_file_location("vehicle_fx", ROOT / "tools/t7t-spider/vehicle_fx.py")
vehicle_fx = importlib.util.module_from_spec(fx_spec)
fx_spec.loader.exec_module(vehicle_fx)


def mc(ref, name=None, matrix=(1, 0, 0, 1, 0, 0), script=None):
    return n.instance(ref, matrix, symbol_type="movie clip", name=name, script=script)


def single(name, element):
    return n.layer(name, [n.frame(elements=[element])])


def skill_deck(actions,actions_rig):
    """分件沿用原画，特效层由 vehicle_fx 重建。运行时切换外框，再逐帧驱动里面的 pose。"""
    aliases = [('slam', '近战'), ('tail', '空手攻击'), ('vault', '旋轮突袭'),
               ('flat', '平射'), ('up', '仰射'), ('vent', '拾取'), ('enter', '登场'), ('cross', '空手跳')]
    slots = {0: {'script': 'stop();'}}
    lines = ["motoSkills={};"]
    for slot, (key, name) in enumerate(aliases, start=2):
        action = actions[name]
        assert action["symbol"] == P+"Actions/"+name and (LIB/(action["symbol"]+".xml")).is_file()
        symbol = PREFIX+name
        slots[slot-1] = {'elements': [mc(symbol, "pose")]}
        events = action["events"]
        impact = next((v for v in events if v["type"] in ("melee_hit", "shockwave")), None)
        frames = action["frame_count"]
        ready = next((v["frame"] for v in events if v["type"] == "recovery_window"), None)
        # 车尾扫击、射击的制动破绽采用最后命中帧之后的余帧。
        if key == "up":
            assert [e["frame"] for e in events if e["type"] == "fire" and e["gun"] == "gun_near"] == [8, 11, 14]
        if key in ("enter","cross"):
            ready = frames
        if not ready:
            ready = 1 + max(v["frame"] for v in events if v["type"] in ("melee_hit", "fire"))
        assert 0 < ready <= frames
        props = dict(slot=slot, label='"'+name+'"', frames=frames, open=ready, rounds='[]')
        if key in ("enter","cross"):
            # 登场震波只作演出。跟随原画车架高度移动受击区，接地点继续参与 WorldY 排序。
            clip = E.parse(str(LIB/(action["symbol"]+".xml")))
            body = clip.findall('.//'+N+'DOMSymbolInstance[@libraryItemName="'+P+'Parts/chassis"]/'+N+'matrix/'+N+'Matrix')
            assert len(body) == frames
            props['lift'] = json.dumps([max(0, round(-float(e.get("ty", "0")) * 0.68, 2)) for e in body])
            props['open'] = frames + 1
        elif impact:
            hit = impact['hitbox']
            props.update(impact=impact['frame'], rect=json.dumps(hit, separators=(',', ':')))
        # 恢复期指示灯绑定车壳局部坐标。使用车壳两端的矩阵点，翻转也跟随姿势。
        if props['open']<=frames:
            lamp=[]
            for f in range(props['open'],frames+1):
                mat=actions_rig[PREFIX+name].find(
                    f'.//{N}DOMLayer[@name="chassis"]/{N}frames/{N}DOMFrame[@index="{f-1}"]/.//{N}Matrix')
                x,y,a,b=vehicle_fx.xyab(mat)
                c,d=float(mat.get("c",0)),float(mat.get("d",1))
                line=[]
                for u,v in ((-122,-111),(-96,-118)):
                    line.extend((round((x+a*u+c*v)*.68,2),round((y+b*u+d*v)*.68,2)))
                lamp.append(line)
            props["lamp"]=json.dumps(lamp,separators=(",",":"))
        ref = "motoSkills."+key
        lines.append(ref+"={"+",".join(k+":"+str(v) for k,v in props.items())+"};")
        lines.extend(vehicle_fx.sound_frames(ref, name, action, True))
        for v in events:
            if key == "up" and (v["frame"] != 8 or v.get("gun") != "gun_near"):
                continue
            if v["type"] != "fire":
                continue
            frame = v["frame"]
            muzzle = json.dumps(v["muzzle"], separators=(',', ':'))
            lines.append(f"if({ref}.rounds[{frame}]==undefined){ref}.rounds[{frame}]=[];")
            lines.append(f"{ref}.rounds[{frame}].push({muzzle});")
    name = PREFIX+"招式"
    return name, n.symbol(name, [n.make_sparse_layer("pose", len(slots), slots)], symbol_type="movie clip"), "\n".join(lines)+"\n"


def build():
    src = ASSETS / "Codex素材源稿/终结者猎杀摩托-怪物版/combat-events.json"
    events = json.loads(src.read_bytes())["actions"]
    salvo = events["行驶扫射"]
    fire = {str(v["frame"]): v["gun"] for v in salvo["events"] if v["type"] == "fire"}
    contact = [v["frame"] for v in events["氮气冲锋"]["events"] if v["type"] == "melee_hit"]
    assert len(fire) == 4 and contact == list(range(11, 23))
    # 同伴在场只取第一对事件，独行时允许更长的掠射。
    keys = sorted(fire, key=int)[:3]
    fire = {f: fire[f] for f in keys}
    cue = dict(burst=int(keys[1])+2, sweep=int(keys[2])+2, windup=contact[0]-1, rush=len(contact),
               turn=16, slide=10, down=48, rise=10, death=events["爆裂死"]["frame_count"])
    parts = vehicle_fx.bake(LIB, PREFIX, events, n, True)
    deck, slot_art, commands = skill_deck(events,parts)
    code = "\n".join((HERE / name).read_text("utf-8-sig") for name in ("Turn.as", "Handling.as", "Skid.as", "../t7t-spider/VehicleSound.as", "../t7t-spider/VehicleShield.as", "../t7t-spider/VehicleImpact.as", "../t7t-spider/VehicleRoad.as", "Stunts.as", "MotoAI.as"))
    init = "motoCue={" + ",".join(k+":"+str(v) for k,v in cue.items()) + ",fire:[]};\n"
    # 实战转向由行驶骨架代替原画躲闪，轮胎滑移与重新抓地沿用其声音标记。
    init += "\n".join(vehicle_fx.sound_frames("motoCue", "躲闪", events["躲闪"], True)) + "\n"
    init += "".join('motoCue.fire['+f+']="'+gun+'";\n' for f,gun in fire.items()) + commands + code
    shared = n.clone_shared_helpers()
    parts[deck] = slot_art
    for name in ("wheel_front", "wheel_rear", "chassis", "gun_near", "gun_far"):
        inner = P+"Parts/"+name
        if name.startswith("wheel"):
            wheel = PREFIX+name+"_spin"
            parts[wheel] = n.symbol(wheel, [single("轮辋", n.instance(inner))], symbol_type="movie clip")
            body = mc(wheel, "spin")
        else:
            body = n.instance(inner)
        parts[PREFIX+name] = n.symbol(PREFIX+name, [single("原画", body)], symbol_type="movie clip")
    # 保留旧库预览元件的生成入口，行驶骨架不挂这些单帧贴图。
    for fx in ("muzzle_flash_a", "muzzle_flash_b", "tire_sparks", "exhaust_idle", "boost_flame_b"):
        parts[PREFIX+fx] = n.symbol(PREFIX+fx, [single("特效", n.instance(P+"VFX/vfx_"+fx))], symbol_type="movie clip")
    driver = PREFIX+"驱动"
    parts[driver] = n.symbol(driver, [n.layer("停止", [n.frame(script="stop();")])], symbol_type="movie clip")
    rig = PREFIX+"行驶"
    placements = [("gun_near", -24, -68), ("wheel_front", 121.1, -48.6), ("wheel_rear", -121.1, -48.5),
                  ("chassis", 0, 0), ("gun_far", -24, -68)]
    surfaces = {"gun_near": ["endCaps", "nearTyre"], "wheel_rear": ["deck"], "chassis": ["farTyre"]}
    stack = []
    for name,x,y in placements:
        stack.append(single(name, mc(PREFIX+name, name, (1,0,0,1,x,y))))
        for surface in surfaces.get(name, []):
            stack.append(single(surface, mc(driver, surface)))
        if name == "chassis":
            stack.append(single("innerRear", mc(PREFIX+"wheel_rear","innerRear")))
            stack.append(single("innerFront", mc(PREFIX+"wheel_front","innerFront")))
    stack.append(single("road", mc(driver,"road")))
    parts[rig] = n.symbol(rig, stack, symbol_type="movie clip")
    uses = [
        mc(driver, "motoDriver", script="onClipEvent(enterFrame){ _parent.motoTick(); }"),
        mc(H["Symbol 32"], "人物文字信息", (1,0,0,1,0,-118)),
        mc(H["Symbol 19"], "area", (7.68,0,0,3.36,-96,-88)),
        mc(H["Symbol 19"], "motoContact", (3.6,0,0,3.16,14,-82)),
        mc(H["思考标签"]),
        mc(deck, "motoSpecial", (0.68,0,0,0.68,0,0)),
    ]
    todo = [i.get("libraryItemName") for i in uses]
    while todo:
        ref = todo.pop()
        if ref not in parts:
            parts[ref] = shared[ref]
            todo.extend(e.get("libraryItemName") for e in parts[ref].iter() if e.get("libraryItemName"))
    parse = lambda p: E.parse(str(p), E.XMLParser(strip_cdata=False, remove_blank_text=True)).getroot()
    root = parse(LIB / (UNIT+".xml"))
    layers = root.find(".//"+N+"layers")
    for layer in list(layers):
        if layer.get("name").startswith("CF7_"):
            layers.remove(layer)
    for i, el in enumerate(uses):
        layers.insert(1+i, n.make_sparse_layer("CF7_"+str(i),185,{0:{"duration":185,"elements":[el]}}))
    action = layers.find(N+'DOMLayer[@name="动作"]')
    action.find(".//"+N+"script").text=E.CDATA(init)
    first = action.find('.//'+N+'DOMFrame[@index="1"]/'+N+'elements')
    assert first[0].get("libraryItemName") in (P+"Actions/空手站立", rig)
    first[0] = mc(rig,"man",(0.68,0,0,0.68,0,0))
    death = action.find('.//'+N+'DOMFrame[@index="177"]/'+N+'elements')
    death[0] = mc(PREFIX+"爆裂死","man",(0.68,0,0,0.68,0,0))
    doc = parse(BANK / "DOMDocument.xml")
    folders = doc.find(N+"folders")
    if folders.find(N+'DOMFolderItem[@name="'+PREFIX[:-1]+'"]') is None:
        E.SubElement(folders,N+"DOMFolderItem",name=PREFIX[:-1],itemID=n.item_id(PREFIX[:-1]))
    symbols = doc.find(N+"symbols")
    for name, item in sorted(parts.items()):
        href = name+".xml"
        match = symbols.find(N+'Include[@href="'+href+'"]')
        if match is None:
            E.SubElement(symbols,N+"Include",href=href,itemID=item.get("itemID"),loadImmediate="false")
        else:
            assert match.get("itemID")==item.get("itemID")
    parts[UNIT] = root
    files = {LIB/(key+".xml"): n.xml_bytes(val) for key,val in parts.items()}
    files[BANK/"DOMDocument.xml"] = n.xml_bytes(doc)
    return files


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write",action="store_true")
    args = parser.parse_args()
    files = build()
    for p, payload in files.items():
        if args.write and (not p.exists() or p.read_bytes()!=payload):
            p.parent.mkdir(exist_ok=True,parents=True)
            p.write_bytes(payload)
        if p.read_bytes()!=payload:
            raise SystemExit("Stale rig: "+str(p))
    print("Verified motorcycle rig and cue sheet,",len(files),"files")
