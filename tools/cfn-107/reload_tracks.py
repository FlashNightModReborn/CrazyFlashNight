"""Extract the events and the art independently. XFL indices are zero based.
Only the unchanged donor clips carry reload scripts. The #107 clips stay at idle.
"""
from copy import deepcopy
import math
import re
from lxml import etree as ET

N = "{http://ns.adobe.com/xfl/2008/}"
SOUNDS = "CFN107/ReloadSounds"
# This one event was migrated from a timeline sound to the audio service.
# Keep its donor frame and palette slot. Do not copy arbitrary frame code.
RACK_CUE = '_root.播放音效("子弹上膛.wav");'


def events(body, cues):
    sections = []
    finish = tail = 0
    sounds = []
    for frame in body.iter(N+"DOMFrame"):
        n = int(frame.get("index", 0))+1
        if frame.get("name") == "换弹结束":
            tail = n
        sound = frame.get("soundName")
        if sound:
            if sound not in cues:
                cues[sound] = deepcopy(frame)
            sounds.append([n, list(cues).index(sound)+2])
        for script in frame.findall(N+"Actionscript/"+N+"script"):
            code = (script.text or "").strip()
            match = re.fullmatch(r"_root.主角函数.(双枪)?初始化换弹负担\(this,\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+),\s*\[([\d, ]+)\]\);", code)
            if match:
                start, gate, loop, limit = map(int, match.groups()[1:5])
                if start != n or not start < loop < gate < limit:
                    raise ValueError("Invalid reload section")
                sections.append(dict(start=start, gate=gate, loop=loop, limit=limit,
                                     audio=list(map(int, match[6].split(',')))))
            elif (code == RACK_CUE and n == 64 and not sound
                  and body.get("name") in ("移动射击动画层/长枪上身", "CFN107/持枪容器-长枪")):
                cues.setdefault(RACK_CUE, deepcopy(frame))
                sounds.append([n, list(cues).index(RACK_CUE)+2])
            elif code == "结束换弹();":
                finish = n
            elif code in ("换弹匣();", "主手换弹匣();", "副手换弹匣();"):
                if "commit" in sections[-1] or sections[-1]["limit"] > n:
                    raise ValueError("Invalid reload commit")
                sections[-1]["commit"] = n
            elif "换弹门禁" in code:
                if sections[-1]["gate"] != n:
                    raise ValueError("Gate frame mismatch")
                sections[-1]["hasGate"] = True
            elif sections and code:
                raise ValueError("Unknown reload event: "+code)
    if len(sections) not in (1, 2) or not finish or not all(s.pop("hasGate", False) and s["commit"] < finish for s in sections):
        raise ValueError("Incomplete reload lifecycle")
    if sorted(x[0] for x in sounds) != sorted(n for s in sections for n in s["audio"]):
        raise ValueError("Audio frame mismatch")
    return dict(sections=sections, finish=finish, tail=tail, sounds=sorted(sounds))


def sound_bank(cues):
    # The subclip is just a sound palette. No input, timer or ammo scripts.
    root=ET.Element(N+"DOMSymbolItem",nsmap={"xsi":"http://www.w3.org/2001/XMLSchema-instance",None:N[1:-1]},
                    name=SOUNDS,itemID="6cfd0107-00000001")
    timeline=ET.SubElement(ET.SubElement(root,N+"timeline"),N+"DOMTimeline",name="ReloadSounds")
    layer=ET.SubElement(ET.SubElement(timeline,N+"layers"),N+"DOMLayer",name="Cues",color="#4F4FFF",
                        current="true",isSelected="true")
    frames=ET.SubElement(layer,N+"frames")
    blank=ET.SubElement(frames,N+"DOMFrame",index="0",keyMode="9728")
    ET.SubElement(ET.SubElement(blank,N+"Actionscript"),N+"script").text=ET.CDATA("stop();")
    ET.SubElement(blank,N+"elements")
    for i,(key,cue) in enumerate(cues.items(),1):
        cue.set("index",str(i))
        cue.attrib.pop("duration",None)
        scripts=[s.text for s in cue.iter(N+"script")]
        if scripts != ([RACK_CUE] if key==RACK_CUE else []) or list(cue.iter(N+"DOMSymbolInstance")):
            raise ValueError("Not a pure sound cue")
        frames.append(cue)
    ET.indent(root, space="  ")
    return ET.tostring(root, encoding="utf-8",pretty_print=True).rstrip(b"\n")


def key(n, ease, values):
    # Frame, quadratic easing, then the six matrix coefficients.
    return [n,ease]+[round(float(v),6) for v in values]


def tracks(visual, plan, matrix, first):
    # A layer is not a bone. In 手枪2 the gun, forearm and upper arm trade
    # layers at the reload label. Match by symbol and occurrence at entry,
    # then follow that layer (the rifle artist swaps wrist art at the end).
    start=plan["sections"][0]["start"]
    def at(layer, frame):
        return first(next(f for f in layer.find(N+"frames") if int(f.get("index"))<frame<=
                          int(f.get("index"))+int(f.get("duration",1)))).get("libraryItemName")
    live={}
    for layer in visual:
        live.setdefault(at(layer,start),[]).append(layer)
    out=[]
    for original in visual:
        role=at(original,1)
        if not live.get(role):
            raise ValueError("Missing reload role "+role)
        layer=live[role].pop(0)
        keys=[]
        for f in layer.find(N+"frames"):
            n=int(f.get("index"))+1
            if n+int(f.get("duration",1)) <= plan["sections"][0]["start"] or n>plan["finish"]:
                continue
            ease=0
            if f.get("tweenType"):
                if f.get("tweenType")!="motion" or set(f.attrib)-{"index","duration","tweenType","motionTweenSnap","keyMode","hasCustomEase","acceleration"}:
                    raise ValueError("Unsupported reload tween "+str(f.attrib))
                ease=float(f.get("acceleration",0))/100
                if f.get("hasCustomEase")=="true":
                    pts=[(round(float(p.get("x",0)),6),round(float(p.get("y",0)),6))
                         for p in f.findall(N+"tweens/"+N+"CustomEase/"+N+"Point")]
                    if pts!=[(0,0),(.333333,.666667),(.666667,1),(1,1)]:
                        raise ValueError("Unsupported custom reload curve")
                    ease=1  # cubic Bezier with linear x and y = 2t-t*t
            elif int(f.get("duration",1))>1:
                ease=2  # held key
            keys.append(key(n,ease,matrix(first(f))))
        if not keys:
            raise ValueError("Empty reload track")
        out.append(keys)
    return out


def freeze(body, init, keep):
    # Two frames keep native initialisation and the idle label. The held
    # placement spans both frames, so skins are never replaced by a pose.
    tl=body.find(N+"timeline/"+N+"DOMTimeline")
    tl.attrib.pop("currentFrame",None)
    layers=tl.find(N+"layers")
    for layer in list(layers):
        if layer not in keep:
            layers.remove(layer)
            continue
        frames=layer.find(N+"frames")
        for f in list(frames)[1:]:
            frames.remove(f)
        frames[0].set("duration","2")
        for name in list(frames[0].attrib):
            if name not in ("index","duration","keyMode"):
                del frames[0].attrib[name]
        for tag in ("tweens","Actionscript"):
            for node in frames[0].findall(N+tag):
                frames[0].remove(node)
    entry=ET.Element(N+"DOMLayer",name="射击许可状态机",color="#557799",current="true",isSelected="true")
    frames=ET.SubElement(entry,N+"frames")
    f=ET.SubElement(frames,N+"DOMFrame",index="0",keyMode="9728")
    ET.SubElement(ET.SubElement(f,N+"Actionscript"),N+"script").text=ET.CDATA(init)
    ET.SubElement(f,N+"elements")
    f=ET.SubElement(frames,N+"DOMFrame",index="1",name="空闲",labelType="name",keyMode="9728")
    ET.SubElement(f,N+"elements")
    layers.insert(0,entry)
    layer=ET.SubElement(layers,N+"DOMLayer",name="ReloadSounds",color="#557799")
    frames=ET.SubElement(layer,N+"frames")
    f=ET.SubElement(frames,N+"DOMFrame",index="0",duration="2",keyMode="9728")
    ET.SubElement(ET.SubElement(f,N+"elements"),N+"DOMSymbolInstance",libraryItemName=SOUNDS,name="__reloadSounds")
    ET.indent(body,space="  ")


def data_source(plans, poses, as2):
    # Delimited numeric runs avoid giant AVM1 action blocks. Parse once per skin family.
    lines=["// Generated by build-persistent-assets.py from the maintained XFL tracks.",
           "class org.flashNight.arki.unit.Action.Shoot.GunReloadData {",
           "    private static var cache:Object;",
           "    public static function schedule(mode:String):Object {"]
    for mode,plan in plans.items():
        lines.append("        if (mode=="+as2(mode)+") return "+as2(plan)+";")
    lines+=["        return null;", "    }",
            "    public static function tracks(mode:String, cowboy:Boolean):Array {",
            '        var id:String=(cowboy ? "c" : "h")+mode;',
            "        if (cache==undefined) cache={};",
            "        if (cache[id]!=undefined) return cache[id];",
            "        var rows:Array;"]
    for k,tracks in poses.items():
        if k=="c手枪2":
            if poses["c手枪"]!=tracks:
                raise ValueError("Cowboy single pistol sources diverged")
            continue
        values=[",".join(as2(x) for key in keys for x in key) for keys in tracks]
        cond='id=="c手枪" || id=="c手枪2"' if k=="c手枪" else 'id=='+as2(k)
        lines.append('        if ('+cond+') rows=[\n            '+',\n            '.join(map(as2,values))+'];')
    lines+=["        if (rows==undefined) return null;",
            "        for (var i:Number=0;i<rows.length;i++) {",
            '            var r:Array=rows[i].split(",");',
            "            for (var j:Number=0;j<r.length;j++) r[j]=Number(r[j]);",
            "            rows[i]=r;",
            "        }",
            "        cache[id]=rows;",
            "        return rows;", "    }", "}", ""]
    return "\n".join(lines).encode("utf-8-sig")
