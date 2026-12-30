"""Lossless audit of the DefineSound records in each published library.

The local ID can change. The audio format, sample count, actual compressed data,
multiplicity and assigned public names must survive a move unchanged.
"""
from __future__ import annotations
import argparse
from collections import Counter
import json
from pathlib import Path
from tools.skill_catalog.swf import _movie
from .layout import ROOT, LIBRARIES
from .xfl import sha


def records(raw):
    _, movie = _movie(raw)
    movie.number()
    audio, names = {},{}
    for kind, rec in movie.tags():
        if kind == 14:
            cid = rec.number()
            data = rec.data[2:]
            if len(data)<6 or cid in audio:
                raise ValueError('Invalid DefineSound')
            audio[cid] = dict(encoding=data[0],samples=int.from_bytes(data[1:5],'little'),
                              bytes=len(data),sha256=sha(data))
        elif kind == 56:
            for _ in range(rec.number()):
                cid = rec.number()
                names[cid]=rec.string()
    return sorted((dict(name=names.get(cid,''),**info) for cid,info in audio.items()),
                  key=lambda a:(a['name'],a['sha256']))


def compare(before,after,allow_new=False):
    def index(rows):
        return Counter((r['name'],r['sha256']) for r in rows)
    missing,added=index(before)-index(after),index(after)-index(before)
    if missing or (added and not allow_new):
        raise ValueError('DefineSound mismatch: missing/changed %d, new/changed %d. Check native sound settings and republish the affected XFL.' %
                         (sum(missing.values()),sum(added.values())))
    return len(before)


def event_tracks(raw):
    """Group event frame, audio payload and SOUNDINFO by owning timeline.

    Sprite and sound IDs may move on a CS6 rebuild. Empty stream headers are
    emitted even for silent sprites. A stream block, however, is real audio.
    """
    _, movie = _movie(raw)
    movie.number()
    sounds, tracks = {}, []
    for kind, rec in movie.tags():
        if kind == 14:
            sounds[rec.number()] = sha(rec.data[2:])
        elif kind in (15,19,89):
            raise ValueError('Unexpected main timeline sound')
        elif kind == 39:
            rec.number()
            length = rec.number()
            frame, events = 1, []
            for tag, data in rec.tags():
                if tag == 1:
                    frame += 1
                elif tag == 15:
                    events.append((frame,data.number(),data.data[2:].hex()))
                elif tag in (19,89):
                    raise ValueError('Unexpected stream or class sound')
            if events:
                tracks.append((length,events))
    return Counter((length,tuple((at,sounds[cid],info) for at,cid,info in cues))
                   for length,cues in tracks)


def expected_tracks(policy, key):
    from .audio import service_cues
    owners = {}
    for row in service_cues(policy, key):
        event = (row['frame'], row['sfx'], not row.get('existing', False),
                 row['symbol'].startswith('容器/战技容器/'))
        owners.setdefault(row['symbol'], []).append(event)
    return Counter((policy['cueFrames'][name], tuple(sorted(events)))
                   for name, events in owners.items())


def script_tracks(raw, policy):
    """Check literal service calls by published sprite length and frame.

    The XFL check verifies the complete snippet. Only the player fixtures
    assert actual delivery, including interruption, mute and reentry.
    """
    ids = {row['sfx'] for row in policy['events']} | {policy['reloadRack']['sfx']}
    names = {name.encode('utf8')+b'\0': name for name in ids}
    api = '播放音效'.encode('utf8')+b'\0'
    pause = '暂停'.encode('utf8')+b'\0'
    _, movie = _movie(raw)
    movie.number()
    tracks = Counter()
    for kind, rec in movie.tags():
        if kind != 39:
            continue
        rec.number()
        length, frame, found = rec.number(), 1, []
        for tag, action in rec.tags():
            if tag == 1:
                frame += 1
            elif tag == 12 and api in action.data:
                for token, name in names.items():
                    if token in action.data:
                        found.append((frame, name, pause in action.data,
                                      b'getDepth\0' in action.data))
        if found:
            tracks[length, tuple(sorted(found))] += 1
    return tracks


def check(root, keys, old=None, *, inspect_only=False, swf=None):
    if swf is not None and (len(keys)!=1 or old is not None):
        raise ValueError('Explicit SWF requires one named library')
    raw={name:(swf or root/(LIBRARIES[name]+'.swf')).read_bytes() for name in keys}
    actual={name:records(data) for name,data in raw.items()}
    if old is not None:
        compare(records(old.read_bytes()),[row for rows in actual.values() for row in rows])
    elif not inspect_only:
        reviewed=json.loads(Path(__file__).with_name('sounds.json').read_bytes())
        from .audio import plan
        policy = plan()
        for key,rows in actual.items():
            compare(reviewed[key],rows)
            if event_tracks(raw[key]):
                raise ValueError('Unexpected embedded StartSound: '+key)
            if script_tracks(raw[key], policy) != expected_tracks(policy, key):
                raise ValueError('Service cue frame, owner or audio changed: '+key)
    return actual


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--stage',type=Path,default=ROOT)
    p.add_argument('--before',type=Path,help='Original unsplit things0.swf for a strict migration audit')
    p.add_argument('--library',choices=tuple(LIBRARIES))
    p.add_argument('--swf',type=Path,help='Use the actual published file for --library')
    p.add_argument('--inventory',action='store_true',help='Only list current records for a deliberate sound change')
    p.add_argument('--report',type=Path)
    args=p.parse_args()
    if args.swf and not args.library:
        p.error('--swf requires --library')
    if args.before and (args.library or args.inventory):
        p.error('--before requires the complete group')
    if args.inventory and not args.report:
        p.error('Specify a scratch --report for review')
    data=check(args.stage.resolve(),[args.library] if args.library else LIBRARIES,args.before,inspect_only=args.inventory,swf=args.swf)
    if args.report:
        args.report.write_text(json.dumps(data,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
    print('Inventory' if args.inventory else 'Verified DefineSound and StartSound records', {k:len(v) for k,v in data.items()})
