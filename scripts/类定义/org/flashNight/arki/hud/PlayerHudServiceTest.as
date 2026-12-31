import org.flashNight.arki.hud.PlayerHudService;
import org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture;
import org.flashNight.arki.skill.SkillResourceService;
import org.flashNight.arki.unit.Action.Skill.DrugInputService;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.hud.PlayerHudBuffProjection;
import org.flashNight.arki.component.Shield.AdaptiveShield;
import org.flashNight.arki.item.DrugHudMutationService;
import org.flashNight.arki.unit.Action.Skill.ManualCooldownService;
import org.flashNight.arki.render.FrameBroadcaster;
import org.flashNight.arki.component.StatHandler.ImpactHandler;
class org.flashNight.arki.hud.PlayerHudServiceTest {
    private static var total:Number = 0;
    private static var passed:Number = 0;
    private static function check(ok:Boolean, message:String):Void {
        total++;
        if (ok) passed++; else trace("[FAIL] PlayerHudServiceTest: " + message);
    }
    public static function runAllTests():Void {
        total = passed = 0;
        testVitalsAndWire();
        testBuffOwnership();
        testBuffDetailsCapability();
        testBuffVisualsCapability();
        testDrugTooltipProjection();
        // 药剂栏使用内存库存和存档替身，不经过设置握手。只在此项使用既有隔离夹具。
        var hadSaveOwner:Boolean = Object.prototype.hasOwnProperty.call(_root, "存档系统");
        var savedOwner:Object = _root.存档系统;
        var admission:Object = LegacySettingsAdmissionFixture.begin();
        try {
            testDrugUnequip();
        } finally {
            if (hadSaveOwner) _root.存档系统 = savedOwner;
            else delete _root.存档系统;
            LegacySettingsAdmissionFixture.end(admission);
        }
        testRealMovieClipGeneration();
        testAmmoOwnershipAndEncoding();
        testFrameEndCapture();
        testMixedWire();
        testProjectionComparison();
        testPoiseProjection();
        testResourceFacts();
        testResourceHints();
        testWeaponIconProjection();
        testTypedAmmoProjection();
        ManualCooldownService.resetForTests();
        trace("--- PlayerHudServiceTest: " + passed + "/" + total + " passed, " + (total-passed) + " failed ---");
    }
    private static function testBuffDetailsCapability():Void {
        var service:Object = org.flashNight.arki.hud.PlayerHudService;
        var oldProjection:Object = service.buffProjection;
        var oldEnabled:Boolean = service.buffDetailsEnabled;
        var oldFull:Boolean = service.forceFull;
        var calls:Array = [];
        service.buffProjection = {setDetailsEnabled:function(value:Boolean):Void { calls.push(value); }};
        PlayerHudService.testOnlyConfigure({buffDetails:true});
        check(service.buffDetailsEnabled === true && calls.length == 1 && calls[0] === true,
            "Host negotiation enables the optional Buff detail projection");
        service.buffProjection = oldProjection;
        service.buffDetailsEnabled = oldEnabled;
        service.forceFull = oldFull;
    }
    private static function testBuffVisualsCapability():Void {
        var service:Object = org.flashNight.arki.hud.PlayerHudService;
        var oldProjection:Object = service.buffProjection;
        var oldEnabled:Boolean = service.buffVisualsEnabled;
        var oldFull:Boolean = service.forceFull;
        var calls:Array = [];
        service.buffProjection = {setVisualsEnabled:function(value:Boolean):Void { calls.push(value); }};
        PlayerHudService.testOnlyConfigure({buffVisuals:true});
        check(service.buffVisualsEnabled === true && calls.length == 1 && calls[0] === true,
            "Host negotiation enables the optional Buff icon projection");
        service.buffProjection = oldProjection;
        service.buffVisualsEnabled = oldEnabled;
        service.forceFull = oldFull;
    }
    private static function testDrugTooltipProjection():Void {
        var oldData:Object = ItemUtil.itemDataDict;
        ItemUtil.itemDataDict = {
            普通hp药剂:{name:"普通hp药剂", displayname:"普通hp药剂", type:"消耗品", use:"药剂", price:300, icon:"普通hp药剂", data:{hp:180}}
        };
        var projection:Object = org.flashNight.arki.item.InventoryPanelService.buildTooltipProjection({name:"普通hp药剂", value:41006});
        check(projection != null && projection.success === true
                && projection.tooltipInput.version === 1 && projection.tooltipInput.kind === "item"
                && projection.tooltipInput.itemName === "普通hp药剂"
                && projection.tooltipInput.value.count === 41006,
            "stackable consumable input preserves the full quantity for Host intro composition");
        ItemUtil.itemDataDict = oldData;
    }
    private static function testTypedAmmoProjection():Void {
        var service:Object = org.flashNight.arki.hud.PlayerHudService;
        var oldDetails = service.ammoDetailsEnabled;
        var oldWorld:MovieClip = _root.gameworld;
        var oldTarget = _root.控制目标;
        var world:MovieClip = _root.createEmptyMovieClip("ammoHudWorld", _root.getNextHighestDepth());
        var unit:MovieClip = world.createEmptyMovieClip("ammoHudPlayer", 1);
        _root.gameworld=world;_root.控制目标=unit._name;
        unit.攻击模式="长枪";unit.长枪弹匣容量=7;
        unit.长枪属性={bullet:"横向联弹-普通子弹",split:5,clipname:"00号鹿弹"};
        unit.长枪={name:"TTI Benelli M4",value:{shot:-3,ammoState:{v:1,capacity:7,
            chamber:1,ghost:2,reward:0,reserve:4,reserveName:"00号鹿弹"}}};
        service.ammoDetailsEnabled=false;
        PlayerHudService.testOnlyAmmo(unit,0,900);
        PlayerHudService.testOnlyAmmo(unit,1,5);
        var legacy:Object=PlayerHudService.testOnlyCombat(unit);
        check(legacy.ammoDetails==undefined,"old Host receives no new ammo fields");
        PlayerHudService.testOnlyConfigure({ammoDetails:true});
        var first:Object=PlayerHudService.testOnlyCombat(unit);
        check(first.ammo[0]=="10","typed HUD samples committed total instead of stale legacy cache");
        check(first.ammoDetails[0].normal==7 && first.ammoDetails[0].chamber==1
            && first.ammoDetails[0].ghost==2 && first.ammoDetails[0].reward==0,"wire separates all ammo sources");
        check(first.ammoDetails[0].overflow==3 && first.ammoDetails[0].reserve==4,"wire includes actual excess and paid remainder");
        check(PlayerHudService.testOnlyCombat(unit)===first,"unchanged typed ammo keeps cached immutable combat snapshot");
        var codec:LiteJSON=new LiteJSON();
        trace("AMMO_HUD_COMBAT_WIRE "+codec.stringifySafe(first));
        unit.长枪.value.shot++;
        unit.长枪.value.ammoState.ghost--;
        var next:Object=PlayerHudService.testOnlyCombat(unit);
        check(next!==first && next.ammo[0]=="9" && next.ammoDetails[0].ghost==1,"source change invalidates combat delta");
        check(first.ammoDetails[0].loaded==10 && first.ammoDetails[0].ghost==2,"prior wire snapshot is not mutated by next shot");
        unit.长枪={name:"M249",value:{shot:25}};unit.长枪弹匣容量=100;unit.长枪属性={bullet:"普通子弹",split:1,clipname:"机枪弹夹"};
        unit.长枪副武器配置={};unit.长枪副武器弹匣容量=18;unit.长枪副武器状态={shot:15,capacity:18,split:1,isVerticalSplit:false};
        unit.长枪副武器={value:unit.长枪副武器状态};unit.主动战技={长枪:{isSubweaponControl:true}};
        var subCombat:Object=PlayerHudService.testOnlyCombat(unit);
        check(subCombat.mode=="长枪副武器" && subCombat.ammoDetails[0].capacity==100 && subCombat.ammoDetails[0].loaded==75
            && subCombat.ammoDetails[1].capacity==18 && subCombat.ammoDetails[1].loaded==3,
            "standard guns and long-gun subweapon project authoritative capacity and loaded counts");
        service.ammoDetailsEnabled=oldDetails;
        world.removeMovieClip();_root.gameworld=oldWorld;_root.控制目标=oldTarget;
    }
    private static function testWeaponIconProjection():Void {
        var service:Object = org.flashNight.arki.hud.PlayerHudService;
        var oldVisuals:Boolean = service.weaponVisualsEnabled;
        var oldData:Object = ItemUtil.itemDataDict;
        var world:MovieClip = _root.createEmptyMovieClip("gameworld", _root.getNextHighestDepth());
        var unit:MovieClip = world.createEmptyMovieClip("iconPlayer", 1);
        ItemUtil.itemDataDict = {刀A:{icon:"刀A图"},刀B:{icon:"刀B图"},护甲:{icon:"护甲图"}};
        unit.攻击模式 = "兵器"; unit.刀 = {name:"刀A"};
        unit.主动战技 = {兵器:{名字:"连斩",消耗mp:20,冷却时间:1000}};
        service.weaponVisualsEnabled = false;
        var legacy:Object = PlayerHudService.testOnlyCombat(unit);
        check(legacy.weapon.iconKey == undefined,"legacy client keeps its exact combat field set");
        service.weaponVisualsEnabled = true;
        var first:Object = PlayerHudService.testOnlyCombat(unit);
        check(first.weapon.itemIconKey == "刀A图" && first.weapon.sourceItem == "刀A","weapon glyph comes from the controlled actor equipment");
        check(first.weapon.iconKey == "","equipment glyph is the fallback when no dedicated icon is declared");
        check(PlayerHudService.testOnlyCombat(unit) === first,"unchanged icon projection reuses the detached combat snapshot");
        unit.刀 = {name:"刀B"};
        var replaced:Object = PlayerHudService.testOnlyCombat(unit);
        check(replaced !== first && replaced.weapon.itemIconKey == "刀B图","same skill name still refreshes after changing equipment");
        check(first.weapon.itemIconKey == "刀A图","replacement does not mutate the earlier snapshot");
        unit.主动战技.兵器 = {名字:"空中连斩",iconKey:"专用战技图",装备来源:"护甲",消耗mp:20,冷却时间:1000};
        var granted:Object = PlayerHudService.testOnlyCombat(unit);
        check(granted.weapon.iconKey == "专用战技图" && granted.weapon.itemIconKey == "护甲图",
            "dedicated icon and actual granting armor survive active-weapon changes");
        unit.主动战技.兵器 = null;
        var empty:Object = PlayerHudService.testOnlyCombat(unit);
        check(!empty.weapon.visible && empty.weapon.itemIconKey == "" && empty.weapon.iconKey == "","unequip clears visual metadata without borrowing an old icon");
        service.weaponVisualsEnabled = false;
        check(PlayerHudService.testOnlyCombat(unit).weapon.iconKey == undefined,"legacy field set is restored after capability retirement");
        service.weaponVisualsEnabled = oldVisuals;ItemUtil.itemDataDict = oldData;world.removeMovieClip();
    }
    private static function resourceInventory(rows:Array):Object {
        var bag:Object = {rows:rows};
        bag.getItem = function(index:String):Object { return this.rows[Number(index)]; };
        bag.getIndexes = function():Array {
            var keys:Array = [];
            for (var i:Number = 0; i < this.rows.length; i++) if (this.rows[i] != null) keys.push(String(i));
            return keys;
        };
        return bag;
    }
    private static function testResourceHints():Void {
        check(SkillResourceService.fixedCost(19,20,20,"mp").state == "blocked", "below exact MP cost is sealed");
        check(SkillResourceService.fixedCost(20,20,20,"mp").state == "last", "exact MP cost is one remaining cast");
        check(SkillResourceService.fixedCost(39.99,20,20,"mp").state == "last", "fractional boundary stays last cast");
        check(SkillResourceService.fixedCost(40,20,20,"mp").state == "ready", "two exact costs need no warning");
        check(SkillResourceService.fixedCost(0,0,0,"mp").state == "ready", "zero cost at zero MP is not sealed");
        check(SkillResourceService.fixedCost(Number.NaN,20,20,"mp").state == "unknown", "unknown MP is not guessed");
        check(SkillResourceService.fixedCost(399,400,300,"mp").state == "blocked", "dynamic admission threshold is distinct from payment");
        check(SkillResourceService.fixedCost(699,400,300,"mp").state == "last", "dynamic last-use calculation follows actual next threshold");
        check(SkillResourceService.fixedCost(700,400,300,"mp").state == "ready", "two dynamic releases do not use twice the admission threshold");
        var oldItems:Object = _root.物品栏; var oldData:Object = ItemUtil.itemDataDict;
        var oldHero = _root.控制目标; var oldPaused = _root.暂停; var oldCount = _root.当前玩家总数;
        var oldSound = _root.播放音效; var oldWeapon = _root.主动战技函数;
        var drugs:Object = resourceInventory([null,null,null,null,{name:"能量电池",value:1}]);
        var bag:Object = resourceInventory([]);
        var equip:Object = {grenade:null};
        equip.getItem = function(key:String):Object { return key == "手雷" ? this.grenade : null; };
        _root.物品栏 = {背包:bag,药剂栏:drugs,装备栏:equip};
        ItemUtil.itemDataDict = {能量电池:{type:"消耗品",use:"药剂"}};
        _root.控制目标 = "resourceHero"; _root.暂停 = false; _root.当前玩家总数 = 1;
        var hero:Object = {_name:"resourceHero",hp:100,mp:100,攻击模式:"空手",主动战技:{}};
        check(SkillResourceService.quick(hero,"能量盾",50).state == "last", "material in hidden drug bank supplies one cast");
        bag.rows.push({name:"能量电池",value:1});
        check(SkillResourceService.quick(hero,"能量盾",50).state == "ready", "bag and both banks share the real material authority");
        check(drugs.rows[4].value == 1 && bag.rows[0].value == 1, "repeated resource projections do not spend inventory");
        bag.rows=[];drugs.rows[4]=null;
        check(SkillResourceService.quick(hero,"能量盾",50).state == "blocked", "missing required material seals a funded skill");
        equip.grenade={name:"能量电池",value:1};
        check(SkillResourceService.itemState("能量电池",true).state == "last", "explicit grenade fallback counts its last unit");
        check(SkillResourceService.itemState("能量电池",false).state == "blocked", "ordinary skill cannot borrow grenade fallback");
        hero.mp=0;
        check(SkillResourceService.weapon(hero,{消耗mp:999,战技函数:{原子释放:true}}).state == "ready", "zero-MP atomic weapon skill is not falsely sealed");
        hero.mp=100;
        var functionCalls:Number=0;
        _root.主动战技函数={空手:{},长枪:{调用射击发射其他弹药:{}}};
        var alt:Object=_root.主动战技函数.长枪.调用射击发射其他弹药;
        alt.释放许可判定=function():Boolean { functionCalls++; return false; };
        hero.其他消耗物品="能量电池";
        check(SkillResourceService.weapon(hero,{消耗mp:10,战技函数:alt}).state == "last" && functionCalls == 0,
            "weapon projection never invokes a potentially destructive release predicate");
        var sounds:Array=[];_root.播放音效=function(id:String):Void { sounds.push(id); };
        SkillResourceService.begin(hero,"skill",1); SkillResourceService.finish(hero);
        check(hero.__skillResourceNotice == undefined && sounds.length == 0, "successful or unspecified denial does not invent an MP alarm");
        SkillResourceService.begin(hero,"skill",1); SkillResourceService.reject(hero,"mp"); SkillResourceService.finish(hero);
        check(hero.__skillResourceNotice.reason == "mp" && sounds.length == 1, "actual MP rejection publishes one short sound");
        var first:Number=hero.__skillResourceNotice.serial;
        SkillResourceService.notify(hero,"weapon",0,"item");
        check(hero.__skillResourceNotice.serial > first && sounds.length == 1, "different skills share the one-second sound budget");
        SkillResourceService.notify(hero,"switch",0,"empty");
        check(hero.__skillResourceNotice.reason == "empty" && sounds.length == 1, "empty-bank rejection has visual feedback without sound spam");
        ManualCooldownService.resetForTests();DrugInputService.resetSession();
        ManualCooldownService.setSchedulerForTests(function(callback:Function):Void {});
        var rejected:Object=DrugInputService.updateSwitch(hero,true,true,_root,null);
        check(!rejected.switched && rejected.error == "empty_bank" && ManualCooldownService.isReady(ManualCooldownService.drugSwitchKey()),
            "empty target rejects before starting switch cooldown");
        drugs.rows[4]={name:"能量电池",value:1};
        check(DrugInputService.updateSwitch(hero,true,true,_root,null) == null, "stock refill cannot replay an already-held switch edge");
        DrugInputService.updateSwitch(hero,false,true,_root,null);
        var switched:Object=DrugInputService.updateSwitch(hero,true,true,_root,null);
        check(switched.switched && DrugInputService.getActiveBank()==1, "empty current bank can leave for stocked target");
        ManualCooldownService.resetForTests();
        var mouseResult:Object=DrugInputService.switchFromHud(hero,1);
        check(!mouseResult.success && mouseResult.error=="empty_bank" && DrugInputService.getActiveBank()==1,
            "after switch the empty former bank is sealed for mouse input too");
        drugs.rows[0]={name:"能量电池",value:1};
        ManualCooldownService.setSchedulerForTests(function(callback:Function):Void {});
        ManualCooldownService.start(ManualCooldownService.drugKey(0),1000);
        check(DrugInputService.hasBankStock(_root,0), "drug cooldown is not mistaken for an empty group");
        mouseResult=DrugInputService.switchFromHud(hero,1);
        check(mouseResult.success && DrugInputService.getActiveBank()==0 && !ManualCooldownService.isReady(ManualCooldownService.drugKey(0)),
            "refilling target unlocks switch without resetting shared drug cooldown");
        drugs.rows[0].value=0;
        check(!DrugInputService.hasBankStock(_root,0), "zero-dose affinity memory does not count as stock");
        PlayerHudService.testOnlyConfigure({resourceHints:true});
        var projected:Object=SkillResourceService.snapshot(hero,{skills:[],drugs:[],bank:0});
        check(projected.skills.length==12 && projected.drugs.length==4 && !projected.switchBlocked,
            "resource wire keeps fixed slot cardinalities and derives target stock");
        var oldWorld = _root.gameworld;
        _root.gameworld = {resourceHero:hero};
        hero._parent = _root.gameworld; hero.mp = 0; hero.mp满血值 = 0; hero.hp满血值 = 100;
        hero.状态 = "空手站立"; hero.宠物属性 = {冲腿龙息:true};
        hero.状态改变 = function(state:String):Void { this.状态 = state; };
        org.flashNight.arki.unit.Action.Input.EnemyActionRuntime.installLee(hero);
        var nativeWire:String = PlayerHudService.testOnlyWire(hero);
        var nativePacket:Object = new LiteJSON().parse(Base64.decode(nativeWire));
        check(nativePacket.groups.vitals.hp[1] == 100 && nativePacket.groups.vitals.mp[1] == 0,
            "native ability HUD preserves real HP and absent MP");
        check(nativePacket.groups.loadout.skills[0].skillKey == "小跳"
            && nativePacket.groups.loadout.skills[1].skillKey == "寸拳"
            && nativePacket.groups.loadout.skills[3].skillKey == "强力冲腿"
            && nativePacket.groups.loadout.skills[3].equipped,
            "actual HUD wire projects the native fixed skill bar and promotion");
        check(nativePacket.groups.cooldowns.length == 18 && nativePacket.groups.cooldowns[0][0] === 1
            && nativePacket.groups.resources.skills[0].state == "ready",
            "fixed-slot management lock does not report a usable native ability as unavailable");
        trace("[LEE_NATIVE_HUD_WIRE] " + nativeWire);
        org.flashNight.arki.unit.Action.Input.EnemyActionRuntime.releaseUnit(hero,"fixture");
        _root.gameworld = oldWorld; hero.mp = 100; delete hero._parent;
        SkillResourceService.notify(hero,"skill",1,"mp");
        _root.暂停=true;
        projected=SkillResourceService.snapshot(hero,{skills:[],drugs:[],bank:0});
        check(projected.feedback == null && hero.__skillResourceNotice == undefined,
            "pause retires even an undelivered denial rather than hiding it temporarily");
        _root.暂停=false;
        check(SkillResourceService.snapshot(hero,{skills:[],drugs:[],bank:0}).feedback == null,
            "quick resume cannot revive a coalesced pre-pause denial");
        SkillResourceService.notify(hero,"switch",0,"empty");
        trace("[PLAYER_HUD_HINTS_WIRE] " + PlayerHudService.testOnlyWire(hero));
        _root.物品栏=oldItems;ItemUtil.itemDataDict=oldData;_root.控制目标=oldHero;_root.暂停=oldPaused;
        _root.当前玩家总数=oldCount;_root.播放音效=oldSound;_root.主动战技函数=oldWeapon;
        ManualCooldownService.resetForTests();DrugInputService.resetSession();
    }
    private static function testResourceFacts():Void {
        var oldClock:Object = _root.帧计时器;
        _root.帧计时器 = {帧率:30};
        var unit:Object = {hp:130, hp满血值:100, mp:150, mp满血值:100, 韧性上限:100,
            impactStaggerBoundary:25, remainingImpactForce:0, nonlinearMappingResilience:1,
            浮空:true, 刚体:true, man:{}, 攻击模式:"空手", 主动战技:{}};
        var adaptive:AdaptiveShield = new AdaptiveShield(100, 40, 2, 60, "HUD", "rechargeable");
        adaptive.consumeCapacity(25);
        unit.shield = adaptive;
        var dto:Object = PlayerHudService.testOnlyReadVitals(unit);
        check(dto.shieldDetail == undefined && dto.poiseVisual == undefined, "new visual facts remain absent for old receivers");
        PlayerHudService.testOnlyConfigure({poiseDetails:true, poiseVisuals:true, shieldDetails:true});
        dto = PlayerHudService.testOnlyReadVitals(unit);
        check(dto.poiseVisual.airborne && dto.poiseVisual.rigid && !dto.poiseVisual.down && dto.poiseDetail.phase == "air", "independent flags retain simultaneous airborne and rigid states");
        check(dto.shieldDetail.strength == 40 && dto.shieldDetail.recovery.state == "waiting" && dto.shieldDetail.recovery.remainingMs == 2000, "delay projects remaining game time");
        adaptive.update(15);
        var delay:Number = adaptive.getDelayTimer();
        var capacity:Number = adaptive.getCapacity();
        dto = PlayerHudService.testOnlyReadVitals(unit);
        check(dto.shieldDetail.recovery.progress == 0.25 && dto.shieldDetail.recovery.remainingMs == 1500, "waiting fill uses elapsed authoritative delay");
        check(adaptive.getDelayTimer() == delay && adaptive.getCapacity() == capacity && adaptive.isFlattenedMode(), "HUD read neither advances recovery nor materializes a flat layer");
        var external:Object = {shield:adaptive, state:"health"};
        external.ownsHudShield = function(value:Object):Boolean { return value === this.shield; };
        external.getHudRecoveryState = function():Object { return {state:this.state, progress:0, remainingMs:0, totalMs:0}; };
        unit.__titaniumType61 = external;
        check(PlayerHudService.testOnlyReadVitals(unit).shieldDetail.recovery.state == "health", "equipment recovery prerequisites override layer rate and delay");
        external.state = "mp";
        check(PlayerHudService.testOnlyReadVitals(unit).shieldDetail.recovery.state == "mp", "insufficient energy is not a fabricated timer");
        delete unit.__titaniumType61;
        var stack:org.flashNight.arki.component.Shield.ShieldStack = new org.flashNight.arki.component.Shield.ShieldStack();
        var first:org.flashNight.arki.component.Shield.Shield = org.flashNight.arki.component.Shield.Shield.createRechargeable(100,40,1,30,"first");
        var second:org.flashNight.arki.component.Shield.Shield = org.flashNight.arki.component.Shield.Shield.createRechargeable(100,80,1,120,"second");
        first.consumeCapacity(20); second.consumeCapacity(20); stack.addShield(first); stack.addShield(second);
        unit.shield = stack;
        dto = PlayerHudService.testOnlyReadVitals(unit).shieldDetail;
        check(dto.strength == stack.getStrength() && dto.recovery.remainingMs == 1000, "multi-layer summary uses gameplay strength and next eligible recovery");
        external.shield = second; external.state = "unavailable"; unit.__titaniumType61 = external;
        check(PlayerHudService.testOnlyReadVitals(unit).shieldDetail.recovery.state == "unavailable", "an unknown layer cannot certify the next aggregate recovery time");
        delete unit.__titaniumType61;
        first.update(30);
        check(PlayerHudService.testOnlyReadVitals(unit).shieldDetail.recovery.state == "charging", "one recovering layer takes precedence over another waiting layer");
        unit.shield = org.flashNight.arki.component.Shield.Shield.createResistant(100,99999999,-1,"large");
        dto = PlayerHudService.testOnlyReadVitals(unit).shieldDetail;
        check(dto.strengthKind == "finite" && dto.strength == 99999999 && dto.resistsBypass, "large finite strength is not infinity and resistance is independent");
        trace("[PLAYER_HUD_RESOURCE_WIRE] " + PlayerHudService.testOnlyWire(unit));
        unit.shield.setStrength(Number.POSITIVE_INFINITY);
        dto = PlayerHudService.testOnlyReadVitals(unit).shieldDetail;
        check(dto.strengthKind == "unlimited" && dto.strength == 0, "infinite strength uses an explicit JSON-safe representation");
        unit.shield.consumeCapacity(25);
        check(PlayerHudService.testOnlyReadVitals(unit).shieldDetail.recovery.state == "manual", "non-recharging shield is not given a countdown");
        var server:Object = _root.server; _root.server = {isSocketConnected:false};
        PlayerHudService.tick(); _root.server = server;
        dto = PlayerHudService.testOnlyReadVitals(unit);
        check(dto.shieldDetail == undefined && dto.poiseVisual == undefined, "disconnect drops both new capabilities");
        _root.帧计时器 = oldClock;
    }

    private static function testPoiseProjection():Void {
        var unit:Object = {hp:100, hp满血值:100, mp:50, mp满血值:100, 防御力:300,
            韧性系数:1, 躲闪率:1, remainingImpactForce:0, man:{}, 攻击模式:"空手", 主动战技:{}};
        ImpactHandler.refreshImpactDerived(unit);
        var view:Object = PlayerHudService.testOnlyPoise(unit);
        check(Math.abs(view.threshold - 0.2928932188) < 0.000001 && view.phase == "buffer", "stagger marker uses the nonlinear mapping, not fixed 50 percent");
        unit.remainingImpactForce = unit.impactStaggerBoundary;
        ImpactHandler.refreshImpactDerived(unit);
        check(PlayerHudService.testOnlyPoise(unit).phase == "buffer", "exact boundary retains the gameplay strict-greater comparison");
        unit.remainingImpactForce += 0.001;
        ImpactHandler.refreshImpactDerived(unit);
        check(PlayerHudService.testOnlyPoise(unit).phase == "stagger", "just past the real boundary is the stagger band despite rounded percent");
        unit.躲闪率 = 2; ImpactHandler.refreshImpactDerived(unit);
        check(PlayerHudService.testOnlyPoise(unit).threshold == 0.5, "attribute changes move the marker to 50 percent for this actor");
        unit.躲闪率 = 4; ImpactHandler.refreshImpactDerived(unit);
        check(Math.abs(PlayerHudService.testOnlyPoise(unit).threshold - 0.6464466094) < 0.000001, "another attribute value moves the marker again");
        unit.躲闪率 = 0.25; ImpactHandler.refreshImpactDerived(unit);
        view = PlayerHudService.testOnlyPoise(unit);
        check(!view.hasStaggerBand && view.threshold == 0, "boundary beyond knockdown capacity has no reachable stagger band");
        unit.remainingImpactForce = unit.韧性上限 + 1;
        check(PlayerHudService.testOnlyPoise(unit).phase == "break", "knockdown boundary has priority over stagger boundary");
        unit.刚体 = true;
        check(PlayerHudService.testOnlyPoise(unit).phase == "rigid", "rigid actor does not receive a misleading ordinary risk caption");
        unit.刚体 = false; unit.man.刚体标签 = true;
        check(PlayerHudService.testOnlyPoise(unit).phase == "rigid", "animation rigid tag is projected too");
        unit.浮空 = true;
        check(PlayerHudService.testOnlyPoise(unit).phase == "air", "airborne state leaves the ordinary ground bar");
        unit.浮空 = false; unit.倒地 = true;
        check(PlayerHudService.testOnlyPoise(unit).phase == "down", "down state leaves the ordinary ground bar");
        unit.倒地 = false; unit.man.刚体标签 = false; unit.remainingImpactForce = 60; unit.躲闪率 = 2;
        ImpactHandler.refreshImpactDerived(unit);
        var before:Number = unit.remainingImpactForce;
        check(PlayerHudService.testOnlyReadVitals(unit).poiseDetail == undefined, "old candidate field set is unchanged before opt-in");
        PlayerHudService.testOnlyConfigure({poiseDetails:true});
        view = PlayerHudService.testOnlyReadVitals(unit).poiseDetail;
        check(view.phase == "stagger" && unit.remainingImpactForce == before, "opt-in is a read-only atomic vitals projection");
        trace("[PLAYER_HUD_POISE_WIRE] " + PlayerHudService.testOnlyWire(unit));
        var server:Object = _root.server; _root.server = {isSocketConnected:false};
        PlayerHudService.tick(); _root.server = server;
        check(PlayerHudService.testOnlyReadVitals(unit).poiseDetail == undefined, "disconnect clears the prior receiver capability");
        unit.韧性上限 = 0;
        check(PlayerHudService.testOnlyPoise(unit).phase == "unavailable", "uninitialized capacity cannot be labelled safe");
    }
    private static function testVitalsAndWire():Void {
        var name = _root.角色名;
        _root.角色名 = "中文|冒号:引号\"换行\n" + String.fromCharCode(55357, 56832);
        var shield:AdaptiveShield = new AdaptiveShield(400, 100, 1, 10, "测试盾", "test");
        shield.consumeCapacity(400);
        var unit:Object = {hp:1400, hp满血值:1000, mp:700, mp满血值:600,
            nonlinearMappingResilience:0.25, shield:shield, 攻击模式:"空手", 主动战技:{}};
        var v:Object = PlayerHudService.testOnlyReadVitals(unit);
        check(v.hp[0] == 1400 && v.hp[1] == 1000, "raw overflow is not clamped");
        check(v.mp[0] == 700 && v.mp[1] == 600, "raw MP overflow remains available");
        check(v.shieldReady && v.shieldPresent && v.shield[0] == 0 && v.shield[1] == 400, "depleted rechargeable shield remains present");
        check(v.poise == 0.25, "existing nonlinear poise projection is authoritative");
        unit.shield = new AdaptiveShield();
        v = PlayerHudService.testOnlyReadVitals(unit);
        check(v.shieldReady && !v.shieldPresent, "dormant shell is not an equipped shield");
        unit.shield = null;
        v = PlayerHudService.testOnlyReadVitals(unit);
        check(!v.shieldReady && !v.shieldPresent, "not-ready shield differs from absent shield");
        unit.hp = -5;
        v = PlayerHudService.testOnlyReadVitals(unit);
        check(v.hp[0] == -5, "negative finite HP is preserved");
        check(v.level == 0 && v.sp == 0 && v.experience[0] == 0, "missing optional scalars are finite zero on the actual AVM1 wire");
        var wire:String = PlayerHudService.testOnlyWire(unit);
        var json:String = Base64.decode(wire);
        check(json.indexOf("\\n") >= 0 && json.indexOf("\\\"") >= 0, "free text is JSON escaped before base64");
        check(Base64.encode(json) == wire, "UTF8 and surrogate pair round-trip");
        trace("[PLAYER_HUD_WIRE] " + wire);
        _root.角色名 = name;
    }
    private static function testProjectionComparison():Void {
        var previous:Object = {name:"A|B:\"中文", numbers:[1, 0], slot:{key:"技能", empty:""}};
        var current:Object = {slot:{empty:"", key:"技能"}, numbers:[1, 0], name:"A|B:\"中文"};
        check(PlayerHudService.testOnlySameProjection(previous, current), "unchanged detached DTO ignores property insertion order");
        current.numbers[0] = "1";
        check(!PlayerHudService.testOnlySameProjection(previous, current), "numeric and display string changes remain distinct");
        current.numbers[0] = 1; current.numbers.push(0);
        check(!PlayerHudService.testOnlySameProjection(previous, current), "array membership changes publish");
        current.numbers.pop(); delete current.slot.empty;
        check(!PlayerHudService.testOnlySameProjection(previous, current), "removed display fields publish");
        current.slot.empty = ""; current.name = "A|B:\"中文变更";
        check(!PlayerHudService.testOnlySameProjection(previous, current), "escaped free text changes publish");
        check(!PlayerHudService.testOnlySameProjection([], {}), "empty arrays and objects remain distinct");
    }
    private static function timerBuff(id:String, totalTime:Number, remaining:Number):Object {
        var timer:Object = {totalTime:totalTime, remaining:remaining};
        timer.getTotal = function():Number { return this.totalTime; };
        timer.getRemaining = function():Number { return this.remaining; };
        var buff:Object = {__regId:id, timer:timer};
        buff.getPrimaryTimer = function():Object { return this.timer; };
        return buff;
    }
    private static function manager(rows:Array):Object {
        var dispatcher:Object = {subs:0, unsubs:0};
        dispatcher.isDestroyed = function():Boolean { return false; };
        dispatcher.subscribe = function():Void { this.subs++; };
        dispatcher.unsubscribe = function():Void { this.unsubs++; };
        var value:Object = {rows:rows, eventDispatcher:dispatcher};
        value.getAllMetaBuffs = function():Array { return this.rows; };
        return value;
    }
    private static function testBuffOwnership():Void {
        var a:Object = timerBuff("a", 100, 40);
        var b:Object = timerBuff("b", 200, 50);
        var first:Object = manager([a]);
        var projection:PlayerHudBuffProjection = new PlayerHudBuffProjection();
        projection.initialize(first);
        check(projection.snapshot().length == 1 && first.eventDispatcher.subs == 2, "initial Buff enumeration and exact subscriptions");
        projection.initialize(first);
        check(first.eventDispatcher.subs == 2, "same manager does not subscribe twice");
        projection.addIcon("b", b); projection.addIcon("b", b);
        var rows:Array = projection.snapshot();
        check(rows.length == 2 && rows[0].remaining == 40 && rows[1].remaining == 50, "stable order and duplicate add guard");
        projection.removeIcon("a");
        check(projection.snapshot().length == 1, "remove updates projected order");
        var replacement:Object = manager([a]);
        projection.initialize(replacement);
        check(first.eventDispatcher.unsubs == 2 && replacement.eventDispatcher.subs == 2, "manager replacement unsubscribes old ownership");
        check(projection.snapshot()[0].id != rows[0].id, "manager generation fences recycled Buff identifiers");
        projection.deinitialize();
        check(projection.snapshot().length == 0 && replacement.eventDispatcher.unsubs == 2, "teardown clears renderer without destroying Buffs");
    }
    private static function testDrugUnequip():Void {
        ManualCooldownService.resetForTests();
        ManualCooldownService.setSchedulerForTests(function(callback:Function):Void {});
        var save:Object = {dirtyMark:false};
        var item:Object = {name:"普通hp药剂", value:3};
        var source:Object = {items:[item,null,null,null,null,null,null,null], moves:0, save:save};
        source.getItem = function(slot:String):Object { return this.items[Number(slot)]; };
        source.move = function(bag:Object, slot:String, target:Number):Boolean {
            this.sawDirty = this.save.dirtyMark; this.moves++;
            bag.items[target] = this.items[Number(slot)]; this.items[Number(slot)] = null; return true;
        };
        var bag:Object = {vacancy:-1, items:[{name:"普通hp药剂",value:99},null]};
        bag.getFirstVacancy = function():Number { return this.vacancy; };
        var root:Object = {存档系统:save, 物品栏:{药剂栏:source, 背包:bag}, _saveExt:{}};
        _root.存档系统 = save;
        root.getItemData = function(key:String):Object { return {use:"药剂"}; };
        check(DrugHudMutationService.unequip(root,0,item,3,true).error == "locked" && source.moves == 0, "locked icon does not write");
        check(DrugHudMutationService.unequip(root,0,{name:item.name,value:3},3,false).error == "stale_state", "same-name replacement is not the captured item");
        check(DrugHudMutationService.unequip(root,0,item,2,false).error == "stale_state", "changed count rejects delayed click");
        check(DrugHudMutationService.unequip(root,0,item,3,false).error == "bag_full" && !save.dirtyMark, "full bag stays rejected even when a same-name stack exists");
        bag.vacancy = 1;
        ManualCooldownService.start(ManualCooldownService.drugKey(0),1000);
        check(DrugHudMutationService.unequip(root,0,item,3,false).error == "cooldown", "shared lane cooldown protects unequip");
        ManualCooldownService.reset(ManualCooldownService.drugKey(0));
        var rejectingSave:Object = {};
        rejectingSave.addProperty("dirtyMark", function():Boolean { return false; }, function(value):Void {});
        root.存档系统 = rejectingSave;
        _root.存档系统 = rejectingSave;
        check(DrugHudMutationService.unequip(root,0,item,3,false).error == "not_ready" && source.moves == 0,
            "unacknowledged dirty mark rejects before moving an item");
        root.存档系统 = save;
        _root.存档系统 = save;
        var result:Object = DrugHudMutationService.unequip(root,0,item,3,false);
        check(result.success && source.moves == 1 && source.sawDirty, "dirty is set before the sole collection write");
        check(bag.items[1] === item && bag.items[0].value == 99, "first vacancy policy does not merge stacks");
        check(root._saveExt.drugLoadout.version == 3 && root._saveExt.drugLoadout.slots[0].itemKey == "", "manual unequip clears old affinity");
    }
    private static function testAmmoOwnershipAndEncoding():Void {
        var world:MovieClip = _root.createEmptyMovieClip("gameworld", _root.getNextHighestDepth());
        var unit:MovieClip = world.createEmptyMovieClip("player", 1);
        unit.攻击模式 = "双枪"; unit.手枪 = {}; unit.手枪2 = {};
        unit.主动战技 = {};
        PlayerHudService.testOnlyAmmo(unit, 0, 17);
        PlayerHudService.testOnlyAmmo(unit, 1, 4);
        PlayerHudService.testOnlyAmmo(unit, 2, 8);
        PlayerHudService.testOnlyAmmo(unit, 3, "无限");
        check(PlayerHudService.testOnlyRawAmmo(0) === 17, "legacy numeric ammo readback remains numeric");
        var combat:Object = PlayerHudService.testOnlyCombat(unit);
        check(combat.ammo[0] === "17" && combat.ammo[3] === "无限", "wire converts detached display values only");
        unit.手枪2 = {};
        combat = PlayerHudService.testOnlyCombat(unit);
        check(combat.ammo[0] == "17" && combat.ammo[2] == "" && combat.ammo[3] == "", "secondary replacement clears only its pair");
        PlayerHudService.testOnlyAmmo(unit, 2, 3);
        combat = PlayerHudService.testOnlyCombat(unit);
        unit.攻击模式 = "unknown";
        var retained:Object = PlayerHudService.testOnlyCombat(unit);
        check(retained === combat && retained.ammo[2] == "3", "unknown mode retains the same actor's whole prior view");
        unit.攻击模式 = "长枪"; unit.长枪 = {};
        check(PlayerHudService.testOnlyCombat(unit).ammo[0] == "", "mode switch does not borrow a previous weapon's ammo");
        unit.长枪副武器配置 = {}; unit.长枪副武器状态 = {capacity:18};
        var control:Object = {isSubweaponControl:true};
        unit.主动战技.长枪 = control;
        combat = PlayerHudService.testOnlyCombat(unit);
        check(combat.mode == "长枪副武器" && !combat.weapon.visible,"idle composite mode displays subweapon ammo");
        PlayerHudService.testOnlyAmmo(unit,2,6);
        unit.主动战技.长枪 = {名字:"打桩过载",消耗mp:120,冷却时间:10000};
        combat = PlayerHudService.testOnlyCombat(unit);
        check(combat.mode == "长枪" && combat.weapon.visible && combat.weapon.name == "打桩过载",
            "charged composite mode exposes the ordinary weapon skill on the existing HUD layout");
        check(combat.ammo[2] == "6","changing special-slot role preserves the same fuel owner");
        unit.主动战技.长枪 = control;
        check(PlayerHudService.testOnlyCombat(unit).mode == "长枪副武器","spent or vented charge returns to subweapon layout");
        unit.长枪副武器配置 = null; unit.长枪副武器状态 = null; unit.主动战技.长枪 = null;
        PlayerHudService.testOnlyAmmo(unit, 0, 44);
        unit.长枪 = {};
        check(PlayerHudService.testOnlyCombat(unit).ammo[0] == "", "same-mode primary replacement clears old ammo");
        unit.removeMovieClip(); unit = world.createEmptyMovieClip("player", 1); unit.攻击模式 = "unknown";
        check(PlayerHudService.testOnlyCombat(unit).mode == "", "new actor cannot inherit another actor's unknown-mode fallback");
        var oldKey = _root.武器技能键; var oldShow = _root.keyshow;
        var oldInventory = _root.物品栏; var oldControl = _root.控制目标;
        _root.武器技能键 = 70; _root.keyshow = function(code:Number):String { return "key-" + code; };
        unit.攻击模式 = "空手";
        check(PlayerHudService.testOnlyCombat(unit).weapon.key == "key-70", "weapon label uses the same live key as behavior");
        var equipSlot:Object = {grenadeCount:5, getValue:function(slot:String) { return slot == "手雷" ? this.grenadeCount : undefined; }};
        _root.物品栏 = {装备栏:equipSlot}; _root.控制目标 = "player";
        unit.攻击模式 = "手雷"; unit.手雷 = "手雷67式";
        check(PlayerHudService.testOnlyCombat(unit).ammo[1] == "5", "entering grenade mode populates grenade count from equipment slot");
        PlayerHudService.clear();
        check(PlayerHudService.testOnlyCombat(unit).ammo[1] == "5", "scene clear during shared-scene transition restores grenade count on next HUD read");
        equipSlot.grenadeCount = 8;
        var service:Object = org.flashNight.arki.hud.PlayerHudService;
        service.compat.刷新攻击模式("手雷");
        check(PlayerHudService.testOnlyCombat(unit).ammo[1] == "8", "refreshing grenade attack mode updates stacked grenade count");
        _root.武器技能键 = oldKey; _root.keyshow = oldShow;
        _root.物品栏 = oldInventory; _root.控制目标 = oldControl;
        world.removeMovieClip();
        var replacement:String = String.fromCharCode(65533);
        check(Base64.decode(Base64.encodeDisplay("A" + String.fromCharCode(55357) + "B")) == "A" + replacement + "B", "broken high surrogate cannot consume following text");
        check(Base64.decode(Base64.encodeDisplay(String.fromCharCode(56832))) == replacement, "isolated low surrogate becomes a display replacement");
        check(Base64.decode(Base64.encodeDisplay(String.fromCharCode(55357))) == replacement, "trailing high surrogate is valid UTF8 on wire");
        check(Base64.encodeDisplay(String.fromCharCode(55357,56832)) == "8J+YgA==", "valid astral character keeps its UTF8 known answer");
        check(Base64.encodeDisplay("中文") == Base64.encode("中文"), "valid existing Base64 output remains byte-identical");
        var strictThrows:Boolean = false;
        try { Base64.encode(String.fromCharCode(55357) + "B"); } catch (error) { strictThrows = true; }
        check(strictThrows, "strict Base64 callers keep their original rejection contract");
    }
    private static function testMixedWire():Void {
        var service:Object = org.flashNight.arki.hud.PlayerHudService;
        var priorHot:Boolean = service.unitHotEnabled, priorSeq:Number = service.sequence;
        var priorEpoch:Number = service.epoch, priorCache:Object = service.wireGroups;
        service.unitHotEnabled = true;
        service.sequence = 11;
        service.epoch = 5;
        service.wireGroups = {};
        var old:Array = [{id:4, name:"guard", role:"boss", hp:[100,100]}];
        var next:Array = [{id:4, name:"guard", role:"boss", hp:[90,100]}];
        var packet:Object = {v:1, epoch:5, seq:11, full:false, visible:true,
            groups:{focusTarget:next, cooldowns:[1]}};
        var segments:Array = service.encodeFrame(packet, 2, old, null).split("|pi:");
        var codec:LiteJSON = new LiteJSON();
        var head:Object = codec.parse(Base64.decode(segments[0].substr(3)));
        check(segments.length == 2 && segments[1] == "~1,5,12;f,0,4,90,100,0" && service.sequence == 12,
            "mixed numeric change emits adjacent hot sequence");
        check(head.seq == 11 && head.groups.cooldowns[0] == 1 && !head.groups.hasOwnProperty("focusTarget"),
            "JSON head retains the non-unit change alone");
        next[0].name = "new guard";
        packet.seq = ++service.sequence;
        packet.groups.focusTarget = next;
        var cold:String = service.encodeFrame(packet, 2, old, null);
        head = codec.parse(Base64.decode(cold.substr(3)));
        check(cold.indexOf("|") < 0 && head.seq == 13 && service.sequence == 13
            && head.groups.focusTarget[0].name == "new guard" && head.groups.cooldowns[0] == 1,
            "cold change keeps the complete mixed frame at one sequence");
        service.epoch = priorEpoch;
        service.sequence = priorSeq;
        service.unitHotEnabled = priorHot;
        service.wireGroups = priorCache;
    }
    private static function testFrameEndCapture():Void {
        var priorServer = _root.server;
        var world:MovieClip = _root.createEmptyMovieClip("gameworld", _root.getNextHighestDepth());
        var sink:Object = {isSocketConnected:true, rows:[]};
        sink.sendSocketMessage = function(value:String):Void { this.rows.push(value); };
        _root.server = sink;
        FrameBroadcaster.setPlayerHudCapture(function():Void {
            FrameBroadcaster.setPlayerHudPayload("pi:frame-end");
        });
        FrameBroadcaster.setPlayerHudPayload("pi:early");
        FrameBroadcaster.send();
        check(sink.rows.length == 1 && sink.rows[0].indexOf("pi:frame-end") >= 0 && sink.rows[0].indexOf("pi:early") < 0,
            "frame-end capture replaces an earlier sample before the single frame send");
        check(!FrameBroadcaster.hasPlayerHudPending(), "frame consumes its bounded projection slot");
        sink.isSocketConnected = false;
        FrameBroadcaster.send();
        check(sink.rows.length == 1, "disconnected frame does not capture or send");
        FrameBroadcaster.setPlayerHudCapture(null);
        FrameBroadcaster.setPlayerHudPayload("pi:old-world");
        FrameBroadcaster.reset();
        check(!FrameBroadcaster.hasPlayerHudPending(), "scene reset drops the previous frame's projection");
        _root.server = priorServer; world.removeMovieClip();
    }
    private static function testRealMovieClipGeneration():Void {
        if (typeof _root.gameworld == "movieclip") { check(false, "test requires isolated TestLoader without player world"); return; }
        var world:MovieClip = _root.createEmptyMovieClip("gameworld", _root.getNextHighestDepth());
        var unit:MovieClip = world.createEmptyMovieClip("player", 1);
        var first:Number = PlayerHudService.testOnlyContext(unit);
        var oldReference:MovieClip = unit;
        unit.removeMovieClip();
        var replacement:MovieClip = world.createEmptyMovieClip("player", 1);
        var second:Number = PlayerHudService.testOnlyContext(replacement);
        check(second > first, "same-path actor replacement starts a new epoch");
        check(oldReference === replacement, "real AVM1 reference alias is exercised");
        world.removeMovieClip();
        world = _root.createEmptyMovieClip("gameworld", _root.getNextHighestDepth());
        replacement = world.createEmptyMovieClip("player", 1);
        check(PlayerHudService.testOnlyContext(replacement) > second, "same-path world replacement starts a new epoch");
        world.removeMovieClip();
    }
}
