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

SUPPLIES=set(('none rotary box fuel pod carousel latch panel valve candy potato core '
              'sbc g1111 chaos lead heat sleeve rocket grenade brass rifle shell flint '
              'buck drum loader breakPair clip').split())

def number(x):
    if isinstance(x,bool):return '1' if x else '0'
    if not math.isfinite(x):raise ValueError(x)
    return str(round(x,3)).removesuffix('.0')
def vector(values):return ','.join(map(number,values))
def read(path):return json.loads(path.read_text('utf-8-sig'))
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def pair(obj):return [obj['x'],obj['y']]
def signed(pts):return sum(x*pts[(i+3)%len(pts)]-pts[i+1]*pts[(i+2)%len(pts)] for i,x in enumerate(pts) if i%2==0)
def finish(r, flags):
    """Colours follow the local inventory icons. The clip name has no gameplay override."""
    ammo=flags.get('clipname')
    if ammo=='能量电池':
        return {'墨冰':'ice','狱火':'ember'}.get(r.get('tier'),'ion')
    return {'机枪贫铀穿甲弹':'du','马格南手枪弹药':'silver','榴弹弹药':'frag',
            '12号霰弹弹药':'gauge','内爆弹':'blast','复合火箭弹弹药':'tandem'}.get(ammo,'base')

def compile_record(k,r,g):
    p=g['provenance'];a=g['anchors'];flags=g['gameplayFlags'];c=g['classification'];s=a['modSockets']
    ox,oy,z=r['registration'];kind=r['mechanism'];paths=r['paths']
    if r.get('sourceOverride'):
        assert p['sourceConflict'] and r['characterId']>0 and r['library'].startswith('flashswf/arts/')
        p=dict(p,originX=ox,originY=oy,zoom=z,swf=r['library'],existingMarkers={'枪口位置':r['marker']},
               contentBboxFlash=dict(zip(('xMin','yMin','xMax','yMax'),r['localBoundsWithMarker'])))
    assert kind in TYPES and [ox,oy,z]==[p['originX'],p['originY'],p['zoom']], k
    dual='secondaryPivotCheck' in r
    assert p['existingMarkers']['枪口位置0' if dual else '枪口位置']==r['marker'] and p['swf']==r['library'],k
    if dual:assert r['secondaryPivotCheck']==p['existingMarkers']['枪口位置1'] and r.get('nativeBore') and r.get('nativeFire')
    assert set(paths)<=set('mag bolt port cover belt pump hammer lever cylinder barrel pack'.split())|{'mag2','mag3','barrel2','barrel3','cylinder2','bolt2','cover2','belt2','pump2','pack2'},k
    dx,dy=r.get('idleOffsetX',0),r.get('idleOffsetY',0)
    def points(v):return [round((x-(oy if i%2 else ox))/z+(dy if i%2 else dx),3) for i,x in enumerate(v)]
    def pos(key):return points(r[key])
    # Attachment overrides live in the equipment PNG, never the UI export.
    # Fixed rails and visual bores do not inherit an idle cut's registration.
    def mount(key):
        if key in r.get('socketPx',{}):
            x,y=r['socketPx'][key]
            return [(x-ox)/z,(y-oy)/z]
        return pair(s[key]['mountPoint'])
    def rail(key):
        d=s[key];span=d.get('railSpan') or {}
        if key in r.get('railPx',{}):
            left,right=r['railPx'][key]
            assert left<right and left<=r['socketPx'][key][0]<=right,k
            return [d['supported'],*mount(key),(left-ox)/z,(right-ox)/z]
        return [d['supported'],*mount(key),span.get('x1',0),span.get('x2',0)]
    lip=pos('lipPx');foot=points(r.get('footPx',r['lipPx']));handle=pos('handlePx')
    if dx or dy:
        assert r.get('tipReference')=='original' and r.get('nativeBore') and r.get('idleMarker'),k
    tip=[round((r['tipPx'][0]-ox)/z,3),round((r['tipPx'][1]-oy)/z,3)]
    feed=points(r.get('feedPx',r['lipPx']));ep=a['ejectionPort']
    eject=points(r['portPx']) if 'portPx' in r else pair(ep)
    portPivot=eject
    if paths.get('port') and 'portPx' not in r:
        pt=points(paths['port'])
        portPivot=[(min(pt[::2])+max(pt[::2]))/2,(min(pt[1::2])+max(pt[1::2]))/2]
        # Reuse the moving port layer, not the ejection socket, for a
        # capacitor or fuel valve. It never emits an ammunition case.
        if 'ventStroke' not in r:eject=portPivot
    hidden=r.get('hiddenLength',0)
    grip=a['hands']['offHandSupport'] or a['hands']['mainHandGrip']
    if r.get('supportPx'):grip=dict(zip(['x','y'],pos('supportPx')),role=r.get('supportRole','foregrip'))
    target=pair(a['hands']['reloadHandTarget'] or a['magazine']['wellCenter'])
    if hidden or kind in ('box','rock','rear','up','drum','bolt','grip','top','energy','canister'):
        target=[lip[i]*.36+foot[i]*.64 for i in (0,1)]
    if 'feedPx' in r:target=feed
    bbox=r.get('idleUnionBounds',p['contentBboxFlash'])
    action=c.get('shellEjectionTiming')
    delay=r.get('delayEject',3 if action=='on_cycle' or kind in ('pump','lever','internal','bolt') else 0)
    sourceAxis=a['magazine'].get('insertDirDeg')
    magAxis=r.get('axis',sourceAxis if sourceAxis is not None else -90)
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
        assert not r.get("holdFeed") or (r.get("noRound") and "mag" not in paths)
        h.extend([bool(r.get("holdFeed")),start,duration,bow,r.get("latchPitch",0),r.get("withdrawStart",0.83)])
    muzzle=s['muzzleDevice'];side=s['sideRail'];extension=s['magExtension']
    m=[*rail('opticRail'),s['opticRail'].get('builtInOptic',False),*rail('underbarrelRail'),s['underbarrelRail'].get('hasBuiltInSubweapon',False),
       side['supported'],*mount('sideRail'),side.get('emitDirDeg') or 0,side.get('hasBuiltInLaserOrLight',False),
       muzzle['supported'],muzzle.get('builtInSuppressor',False),muzzle.get('angleDeg') or 0,
       s['railBase']['supported'],s['charm']['supported'],*mount('charm'),extension['supported'],
       r.get('extendAngle',extension.get('extendDirDeg') or 90),s['barrelPeripheral']['supported'],*mount('barrelPeripheral')]
    assert len(m)==29
    # Presentation-only payload. The source artwork either owns the load,
    # or the spare is drawn separately. Neither path grants ammunition.
    supply=r.get('supplyKind','none')
    assert supply in SUPPLIES,k
    assert (supply!='none') == bool(r.get('noDrop') or flags['reloadType']=='tube'),k
    assert 0.3 <= r.get('supplyScale',1) <= 4 and 0 <= r.get('supplyTravel',0) <= 200,k
    assert not (r.get('noDrop') and 'mag' in paths) or r.get('noRound'),k
    if kind in ('rocket','pod'):
        assert r.get('nativeFire') or r.get('reloadOnly'),k
        assert not r.get('nativeFire') or r.get('holdFeed'),k
    prop=[r.get('supplyScale',1),r.get('supplyTravel',0),bool(r.get('noRound')),
          bool(r.get('manualBolt')),bool(r.get('rearFeed'))]
    if 'ventStroke' in r:
        stroke=r['ventStroke']
        assert kind in ('energy','canister') and not r['liveTexture'] and r['noRound'],k
        assert len(stroke)==2 and 0 < math.hypot(*stroke)<=6 and paths.get('port'),k
        prop.extend(stroke)
    groups=[kind,vector(h),vector(m),supply+','+vector(prop)+','+finish(r,flags)]
    pivots={'mag':lip,'bolt':handle,'port':portPivot,'cover':points(r.get('coverPx',r['handlePx'])),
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
    if 'recessPx' in r:
        key=r['recessFor']
        assert key in ('bolt','port') and paths.get(key) and not r.get('externalBolt'),k
        ink=points(r['recessPx'])
        assert len(ink)>=6 and len(ink)%2==0 and signed(ink)>0,k
        groups.append(('boltWell:' if key=='bolt' else 'portWell:')+vector(ink))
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

def verify_equipment(root, records, into, java):
    """Re-export the four equipment sources into a fresh untracked directory.
    This checks only pinned sprite identity and artwork, never a live placement.
    """
    import os,shutil,subprocess,tempfile,zipfile
    tools=root/'tools/ffdec'
    meta=read(HERE/'series.json')['sourceContract']['spriteExport']
    for path,expected in meta['tools'].items():
        if sha(tools/path)!=expected:
            raise ValueError(f'FFDec identity changed: {path}')
    for path in ('ffdec.jar','lib/ffdec_lib.jar'):
        with zipfile.ZipFile(tools/path) as z:
            props=z.read('project.properties').decode('latin-1')
        if 'version='+meta['version'] not in props.splitlines():
            raise ValueError(f'Unexpected FFDec version: {path}')
    launcher=Path(java) if java else None
    if not launcher:
        home=os.environ.get('JAVA_HOME')
        candidates=[Path(home)/'bin/java.exe',Path(home)/'bin/java'] if home else []
        command=shutil.which('java')
        if command:candidates.append(Path(command))
        for folder in ('ProgramFiles','ProgramFiles(x86)'):
            if os.environ.get(folder):
                candidates.extend(sorted(Path(os.environ[folder]).glob('Adobe/Adobe Animate */jre/bin/java.exe'),reverse=True))
        launcher=next((f for f in candidates if f.is_file()),None)
    if not launcher or not launcher.is_file():
        raise SystemExit('Provide a Java 17 executable with --java or set JAVA_HOME.')
    launcher=launcher.resolve()
    into=into.resolve()
    into.mkdir(parents=True,exist_ok=True)
    work=Path(tempfile.mkdtemp(prefix='equipment-',dir=into))
    env=dict(os.environ,**{name:str(work) for name in ('APPDATA','LOCALAPPDATA','USERPROFILE','HOME','TEMP','TMP','TMPDIR')})
    def invoke(args):
        task=subprocess.run([str(launcher),*args],env=env,cwd=work,timeout=180,
                            stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
        log=task.stdout.decode('utf8',errors='replace')
        if task.returncode:raise RuntimeError(log[-1400:])
        return log
    info={'ffdec':meta['version'],'java':invoke(['-version']).splitlines()[0],'exports':{}}
    grouped={}
    for key,r in records.items():
        if not r.get('sourceOverride'):continue
        library=r['library']
        if not (library.startswith('flashswf/arts/') and (root/library).resolve().is_relative_to(root.resolve())):
            raise ValueError(key)
        grouped.setdefault(library,[]).append((key,r))
    for library,items in grouped.items():
        if not all(sha(root/library)==r['librarySha256'] for _,r in items):
            raise ValueError('Equipment source changed: '+library)
        dest=work/Path(library).stem
        dest.mkdir()
        selected=','.join(str(int(r['characterId'])) for _,r in items)
        invoke(['-Xmx480m','-Djava.awt.headless=true','-Dfile.encoding=UTF-8',
                '-Duser.home='+str(work),'-Djava.io.tmpdir='+str(work),'-jar',str(tools/'ffdec-cli.jar'),
                '-zoom','2','-format','sprite:png','-selectid',selected,'-export','sprite',str(dest),str(root/library)])
        for key,r in items:
            sprite='DefineSprite_'+str(r['characterId'])+'_'+key
            files=[p for p in dest.rglob('1.png') if p.parent.name==sprite]
            if len(files)!=1 or sha(files[0])!=r['sha256']:
                raise ValueError('Expected exact first-frame PNG for '+key+' under '+str(dest))
            info['exports'][key]={'swf':library,'librarySha256':r['librarySha256'],
                'characterId':r['characterId'],'registration':r['registration'],
                'pngUri':files[0].relative_to(work).as_posix(),'sha256':r['sha256']}
    if len(info['exports'])!=4:raise ValueError('Incomplete equipment export')
    path=work/'manifest.json'
    path.write_text(json.dumps(info,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
    print('Verified equipment previews',len(info['exports']),info['ffdec'],info['java'],str(path))

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--check',action='store_true')
    ap.add_argument('--export-equipment',nargs='?',type=Path,const=ROOT/'tmp/gun-performance',
                    help='Verify four pinned equipment sprites via FFDec 21.1.1 in a new temporary directory')
    ap.add_argument('--java',type=Path,help='Java executable for optional headless export (tested with 17)')
    args=ap.parse_args()
    data=read(HERE/'series.json')['profiles']
    if args.export_equipment:verify_equipment(ROOT,data,args.export_equipment,args.java)
    files=outputs()
    for p,b in files.items():
        target=ROOT/p
        if target.exists() and target.read_bytes().replace(b'\r\n',b'\n')==b:continue
        if args.check:raise SystemExit('Stale '+str(p))
        target.write_bytes(b)
    print(len(data),'profiles',sum(len(q['paths']) for q in data.values()),'cut paths',sum(len(b) for b in files.values()),'bytes',Counter(r['mechanism'] for r in data.values()))
