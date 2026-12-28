'use strict';
// Expectations below predate this port. They are copied from AS2 test source at
// db6d3d248b80b80651987c99557c4e83b56f9301, not captured from this implementation.
// These are source-defined rendering regressions, not a fresh AVM1 parity corpus.
// Exact values and legacy labels below are independent fixture inputs, not rules
// for current authors. Current source/consumer relationships are checked at the end.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, catalog, input, docText, repo } = require('./helpers.cjs');
const { catalogText } = require('../fixtures.cjs');
const E = load();
const { regressionCatalog } = require('./source-fixtures.cjs');
const regression = regressionCatalog();
function context(c = regression, projection = {}) {
    return { input: { version: 1, kind: 'item' }, catalog: c, projection };
}

test('EquipmentIntervalCurveTest: standalone curve text and legacy compression', () => {
    // scripts/.../arki/item/equipment/EquipmentIntervalCurveTest.as:115-130
    const ctx = context(regression, { registeredModName: '磁稳贯穿弹' });
    const html = E.ModStatBuilder.build(ctx, '磁稳贯穿弹').join('');
    assert.ok(html.includes('柔性增加，最多 +32毫秒'));
    assert.ok(!html.includes('saturatingAdd'));
    const lines = [];
    E.UseSwitchStatsBuilder.buildStatBlock(ctx, lines, { curve: { diffusion: 1.414 } }, '');
    assert.ok(lines.join('').includes('压缩等级 20'));
});

test('independent slug example renders its 150 ms curve and authored follow-up description', () => {
    const slug = regression.mods['独头弹'];
    const html = E.ModStatBuilder.build(context(regression, { registeredModName: slug.name }), slug.name).join('');
    assert.ok(html.includes('柔性增加，最多 +150毫秒'));
    assert.ok(!html.includes('saturatingAdd'));
    assert.ok(html.includes('下一次命中的基础威力降为当前的75%'));
});

test('WeaponAmmoDataTest: chamber, ghost and reward keep separate annotations', () => {
    // scripts/.../arki/unit/Action/Shoot/WeaponAmmoDataTest.as:75-115
    // Effective values are the explicit results asserted by that domain test;
    // the TS content test does not reproduce EquipmentCalculator/merge rules.
    const ctx = context();
    const tti = { capacity: 7, overload: { chamber: 1, ghost: 1, ghostLimit: 2 } };
    const ttiText = E.WeaponAmmoInfoBuilder.capacitySuffix(ctx, tti);
    assert.ok(ttiText.includes("#FFCC70'>+2"));
    assert.ok(ttiText.includes("#9BE0E9'>+1"));
    const lines = [];
    E.UseSwitchStatsBuilder.buildStatBlock(ctx, lines, regression.mods['枪械内构强化套件'].stats, '');
    assert.ok(lines.join('').includes('幽灵装填上限 → 2发'));
    assert.ok(!lines.join('').includes('[object Object]'));
    const gm6 = { capacity: 5, overload: { chamber: 1, ghost: 0, ghostLimit: 2, reward: 1 } };
    const gm6Text = E.WeaponAmmoInfoBuilder.capacitySuffix(ctx, gm6);
    assert.ok(gm6Text.includes("#CAADFF'>+5"));
    assert.ok(!gm6Text.includes('#FFCC70'));
});

test('EquipmentEmissiveAssetTest: independent flashlight, laser and emission examples', () => {
    // scripts/.../arki/render/EquipmentEmissiveAssetTest.as:70-103
    const ctx = context();
    const torch = E.EquipmentLightingInfoBuilder.build(ctx, regression.mods['战术手电'], null, true).join('');
    assert.ok(torch.includes('近身补光') && torch.includes('+20') && torch.includes('+25'));
    const laser = E.EquipmentLightingInfoBuilder.build(ctx, regression.mods['镭射瞄准具'], null, true).join('');
    assert.ok(laser.includes('狭窄束带') && !laser.includes('闪避'));
    const headlamp = E.EquipmentLightingInfoBuilder.build(ctx, regression.mods['便携头灯'], null, true).join('');
    assert.ok(headlamp.includes('【照明效果】') && headlamp.includes('不受持用武器限制'));
    assert.ok(!headlamp.includes('持枪开灯') && !headlamp.includes('闪避'));
    const headlampModText = E.ModStatBuilder.build(context(regression, { registeredModName: '便携头灯' }), '便携头灯').join('');
    assert.ok(headlampModText.includes('头灯挂点') && headlampModText.includes('头部照明') && headlampModText.includes('不受持用武器限制'));
    const authored = Object.values(regression.items).filter(item =>
        item.lifecycle?.attr_环境光?.init?.initRoutines === '装备自发光初始化');
    assert.deepEqual(authored.map(item => item.name), ['fixture-body', 'fixture-blade', 'fixture-gun']);
    for (const item of authored) {
        assert.ok(E.EquipmentLightingInfoBuilder.build(ctx, item, null, false).join('').includes('【照明效果】'), item.name);
    }
    const bodyMods = ['上色涂料', '防沙皮革', '月之碎片', '月之精华', '能量干扰盾'];
    const universalMods = ['骨芯颅印', '骨誓铭牌', '骨约晨星', '纳米执行单元'];
    const bladeGunMods = ['电击导能柄', '赤旌熔脊柄'];
    for (const name of bodyMods) {
        const html = E.ModStatBuilder.build(context(regression, { registeredModName: name }), name).join('');
        assert.ok(html.includes('【照明效果】') && html.includes('穿戴时持续照亮自身周围'), name);
    }
    for (const name of universalMods) {
        const html = E.ModStatBuilder.build(context(regression, { registeredModName: name }), name).join('');
        assert.ok(html.includes('【照明效果】') && html.includes('安装于防具时穿戴持续照亮自身周围；安装于武器时持用照亮近处，收起后熄灭。'), name);
    }
    for (const name of bladeGunMods) {
        const html = E.ModStatBuilder.build(context(regression, { registeredModName: name }), name).join('');
        assert.ok(html.includes('【照明效果】') && html.includes('持用兵器或持枪时照亮近处，收起后熄灭。'), name);
    }
    for (const name of ['白色涂料', '异形龙骨碎片', '矢量偏转枪盾']) {
        const html = E.EquipmentLightingInfoBuilder.build(ctx, regression.mods[name], null, true).join('');
        assert.equal(html, '', name + ' should remain non-emissive');
    }
    const installedGun = {
        use: '长枪',
        lifecycle: {
            attr_equipmentEmissive: {
                init: { initRoutines: '装备自发光初始化', initParam: { group: 'gun', radius: 245, energy: 1.0, color: 13166335 } }
            }
        }
    };
    const gunText = E.EquipmentLightingInfoBuilder.build(ctx, installedGun, null, false).join('');
    assert.ok(gunText.includes('【照明效果】') && gunText.includes('持枪时照亮近处，收枪后熄灭。'));
});

test('SheriffArsenalTest: built-in flashlight describes the asserted 20-point bonus', () => {
    // scripts/.../arki/unit/UnitComponent/Dressup/EquipmentUtil/SheriffArsenalTest.as:74-82
    const text = E.EquipmentLightingInfoBuilder.build(context(regression, { electric: false }),
        regression.items['特勤霰弹枪'], [], false).join('');
    assert.ok(text.includes('20'));
    assert.ok(text.includes('闪避加成 +20'));
});

test('LongGunSubWeaponCoreTest: normalized subweapon text keeps ammo, damage and cost', () => {
    // scripts/.../arki/unit/Action/Shoot/LongGunSubWeaponCoreTest.as:1947-1956;
    // makeSubweapon at 1975. Defaults below are the projected normalizer output.
    const subweapon = { name: '测试副武器', controlName: '测试副武器', description: '测试副武器说明。',
        cd: 3000, consumeMode: 'onFire', consumeTiming: 'onFire', mp: 100, power: 1000,
        capacity: 5, initialLoaded: 5, reserveName: '火焰喷射器燃料罐', bullet: '测试榴弹',
        sound: 'test.wav', split: 1, diffusion: 3, velocity: 30, range: 50, impact: 5,
        damageType: '破击', magicType: '生化', fireCost: 1, clipCostPerLoad: 1 };
    const joined = E.TooltipTextBuilder.buildSubweaponInfo(context(regression, { subweapon }), subweapon).join('');
    assert.ok(joined.includes(E.TooltipConstants.LBL_SUBWEAPON));
    assert.ok(!joined.includes(E.TooltipConstants.LBL_ACTIVE_SKILL));
    assert.ok(joined.includes('火焰喷射器燃料罐'));
    assert.ok(joined.includes('破击'));
    assert.ok(joined.includes('100'));
});

test('ArenaDropRuleCatalogTest: carrier scope determines concise acquisition wording', () => {
    // scripts/.../arki/merc/ArenaDropRuleCatalogTest.as:137-146
    const source = { kind: 'drop', dropType: 'arena', arenaId: 'death_match', arenaLabel: 'DEATH MATCH' };
    const carrier = E.ObtainMethodsBuilder.build(context(regression, {
        obtainRecords: [{ ...source, carrierScope: 'carrier', probability: 100 }]
    }), '斩马刀').join('');
    const specific = E.ObtainMethodsBuilder.build(context(regression, {
        obtainRecords: [{ ...source, carrierScope: 'specific_carrier', probability: 14.285714,
            selectionWeight: 1, totalWeight: 7 }]
    }), '合金盔').join('');
    assert.ok(carrier.includes('竞技场：') && specific.includes('竞技场：'));
    assert.ok(carrier.includes('携带该装备的佣兵'));
    assert.ok(!carrier.includes('携带该装备的特定佣兵'));
    assert.ok(specific.includes('携带该装备的特定佣兵'));
    assert.ok(!carrier.includes('DEATH MATCH'));
    assert.ok(!specific.includes('1/7'));
});

test('CraftingPanelServiceTest: grouped discovery sources preserve legacy display names', () => {
    // scripts/.../arki/item/CraftingPanelServiceTest.as:1945-1949
    const c = catalog();
    const i = input(c, 'material', { projection: { obtainRecords: [
        { kind: 'drop', dropType: 'stage', stageName: '测试关卡多档', probability: 0,
            variants: [{ occurrenceIndex: 0 }, { occurrenceIndex: 1 }, { occurrenceIndex: 2 }] },
        { kind: 'drop', dropType: 'enemy', enemyType: '敌人-测试四档', enemyDisplayName: '测试四档', probability: 0,
            minLevel: 0, maxLevel: 999, variants: [{ occurrenceIndex: 0 }, { occurrenceIndex: 1 }] }
    ] } });
    const text = E.buildProjection(i, c).descHTML;
    assert.ok(text.includes('测试关卡多档'));
    assert.ok(text.includes('测试四档'));
});

test('Web preview retains inline crit for synthetic consumable grenades', () => {
    // Original Web物品注释HTML rebuilds crit only under ItemUtil.isEquipment.
    // These four independent fixture items have crit metadata but are consumables.
    for (const name of ['十字螺旋手里剑', '寒铁镖', '翼炎钉针', '鎏金雀翎']) {
        const web = E.buildProjection(input(regression, name, { presentation: 'web' }), regression);
        const native = E.buildProjection(input(regression, name, { presentation: 'native' }), regression);
        const text = section => section.runs.map(run => run.text).join('');
        assert.ok(web.document.sections.some(section => section.role === 'intro' && text(section).includes('暴击')), name);
        assert.ok(native.document.sections.some(section => section.role === 'sub' && text(section).includes('暴击')), name);
        assert.ok(!web.descHTML.includes('暴击'), name + ': compatibility desc must not repeat intro crit');
    }
});

test('fixed reverse-insertion example preserves the blade skill display order', () => {
    // 武器_刀_直剑.xml children: 凶斩, 拔刀术, 瞬步斩, 龙斩.
    // ItemUtil.getItemData -> ObjectUtil.cloneFast reverses object insertion;
    // the two Builder for..in passes then produce the reverse authored order.
    // This is a source-derived order assertion, not a fresh AVM1 capture.
    const item = regression.items['金蛇剑'];
    const html = E.TooltipTextBuilder.buildBladeSkillMultipliers(context(), item, null).join('');
    const expected = ['龙斩', '瞬步斩', '拔刀术', '凶斩'];
    let previous = -1;
    for (const name of expected) {
        const index = html.indexOf(name);
        assert.ok(index > previous, name + ': source-derived display order');
        previous = index;
    }
});

test('crit equipment mods render flat and merge criticalhit entries cleanly', () => {
    const modHtml = (name) => E.ModStatBuilder.build(context(regression, { registeredModName: name }), name).join('');

    const lcd = modHtml('小型液晶屏');
    assert.ok(lcd.includes('数值暴击率 + 20%'), lcd);

    const powder = modHtml('烈性火药');
    assert.ok(powder.includes('数值暴击率 + 30%'), powder);
    assert.ok(powder.includes('护盾破击') && powder.includes('无视盾强') && powder.includes('0.4秒'), powder);

    const laser = modHtml('镭射瞄准具');
    assert.ok(laser.includes('数值暴击率 + 10%'), laser);

    const blackClaw = modHtml('黑爪扩张弹');
    assert.ok(blackClaw.includes('[合并]') && blackClaw.includes('数值暴击率') && blackClaw.includes('保底 25%'), blackClaw);

    const resonant = modHtml('谐振波射线弹');
    assert.ok(resonant.includes('[合并]') && resonant.includes('数值暴击率') && resonant.includes('保底 30%'), resonant);
    assert.ok(resonant.includes('不足30%时补足至30%'), resonant);

    const matrixRail = modHtml('矩锁多点挂槽板');
    assert.ok(matrixRail.includes('[合并]') && matrixRail.includes('数值暴击率') && matrixRail.includes('保底 10%'), matrixRail);

    for (const fullHpModName of ['突击型光学瞄具', '辉光射线弹-强化', '谐振波射线弹-强化', '热能射线弹-强化']) {
        const html = modHtml(fullHpModName);
        assert.ok(html.includes('[合并]') && html.includes('满血敌人'), fullHpModName + ': ' + html);
    }
});

test('single-target ray vulnerability and focusSingle/critShieldDrain render cleanly', () => {
    const modHtml = (name) => E.ModStatBuilder.build(context(regression, { registeredModName: name }), name).join('');

    for (const rayName of ['磁暴射线弹', '谐振波射线弹', '热能射线弹']) {
        const html = modHtml(rayName);
        assert.ok(html.includes('聚束渐进易伤'), rayName);
        assert.ok(html.includes('上限12层') && html.includes('1.5%') && html.includes('18%'), rayName);
        assert.ok(!html.includes('灰蛊蚀刻'), rayName + ': must not mislabel progressive ray vulnerability as gray goo');
    }

    const enhancedThermal = modHtml('热能射线弹-强化');
    assert.ok(!enhancedThermal.includes('聚束渐进易伤'), 'launcher enhanced rays keep AoE role');

    const critLines = [];
    E.CriticalBlockBuilder.build(context(), critLines, null, {}, { criticalhit: 30, critShieldDrainBonus: 0.8 }, null);
    const critHtml = critLines.join('');
    assert.ok(critHtml.includes('30%') && critHtml.includes('暴击破盾') && critHtml.includes('1.8×'), critHtml);

    const compositeFullHpLines = [];
    E.CriticalBlockBuilder.build(context(), compositeFullHpLines, null, {}, { criticalhit: { cond: 'fullHp', chance: 30 } }, null);
    const compositeFullHpHtml = compositeFullHpLines.join('');
    assert.ok(compositeFullHpHtml.includes('满血敌人') && compositeFullHpHtml.includes('非满血 30% 暴击'), compositeFullHpHtml);

    const pureObjFullHp = E.TooltipTextBuilder.quickBuildCriticalHit(context(), { cond: 'fullHp' });
    assert.ok(pureObjFullHp.includes('满血敌人') && !pureObjFullHp.includes('非满血'), pureObjFullHp);
    const compositeQuick = E.TooltipTextBuilder.quickBuildCriticalHit(context(), { cond: 'fullHp', chance: 45 });
    assert.ok(compositeQuick.includes('满血敌人') && compositeQuick.includes('非满血 45% 暴击'), compositeQuick);

    const focusLines = [];
    E.UseSwitchStatsBuilder.buildStatBlock(context(), focusLines, { lockOverride: { ammoConversion: 'focusSingle' } }, '');
    assert.ok(focusLines.join('').includes('聚能独芯弹'), focusLines.join(''));
});

test('Greatsword 316 protocol renders staged progress and unlocked archive across base and Black Claw tiers', () => {
    const greatsword = regression.items['大剑'];
    assert.ok(greatsword, 'regression catalog contains 大剑');

    const buildSword = (value, calculatedOverride) => E.buildProjection({
        version: 1,
        kind: 'item',
        itemName: '大剑',
        value,
        presentation: 'native',
        projection: {
            isEquipment: true,
            isMaterial: false,
            isInformation: false,
            calculated: calculatedOverride === undefined ? greatsword : calculatedOverride,
            baselineData: (calculatedOverride && calculatedOverride.data) ? calculatedOverride.data : greatsword.data,
            registeredModName: null,
            tierOptions: [],
            drugEffects: [],
            mods: {},
            obtainRecords: []
        }
    }, regression);

    const preview = buildSword({ level: 1 }, null);
    assert.ok(!preview.descHTML.includes('内部结构共振') && !preview.descHTML.includes('一诺成'), 'catalog preview preserves mystery');

    const fresh = buildSword({ level: 1, mods: [] });
    assert.ok(!fresh.descHTML.includes('内部结构共振') && !fresh.descHTML.includes('一诺成'), 'fresh 0-kill sword preserves mystery');

    const grinding = buildSword({ level: 1, mods: [], certKills: 142 });
    assert.ok(grinding.descHTML.includes('内部结构共振') && grinding.descHTML.includes('142/316'), grinding.descHTML);
    assert.ok(!grinding.descHTML.includes('请维持交付标的存活'), 'grinding stage does not spoil full archive before 316');

    const ready = buildSword({ level: 1, mods: [], certKills: 316, certUnlocked: true });
    assert.ok(ready.descHTML.includes('一诺成 · 竞技人才交付保障协议') && ready.descHTML.includes('待兑现（316/316）'), ready.descHTML);
    assert.ok(ready.descHTML.includes('请维持交付标的存活') && ready.descHTML.includes('100111100'), ready.descHTML);

    const postActivate = buildSword({ level: 1, mods: [], certKills: 0, certUnlocked: true });
    assert.ok(postActivate.descHTML.includes('认证进度：0/316') && postActivate.descHTML.includes('请维持交付标的存活'), postActivate.descHTML);

    const blackClawCalc = { ...greatsword, icon: 'Codex-大剑黑爪', data: { ...greatsword.data, ...greatsword.data_claw } };
    const blackClawReady = buildSword({ level: 13, tier: '黑爪', mods: [], certKills: 316, certUnlocked: true }, blackClawCalc);
    assert.ok(blackClawReady.document.title.includes('[黑爪]') && blackClawReady.descHTML.includes('待兑现（316/316）'), blackClawReady.descHTML);
    assert.ok(blackClawReady.descHTML.includes('交付保障协议待兑现或激活时持剑照亮近处'), blackClawReady.descHTML);
});

test('Issue #471: mini14 and secondary-pierce consumers display 常规穿甲弹 without exposing 次级穿刺子弹', () => {
    for (const presentation of ['native', 'inventory', 'web']) {
        const res = E.buildProjection(input(regression, 'mini14', { presentation }), regression);
        assert.equal(res.document.magazine.ammo, '常规穿甲弹', presentation);
        assert.ok(res.introHTML.includes('子弹类型：常规穿甲弹'), presentation);
        assert.ok(res.details.includes('常规穿甲弹'), presentation);
        assert.ok(!res.introHTML.includes('次级穿刺子弹'), presentation + ': introHTML');
        assert.ok(!res.descHTML.includes('次级穿刺子弹'), presentation + ': descHTML');
        assert.ok(!res.details.includes('次级穿刺子弹'), presentation + ': details');
        assert.ok(!JSON.stringify(res.document).includes('次级穿刺子弹'), presentation + ': document');
    }

    const subMod = regression.mods['下挂转轮霰弹枪'];
    const subHtml = E.ModStatBuilder.build(
        context(regression, { registeredModName: '下挂转轮霰弹枪', subweapon: subMod.subweapon }),
        '下挂转轮霰弹枪'
    ).join('');
    assert.ok(subHtml.includes('子弹常规穿甲弹'), subHtml);
    assert.ok(!subHtml.includes('次级穿刺子弹'), subHtml);

    const scout = E.buildProjection(input(regression, 'SteyrScout', { presentation: 'native' }), regression);
    assert.equal(scout.document.magazine.ammo, '常规穿甲弹');
    assert.ok(scout.introHTML.includes('子弹类型：常规穿甲弹'), scout.introHTML);
});

test('current authored lighting and bullet names reach consumers without fixed counts or labels', () => {
    const current = JSON.parse(catalogText());
    const ctx = context(current);
    for (const [kind, rows] of [['item', current.items], ['mod', current.mods]]) for (const row of Object.values(rows)) {
        const before = JSON.stringify(row);
        const enabled = Object.values(row.lifecycle || {}).some(attr => {
            const init = attr?.init, p = init?.initParam;
            if (!p || (p.energy !== undefined && !(Number(p.energy) > 0))) return false;
            return init.initRoutines === '装备自发光初始化' && ['body','blade','gun','auto'].includes(p.group);
        });
        if (enabled) {
            const html = E.EquipmentLightingInfoBuilder.build(ctx, row, null, kind === 'mod').join('');
            assert.ok(html.includes('【照明效果】'), kind + ' / ' + row.name + ': enabled authored emission missing from consumer');
        }
        assert.equal(JSON.stringify(row), before, kind + ' / ' + row.name + ': lighting polluted source');
    }
    for (const item of Object.values(current.items)) {
        if (!item.data?.bullet || !['长枪','手枪'].includes(item.use)) continue;
        const label = item.data.bulletrename || current.bulletDisplayNames[item.data.bullet] || item.data.bullet;
        for (const presentation of ['native', 'inventory', 'web']) {
            const result = E.buildProjection(input(current, item.name, { presentation }), current);
            assert.equal(result.document.magazine.ammo, label, item.name + ' / ' + presentation + ': source bullet label');
        }
    }
});

test('Issue #588/#589/#590: early snipers classify as 狙击步枪, expose 潜行瞄准, and unify 75% pierce display', () => {
    const current = JSON.parse(catalogText());
    const sniperDefaults = [
        { name: '53式步骑枪', ammo: '狙击弹' },
        { name: 'SteyrScout', ammo: '常规穿甲弹' },
        { name: 'SteyrScout10', ammo: '常规穿甲弹' },
        { name: '毛瑟98k', ammo: '狙击弹' }
    ];
    for (const spec of sniperDefaults) {
        const item = current.items[spec.name];
        assert.ok(item, 'missing item: ' + spec.name);
        assert.equal(item.weapontype, '狙击步枪', spec.name + ' weapontype');
        assert.equal(item.data.reloadPenalty, 33, spec.name + ' reloadPenalty');
        for (const presentation of ['native', 'inventory', 'web']) {
            const res = E.buildProjection(input(current, spec.name, { presentation }), current);
            assert.equal(res.document.magazine.ammo, spec.ammo, spec.name + ' / ' + presentation + ' ammo');
            assert.ok(res.introHTML.includes('子弹类型：' + spec.ammo), spec.name + ' / ' + presentation + ' introHTML ammo');
            assert.ok(!res.introHTML.includes('反器材普通子弹'), spec.name + ' / ' + presentation + ' leaks raw bullet');
            assert.ok(res.descHTML.includes('【主动战技】'), spec.name + ' / ' + presentation + ' active skill label');
            assert.ok(res.descHTML.includes('潜行瞄准'), spec.name + ' / ' + presentation + ' stealth snipe name');
            assert.ok(res.descHTML.includes('1.8倍战术暴击'), spec.name + ' / ' + presentation + ' stealth snipe mult');
            assert.ok(res.descHTML.includes('冷却12秒'), spec.name + ' / ' + presentation + ' stealth snipe cd');
            assert.ok(res.descHTML.includes('消耗35MP'), spec.name + ' / ' + presentation + ' stealth snipe mp');
        }
    }

    for (const name of ['HKSL8', 'HKG3']) {
        const res = E.buildProjection(input(current, name, { presentation: 'native' }), current);
        assert.ok(!res.descHTML.includes('潜行瞄准'), name + ' battle rifle should not show implicit stealth snipe');
    }

    // 自带 skill 或 subweapon 的狙击/反器材武器不得被默认「潜行瞄准」覆盖。
    const withSkill = Object.values(current.items).find(
        it => it.use === '长枪' && (it.weapontype === '狙击步枪' || it.weapontype === '反器材武器') && it.skill && it.skill.skillname
    );
    assert.ok(withSkill, 'expected at least one sniper/anti-materiel weapon with explicit skill');
    const skillRes = E.buildProjection(input(current, withSkill.name, { presentation: 'native' }), current);
    assert.ok(!skillRes.descHTML.includes('潜行瞄准'), withSkill.name + ' explicit skill must win over implicit default');
    assert.ok(skillRes.descHTML.includes(withSkill.skill.skillname), withSkill.name + ' explicit skill must remain visible');

    const synthSub = JSON.parse(JSON.stringify(current));
    synthSub.items.SteyrScout = {
        ...synthSub.items.SteyrScout,
        subweapon: { power: 500, capacity: 4, interval: 400, bullet: '次级穿刺子弹' }
    };
    const subRes = E.buildProjection(input(synthSub, 'SteyrScout', { presentation: 'native' }), synthSub);
    assert.ok(!subRes.descHTML.includes('潜行瞄准'), 'subweapon must suppress implicit default stealth snipe');
});

test('Issue #597: sniper tooltips separate magazine capacity from the chamber bonus', () => {
    const current = JSON.parse(catalogText());
    for (const [name, capacity, weight, power] of [
        ['芬兰之星', 10, 5.8, 2100],
        ['AWP', 10, 6.5, 3642],
        ['AWM狙击步枪', 5, 7, 4400]
    ]) {
        for (const presentation of ['native', 'inventory', 'web']) {
            const { document } = E.buildProjection(input(current, name, { presentation }), current);
            const text = docText(document);
            const lines = text.split('\n');
            const label = name + ' / ' + presentation;
            assert.ok(lines.includes('弹夹容量：' + capacity + ' +1'), label + ' magazine + chamber');
            assert.ok(lines.includes('重量：' + weight + 'kg'), label + ' weight');
            assert.ok(lines.includes('子弹威力：' + power), label + ' power');
            if (name === '芬兰之星') assert.ok(text.includes('使用' + capacity + '发.338'), label + ' CSOL description');
        }
    }
});
