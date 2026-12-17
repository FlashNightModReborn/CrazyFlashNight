"""Assemble the T7T encounter from the original XFL actions and their frame events.
Run with --write to update the bank, or without flags to check reproducibility.
"""
import argparse
import importlib.util
import json
from pathlib import Path
from lxml import etree as E

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ARTS = ROOT / "flashswf/arts/new"
BANK = ARTS / "Codex蜘蛛机甲素材"
LIB = BANK / "LIBRARY"
UNIT = "敌人-天网T7T蜘蛛机甲"
PREFIX = "T7TSpider/CF7/"
N = "{http://ns.adobe.com/xfl/2008/}"
SCALE = 1.26
spec = importlib.util.spec_from_file_location("native", ROOT / "tools/cf6-zombie-assets/build.py")
n = importlib.util.module_from_spec(spec)
spec.loader.exec_module(n)
n.SHARED_HELPERS = {k: PREFIX+k for k in n.SHARED_HELPERS}
H = n.SHARED_HELPERS
fx_spec = importlib.util.spec_from_file_location("vehicle_fx", ROOT / "tools/t7t-spider/vehicle_fx.py")
vehicle_fx = importlib.util.module_from_spec(fx_spec)
fx_spec.loader.exec_module(vehicle_fx)


def parse(p):
    return E.parse(str(p), E.XMLParser(strip_cdata=False, remove_blank_text=True)).getroot()


def mc(ref, name=None, matrix=(1, 0, 0, 1, 0, 0), script=None):
    return n.instance(ref, matrix, symbol_type="movie clip", name=name, script=script)


def cues(events, labels):
    # 直接使用原稿动作内帧号。登场震波不伤人，连续接触同一目标只结算一次。
    lines = [f"t7Size={SCALE};", "t7Kit={};"]
    for label in ("登场", "空手站立", "空手行走", "平射", "仰射", "扇形扫射", "蓄能重炮", "散热破绽", "扑跃锁钳",
                  "震地重压", "扫尾甩击", "电磁脉冲波", "破甲硬直", "爆裂死",
                  "静电停滞射线", "电锯钻切", "冲撞扑击", "潜伏暴起", "连环急跃", "近战", "空手攻击",
                  "躲闪", "空手跳"):
        action = events["actions"][label]
        count = action["frame_count"]
        ref = "t7Kit." + label
        assert action["symbol"] == "T7TSpider/Actions/"+label
        clip = parse(LIB/(action["symbol"]+".xml"))
        assert len(clip.findall(".//"+N+"DOMLayer")[0].findall(".//"+N+"DOMFrame")) == count
        params = dict(slot=labels[label], frames=count, rounds='[]')
        shots = []
        contacts = []
        # 光学脉冲位置用于特效，停滞只在原画标记的三个接触点检验一次命中。
        if label in ("连环急跃", "躲闪"):
            params.update(impact=1, hold=count-5)
        if label in ("冲撞扑击", "近战", "静电停滞射线", "电锯钻切"):
            params["contacts"] = "[]"
        if label in vehicle_fx.SKY_SHOTS:
            shots = [(e["frame"], e["muzzle"]+list(lob))
                     for e, lob in vehicle_fx.sky_events(label, action["events"])]
            params["impact"] = min(k for k, _ in shots)
            params["hold"] = max(k + (m[4] if len(m) == 5 else 0) for k, m in shots)
        for ev in action["events"]:
            k, kind = ev["frame"], ev["type"]
            assert 1 <= k <= count
            if kind=="fire" and label=="静电停滞射线":
                assert ev["extra"]["effect"] == "stasis_root"
                continue
            if kind == "fire" and label not in vehicle_fx.SKY_SHOTS:
                params["impact"] = k
                if label == "蓄能重炮":
                    # 原画已经有整条光束。按起始帧的 480 px 光芯投影取一次命中，不能再叠一个慢弹。
                    beam = clip.find('.//'+N+f'DOMFrame[@index="{k-1}"]/'+N+'elements/'+N+
                                     'DOMSymbolInstance[@libraryItemName="T7TSpider/VFX/vfx_plasma_beam"]/'+N+'matrix/'+N+'Matrix')
                    x,y,_ = ev["muzzle"]
                    assert abs(float(beam.get("tx"))-x)<0.01 and abs(float(beam.get("ty"))-y)<0.01
                    tip = round(x+480*float(beam.get("a")), 2)
                    params.update(rect=json.dumps([x,y-19,tip,y+19]),last=k)
                else:
                    shots.append((k,ev["muzzle"]))
            elif kind == "armor_break":
                params["shed"] = k
            elif kind in ("melee_hit","shockwave") and label != "登场":
                box = json.dumps(ev["hitbox"],separators=(",",":"))
                if "contacts" in params:
                    # 连续多帧的钳口只承诺一次，第二钳与六次真实锯齿独立。
                    group = (k if label=="电锯钻切" else 2 if label=="近战" and k>=18 else 1)
                    contacts.append((k,group,box))
                    params.setdefault("impact", k)
                    params["hold"] = k
                elif "rect" in params:
                    assert box == params["rect"] and k == params["last"] + 1
                else:
                    params.update(impact=k,rect=box)
                params["last"] = k
        lines.append(ref+"={"+",".join(k+":"+str(v) for k,v in params.items())+"};")
        lines.extend(vehicle_fx.sound_frames(ref, label, action, False))
        for k, group, box in contacts:
            lines.append(f"{ref}.contacts[{k}]=[{group},{box}];")
        for k, muzzle in shots:
            lines.append(f"{ref}.rounds[{k}]="+json.dumps(muzzle,separators=(",",":"))+";")
    return "\n".join(lines)+"\n"


def build():
    events = json.loads((ARTS/"Codex素材源稿/天网T7T蜘蛛机甲-R01/combat-events.json").read_bytes())
    assert events["frame_base"] == 1 and events["fps"] == 30 and events["root"]["name"] == UNIT
    root = parse(LIB/(UNIT+".xml"))
    layers = root.find(".//"+N+"layers")
    for layer in list(layers):
        if layer.get("name").startswith("CF7_"):
            layers.remove(layer)
    labels = {f.get("name"): int(f.get("index"))+1 for f in layers[0].iter(N+"DOMFrame") if f.get("name")}
    action = layers.find(N+'DOMLayer[@name="动作"]')
    for state in events["root"]["states"]:
        assert labels[state["label"]] == state["frame"]
    code = "\n".join((HERE/name).read_text("utf-8-sig") for name in ("VehicleSound.as","VehicleShield.as","VehicleImpact.as","VehicleRoad.as","SkyPulse.as","Spider.as"))
    assert f"t7VentFrames={vehicle_fx.VENT_FRAMES};" in code
    action.find(".//"+N+"script").text = E.CDATA(cues(events,labels)+code)
    for pose in action.iter(N+"DOMSymbolInstance"):
        assert pose.get("name") == "man"
        key = pose.get("libraryItemName").split("/")[-1]
        if key in vehicle_fx.SPIDER:
            pose.set("libraryItemName", PREFIX+key)
        mat = pose.find(N+"matrix/"+N+"Matrix")
        mat.set("a",str(SCALE))
        mat.set("d",str(SCALE))
    driver = PREFIX+"驱动"
    parts = {driver: n.symbol(driver, [n.layer("停止",[n.frame(script="stop();")])], symbol_type="movie clip")}
    parts.update(vehicle_fx.bake(LIB, PREFIX, events["actions"], n, False))
    uses = [
        mc(driver, "t7Driver", script="onClipEvent(enterFrame){ _parent.t7Tick(); }"),
        mc(H["Symbol 32"], "人物文字信息",(1,0,0,1,0,-230)),
        mc(H["Symbol 19"], "area",(9.2,0,0,7.3,-115,-190)),
        mc(H["Symbol 19"], "t7Contact",(1,0,0,1,0,0)),
        mc(H["思考标签"])
    ]
    shared = n.clone_shared_helpers()
    todo = [i.get("libraryItemName") for i in uses]
    while todo:
        ref = todo.pop()
        if ref not in parts:
            parts[ref] = shared[ref]
            todo.extend(e.get("libraryItemName") for e in parts[ref].iter() if e.get("libraryItemName"))
    total = max(int(f.get("index"))+int(f.get("duration","1")) for f in action.iter(N+"DOMFrame"))
    for i, el in enumerate(uses):
        layers.insert(1+i,n.make_sparse_layer("CF7_"+str(i), total, {0:{"duration":total,"elements":[el]}}))
    layers.append(n.make_sparse_layer("CF7_接地阴影",total,{0:{"duration":total,"elements":[mc(driver,"t7Mark")]}}))
    doc = parse(BANK/"DOMDocument.xml")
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
    files = {LIB/(key+".xml"):n.xml_bytes(value) for key,value in parts.items()}
    files[BANK/"DOMDocument.xml"] = n.xml_bytes(doc)
    return files


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--write",action="store_true")
    args = parser.parse_args()
    files = build()
    for path, payload in files.items():
        if args.write and (not path.exists() or path.read_bytes()!=payload):
            path.parent.mkdir(exist_ok=True,parents=True)
            path.write_bytes(payload)
        if path.read_bytes()!=payload:
            raise SystemExit("Stale T7T assembly: "+str(path))
    print("Verified T7T actions, driver and helpers,",len(files),"files")
