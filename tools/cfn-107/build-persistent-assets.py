#!/usr/bin/env python3
"""Derive the controllable player firearm poses from maintained things0 sources.

Uses the shared XFL index and source decoder; this is a narrow composition recipe,
not a general timeline parser. Only finite classic linear matrix tweens are accepted
for the eight lower-body tracks. Native interpolation/placement remains a CS6 gate.
"""
from __future__ import annotations
import argparse
from copy import deepcopy
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
import sys
from lxml import etree as ET

ROOT = Path(__file__).resolve().parents[2]
N = "{http://ns.adobe.com/xfl/2008/}"
PARSER = ET.XMLParser(strip_cdata=False, resolve_entities=False)
ART = Path("flashswf/arts/things0")
LIB = ART / "LIBRARY"
PREFIX = "CFN107/持枪容器-"
SOUND_SYMBOL = "CFN107/ReloadSounds"
PROFILE = Path("scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PlayerGunPoseProfile.as")
ASSET_MAP = Path("data/items/asset_source_map.xml")
MODES = ("长枪", "手枪", "手枪2", "双枪")


def load_module(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    obj = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(obj)
    return obj


rt = load_module("cfn107_reload", "tools/cfn-107/reload_tracks.py")
cb = load_module("cfn107_cowboy", "tools/cfn-107/build-cowboy-pistols.py")
xfl = load_module("cfn107_xfl_index", "scripts/tools/xfl/_common.py")
decoder = load_module("cfn107_source_decoder", "tools/fire-cadence/inventory_text.py")


def read_symbol(repo, name):
    if name.startswith('/') or '\\' in name or '..' in name.split('/'):
        raise ValueError('Invalid symbol path: '+name)
    path = repo / LIB / (name + ".xml")
    text, _, _ = decoder.decode_source(path.read_bytes())
    root = ET.fromstring(text.encode("utf-8"), PARSER)
    # Exclude CS6 reference drawings from pose binding, even if they contain
    # a duplicate of a real limb. Only the parsed copy is used for derivation.
    tracks = layers(root)
    for guide in tracks.findall(N+"DOMLayer[@layerType='guide']"):
        tracks.remove(guide)
    return root


def layers(root):
    return root.find(f"{N}timeline/{N}DOMTimeline/{N}layers")


def frames(layer):
    return layer.find(N + "frames")


def matrix(element):
    m = element.find(f"{N}matrix/{N}Matrix")
    vals = [float(m.get(k, d)) if m is not None else float(d)
            for k, d in zip(("a", "b", "c", "d", "tx", "ty"), (1, 0, 0, 1, 0, 0))]
    if not all(math.isfinite(x) and abs(x) < 100000 for x in vals):
        raise ValueError("Non-finite/out-of-range matrix")
    if abs(vals[0]*vals[3]-vals[1]*vals[2]) < 1e-8:
        raise ValueError("Singular matrix")
    return vals


def selected(layer, at):
    for frame in frames(layer):
        start, duration = int(frame.get("index", 0)), int(frame.get("duration", 1))
        if start <= at < start + duration:
            return frame
    raise ValueError("Missing source frame " + str(at))


def first_instance(frame):
    elements = frame.find(N + "elements")
    instances = [] if elements is None else list(elements)
    if len(instances) != 1 or instances[0].tag != N + "DOMSymbolInstance":
        raise ValueError("Expected exactly one native symbol placement")
    return instances[0]


def decompose(values):
    a,b,c,d,x,y = values
    sx, sy = math.hypot(a,b), math.hypot(c,d)
    if a*d-b*c < 0: sx = -sx
    angle = math.atan2(-c,d)
    # Same supported no-skew contract as Cowboy's maintained pose-table producer.
    if abs(a-sx*math.cos(angle)) > 0.002 or abs(b-sx*math.sin(angle)) > 0.002:
        raise ValueError("Lower-body skew needs a native sample, not an approximate bake")
    return [x,y,sx,sy,angle]


def sample(layer, at):
    current = selected(layer, at)
    out = matrix(first_instance(current))
    start = int(current.get("index", 0))
    if at == start or not current.get("tweenType"):
        return out
    allowed = {"index", "duration", "tweenType", "motionTweenSnap", "keyMode"}
    if current.get("tweenType") != "motion" or set(current.attrib)-allowed:
        raise ValueError("Unsupported lower-body tween attributes: " + str(current.attrib))
    nxt = selected(layer, start + int(current.get("duration", 1)))
    a, b = decompose(out), decompose(matrix(first_instance(nxt)))
    t = (at-start)/int(current.get("duration", 1))
    delta = (b[4]-a[4]+math.pi)%(2*math.pi)-math.pi
    x,y,sx,sy = [a[i]+(b[i]-a[i])*t for i in range(4)]
    angle = a[4]+delta*t
    return [sx*math.cos(angle), sx*math.sin(angle), -sy*math.sin(angle), sy*math.cos(angle),x,y]


def as2(value):
    if isinstance(value, str): return json.dumps(value, ensure_ascii=False)
    if value is True: return "true"
    if value is False: return "false"
    if isinstance(value, (int,float)):
        if not math.isfinite(value): raise ValueError("Non-finite AS2 data")
        return format(value, ".9g")
    if isinstance(value, list): return "[" + ",".join(as2(v) for v in value) + "]"
    if isinstance(value, dict):
        if not all(re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", k) for k in value):
            raise ValueError("Unsafe AS2 property key")
        return "{" + ",".join(k+":"+as2(v) for k,v in value.items()) + "}"
    raise TypeError(type(value))


def lower_sources(repo):
    # The same anatomical lower body serves all four modes. Holstered firearm
    # placements remain present and are explicitly gated, not removed/re-attached.
    names, binds, rest, walk, placements, shadow = [],[],[],[],[],None
    for side, stem in (("near", "长枪-手枪2"),("far", "长枪-手枪")):
        limb = "右腿" if side == "near" else "左腿"
        standing = read_symbol(repo, "移动射击动画层/"+stem+"站立"+limb)
        walking = read_symbol(repo, "移动射击动画层/"+stem+"行走"+limb)
        walk_layers = [l for l in layers(walking) if l.find(f"{N}frames/{N}DOMFrame/{N}elements/{N}DOMSymbolInstance") is not None]
        w_by_symbol = {first_instance(selected(l,0)).get("libraryItemName"):l for l in walk_layers}
        for layer in layers(standing):
            if layer.find(f"{N}frames/{N}DOMFrame/{N}elements/{N}DOMSymbolInstance") is None: continue
            inst = deepcopy(first_instance(selected(layer,0)))
            symbol = inst.get("libraryItemName")
            if symbol.endswith("/Symbol 3"):
                shadow = inst
                continue
            if symbol.endswith("/手枪"): name = "holsterPrimary"
            elif symbol.endswith("/手枪2"): name = "holsterSecondary"
            elif symbol.endswith("/小腿"): name = side+"Shin"
            elif symbol.endswith("/脚"): name = side+"Foot"
            else: name = side+"Thigh"
            if symbol not in w_by_symbol: raise ValueError("Missing matching walk limb: "+symbol)
            inst.set("name",name)
            names.append(name); binds.append(matrix(inst)); rest.append(matrix(first_instance(selected(layer,8)))); placements.append((side,inst))
            walk.append([sample(w_by_symbol[symbol],f) for f in range(22)])
    if len(names)!=8 or shadow is None: raise ValueError("Review lower-body recipe")
    return names,binds,rest,walk,placements,shadow


def standing_rest(repo, mode, upper, lower, lower_bind):
    """Sample the intact pre-split stance in the same man coordinate system.

    Layer numbers and display names change during the handoff in 手枪2.
    Bind by anatomical role and by equipped slot, never by track index.
    """
    source = ("sprite/" if mode == "手枪" else "主角动画层/") + mode + "站立"
    body = read_symbol(repo, source)
    roles = {"右手":"nearHand","左下臂":"nearFore","左手":"farHand","左手臂":"farFore",
             "头":"head","身体":"body","屁股":"pelvis","刀":"backBlade",
             "右大腿":"nearThigh","左大腿":"farThigh",
             "长枪":"枪" if mode == "长枪" else "backLongGun",
             "手枪":"枪" if mode in ("手枪","双枪") else "holsterPrimary",
             "手枪2":{"手枪2":"枪","双枪":"枪2"}.get(mode,"holsterSecondary")}
    paired = {"上臂":"Upper","小腿":"Shin","脚":"Foot"}
    result = []
    for at in (44 if mode == "长枪" else 43, 51, {"长枪":91,"手枪":94}.get(mode,95)):
        rows = {}
        for layer in layers(body):
            if layer.find(f"{N}frames/{N}DOMFrame/{N}elements/{N}DOMSymbolInstance") is None:
                continue
            frame = selected(layer,at)
            if frame.find(f"{N}elements/{N}DOMSymbolInstance") is None:
                continue
            inst = first_instance(frame)
            leaf = inst.get("libraryItemName").split("/")[-1]
            if leaf == "Symbol 3": continue  # the live ground shadow never moves
            if leaf in paired:
                suffix = paired[leaf]
                name = ("far" if "near"+suffix in rows else "near")+suffix
            else:
                name = roles[leaf]
            if name in rows: raise ValueError(f"Duplicate rest role {mode}/{at}/{name}")
            rows[name] = matrix(inst)
        # Only the in-use slots have no holstered copy in the intact source.
        absent = set()
        if mode in ("手枪","双枪"): absent.add("holsterPrimary")
        if mode in ("手枪2","双枪"): absent.add("holsterSecondary")
        if set(rows) != (set(upper) | set(lower)) - absent:
            raise ValueError(f"Review {mode} standing anatomy at {at+1}: {sorted(rows)}")
        if at >= 51 and mode in ("手枪2","双枪"):
            # The live far grip draws in front of the belt during downward fire.
            # Fan the whole relaxed arm out at its socket to clear a long magazine.
            x,y = rows["farUpper"][4:]
            angle = math.radians(-12)
            co,sn = math.cos(angle), math.sin(angle)
            for role in ("farUpper","farFore","farHand","枪2" if mode=="双枪" else "枪"):
                a,b,c,e,tx,ty = rows[role]
                rows[role] = [co*a-sn*b,sn*a+co*b,co*c-sn*e,sn*c+co*e,
                              x+(tx-x)*co-(ty-y)*sn,y+(tx-x)*sn+(ty-y)*co]
        result.append([[rows[key] for key in upper],
                       [rows.get(key,lower_bind[i]) for i,key in enumerate(lower)]])
    return result


def item_id(target_name):
    # CS6 stored the pistol's unsigned hash suffix as the signed maximum.
    # Use the same registered ID in the symbol and its document include.
    suffix = hashlib.sha256(target_name.encode()).hexdigest()[:8]
    return "6cfd0107-" + min(suffix, "7fffffff")


def frozen_xml(body):
    # Match the CS6 save order so changing one layer does not rewrite every
    # instance name or touch unrelated generated clips.
    if "lastUniqueIdentifier" in body.attrib:
        body.set("lastUniqueIdentifier", body.attrib.pop("lastUniqueIdentifier"))
    for inst in body.iter(N+"DOMSymbolInstance"):
        for key in ("centerPoint3DX", "centerPoint3DY"):
            if key in inst.attrib:
                inst.set(key, inst.attrib.pop(key))
    return ET.tostring(body, encoding="utf-8", pretty_print=True).rstrip(b"\n")


def build(repo):
    outputs = {}; metadata = []
    source_index=xfl.index_library(str(repo/LIB))
    plans={}; poses={}; cues={}
    names,binds,rest,walk,placements,shadow = lower_sources(repo)
    # Bind against the original authored placements, not the generated gait controller.
    hero = read_symbol(repo,"主角动画层/主角状态编排")
    hero_labels = {f.get("name"):int(f.get("index",0)) for l in layers(hero) for f in frames(l) if f.get("name")}
    hero_man_layer = next(l for l in layers(hero) if l.get("name")=="动画层")
    profiles = {}
    for mode in MODES:
        source = "移动射击动画层/"+mode+"上身"
        body = read_symbol(repo,source)
        target_name = PREFIX+mode
        body.set("name",target_name)
        body.set("itemID",item_id(target_name))
        body.set("linkageExportForAS","true");body.set("linkageIdentifier","持枪容器-"+mode)
        body.attrib.pop("lastModified",None)
        body.find(f"{N}timeline/{N}DOMTimeline").set("name","持枪容器-"+mode)
        total = max(int(f.get("index",0))+int(f.get("duration",1)) for l in layers(body) for f in frames(l))
        parts, pose, visual_layers = [],[],[]
        gun_layers={}
        source_labels={f.get('name'):int(f.get('index',0)) for l in layers(body) for f in frames(l) if f.get('name')}
        upper_count = 0
        part_keys = {"右手":"nearHand","左下臂":"nearFore","左手":"farHand","左手臂":"farFore",
                     "头":"head","身体":"body","屁股":"pelvis","刀":"backBlade","长枪":"backLongGun"}
        for layer in layers(body):
            first = next(iter(frames(layer)))
            if first.find(f"{N}elements/{N}DOMSymbolInstance") is None: continue
            inst = first_instance(first)
            leaf = inst.get("libraryItemName").split("/")[-1]
            if not inst.get("libraryItemName").startswith("主角肢体素材/"): continue
            if inst.get("name")=="枪": name="枪"
            elif inst.get("name")=="枪2": name="枪2"
            elif leaf=="上臂":
                name="nearUpper" if upper_count==0 else "farUpper"; upper_count+=1
            else:
                if leaf not in part_keys: raise ValueError("Unmapped anatomical part: "+leaf)
                name=part_keys[leaf]
            for fr in frames(layer):
                for placed in fr.findall(f"{N}elements/{N}DOMSymbolInstance"): placed.set("name",name)
            parts.append(name);pose.append(matrix(inst));visual_layers.append(layer)
            if name in ('枪','枪2'):gun_layers[name]=layer
        required={"pelvis","nearHand","nearFore","nearUpper","farHand","farFore","farUpper","head","body","枪"}
        if mode=="双枪": required.add("枪2")
        if not required.issubset(parts) or len(parts)!=len(set(parts)):
            raise ValueError("Missing/duplicate arm anchor or role in "+mode)
        keyboard=[]
        for name,suffix in (('枪',''),('枪2','2')) if mode=='双枪' else (('枪',''),):
            bind=pose[parts.index(name)];bind_angle=math.atan2(bind[1],bind[0]);angles=[]
            for label in ('射击'+suffix,'上射击'+suffix,'下射击'+suffix):
                authored=matrix(first_instance(selected(gun_layers[name],source_labels[label])))
                delta=(math.atan2(authored[1],authored[0])-bind_angle+math.pi)%(2*math.pi)-math.pi
                angles.append(math.degrees(delta))
            keyboard.append(angles)
        plans[mode]=rt.events(body,cues)
        poses["h"+mode]=rt.tracks(visual_layers,plans[mode],matrix,first_instance)
        if mode!="长枪":
            poses["c"+mode]=cb.reload_tracks(mode,plans[mode],repo/cb.ACTOR.relative_to(ROOT)/"动作/手枪上身.xml")
        init='_global.org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan.initialize(this,"'+mode+'");'
        # XFL draws the first track on top. Use the belt as a depth boundary:
        # the near leg and holster cover the hip but never the firing hand.
        # The off-hand pistol and fingers must reach the belt in front of
        # the legs. Keep both links of that arm behind the torso, so a bent
        # elbow cannot appear on the chest during a waist reload.
        tracks=dict(zip(parts,visual_layers))
        belt=tracks["pelvis"]
        if mode=="双枪":
            for role in ("head","farHand","枪2"):
                belt.addprevious(tracks[role])
        for side in ("near","far"):
            insertion = layers(body).index(belt) if side=="near" else len(layers(body))
            for placement_side,inst in placements:
                if side!=placement_side: continue
                layer=ET.Element(N+"DOMLayer",name="CFN107-"+inst.get("name"),color="#557799")
                fs=ET.SubElement(layer,N+"frames");fr=ET.SubElement(fs,N+"DOMFrame",index="0",duration=str(total),keyMode="9728")
                ET.SubElement(fr,N+"elements").append(deepcopy(inst));layers(body).insert(insertion,layer);insertion+=1
        layer=ET.SubElement(layers(body),N+"DOMLayer",name="CFN107-shadow",color="#557799")
        fs=ET.SubElement(layer,N+"frames");fr=ET.SubElement(fs,N+"DOMFrame",index="0",duration=str(total),keyMode="9728")
        shadow_copy=deepcopy(shadow);shadow_copy.set("name","poseShadow");ET.SubElement(fr,N+"elements").append(shadow_copy)
        keep=set(visual_layers)|{l for l in layers(body) if l.get("name","").startswith("CFN107-")}
        # Validate all source transforms, including layers removed from the static rack.
        for m in body.iter(N+"Matrix"):
            if any(not math.isfinite(float(v)) or abs(float(v)) >= 100000 for v in m.attrib.values()):
                raise ValueError("Non-finite/out-of-range input matrix")
        rt.freeze(body,init,keep)
        for m in body.iter(N+"Matrix"):
            if any(not math.isfinite(float(v)) or abs(float(v)) >= 100000 for v in m.attrib.values()):
                raise ValueError("Non-finite/out-of-range generated matrix")
        for inst in body.iter(N+"DOMSymbolInstance"):
            if inst.get('libraryItemName')!=SOUND_SYMBOL and inst.get('libraryItemName') not in source_index['name_to_file']:
                raise ValueError('Missing symbol reference: '+str(inst.get('libraryItemName')))
        outputs[LIB/(target_name+".xml")]=frozen_xml(body)
        stand = matrix(first_instance(selected(hero_man_layer,hero_labels[mode+"站立"])))
        move = matrix(first_instance(selected(hero_man_layer,hero_labels[mode+"行走"])))
        # All profiles retain the same man hierarchy and source scale.
        if abs(stand[1])+abs(stand[2])+abs(move[1])+abs(move[2])>1e-8: raise ValueError("Review parent skew")
        profiles[mode]={"names":parts,"bind":pose,"unitBind":stand,
                        "relax":standing_rest(repo, mode, parts, names, binds),
                        "keyboardAngles":keyboard,"minAuthoredAngle":min(a for hand in keyboard for a in hand),
                        "maxAuthoredAngle":max(a for hand in keyboard for a in hand),
                        "walkOffset":[(move[4]-stand[4])/stand[0],(move[5]-stand[5])/stand[3]]}
        metadata.append({"mode":mode,"source":str(LIB/(source+".xml")),"candidate":str(LIB/(target_name+".xml")),
                         "linkage":"持枪容器-"+mode,"frames":total,"status":"native_gate_required",
                         "authorGuideCount":0,"reload":plans[mode],"reloadTracks":len(parts),
                         "keyboardAngles":keyboard,
                         "sourceSha256":hashlib.sha256((repo/LIB/(source+".xml")).read_bytes()).hexdigest()})
    # Shared arrays are cached only on first profile request, never at class registration.
    text='\ufeff// Generated by tools/cfn-107/build-persistent-assets.py; edit maintained XFL sources.\n'
    text+='class org.flashNight.arki.unit.Action.Shoot.PlayerGunPoseProfile {\n'
    text+='    private static var cache:Object;\n    private static var lowerCache:Object;\n'
    text+='    public static function lower():Object {\n        if (lowerCache == undefined) lowerCache = '+as2({"names":names,"bind":binds,"rest":rest,"walk":walk})+';\n        return lowerCache;\n    }\n'
    text+='    public static function get(mode:String):Object {\n        if (cache == undefined) cache = {};\n        if (cache[mode] != undefined) return cache[mode];\n'
    for mode,profile in profiles.items(): text+='        if (mode == '+as2(mode)+') cache[mode] = '+as2(profile)+';\n'
    text+='        return cache[mode];\n    }\n'
    text+='    // A second posture changes data, never the player root timeline.\n'
    text+='    public static function posture(name:String):Object {\n        if (name == "compact") return {minAngle:-45,maxAngle:45,bodyFollow:0.08,headFollow:0.2};\n        return {minAngle:-30,maxAngle:30,bodyFollow:0.04,headFollow:0.12};\n    }\n}\n'
    outputs[PROFILE]=text.encode("utf-8")
    outputs[PROFILE.with_name("GunReloadData.as")]=rt.data_source(plans,poses,as2)
    outputs[LIB/(SOUND_SYMBOL+".xml")]=rt.sound_bank(cues)
    original=(repo/ART/"DOMDocument.xml").read_bytes()
    document=original.decode("utf-8")
    native=ET.fromstring(original, PARSER)
    includes=[(tag.get("href"),tag.get("itemID")) for tag in native.iter(N+"Include")
              if tag.get("href","").startswith("CFN107/")]
    folders=[tag.get("itemID") for tag in native.iter(N+"DOMFolderItem") if tag.get("name")=="CFN107"]
    document=re.sub(r'\s*<DOMFolderItem\b[^>]*name="CFN107"[^>]*/>','',document)
    if document.count('</folders>')!=1:raise ValueError('Missing native library folder owner')
    before,after=document.split('</folders>')
    document=before.rstrip()+'\n    <DOMFolderItem name="CFN107" itemID="6cfd0107-00000002"/>\n  </folders>'+after
    document=re.sub(r'\s*<Include\b[^>]*href="CFN107/持枪容器-[^"]+"[^>]*/>','',document)
    document=re.sub(r'\s*<Include\b[^>]*href="CFN107/(?:AuthorPoseAnchor|ReloadSounds).xml"[^>]*/>','',document)
    additions=[];expected=[]
    for m in metadata:
        name="CFN107/持枪容器-"+m["mode"]+".xml"
        item=item_id(PREFIX+m["mode"])
        expected.append((name,item))
        additions.append('    <Include href="'+name+'" itemID="'+item+'"/>')
    additions.append('    <Include href="CFN107/ReloadSounds.xml" itemID="6cfd0107-00000001"/>')
    expected.append((SOUND_SYMBOL+".xml","6cfd0107-00000001"))
    if document.count("</symbols>")!=1: raise ValueError("Missing symbol include owner")
    before,after=document.split("</symbols>")
    document=before.rstrip()+"\n"+"\n".join(additions)+"\n  </symbols>"+after
    # The editor owns the global folder order; require an exact, unique
    # registration for every member without reshuffling other libraries.
    registered=(folders==["6cfd0107-00000002"] and len(includes)==len(expected)
                and set(includes)==set(expected))
    outputs[ART/"DOMDocument.xml"]=original if registered else document.encode("utf-8")
    original_map=(repo/ASSET_MAP).read_bytes()
    source_map=original_map.decode('utf-8')
    registered_rows=[row for row in source_map.splitlines() if '<asset id="持枪容器-' in row]
    source_map=re.sub(r'\s*<asset\b[^>]*id="持枪容器-[^"]+"[^>]*/>','',source_map)
    if source_map.count('</assetSourceMap>')!=1:raise ValueError('Missing source-map owner')
    before,after=source_map.split('</assetSourceMap>')
    rows=['  <asset id="持枪容器-'+mode+'" swf="flashswf/arts/things0.swf" symbolName="'+PREFIX+mode+'" />' for mode in MODES]
    outputs[ASSET_MAP]=original_map if sorted(registered_rows)==sorted(rows) else (
        before.rstrip()+'\n'+'\n'.join(rows)+'\n</assetSourceMap>'+after).encode('utf-8')
    return outputs,metadata


def verify_linkages(repo, metadata):
    index=xfl.index_library(str(repo/LIB))
    wanted={row['linkage'] for row in metadata}
    if any(row[0] in wanted for row in index['dup_lids']):
        raise ValueError('Candidate linkage collision')
    if any(row[0].startswith(PREFIX) for row in index['dup_names']):
        raise ValueError('Candidate symbol-name collision')
    for entry in metadata:
        if index['lid_to_name'].get(entry['linkage'])!=PREFIX+entry['mode']:
            raise ValueError('Candidate linkage is not unique/registered')


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--repo',type=Path,default=ROOT);p.add_argument('--check',action='store_true')
    args=p.parse_args();repo=args.repo.resolve()
    outputs,metadata=build(repo)
    stale=[]
    for relative,content in outputs.items():
        path=repo/relative
        if args.check:
            if not path.is_file() or path.read_bytes()!=content: stale.append(str(relative))
        elif not path.is_file() or path.read_bytes()!=content:
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_bytes(content)
    if stale: raise SystemExit('Stale generated files:\n'+'\n'.join(stale))
    verify_linkages(repo,metadata)
    print(json.dumps({"schema":"cfn107-persistent-assets.v1","check":args.check,"outputs":len(outputs),"candidates":metadata,
                      "evidence":"source-composition-only; native CS6/FP20/human acceptance pending"},ensure_ascii=False,indent=2))


if __name__=='__main__': main()
