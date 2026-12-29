import org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
import org.flashNight.arki.unit.Action.Regeneration.HealApplier;

/** 稳定输入及实际新旧运行来源；原缺陷复现回执单独保留，不计入修复通过数。 */
class org.flashNight.arki.unit.PlayerStatProjectionTest {
    private static var _passed:Number = 0;
    private static var _failed:Number = 0;
    private static var slots:Array = ["头部装备","上装装备","手部装备","下装装备","脚部装备","颈部装备","长枪","手枪","手枪2","刀","手雷"];

    public static function runAllTests():Void {
        _passed = _failed = 0;
        var keys:Array = ["控制目标","全局健身HP加成","全局健身MP加成","全局健身空攻加成","全局健身防御加成","全局健身内力加成","经脉HP加成","经脉MP加成","经脉防御加成","经脉内力加成","敌人函数","敌人属性表"];
        var before:Object = {};
        for (var i:Number = 0; i < keys.length; i++) before[keys[i]] = _root[keys[i]];
        trace("PlayerStatProjectionTest Evidence: fixed-production-methods");
        try {
            _root.控制目标 = "stat-test";
            for (i = 1; i < 10; i++) _root[keys[i]] = 0;
            _root.敌人函数 = {魔法伤害种类:["基础","电","热","冷","波","蚀","毒","冲","人类"]};
            testRepeatAndLoner();
            testResources();
            testStableEquipmentInput();
            testPersistentProjection();
            testEquipmentHpFloor();
            testNegativePunch();
            testAiAuxiliaryIsolation();
            testRuntimeSources();
            testWeaponModes();
            testDressupEnemyHitAndDodgeGuard();
            testHumanEnemyTemplateResistance();
            testDualGunProjectionAndCacheRefresh();
            testSkillShotProjection();
        } catch (error) {
            check(false,"suite exception: " + error);
        } finally {
            for (i = 0; i < keys.length; i++) _root[keys[i]] = before[keys[i]];
        }
        trace("PlayerStatProjectionTest Tests Passed: " + _passed);
        trace("PlayerStatProjectionTest Tests Failed: " + _failed);
    }

    private static function check(value:Boolean, label:String):Void {
        if (value) { _passed++; trace("[PASS] " + label); }
        else { _failed++; trace("[FAIL] " + label); }
    }

    public static function fixture():Object {
        var t:Object = {_name:"stat-test",等级:20,hp:600,hp满血值:1000,hp基本满血值:1000,
            mp:200,mp满血值:500,mp基本满血值:500,基本空手攻击力:100,基本防御力:100,
            体重:50,基础命中率:10,基础韧性系数:1,基础躲闪率:10,label:{},攻击模式:"长枪",
            魔法抗性:{},area:{_height:136},_yscale:100,根据模式重新读取武器加成:function():Void {}};
        for (var i:Number = 0; i < slots.length; i++) t[slots[i] + "数据"] = {data:{}};
        t.头部装备数据.data.gunpower = 5;
        t.长枪数据.data.power = 100; t.长枪数据.data.capacity = 30;
        t.长枪属性 = t.长枪数据.data;
        t.手枪属性 = {}; t.手枪2属性 = {}; t.刀属性 = {}; t.手雷属性 = {};
        return t;
    }

    private static function testRepeatAndLoner():Void {
        var api = org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        var t:Object = persistentFixture();
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t)); var first:Number = t.长枪属性.power;
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t)); var second:Number = t.长枪属性.power;
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t)); var third:Number = t.长枪属性.power;
        check(first == 105 && second == 105 && third == 105,"same stable input remains 105");
        t = persistentFixture(); t.hp满血值 = 1150; t.被动技能 = {独行者:{等级:3,启用:true}};
        _root.全局健身HP加成 = 10;
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.hp满血值 == 1160,"gym preserves loner");
        _root.全局健身HP加成 = 0;
        var items:Object=org.flashNight.arki.item.ItemUtil;var oldSets:Object=items.itemSetConfigDict;
        var sets:Object=org.flashNight.arki.unit.UnitComponent.Initializer.SetEffectController;
        try {
            t=persistentFixture();t.生命周期函数列表=[];t.头部装备数据.setId="repeat-set";
            items.itemSetConfigDict={};
            items.itemSetConfigDict["repeat-set"]={effects:{effect_0:{id:"res",kind:"template",threshold:1,template:"resistance_entry",params:{attribute:"原体",calculation:"add",baseIfMissing:10,value:75}}}};
            api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));sets.prepare(t);sets.finalize(t);
            api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
            check(t.魔法抗性.原体==85,"committed static set source survives projection");
        } finally {items.itemSetConfigDict=oldSets;}
    }

    private static function testNegativePunch():Void {
        var api:Object=org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        var t:Object=persistentFixture();
        t.__persistentEquipmentInputV1.slots.手部装备.data.punch=-5;
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.空手攻击力==95 && t.佣兵技能概率抑制基数==0,
            "legitimate negative punch keeps penalty without invalid AI weight");
        check(t.hp==600 && t.mp==200,"negative punch projection does not replay resources");
        t.__persistentEquipmentInputV1.slots.头部装备.data.punch=16;
        for(var i:Number=0;i<3;i++) api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.空手攻击力==111 && t.佣兵技能概率抑制基数==4,
            "mixed punch bonuses retain positive weight without accumulating on refresh");
        t.__persistentEquipmentInputV1.slots.手部装备.data.punch=0;
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.空手攻击力==116 && t.佣兵技能概率抑制基数==4,"zero punch leaves positive weight unchanged");
        t.__persistentEquipmentInputV1.slots.手部装备.data.punch=NaN;
        var rejected:Boolean=false;
        try {api.buildPersistentSnapshot(t);} catch(error) {rejected=String(error).indexOf("stat_input_invalid:punch")>=0;}
        check(rejected && t.空手攻击力==116 && t.佣兵技能概率抑制基数==4,
            "nonfinite punch input remains rejected before any live write");
    }

    private static function testAiAuxiliaryIsolation():Void {
        var api:Object=org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        var policy:Object=org.flashNight.arki.unit.UnitAI.behavior.LegacyUnarmedSkillChance;
        var t:Object=persistentFixture();
        var bad:Array=[NaN,undefined,Number.POSITIVE_INFINITY,-1];
        for(var i:Number=0;i<bad.length;i++) {
            var record:Object=api.buildPersistentSnapshot(t);
            record.unbuffed.佣兵技能概率抑制基数=bad[i];
            api.applyPersistentSnapshot(t,record);
            check(api.verifyPersistentSnapshot(t,record) && t.hp==600 && t.mp==200 && t.空手攻击力==100,
                "AI auxiliary fault does not reject required stats or write resources case="+i);
            check(policy.limit(100,t.佣兵技能概率抑制基数)==0,
                "invalid AI weight declines optional skill roll case="+i);
        }
        t.__persistentEquipmentInputV1.slots.手部装备.data.punch=16;
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.佣兵技能概率抑制基数==4 && t.空手攻击力==116 && policy.limit(100,t.佣兵技能概率抑制基数)==86,
            "valid equipment refresh restores current AI weight and original chance");
        check(policy.limit(20,4)==20 && policy.limit(100,0)==90 && policy.limit(100,81)==72,
            "valid legacy AI probability formula remains exact");
        check(policy.limit(100,null)==0 && policy.limit(100,"4")==0,
            "malformed auxiliary values do not enter the square root");
    }

    private static function testStableEquipmentInput():Void {
        var api:Object = org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        var projection:Object = org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection;
        var items:Object = org.flashNight.arki.item.ItemUtil;
        var beforeData:Object = items.itemDataDict;
        var beforeEquipment:Object = items.equipmentDict;
        try {
            items.itemDataDict = {statSource:{name:"statSource",use:"长枪",data:{power:137,capacity:20,hp:31,magicdefence:{热:7}}}};
            items.equipmentDict = {statSource:true};
            var item = new org.flashNight.arki.item.BaseItem("statSource",{level:3,mods:[]},1);
            var expected:Object = item.getData();
            var t:Object = fixture(); t.version=1;
            var load:Function = function(target:Object,key:String):Object { return key=="长枪" ? target.__testItem : null; };
            t.__testItem = item;
            for(var i:Number=0;i<slots.length;i++) api.loadEquipmentData(t,slots[i],load,1);
            projection.beginCanonical(t); projection.completeCanonical(t);
            var input:Object = api.readNumericSources(t);
            check(input.slots.长枪.data.power==expected.data.power && input.slots.长枪.data.hp==expected.data.hp,
                "stable source matches real BaseItem strengthened result");
            check(t.长枪属性!==t.长枪数据.data && input.slots.长枪.data!==t.长枪数据.data,
                "numeric source, canonical data and live output are distinct objects");
            t.长枪属性.power=9999; t.长枪数据.data.magicdefence.热=999;
            check(input.slots.长枪.data.power==expected.data.power && input.slots.长枪.data.magicdefence.热==7,
                "live power and nested resistance cannot mutate source");
            item.getData=function():Object { throw new Error("unexpected getData in STATS source read"); return null; };
            var valid:Boolean=true;
            for(i=0;i<100;i++) if(api.readNumericSources(t)==null) valid=false;
            check(valid,"100 cold source reads do not call getData");
            item.value.level=4;
            check(api.readNumericSources(t)==null,"same item value mutation expires source");
            item.value.level=3; item.value.mods=["changed"];
            check(api.readNumericSources(t)==null,"same item modifier mutation expires source");
        } finally { items.itemDataDict=beforeData; items.equipmentDict=beforeEquipment; }
    }

    private static function persistentFixture():Object {
        var t:Object = fixture(); t.version=1;
        var data:Object = {};
        for (var i:Number=0;i<slots.length;i++) data[slots[i]]=t[slots[i]+"数据"];
        t.__sourceFixture={};
        for (i=0;i<slots.length;i++) {
            var slot:String=slots[i];
            t.__sourceFixture[slot]={name:"source:"+slot,value:{level:1,mods:[]},data:data[slot],getData:function():Object { return this.data; }};
        }
        var load:Function=function(target:Object,key:String):Object { return target.__sourceFixture[key]; };
        var api:Object=org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        for(i=0;i<slots.length;i++) api.loadEquipmentData(t,slots[i],load,1);
        org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection.beginCanonical(t);
        org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection.completeCanonical(t);
        return t;
    }

    private static function testEquipmentHpFloor():Void {
        var t:Object=persistentFixture();
        var input:Object=t.__persistentEquipmentInputV1.slots;
        input.刀.data.hp=-1127;
        var record:Object=DressupInitializer.buildPersistentSnapshot(t);
        check(record.unbuffed.hp满血值==1 && record.unbuffed.hp满血值装备加层==-1127,
            "negative equipment HP has a final floor without rewriting its contribution");
        check(t.hp==600 && t.mp==200 && t.hp满血值==1000,"building the HP floor does not settle live resources");
        for(var i:Number=0;i<10;i++) DressupInitializer.applyPersistentSnapshot(t,DressupInitializer.buildPersistentSnapshot(t));
        check(t.hp满血值==1 && t.hp==600 && t.mp==200,"repeated persistent floor remains idempotent and resource-free");
        t.被动技能={独行者:{等级:3,启用:true}};
        _root.全局健身HP加成=10;_root.经脉HP加成=20;
        record=DressupInitializer.buildPersistentSnapshot(t);
        check(record.unbuffed.hp满血值==53,"gym meridian and loner are summed before the floor, retaining the full deficit");
        _root.全局健身HP加成=0;_root.经脉HP加成=0;t.被动技能={};
        input.刀.data.hp=-1000;
        check(DressupInitializer.buildPersistentSnapshot(t).unbuffed.hp满血值==1,"zero max HP also receives the floor");
        input.刀.data.hp=-998;
        check(DressupInitializer.buildPersistentSnapshot(t).unbuffed.hp满血值==2,"positive max HP is not inflated");
        delete input.刀.data.hp;
        DressupInitializer.applyPersistentSnapshot(t,DressupInitializer.buildPersistentSnapshot(t));
        check(t.hp满血值==1000 && t.hp==600,"removing negative equipment rebuilds from the source without healing");
        var rejected:Boolean=false;input.刀.data.hp=Number.NaN;
        try {DressupInitializer.buildPersistentSnapshot(t);} catch(error) {rejected=true;}
        check(rejected,"NaN equipment HP remains invalid");
        rejected=false;input.刀.data.hp=Number.NEGATIVE_INFINITY;
        try {DressupInitializer.buildPersistentSnapshot(t);} catch(error) {rejected=true;}
        check(rejected,"infinite equipment HP remains invalid");
        delete input.刀.data.hp;input.刀.data.mp=-501;rejected=false;
        try {DressupInitializer.buildPersistentSnapshot(t);} catch(error) {rejected=true;}
        check(rejected,"negative MP still fails the resource validator");
    }

    private static function testPersistentProjection():Void {
        var api:Object=org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        var t:Object=persistentFixture();
        t.被动技能={独行者:{等级:3,启用:true}}; _root.全局健身HP加成=10;
        for(var i:Number=0;i<10;i++) api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.hp满血值==1160 && t.长枪属性.power==105 && t.hp==600,"persistent loner/gym and weapon are idempotent without resource writes");
        t.被动技能.独行者.等级=4;
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.hp满血值==1210,"loner level replaces absolute contribution");
        t.被动技能.独行者.启用=false;
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.hp满血值==1010 && t.伤害加成==0 && t.防御力==100,"disabled loner removes all contributions");
        _root.全局健身HP加成=0;
        t=persistentFixture();
        t.__persistentEquipmentInputV1.slots.头部装备.data.damage=10;
        t.基本防御力=120;
        t.buffManager=new org.flashNight.arki.component.Buff.BuffManager(t);
        t.buffManager.addBuff(new org.flashNight.arki.component.Buff.PodBuff("伤害加成","add",22),"projection.damage");
        t.buffManager.addBuff(new org.flashNight.arki.component.Buff.PodBuff("防御力","add",-13),"projection.defense");
        t.buffManager.update(0); // 夹具先按真实 Buff 帧安装；被测 STATS 不调用 update。
        var manager:Object=t.buffManager;
        for(i=0;i<10;i++) api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.伤害加成==32 && t.防御力==107 && t.buffManager===manager,"managed bases do not recapture final values or replace manager");
        t.buffManager.addBuff(new org.flashNight.arki.component.Buff.PodBuff("魔法抗性.热","add_positive",50),"projection.energy");
        t.buffManager.addBuff(new org.flashNight.arki.component.Buff.PodBuff("长枪属性.power","add",20),"projection.roll");
        t.buffManager.addBuff(new org.flashNight.arki.component.Buff.PodBuff("魔法抗性.热","multiply",2),"projection.path");
        t.buffManager.addBuff(new org.flashNight.arki.component.Buff.PodBuff("长枪属性.power","percent",0.1),"projection.weapon");
        t.buffManager.update(0);
        for(i=0;i<10;i++) api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.魔法抗性.热==74 && t.buffManager.getBaseValue("魔法抗性.热")==12,"resistance multiplier precedes strongest fixed bonus across table rebind");
        check(Math.abs(t.长枪属性.power-135.5)<0.00001 && t.buffManager===manager,
            "flat and percent managed weapon sources survive repeated refresh exactly once");
        var beforeHp:Number=t.hp满血值; var rejected:Boolean=false;
        t.__persistentEquipmentInputV1.slots.头部装备.data.hp=Number.POSITIVE_INFINITY;
        try { api.buildPersistentSnapshot(t); } catch(error) { rejected=true; }
        check(rejected && t.hp满血值==beforeHp,"invalid source fails before live writes");
        t.buffManager.destroy();
    }

    private static function testRuntimeSources():Void {
        var api:Object=org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        var sets:Object=org.flashNight.arki.unit.UnitComponent.Initializer.SetEffectController;
        var itemApi:Object=org.flashNight.arki.item.ItemUtil;
        var oldSets:Object=itemApi.itemSetConfigDict;
        try {
            var t:Object=persistentFixture();
            t.生命周期函数列表=[]; t.头部装备数据.setId="stat-set";
            itemApi.itemSetConfigDict={};
            itemApi.itemSetConfigDict["stat-set"]={effects:{effect_0:{id:"res",kind:"template",threshold:1,template:"resistance_entry",params:{attribute:"原体",calculation:"add",baseIfMissing:10,value:75}}}};
            api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
            sets.prepare(t); sets.finalize(t);
            var count:Number=t.生命周期函数列表.length;
            for(var i:Number=0;i<100;i++) api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
            check(t.魔法抗性.原体==85 && t.生命周期函数列表.length==count,"committed set resistance replays 100 times without lifecycle installation");
            sets.teardownGroup(t,"stat-set:res");
            api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
            check(t.魔法抗性.原体==undefined,"set teardown removes its numeric source");
        } finally { itemApi.itemSetConfigDict=oldSets; }
        t=persistentFixture();t.基本空手攻击力=500;t.刀属性.power=80;
        t.__persistentEquipmentInputV1.slots.刀.data.power=80;
        t.buffManager=new org.flashNight.arki.component.Buff.BuffManager(t);
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(api.beginBlackRhinoTransfer(t) && t.空手攻击力==100 && t.刀属性.power==480,"black rhino lends both sides through one paired source");
        for(i=0;i<10;i++) api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.空手攻击力==100 && t.刀属性.power==480,"STATS retains fixed black rhino transfer");
        _root.全局健身空攻加成=10;
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        api.endBlackRhinoTransfer(t);api.endBlackRhinoTransfer(t);
        check(t.空手攻击力==510 && t.刀属性.power==80 && t.转换的冷兵器加成==0,"paired removal restores new permanent base once");
        _root.全局健身空攻加成=0;t.buffManager.destroy();
        var noBlade:Object={空手攻击力:500,刀属性:null};noBlade.buffManager=new org.flashNight.arki.component.Buff.BuffManager(noBlade);
        check(!api.beginBlackRhinoTransfer(noBlade) && noBlade.空手攻击力==500 && noBlade.转换的冷兵器加成==undefined,
            "black rhino rejects a missing blade before installing either side of its paired source");noBlade.buffManager.destroy();
        noBlade={空手攻击力:500,刀属性:{power:Number.NaN}};noBlade.buffManager=new org.flashNight.arki.component.Buff.BuffManager(noBlade);
        check(!api.beginBlackRhinoTransfer(noBlade) && noBlade.空手攻击力==500 && noBlade.转换的冷兵器加成==undefined,
            "black rhino rejects an invalid blade power with zero punch or transfer write");noBlade.buffManager.destroy();
        t=persistentFixture();t.损伤值=0;
        t.buffManager=new org.flashNight.arki.component.Buff.BuffManager(t);
        t.buffManager.addBuff(new org.flashNight.arki.component.Buff.PodBuff("hp满血值","multiply",1.5),"stat.hp.multiply");
        t.buffManager.addBuff(new org.flashNight.arki.component.Buff.PodBuff("hp满血值","percent",0.2),"stat.hp.percent");
        t.buffManager.addBuff(new org.flashNight.arki.component.Buff.PodBuff("mp满血值","add",75),"stat.mp.add");
        t.buffManager.update(0);
        var before:Object=api.buildPersistentSnapshot(t);
        check(before.unbuffed.hp满血值==1000 && before.unbuffed.mp满血值==500
                && before.expected.hp满血值==1800 && before.expected.mp满血值==575,
            "HP and MP preview uses persistent bases and live manager effects");
        api.applyPersistentSnapshot(t,before);
        check(t.hp满血值==before.expected.hp满血值 && t.mp满血值==before.expected.mp满血值
                && t.hp==600 && t.mp==200,"committing maxima matches preview and leaves current resources for settlement");
        var result=new org.flashNight.arki.component.Damage.DamageResult();
        var bullet:Object={击溃:10,子弹威力:100,additionalEffectDamage:0};
        org.flashNight.arki.component.Damage.CrumbleDamageHandle.getInstance().handleBulletDamage(bullet,{},t,null,result);
        check(t.hp满血值==1620 && t.__crumbleCeilingLoss==180 && result._crumbleDamage==180,"crumble records actual final loss with two managed HP Buffs");
        t.hp基本满血值=1200;
        for(i=0;i<10;i++) api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.hp满血值==1980,"permanent growth retains 180 final points without multiplying damage");
        t.buffManager.removeBuff("stat.hp.percent");t.buffManager.update(0);
        check(t.hp满血值==1620,"HP Buff expiration retains the same final loss");
        t.buffManager.addBuff(new org.flashNight.arki.component.Buff.PodBuff("hp满血值","override",2500),"stat.hp.override");t.buffManager.update(0);
        api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
        check(t.hp满血值==2320,"crumble remains after ordinary Buff override boundary");
        result.dodgeStatus="MISS";
        org.flashNight.arki.component.Damage.CrumbleDamageHandle.getInstance().handleBulletDamage(bullet,{},t,null,result);
        check(t.__crumbleCeilingLoss==180,"MISS does not append runtime loss");
        t.buffManager.destroy();
    }

    private static function testWeaponModes():Void {
        var api:Object=org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        var data:Object=org.flashNight.arki.unit.PlayerStatItemFixtures.read();
        var items:Object=org.flashNight.arki.item.ItemUtil;
        var oldData:Object=items.itemDataDict;var oldEquipment:Object=items.equipmentDict;
        try {
            items.itemDataDict={};items.equipmentDict={};
            for(var kind:String in data) { items.itemDataDict[data[kind].name]=data[kind];items.equipmentDict[data[kind].name]=true; }
            var t:Object=persistentFixture();
            t.__testItem=new org.flashNight.arki.item.BaseItem(data.longForm.name,{level:1,mods:[],长柄形态:true},1);
            var load:Function=function(owner:Object,slot:String):Object {return owner.__testItem;};
            api.loadEquipmentData(t,"刀",load,1);
            org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection.beginCanonical(t);
            org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection.completeCanonical(t);
            t.被动技能={独行者:{等级:3,启用:true}};_root.全局健身HP加成=200;
            for(var i:Number=0;i<10;i++) api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
            check(t.刀属性.power==565 && t.hp满血值==1550,"real XML morph same-mode x10 retains 565 and complete 1550 build");
            t.刀.value.长柄形态=false;api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
            check(t.刀属性.power==531 && t.hp满血值==1000+data.dualForm.data.hp+350,"dual morph uses its own absolute XML contribution");
            t.刀.value.长柄形态=true;api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
            check(t.刀属性.power==565 && t.hp满血值==1550,"morph round trip does not accumulate");
            _root.全局健身HP加成=0;
            t=persistentFixture();t.__playerStatBody={};
            t.__testItem=new org.flashNight.arki.item.BaseItem(data.guitar.name,{level:1,mods:[],weaponMode:"机枪",shot:9},1);
            api.loadEquipmentData(t,"长枪",load,1);
            org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection.beginCanonical(t);
            org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection.completeCanonical(t);
            var guitar:Object={自机:t,属性投影身体:t.__playerStatBody,初始化参数:data.guitar.params,weaponValue:t.长枪.value,
                weaponMode:"机枪",机枪威力系数:0.5,机枪击倒力:15,机枪速度倍率:6,机枪射击间隔除数:2,
                机枪散射度除数:1.5,机枪霰弹值倍率:2,机枪弹容倍率:3,机枪命中效果:"火花",机枪枪口焰:"枪火",
                机枪音效:"p90-1.wav",机枪子弹:"加强普通子弹",过热:true,增幅次数:{note:7}};
            t.__statGuitarRef=guitar;
            for(i=0;i<10;i++) {var snapshot:Object=api.buildPersistentSnapshot(t);api.applyPersistentSnapshot(t,snapshot);api.refreshKnownModeCaches(t,snapshot);}
            check(t.长枪属性.power==55 && t.长枪属性.capacity==240 && t.长枪属性.interval==55,"real guitar machine mode has deterministic power/capacity/interval");
            check(t.长枪.value.shot==9 && guitar.过热 && guitar.增幅次数.note==7,"ordinary mode projection does not convert ammo or consume heat/note state");
            t.长枪.value.weaponMode="喷火器";api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
            check(t.长枪属性.power==105 && t.长枪属性.capacity==80,"guitar return uses stable base rather than previous multiplied output");
            var kinds:Array=["vocal","keyboard"];
            for(i=0;i<kinds.length;i++) {
                kind=kinds[i];t=persistentFixture();t.__playerStatBody={};
                t.__testItem=new org.flashNight.arki.item.BaseItem(data[kind].name,{level:1,mods:[],weaponMode:kind=="vocal" ? "话筒支架" : "键盘"},1);
                api.loadEquipmentData(t,"刀",load,1);
                org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection.beginCanonical(t);
                org.flashNight.arki.unit.UnitComponent.Initializer.RuntimeEquipmentProjection.completeCanonical(t);
                var ref:Object={自机:t,属性投影身体:t.__playerStatBody,初始化参数:data[kind].params,weaponValue:t.刀.value,keyboardDamageMultiplier:0.8,增幅次数:{note:4}};
                t[kind=="vocal" ? "__statVocalRef" : "__statKeyboardRef"]=ref;
                for(var repeat:Number=0;repeat<10;repeat++) api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
                check(Math.abs(t.刀属性.power-data[kind].data.power*0.8)<0.00001 && ref.增幅次数.note==4,"real "+kind+" mode repeats without power or note accumulation");
            }
            var modes:Array=["麻醉模式","击杀模式","分解模式"];
            var coefficients:Array=[1,7,28];var extra:Array=[0,7,10];
            for(i=0;i<modes.length;i++) {
                var output:Object=api.calculateDominatorMode(data.dominator.data,modes[i],5,15);
                check(output.power==data.dominator.data.power*coefficients[i]+5+15*extra[i],"real dominator "+modes[i]+" pure numeric source");
            }
        } finally {items.itemDataDict=oldData;items.equipmentDict=oldEquipment;_root.全局健身HP加成=0;}
    }

    private static function testHumanEnemyTemplateResistance():Void {
        var before:Object=_root.敌人属性表;
        var api:Object=org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        var damage:Object=org.flashNight.arki.component.Damage.UniversalDamageHandle.instance;
        var links:Array=["敌人-CF6特种兵","敌人-CF6持盾特种兵","敌人-CF6特种精英","敌人-CF6持盾特种精英","敌人-CF6特种教官","敌人-CF6持盾特种教官"];
        _root.敌人属性表={};
        try {
            for(var i:Number=0;i<links.length;i++) {
                var boss:Boolean=i>=4;
                var declared:Object={人类:20,装甲:15};declared[boss?"首领":"精英"]=boss?20:15;
                _root.敌人属性表[links[i]]={魔法抗性:declared};
                var t:Object=persistentFixture();t.兵种=links[i];t.是否为敌人=true;
                t.魔法抗性={精英:99,首领:99,热:999,人类:99};
                t.__persistentEquipmentInputV1.slots.头部装备.data.magicdefence={热:7};
                var hp:Number=t.hp,mp:Number=t.mp;
                for(var repeat:Number=0;repeat<10;repeat++)api.applyPersistentSnapshot(t,api.buildPersistentSnapshot(t));
                check(t.魔法抗性[boss?"首领":"精英"]==(boss?20:15),"human enemy keeps declared classification through equipment refresh "+links[i]);
                check(t.魔法抗性[boss?"精英":"首领"]==undefined,"live classification contamination is not a template "+links[i]);
                check(t.魔法抗性.热==19 && declared.热==undefined,"gear resistance applies once without rewriting XML "+links[i]);
                check(t.hp==hp && t.mp==mp,"classification repair does not heal or restore MP "+links[i]);
                var result= new org.flashNight.arki.component.Damage.DamageResult();
                damage.handleBulletDamage({伤害类型:"破击",魔法伤害属性:"精英",破坏力:100,是否为敌人:false},{},t,null,result);
                var physical:Number=100*300/(t.防御力+300);
                check(Math.abs(t.损伤值-physical-(boss?0:42.5))<0.00001,"real BlackClaw damage branch distinguishes elite from boss "+links[i]);
            }
            var hero:Object=persistentFixture();hero.兵种="主角-男";hero.魔法抗性={精英:99,首领:99,热:999};
            api.applyPersistentSnapshot(hero,api.buildPersistentSnapshot(hero));hero.等级=30;
            api.applyPersistentSnapshot(hero,api.buildPersistentSnapshot(hero));
            check(hero.魔法抗性.热==13 && hero.魔法抗性.人类==30,"player level-derived resistance remains fresh");
            check(hero.魔法抗性.精英==undefined && hero.魔法抗性.首领==undefined,"untyped player live values cannot become enemy classification");
            _root.敌人属性表.zero={魔法抗性:{精英:0}};
            var zero:Object=persistentFixture();zero.兵种="zero";
            api.applyPersistentSnapshot(zero,api.buildPersistentSnapshot(zero));
            check(zero.魔法抗性.精英===0,"declared zero remains a valid classification resistance");
        } finally {_root.敌人属性表=before;}
    }

    private static function testResources():Void {
        check(HealApplier.settleHpAfterMaxChange(900,1000,800) == 800,"ordinary HP does not gain overflow");
        check(HealApplier.settleHpAfterMaxChange(1300,1000,800) == 1200,"existing overflow keeps absolute amount within cap");
        check(HealApplier.settleHpAfterMaxChange(0,1000,800) == 0,"projection does not revive");
        check(HealApplier.settleMpAfterMaxChange(900,800) == 800,"MP clamps without overflow entitlement");
    }

    private static function testDressupEnemyHitAndDodgeGuard():Void {
        var paramApi:Object = org.flashNight.arki.unit.UnitComponent.Initializer.ParameterInitializer;
        var dressApi:Object = org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        var shootApi:Object = org.flashNight.arki.unit.Action.Shoot.ShootInitCore;
        var bulletApi:Object = org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;
        var dodgeApi:Object = org.flashNight.arki.component.StatHandler.DodgeHandler;

        var prodModeCallback:Function = function(攻击模式:String):Void {
            var modeKey:String = (攻击模式 == "双枪") ? (this.手枪 ? "手枪" : (this.手枪2 ? "手枪2" : "双枪")) : 攻击模式;
            this.伤害类型 = this[modeKey + "伤害类型"] ? (this[modeKey + "伤害类型"] || "物理") : (this.基础伤害类型 || "物理");
            this.魔法伤害属性 = this[modeKey + "魔法伤害属性"] ? this[modeKey + "魔法伤害属性"] : this.基础魔法伤害属性;
            this.毒 = (this.基础毒 ? Number(this.基础毒) : 0) + (this[modeKey + "毒"] ? Number(this[modeKey + "毒"]) : 0);
            this.吸血 = (this.基础吸血 ? Number(this.基础吸血) : 0) + (this[modeKey + "吸血"] ? Number(this[modeKey + "吸血"]) : 0);
            this.击溃 = (this.基础击溃 ? Number(this.基础击溃) : 0) + (this[modeKey + "击溃"] ? Number(this[modeKey + "击溃"]) : 0);
            this.命中加成 = (this.基础命中加成 ? Number(this.基础命中加成) : 0) + (this[modeKey + "命中加成"] ? Number(this[modeKey + "命中加成"]) : 0);
            this.暴击 = this[modeKey + "暴击"] ? this[modeKey + "暴击"] : undefined;
            this.斩杀 = (this.基础斩杀 ? Number(this.基础斩杀) : 0) + (this[modeKey + "斩杀"] ? Number(this[modeKey + "斩杀"]) : 0);
            if (!isFinite(Number(this.基础命中率)) || Number(this.基础命中率) <= 0) {
                var fallbackHitRate:Number = Number(this.命中率);
                var defaultHitRate:Number = isFinite(Number(dodgeApi.DEFAULT_HIT_RATE)) ? Number(dodgeApi.DEFAULT_HIT_RATE) : 10;
                this.基础命中率 = (isFinite(fallbackHitRate) && fallbackHitRate > 0) ? fallbackHitRate : defaultHitRate;
            }
            if (!isFinite(Number(this.命中加成))) {
                this.命中加成 = 0;
            }
            this.命中率 = Math.max(this.基础命中率 * (1 + this.命中加成 / 100), dodgeApi.HIT_RATE_LIMIT);
        };

        var cf6Enemy:Object = persistentFixture();
        cf6Enemy._name = "cf6-enemy"; cf6Enemy.是否为敌人 = true;
        cf6Enemy.根据模式重新读取武器加成 = prodModeCallback;
        delete cf6Enemy.基础命中率; cf6Enemy.命中率 = 20;
        delete cf6Enemy.基础躲闪率; cf6Enemy.躲闪率 = 9.83050847457627;
        paramApi.initialize(cf6Enemy);
        dressApi.applyPersistentSnapshot(cf6Enemy, dressApi.buildPersistentSnapshot(cf6Enemy));
        check(cf6Enemy.基础命中率 == 20 && cf6Enemy.命中率 == 20 && isFinite(cf6Enemy.躲闪率),
            "CF6 enemy captures base hit rate 20 before DressupInitializer projection");
        var cf6BulletProps:Object = shootApi.generateBulletProps(cf6Enemy, "长枪", cf6Enemy.长枪属性, {});
        var cf6SubBullet:Object = {}; bulletApi.setDefaults(cf6SubBullet, cf6Enemy);
        check(cf6BulletProps.命中率 == 20 && cf6SubBullet.命中率 == 20,
            "CF6 enemy primary and default bullets inherit finite hit rate 20");

        cf6Enemy.__persistentEquipmentInputV1.slots.头部装备.data.accuracy = 10;
        dressApi.applyPersistentSnapshot(cf6Enemy, dressApi.buildPersistentSnapshot(cf6Enemy));
        var cf6ArmorBullet:Object = shootApi.generateBulletProps(cf6Enemy, "长枪", cf6Enemy.长枪属性, {});
        var cf6ArmorSubBullet:Object = {}; bulletApi.setDefaults(cf6ArmorSubBullet, cf6Enemy);
        check(cf6Enemy.基础命中加成 == 10 && cf6Enemy.命中加成 == 10 && cf6Enemy.命中率 == 22 && cf6ArmorBullet.命中率 == 22 && cf6ArmorSubBullet.命中率 == 22,
            "CF6 enemy with +10% armor accuracy aligns liveHit/primaryBullet/defaultBullet at 22");

        var missingBaseEnemy:Object = persistentFixture();
        missingBaseEnemy._name = "cf6-missing-base"; missingBaseEnemy.是否为敌人 = true;
        missingBaseEnemy.根据模式重新读取武器加成 = prodModeCallback;
        delete missingBaseEnemy.基础命中率; missingBaseEnemy.命中率 = 20;
        dressApi.applyPersistentSnapshot(missingBaseEnemy, dressApi.buildPersistentSnapshot(missingBaseEnemy));
        check(missingBaseEnemy.基础命中率 == 20 && missingBaseEnemy.命中率 == 20,
            "missing-base-hit recovery branch preserves hit rate 20 before production mode callback runs");

        var plainEnemy:Object = persistentFixture();
        plainEnemy._name = "plain-dressup-enemy"; plainEnemy.是否为敌人 = true;
        delete plainEnemy.根据模式重新读取武器加成;
        delete plainEnemy.基础命中率; delete plainEnemy.命中率;
        paramApi.initialize(plainEnemy);
        dressApi.applyPersistentSnapshot(plainEnemy, dressApi.buildPersistentSnapshot(plainEnemy));
        check(plainEnemy.基础命中率 == 10 && plainEnemy.命中率 == 10 && isFinite(plainEnemy.躲闪率),
            "plain dressup enemy without mode callback defaults to finite hit rate 10");
        plainEnemy.__persistentEquipmentInputV1.slots.头部装备.data.accuracy = 10;
        dressApi.applyPersistentSnapshot(plainEnemy, dressApi.buildPersistentSnapshot(plainEnemy));
        var plainBulletProps:Object = shootApi.generateBulletProps(plainEnemy, "长枪", plainEnemy.长枪属性, {});
        var plainSubBullet:Object = {}; bulletApi.setDefaults(plainSubBullet, plainEnemy);
        check(plainEnemy.基础命中加成 == 10 && plainEnemy.命中加成 == 10 && plainEnemy.命中率 == 11 && plainBulletProps.命中率 == 11 && plainSubBullet.命中率 == 11,
            "plain dressup enemy without mode callback projects +10% armor accuracy to liveHit/primaryBullet/defaultBullet 11");

        var badHitRates:Array = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -3];
        for (var j:Number = 0; j < badHitRates.length; j++) {
            var badTarget:Object = {命中率: badHitRates[j], 躲闪率: 9.83050847457627, 等级: 20, 防御力: 100, 装备防御力: 0};
            paramApi.initialize(badTarget);
            check(badTarget.基础命中率 == 10,
                "ParameterInitializer guards non-finite or non-positive hitRate case=" + j);
        }

        var baselineDodge:Number = dodgeApi.calcDodgeRateByLevel(60, 60, 9.83050847457627, dodgeApi.DEFAULT_HIT_RATE);
        check(isFinite(baselineDodge) && baselineDodge > dodgeApi.DODGE_RATE_LIMIT,
            "DodgeHandler baseline dodge rate is finite");
        for (var i:Number = 0; i < badHitRates.length; i++) {
            var rate:Number = dodgeApi.calcDodgeRateByLevel(60, 60, 9.83050847457627, badHitRates[i]);
            check(isFinite(rate) && Math.abs(rate - baselineDodge) < 0.000001,
                "DodgeHandler.calcDodgeRateByLevel guards invalid hitRate case=" + i);
        }
    }

    private static function testDualGunProjectionAndCacheRefresh():Void {
        var api:Object = org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
        var bulletApi:Object = org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;
        var t:Object = persistentFixture();
        t.攻击模式 = "双枪";
        t.man = {子弹属性: {}, 子弹属性2: {}};
        var slotsInput:Object = t.__persistentEquipmentInputV1.slots;
        slotsInput.头部装备.data.rout = 0.2;
        slotsInput.头部装备.data.vampirism = 1;
        slotsInput.头部装备.data.poison = 3;
        slotsInput.头部装备.data.slay = 2;
        slotsInput.手枪.data.power = 84;
        slotsInput.手枪.data.rout = 0.1;
        slotsInput.手枪.data.vampirism = 5;
        slotsInput.手枪.data.poison = 4;
        slotsInput.手枪.data.slay = 6;
        slotsInput.手枪.data.damagetype = "破击";
        slotsInput.手枪.data.criticalhit = "满血暴击";
        slotsInput.手枪2.data.power = 90;
        slotsInput.手枪2.data.rout = 0;
        slotsInput.手枪2.data.vampirism = 0;
        slotsInput.手枪2.data.poison = 0;
        slotsInput.手枪2.data.slay = 0;
        slotsInput.手枪2.data.damagetype = "物理";

        var record:Object = api.buildPersistentSnapshot(t);
        api.applyPersistentSnapshot(t, record);
        check(Math.abs(t.击溃 - 0.3) < 0.0001 && t.吸血 == 6 && t.毒 == 7 && t.伤害类型 == "破击"
            && typeof t.手枪暴击 == "function",
            "dual-gun persistent projection preserves main-hand panel stats plus non-weapon base bonuses");

        api.refreshPersistentWeaponCaches(t, record);
        var mainBullet:Object = t.man.子弹属性;
        var subBullet:Object = t.man.子弹属性2;
        bulletApi.inheritShooterAttributes(mainBullet, t);
        bulletApi.inheritShooterAttributes(subBullet, t);
        check(Math.abs(mainBullet.击溃 - 0.3) < 0.0001 && mainBullet.吸血 == 6 && mainBullet.毒 == 7
            && mainBullet.斩杀 == 8 && mainBullet.伤害类型 == "破击" && typeof mainBullet.暴击 == "function",
            "dual-gun cache refresh projects main-hand plus base traits cleanly");
        check(Math.abs(subBullet.击溃 - 0.2) < 0.0001 && subBullet.吸血 == 1 && subBullet.毒 == 3
            && subBullet.斩杀 == 2 && subBullet.伤害类型 == "物理" && subBullet.暴击 == null,
            "dual-gun off-hand cache refresh carries base bonuses without inheriting main-hand slot traits");

        // 模拟主手卸下击溃与暴击插件后重刷持久化缓存，确认旧 击溃 与 旧暴击闭包被清除
        slotsInput.手枪.data.rout = 0;
        slotsInput.手枪.data.criticalhit = null;
        delete slotsInput.手枪.data.criticalhit;
        var strippedRecord:Object = api.buildPersistentSnapshot(t);
        api.applyPersistentSnapshot(t, strippedRecord);
        t.man.主手是否单发 = false;
        t.man.副手是否单发 = true;
        t.手枪属性.singleshoot = true;
        t.手枪属性.interval = 200;
        t.手枪2属性.singleshoot = false;
        t.手枪2属性.interval = 90;
        api.refreshPersistentWeaponCaches(t, strippedRecord);
        check(t.man.主手是否单发 === true && t.man.副手是否单发 === false &&
            t.man.主手射击速度 == 200 && t.man.副手射击速度 == 90,
            "hot refresh updates fire mode and interval independently for both hands");
        bulletApi.inheritShooterAttributes(t.man.子弹属性, t);
        check(t.手枪暴击 === null && Math.abs(t.man.子弹属性.击溃 - 0.2) < 0.0001 && t.man.子弹属性.暴击 == null,
            "unequipping main-hand rout and crit clears stale slot crit and bullet crumble cache");
        t.攻击模式 = "手枪2";
        t.man.是否单发 = true;
        api.refreshPersistentWeaponCaches(t, strippedRecord);
        check(t.man.是否单发 === false && t.man.射击速度 == 90,
            "single off-hand pose refresh uses the same active item firing contract");
    }

    private static function testSkillShotProjection():Void {
        var weaponCrit:Function = function(bullet:Object):Number { return 1.75; };
        var strategy:Function = function(shooter:Object, target:Object, distance:Number):Boolean { return distance <= 300; };
        var behavior:Object = {type:"grayGooPrimer"};
        var actor:Object = {
            基础伤害类型:"物理", 基础命中率:100, 基础命中加成:10, 基础吸血:2,
            手枪伤害类型:"魔法", 手枪魔法伤害属性:"毒", 手枪命中加成:20, 手枪毒:4,
            手枪吸血:3, 手枪击溃:5, 手枪斩杀:3, 手枪暴击:weaponCrit, 手枪消音策略:strategy,
            手枪2伤害类型:"物理", 手枪2魔法伤害属性:null, 手枪2消音策略:null
        };
        var bullet:Object = {子弹威力:777, 子弹种类:"纵向联弹-普通子弹", 霰弹值:3, Z轴攻击范围:37};
        var shoot:Object = org.flashNight.arki.unit.Action.Shoot.ShootInitCore;
        shoot.projectWeaponTraits(bullet, actor, "手枪", {hitBehavior:behavior,sound:"a.wav"}, undefined, true);
        check(bullet.slotWeaponProjected === true && bullet.暴击 === weaponCrit
              && bullet.__slotBaseCrit === weaponCrit, "skill main hand preserves Function crit and its spawn baseline");
        check(bullet.hitBehavior === behavior && bullet.消音策略 === strategy && bullet.声音 == "a.wav",
              "skill main hand inherits hit behavior, sound and the prepared silence strategy");
        check(bullet.伤害类型 == "魔法" && bullet.魔法伤害属性 == "毒" && bullet.毒 == 4
              && bullet.吸血 == 5 && bullet.血量上限击溃 == 5 && bullet.斩杀 == 3
              && Math.abs(bullet.命中率 - 130) < 0.01, "skill main hand includes only its traits and common base");
        shoot.projectWeaponTraits(bullet, actor, "手枪2", {}, {魔法伤害属性:null,毒:0,暴击:null}, true);
        check(bullet.slotWeaponProjected === true && bullet.暴击 === null && bullet.__slotBaseCrit === null
              && bullet.消音策略 === null && bullet.hitBehavior === undefined,
              "skill off hand clears the recycled payload's hit behavior, crit and silence");
        check(bullet.伤害类型 == "物理" && bullet.魔法伤害属性 === null && bullet.毒 === 0
              && bullet.吸血 == 2 && bullet.血量上限击溃 === 0 && bullet.斩杀 === 0
              && Math.abs(bullet.命中率 - 110) < 0.01, "skill off hand retains base but never uses main-hand scalars");
        check(bullet.子弹威力 == 777 && bullet.子弹种类 == "纵向联弹-普通子弹" && bullet.霰弹值 == 3
              && bullet.Z轴攻击范围 == 37, "projection preserves the skill's power, grouping and geometry");

        var converted:Object = {damageTypeAuthoritative:true,damagetype:"物理",magictype:"毒"};
        shoot.projectWeaponTraits(bullet, actor, "手枪", converted, {伤害类型:"魔法",魔法伤害属性:"热"}, true);
        check(bullet.伤害类型 === "物理" && bullet.魔法伤害属性 === undefined
              && bullet.slotWeaponProjected === true, "borrowed shots respect a final physical conversion and clear magic");
        var legacy:Object = {};
        shoot.projectWeaponTraits(legacy, actor, "长枪", converted, {}, false);
        check(legacy.damageTypeAuthoritative === true && legacy.伤害类型 === "物理",
              "the ordinary legacy path fences final damage against generic inheritance");
        shoot.projectWeaponTraits(legacy, actor, "长枪", {}, {伤害类型:"魔法",魔法伤害属性:"热"}, false);
        check(legacy.damageTypeAuthoritative === undefined && legacy.伤害类型 === "魔法",
              "an ordinary shot clears the previous conversion marker");

        var fallbackActor:Object = {手枪数据:{data:{hitBehavior:behavior}}};
        var fallbackBullet:Object = {};
        shoot.projectWeaponTraits(fallbackBullet, fallbackActor, "手枪", {}, undefined, true);
        check(fallbackBullet.hitBehavior === behavior,
              "skill projection falls back to equipped weapon item hitBehavior");
        var copied:Object = org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer.copyNumericInput(
            {power:100, hitBehavior:behavior});
        check(copied.power == 100 && copied.hitBehavior != undefined
              && copied.hitBehavior.type == "grayGooPrimer",
              "weapon snapshot copy retains declared hitBehavior");
    }
}
