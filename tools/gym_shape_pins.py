"""Identify the gym equipment in the actual CS6 publication, without relying on ID order.

A shape must match the reviewed DefineShape4 payload, excluding its local number,
and the placement in the actor's gym timeline. The source package separately pins
the complete SWF, source XML, renderer, PNG coverage, palette and exported SVG.
"""
from collections import Counter
import hashlib
from pathlib import Path

if __package__:
    from .skill_catalog.swf import _movie, _Sprite
else:
    from skill_catalog.swf import _movie, _Sprite


SWF = 'bbfb163be47a796654858fabcf32ec10cce74165de4ad42bf1c7e32e8ad8af3d'
JAR = '7f75b47152d955be5ccc853eb259a1a7910ea9a0bd2b41cf9b9085bcfb003952'
PAYLOADS = {
    'shape/Symbol 621':'f9370a979d2778724bba759270abe9a12ee5604a38f8c5524340b65d9fd699f3',
    'shape/Symbol 622':'9ecac5a118e30cdcc3290ad386ed897e593106db54faa7ff08d865ce152b9e2a',
    'shape/Symbol 623':'101f44930d65985855e95bb3d681de5783ed53d417bbe662a7af21287b080ba9',
}


def _timeline(sprite,version):
    sp=_Sprite(sprite.number())
    frame=1
    placements=[]
    labels={}
    for tag,payload in sprite.tags():
        if tag==1:
            frame+=1
        elif tag==43:
            labels[payload.string()]=frame
        elif tag in (4,26,70):
            prev=len(sp.refs)
            sp.place(tag,payload,version,frame)
            if len(sp.refs)>prev:
                placements.append((frame,sp.refs[-1]))
    return labels,placements


def resolve(path):
    version,stream=_movie(path.read_bytes())
    stream.number()
    actors=[]
    symbols={}
    ids={}
    by_digest={v:k for k,v in PAYLOADS.items()}
    for tag,payload in stream.tags():
        if tag==83:
            char=payload.number()
            digest=hashlib.sha256(bytes([tag])+payload.data[2:]).hexdigest()
            if digest in by_digest:
                name=by_digest[digest]
                if name in ids:
                    raise ValueError('Ambiguous source '+name)
                ids[name]=char
        elif tag==39:
            char=payload.number()
            symbols[char]=payload
        elif tag==56:
            for _ in range(payload.number()):
                char=payload.number()
                if payload.string()=='主角-男':
                    actors.append(char)
    if ids.keys()!=PAYLOADS.keys() or len(actors)!=1:
        raise ValueError('Missing gym artwork or ambiguous hero')
    labels,entry=_timeline(symbols[actors[0]],version)
    targets={i for frame,i in entry if frame==labels['挂机'] and i in symbols}
    expected=Counter([(1,ids['shape/Symbol 621'])]*2+
                     [(80,ids['shape/Symbol 622']),(156,ids['shape/Symbol 623'])])
    matches=0
    for ref in targets:
        labels,places=_timeline(symbols[ref],version)
        if (labels.get('哑铃'),labels.get('深蹲'),labels.get('木人桩'))==(2,80,156):
            if Counter((f,c) for f,c in places if c in ids.values())==expected:
                matches+=1
    if matches!=1:
        raise ValueError('Equipment is not on the published gym timeline')
    return ids


def select(ids):
    return ','.join(str(i) for i in sorted(ids.values()))


if __name__=='__main__':
    import sys
    swf=Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parents[1]/'flashswf/arts/things0.swf'
    print('Audited equipment',resolve(swf),'SWF SHA256',hashlib.sha256(swf.read_bytes()).hexdigest())
