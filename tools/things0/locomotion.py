"""Compile the authored player poses into one direct, timeline-owned man per gait family.

The registered non-exported score and the nine original clips remain editable.
The public labels, control clips, action slots and all non-gait event handlers
keep their existing frames. There is no second man, input tick or wrapper.
"""
from __future__ import annotations
import argparse
from copy import deepcopy
import json
from pathlib import Path
import re
from .layout import ROOT, BASE
from .xfl import ET, NS, URL, tag, parse, projected, semantic, uid, sha
from .sync import atomic

PLAYER = '主角-男'
SCORE = '主角动画层/主角状态编排'
FAMILIES = ('空手', '兵器', '手雷')
POSES = ('站立','行走','跑')
XML = '.xml'


def track(symbol,name):
    layers = symbol.findall('./{*}timeline/{*}DOMTimeline/{*}layers/{*}DOMLayer')
    found = [n for n in layers if n.get('name')==name]
    if len(found)!=1:
        raise ValueError('Expected one track '+name)
    return found[0].find(NS+'frames')


def code(node, text):
    a = tag(node,'Actionscript')
    tag(a,'script').text = ET.CDATA(text)
    return a


def new_frame(i,duration=1,script=None):
    f = ET.Element(NS+'DOMFrame',index=str(i),keyMode='9728')
    if duration != 1:
        f.set('duration',str(duration))
    if script:
        code(f,script)
    tag(f,'elements')
    return f


def frame_end(f):
    return int(f.get('index')) + int(f.get('duration',1))


def clean(src):
    return re.sub(r'/\*.*?\*/|//[^\n]*','',src,flags=re.S).strip()


def score_xml(raw):
    src = parse(raw)
    if src.get('name')!=PLAYER or src.get('linkageIdentifier')!=PLAYER:
        raise ValueError('Expected the original exported player symbol')
    ref = parse(projected(raw,uid(SCORE)))
    ref.set('name',SCORE)
    ref.find('./{*}timeline/{*}DOMTimeline').set('name',SCORE.split('/')[-1])
    return ET.tostring(ref,encoding='utf-8')


def as_block(text):
    return '\n'.join(x.rstrip() for x in text.splitlines()).strip()


def segments(lib, score, family):
    labels = {f.get('name'):f for f in track(score,'Labels Layer') if f.get('name')}
    animation = {int(f.get('index')):f for f in track(score,'动画层')}
    rows = []
    offset = 0
    for state in POSES:
        name = family + state
        i = int(labels[name].get('index'))
        f = animation[i]
        if frame_end(f)!=frame_end(labels[name]) or (rows and rows[-1]['end']!=i):
            raise ValueError('Gaits need adjacent, complete authored placements '+name)
        instance, = f.findall('./{*}elements/{*}DOMSymbolInstance')
        if instance.get('name') != 'man' or instance.find(NS+'filters') is not None:
            raise ValueError('Unexpected man transform or instance '+name)
        m = instance.find('./{*}matrix/{*}Matrix').attrib
        if set(m)-{'a','d','tx','ty'}:
            raise ValueError('Rotated/skewed root needs manual review '+name)
        donor = instance.get('libraryItemName')
        root = parse((lib/(donor+'.xml')).read_bytes())
        layers = root.findall('./{*}timeline/{*}DOMTimeline/{*}layers/{*}DOMLayer')
        if not layers or any(l.get('layerType') or l.get('parentLayerIndex') for l in layers):
            raise ValueError('Unexpected motion layer group '+name)
        duration = max(frame_end(k) for l in layers for k in l.findall('./{*}frames/{*}DOMFrame'))
        rows.append(dict(name=name, index=i, end=frame_end(f), matrix=tuple(m[k] for k in ('a','d','tx','ty')),
                         donor=donor,layers=layers,duration=duration,offset=offset,
                         event=clean(instance.findtext('./{*}Actionscript/{*}script',''))))
        # A last-frame hold or tween must see a blank key before the next motion.
        offset += duration+1
    return rows


def relabel(layer,prefix,labels):
    for f in layer.findall('./{*}frames/{*}DOMFrame'):
        if f.get('name') in labels:
            f.set('name',prefix+f.get('name'))
        for script in f.findall('./{*}Actionscript/{*}script'):
            text = script.text or ''
            def rename(match):
                name = match[2]
                if name not in labels:
                    raise ValueError('Unknown local pose label '+name)
                return match[1]+prefix+name+match[3]
            if re.search(r'\bgotoAnd(?:Play|Stop)\s*\(\s*\d',clean(text)):
                raise ValueError('A numeric action jump requires explicit retiming')
            script.text = ET.CDATA(re.sub(r'(\bgotoAnd(?:Play|Stop)\s*\(\s*")([^"]+)(")',rename,text))


def compose(family, rows):
    name = '主角动画层/'+family+'步态'
    out = ET.Element(NS+'DOMSymbolItem',nsmap={None:URL},name=name,itemID=uid(name))
    layers = tag(tag(tag(out,'timeline'),'DOMTimeline',name=name.split('/')[-1]),'layers')
    loops = tag(tag(layers,'DOMLayer',name='片段循环',color='#BB6633'),'frames')
    for index,row in enumerate(rows):
        start, length = row['offset'],row['duration']
        if index:
            labels = {f.get('name') for l in row['layers'] for f in l.findall('./{*}frames/{*}DOMFrame')
                      if f.get('name') and f.get('labelType','name')=='name'}
        loops.append(new_frame(start,length))
        loops.append(new_frame(start+length,script='gotoAndPlay('+str(start+1)+');'))
        for l in row['layers']:
            layer = deepcopy(l)
            layer.set('name',POSES[index]+' · '+l.get('name',''))
            for key in ('current','isSelected'):
                layer.attrib.pop(key,None)
            if index:
                relabel(layer,POSES[index]+'-',labels)
            elif family=='空手':
                # AVM1 can still deliver a queued F1 action after the load
                # handler selected the walking/running segment. Only a real
                # standing entry may apply the gender/stance selector.
                for script in layer.findall('./{*}frames/{*}DOMFrame[@index="0"]/{*}Actionscript/{*}script'):
                    script.text=ET.CDATA('if (_parent._currentframe < '+str(row['end']+1)+') {\n'+
                                         (script.text or '')+'\n}')
            frames = layer.find(NS+'frames')
            if int(frames[0].get('index'))!=0:
                raise ValueError('Non-zero first keyframe in '+name)
            for f in frames:
                f.set('index',str(start+int(f.get('index'))))
            if start:
                frames.insert(0,new_frame(0,start))
            # A native implicit wrap goes straight from the live last frame
            # to the first. The jump key cannot clear the slots for one tick:
            # doing so resurrects the unconfigured basic limbs before onLoad.
            last = frames[-1]
            if index and family!='兵器' and frame_end(last)==start+length:
                last.set('duration',str(int(last.get('duration',1))+1))
            # Keep disjoint authored layers so a classic tween can never
            # interpolate between different motions.
            layers.append(layer)
    return name,ET.tostring(out,encoding='utf-8',pretty_print=True)


def controller(family,rows):
    """One dispatch per change. A direct label jump can precede the native load event."""
    body = []
    for r in reversed(rows):
        if (type(r['index']) is not int or type(r['end']) is not int or
                not 0 <= r['index'] < r['end'] <= 65535):
            raise ValueError('Invalid gait frame range: '+family)
        a,d,x,y = r['matrix']
        start = r['offset']+1
        body.append('if (frame >= '+str(r['index']+1)+') {')
        body.append('    if (this.__gaitFirst == '+str(start)+') return;')
        body.append('    this.__gaitFirst = '+str(start)+';')
        # The actor's frame changes before its forwarding action runs. A skin
        # from the outgoing pose can still have a queued deferred load event.
        body.append('    if (this.__gaitPlacement) this.__gaitPlacement.retired = true;')
        body.append('    this.__gaitPlacement = {first:'+str(r['index']+1)+', last:'+str(r['end'])+'};')
        body.append('    this._x = '+x+'; this._y = '+y+';')
        body.append('    this._xscale = '+a+' * 100; this._yscale = '+d+' * 100;')
        if family=='兵器' and start==1:
            event = re.fullmatch(r'onClipEvent\s*\(\s*load\s*\)\s*\{(.*)\}',r['event'],re.S)
            if not event:
                raise ValueError('Missing authored weapon selection')
            selector = re.sub(r'(?<![.\w])(gotoAndStop|gotoAndPlay|play)\(',r'this.\1(',
                              event[1].replace('_parent.', 'this._parent.'))
            body.append('    this.gotoAndPlay(1);')
            body.extend('    '+line.rstrip().expandtabs(4) for line in selector.strip().splitlines() if line.strip())
        else:
            if r['event'] and family!='手雷':
                raise ValueError('Unmapped movement clip event '+r['name'])
            body.append('    this.gotoAndPlay('+str(start)+');')
        body.append('    return;')
        body.append('}')
    setup = ('this.__gaitFamily = "'+family+'";\n'
             'this.__selectGait = function(frame:Number):Void {\n' +
             '\n'.join('    '+s for s in body) +
             '\n};\nthis.__selectGait(_parent._currentframe);\n')
    if family=='手雷':
        if len({' '.join(r['event'].split()) for r in rows})!=1:
            raise ValueError('Hand grenade listeners are no longer identical')
        text,n = re.subn(r'^(onClipEvent\s*\(\s*load\s*\)\s*\{)',lambda m:m[1]+'\n'+setup,
                         rows[0]['event'],count=1)
        if n!=1 or text.count('enterFrame')!=1:
            raise ValueError('Missing grenade load/input listener')
        return as_block(text)
    return 'onClipEvent(load) {\n'+setup+'}'


def generate(lib,source,player_id):
    score = parse(source)
    if score.attrib['name']!=SCORE or score.get('linkageIdentifier'):
        raise ValueError('Unexpected player score')
    hero = deepcopy(score)
    hero.set('name',PLAYER)
    hero.set('itemID',player_id)
    hero.set('linkageExportForAS','true')
    hero.set('linkageIdentifier',PLAYER)
    hero.find('./{*}timeline/{*}DOMTimeline').set('name',PLAYER)
    poses = track(hero,'动画层')
    cues = {}
    result = {}
    metadata = []
    for family in FAMILIES:
        rows = segments(lib,score,family)
        name,data = compose(family,rows)
        result[name]=data
        first,last = rows[0],rows[-1]
        key = poses.find("./{*}DOMFrame[@index='%d']"%first['index'])
        key.set('duration',str(last['end']-first['index']))
        item = key.find('./{*}elements/{*}DOMSymbolInstance')
        item.set('libraryItemName',name)
        for old in item.findall(NS+'Actionscript'):
            item.remove(old)
        code(item,controller(family,rows))
        for row in rows:
            pos = row['index']
            if pos!=first['index']:
                poses.remove(poses.find("./{*}DOMFrame[@index='%d']"%pos))
            # gotoAndStop(frame) may enter a non-label frame while the same man survives.
            # The selection guard on man prevents a restart inside the active segment.
            for cue in range(pos, row['end']):
                cues[cue]=('if (this.man.__gaitFamily == "'+family+'" && this.man._parent === this && '
                           'this.man.getDepth() < 0) {\n    this.man.__selectGait(this._currentframe);\n}')
            metadata.append({k:v for k,v in row.items() if k not in ('layers','event')})
    layers = hero.find('./{*}timeline/{*}DOMTimeline/{*}layers')
    changes = tag(tag(layers,'DOMLayer',name='步态转发',color='#777777'),'frames')
    prev = 0
    for start,src in sorted(cues.items()):
        if start>prev:
            changes.append(new_frame(prev,start-prev))
        changes.append(new_frame(start,script=src))
        prev=start+1
    result[PLAYER]=ET.tostring(hero,encoding='utf-8',pretty_print=True)
    return result,metadata


def reproduce(root=ROOT,write=False,initialize=False):
    lib = root/BASE/'LIBRARY'
    docfile = lib.parent/'DOMDocument.xml'
    docbytes = docfile.read_bytes()
    doc = parse(docbytes)
    manifest = root/('tools/things0/gaits.json' if root==ROOT else 'gaits.json')
    owner = lib/(SCORE+XML)
    if initialize:
        if root==ROOT or manifest.exists() or owner.exists():
            raise ValueError('Initialize only once in a fresh isolated copy')
        source = score_xml((lib/(PLAYER+XML)).read_bytes())
    else:
        source = owner.read_bytes()
    ids = {item.get('href')[:-4]:item.get('itemID') for item in doc.iterfind('./{*}symbols/{*}Include')}
    generated,rows = generate(lib,source,ids[PLAYER])
    changes = {}
    def plan(dest, value):
        before = dest.read_bytes() if dest.is_file() else None
        # A Windows checkout may translate plain JSON to CRLF. Keep semantic
        # drift checks strict on XFL and ignore only the manifest line ending.
        if dest == manifest and before is not None and before.replace(b'\r\n', b'\n') == value:
            return
        if before != value:
            changes[dest] = (before,value)
    if initialize:
        if set(ids) & ({SCORE}|(set(generated)-{PLAYER})):
            raise ValueError('Refusing to replace another symbol')
        plan(owner,source)
        extra = [SCORE,*sorted(set(generated)-{PLAYER})]
        if any((lib/(n+XML)).exists() for n in extra):
            raise ValueError('Unregistered source would be overwritten')
        lines = ''.join(f'          <Include href="{n}.xml" itemID="{uid(n)}" loadImmediate="false"/>\n' for n in extra)
        text = docbytes.decode('utf-8')
        marker = '          <Include href="主角-男.xml"'
        if text.count(marker)!=1:
            raise ValueError('Original document differs from the migration base')
        plan(docfile,text.replace(marker,lines+marker).encode('utf-8'))
        previous = {}
    else:
        previous = json.loads(manifest.read_bytes())['outputs']
        for n in [SCORE,*generated]:
            if ids.get(n) != parse(source if n==SCORE else generated[n]).get('itemID'):
                raise ValueError('Incorrect or missing player Include: '+n)
        if previous.keys() != generated.keys():
            raise ValueError('Unexpected output set')
    recorded = {}
    for name,data in generated.items():
        digest = recorded[name] = semantic(data)
        dest = lib/(name+XML)
        current = semantic(dest.read_bytes()) if dest.is_file() else None
        if current != digest:
            if not initialize and current is not None and current!=previous[name]:
                raise ValueError('Local player edit. Preserve and reconcile with the original first: '+name)
            plan(dest,data)
    receipt = dict(schema=1,author=SCORE,segments=rows,outputs=recorded)
    plan(manifest,(json.dumps(receipt,indent=2,ensure_ascii=False)+'\n').encode('utf-8'))
    if changes and not (write or initialize):
        raise ValueError('Player authoring changes require python -m tools.things0.locomotion --write: '+
                         ', '.join(p.name for p in changes))
    done = []
    try:
        for dest,(before,after) in changes.items():
            if dest.resolve()!=dest or not dest.is_relative_to(root):
                raise ValueError('Unexpected output location: '+str(dest))
            if (dest.read_bytes() if dest.exists() else None)!=before:
                raise ValueError('Concurrent change: '+str(dest))
            atomic(dest,after)
            done.append((dest,before,after))
    except BaseException:
        for dest,before,after in reversed(done):
            if dest.exists() and dest.read_bytes()==after:
                if before is None:
                    dest.unlink()
                else:
                    atomic(dest,before)
        raise
    return dict(families=len(FAMILIES),poses=len(rows),outputs=len(generated),writes=len(changes))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stage',type=Path,default=ROOT)
    flags=parser.add_mutually_exclusive_group()
    flags.add_argument('--initialize',action='store_true')
    flags.add_argument('--write',action='store_true')
    args=parser.parse_args()
    print(json.dumps(reproduce(args.stage.resolve(),args.write,args.initialize)))
