'use strict';
// Hand-authored inputs for source-defined rendering regressions. These are
// examples, not a snapshot of current game balance, names, descriptions or counts.
// Expected text remains in source-regressions.test.cjs, independent of the engine.
const { catalog } = require('./helpers.cjs');
function regressionCatalog() {
    const c = catalog();
    const life = (routine, initParam) => ({ sample: { init: { initRoutines: routine, initParam } } });
    const emissive = (group, extra = {}) => life('装备自发光初始化', { group, energy: 1, ...extra });
    const lamp = (kind, extra = {}) => life('装备光源初始化', { kind, ...extra });
    const addMod = (name, fields = {}) => c.mods[name] = { name, use: '长枪', stats: {}, ...fields };
    const addItem = (name, fields = {}) => c.items[name] = { ...c.items.gun, name, displayname: name, data: { ...c.items.gun.data }, ...fields };
    addMod('磁稳贯穿弹', { stats: { curve: { interval: { type: 'saturatingAdd', amount: 32 } } } });
    addMod('独头弹', { stats: { curve: { interval: { type: 'saturatingAdd', amount: 150 } } }, description: '下一次命中的基础威力降为当前的75%' });
    addMod('枪械内构强化套件', { stats: { merge: { overload: { ghostLimit: 2 } } } });
    addMod('战术手电', { lifecycle: lamp('flashlight', { evasionBonus: 20, electricEvasionBonus: 5 }) });
    addMod('镭射瞄准具', { lifecycle: lamp('laser'), stats: { flat: { criticalhit: 10 } } });
    addMod('便携头灯', { use: '头部装备', tagValue: '头灯挂点', description: '头部照明', lifecycle: lamp('headlamp') });
    for (const name of ['上色涂料', '防沙皮革', '月之碎片', '月之精华', '能量干扰盾'])
        addMod(name, { use: '头部装备', lifecycle: emissive('body') });
    for (const name of ['骨芯颅印', '骨誓铭牌', '骨约晨星', '纳米执行单元'])
        addMod(name, { use: '头部装备,刀,长枪', lifecycle: emissive('auto') });
    for (const name of ['电击导能柄', '赤旌熔脊柄'])
        addMod(name, { use: '刀,长枪', lifecycle: emissive('auto') });
    for (const name of ['白色涂料', '异形龙骨碎片', '矢量偏转枪盾']) addMod(name);
    for (const group of ['body', 'blade', 'gun']) addItem('fixture-' + group, {
        lifecycle: { attr_环境光: { init: { initRoutines: '装备自发光初始化', initParam: { group, energy: 1 } } } }
    });
    addItem('特勤霰弹枪', { lifecycle: lamp('flashlight', { evasionBonus: 20, electricEvasionBonus: 5, builtinDefense: true }) });
    for (const name of ['十字螺旋手里剑', '寒铁镖', '翼炎钉针', '鎏金雀翎'])
        addItem(name, { type: '消耗品', use: '手雷', data: { power: 100, criticalhit: 20 } });
    addItem('金蛇剑', { use: '刀', data: { level: 1, skillmultipliers: { 龙斩: 5, 瞬步斩: 4, 拔刀术: 3, 凶斩: 2 } } });
    addMod('小型液晶屏', { stats: { flat: { criticalhit: 20 } } });
    addMod('烈性火药', { stats: { flat: { criticalhit: 30 }, override: { hitBehavior: {
        type: 'shieldBreaker', powerRatio: .1, cooldownFrames: 12
    } } } });
    addMod('黑爪扩张弹', { stats: { merge: { criticalhit: 25 } } });
    addMod('矩锁多点挂槽板', { stats: { merge: { criticalhit: 10 } } });
    for (const name of ['突击型光学瞄具', '辉光射线弹-强化', '谐振波射线弹-强化', '热能射线弹-强化'])
        addMod(name, { stats: { merge: { criticalhit: { cond: 'fullHp' } } } });
    for (const name of ['磁暴射线弹', '谐振波射线弹', '热能射线弹']) addMod(name, {
        stats: { merge: { criticalhit: 30 }, override: { hitBehavior: {
            type: 'toughnessVulnerabilityPrimer', maxStacks: 12, damagePerStack: .015
        } } }, description: '不足30%时补足至30%'
    });
    addItem('大剑', { use: '刀', data: { level: 1, power: 100 }, data_claw: { power: 150 },
        lifecycle: emissive('blade', { adapter: 'greatsword' }) });
    c.bulletDisplayNames = { 次级穿刺子弹: '常规穿甲弹' };
    for (const name of ['mini14', 'SteyrScout']) addItem(name, { data: { ...c.items.gun.data, bullet: '次级穿刺子弹' } });
    addMod('下挂转轮霰弹枪', { subweapon: { name: '测试副武器', capacity: 6, reserveName: 'ammo',
        cd: 500, power: 120, bullet: '次级穿刺子弹', consumeMode: 'onLoadGroup', clipCostPerLoad: 1 } });
    return c;
}
module.exports = { regressionCatalog };
