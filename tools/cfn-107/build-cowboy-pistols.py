"""Build the cowboy's pistol poses from his source art and the existing gun timing tracks.
With a unified dual rig, only the two single-pistol placements are generated. Preserve authored art.
"""
from copy import deepcopy
from pathlib import Path
from lxml import etree as ET
import argparse
import math
import re

ROOT = Path(__file__).resolve().parents[2]
LIB = ROOT / "flashswf/arts/new/素材库-牛仔支线/LIBRARY"
ACTOR = LIB / "主角模板牛仔"
GUIDE = "主角模板牛仔/动作/CFN107-姿态基准"
SOURCE = ROOT / "flashswf/arts/things0/LIBRARY/CFN107"
MODES = ("手枪", "手枪2", "双枪")
NS = "http://ns.adobe.com/xfl/2008/"
N = "{"+NS+"}"
PARSER = ET.XMLParser(remove_blank_text=True, strip_cdata=False, resolve_entities=False)
NAMES = ["nearHand", "nearUpper", "nearFore", "枪", "head", "body", "枪2", "farHand", "farFore", "farUpper"]


def layers(path, staged=None):
    content = staged[path] if staged and path in staged else path.read_bytes()
    return ET.fromstring(content, PARSER).find("./{0}timeline/{0}DOMTimeline/{0}layers".format(N))


def frame(layer, index):
    for f in layer.find(N+"frames"):
        start = int(f.get("index"))
        if start <= index < start+int(f.get("duration", 1)):
            return f
    raise ValueError((layer.get("name"), index))


def elem(parent, tag, **args):
    return ET.SubElement(parent, N+tag, **{key:str(v) for key,v in args.items()})


def place(layer, index, duration, symbol=None, name=None, matrix=None, label=None):
    f = elem(layer.find(N+"frames"), "DOMFrame", index=index, keyMode="9728")
    if duration>1:
        f.set("duration", str(duration))
    if label:
        f.set("name",label)
        f.set("labelType","name")
    elements = elem(f, "elements")
    if symbol:
        obj = elem(elements, "DOMSymbolInstance", libraryItemName=symbol, name=name)
        if matrix:
            elem(elem(obj,"matrix"), "Matrix", **dict(zip(("a","b","c","d","tx","ty"),matrix)))
    return f


def track(parent, name):
    layer=elem(parent,"DOMLayer",name=name,color="#557799",autoNamed="false")
    elem(layer,"frames")
    return layer


def instance(layer, k):
    return frame(layer,k).find("./{0}elements/{0}DOMSymbolInstance".format(N))


def pistol_parts(source):
    """Use instance names. The two guns share a symbol and differ by layer name."""
    roles = {"右手":"nearHand", "右上臂":"nearUpper", "右下臂":"nearFore", "头":"head",
             "身体":"body", "左手":"farHand", "左下臂":"farFore", "左上臂":"farUpper"}
    result = {}
    for layer in source:
        if layer.get("layerType") == "guide":
            continue
        f = next((f for f in layer.findall(N+"frames/"+N+"DOMFrame")
                  if int(f.get("index", 0)) <= 1 < int(f.get("index", 0))+int(f.get("duration", 1))), None)
        if f is None:
            continue
        placed = f.find(N+"elements/"+N+"DOMSymbolInstance")
        if placed is None:
            continue
        name = placed.get("name")
        role = roles.get(name)
        if name == "手枪":
            role = {"手枪":"枪", "手枪2":"枪2"}.get(layer.get("name"))
        if role:
            if role in result:
                raise ValueError("牛仔手枪上身第 2 帧重复部件 " + role)
            result[role] = layer
    missing = set(NAMES) - result.keys()
    if missing:
        raise ValueError("牛仔手枪上身第 2 帧缺少部件 " + ", ".join(sorted(missing)))
    return result


def sample(parts, name, k, single):
    obj=instance(parts[name],k)
    if obj is None:
        raise ValueError((name,k))
    m=obj.find("./{0}matrix/{0}Matrix".format(N))
    a,b,c,d,x,y=[float(m.get(key,default)) for key,default in zip(("a","b","c","d","tx","ty"),(1,0,0,1,0,0))]
    if name in ("枪","枪2"):
        # The original gun drawing faces left, with the origin near the cylinder.
        # Item skins face right and use a grip origin. Follow the authored wrist.
        hand=instance(parts["nearHand" if name=="枪" else "farHand"],k).find("./{0}matrix/{0}Matrix".format(N))
        a,b=-a,-b
        x=float(hand.get("tx","0"))+a*6
        y=float(hand.get("ty","0"))+b*6
    if single and name.startswith("far"):
        # Relax the empty arm around its own shoulder, never draw an empty second gun.
        shoulder=instance(parts["farUpper"],k).find("./{0}matrix/{0}Matrix".format(N))
        sx,sy=float(shoulder.get("tx")),float(shoulder.get("ty"))
        angle=1.25
        co,sn=math.cos(angle),math.sin(angle)
        x,y=sx+co*(x-sx)-sn*(y-sy),sy+sn*(x-sx)+co*(y-sy)
        a,b,c,d=co*a-sn*b,sn*a+co*b,co*c-sn*d,sn*c+co*d
    return tuple(format(v,".11g") for v in (a,b,c,d,x,y))


def stage(outputs, file, text):
    data = text.encode("utf8")
    ET.fromstring(data, PARSER)
    outputs[file] = data


def upper(mode, identifier, outputs, hero):
    symbol="主角模板牛仔/动作/CFN107-"+mode
    root=ET.Element(N+"DOMSymbolItem",nsmap={None:NS},name=symbol,itemID=identifier,symbolType="movie clip")
    dest=elem(elem(elem(root,"timeline"),"DOMTimeline",name="CFN107-"+mode),"layers")
    src=layers(SOURCE/("持枪容器-"+mode+".xml"), hero)
    for l in src:
        if l.get("name") not in ("Labels Layer","as","射击许可状态机","换弹标签","射击许可标签"):
            continue
        l=deepcopy(l)
        for obj in l.iter(N+"DOMSymbolInstance"):
            obj.set("libraryItemName",GUIDE)
        for code in l.iter(N+"script"):
            if "PersistentGunMan.initialize" in code.text:
                code.text=ET.CDATA('_root.主角函数.挂载牛仔手枪(this,"'+mode+'");')
        dest.append(l)
    assert sum("挂载牛仔手枪" in (code.text or "") for code in dest.iter(N+"script"))==1
    n=2
    parts=pistol_parts(layers(ACTOR/"动作/手枪上身.xml"))
    single=mode!="双枪"
    for name in NAMES:
        if name=="枪2" and single:
            continue
        body=track(dest,name)
        obj=instance(parts[name],1)
        ref=GUIDE if name in ("枪","枪2") else obj.get("libraryItemName")
        bind=sample(parts,name,1,single)
        place(body,0,n,ref,name,bind)
    ET.indent(root, space="  ")
    stage(outputs, LIB/(symbol+".xml"),ET.tostring(root,encoding="unicode")+"\n")
    return symbol


def reload_tracks(mode,plan,src):
    """Share the original cowboy wrist artwork with both pistol slots."""
    source = layers(src)
    parts = pistol_parts(source)
    # The unified template removed earlier firing segments. The reload clip
    # still spans 34 frames and starts/ends in the two-hand neutral pose.
    starts = [frame_index(f) for f in source.iter(N+"DOMFrame") if f.get("name") == "换弹夹"]
    if len(starts) != 1:
        raise ValueError("手枪上身必须有唯一的换弹夹标签")
    start = starts[0]
    last = start + 33
    single=mode!="双枪"
    out=[]
    order=["nearHand","nearUpper","nearFore","枪","head","body","farHand","farFore","farUpper"]
    if not single:
        order.append("枪2")
    # Source offsets relative to 换弹夹, mapped to a 23-frame hand pass.
    beats=[(0,0),(6,4.5),(8,9),(10,11.5),(13,13.25),
           (20,17.25),(23,18.25),(25,20.5),(30,21.5),(33,23)]
    def phase(k):
        k -= start
        for (a,x),(b,y) in zip(beats,beats[1:]):
            if a<=k<=b:
                return x+(k-a)*(y-x)/(b-a)
        raise ValueError("Unknown cowboy key")
    for name in order:
        keys={}
        track=parts[name]
        if after(track.find(N+"frames")[-1]) != last+1:
            raise ValueError("手枪上身换弹轨道长度改变，请复核关键帧映射 " + name)
        frames=sorted({start,last}|{frame_index(f) for f in track.find(N+"frames") if start<frame_index(f)<last})
        def put(n,k):
            keys[round(n,5)]=[round(float(v),6) for v in sample(parts,name,k,single)]
        for index,section in enumerate(plan["sections"]):
            at=section["start"]
            end=plan["finish"] if single else at+23
            idle=(not single and ((index==0 and name in ("枪2","farUpper","farFore","farHand"))
                 or (index==1 and name in ("枪","nearUpper","nearFore","nearHand"))))
            if idle:
                put(at,start);put(end,start)
            else:
                for k in frames:
                    put(at+(end-at)*phase(k)/23,k)
        if not single:
            put(plan["tail"],last)
        out.append([[n,0]+row for n,row in sorted(keys.items())])
    return out


LOWER = "主角模板牛仔/动作/CFN107-持枪下身"


def lower(source, uid, poses, outputs):
    root=ET.Element(N+"DOMSymbolItem",nsmap={None:NS},name=LOWER,itemID=uid,symbolType="movie clip")
    layers=elem(elem(elem(root,"timeline"),"DOMTimeline",name="CFN107-持枪下身"),"layers")
    dst=elem(elem(layers,"DOMLayer",name="下身"),"frames")
    for i,k in enumerate(poses):
        pose=deepcopy(frame(source,k))
        pose.set("index",str(i))
        pose.set("duration","1")
        # The new wrapper adds one parent between the original legs and the actor.
        for script in pose.iter(N+"script"):
            script.text=ET.CDATA(script.text.replace("_parent.","_parent._parent."))
        dst.append(pose)
    ET.indent(root, space="  ")
    stage(outputs, LIB/(LOWER+".xml"),ET.tostring(root,encoding="unicode")+"\n")


def frame_index(f):
    return int(f.get("index", 0))


def after(f):
    return frame_index(f)+int(f.get("duration", 1))


def splice_frames(text, source, additions, base, exists, count):
    """Keep CS6 formatting and CDATA outside the generated frames, including later art."""
    rows = iter(zip(source, additions))
    def replace(match):
        layer, addition = next(rows)
        if addition is None:
            return match[0]  # 美术参考层原样保留
        frames = list(layer.findall(N+"frames/"+N+"DOMFrame"))
        body = match[1]
        tags = list(re.finditer(r'<DOMFrame\b[^>]*>', body))
        if len(tags) != len(frames):
            raise ValueError("牛仔主时间轴帧结构异常 " + layer.get("name","（未命名层）"))
        if not exists:
            if not frames or after(frames[-1]) != base:
                raise ValueError("请先对齐牛仔时间轴末帧 " + layer.get("name","（未命名层）"))
            prefix, suffix = body.rstrip(), "\n          "
        else:
            owned = [i for i, f in enumerate(frames) if frame_index(f) < base+count and after(f) > base]
            if (not owned or frame_index(frames[owned[0]]) != base or after(frames[owned[-1]]) != base+count
                    or sum(int(frames[i].get("duration", 1)) for i in owned) != count):
                raise ValueError("牛仔持枪帧与手画帧重叠 " + layer.get("name","（未命名层）"))
            prefix = body[:tags[owned[0]].start()].rstrip()
            last = tags[owned[-1]]
            end = last.end() if last[0].endswith("/>") else body.index("</DOMFrame>", last.end())+len("</DOMFrame>")
            suffix = body[end:]
        return "<frames>"+prefix+addition+suffix+"</frames>"
    result, replaced = re.subn(r"<frames>(.*?)</frames>", replace, text, flags=re.S)
    if replaced != len(additions):
        raise ValueError("牛仔主时间轴层数不匹配")
    return result


def actor(outputs, unified=False):
    path=ACTOR/"主角-牛仔.xml"
    text=path.read_text("utf8")
    source=layers(path)
    modes = MODES[:2] if unified else MODES
    if unified and not any(l.get("name") == "单持下身" for l in source):
        # A new upstream actor has only the unified man layer. Leave its
        # original frames untouched and put the separate lower clip behind it.
        end=max(after(f) for f in source.iter(N+"DOMFrame"))
        lower_layer=ET.Element(N+"DOMLayer",nsmap={None:NS},name="单持下身",color="#4F4FFF")
        blank=elem(elem(lower_layer,"frames"),"DOMFrame",index=0,duration=end,keyMode=9728)
        elem(blank,"elements")
        ET.indent(lower_layer, space="  ", level=4)
        block=ET.tostring(lower_layer,encoding="unicode").split("<frames>",1)[1].split("</frames>",1)[0].rstrip()
        marker="      </layers>"
        if text.count(marker)!=1:
            raise ValueError("牛仔主时间轴缺少唯一的 layers 结束标记")
        text=text.replace(marker, '        <DOMLayer name="单持下身" color="#4F4FFF">\n'
                          '          <frames>'+block+'\n          </frames>\n        </DOMLayer>\n'+marker)
        source.append(lower_layer)
    names = [l.get("name") for l in source]
    expected = ["Labels Layer","Script Layer","controller","Layer 2","Layer 4","上身","下身"]
    if unified:
        expected[-2:]=["man","单持下身"]
    active = [l.get("name") for l in source if l.get("layerType") != "guide"]
    if sorted(active) != sorted(expected) or any(names.count(name) != 1 for name in expected):
        raise ValueError("牛仔主时间轴图层与模板不符 " + str(names))
    labels = {}
    for f in source[names.index("Labels Layer")].findall(N+"frames/"+N+"DOMFrame"):
        label = f.get("name")
        if label:
            if label in labels:
                raise ValueError("牛仔主时间轴重复标签 " + label)
            labels[label] = frame_index(f)
    poses = [labels["双枪"+s] for s in ("站立", "行走", "蹲", "跑")]
    if unified:
        for k in poses:
            mc=instance(source[names.index("man")],k)
            if mc is None or mc.get("libraryItemName")!="主角模板牛仔/动作/双枪动作模板" or mc.get("name")!="man":
                raise ValueError("牛仔双枪未绑定统一动作模板")
    else:
        lower(source[names.index("下身")], '6b206900-0bf859e3', poses, outputs)
    found = [labels["持枪"+m] for m in modes if "持枪"+m in labels]
    base = found[0] if found else max(after(f) for f in source.iter(N+"DOMFrame"))
    if found and found != list(range(base,base+len(modes))):
        raise ValueError("请保留连续的持枪标签 " + str(modes))
    additions=[]
    for src in source:
        if src.get("layerType") == "guide":
            additions.append(None)
            continue
        idx=expected.index(src.get("name"))
        holder=ET.Element(N+"DOMLayer",nsmap={None:NS})
        dst=elem(holder,"frames")
        def duplicate(k,i,d):
            value=deepcopy(frame(src,k))
            value.set("index",str(i))
            value.set("duration",str(d))
            dst.append(value)
        if idx in (1,2):
            place(holder,base,len(modes))
        elif idx==3:
            duplicate(poses[0],base,len(modes))
        else:
            for no,mode in enumerate(modes):
                offset=base+no
                if idx==0:
                    place(holder,offset,1,label="持枪"+mode)
                elif idx==5:
                    place(holder,offset,1,"主角模板牛仔/动作/CFN107-"+mode,"man")
                elif idx==6:
                    place(holder,offset,1,LOWER,"__pistolLower")
                else:
                    duplicate(poses[0],offset,1)
        ET.indent(holder, space="  ", level=4)
        rows=ET.tostring(holder,encoding="unicode").split("<frames>",1)[1].split("</frames>",1)[0].rstrip()
        additions.append(rows)
    stage(outputs, path, splice_frames(text, source, additions, base, bool(found), len(modes)))


def build(hero=None):
    outputs = {}
    ref=LIB.parent/"DOMDocument.xml"
    text=ref.read_text("utf8")
    # Unified dual is built separately from CFN107-双枪, which now owns the
    # bind. The former split lower-body source layers no longer exist.
    if any(l.get("name")=="man" for l in layers(ACTOR/"主角-牛仔.xml")):
        doc=ET.fromstring(ref.read_bytes(),PARSER)
        for stem in ("CFN107-手枪","CFN107-手枪2","CFN107-双枪","CFN107-持枪下身","双枪动作模板"):
            symbol="主角模板牛仔/动作/"+stem
            includes=[e for e in doc.iter(N+"Include") if e.get("href")==symbol+".xml"]
            item=ET.fromstring((LIB/(symbol+".xml")).read_bytes(),PARSER)
            if len(includes)!=1 or item.get("name")!=symbol or item.get("itemID")!=includes[0].get("itemID"):
                raise ValueError("牛仔实例与库 Include 身份不一致 " + symbol)
        actor(outputs, unified=True)
        return outputs
    text=re.sub(r'(?m)^ *<Include href="主角模板牛仔/动作/CFN107-(手枪2?|双枪|持枪下身)\.xml"[^>]*/>\n','',text)
    anchor='          <Include href="主角模板牛仔/动作/手枪上身.xml"'
    if text.count(anchor)!=1:
        raise ValueError("牛仔库缺少唯一的手枪上身 Include")
    for i,mode in enumerate(MODES):
        uid="6b206900-0bf859e"+str(i)
        symbol=upper(mode, uid, outputs, hero)
        text=text.replace(anchor,'          <Include href="'+symbol+'.xml" itemID="'+uid+'" loadImmediate="false"/>\n'+anchor)
    text=text.replace(anchor,'          <Include href="'+LOWER+'.xml" itemID="6b206900-0bf859e3" loadImmediate="false"/>\n'+anchor)
    stage(outputs, ref, text)
    actor(outputs)
    return outputs


def main():
    outputs = build()
    changed = [p for p, content in outputs.items() if not p.exists() or p.read_bytes() != content]
    print("cowboy pistol XFL, updated:", [p.name for p in changed])
    if not args.check:
        for p in changed:
            p.write_bytes(outputs[p])
    if args.check and changed:
        raise SystemExit(1)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--check",action="store_true")
    args=parser.parse_args()
    main()
