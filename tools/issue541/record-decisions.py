#!/usr/bin/env python3
"""Produce the exact current 176-method disposition, preserving #462 as history."""
from pathlib import Path
import argparse, copy, json
ROOT=Path(__file__).resolve().parents[2]


def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--audit',default='tmp/issue541-audit-final');args=ap.parse_args()
    audit=json.loads((ROOT/args.audit/'methods.json').read_text())
    old=json.loads((ROOT/'docs/issue-462/behavior-decisions.json').read_text())
    current={(m['class'],m['name']):m for m in audit['methods']}
    groups=[]
    for original in old['groups']:
        g=copy.deepcopy(original);g['historicalDecision']=g.pop('decision')
        g['methods']=[n for n in g['methods'] if (g['legacyClass'],n) in current]
        if not g['methods']:continue
        g['decision']=g['historicalDecision'];g['changedFrom462']=False
        key=g['legacyClass'];names=g['methods']
        def revise(decision,owner,verification):
            g.update(decision=decision,currentOwner=owner,verification=verification,changedFrom462=True)
        if key=='CfxSbcPatch' and 'autoFire' in names:
            revise('保留7dec正式新增的满蓄自动开火、按住续蓄和已有输入准入；只退役旧全局实现，不能按早期#462条款回滚有效演进。',
                   'Sam4SbcCannonController / ShootCore / EquipmentFireIntent','transactions.md 七个7dec方法保留；sbc.md 实际现役射击回归')
        elif key=='CfxSbcPatch' and 'chargeLib' in names:
            revise('完整旧PCM恢复为标准可编辑WAV和既有XFL资源；每owner局部Sound支持真实stop/pause/resume；旧carrier仅原字节隔离，原生验收前不物理删除。',
                   'Sam4SbcSoundVoice / Sam4SbcCannonController / Sam4SbcProjectile / Antigravity音源','sbc.md 声音六负控；audio-provenance；独立原生runner NOT_RUN')
        elif key=='CfxSbcPatch' and 'solveHolster' in names:
            revise('恢复SBC局部背负矩阵，按placement/姿态边沿求解并有身份保护地恢复；不包装公共骨架和装扮入口。体型缓存供纯表现使用。',
                   'Sam4SbcCannonController / Sam4SbcFlameVisual','sbc.md 与原方法矩阵差分、稳定姿态不重复求解、旧placement负控；native NOT_RUN')
        elif key=='CfxSbcPatch' and 'applyShellScale' in names:
            revise('恢复与体型关联的球体/火层可见大小及贴地，保留正式弹根、area和物理radius；136与40碰撞差异作为必须签收阻断项。',
                   'Sam4SbcFlameVisual / Sam4SbcProjectile / 原生SBC XFL','rendering.md 90%/100%及0/180度；sbc.md 数值补偿反证；native尺寸/碰撞 NOT_RUN')
        elif key=='CfxSbcPatch' and 'fireShell' in names:
            revise('恢复局部动态火衣/火星，三种缓存轮廓+transform代替逐帧重绘；每世界8活动、每有效帧2冷创建；预算失败显示作者静态火层，明确有界近似。',
                   'Sam4SbcFlameVisual；复用Sam4SbcProjectile有效帧','rendering.md 96900比0绘图调用的固定100帧方法计数、预算/回收负控；实机观感 NOT_RUN')
        elif key=='CfxBeamLightningPatch' and 'beamLayerFor' in names:
            revise('按正式WorldDepthSpace的显式Overlay预约显示；保留SceneCoordinate和代际，未申请全局前景或Host wire改造。',
                   'Sam4DisplayLayer / Sam4DeathRayVisual / WorldDepthSpace','rendering.md 空间门、旧同名层释放压力；原生前景/Host合成 NOT_RUN')
        elif key=='CfxBeamLightningPatch' and 'spawnMuzzle' in names:
            revise('保留静态耀斑并恢复作者枪口动画，经现役EffectSystem按精确shot一次调用，异常/同步退役局部隔离；不另包枪焰池。',
                   'Sam4DeathRayVisual / EffectSystem','rendering.md 实际EffectSystem方法、幂等/异常变异；真实素材动态 NOT_RUN')
        elif key=='CfxA24Patch':
            revise('退役8%下限；三槽统一GLB prepare/commit，物品和插件数值为唯一权威，0/3/5/8/12均可真实进入标准damage链。',
                   'Sam4PierceDetonate / GunLifecycleBinding / standard damage chain','transactions.md 三槽/插件/非A24及失败事务')
        elif key=='CfxSalvoPatch' and 'hookSend' in names:
            revise('退役全局捕获、轮询和持久诊断；q=1并非重复齐射，实测只额外首发pose/RNG；采用单个正式施放身份/receipt。',
                   'Sam4Xpml21Controller / normal sender receipt','transactions.md 双恢复锚点实际q=1、同binding重入/旧cancel/异常反例')
        elif key=='CfxSbcPatch' and 'onHit' in names:
            revise('正式BQP/同target账本唯一提交；恢复旧arm会绕开正式ledger造成同靶再次1800并额外排队600；不迁回旧命中旁路或爆炸0.65补偿。',
                   'Sam4SbcProjectile / Sam4SbcDamageManager / BQP / formal XFL','sbc.md 同输入1200二档两次接触的三方实际方法反例；排队不冒充已扣伤')
        g['sourceMethods']=[{'name':n,'line':current[(key,n)]['line'],'sha256':current[(key,n)]['sha256']} for n in names]
        groups.append(g)
    for cls,method,owner,decision,verification in [
        ('CfxRocketTrailPatch','topLayer','Sam4DisplayLayer / BulletFactory','退役临时全局子弹区域替换，仅三个普通MC精确弹型且原区域同平面时选择正式Overlay；XPML单位弹保持现役WorldY父链。','rendering.md 条件挂载、非目标与同名压力'),
        ('CfxBeamLightningPatch','topLayer','Sam4DisplayLayer / Sam4DeathRayVisual','退役私有顶层深度争抢；同一个正式预约层，保留projection policy与fallback。','rendering.md 关闭投影/绿色非XL2/预约失败'),
        ('CfxSbcPatch','acceptsPierce','Sam4PierceDetonate.acceptsPierce / 7dec规则','保留正式7dec目标穿透规则；不让旧Cfx命中账本另立权威。','sbc.md NPC/佣兵/竞技场/预算/重复目标回归')]:
        m=current[(cls,method)]
        groups.append({'legacyClass':cls,'methods':[method],'historicalDecision':None,'decision':decision,'currentOwner':owner,
                       'verification':verification,'changedFrom462':True,'sourceMethods':[{'name':method,'line':m['line'],'sha256':m['sha256']}]})
    mapped=[(g['legacyClass'],n) for g in groups for n in g['methods']]
    assert len(mapped)==len(set(mapped))==176 and set(mapped)==set(current)
    original={(g['legacyClass'],n) for g in old['groups'] for n in g['methods']}
    result={'schema':'cfn541-behavior-decisions.v1','baseline':audit['refs']['baseline'],'methodCount':176,'legacyClasses':8,
            'historical462Methods':175,'unmappedMethods':0,'noLongerDeclared':sorted('/'.join(x) for x in original-set(current)),
            'addedSince462':sorted('/'.join(x) for x in set(current)-original),'groups':groups,
            'nativeStatus':'NOT_RUN','scope':'source implementation retired; effective behavior disposition and native gates differ by domain'}
    (ROOT/'docs/issue-541/behavior-decisions.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'status':'PASS','methods':len(mapped),'groups':len(groups),'unmapped':0}))


if __name__=='__main__':main()
