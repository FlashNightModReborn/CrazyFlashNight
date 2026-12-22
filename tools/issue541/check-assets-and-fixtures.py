#!/usr/bin/env python3
"""Independent published-interface invariants and exact native runner admissions."""
from pathlib import Path
import json, re, xml.etree.ElementTree as ET
ROOT=Path(__file__).resolve().parents[2];N={'x':'http://ns.adobe.com/xfl/2008/'};count=0


def check(v,label):
    global count
    assert v,label;count+=1


def read(p):return (ROOT/p).read_text(encoding='utf-8-sig')
def ps_array(s,key):return re.findall(r"'([^']+)'",re.search(re.escape(key)+r'\s*=\s*@\((.*?)\)',s,re.S)[1])


owner=ROOT/'flashswf/arts/new/Antigravity专用素材'
assembly=json.loads(read('tools/sam4-weapons-assets/assembly.json'))
golden={
    '枪-长枪-Antigravity-XPML21': ([1,0,0,1,309.6,-53.85],[.399993896484375,0,0,.399993896484375,-59.4,-112.2]),
    '枪-长枪-Antigravity-XPML21制导': ([1,0,0,1,309.6,-53.85],[.399993896484375,0,0,.399993896484375,-59.4,-112.2]),
    '枪-长枪-Antigravity-A24毁灭者': ([1,0,0,1,233.3,-31],[.3284759521484375,0,0,.3284759521484375,-71,-99]),
    '枪-长枪-Antigravity-SBC大炮': ([1,0,0,1,201.75,-44.65],[.34637451171875,0,0,.34637451171875,-117.75,-126.75])}
matrix_defaults={'a':1,'b':0,'c':0,'d':1,'tx':0,'ty':0}
for name,(muzzle,animation) in golden.items():
    path=owner/'LIBRARY/Antigravity/英雄萨姆4'/(name+'.xml');root=ET.parse(path).getroot()
    positions={e.get('name'):e.find('x:matrix/x:Matrix',N) for e in root.iter() if e.tag.endswith('DOMSymbolInstance') and e.get('name')}
    # Measured immutable restoration interface; independent of generator internals.
    expected={'枪口位置':muzzle,'动画':animation}
    for instance,attrs in expected.items():
        check(instance in positions and positions[instance] is not None,name+'/'+instance+'/matrix exists')
        for key,value in zip(matrix_defaults,attrs):
            check(abs(float(positions[instance].get(key,matrix_defaults[key]))-value)<1e-8,name+'/'+instance+'/'+key)
    check(root.get('linkageIdentifier')==name,'weapon linkage unchanged')
    scripts=[(e.text or '').strip() for e in root.iter() if e.tag.split('}')[-1]=='script']
    check(scripts==['stop();'],'no recovered gameplay script in weapon wrapper')

root=ET.parse(owner/'LIBRARY/Antigravity/英雄萨姆4/SBC穿刺铀制炮弹.xml').getroot()
area=next(e for e in root.iter() if e.get('name')=='area').find('x:matrix/x:Matrix',N)
check((float(area.get('a')),float(area.get('d')))==(40,40),'formal SBC collision authority 40 remains explicit')
scripts='\n'.join(e.text or '' for e in root.iter() if e.tag.split('}')[-1]=='script')
check('Z轴攻击范围 = 240' in scripts and '* 0.65' not in scripts,'formal SBC detonation authority not old binary compensation')
check('onEnterFrame' not in scripts,'SBC asset does not revive frame polling')
profile=ET.parse(owner/'PublishSettings.xml').getroot()
check(profile.findtext('.//OverrideSounds')=='0','individual PCM export settings are not globally replaced')

focused=read('scripts/test-runners/run-focused-testloader.ps1')
for domain in ['sam4-weapons','sam4-sbc-audio']:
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

decisions=json.loads(read('docs/issue-541/behavior-decisions.json'))
keys=[(g['legacyClass'],n) for g in decisions['groups'] for n in g['methods']]
check(len(keys)==len(set(keys))==decisions['methodCount']==176,'176 current methods covered exactly once')
check(decisions['unmappedMethods']==0 and decisions['historical462Methods']==175,'historical and current denominator distinct')
check(len(decisions['addedSince462'])==3 and len(decisions['noLongerDeclared'])==2,'three added/two removed methods explicit')
print(json.dumps({'status':'PASS','checks':count,'native':'NOT_RUN','scope':'source interfaces and native fixture admission only'}))
