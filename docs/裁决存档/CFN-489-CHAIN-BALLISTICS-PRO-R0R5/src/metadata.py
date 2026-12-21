"""Read-only frozen input manifest and real XML recipe extraction for CFN-489."""
from pathlib import Path
import hashlib
import json
import subprocess
import xml.etree.ElementTree as ET

BASE_COMMIT = '933754b1384eb0bb07e77af3bb841c2828e565fe'
BASE_TREE = 'cae7209853c8cb1e0bd8c1b9415406b70ad7a606'
VERSION = 'cfn489-r0r5-1.0'
CORE = 'scripts/类定义/org/flashNight/'
INPUTS = [
    'AGENTS.md', 'agentsDoc/as2-anti-hallucination.md',
    'agentsDoc/as2-performance.md', 'agentsDoc/testing-guide.md',
    'agentsDoc/documentation-governance.md',
    'data/items/武器_长枪_压制机枪.xml',
    'data/items/equipment_mods/高等材料_枪械专用.xml',
    'data/items/bullets_cases.xml',
    'scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as',
    CORE+'arki/unit/Action/Shoot/WeaponFireCore.as',
    CORE+'arki/bullet/Factory/BulletFactory.as',
    CORE+'arki/bullet/BulletComponent/Movement/LinearBulletMovement.as',
    CORE+'arki/bullet/BulletComponent/Lifecycle/NormalBulletLifecycle.as',
    CORE+'arki/bullet/BulletComponent/Chain/ChainUnitManager.as',
    CORE+'arki/bullet/BulletComponent/Chain/ChainGroup.as',
    CORE+'arki/bullet/BulletComponent/Chain/HalfPierceBudget.as',
    CORE+'arki/bullet/BulletComponent/Chain/HorizontalShotCoverage.as',
    CORE+'arki/bullet/BulletComponent/Collider/PolygonCollider.as',
    CORE+'arki/bullet/BulletComponent/Collider/AABBCollider.as',
    CORE+'arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as',
    CORE+'arki/bullet/BulletComponent/Queue/BulletCancelQueueProcessor.as',
    CORE+'arki/bullet/BulletComponent/Init/BulletInitializer.as',
    CORE+'arki/bullet/BulletComponent/Loader/ChainBulletConfigResolver.as',
    CORE+'arki/bullet/BulletComponent/Type/BulletTypesetter.as',
    CORE+'arki/component/Damage/MultiShotDamageHandle.as',
    CORE+'arki/component/Damage/DamageCalculator.as',
    CORE+'arki/component/Damage/DamageResult.as',
    CORE+'arki/bullet/BulletComponent/Utils/ShootingAngleCalculator.as',
    CORE+'arki/render/ChainVisualBridge.as',
    CORE+'naki/RandomNumberEngine/LinearCongruentialEngine.as',
    'scripts/run-vertical-pierce-coverage-tests.ps1',
    'scripts/run-shotgun-pattern-tests.ps1',
    'scripts/run-chain-aggregate-tests.ps1',
    'scripts/test-runners/run-focused-testloader.ps1',
]

def git(repo, *args):
    return subprocess.check_output(['git', '-C', str(repo), *args], text=True).strip()

def manifest(repo):
    repo = Path(repo).resolve()
    head, tree = git(repo, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'HEAD^{tree}')
    files = []
    for rel in INPUTS:
        p = repo / rel
        raw = p.read_bytes()
        blob=hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
        frozen_blob=git(repo,'rev-parse',BASE_COMMIT+':'+rel)
        files.append({'path':rel, 'bytes':len(raw),
                      'sha256':hashlib.sha256(raw).hexdigest(),
                      'git_blob':blob,'frozen_blob':frozen_blob,'matches_freeze':blob==frozen_blob})
    return {'tool_version':VERSION, 'source_commit':BASE_COMMIT, 'source_tree':BASE_TREE,
            'actual_checkout_commit':head, 'actual_checkout_tree':tree,
            'checkout_matches_freeze':head==BASE_COMMIT and tree==BASE_TREE,
            'source_inputs_match_freeze':all(f['matches_freeze'] for f in files),
            'files':files, 'source_policy':'Repository is read only; source files are fingerprinted.'}

def recipes(repo):
    repo = Path(repo)
    wroot=ET.parse(repo/'data/items/武器_长枪_压制机枪.xml').getroot()
    gun=next(e for e in wroot.iter('item') if e.findtext('name')=='M134')
    data=gun.find('data')
    vals={key:data.findtext(key) for key in ('split','diffusion','interval','velocity','bullet','bulletsize','power','impact','evasion','accuracy')}
    for key in vals:
        if key!='bullet': vals[key]=float(vals[key])
    mroot=ET.parse(repo/'data/items/equipment_mods/高等材料_枪械专用.xml').getroot()
    mod=next(e for e in mroot.iter('mod') if e.findtext('name')=='磁稳贯穿弹')
    machine=next(e for e in mod.findall('.//use') if e.attrib.get('name')=='机枪,压制机枪')
    factor=1+float(machine.findtext('percentage/interval'))/100
    broot=ET.parse(repo/'data/items/bullets_cases.xml').getroot()
    attributes={}
    for name in ('加强普通子弹','次级穿刺子弹'):
        b=next(e for e in broot.iter('bullet') if e.findtext('name')==name)
        attributes[name]={e.tag:e.text for e in b.find('attribute')}
    return {'original':vals,'modified':dict(vals,interval=vals['interval']*factor,
            bullet='纵向机枪联弹-'+mod.findtext('stats/merge/bullet')),
            'bullet_attributes':attributes,'fps':30,
            'nominal_frames':[vals['interval']*30/1000,vals['interval']*factor*30/1000],
            'cadence_note':'4/5 are planned-frame counterfactuals for the nominal 4.5-frame recipe; fallback is ceil=5; modified nominal is 9. Actual shot stamp, spin and modifiers remain authoritative.',
            'not_observed':['player build identity','live cadence stamp','M134 dynamic spin state','actual weapon modifiers']}

def dump(path, value):
    path=Path(path); path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2,sort_keys=True)+'\n',encoding='utf-8')
