"""Compile reviewed artwork pins into lazy AS2 pages, independent of the 39 pilot skins."""
import hashlib,json,math,sys,re,argparse
from pathlib import Path
from collections import Counter
ROOT=Path(__file__).resolve().parents[2]
DEST=Path('scripts/类定义/org/flashNight/arki/unit/Action/Shoot')
MOD="org.flashNight.arki.unit.Action.Shoot."
HERE=Path(__file__).parent
PAGE_COUNT=14
TYPES=set('box rock rear up drum bolt grip top lever tube pump internal break gate cylinder topbreak energy canister rocket pod belt rotary custom'.split())

def number(x):
    if isinstance(x,bool):return '1' if x else '0'
    if not math.isfinite(x):raise ValueError(x)
    return str(round(x,3)).removesuffix('.0')
def vector(values):return ','.join(map(number,values))
def read(path):return json.loads(path.read_text('utf-8-sig'))
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def pair(obj):return [obj['x'],obj['y']]
def signed(pts):return sum(x*pts[(i+3)%len(pts)]-pts[i+1]*pts[(i+2)%len(pts)] for i,x in enumerate(pts) if i%2==0)
def compile_record(k,r,g):
    p=g['provenance'];a=g['anchors'];flags=g['gameplayFlags'];c=g['classification'];s=a['modSockets']
    ox,oy,z=r['registration'];kind=r['mechanism'];paths=r['paths']
    if r.get('sourceOverride'):
        assert p['sourceConflict'] and r['characterId']>0 and r['library'].startswith('flashswf/arts/')
        p=dict(p,originX=ox,originY=oy,zoom=z,swf=r['library'],existingMarkers={'枪口位置':r['marker']},
               contentBboxFlash=dict(zip(('xMin','yMin','xMax','yMax'),r['localBoundsWithMarker'])))
        if k=='枪-手枪-m9':
            s['opticRail']['mountPoint']['y']=-34
            s['underbarrelRail']['mountPoint']['y']=-17
    assert kind in TYPES and [ox,oy,z]==[p['originX'],p['originY'],p['zoom']], k
    dual='secondaryPivotCheck' in r
    assert p['existingMarkers']['枪口位置0' if dual else '枪口位置']==r['marker'] and p['swf']==r['library'],k
    if dual:assert r['secondaryPivotCheck']==p['existingMarkers']['枪口位置1'] and r.get('nativeBore') and r.get('nativeFire')
    assert set(paths)<=set('mag bolt port cover belt pump hammer lever cylinder barrel pack'.split())|{'mag2','mag3','barrel2','barrel3','cylinder2','bolt2','cover2','belt2','pump2','pack2'},k
    dx,dy=r.get('idleOffsetX',0),r.get('idleOffsetY',0)
    def points(v):return [round((x-(oy if i%2 else ox))/z+(dy if i%2 else dx),3) for i,x in enumerate(v)]
    def pos(key):return points(r[key])
    def mount(key):return pair(s[key]['mountPoint'])
    def rail(key):
        d=s[key];span=d.get('railSpan') or {}
        return [d['supported'],*mount(key),span.get('x1',0),span.get('x2',0)]
    lip=pos('lipPx');foot=points(r.get('footPx',r['lipPx']));tip=[round((r['tipPx'][0]-ox)/z,3),round((r['tipPx'][1]-oy)/z,3)];handle=pos('handlePx')
    feed=points(r.get('feedPx',r['lipPx']));ep=a['ejectionPort']
    eject=points(r['portPx']) if 'portPx' in r else pair(ep)
    if paths.get('port') and 'portPx' not in r:
        pt=points(paths['port'])
        eject=[(min(pt[::2])+max(pt[::2]))/2,(min(pt[1::2])+max(pt[1::2]))/2]
    hidden=r.get('hiddenLength',0)
    grip=a['hands']['offHandSupport'] or a['hands']['mainHandGrip']
    if r.get('supportPx'):grip=dict(zip(['x','y'],pos('supportPx')),role='foregrip')
    target=pair(a['hands']['reloadHandTarget'] or a['magazine']['wellCenter'])
    if hidden or kind in ('box','rock','rear','up','drum','bolt','grip','top','energy','canister'):
        target=[lip[i]*.36+foot[i]*.64 for i in (0,1)]
    if 'feedPx' in r:target=feed
    bbox=r.get('idleUnionBounds',p['contentBboxFlash'])
    action=c.get('shellEjectionTiming')
    delay=r.get('delayEject',3 if action=='on_cycle' or kind in ('pump','lever','internal','bolt') else 0)
    magAxis=r.get('axis',a['magazine'].get('insertDirDeg') or -90)
    if kind in ('up','top') and 'axis' not in r:magAxis=90
    h=[*pair(r['marker']),*tip,a['muzzle'].get('angleDeg') or 0,*eject,ep.get('ejectDirDeg') or -50,
       *handle,r['travel'],*lip,*foot,magAxis,*feed,r.get('lipHalfWidth',8),r.get('extensionHalfWidth',10),
       *target,*pair(grip),grip.get('role')=='foregrip',hidden,
       r.get('reciprocates','bolt' in paths and 'port' not in paths and kind not in ('bolt','internal','pump','lever')),
       *[bbox[p] for p in ('xMin','yMin','xMax','yMax')],bool(r.get('nativeBore')),bool(r.get('liveTexture')),
       delay,flags['reloadType']=='tube',bool(r.get('heavy')),max(1,int(flags.get('capacity') or 1)),
       bool(r.get('hiddenBolt')),action=='on_reload',bool(r.get('noDrop')),bool(r.get('externalBolt')),bool(r.get('axial')),bool(r.get('tubePx')),*points(r.get('tubePx',[0,0,0,0])),bool(r.get('nativeFire')),r.get('idleFrame',1),r.get('otherFrame',-1),bool(r.get('shellRack')),r.get('coverAngle',-48),bool(r.get('flint')),bool(r.get('nativeBelt')),r.get('idleNode')=='skin.动画',
       dual,*pair(r['secondaryPivotCheck'] if dual else r['marker']),*points(r.get('secondaryFeedPx',r['lipPx'])),bool(r.get('sourceOverride') and k in ('枪-手枪-m9','枪-手枪-COLT PYTHON')),bool(r.get('serviceLatch')),r.get('serviceDy',0),'idleMarker' in r,*pair(r.get('idleMarker',r['marker'])),dx,dy,bool(r.get('payloadOnly')),bool(r.get('reloadOnly'))]
    assert len(h)==70
    # Optional three-phase launcher reach. No per-frame profile lookup.
    if r.get("holdFeed") or "handoff" in r or "withdrawStart" in r:
        start,duration,bow=r.get("handoff",[0.73,0.10,0])
        assert kind in ("rocket","pod") and 0 <= start < start + duration <= 1
        assert not r.get("holdFeed") or (r.get("nativeFire") and "mag" not in paths)
        h.extend([bool(r.get("holdFeed")),start,duration,bow,r.get("latchPitch",0),r.get("withdrawStart",0.83)])
    muzzle=s['muzzleDevice'];side=s['sideRail'];extension=s['magExtension']
    m=[*rail('opticRail'),s['opticRail'].get('builtInOptic',False),*rail('underbarrelRail'),s['underbarrelRail'].get('hasBuiltInSubweapon',False),
       side['supported'],*mount('sideRail'),side.get('emitDirDeg') or 0,side.get('hasBuiltInLaserOrLight',False),
       muzzle['supported'],muzzle.get('builtInSuppressor',False),muzzle.get('angleDeg') or 0,
       s['railBase']['supported'],s['charm']['supported'],*mount('charm'),extension['supported'],
       r.get('extendAngle',extension.get('extendDirDeg') or 90),s['barrelPeripheral']['supported'],*mount('barrelPeripheral')]
    assert len(m)==29
    groups=[kind,vector(h),vector(m)]
    pivots={'mag':lip,'bolt':handle,'port':eject,'cover':points(r.get('coverPx',r['handlePx'])),
            'belt':points(r.get('beltPx',r['lipPx'])),'pump':lip,'hammer':handle,'lever':lip,'cylinder':lip,'barrel':lip,'pack':lip}
    for role,v in paths.items():
        if dual and role=='cylinder2':pivots[role]=pos('secondaryLipPx')
        name=role if dual and role=='cylinder2' else role.rstrip('23')
        assert name==role or name in paths
        q=points(v)
        assert (len(q)>=6 and len(q)%2==0 and signed(q)>0) or (not q and name=='mag' and hidden>0),(k,role)
        groups.append(name+':'+vector(pivots[name]+q))
    for v in r.get('bridgePx',[]):
        assert len(v)>=6 and len(v)%2==0
        groups.append('bridge:'+vector(points(v)))
    return '|'.join(groups)

def outputs(root=ROOT):
    atlas=read(root/'data/gun-atlas/atlas.v1.json')['dressups']
    data=read(HERE/'series.json')['profiles']
    pilot=set(read(HERE/'pilot-sources.json'))|set(read(HERE/'batch32.json')['profiles'])
    assert data and not pilot.intersection(data)
    pages=[[] for _ in range(PAGE_COUNT)]
    libraries={}
    for i,(k,r) in enumerate(sorted(data.items())):
        g=atlas[k];p=g['provenance'];swf=r['library']
        if swf not in libraries:libraries[swf]=sha(root/swf)
        assert libraries[swf]==r['librarySha256'],(swf,k)
        if not r.get('sourceOverride'):
            assert libraries[swf]==p['swfSha256'] and sha(root/p['pngUri'])==r['sha256'],k
        else:
            # Ambiguous UI exports are not the equipment. Pin the library,
            # symbol and registration instead of reading the UI bitmap.
            assert p['sourceConflict'] and k in ('枪-手枪-m9','枪-手枪-COLT PYTHON','枪-长枪-G36','枪-长枪-能量狙击枪')
        assert r['item'] in g['identity']['items']
        row=compile_record(k,r,g)
        pages[i%PAGE_COUNT].append((k,row))
    mapping=[];out={}
    for i,bunch in enumerate(pages):
        name='GunSeriesPage'+chr(65+i)
        lines=['// Generated by tools/gun-performance/build-series.py.','class '+MOD+name+' {','    public static function row(id:String):String {']
        for k,v in bunch:
            key=json.dumps(k,ensure_ascii=False)
            lines.append('        if (id=='+key+') return "'+v+'";')
        mapping.append('            '+name+'.register(pages);')
        lines.extend(['        return null;','    }','    public static function register(index:Object):Void {'])
        lines.extend('        index['+json.dumps(k,ensure_ascii=False)+']=row;' for k,v in bunch)
        lines.extend(['    }','}'])
        b=('\n'.join(lines)+'\n').encode('utf-8-sig')
        assert len(b)<33000,(name,len(b))
        out[DEST/(name+'.as')]=b
    template=(HERE/'series.as.template').read_text('utf-8-sig').rstrip()
    assert template.count('// @pages')==1
    out[DEST/'GunSeries.as']=(template.replace('            // @pages','\n'.join(mapping))+'\n').encode('utf-8-sig')
    return out

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--check',action='store_true')
    args=ap.parse_args()
    data=read(HERE/'series.json')['profiles']
    files=outputs()
    for p,b in files.items():
        target=ROOT/p
        if target.exists() and target.read_bytes().replace(b'\r\n',b'\n')==b:continue
        if args.check:raise SystemExit('Stale '+str(p))
        target.write_bytes(b)
    print(len(data),'profiles',sum(len(q['paths']) for q in data.values()),'cut paths',sum(len(b) for b in files.values()),'bytes',Counter(r['mechanism'] for r in data.values()))
