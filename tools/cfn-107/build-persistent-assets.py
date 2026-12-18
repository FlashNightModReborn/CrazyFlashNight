#!/usr/bin/env python3
"""Derive the native-gated flat firearm sample from maintained things0 sources.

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
GUIDE_SYMBOL = "CFN107/AuthorPoseAnchor"
PROFILE = Path("scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PlayerGunPoseProfile.as")
ASSET_MAP = Path("data/items/asset_source_map.xml")
MODES = ("长枪", "手枪", "手枪2", "双枪")


def load_module(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    obj = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(obj)
    return obj


xfl = load_module("cfn107_xfl_index", "scripts/tools/xfl/_common.py")
decoder = load_module("cfn107_source_decoder", "tools/fire-cadence/inventory_text.py")


def read_symbol(repo, name):
    if name.startswith('/') or '\\' in name or '..' in name.split('/'):
        raise ValueError('Invalid symbol path: '+name)
    path = repo / LIB / (name + ".xml")
    text, _, _ = decoder.decode_source(path.read_bytes())
    return ET.fromstring(text.encode("utf-8"), PARSER)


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


def build(repo):
    outputs = {}; metadata = []
    source_index=xfl.index_library(str(repo/LIB))
    empty=ET.Element(N+'DOMSymbolItem',nsmap={None:N[1:-1]},name=GUIDE_SYMBOL,itemID='6cfd0107-00000001')
    timeline=ET.SubElement(ET.SubElement(empty,N+'timeline'),N+'DOMTimeline',name='AuthorPoseAnchor')
    layer=ET.SubElement(ET.SubElement(timeline,N+'layers'),N+'DOMLayer',name='Empty')
    frame=ET.SubElement(ET.SubElement(layer,N+'frames'),N+'DOMFrame',index='0',keyMode='9728')
    ET.SubElement(frame,N+'elements')
    outputs[LIB/(GUIDE_SYMBOL+'.xml')]=ET.tostring(empty,encoding='utf-8',pretty_print=True)
    names,binds,rest,walk,placements,shadow = lower_sources(repo)
    hero = read_symbol(repo,"主角-男")
    hero_labels = {f.get("name"):int(f.get("index",0)) for l in layers(hero) for f in frames(l) if f.get("name")}
    hero_man_layer = next(l for l in layers(hero) if l.get("name")=="动画层")
    profiles = {}
    for mode in MODES:
        source = "移动射击动画层/"+mode+"上身"
        body = read_symbol(repo,source)
        target_name = PREFIX+mode
        body.set("name",target_name)
        body.set("itemID","6cfd0107-"+hashlib.sha256(target_name.encode()).hexdigest()[:8])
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
        required={"nearHand","nearFore","nearUpper","farHand","farFore","farUpper","head","body","枪"}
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
        # Preserve all authored reload scripts, audio, frame numbers and labels.
        script = next(s for s in body.iter(N+"script") if "初始化" in (s.text or ""))
        script.text=ET.CDATA('_global.org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan.initialize(this,"'+mode+'");')
        for side in ("near","far"):
            insertion = 0 if side=="near" else len(layers(body))
            for placement_side,inst in placements:
                if side!=placement_side: continue
                layer=ET.Element(N+"DOMLayer",name="CFN107-"+inst.get("name"),color="#557799")
                fs=ET.SubElement(layer,N+"frames");fr=ET.SubElement(fs,N+"DOMFrame",index="0",duration=str(total),keyMode="9728")
                ET.SubElement(fr,N+"elements").append(deepcopy(inst));layers(body).insert(insertion,layer);insertion+=1
        layer=ET.SubElement(layers(body),N+"DOMLayer",name="CFN107-shadow",color="#557799")
        fs=ET.SubElement(layer,N+"frames");fr=ET.SubElement(fs,N+"DOMFrame",index="0",duration=str(total),keyMode="9728")
        shadow_copy=deepcopy(shadow);shadow_copy.set("name","poseShadow");ET.SubElement(fr,N+"elements").append(shadow_copy)
        # Script-written display matrices cannot be assumed to surrender their
        # timeline properties on reload. Each authored upper track gets one
        # empty, never-written guide. No paper-doll contents/scripts are copied.
        for layer,name in zip(visual_layers,parts):
            guide=deepcopy(layer);guide.set('name','CFN107-author-'+name)
            for frame in frames(guide):
                for key in list(frame.attrib):
                    if key in ('name','labelType') or key.startswith('sound'):del frame.attrib[key]
            for script in list(guide.iter(N+'Actionscript')):script.getparent().remove(script)
            for placed in guide.iter(N+'DOMSymbolInstance'):
                placed.set('libraryItemName',GUIDE_SYMBOL);placed.set('name','__author_'+name)
                for child in list(placed):
                    if child.tag not in (N+'matrix',N+'transformationPoint'):placed.remove(child)
            layers(body).append(guide)
        for m in body.iter(N+"Matrix"):
            if any(not math.isfinite(float(v)) or abs(float(v)) >= 100000 for v in m.attrib.values()):
                raise ValueError("Non-finite/out-of-range generated matrix")
        for inst in body.iter(N+"DOMSymbolInstance"):
            if inst.get('libraryItemName')!=GUIDE_SYMBOL and inst.get('libraryItemName') not in source_index['name_to_file']:
                raise ValueError('Missing symbol reference: '+str(inst.get('libraryItemName')))
        outputs[LIB/(target_name+".xml")]=ET.tostring(body,encoding="utf-8",pretty_print=True)
        stand = matrix(first_instance(selected(hero_man_layer,hero_labels[mode+"站立"])))
        move = matrix(first_instance(selected(hero_man_layer,hero_labels[mode+"行走"])))
        # All profiles retain the same man hierarchy and source scale.
        if abs(stand[1])+abs(stand[2])+abs(move[1])+abs(move[2])>1e-8: raise ValueError("Review parent skew")
        profiles[mode]={"names":parts,"bind":pose,"unitBind":stand,
                        "keyboardAngles":keyboard,"minAuthoredAngle":min(a for hand in keyboard for a in hand),
                        "maxAuthoredAngle":max(a for hand in keyboard for a in hand),
                        "walkOffset":[(move[4]-stand[4])/stand[0],(move[5]-stand[5])/stand[3]]}
        metadata.append({"mode":mode,"source":str(LIB/(source+".xml")),"candidate":str(LIB/(target_name+".xml")),
                         "linkage":"持枪容器-"+mode,"frames":total,"status":"native_gate_required",
                         "authorGuideCount":len(parts),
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
    document=(repo/ART/"DOMDocument.xml").read_text(encoding="utf-8")
    document=re.sub(r'\s*<DOMFolderItem\b[^>]*name="CFN107"[^>]*/>','',document)
    if document.count('</folders>')!=1:raise ValueError('Missing native library folder owner')
    before,after=document.split('</folders>')
    document=before.rstrip()+'\n    <DOMFolderItem name="CFN107" itemID="6cfd0107-00000002"/>\n  </folders>'+after
    document=re.sub(r'\s*<Include\b[^>]*href="CFN107/持枪容器-[^"]+"[^>]*/>','',document)
    document=re.sub(r'\s*<Include\b[^>]*href="CFN107/AuthorPoseAnchor.xml"[^>]*/>','',document)
    additions=[]
    for m in metadata:
        name="CFN107/持枪容器-"+m["mode"]+".xml"
        item="6cfd0107-"+hashlib.sha256((PREFIX+m["mode"]).encode()).hexdigest()[:8]
        additions.append('    <Include href="'+name+'" itemID="'+item+'"/>')
    additions.append('    <Include href="CFN107/AuthorPoseAnchor.xml" itemID="6cfd0107-00000001"/>')
    if document.count("</symbols>")!=1: raise ValueError("Missing symbol include owner")
    before,after=document.split("</symbols>")
    document=before.rstrip()+"\n"+"\n".join(additions)+"\n  </symbols>"+after
    outputs[ART/"DOMDocument.xml"]=document.encode("utf-8")
    source_map=(repo/ASSET_MAP).read_text(encoding='utf-8')
    source_map=re.sub(r'\s*<asset\b[^>]*id="持枪容器-[^"]+"[^>]*/>','',source_map)
    if source_map.count('</assetSourceMap>')!=1:raise ValueError('Missing source-map owner')
    before,after=source_map.split('</assetSourceMap>')
    rows=['  <asset id="持枪容器-'+mode+'" swf="flashswf/arts/things0.swf" symbolName="'+PREFIX+mode+'" />' for mode in MODES]
    outputs[ASSET_MAP]=(before.rstrip()+'\n'+'\n'.join(rows)+'\n</assetSourceMap>'+after).encode('utf-8')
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
        else: path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(content)
    if stale: raise SystemExit('Stale generated files:\n'+'\n'.join(stale))
    verify_linkages(repo,metadata)
    print(json.dumps({"schema":"cfn107-persistent-assets.v1","check":args.check,"outputs":len(outputs),"candidates":metadata,
                      "evidence":"source-composition-only; native CS6/FP20/human acceptance pending"},ensure_ascii=False,indent=2))


if __name__=='__main__': main()
