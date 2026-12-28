import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.EquipmentUtil;
import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.equipment.*;
import org.flashNight.arki.merc.ManagedLongGunService;
import org.flashNight.arki.bullet.BulletComponent.Loader.AttributeLoader;
import org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;
import org.flashNight.arki.unit.Action.Shoot.ShootInitCore;
import org.flashNight.gesh.xml.LoadXml.EquipmentConfigLoader;
import org.flashNight.gesh.xml.XMLParser;
import org.flashNight.gesh.object.ObjectUtil;

/** Live XML policy through production menu filtering, install gate and modifier calculation; no inventory writes. */
class org.flashNight.arki.item.equipment.ClosedModPolicyTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var saved:Object;
    private static var watchdog:MovieClip;
    private static var completed:Boolean;
    private static function check(ok:Boolean,label:String):Void {
        if(ok)passed++;else{failed++;trace("[FAIL] ClosedModPolicyTest: "+label);}
    }
    private static function has(values:Array,name:String):Boolean {
        for(var i:Number=0;i<values.length;i++)if(values[i]===name)return true;
        return false;
    }
    private static function itemFor(raw:Object) {
        var item={name:raw.name,value:{level:1,mods:[]},raw:raw};
        item.getData=function():Object {
            return EquipmentCalculator.calculatePure(this.raw, this.value,
                EquipmentConfigManager.getFullConfig(), ModRegistry.getModDict());
        };
        return item;
    }
    public static function runAllTests():Void {
        passed=failed=0;completed=false;saved={items:ItemUtil.itemDataDict,registry:{},facade:{}};
        var registry:Object=org.flashNight.arki.item.equipment.ModRegistry;
        var facade:Object=org.flashNight.arki.item.EquipmentUtil;
        var keys:Array=["_modDict","_modList","_modUseLists","_displayNameToModName","_debugMode"];
        for(var i:Number=0;i<keys.length;i++)saved.registry[keys[i]]=registry[keys[i]];
        keys=["modDict","modList","modUseLists","modAvailabilityResults"];
        for(i=0;i<keys.length;i++)saved.facade[keys[i]]=facade[keys[i]];
        watchdog=_root.createEmptyMovieClip("__closedModPolicyWatch",_root.getNextHighestDepth());watchdog.frames=0;
        watchdog.onEnterFrame=function():Void {if(++this.frames>600){ClosedModPolicyTest.check(false,"fixture timeout");ClosedModPolicyTest.finish();}};
        var doc=new XML();doc.ignoreWhite=true;
        doc.onLoad=function(ok:Boolean):Void {
            if(!ok){ClosedModPolicyTest.check(false,"fixture XML load");ClosedModPolicyTest.finish();return;}
            ClosedModPolicyTest.execute(XMLParser.parseXMLNode(this.firstChild));
        };
        doc.load("../tmp/unified61-review/mod-policy-fixture.xml");
    }
    private static function execute(input:Object):Void {
        try {
            var items:Array=XMLParser.configureDataAsArray(input.items.item);
            var mods:Array=XMLParser.configureDataAsArray(input.mods.mod);
            var excluded:Array=XMLParser.configureDataAsArray(input.excluded.item);
            check(items.length>=31,"five armor and all closed tactical weapons including five tactical shotguns");
            check(mods.length>100,"complete live mod catalog loaded");
            check(excluded.length==1,"zero-slot KING variant preserved");
            trace("ClosedModPolicyFixture sourceClosure="+input.sourceClosure+" items="+items.length+" mods="+mods.length);
            mods.push({name:"__policy_future",use:"头部装备,上装装备,下装装备,手部装备,脚部装备,刀,手枪,长枪",tag:"未来挂点",stats:{flat:{power:1}}});
            mods.push({name:"__policy_untagged",use:"头部装备,上装装备,下装装备,手部装备,脚部装备,刀,手枪,长枪",stats:{flat:{power:1}}});
            EquipmentUtil.loadModData(mods);
            ItemUtil.itemDataDict={};
            for(var i:Number=0;i<items.length;i++)ItemUtil.itemDataDict[items[i].name]=items[i];
            for(i=0;i<excluded.length;i++)ItemUtil.itemDataDict[excluded[i].name]=excluded[i];
            for(i=0;i<items.length;i++) {
                var raw:Object=items[i];var item=itemFor(raw);
                check(raw.allowedModTags=="等级校正","explicit allowlist "+raw.name);
                check(TagManager.buildTagContext(item,raw).presentTags.电力===true,"built-in power "+raw.name);
                var available:Array=EquipmentUtil.getAvailableModMaterials(item);
                check(available.length==2 && has(available,"电脑芯片") && has(available,"成长的勋章"),"menu only lists the two level modifiers "+raw.name);
                check(TagManager.checkModAvailability(item,raw,"电脑芯片")==1,"chip install gate "+raw.name);
                check(TagManager.checkModAvailability(item,raw,"成长的勋章")==1,"medal install gate "+raw.name);
                for(var j:Number=0;j<mods.length;j++) {
                    var mod:Object=mods[j];
                    if(mod.name=="电脑芯片" || mod.name=="成长的勋章")continue;
                    check(TagManager.checkModAvailability(item,raw,mod.name)==-64,"deny non-level mod "+raw.name+" / "+mod.name);
                }
                var chip:Object=EquipmentCalculator.calculatePure(raw,{level:1,mods:["电脑芯片"]},{},ModRegistry.getModDict());
                var medal:Object=EquipmentCalculator.calculatePure(raw,{level:1,mods:["成长的勋章"]},{},ModRegistry.getModDict());
                check(Number(chip.data.level)==Number(raw.data.level)-3,"real chip calculation "+raw.name);
                check(Number(medal.data.level)==Number(raw.data.level)-10,"real medal calculation "+raw.name);
                check(chip.data.power===raw.data.power && chip.data.defence===raw.data.defence && chip.data.weight===raw.data.weight,"level adjustment does not strengthen combat values "+raw.name);
                check(item.value.mods.length==0,"queries leave installed mods untouched "+raw.name);
                item.value.mods=["电脑芯片"];
                check(TagManager.checkModAvailability(item,raw,"成长的勋章")<0,"one occupied level slot "+raw.name);
                item.value.mods=[];
                var powerless:Object=ObjectUtil.clone(raw);powerless.inherentTags="";
                ItemUtil.itemDataDict[raw.name]=powerless;
                check(TagManager.checkModAvailability(item,powerless,"电脑芯片")==-16,"chip still requires power "+raw.name);
                check(TagManager.checkModAvailability(item,powerless,"成长的勋章")==1,"medal needs no power "+raw.name);
                ItemUtil.itemDataDict[raw.name]=raw;
            }
            for(i=0;i<excluded.length;i++) {
                raw=excluded[i];item=itemFor(raw);
                check(raw.allowedModTags===undefined,"excluded item has no new policy "+raw.name);
                check(TagManager.checkModAvailability(item,raw,"__policy_future")== (raw.data.modslot===0?-1:1),"excluded installation behavior unchanged "+raw.name);
            }
            var basic:Object={name:"__policy_basic",use:"长枪",inherentTags:"电力",data:{level:40,modslot:2}};
            ItemUtil.itemDataDict[basic.name]=basic;
            item=itemFor(basic);
            check(TagManager.checkModAvailability(item,basic,"__policy_untagged")==1,"missing allowlist preserves legacy untagged behavior");
            var malformed:Array=["",null,[],3];
            for(i=0;i<malformed.length;i++) {
                basic.allowedModTags=malformed[i];
                check(TagManager.checkModAvailability(item,basic,"成长的勋章")==-64,"explicit empty or malformed allowlist fails closed "+i);
                check(TagManager.filterAvailableMods(["成长的勋章","__policy_future","__policy_untagged"],item,basic).length==0,"menu agrees with malformed allowlist "+i);
            }
            basic.allowedModTags="等级校正";basic.blockedTags="等级校正";
            check(TagManager.checkModAvailability(item,basic,"电脑芯片")==-64,"deny rules still override an allowed tag");
            testRifles(input, mods);
        } catch(error:Error) {check(false,"exception "+error.message);}
        finish();
    }

    private static function testRifles(input:Object, mods:Array):Void {
        var rifles:Array = XMLParser.configureDataAsArray(input.rifles.item);
        for (var i:Number = 0; i < rifles.length; i++) ItemUtil.itemDataDict[rifles[i].name] = rifles[i];
        var bulletInit:Object = org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;
        var previousAttributeMap:Object = bulletInit.attributeMap;
        var previousConfig:Object = EquipmentConfigManager.getFullConfig();
        var configLoader:Object = EquipmentConfigLoader.getInstance();
        EquipmentConfigManager.loadConfig(configLoader.parseEquipmentConfig({EquipmentConfig:input.EquipmentConfig}));
        var attributeMap:Object = {};
        var loader:AttributeLoader = new AttributeLoader();
        var rays:Array = XMLParser.configureDataAsArray(input.rays.bullet);
        for (i = 0; i < rays.length; i++) attributeMap[rays[i].name] = loader.load(rays[i]);
        bulletInit.attributeMap = attributeMap;
        try {
            testRifleClassification(ItemUtil.itemDataDict.HKG3, ItemUtil.itemDataDict.HKSL8);
            testG1111RayAdmission(ItemUtil.itemDataDict.G1111, mods);
            var heatAttribute:Object = attributeMap["热能射线"];
            delete attributeMap["热能射线"];
            try {
                testG1111RayAdmission(ItemUtil.itemDataDict.G1111, mods);
                var unready = itemFor(ItemUtil.itemDataDict.Sniper);
                unready.value.tier = "墨冰";
                unready.value.mods = ["热能射线弹", "透镜"];
                var unreadyData:Object = unready.getData().data;
                check(unreadyData.damageTypeAuthoritative !== true && unreadyData.rifleDamageConversion.refund == 0,
                    "只有准入清册时保留射线互斥并关闭新伤害权威");
            } finally {
                attributeMap["热能射线"] = heatAttribute;
            }
            var sniper = itemFor(ItemUtil.itemDataDict.Sniper);
            sniper.value.mods = ["非栓式机构"];
            var automatic:Object = sniper.getData();
            // Compare against the authored rifle, not the pre-SSG04-rebalance interval.
            var baseInterval:Number=Number(ItemUtil.itemDataDict.Sniper.data.interval);
            check(baseInterval>0 && automatic.data.interval == Math.round(baseInterval*0.75) && automatic.data.singleshoot == false
                && automatic.data.reloadType == "tube", "生产狙击非栓的间隔缩短四分之一与旧装填合同");
            testOrderedConversion();
            testConversionProfiles();
            testShotDamagePair();
        } finally {
            bulletInit.attributeMap = previousAttributeMap;
            EquipmentConfigManager.loadConfig(previousConfig);
        }
    }

    private static function testRifleClassification(raw:Object, otherBattleRifle:Object):Void {
        var item = itemFor(raw);
        var locked:Object = ManagedLongGunService.evaluateItemForPet([66,8,200,0,0,{}], item);
        var eligible:Object = ManagedLongGunService.evaluateItemForPet([66,9,200,0,0,{}], item);
        check(!locked.success && locked.error == "weapon_level_locked", "HKG3 初阶仍受等级门约束");
        check(eligible.success && eligible.weaponType == "战斗步枪" && eligible.requirementLevel == 9
            && raw.data.reloadPenalty == 17, "真实 HKG3 分类、RP 和 T800 初阶资格");
        check(ManagedLongGunService.evaluateItemForPet([66,15,200,0,0,{}], item).success,
            "HKG3 初阶在等级上限内仍可交付");
        check(ManagedLongGunService.evaluateDataForPet([66,15,200,0,0,{}], otherBattleRifle).error
            == "weapon_type_locked", "HKG3 名称例外不扩大其他战斗步枪的资格");

        var lowerRail:Array = ["下挂霰弹枪", "下挂冲锋枪", "M203榴弹发射器", "下挂镇暴装置",
            "下挂微型导弹发射器", "下挂转轮霰弹枪", "下挂金属风暴榴弹发射器", "下挂喷火器"];
        for (var i:Number = 0; i < lowerRail.length; i++) {
            var name:String = lowerRail[i];
            item.value.mods = [name];
            check(item.getData().subweapon != undefined && TagManager.canRemoveMod(item, name) == 1,
                "旧 HKG3 已装下挂生效且可拆 " + name);
            item.value.mods = [];
            check(TagManager.checkModAvailability(item, item.getData(), name) == -64, "HKG3 裸重装受门限 " + name);
            item.value.mods = ["战术鱼骨零件"];
            check(TagManager.checkModAvailability(item, item.getData(), name) == 1, "HKG3 鱼骨后可装 " + name);
        }
        var tags:Object = TagManager.buildTagContext(item, raw).presentTags;
        check(tags.NOAH === true && tags.电力 === true, "战斗类鱼骨提供 NOAH 与电力");
        check(TagManager.checkModAvailability(item, item.getData(), "电脑芯片") == 1
            && TagManager.checkModAvailability(item, item.getData(), "下挂铁血肩炮") == 1,
            "HKG3 鱼骨恢复芯片及肩炮结构门");
    }

    private static function testG1111RayAdmission(raw:Object, mods:Array):Void {
        var item = itemFor(raw);
        var rail:String = "战术鱼骨零件";
        var mainRayCount:Number = 0;
        item.value.mods = [rail];
        var original:Object = item.getData();
        var menu:Array = EquipmentUtil.getAvailableModMaterials(item);
        for (var i:Number = 0; i < mods.length; i++) {
            var name:String = mods[i].name;
            if (!ModRegistry.isMainRayTakeover(mods[i])) continue;
            mainRayCount++;
            check(TagManager.checkModAvailability(item, original, name) != 1 && !has(menu, name),
                "G1111 主射线不进入新装路径 " + name);
            check(TagManager.hasNewInvalidModDependencies(item, [rail, name]), "G1111 完整候选拒绝 " + name);
            item.value.mods = [rail, name];
            var retained:Object = item.getData();
            check(retained.data.bullet == original.data.bullet && retained.data.power == original.data.power
                && retained.data.split == original.data.split && retained.data.impact == original.data.impact
                && retained.data.damagetype == original.data.damagetype && retained.data.magictype == original.data.magictype
                && item.value.mods.length == 2 && item.value.mods[1] == name && TagManager.canRemoveMod(item, name) == 1,
                "G1111 历史射线保留记录且整件休眠 " + name);
            item.value.mods = [rail];
        }
        check(mainRayCount == 19, "生产清册识别全部主枪射线弹");
        check(!ModRegistry.isMainRayTakeover(ModRegistry.getModData("下挂镇暴装置"))
            && !ModRegistry.isMainRayTakeover(ModRegistry.getModData("下挂喷火器")), "独立下挂射线不属于主弹体接管");
        item.value.mods = ["热能射线弹-强化"];
        check(TagManager.buildTagContext(item, raw).presentTags.电力 !== true, "休眠射线不授予电力");
    }
    private static function testConversionProfiles():Void {
        var config:Object = EquipmentConfigManager.getFullConfig();
        var count:Number = 0;
        var clawCount:Number = 0;
        var relicCount:Number = 0;
        for (var key:String in config.rifleConversionProfiles) {
            var parts:Array = key.split(":");
            var item = itemFor(ItemUtil.itemDataDict[parts[0]]);
            item.value.tier = config.tierKeyToNameDict[parts[1]];
            if (parts[1] == "data_claw" || parts[1] == "data_relic") {
                var nativeData:Object = item.getData().data;
                var expectedTier:String = parts[1] == "data_claw" ? "黑爪" : "圣骸";
                check(item.value.tier == expectedTier && nativeData.damagetype == "破击"
                        && nativeData.magictype == "精英", expectedTier + "基础精英破击 " + key);
                if (parts[1] == "data_claw") clawCount++;
                else relicCount++;
            }
            item.value.mods = ["强化金属管"];
            var data:Object = item.getData().data;
            check(data.damageTypeAuthoritative === true && data.damagetype == "物理"
                    && data.magictype === undefined, "审核过的原生配置 " + key);
            count++;
        }
        check(count == 52 && clawCount == 5 && relicCount == 5, "成功装载原有 47 项准入键与 5 项圣骸进阶键");
    }

    private static function testOrderedConversion():Void {
        var barrel:String = "强化金属管";
        var scope:String = "透镜";
        var ray:String = "热能射线弹";
        var coating:String = "毒素样本";
        var rail:String = "战术鱼骨零件";
        var sniper = itemFor(ItemUtil.itemDataDict.Sniper);
        sniper.value.tier = "墨冰";
        // +7% barrel and +15/+25% refund share the first operator.
        // A separate rifle factor of 1.05 is rounded after that stage.
        var rawIce:Number=Number(ItemUtil.itemDataDict.Sniper.data_ice.power);
        var scenarios:Array = [
            {mods:[barrel,scope], damage:"破击", element:"精英", refund:15, power:Math.round(Math.round(rawIce*1.22)*1.05)},
            {mods:[scope,barrel], damage:"物理", refund:25, power:Math.round(Math.round(rawIce*1.32)*1.05)},
            {mods:[barrel,coating], damage:"破击", element:"毒", refund:0},
            {mods:[coating,barrel], damage:"物理", refund:25},
            {mods:[scope,ray,coating], damage:"破击", element:"毒", refund:0, bullet:"热能射线"},
            {mods:[coating,ray,scope], damage:"破击", element:"精英", refund:0, bullet:"热能射线"},
            {mods:[barrel,ray], damage:"破击", element:"热", refund:0, bullet:"热能射线", blocked:true}
        ];
        for (var i:Number = 0; i < scenarios.length; i++) {
            var scenario:Object = scenarios[i];
            sniper.value.mods = scenario.mods;
            var data:Object = sniper.getData().data;
            var outcome:Object = data.rifleDamageConversion;
            check(data.damagetype == scenario.damage && data.magictype === scenario.element
                    && outcome.refund == scenario.refund
                    && (scenario.power === undefined || data.power == scenario.power)
                    && (scenario.bullet === undefined || data.bullet == scenario.bullet)
                    && (!scenario.blocked || outcome.blockedBarrel === true)
                    && sniper.value.mods === scenario.mods, "类型对与净预算 " + scenario.mods.join("→"));
        }
        sniper.value.mods = [coating,ray];
        check(sniper.getData().data.magictype == "热", "无合格瞄具时保持原射线顺序");
        sniper.value.mods = [ray,"磁稳贯穿弹",scope];
        data = sniper.getData().data;
        check(data.bullet == "次级穿刺子弹" && data.rifleDamageConversion.refund == 0,
            "历史射线词条与弹体覆盖共存时仍隔离新退款");
        var sparse:Array = [barrel];
        sparse.length = 2;
        var historical:Array = [[barrel,"未登记旧插件"], [barrel,scope,scope], [barrel,scope,rail,"战术握把"], sparse];
        for (i = 0; i < historical.length; i++) {
            sniper.value.mods = historical[i];
            data = sniper.getData().data;
            check(data.rifleDamageConversion.refund == 0 && data.damageTypeAuthoritative !== true
                    && sniper.value.mods === historical[i], "异常旧记录保留资产且关闭改质 " + i
                    + " status=" + data.rifleDamageConversion.status + " refund=" + data.rifleDamageConversion.refund
                    + " authority=" + data.damageTypeAuthoritative + " order=" + sniper.value.mods.join(","));
        }
        sniper.value.tier = "未审核配置";
        sniper.value.mods = [barrel];
        check(sniper.getData().data.rifleDamageConversion.refund == 0, "未知进阶不借回退配置兑换");

        var g3 = itemFor(ItemUtil.itemDataDict.HKG3);
        g3.value.mods = ["突击型光学瞄具"];
        data = g3.getData().data;
        check(data.criticalhit == "满血暴击" && data.damageTypeAuthoritative !== true, "光瞄不能自行解锁专精");
        g3.value.mods = [rail,barrel];
        check(TagManager.checkModAvailability(g3,g3.getData(),ray) == -128
                && TagManager.hasNewInvalidModDependencies(g3,[rail,barrel,ray]), "先装管也拒绝混入射线");
        g3.value.mods = [rail,ray];
        check(TagManager.checkModAvailability(g3,g3.getData(),barrel) == -128
                && TagManager.hasNewInvalidModDependencies(g3,[rail,ray,barrel]), "先装射线也拒绝混入管");
        check(!TagManager.hasNewInvalidModDependencies(g3,[rail,barrel]), "替换使用先拆后装的最终集合");

        sniper.value.tier = null;
        sniper.value.mods = [];
        check(has(EquipmentUtil.getAvailableModMaterials(sniper), ray), "裸狙击能发现合格射线");
        sniper.value.mods = [barrel];
        check(!has(EquipmentUtil.getAvailableModMaterials(sniper),ray)
                && has(EquipmentUtil.getAvailableModMaterials(sniper,null,true),ray),
            "已装管只将射线呈现为替换候选");
        sniper.value.mods = [ray];
        check(!has(EquipmentUtil.getAvailableModMaterials(sniper),barrel)
                && has(EquipmentUtil.getAvailableModMaterials(sniper,null,true),barrel),
            "已装射线只将管呈现为替换候选");

        var unaffected:Array = ["G1111","NA45","M4A1"];
        for (i = 0; i < unaffected.length; i++) {
            var item = itemFor(ItemUtil.itemDataDict[unaffected[i]]);
            item.value.mods = [barrel];
            data = item.getData().data;
            check(data.damageTypeAuthoritative !== true && data.rifleDamageConversion.refund == 0,
                "既有专用或非目标宿主 " + unaffected[i]);
        }

        var old:Object = {};
        old["12"] = scope;
        old["2"] = barrel;
        old["8"] = scope;
        old.__version = "元数据";
        var restored:String = BaseItem.readInstalledMods(old,true).join(",");
        check(restored == barrel + "," + scope + "," + scope, "恢复数值槽与重复记录 " + restored);
        old = {scope:scope,barrel:barrel};
        check(BaseItem.readInstalledMods(old,true).join(",") == barrel + "," + scope, "恢复按 UTF-16 排键");
        var ordered:Array = [scope,barrel];
        check(BaseItem.readInstalledMods(ordered,true) === ordered, "数组沿用安装顺序");
    }

    private static function testShotDamagePair():Void {
        var weapon:Object = {damageTypeAuthoritative:true,damagetype:"物理",bullet:"普通子弹",
            power:100,split:1,diffusion:2,interval:200,velocity:50,bulletsize:30,impact:30};
        var shooter:Object = {hasDressup:true,基础伤害类型:"魔法",基础魔法伤害属性:"冷",
            基础毒:3,长枪毒:2,被动技能:{}};
        var shot:Object = ShootInitCore.generateBulletProps(shooter,"长枪",weapon,{伤害类型:"真伤",魔法伤害属性:"电"});
        check(shot.slotWeaponProjected === true && shot.damageTypeAuthoritative === undefined
                && shot.伤害类型 == "物理" && shot.魔法伤害属性 === undefined && shot.毒 == 5,
            "现代槽权威压过角色及模板覆盖，标量继承照常");
        shooter = {伤害类型:"魔法",魔法伤害属性:"冷",吸血:4,击溃:2,斩杀:8,被动技能:{}};
        shot = ShootInitCore.generateBulletProps(shooter,"长枪",weapon,{});
        BulletInitializer.inheritShooterAttributes(shot,shooter);
        check(shot.slotWeaponProjected !== true && shot.damageTypeAuthoritative === true
                && shot.伤害类型 == "物理" && shot.魔法伤害属性 === undefined
                && shot.吸血 == 4 && shot.击溃 == 2 && shot.斩杀 == 8, "旧入口只保护类型对");
        delete weapon.damageTypeAuthoritative;
        shot = ShootInitCore.generateBulletProps(shooter,"长枪",weapon,{});
        BulletInitializer.inheritShooterAttributes(shot,shooter);
        check(shot.伤害类型 == "魔法" && shot.魔法伤害属性 == "冷" && shot.damageTypeAuthoritative === undefined,
            "移除改质后恢复普通旧入口");
    }

    private static function finish():Void {
        if(completed)return;completed=true;
        if(watchdog)watchdog.removeMovieClip();
        ItemUtil.itemDataDict=saved.items;
        var registry:Object=org.flashNight.arki.item.equipment.ModRegistry;
        var facade:Object=org.flashNight.arki.item.EquipmentUtil;
        for(var key:String in saved.registry)registry[key]=saved.registry[key];
        for(key in saved.facade)facade[key]=saved.facade[key];
        trace("ClosedModPolicyTest Tests Passed: "+passed);
        trace("ClosedModPolicyTest Tests Failed: "+failed);
        if(typeof _root.closedModPolicyFocusedComplete=="function")_root.closedModPolicyFocusedComplete();
    }
}
