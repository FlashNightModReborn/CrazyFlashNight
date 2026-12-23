#!/usr/bin/env python3
"""Current authored recipes -> interfaces; frozen evidence is labelled separately."""
from pathlib import Path
import json, math, re, runpy, xml.etree.ElementTree as ET
ROOT=Path(__file__).resolve().parents[2]
N={'x':'http://ns.adobe.com/xfl/2008/'}
MATRIX_DEFAULTS={'a':1,'b':0,'c':0,'d':1,'tx':0,'ty':0}
def read(path): return (ROOT/path).read_text(encoding='utf-8-sig')
def ps_array(source,key): return re.findall(r"'([^']+)'",re.search(re.escape(key)+r'\s*=\s*@\((.*?)\)',source,re.S)[1])

def validate_interfaces(assembly,symbol_loader):
    """Independent arithmetic from author inputs; loader may serve a managed fixture."""
    count=0
    def check(value,label):
        nonlocal count
        assert value,label
        count+=1
    def finite(values,label):
        check(all(type(v) in (float,int) and math.isfinite(v) for v in values),label)
    def compare(instance,expected,label):
        check(instance is not None,label+' exists')
        element=instance.find('x:matrix/x:Matrix',N)
        actual=[float(element.get(k,d)) if element is not None else d for k,d in MATRIX_DEFAULTS.items()]
        finite(actual,label+' finite output')
        for key,value,want in zip(MATRIX_DEFAULTS,actual,expected):
            check(abs(value-want)<1e-8,label+'/'+key+' follows current recipe')
    prefix=assembly['namespace']
    for spec in assembly['weapons'].values():
        finite([spec['dressupScale'],*spec['grip'],*spec['muzzle']],'weapon geometry finite')
        scale=spec['dressupScale']
        for variant in spec['variants']:
            name=variant['dressup'];root=symbol_loader(prefix+'/'+name)
            placement=variant.get('restoredPlacement')
            if placement is not None:
                muzzle=placement['muzzle'];animation=placement['animationMatrix']
                check(len(muzzle)==2 and len(animation)==6,name+' placement arity')
            else:
                snap=lambda value:round(value*20)/20
                translation=[snap(-v*scale) for v in spec['grip']]
                muzzle=[snap(spec['muzzle'][i]*scale+translation[i]) for i in (0,1)]
                visual_scale=variant.get('animationScale',scale)
                animation=[visual_scale,0,0,visual_scale,*translation]
            finite([*muzzle,*animation],name+' current input finite')
            check(abs(animation[0]*animation[3]-animation[1]*animation[2])>1e-12,name+' nonsingular animation basis')
            instances=root.findall('.//x:DOMSymbolInstance',N)
            for key in ('枪口位置','动画'):
                check(sum(e.get('name')==key for e in instances)==1,name+'/'+key+' exists exactly once')
            positions={e.get('name'):e for e in instances if e.get('name')}
            compare(positions.get('枪口位置'),[1,0,0,1,*muzzle],name+'/枪口位置')
            compare(positions.get('动画'),animation,name+'/动画')
            check(root.get('linkageIdentifier')==name,name+' declared linkage is exported')
            for key in ('枪口位置','动画'):
                dependency=positions[key].get('libraryItemName','').replace('\\','/')
                check(bool(dependency) and symbol_loader(dependency) is not None,name+'/'+key+' reachable')
    cannon=assembly['bullets']['cannonball'];root=symbol_loader(prefix+'/'+cannon['linkage'])
    areas=[e for e in root.findall('.//x:DOMSymbolInstance',N) if e.get('name')=='area']
    check(len(areas)==1,'one authored SBC area interface')
    box=cannon['hitbox'];check(len(box)==4,'SBC hitbox has four coordinates');finite(box,'SBC current hitbox finite')
    x0,y0,x1,y1=box
    check(x1>x0 and y1>y0,'SBC area positive dimensions; size remains author input')
    compare(areas[0],[x1-x0,0,0,y1-y0,round((x0+x1)*10)/20,round((y0+y1)*10)/20],'SBC/area')
    dependency=areas[0].get('libraryItemName','').replace('\\','/')
    check(bool(dependency) and symbol_loader(dependency) is not None,'SBC area geometry resolves')
    for name in ('球体','烈焰层'):
        check(len([e for e in root.findall('.//x:DOMSymbolInstance',N) if e.get('name')==name])==1,
              'SBC authored '+name+' remains independently addressable')
    scripts='\n'.join(e.text or '' for e in root.iter() if e.tag.split('}')[-1]=='script')
    contour=assembly['sources'][cannon['source']]['contour']
    radius=(contour[3]-contour[1])*cannon['scale']/2
    declared=re.search(r'this\.sam4BallRadius\s*=\s*([\d.eE+-]+)',scripts)
    check(declared is not None and abs(float(declared[1])-radius)<1e-8,'physical radius follows contour, independently of area matrix')
    explosion=cannon['explosion']
    kind=re.search(r'子弹种类\s*=\s*("(?:[^"\\]|\\.)*")\s*;',scripts)
    z=re.search(r'Z轴攻击范围\s*=\s*([\d.eE+-]+)',scripts)
    check(kind is not None and json.loads(kind[1])==explosion['kind'],'explosion type follows current recipe')
    check(z is not None and float(z[1])==explosion['zRange'],'explosion Z follows current recipe')
    power=re.search(r'子弹威力\s*=\s*Math\.round\(([^;\n]+)\);',scripts)
    formula=power[1].strip() if power is not None else ''
    scaled=re.fullmatch(r'\(子弹威力\s*\|\|\s*([\d.eE+-]+)\)\s*\*\s*([\d.eE+-]+)',formula)
    unscaled=re.fullmatch(r'子弹威力\s*\|\|\s*([\d.eE+-]+)',formula)
    fallback=float(scaled[1]) if scaled else float(unscaled[1]) if unscaled else None
    multiplier=float(scaled[2]) if scaled else 1 if unscaled else None
    check(fallback==explosion['fallbackPower'],'explosion invalid/zero-power fallback follows current recipe')
    check(multiplier==explosion['powerMultiplier'],'explosion damage multiplier follows current recipe')
    check('lockShooterAttributes = true' in scripts,'blast retains shot snapshot')
    check('onEnterFrame' not in scripts and not re.search(r'\bCfx\w+',scripts),'asset adds no legacy polling/authority')
    return count

def main():
    count=0
    def check(value,label):
        nonlocal count
        assert value,label
        count+=1
    assembly=json.loads(read('tools/sam4-weapons-assets/assembly.json'));owner=ROOT/assembly['owner']
    count+=validate_interfaces(assembly,lambda name:ET.parse(owner/'LIBRARY'/(name+'.xml')).getroot())
    profile=ET.parse(owner/'PublishSettings.xml').getroot()
    check(profile.findtext('.//OverrideSounds')=='0','individual source PCM export settings are respected')
    audio=runpy.run_path(str(ROOT/'tools/issue541/assemble-audio.py'))['current_sounds']()
    focused=read('scripts/test-runners/run-focused-testloader.ps1')
    for domain in ('sam4-weapons','sam4-sbc-audio'):
        runner=read('scripts/run-'+domain+'-tests.ps1')
        suites=ps_array(runner,'SuiteFqns');inputs=ps_array(runner,'AdditionalAsRelativePaths')
        reviewed=re.search(re.escape("'"+domain+"'")+r"\s*=\s*'([^']+)'",focused)[1].split(',')
        check(suites==reviewed,'exact native suite admission '+domain)
        block=re.search(re.escape("'"+domain+"'")+r'\s*\{(.*?)\}',focused,re.S)[1]
        checked=re.findall(r"'([^']+)'",re.search(r'@\((.*?)\)',block,re.S)[1])
        check(inputs==checked,'exact native production inputs '+domain)
        template=read('scripts/test-runners/'+domain+'/TestLoader.as.template')
        for suite in suites:check(template.count(suite+'.runAllTests();')==1,'one suite invocation '+suite)
        for path in ps_array(runner,'SuiteRelativePaths')+inputs:check((ROOT/path).is_file(),'native fixture source exists '+path)
    # Historical inventory, explicitly not a whitelist for current author behavior.
    decisions=json.loads(read('docs/issue-541/behavior-decisions.json'))
    keys=[(g['legacyClass'],n) for g in decisions['groups'] for n in g['methods']]
    check(decisions['baseline']=='18750bf6eb399d6aa5d4b982e82d984c2e31c8ec','legacy inventory has frozen version')
    check(len(keys)==len(set(keys))==decisions['methodCount']==176,'frozen 176 methods inventoried once')
    check(decisions['unmappedMethods']==0 and decisions['historical462Methods']==175,'historical denominators distinct')
    check(len(decisions['addedSince462'])==3 and len(decisions['noLongerDeclared'])==2,'historical additions/removals explicit')
    print(json.dumps({'status':'PASS','checks':count,'native':'NOT_RUN',
        'scope':'current author input relationships and native fixture admission',
        'historicalInventoryBaseline':decisions['baseline'],
        'currentAudio':[{k:r[k] for k in ('path','linkage','seconds')} for r in audio]},ensure_ascii=False))
if __name__=='__main__':main()
