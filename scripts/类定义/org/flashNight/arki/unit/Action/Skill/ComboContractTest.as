import org.flashNight.arki.component.Buff.*;

/**
 * #396 focused native logic suite. Runs production Combo/BuffManager classes.
 * This suite is not the things0 timeline/attachMovie first-frame acceptance;
 * those remain separately required in the native handoff matrix.
 */
class org.flashNight.arki.unit.Action.Skill.ComboContractTest {
    public static var passedCount:Number = 0;
    public static var failedCount:Number = 0;

    private static function check(condition:Boolean, message:String):Void {
        if (condition) passedCount++;
        else {
            failedCount++;
            trace("[TEST_FAIL] ComboContractTest " + message);
        }
    }

    private static function near(actual:Number, expected:Number, message:String):Void {
        check(Math.abs(actual - expected) < 0.000001, message + " actual=" + actual + " expected=" + expected);
    }

    private static function createUnit():Object {
        var unit:Object = {刀属性:{power:100}, 空手攻击力:137, 内力:239};
        unit.buffManager = new BuffManager(unit);
        return unit;
    }

    /** Full history backwards scan is independent of the production recurrence. */
    private static function suffix(history:Array):Number {
        var seen:Object = {};
        var length:Number = 0;
        for (var i:Number = history.length - 1; i >= 0; i--) {
            var key:String = "skill_" + history[i];
            if (seen[key] === true) break;
            seen[key] = true;
            length++;
        }
        return Math.min(5, length);
    }

    private static function sequence(api:Object, text:String):Void {
        var unit:Object = createUnit();
        var history:Array = [];
        var count:Number = 0;
        for (var i:Number = 0; i < text.length; i++) {
            var skill:String = text.charAt(i);
            history.push(skill);
            var unique:Number = suffix(history);
            count = Math.min(20, count == 0 ? 1 : count + unique - 1);
            api.record(unit, skill);
            var current:Object = api.getCurrent(unit);
            check(current != null && current.count == count, text + " stack " + i);
            check(current["streak"] == unique, text + " suffix " + i);
            check(current.getPrimaryTimer().getRemaining() == 600, text + " timer " + i);
        }
        unit.buffManager.destroy();
    }

    private static function rules(api:Object):Void {
        var samples:Array = ["A", "AAAA", "ABABABABABABABABABAB", "ABCABCABCAB", "ABCDABCDA", "ABCDEABC", "ABCBD", "ABAC", "ABCCD"];
        for (var i:Number = 0; i < samples.length; i++) sequence(api, samples[i]);

        var unit:Object = createUnit();
        api.record(unit, "A");
        var first:Object = api.getCurrent(unit);
        unit.buffManager.update(17);
        api.record(unit, "A");
        check(api.getCurrent(unit) === first, "same skill reuses Meta identity");
        check(first.count == 1 && first["streak"] == 1, "same skill no stack and suffix one");
        check(first.getPrimaryTimer().getRemaining() == 600, "same skill refreshes 600 frames");
        for (i = 0; i < 30; i++) api.record(unit, i % 2 == 0 ? "B" : "A");
        var full:Object = api.getCurrent(unit);
        api.record(unit, "C");
        check(api.getCurrent(unit) === full && full.count == 20, "full novel skill reuses Meta");
        unit.buffManager.update(600);
        api.record(unit, "D");
        check(api.getCurrent(unit) !== full && api.getCurrent(unit).count == 1, "expired pending state starts first stack");
        api.clear(unit);
        api.record(unit, "E");
        check(api.getCurrent(unit).count == 1, "clear then immediate first stack");
        unit.buffManager.destroy();
    }

    private static function detonation(api:Object, blade:Boolean):Void {
        var levels:Array = [0, 1, 20];
        for (var j:Number = 0; j < levels.length; j++) {
            var count:Number = levels[j];
            var unit:Object = createUnit();
            for (var i:Number = 0; i < count; i++) api.record(unit, i % 2 == 0 ? "A" : "B");
            var initial:Object = api.getCurrent(unit);
            if (blade) near(api.virtualPowerMultiplier(unit), 1 + count * 0.02, "virtual knife reads normal authoritative Pod");
            var burst:Object = api.beginDetonation(unit);
            if (blade) near(api.virtualPowerMultiplier(unit), 1 + count * 0.04, "virtual knife reads burst authoritative Pod");
            if (count == 0) {
                check(burst == null, "zero stack does not manufacture burst");
            } else {
                check(burst === initial, "burst owns original exact instance");
                check(burst.getPrimaryTimer() == null, "burst hides normal countdown");
                if (blade) near(unit.刀属性.power, 100 * (1 + count * 0.04), "blade burst contribution");
                else {
                    near(burst.getSkillMultiplier(), 1 + count * 0.01, "fist own skill multiplier");
                    check(unit.空手攻击力 == 137 && unit.内力 == 239, "fist global attributes unchanged");
                }
                unit.buffManager.update(701);
                check(api.getCurrent(unit) === burst, "legal burst has no 700-frame expiry");
                api.record(unit, "X");
                check(api.getCurrent(unit).count == count, "active burst excludes stacking");
                check(api.rollbackDetonation(unit, burst), "failed attach rollback");
                check(api.getCurrent(unit) === initial && initial.getPrimaryTimer().getRemaining() == 600, "rollback identity and remaining time");
                if (blade) near(unit.刀属性.power, 100 * (1 + count * 0.02), "rollback normal contribution");
                if (blade) near(api.virtualPowerMultiplier(unit), 1 + count * 0.02, "virtual knife follows rollback");
                burst = api.beginDetonation(unit);
                check(api.finish(unit, burst), "exact instance finish");
                if (blade) near(api.virtualPowerMultiplier(unit), 1, "virtual knife neutral after finish");
                api.record(unit, "N");
                var next:Object = api.getCurrent(unit);
                check(next.count == 1, "new first stack immediately after finish");
                check(!api.finish(unit, burst) && api.getCurrent(unit) === next, "late finish cannot clear new instance");
            }
            unit.buffManager.destroy();
        }
    }

    private static function managerBoundaries():Void {
        var blade:Object = org.flashNight.arki.unit.Action.Skill.BladeCombo;
        var fist:Object = org.flashNight.arki.unit.Action.Skill.FistCombo;
        var unit:Object = createUnit();
        blade.record(unit, "A");
        blade.record(unit, "B");
        fist.record(unit, "X");
        unit.buffManager.update(31);
        fist.record(unit, "Y");
        check(blade.getCurrent(unit).getPrimaryTimer().getRemaining() == 569, "independent blade timer");
        check(fist.getCurrent(unit).getPrimaryTimer().getRemaining() == 600, "independent fist timer");
        unit.buffManager.addBuffImmediate(new PodBuff("刀属性.power", BuffCalculationType.MULTIPLY, 1.5), "fixture.other");
        near(unit.刀属性.power, 154, "multiply bucket aggregation retained");
        var current:Object = blade.getCurrent(unit);
        unit.buffManager.removeBuff("skill.weapon.bladeCombo");
        check(unit.buffManager.getBuffById("skill.weapon.bladeCombo") === current, "pending lookup remains old until commit");
        check(unit.buffManager.removeBuffIfCurrent("skill.weapon.bladeCombo", current), "exact immediate removal drains pending");
        blade.record(unit, "N");
        check(blade.getCurrent(unit).count == 1, "pending removal cannot swallow new first stack");
        unit.buffManager.destroy();
    }

    /** Child-Pod remove callbacks run before the parent Meta is unlinked. */
    private static function removalReentry():Void {
        var blade:Object = org.flashNight.arki.unit.Action.Skill.BladeCombo;
        var unit:Object = createUnit();
        blade.record(unit, "A");
        var burst:Object = blade.beginDetonation(unit);
        var observation:Object = {called:false, allowed:true};
        unit.buffManager.eventDispatcher.subscribe("remove", function(id:String):Void {
            if (!observation.called && id != "skill.weapon.bladeCombo") {
                observation.called = true;
                observation.allowed = unit.buffManager.canCommitImmediately();
                blade.record(unit, "denied");
            }
        }, unit.buffManager);
        blade.finish(unit, burst);
        check(observation.called && !observation.allowed, "child-Pod removal is a commit barrier");
        check(blade.getCurrent(unit) == null, "no orphan Meta during removal callback");
        near(unit.刀属性.power, 100, "finished value is fully restored");
        blade.record(unit, "N");
        check(blade.getCurrent(unit).count == 1, "normal next action commits after removal");
        unit.buffManager.destroy();
    }

    /** Native AS2 execution of the same real routing adapter used by production. */
    private static function executionTransactions():Void {
        var execution:Object = org.flashNight.arki.unit.Action.Skill.ComboExecution;
        var blade:Object = org.flashNight.arki.unit.Action.Skill.BladeCombo;
        var runtime:Object = org.flashNight.arki.unit.UnitComponent.Routing.RoutingRuntime;
        var attach:Object = org.flashNight.arki.unit.UnitComponent.Routing.ContainerAttachAction;
        var savedControl = _root.控制目标;
        var savedFns:Object = _root.技能函数;
        _root.控制目标 = "comboLogicFixture";
        var missing:Boolean = false;
        var preload:Number = 0;
        var behavior:Function = function(name:String):Void {
            if (execution.routeStarted(this, name)) attach.attach(this, "skill", name, {});
        };
        _root.技能函数 = {释放行为:{默认:behavior}};
        runtime.setAttachMovieAdapterForTest({attachMovie:function(parent, linkage:String, name:String, depth:Number, init:Object):Object {
            if (missing) return undefined;
            var man:Object = {_parent:parent};
            for (var key:String in init) man[key] = init[key];
            parent.man = man;
            preload++;
            check(man.__comboExecution === parent.__comboExecution && !man.__comboExecution.attached,
                "adapter receives execution identity before afterAttach");
            near(parent.刀属性.power, 104, "adapter observes burst before first native producer");
            return man;
        }});
        try {
            var unit:Object = createUnit();
            unit._name = "comboLogicFixture";unit.兵种 = "主角-男";unit.mp = 100;
            blade.record(unit, "A");
            check(execution.release(unit, "龙斩", 1, 10, 65, behavior, false), "actual adapter release succeeds");
            check(preload == 1 && unit.mp == 90, "successful release attaches and debits once");
            var oldToken:Object = unit.__comboExecution;
            execution.finishCurrent(unit);
            check(blade.getCurrent(unit) == null, "execution completion consumes exact burst");
            blade.record(unit, "N");
            var normal:Object = blade.getCurrent(unit);
            execution.finish(unit, oldToken);
            check(blade.getCurrent(unit) === normal, "old execution cannot consume next round");
            unit.buffManager.update(37);
            missing = true;
            check(!execution.release(unit, "龙斩", 1, 10, 65, behavior, false), "missing native adapter aborts");
            check(unit.mp == 90 && blade.getCurrent(unit) === normal && !normal.isDetonated(), "missing adapter restores original normal and MP");
            check(normal.getPrimaryTimer().getRemaining() == 563, "missing adapter preserves remaining time");
            var threw:Boolean = false;
            try {execution.release(unit, "龙斩", 1, 10, 65, function():Void {throw new Error("fixture");}, false);}
            catch (fault) {threw = true;}
            check(threw && unit.__comboReleasePending == null && unit.mp == 90, "throw propagates without permanent lock or cost");
            unit.buffManager.destroy();

            // setRate invokes this real manager callback while beginDetonation's
            // RHS has not yet assigned the returned instance to the token.
            unit = createUnit();unit.buffManager.destroy();
            unit._name = "comboLogicFixture";unit.兵种 = "主角-男";unit.mp = 100;
            var interrupted:Boolean = false;
            unit.buffManager = new BuffManager(unit, {onPropertyChanged:function(property:String, value:Number):Void {
                if (property == "刀属性.power" && value > 103 && !interrupted) {
                    interrupted = true;
                    execution.finishCurrent(unit);
                }
            }});
            blade.record(unit, "A");normal = blade.getCurrent(unit);unit.buffManager.update(37);
            missing = false;
            check(!execution.release(unit, "龙斩", 1, 10, 65, behavior, false), "property-callback interruption aborts preparation");
            check(interrupted && !normal.isDetonated() && unit.mp == 100, "RHS callback rolls back burst and cost");
            check(normal.getPrimaryTimer().getRemaining() == 563, "RHS callback retains normal deadline");
            near(unit.刀属性.power, 102, "RHS callback restores normal knife power");
            unit.buffManager.destroy();
        } finally {
            runtime.clearAttachMovieAdapterForTest();
            _root.控制目标 = savedControl;
            _root.技能函数 = savedFns;
        }
    }

    private static function chainCommandGuard():Void {
        var execution:Object = org.flashNight.arki.unit.Action.Skill.ComboExecution;
        var intent:Object = org.flashNight.arki.unit.UnitComponent.Routing.RoutingIntent;

        // 1. 族归一化与非受限招式始终允许重入
        check(execution.chainFamily("次元斩") == "次元斩" && execution.chainFamily("追地祀") == "次元斩",
            "dimension slash family maps both variants");
        check(execution.chainFamily("十六夜月华") == "十六夜月华" && execution.chainFamily("千山破晓钟") == "十六夜月华"
            && execution.chainFamily("双龙连斩") == "十六夜月华" && execution.chainFamily("日曜三段突") == "十六夜月华"
            && execution.chainFamily("迅捷连斩") == "十六夜月华",
            "izayoi family maps all five variants");
        check(execution.chainFamily("粉碎切割") == "粉碎切割" && execution.chainFamily("狂乱龙卷") == "粉碎切割"
            && execution.chainFamily("双旋轮切") == "粉碎切割" && execution.chainFamily("疾空旋风破") == "粉碎切割",
            "shatter slash family maps all four variants");
        check(execution.chainFamily("剑气释放") == "" && execution.chainFamily("见切") == "",
            "unrestricted commands have empty family");

        var u = {状态:"兵器攻击容器", UpdateBigSmallState:function():Void {}};
        check(execution.canEnterChainCommand(u, "次元斩") && execution.canEnterChainCommand(u, "剑气释放"),
            "fresh unit allows entering chain commands");

        // 2. 同一攻击链内消耗次元斩族后同族变体禁止重入，其他受限族仍可各切入一次
        execution.recordChainCommand(u, "次元斩", true);
        check(!execution.canEnterChainCommand(u, "次元斩") && !execution.canEnterChainCommand(u, "追地祀"),
            "dimension slash family blocks reentry within same chain");
        check(execution.canEnterChainCommand(u, "十六夜月华") && execution.canEnterChainCommand(u, "粉碎切割"),
            "other restricted families remain available within same chain");
        check(execution.canEnterChainCommand(u, "剑气释放") && execution.canEnterChainCommand(u, "贯穿突刺")
            && execution.canEnterChainCommand(u, "月光斩") && execution.canEnterChainCommand(u, "见切"),
            "unrestricted commands remain enterable");

        // 3. 非搓招入口不消耗次数
        execution.recordChainCommand(u, "十六夜月华", false);
        check(execution.canEnterChainCommand(u, "十六夜月华"), "non-command entry does not consume chain quota");

        // 4. 显式重置后全部恢复
        execution.resetChainCommands(u);
        check(execution.canEnterChainCommand(u, "次元斩") && execution.canEnterChainCommand(u, "追地祀"),
            "reset restores dimension slash family");

        // 5. 模拟切招屏蔽旧 man.onUnload 与真正收招卸载
        var oldMan = {};
        u.man = oldMan;
        intent.bindContainerEndState(oldMan, u, intent.SMALL_END_WEAPON);
        execution.recordChainCommand(u, "次元斩", true);
        execution.recordChainCommand(u, "千山破晓钟", true);
        execution.recordChainCommand(u, "疾空旋风破", true);
        intent.suppressOldManUnload(u);
        oldMan.onUnload();
        check(!execution.canEnterChainCommand(u, "次元斩")
            && !execution.canEnterChainCommand(u, "十六夜月华")
            && !execution.canEnterChainCommand(u, "粉碎切割"),
            "suppressed old man unload during combo switch preserves chain usage");

        var newMan = {};
        u.man = newMan;
        intent.bindContainerEndState(newMan, u, intent.SMALL_END_WEAPON);
        newMan.onUnload();
        check(execution.canEnterChainCommand(u, "次元斩")
            && execution.canEnterChainCommand(u, "十六夜月华")
            && execution.canEnterChainCommand(u, "粉碎切割"),
            "real weapon end unload resets all restricted families");
    }

    private static function tierRules(blade:Object):Void {
        var levels:Array = [0, 4, 5, 9, 10, 14, 15, 19, 20];
        var starts:Array = [1, 1, 2, 2, 3, 3, 4, 4, 5];
        for (var i:Number = 0; i < levels.length; i++) {
            var u:Object = createUnit();
            u.被动技能 = {刀剑攻击:{等级:levels[i]}};
            blade.record(u, "A");
            check(blade.getCurrent(u).count == starts[i], "initial combo stacks at blade level " + levels[i]);
            u.buffManager.destroy();
        }

        var unit:Object = createUnit();
        unit.被动技能 = {刀剑攻击:{等级:10}};
        unit.mp满血值 = 1000;
        unit.mp = 1000;
        blade.record(unit, "A");
        var current:Object = blade.getCurrent(unit);
        current.count = 10;
        check(blade.effectiveTier(unit) == 10 && blade.tierBonus(unit) == 1, "10 stacks need blade level 10");
        check(blade.repeatLimit(unit, 3) == 4, "10 stack repeat +1");
        current.count = 15;
        check(blade.effectiveTier(unit) == 10, "level 10 cannot unlock 15-stack tier");
        current.count = 20;
        check(blade.effectiveTier(unit) == 10, "level 10 cannot unlock 20-stack tier");
        unit.被动技能.刀剑攻击.等级 = 15;
        check(blade.effectiveTier(unit) == 15 && blade.tierBonus(unit) == 2, "15 stacks unlock at blade level 15");
        check(blade.repeatLimit(unit, 3) == 5, "15 stack repeat +2");
        unit.被动技能.刀剑攻击.等级 = 20;
        check(blade.effectiveTier(unit) == 20 && blade.tierBonus(unit) == 3 && blade.isMaxTier(unit),
            "20 stacks unlock at blade level 20");
        check(blade.repeatLimit(unit, 3) == 6, "20 stack repeat +3");
        check(blade.extraTargetDamageMultiplier(10) == 0.2 && blade.extraTargetDamageMultiplier(15) == 0.4
            && blade.extraTargetDamageMultiplier(20) == 0.6 && blade.extraTargetDamageMultiplier(0) == 1,
            "extra target damage reduces 80%/60%/40% at 10/15/20 stacks");
        var armUnit:Object = createUnit();
        armUnit._y = 500;
        armUnit.身高 = 175;
        check(nearValue(blade.swordQiOriginY(armUnit, {shootY:421.5}), 421.5),
            "sword qi reuses source attack arm height");
        check(nearValue(blade.swordQiOriginY(armUnit, null), 440),
            "sword qi fallback stays at player arm height instead of ground");

        check(blade.prepareSkillCost(unit, "粉碎切割") && nearValue(unit.mp, 995),
            "20-stack max skill costs 0.5% max MP");
        unit.mp = 1000;
        check(blade.prepareSkillCost(unit, "次元斩") && nearValue(unit.mp, 1000),
            "dimension slash base form has no added MP cost");
        check(blade.prepareSkillCost(unit, "追地祀") && nearValue(unit.mp, 995),
            "chase ground variant costs 0.5% max MP at 20 stacks");
        unit.mp = 1000;
        check(blade.prepareSkillCost(unit, "贯穿突刺") && nearValue(unit.mp, 1000),
            "pierce has no added MP cost");
        unit.mp = 1000;
        check(blade.prepareSkillCost(unit, "幻影剑舞") && nearValue(unit.mp, 985),
            "phantom dance adds 1.5% max MP at 20 stacks");
        unit.mp满血值 = 100000;
        unit.mp = 100000;
        check(blade.prepareSkillCost(unit, "空坠强袭") && nearValue(unit.mp, 95000),
            "空坠强袭 20-stack costs 5% max MP without 200 cap");
        unit.mp = 100000;
        check(blade.prepareSkillCost(unit, "月光斩") && nearValue(unit.mp, 99800),
            "20-stack extra MP cost is capped at 200");
        unit.mp满血值 = 1000;
        unit.mp = 4;
        check(!blade.prepareSkillCost(unit, "月光斩") && unit.mp == 4,
            "insufficient MP aborts 20-stack added cost without charging");
        unit.mp = 1000;

        var drId:String = "skill.weapon.bladeCombo.damageReduction";
        unit.damageTakenMultiplier = 1;
        blade.onWeaponSkillStart(unit, "交叠");
        var dr:Object = unit.buffManager.getBuffById(drId);
        check(dr != null && unit.无敌 !== true && unit.buffManager.getBuffById("skill.weapon.bladeCombo.invincible") == null
            && dr.hudInfo.name == "冷兵器连携·减伤" && dr.hudInfo.icon == "buff_def_superarmor",
            "max 见切 replaces invincible with separate 90% damage reduction buff");
        check(nearValue(unit.damageTakenMultiplier, 0.1), "max 见切 buff applies 90% damage reduction");
        var drTimer:Object = dr != null ? dr.getPrimaryTimer() : null;
        check(drTimer != null && drTimer.isPaused() && drTimer.getRemaining() == 60,
            "damage reduction buff stays paused during 见切 container");
        blade.onContainerEnd(unit);
        check(drTimer != null && !drTimer.isPaused() && drTimer.getRemaining() == 60,
            "damage reduction buff counts down 2 seconds after container end");
        check(nearValue(unit.damageTakenMultiplier, 0.1),
            "90% damage reduction remains during the 2-second extension");
        unit.buffManager.update(60);
        unit.buffManager.update(1);
        check(unit.buffManager.getBuffById(drId) == null && nearValue(unit.damageTakenMultiplier, 1),
            "damage reduction buff expires after the 2-second extension");

        blade.onWeaponSkillStart(unit, "贯穿突刺");
        var dr2:Object = unit.buffManager.getBuffById(drId);
        check(dr2 != null && dr2 !== dr && unit.无敌 !== true && dr2.hudInfo.name == "冷兵器连携·减伤"
            && nearValue(unit.damageTakenMultiplier, 0.1),
            "max 贯穿突刺 applies refreshed 90% damage reduction buff without invincibility");
        blade.onContainerEnd(unit);
        unit.buffManager.update(60);
        unit.buffManager.update(1);
        check(unit.buffManager.getBuffById(drId) == null && nearValue(unit.damageTakenMultiplier, 1),
            "贯穿突刺 damage reduction buff expires after the extension");

        // 真实兵器容器卸载入口（bindContainerEndState 的 onUnload）必须恢复减伤计时
        unit.UpdateBigSmallState = function(big:String, small:String):Void {};
        blade.onWeaponSkillStart(unit, "贯穿突刺");
        var dr3:Object = unit.buffManager.getBuffById(drId);
        var drTimer3:Object = dr3 != null ? dr3.getPrimaryTimer() : null;
        check(drTimer3 != null && drTimer3.isPaused(), "weapon container start pauses damage reduction countdown");
        var weaponMan:Object = {};
        var routingIntent:Object = org.flashNight.arki.unit.UnitComponent.Routing.RoutingIntent;
        routingIntent.bindContainerEndState(weaponMan, unit, routingIntent.SMALL_END_WEAPON);
        weaponMan.onUnload();
        check(drTimer3 != null && !drTimer3.isPaused() && drTimer3.getRemaining() == 60,
            "weapon container unload resumes the 2-second damage reduction countdown");
        unit.buffManager.update(60);
        unit.buffManager.update(1);
        check(unit.buffManager.getBuffById(drId) == null && nearValue(unit.damageTakenMultiplier, 1),
            "damage reduction buff expires after real weapon container end");
        unit.buffManager.destroy();
    }

    private static function nearValue(actual:Number, expected:Number):Boolean {
        return Math.abs(actual - expected) < 0.000001;
    }

    private static function followupStackRules():Void {
        var execution:Object = org.flashNight.arki.unit.Action.Skill.ComboExecution;
        var eligibility:Object = org.flashNight.arki.unit.Action.Skill.ComboEligibility;
        var blade:Object = org.flashNight.arki.unit.Action.Skill.BladeCombo;
        var fist:Object = org.flashNight.arki.unit.Action.Skill.FistCombo;
        var savedControl = _root.控制目标;
        _root.控制目标 = "comboFollowupHero";
        try {
            // 空手：诛杀步/后撤步只在二段追击挂载时计层，复用截拳/破极拳平A不计层
            check(eligibility.followupStyle("诛杀步") == "fist" && eligibility.followupStyle("后撤步") == "fist"
                && eligibility.followupStyle("截拳5连招") == "" && eligibility.followupStyle("破极拳5连招") == "",
                "fist follow-up eligibility only covers 诛杀步/后撤步, not reused 平A labels");
            var u:Object = createUnit();
            u._name = "comboFollowupHero";
            u.兵种 = "主角-男";
            u.攻击模式 = "空手";
            u.man = {};
            execution.recordFollowup(u, "诛杀步");
            check(fist.getCurrent(u) != null && fist.getCurrent(u).count == 1,
                "诛杀步 follow-up records first fist stack");
            execution.recordFollowup(u, "诛杀步");
            check(fist.getCurrent(u).count == 1, "same follow-up container records only once");
            u.man = {};
            execution.recordFollowup(u, "截拳5连招");
            check(fist.getCurrent(u).count == 1, "reused 截拳平A container does not add stacks");
            u.man = {};
            execution.recordFollowup(u, "破极拳5连招");
            check(fist.getCurrent(u).count == 1, "reused 破极拳平A container does not add stacks");
            u.man = {};
            execution.recordFollowup(u, "后撤步");
            check(fist.getCurrent(u).count == 2, "different follow-up skill advances fist combo");
            u.buffManager.destroy();

            // 冷兵器：贯穿/见切挂载不计层，真实攻击/反击帧才记录
            check(eligibility.attackPhaseOnly("贯穿突刺") && eligibility.attackPhaseOnly("见切后撤")
                && eligibility.attackPhaseOnly("微风拂柳") && eligibility.attackPhaseOnly("重架")
                && eligibility.attackPhaseOnly("交叠") && eligibility.attackPhaseOnly("疾影后撤")
                && !eligibility.attackPhaseOnly("剑气释放")
                && eligibility.commandStyle("贯穿突刺") == "blade",
                "blade attack-phase-only actions keep native blade style but defer recording");
            check(!execution.isAttackPhaseShot("见切后撤", {man:{_currentframe:1}})
                && !execution.isAttackPhaseShot("见切后撤", {man:{_currentframe:12}})
                && execution.isAttackPhaseShot("见切后撤", {man:{_currentframe:13}}),
                "见切后撤 dodge/retreat frames do not record; 追斩 frame 13 does");
            check(!execution.isAttackPhaseShot("微风拂柳", {man:{_currentframe:18}})
                && execution.isAttackPhaseShot("微风拂柳", {man:{_currentframe:19}})
                && !execution.isAttackPhaseShot("重架", {man:{_currentframe:18}})
                && execution.isAttackPhaseShot("重架", {man:{_currentframe:25}})
                && execution.isAttackPhaseShot("贯穿突刺", {man:{_currentframe:0}}),
                "heavy-form counter frames and pierce attack frames are attack phase");

            var b:Object = createUnit();
            b._name = "comboFollowupHero";
            b.兵种 = "主角-男";
            b.攻击模式 = "兵器";
            b.被动技能 = {刀剑攻击:{等级:20}};
            b.man = {};
            execution.recordPassive(b, "贯穿突刺", true);
            check(blade.getCurrent(b) == null, "贯穿突刺 attach phase does not directly record stacks");
            execution.recordFollowup(b, "贯穿突刺");
            check(blade.getCurrent(b) != null && blade.getCurrent(b).count == 5,
                "贯穿突刺 attack phase records initial stack at blade level 20");
            b.man = {};
            execution.recordFollowup(b, "见切后撤");
            check(blade.getCurrent(b).count == 6, "见切 counter phase records stack");
            b.man = {};
            execution.recordFollowup(b, "截拳5连招");
            check(blade.getCurrent(b).count == 6, "unrelated 平A label cannot record blade stacks");
            b.buffManager.destroy();
        } finally {
            _root.控制目标 = savedControl;
        }
    }

    /** 空坠强袭额外目标套用与次元斩一致的 10/15/20 层 → 20%/40%/60% 衰减；其余猎影保持 100%。 */
    private static function airStrikeExtraTargetDecay():Void {
        var blade:Object = org.flashNight.arki.unit.Action.Skill.BladeCombo;
        var savedControl = _root.控制目标;
        var savedShoot = _root.子弹区域shoot传递;
        var savedWorld = _root.gameworld;
        var world:Object = {};
        _root.控制目标 = "airStrikeHero";
        _root.gameworld = world;
        var shots:Array = [];
        _root.子弹区域shoot传递 = function(props:Object):Void { shots.push(props); };
        try {
            var tiers:Array = [10, 15, 20];
            var expects:Array = [0.2, 0.4, 0.6];
            for (var i:Number = 0; i < tiers.length; i++) {
                var tier:Number = tiers[i];
                var u:Object = createUnit();
                u._name = "airStrikeHero";
                u.兵种 = "主角-男";
                u.攻击模式 = "兵器";
                u.被动技能 = {刀剑攻击:{等级:tier}};
                u.状态 = "兵器攻击";
                u.兵器攻击名 = "空坠强袭";
                blade.record(u, "A");
                blade.getCurrent(u).count = tier;
                var main:Object = {_x:0, _y:0, Z轴坐标:0, hp:100, _parent:world};
                var e1:Object = {_x:10, _y:0, Z轴坐标:0, hp:100, _parent:world};
                var e2:Object = {_x:20, _y:0, Z轴坐标:0, hp:100, _parent:world};
                var e3:Object = {_x:30, _y:0, Z轴坐标:0, hp:100, _parent:world};
                u.man = {追踪目标:main};
                u.索敌目标列表 = [{敌人:main}, {敌人:e1}, {敌人:e2}, {敌人:e3}];
                shots = [];
                var obj:Object = {子弹威力:6000, 子弹种类:"近战子弹", 子弹速度:0};
                blade.beforeShoot(obj, u);
                var bonus:Number = i + 1;
                check(shots.length == bonus, "空坠强袭 " + tier + " 层额外目标数量=" + bonus);
                for (var j:Number = 0; j < shots.length; j++) {
                    var clone:Object = shots[j];
                    check(clone.子弹种类 == "强烈地爆" && clone.子弹速度 == 0 && clone.霰弹值 == 1
                        && nearValue(clone.子弹威力, 6000 * expects[i]) && clone.__连携生成 === true,
                        "空坠强袭 " + tier + " 层额外目标保持强烈地爆特性并按 " + expects[i] + " 衰减");
                }
                u.buffManager.destroy();
            }

            // 非空坠猎影不变：猎影十字 20 层额外目标仍为 100% 威力
            var u2:Object = createUnit();
            u2._name = "airStrikeHero";
            u2.兵种 = "主角-男";
            u2.攻击模式 = "兵器";
            u2.被动技能 = {刀剑攻击:{等级:20}};
            u2.状态 = "兵器攻击";
            u2.兵器攻击名 = "猎影十字";
            blade.record(u2, "A");
            blade.getCurrent(u2).count = 20;
            var main2:Object = {_x:0, _y:0, Z轴坐标:0, hp:100, _parent:world};
            var x1:Object = {_x:10, _y:0, Z轴坐标:0, hp:100, _parent:world};
            var x2:Object = {_x:20, _y:0, Z轴坐标:0, hp:100, _parent:world};
            var x3:Object = {_x:30, _y:0, Z轴坐标:0, hp:100, _parent:world};
            u2.man = {追踪目标:main2};
            u2.索敌目标列表 = [{敌人:main2}, {敌人:x1}, {敌人:x2}, {敌人:x3}];
            shots = [];
            blade.beforeShoot({子弹威力:6000, 子弹种类:"近战子弹", 子弹速度:0}, u2);
            check(shots.length == 3 && shots[0].子弹威力 == 6000 && shots[1].子弹威力 == 6000
                && shots[2].子弹威力 == 6000 && shots[0].子弹种类 == "近战子弹",
                "猎影十字 20 层额外目标维持 100% 威力不被空坠衰减改动影响");
            u2.buffManager.destroy();
        } finally {
            _root.子弹区域shoot传递 = savedShoot;
            _root.gameworld = savedWorld;
            _root.控制目标 = savedControl;
        }
    }

    /** 剑气释放额外剑气：不与原本剑气重叠，按前上(-)/前下(+)均匀扇形扩散。 */
    private static function swordQiSpread():Void {
        var blade:Object = org.flashNight.arki.unit.Action.Skill.BladeCombo;
        var u0:Object = {man:{}};
        var oneA:Array = blade.swordQiSpreadOffsets(u0, 1);
        var oneB:Array = blade.swordQiSpreadOffsets(u0, 1);
        check(oneA.length == 1 && oneA[0] == -15 && oneB.length == 1 && oneB[0] == 15,
            "单道额外剑气逐次在前上(-15°)与前下(+15°)间轮换");
        var u1:Object = {man:{}};
        var two:Array = blade.swordQiSpreadOffsets(u1, 2);
        check(two.length == 2 && two[0] == -15 && two[1] == 15,
            "两道额外剑气分别偏向前上方与前下方，远离原剑气0°");
        var u2:Object = {man:{}};
        var three:Array = blade.swordQiSpreadOffsets(u2, 3);
        check(three.length == 3 && three[0] == -15 && three[1] == 15 && three[2] == -30,
            "三道额外剑气按±15°/±30°均匀展开且不落在0°");

        var savedControl = _root.控制目标;
        var savedShoot = _root.子弹区域shoot传递;
        _root.控制目标 = "swordQiHero";
        var shots:Array = [];
        _root.子弹区域shoot传递 = function(props:Object):Void { shots.push(props); };
        try {
            var tiers:Array = [10, 15, 20];
            var counts:Array = [1, 2, 3];
            var expected:Array = [[-15], [-15, 15], [-15, 15, -30]];
            for (var i:Number = 0; i < tiers.length; i++) {
                var u:Object = createUnit();
                u._name = "swordQiHero";
                u.兵种 = "主角-男";
                u.攻击模式 = "兵器";
                u._x = 0;
                u._y = 100;
                u.Z轴坐标 = 0;
                u.方向 = "右";
                u.身高 = 175;
                u.状态 = "兵器攻击";
                u.兵器攻击名 = "剑气释放";
                u.man = {};
                u.被动技能 = {刀剑攻击:{等级:tiers[i]}};
                blade.record(u, "A");
                blade.getCurrent(u).count = tiers[i];
                shots = [];
                blade.beforeShoot({子弹威力:100, 子弹种类:"剑气波", 子弹速度:25}, u);
                check(shots.length == counts[i], "剑气释放 " + tiers[i] + "层额外剑气数量=" + counts[i]);
                for (var j:Number = 0; j < shots.length; j++) {
                    check(nearValue(Number(shots[j].角度偏移), expected[i][j]) && shots[j].__连携生成 === true,
                        "剑气释放 " + tiers[i] + "层额外剑气 #" + j + "角度=" + expected[i][j]);
                }
                u.buffManager.destroy();
            }

            var sand:Object = createUnit();
            sand._name = "swordQiHero";
            sand.兵种 = "主角-男";
            sand.攻击模式 = "兵器";
            sand._x = 0;
            sand._y = 100;
            sand.Z轴坐标 = 0;
            sand.方向 = "右";
            sand.身高 = 175;
            sand.状态 = "兵器攻击";
            sand.兵器攻击名 = "飞沙走石";
            sand.man = {};
            sand.被动技能 = {刀剑攻击:{等级:20}};
            blade.record(sand, "A");
            blade.getCurrent(sand).count = 20;
            shots = [];
            blade.beforeShoot({子弹威力:100, 子弹种类:"飞沙走石", 子弹速度:5}, sand);
            var sandExpected:Array = [-15, 15, -30];
            check(shots.length == 3, "飞沙走石 20 层追加 3 道竖向剑气");
            for (var k:Number = 0; k < shots.length; k++) {
                check(shots[k].子弹种类 == "连携追踪剑气竖" && nearValue(Number(shots[k].角度偏移), sandExpected[k]),
                    "飞沙走石追加竖向剑气 #" + k + "沿前上/前下扩散");
            }
            sand.buffManager.destroy();
        } finally {
            _root.子弹区域shoot传递 = savedShoot;
            _root.控制目标 = savedControl;
        }
    }

    /** 平A后向搓招输入保护：普攻连招期间禁止方向键翻转朝向；重武器月华 DFA 名称正确映射。 */
    private static function basicAttackFacingGuard():Void {
        var exec:Object = org.flashNight.arki.unit.Action.Skill.ComboExecution;
        check(exec.isBasicAttackContainer({兵器攻击名:"狂野1连招"}) === true
            && exec.isBasicAttackContainer({兵器攻击名:"长柄5连招"}) === true
            && exec.isBasicAttackContainer({兵器攻击名:"直剑1连招"}) === true
            && exec.isBasicAttackContainer({兵器攻击名:"1连招"}) === true,
            "普攻连招容器禁止转向判定覆盖狂野/长柄/直剑/通用连招");
        check(exec.isBasicAttackContainer({兵器攻击名:"月光斩"}) === false
            && exec.isBasicAttackContainer({兵器攻击名:"见切后撤"}) === false
            && exec.isBasicAttackContainer(null) === false
            && exec.isBasicAttackContainer({}) === false,
            "技能容器不受普攻禁转保护影响");
        check(exec.normalizeYuehuaCommand("十六夜月华", "狂野") == "千山破晓钟"
            && exec.normalizeYuehuaCommand("十六夜月华", "重斩") == "千山破晓钟"
            && exec.normalizeYuehuaCommand("十六夜月华", "长柄") == "日曜三段突"
            && exec.normalizeYuehuaCommand("十六夜月华", "直剑") == "迅捷连斩"
            && exec.normalizeYuehuaCommand("双龙连斩", "双刀") == "双龙连斩"
            && exec.normalizeYuehuaCommand("迅捷连斩", "刀剑") == "十六夜月华"
            && exec.normalizeYuehuaCommand("千山破晓钟", "狂野") == "千山破晓钟",
            "重武器月华DFA名称按武器类型归一化");
    }

    /** 冷兵器进阶普攻解锁：每个模组独立解锁技能 + 全局进阶模组开关，不再依赖刀剑攻击20级。 */
    private static function advancedBasicAttackUnlock():Void {
        var exec:Object = org.flashNight.arki.unit.Action.Skill.ComboExecution;
        var modules:Array = ["重斩", "直剑", "长枪", "长柄", "长棍", "疾影"];
        for (var i:Number = 0; i < modules.length; i++) {
            var mod:String = modules[i];
            check(exec.advancedBasicAttackSkill(mod) == mod + "进阶模组",
                "模组对应独立解锁技能: " + mod);
            var passive:Object = {进阶模组开关:{启用:true}};
            passive[mod + "进阶模组"] = {启用:true};
            var both:Object = {被动技能:passive};
            check(exec.isAdvancedBasicAttackEnabled(both, mod) === true,
                "开关与模组解锁均启用时可使用进阶普攻: " + mod);
        }
        check(exec.advancedBasicAttackSkill("狂野") == "" && exec.advancedBasicAttackSkill(null) == "",
            "无进阶普攻模组不映射解锁技能");
        check(exec.isAdvancedBasicAttackEnabled({被动技能:{刀剑攻击:{启用:true, 等级:20}}}, "重斩") === false,
            "仅有刀剑攻击20级不再解锁进阶普攻");
        check(exec.isAdvancedBasicAttackEnabled({被动技能:{进阶模组开关:{启用:true}, 重斩进阶模组:{启用:false}}}, "重斩") === false,
            "模组解锁技能停用后回到普通平A");
        check(exec.isAdvancedBasicAttackEnabled({被动技能:{进阶模组开关:{启用:false}, 重斩进阶模组:{启用:true}}}, "重斩") === false,
            "进阶模组开关关闭后回到普通平A");
        check(exec.isAdvancedBasicAttackEnabled({被动技能:{进阶模组开关:{启用:true}}}, "重斩") === false,
            "未学习对应模组解锁技能时不可用进阶普攻");
        check(exec.isAdvancedBasicAttackEnabled({被动技能:{进阶模组开关:{启用:true}, 直剑进阶模组:{启用:true}}}, "重斩") === false,
            "其他模组解锁技能不串用");
        check(exec.isAdvancedBasicAttackEnabled(null, "重斩") === false && exec.isAdvancedBasicAttackEnabled({}, "重斩") === false,
            "空单位安全返回未解锁");
    }

    public static function runAllTests():Void {
        passedCount = 0;
        failedCount = 0;
        var blade:Object = org.flashNight.arki.unit.Action.Skill.BladeCombo;
        var fist:Object = org.flashNight.arki.unit.Action.Skill.FistCombo;
        rules(blade);
        rules(fist);
        tierRules(blade);
        detonation(blade, true);
        detonation(fist, false);
        managerBoundaries();
        removalReentry();
        executionTransactions();
        chainCommandGuard();
        followupStackRules();
        airStrikeExtraTargetDecay();
        swordQiSpread();
        basicAttackFacingGuard();
        advancedBasicAttackUnlock();
        trace("ComboContractTest Tests Passed: " + passedCount);
        trace("ComboContractTest Tests Failed: " + failedCount);
    }
}
