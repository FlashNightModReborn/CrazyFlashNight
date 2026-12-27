import org.flashNight.arki.bullet.BulletComponent.Queue.BulletHitEffectRegistry;
import org.flashNight.arki.component.Buff.BuffCalculationType;
import org.flashNight.arki.component.Buff.BuffManager;
import org.flashNight.arki.component.Buff.PodBuff;
import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.equipment.EquipmentCalculator;
import org.flashNight.arki.item.equipment.EquipmentConfigManager;
import org.flashNight.arki.item.equipment.ModRegistry;
import org.flashNight.arki.render.BladeMotionTrailsRenderer;
import org.flashNight.arki.unit.Action.Melee.BladeShootCore;
import org.flashNight.arki.unit.Action.Skill.SkillAttributeCore;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GreatswordProtocolController;
import org.flashNight.gesh.object.PersistedSnapshot;
import org.flashNight.gesh.tooltip.TooltipInputProjection;
import org.flashNight.gesh.xml.XMLParser;
import org.flashNight.neur.Event.EventDispatcher;

/**
 * 大剑「一诺成 · 竞技人才交付保障协议」AVM1 专项回归套件。
 * 覆盖真实武器 XML（含冰/火/黑爪涂装）、实际发布黑爪素材 SWF、冷兵器 hitBehavior、
 * 316 单目标死亡认证、持久化继承、Q 键长按激活、挑战生命周期、方案 A 增益与 Tooltip 投影。
 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GreatswordProtocolTest {
    private static var passed:Number, failed:Number, pressed:Number;
    private static var finished:Boolean;
    private static var old:Object, itemXml:Object, cycles:Array, removed:Array, messages:Array;
    private static var world:MovieClip, actor:MovieClip, saber:MovieClip, watchdog:MovieClip;
    private static var loader:MovieClipLoader, listener:Object;
    private static var relic:MovieClip;
    private static var emittedBullets:Array;
    private static var trailCalls:Array;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++; else { failed++; trace("GreatswordProtocolTest FAIL: " + label); }
    }

    private static function approx(actual:Number, expected:Number, eps:Number):Boolean {
        return !isNaN(actual) && Math.abs(actual - expected) <= eps;
    }

    public static function runAllTests():Void {
        passed = 0; failed = 0; pressed = 0; finished = false;
        cycles = []; removed = []; messages = []; emittedBullets = []; trailCalls = [];
        GreatswordProtocolController.resetRunStateForTest();

        old = {
            world: _root.gameworld,
            clock: _root.帧计时器,
            pause: _root.暂停,
            key: _root.武器变形键,
            input: _root.按键输入检测,
            control: _root.控制目标,
            battleMap: _root.当前为战斗地图,
            msg: _root.发布消息,
            save: _root.存档系统,
            inv: _root.物品栏,
            shoot: _root.子弹区域shoot传递,
            trail: BladeMotionTrailsRenderer.processBladeTrail,
            items: ItemUtil.itemDataDict,
            cleanup: _root.装备生命周期函数.移除异常周期函数,
            mods: ModRegistry.getModList()
        };
        BladeMotionTrailsRenderer.processBladeTrail = function(u:MovieClip, s:MovieClip, style:String):Void {
            GreatswordProtocolTest.trailCalls.push(String(style));
        };

        world = _root.createEmptyMovieClip("__gsProtocolTestWorld", _root.getNextHighestDepth());
        _root.gameworld = world;
        _root.暂停 = false;
        _root.武器变形键 = 81;
        _root.当前为战斗地图 = true;
        _root.存档系统 = {dirtyMark: false, dirtyCalls: 0, markDirty: function():Void {
            this.dirtyMark = true;
            this.dirtyCalls++;
        }};
        _root.发布消息 = function(m:String):Void {
            GreatswordProtocolTest.messages.push(String(m));
        };
        _root.子弹区域shoot传递 = function(attr:Object):Void {
            var copy:Object = {};
            for (var k:String in attr) copy[k] = attr[k];
            GreatswordProtocolTest.emittedBullets.push(copy);
        };
        _root.帧计时器 = {
            当前帧数: 100,
            taskManager: {
                addLifecycleTask: function(owner:Object, label:String, callback:Function, interval:Number, args:Array):Number {
                    GreatswordProtocolTest.cycles.push({owner: owner, label: label, callback: callback, args: args});
                    return GreatswordProtocolTest.cycles.length;
                }
            },
            移除生命周期任务: function(owner:Object, label:String):Void {
                GreatswordProtocolTest.removed.push(label);
            }
        };
        _root.按键输入检测 = function(unit:MovieClip, key:Number):Boolean {
            return unit._name == _root.控制目标 && GreatswordProtocolTest.pressed == key;
        };
        _root.装备生命周期函数.移除异常周期函数 = function(ref:Object):Void {};

        watchdog = _root.createEmptyMovieClip("__gsProtocolWatchdog", _root.getNextHighestDepth());
        watchdog.frames = 0;
        watchdog.onEnterFrame = function():Void {
            if (++this.frames >= 600) {
                GreatswordProtocolTest.check(false, "asset load timeout");
                GreatswordProtocolTest.finish();
            }
        };

        var xml:XML = new XML();
        xml.ignoreWhite = true;
        xml.onLoad = function(success:Boolean):Void {
            GreatswordProtocolTest.check(success, "actual straight-sword XML loaded");
            if (!success) { GreatswordProtocolTest.finish(); return; }
            var list:Array = XMLParser.configureDataAsArray(XMLParser.parseXMLNode(this.firstChild).item);
            for (var i:Number = 0; i < list.length; i++) {
                if (list[i].name == "大剑") GreatswordProtocolTest.itemXml = list[i];
            }
            GreatswordProtocolTest.loadAsset();
        };
        xml.load("../data/items/武器_刀_直剑.xml");
    }

    private static function loadAsset():Void {
        check(itemXml != undefined && itemXml.lifecycle != undefined, "大剑 XML contains root lifecycle");
        check(itemXml.lifecycle.attr_0.skillInteraction == "bound"
            && itemXml.lifecycle.attr_环境光.init.initParam.adapter == "greatsword",
            "大剑 lifecycle declares bound protocol and greatsword emissive adapter");
        check(itemXml.data_claw != undefined && Number(itemXml.data_claw.power) == 509, "大剑 XML contains 黑爪 data_claw (509)");

        ItemUtil.itemDataDict = {};
        ItemUtil.itemDataDict[itemXml.name] = itemXml;

        // Verify all 5 tiers inherit the root lifecycle cleanly.
        var cfg:Object = EquipmentConfigManager.getFullConfig();
        if (cfg.tierNameToKeyDict.黑爪 == undefined) cfg.tierNameToKeyDict.黑爪 = "data_claw";
        if (cfg.tierNameToKeyDict.圣骸 == undefined) cfg.tierNameToKeyDict.圣骸 = "data_relic";
        var mods:Object = ModRegistry.getModDict();
        var calcBase:Object = EquipmentCalculator.calculatePure(itemXml, {level: 1, mods: []}, cfg, mods);
        var calcIce:Object = EquipmentCalculator.calculatePure(itemXml, {level: 1, tier: "墨冰", mods: []}, cfg, mods);
        var calcFire:Object = EquipmentCalculator.calculatePure(itemXml, {level: 1, tier: "狱火", mods: []}, cfg, mods);
        var calcClaw:Object = EquipmentCalculator.calculatePure(itemXml, {level: 1, tier: "黑爪", mods: []}, cfg, mods);
        check(calcBase.lifecycle.attr_0.init.initRoutines == "大剑协议初始化", "base tier keeps lifecycle");
        check(calcIce.lifecycle.attr_0.init.initRoutines == "大剑协议初始化" && calcIce.data.power == 450, "墨冰 tier inherits lifecycle");
        check(calcFire.lifecycle.attr_0.init.initRoutines == "大剑协议初始化" && calcFire.data.power == 450, "狱火 tier inherits lifecycle");
        check(calcClaw.lifecycle.attr_0.init.initRoutines == "大剑协议初始化"
            && calcClaw.data.power == 509 && calcClaw.data.damagetype == "破击"
            && calcClaw.data.magictype == "精英" && calcClaw.data.dressup == "刀-Codex-大剑黑爪",
            "黑爪 tier inherits lifecycle and preserves 509 elite-pierce stats");

        var calcRelic:Object = EquipmentCalculator.calculatePure(itemXml, {level: 1, tier: "圣骸", mods: []}, cfg, mods);
        check(calcRelic.lifecycle.attr_0.init.initRoutines == "大剑协议初始化"
            && calcRelic.data.power == 509 && calcRelic.data.damagetype == "破击"
            && calcRelic.data.magictype == "精英" && calcRelic.data.dressup == "刀-Codex-大剑圣骸"
            && calcRelic.icon == "Codex-大剑圣骸", "圣骸 inherits the protocol, icon and elite-pierce stats");

        actor = world.createEmptyMovieClip("hero", world.getNextHighestDepth());
        listener = {};
        listener.onLoadInit = function(loaded:MovieClip):Void {
            GreatswordProtocolTest.saber = loaded.attachMovie("刀-Codex-大剑黑爪", "saber", loaded.getNextHighestDepth());
            GreatswordProtocolTest.relic = loaded.attachMovie("刀-Codex-大剑圣骸", "relic", loaded.getNextHighestDepth());
            loaded.onEnterFrame = function():Void {
                delete this.onEnterFrame;
                try { GreatswordProtocolTest.runSuite(); }
                catch (err) {
                    GreatswordProtocolTest.check(false, "unexpected exception: " + err);
                    GreatswordProtocolTest.finish();
                }
            };
        };
        listener.onLoadError = function(loaded:MovieClip, err:String):Void {
            GreatswordProtocolTest.check(false, "SWF load error: " + err);
            GreatswordProtocolTest.finish();
        };
        loader = new MovieClipLoader();
        loader.addListener(listener);
        check(loader.loadClip("../flashswf/arts/new/Codex专用素材.swf", actor), "submit Codex 黑爪 SWF");
    }

    private static function makeSword(kills:Number, unlocked:Boolean, tier:String):BaseItem {
        var val:Object = {level: 1, mods: []};
        if (tier != undefined && tier != "") val.tier = tier;
        if (kills != undefined) val.certKills = kills;
        if (unlocked === true) val.certUnlocked = true;
        return new BaseItem("大剑", val, 1000);
    }

    private static function equipHero(sword:BaseItem, host:MovieClip):Object {
        if (host == undefined) host = actor;
        cycles = [];
        pressed = 0;
        host.version = 1;
        host.hp = 1000;
        host.hp满血值 = 1000;
        host.damageTakenMultiplier = 1;
        host.攻击模式 = "兵器";
        host.状态 = "兵器站立";
        host.技能名 = "";
        host.主动战技 = {};
        host.syncRefs = {};
        host.dispatcher = new EventDispatcher();
        host.buffManager = new BuffManager(host, {});
        host.man = host.createEmptyMovieClip("man", host.getNextHighestDepth());
        host.man.兵器使用标签 = true;
        host.man.刀 = {刀: {装扮: saber}};
        host.刀_刀口数 = 3;
        host.刀 = sword;
        host.刀属性 = {power: 509, bladeCount: 3};
        host.刀_引用 = saber;
        _root.控制目标 = host._name;
        _root.物品栏 = {装备栏: {getItem: function(slot:String):Object {
            return slot == "刀" ? host.刀 : null;
        }}};
        host.装载生命周期函数 = _root.主角函数.装载生命周期函数;
        host.装载生命周期函数(itemXml.lifecycle, "刀");
        var protoRef:Object = null;
        for (var ci:Number = 0; ci < cycles.length; ci++) {
            if (cycles[ci].args[0] === host.__gsProtocolOwner) protoRef = cycles[ci].args[0];
        }
        check(cycles.length == 2 && protoRef != null, "lifecycle loader registers protocol + emissive cycles");
        return protoRef;
    }

    private static function tick(n:Number):Void {
        if (n == undefined) n = 1;
        for (var j:Number = 0; j < n; j++) {
            _root.帧计时器.当前帧数++;
            for (var i:Number = 0; i < cycles.length; i++) {
                cycles[i].callback.apply(cycles[i].owner, cycles[i].args);
            }
        }
    }

    private static function makeEnemy():Object {
        return {是否为敌人: true, hp: 100, dispatcher: new EventDispatcher()};
    }

    // Test fixture only. Exercise both surfaces against the same certification state.
    private static function checkRelicVisual(ref:Object, active:Boolean):Void {
        var prior:String = ref.item.value.tier;
        try {
            actor.刀_引用 = actor.man.刀.刀.装扮 = relic;
            ref.item.value.tier = "圣骸";
            trailCalls = [];
            if (active) tick(1);
            else GreatswordProtocolController.visual(ref);
            var overlay:MovieClip = relic.__gsBinaryRuneOverlay;
            check(overlay._visible === true && overlay.__gsStyleKey == (active ? "A:圣骸" : "R:圣骸")
                && overlay.filters.length == 0 && approx(overlay.glyphs._alpha, active ? 94 : 76, 1.5)
                && approx(ref.emissiveStrength, active ? 1.0 : 0.38, 0.01) && ref.emissiveColor == 0xFFBE36,
                "圣骸 rune and amber emission, active=" + active);
            if (active) check(trailCalls.length == 1 && trailCalls[0] == "圣骸余辉"
                && approx(actor.damageTakenMultiplier, 0.684, 0.001), "圣骸 trail and unchanged protocol multiplier");
        } finally {
            actor.刀_引用 = actor.man.刀.刀.装扮 = saber;
            ref.item.value.tier = prior;
            GreatswordProtocolController.visual(ref);
        }
    }

    private static function runSuite():Void {
        check(relic != undefined && relic.刀口位置1 != undefined && relic.刀口位置2 != undefined
            && relic.刀口位置3 != undefined, "published 圣骸 saber attached with three blade markers");
        check(saber != undefined && saber.刀口位置2 != undefined, "published 刀-Codex-大剑黑爪 attached with 刀口位置2");

        // 1. NPC / non-hero isolation
        var npc:MovieClip = world.createEmptyMovieClip("npcBandit", world.getNextHighestDepth());
        var npcSword:BaseItem = makeSword(0, false, "");
        npc.version = 1; npc.hp = 100; npc.刀 = npcSword; npc.刀_引用 = saber;
        npc.dispatcher = new EventDispatcher();
        npc.装载生命周期函数 = _root.主角函数.装载生命周期函数;
        _root.控制目标 = "hero";
        cycles = []; removed = [];
        npc.装载生命周期函数(itemXml.lifecycle, "刀");
        tick(1);
        check(npc.__gsProtocolOwner == undefined && removed.length >= 1, "NPC holding Greatsword is ignored and cycle task removed");
        npc.removeMovieClip();

        // 2. Cold-weapon hitBehavior injection + Huofeng/existing hitBehavior protection
        var swordA:BaseItem = makeSword(0, false, "黑爪");
        var refA:Object = equipHero(swordA, actor);
        check(saber.__gsBinaryRuneOverlay == undefined || saber.__gsBinaryRuneOverlay._visible === false, "0/316 hides binary rune overlay");
        check(refA.emissiveStrength == 0 && GreatswordProtocolController.resolveTrailStyle("") == "金色余辉"
            && GreatswordProtocolController.resolveTrailStyle("墨冰") == "蓝色魅影"
            && GreatswordProtocolController.resolveTrailStyle("狱火") == "烈焰残焰"
            && GreatswordProtocolController.resolveTrailStyle("黑爪") == "幽红幻刃"
            && GreatswordProtocolController.resolveTrailStyle("圣骸") == "圣骸余辉",
            "0/316 has zero emissive strength and all 5 tier trail styles resolve cleanly");

        emittedBullets = [];
        BladeShootCore.shoot(actor, {子弹威力: 100});
        check(emittedBullets.length == 3 && emittedBullets[0].hitBehavior.type == "greatswordCert"
            && emittedBullets[0].hitBehavior.item === swordA, "BladeShootCore projects greatswordCert hitBehavior");

        var skillBullet:Object = {子弹威力: 200};
        SkillAttributeCore.transferWeaponAttributes(actor, skillBullet);
        check(skillBullet.hitBehavior.type == "greatswordCert" && skillBullet.hitBehavior.item === swordA,
            "SkillAttributeCore projects greatswordCert hitBehavior");

        var bloodBullet:Object = {子弹威力: 200, hitBehavior: {type: "titaniumBloodPact"}};
        SkillAttributeCore.transferWeaponAttributes(actor, bloodBullet);
        check(bloodBullet.hitBehavior.type == "titaniumBloodPact", "existing hitBehavior is never overwritten");

        // 3. Death certification rules: MISS, lethal hit, delayed assist, 90-frame expiry, armorBreak, double publish
        var eMiss:Object = makeEnemy();
        check(!BulletHitEffectRegistry.apply(skillBullet, actor, eMiss, {dodgeStatus: "MISS"}), "MISS does not mark enemy");
        eMiss.dispatcher.publish("kill", eMiss);
        check(GreatswordProtocolController.getCertKills(swordA) == 0, "unmarked death does not charge sword");

        var eLethal:Object = makeEnemy();
        check(BulletHitEffectRegistry.apply(skillBullet, actor, eLethal, {dodgeStatus: "HIT"}), "actual hit marks enemy");
        eLethal.dispatcher.publish("kill", eLethal);
        eLethal.dispatcher.publish("death", eLethal);
        check(GreatswordProtocolController.getCertKills(swordA) == 1, "lethal hit + duplicate kill/death increments exactly once");

        // Delayed merc/gun kill within 89 frames while player switched to rifle
        var eDelayed:Object = makeEnemy();
        BulletHitEffectRegistry.apply(skillBullet, actor, eDelayed, {dodgeStatus: "HIT"});
        actor.攻击模式 = "长枪";
        _root.帧计时器.当前帧数 += 89;
        eDelayed.dispatcher.publish("kill", eDelayed);
        check(GreatswordProtocolController.getCertKills(swordA) == 2, "assist/gun finish within 89 frames counts");
        actor.攻击模式 = "兵器";

        // Expired at 90 frames
        var eExpired:Object = makeEnemy();
        BulletHitEffectRegistry.apply(skillBullet, actor, eExpired, {dodgeStatus: "HIT"});
        _root.帧计时器.当前帧数 += 90;
        eExpired.dispatcher.publish("kill", eExpired);
        check(GreatswordProtocolController.getCertKills(swordA) == 2, "expired >=90 frames does not count");

        // Armor-break fake death must not settle or double-count
        var eArmor:Object = makeEnemy();
        BulletHitEffectRegistry.apply(skillBullet, actor, eArmor, {dodgeStatus: "HIT"});
        eArmor.__armorBreakActive = true;
        eArmor.dispatcher.publish("kill", eArmor);
        check(GreatswordProtocolController.getCertKills(swordA) == 2, "armorBreak fake death does not increment");
        eArmor.__armorBreakActive = false;
        eArmor.dispatcher.publish("death", eArmor);
        check(GreatswordProtocolController.getCertKills(swordA) == 3, "real death after armorBreak increments once");

        // 4. Multi-sword last-hit attribution: Sword A hits, then Sword B hits same enemy -> only Sword B gets +1
        var swordB:BaseItem = makeSword(10, false, "墨冰");
        var eShared:Object = makeEnemy();
        BulletHitEffectRegistry.apply(skillBullet, actor, eShared, {dodgeStatus: "HIT"});
        GreatswordProtocolController.dispose(refA);
        var refB:Object = equipHero(swordB, actor);
        var bulletB:Object = {子弹威力: 150};
        SkillAttributeCore.transferWeaponAttributes(actor, bulletB);
        BulletHitEffectRegistry.apply(bulletB, actor, eShared, {dodgeStatus: "HIT"});
        eShared.dispatcher.publish("kill", eShared);
        check(GreatswordProtocolController.getCertKills(swordA) == 3
            && GreatswordProtocolController.getCertKills(swordB) == 11,
            "multi-sword hit attributes exclusively to last valid Greatsword");

        // 5. Reach 316 -> unlock hidden flag, dirty save, stop charging, show dim overlay
        GreatswordProtocolController.dispose(refB);
        swordA.value.certKills = 315;
        swordA.value.certUnlocked = false;
        _root.存档系统.dirtyMark = false;
        refA = equipHero(swordA, actor);
        var bullet316:Object = {子弹威力: 150};
        SkillAttributeCore.transferWeaponAttributes(actor, bullet316);
        var e316:Object = makeEnemy();
        BulletHitEffectRegistry.apply(bullet316, actor, e316, {dodgeStatus: "HIT"});
        e316.dispatcher.publish("kill", e316);
        check(swordA.value.certKills == 316 && swordA.value.certUnlocked === true, "316th kill caps and sets certUnlocked=true");
        check(_root.存档系统.dirtyMark === true, "316th kill marks save dirty");
        check(saber.__gsBinaryRuneOverlay != undefined && saber.__gsBinaryRuneOverlay._visible === true
            && saber.__gsBinaryRuneOverlay.__gsStyleKey == "R:黑爪"
            && saber.__gsBinaryRuneOverlay.filters.length == 0
            && saber.__gsBinaryRuneOverlay.glyphs != undefined
            && approx(saber.__gsBinaryRuneOverlay.glyphs._alpha, 76, 1.5)
            && approx(refA.emissiveStrength, 0.38, 0.01) && refA.emissiveColor == 0xFF2E55,
            "316/316 renders near-hilt pure-vector etching and gentle emissive hint on 黑爪 sword");
        checkRelicVisual(refA, false);

        var fullBullet:Object = {子弹威力: 150};
        SkillAttributeCore.transferWeaponAttributes(actor, fullBullet);
        check(fullBullet.hitBehavior == undefined, "full 316/316 sword stops attaching cert hitBehavior");

        // Persistence roundtrip & TooltipInputProjection allowlist
        var clonedObj:Object = swordA.toObject();
        var restored:BaseItem = BaseItem.createFromObject(PersistedSnapshot.cloneData(clonedObj));
        check(restored.value.certKills == 316 && restored.value.certUnlocked === true && restored.value.tier == "黑爪",
            "BaseItem persistence roundtrip preserves certKills/certUnlocked/tier");
        var ttInput:Object = TooltipInputProjection.forItem("大剑", null, swordA, "native");
        check(ttInput != null && ttInput.value.certKills == 316 && ttInput.value.certUnlocked === true,
            "TooltipInputProjection preserves certKills and certUnlocked");

        // 6. Q-key activation guards: non-battle map blocked, short hold / stun cancel, 15-frame hold activates
        _root.当前为战斗地图 = false;
        pressed = 81;
        tick(20);
        check(swordA.value.certKills == 316 && !GreatswordProtocolController.isProtocolActiveForCurrentRun(),
            "non-battle map blocks activation and preserves 316/316");
        pressed = 0; tick(1);

        _root.当前为战斗地图 = true;
        // Short hold (10 frames) then release -> cancelled; ready state never spawns blade trails
        trailCalls = [];
        pressed = 81; tick(10);
        check(refA.emissiveStrength > 0.7 && trailCalls.length == 0,
            "holding Q ramps up emissive strength without spawning inactive blade trails");
        pressed = 0; tick(1);
        check(swordA.value.certKills == 316 && refA.holdFrames == 0, "releasing Q early cancels without consuming");

        // Hold 10 frames then lose 兵器使用标签 (stun) -> cancelled
        pressed = 81; tick(10);
        actor.man.兵器使用标签 = false;
        tick(1);
        check(refA.holdFrames == 0 && swordA.value.certKills == 316, "losing 兵器使用标签 cancels hold");
        pressed = 0; actor.man.兵器使用标签 = true; tick(1);

        // Full 15-frame hold -> activates protocol immediately!
        pressed = 81; tick(15);
        check(swordA.value.certKills == 0 && swordA.value.certUnlocked === true,
            "activation consumes charge to 0/316 while preserving certUnlocked");
        check(GreatswordProtocolController.isProtocolActiveForCurrentRun(), "protocol active in current challenge run");
        check(approx(actor.damageTakenMultiplier, 0.684, 0.001), "active protocol applies 31.6% DR (0.684)");
        var hudBuff:Object = actor.buffManager.getBuffById(refA.buffId);
        check(hudBuff != null && hudBuff.hudInfo.name == "交付保障协议" && hudBuff.hudInfo.polarity == "benefit",
            "MetaBuff exposes HUD metadata");
        check(saber.__gsBinaryRuneOverlay._visible === true && saber.__gsBinaryRuneOverlay.__gsStyleKey == "A:黑爪"
            && saber.__gsBinaryRuneOverlay.filters.length == 0
            && approx(saber.__gsBinaryRuneOverlay.glyphs._alpha, 94, 1.5)
            && approx(refA.emissiveStrength, 1.0, 0.01) && refA.emissiveColor == 0xFF2E55,
            "active protocol sets full emissive and near-hilt pure-vector etching on 黑爪 sword");
        trailCalls = [];
        pressed = 0; tick(1);
        check(trailCalls.length == 1 && trailCalls[0] == "幽红幻刃",
            "active protocol drives tier-matched blade trail (幽红幻刃) while holding 黑爪 sword");
        checkRelicVisual(refA, true);

        // 7. Conservative MULT_NEGATIVE stacking with superarmor (0.5)
        var superarmor:PodBuff = new PodBuff("damageTakenMultiplier", BuffCalculationType.MULT_NEGATIVE, 0.5);
        actor.buffManager.addBuffImmediate(superarmor, "test_superarmor");
        check(approx(actor.damageTakenMultiplier, 0.5, 0.001), "MULT_NEGATIVE takes min(0.684, 0.5) = 0.5");
        actor.buffManager.removeBuff("test_superarmor");
        actor.buffManager.update(0);
        check(approx(actor.damageTakenMultiplier, 0.684, 0.001), "removing superarmor restores 0.684");

        // 8. Scheme A signature skill amplification (x1.316) & idempotency
        actor.状态 = "技能"; actor.技能名 = "凶斩";
        var bXiong:Object = {子弹威力: 1000};
        SkillAttributeCore.transferWeaponAttributes(actor, bXiong);
        emittedBullets = [];
        BladeShootCore.shoot(actor, bXiong);
        check(approx(bXiong.子弹威力, 1316, 0.1) && approx(emittedBullets[0].子弹威力, 1316, 0.1),
            "凶斩 gets x1.316 idempotently across SkillAttributeCore + BladeShootCore");

        actor.状态 = "技能"; actor.技能名 = "瞬步斩";
        var bShun:Object = {子弹威力: 1000};
        SkillAttributeCore.transferWeaponAttributes(actor, bShun);
        check(approx(bShun.子弹威力, 1316, 0.1), "瞬步斩 gets x1.316");

        actor.状态 = "战技"; actor.技能名 = "追踪五连";
        var bFive:Object = {子弹威力: 1000};
        SkillAttributeCore.transferWeaponAttributes(actor, bFive);
        check(approx(bFive.子弹威力, 1316, 0.1), "追踪五连 gets x1.316 via SkillAttributeCore");

        actor.状态 = "兵器攻击"; actor.技能名 = "追踪五连";
        emittedBullets = [];
        BladeShootCore.shoot(actor, {子弹威力: 1000});
        check(approx(emittedBullets[0].子弹威力, 1000, 0.1), "normal melee attack is NOT amplified even if stale 技能名 remains");

        actor.状态 = "战技"; actor.技能名 = "剑气斩";
        var bOther:Object = {子弹威力: 1000};
        SkillAttributeCore.transferWeaponAttributes(actor, bOther);
        check(approx(bOther.子弹威力, 1000, 0.1), "unrelated replaced weapon skill is NOT amplified");

        // Active run stops charging
        check(bOther.hitBehavior == undefined, "active protocol stops attaching cert hitBehavior");

        // 9. Holding-sword suspend/resume, death/revive, sub-stage transition, and 1-per-run cap
        trailCalls = [];
        actor.攻击模式 = "长枪"; tick(1);
        check(approx(actor.damageTakenMultiplier, 1.0, 0.001) && trailCalls.length == 0,
            "switching to rifle suspends DR and blade trails");
        actor.攻击模式 = "兵器"; tick(1);
        check(approx(actor.damageTakenMultiplier, 0.684, 0.001), "switching back to Greatsword restores DR");

        actor.hp = 0; tick(1);
        check(approx(actor.damageTakenMultiplier, 1.0, 0.001), "hero death removes DR");
        actor.hp = 1000; tick(1);
        check(approx(actor.damageTakenMultiplier, 0.684, 0.001), "hero revive in same run restores DR");

        // Second charged sword cannot redeem a 2nd protocol in the same run
        var swordC:BaseItem = makeSword(316, true, "狱火");
        GreatswordProtocolController.dispose(refA);
        check(saber.__gsBinaryRuneOverlay == undefined && actor.__gsProtocolOwner == undefined,
            "dispose removes overlay and owner binding cleanly");
        var refC:Object = equipHero(swordC, actor);
        check(approx(actor.damageTakenMultiplier, 0.684, 0.001), "sub-stage/re-equip in same run preserves active protocol");
        pressed = 81; tick(16);
        check(swordC.value.certKills == 316, "same run refuses 2nd redemption and keeps Sword C at 316/316");
        pressed = 0; tick(1);

        // New challenge run expires old protocol, re-enables charging, and allows redeeming Sword C
        GreatswordProtocolController.dispose(refC);
        var world2:MovieClip = _root.createEmptyMovieClip("__gsProtocolTestWorld2", _root.getNextHighestDepth());
        _root.gameworld = world2;
        var actor2:MovieClip = world2.createEmptyMovieClip("hero", world2.getNextHighestDepth());
        var refA2:Object = equipHero(swordA, actor2);
        check(!GreatswordProtocolController.isProtocolActiveForCurrentRun()
            && approx(actor2.damageTakenMultiplier, 1.0, 0.001), "new run expires previous challenge protocol");

        var bNewRun:Object = {子弹威力: 100};
        SkillAttributeCore.transferWeaponAttributes(actor2, bNewRun);
        var eNewRun:Object = makeEnemy();
        BulletHitEffectRegistry.apply(bNewRun, actor2, eNewRun, {dodgeStatus: "HIT"});
        eNewRun.dispatcher.publish("kill", eNewRun);
        check(swordA.value.certKills == 1, "new run re-enables death certification");

        GreatswordProtocolController.dispose(refA2);
        var refC2:Object = equipHero(swordC, actor2);
        pressed = 81; tick(15);
        check(swordC.value.certKills == 0 && GreatswordProtocolController.isProtocolActiveForCurrentRun()
            && approx(actor2.damageTakenMultiplier, 0.684, 0.001),
            "new run allows redeeming Sword C (狱火)");

        GreatswordProtocolController.dispose(refC2);
        world2.removeMovieClip();
        finish();
    }

    private static function finish():Void {
        if (finished) return;
        finished = true;
        GreatswordProtocolController.resetRunStateForTest();
        if (watchdog != undefined) watchdog.removeMovieClip();
        if (world != undefined) world.removeMovieClip();
        _root.gameworld = old.world;
        _root.帧计时器 = old.clock;
        _root.暂停 = old.pause;
        _root.武器变形键 = old.key;
        _root.按键输入检测 = old.input;
        _root.控制目标 = old.control;
        _root.当前为战斗地图 = old.battleMap;
        _root.发布消息 = old.msg;
        _root.存档系统 = old.save;
        _root.物品栏 = old.inv;
        _root.子弹区域shoot传递 = old.shoot;
        BladeMotionTrailsRenderer.processBladeTrail = old.trail;
        ItemUtil.itemDataDict = old.items;
        _root.装备生命周期函数.移除异常周期函数 = old.cleanup;

        trace("GreatswordProtocolTest Tests Passed: " + passed);
        trace("GreatswordProtocolTest Tests Failed: " + failed);
        if (typeof _root.greatswordProtocolTestComplete == "function") {
            _root.greatswordProtocolTestComplete();
        }
    }
}
