import org.flashNight.arki.item.itemCollection.EquipmentInventory;
import org.flashNight.arki.unit.Action.Skill.ManualCooldownService;
import org.flashNight.arki.unit.Action.Skill.TaurusBattleSkillEffect;
import org.flashNight.arki.unit.Action.Skill.WeaponSkillInputService;
import org.flashNight.neur.ScheduleTimer.CooldownWheel;

class org.flashNight.arki.unit.Action.Skill.TaurusBattleSkillEffectTest {
    public static var onFinished:Function;
    private static var wheel:CooldownWheel;
    private static var saved:Object;
    private static var passed:Number;
    private static var failed:Number;
    private static var inputFrame:Number;

    public static function runAllTests():Void {
        passed = 0;
        failed = 0;
        inputFrame = 0;
        wheel = CooldownWheel.I();
        saved = {items:_root.物品栏, timer:_root.帧计时器, rate:_root.打怪掉钱机率,
            notice:_root.发布消息, getItemData:_root.getItemData, driver:_root._cdWheel.onEnterFrame};
        _root._cdWheel.onEnterFrame = null;
        _root.帧计时器 = {添加冷却任务:function(delay:Number, job:Function):Void {
            CooldownWheel.I().add(delay, job);
        }};
        _root.发布消息 = function(message:String):Void {};
        _root.getItemData = function(name:String):Object {
            return {use:name == "测试头部" ? "头部装备" : "刀"};
        };
        ManualCooldownService.resetForTests();
        testUnequipAndReequip();
        testCommittedReplacement();
        testResetAndInventoryReplacement();
        startLowFrameRateTest();
    }

    private static function fixture():Object {
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        wheel.reset();
        var inventory:EquipmentInventory = new EquipmentInventory(null);
        var axe:Object = {name:"光斧金牛", value:{level:1}};
        check(inventory.add("刀", axe, null) && inventory.getItem("刀") === axe,
            "fixture equips the actual Taurus instance");
        _root.物品栏 = {装备栏:inventory};
        _root.打怪掉钱机率 = 6;
        var unit:Object = {_name:"hero", 刀:axe, 攻击模式:"兵器", allowRelease:true,
            主动战技:{兵器:{冷却时间:30000, 战技函数:{冷却效果:TaurusBattleSkillEffect.prepare}}},
            释放主动战技:function():Boolean { return this.allowRelease; }};
        return {inventory:inventory, axe:axe, unit:unit};
    }

    private static function press(unit:Object):Boolean {
        WeaponSkillInputService.updateUnit(unit, false, true, null, ++inputFrame);
        var result:Object = WeaponSkillInputService.updateUnit(unit, true, true, null, ++inputFrame);
        return result != null && result.released === true;
    }

    private static function snapshot():Object {
        return ManualCooldownService.getSnapshot(ManualCooldownService.WEAPON_SKILL_KEY);
    }

    private static function testUnequipAndReequip():Void {
        var attempt:Object = fixture();
        attempt.unit.allowRelease = false;
        check(!press(attempt.unit) && snapshot().ready && _root.打怪掉钱机率 == 6,
            "failed F release starts neither effect nor cooldown");
        attempt.unit.allowRelease = true;
        check(press(attempt.unit) && !snapshot().ready && _root.打怪掉钱机率 == 2,
            "one successful F release starts effect and authoritative cooldown together");
        wheel.tick();
        var step:Number = snapshot().currentStep;
        attempt.inventory.remove("刀");
        check(attempt.inventory.getItem("刀") == null && _root.打怪掉钱机率 == 6,
            "legacy knife slot removal cancels immediately without a UI dispatcher");
        check(step == 1 && snapshot().currentStep == step && !snapshot().ready,
            "unequip preserves the running CD and its current progress");
        attempt.inventory.add("刀", attempt.axe, null);
        check(_root.打怪掉钱机率 == 6 && !press(attempt.unit) && !snapshot().ready,
            "same instance re-equipped during CD cannot restore the old effect or release again");
        var remaining:Number = snapshot().totalSteps - step;
        for (var i:Number = 0; i < remaining; i++) wheel.tick();
        check(snapshot().ready && _root.打怪掉钱机率 == 6,
            "the original CD finishes normally after cancellation");
        check(press(attempt.unit) && _root.打怪掉钱机率 == 2 && !snapshot().ready,
            "a new release after CD creates a fresh effect");
    }

    private static function testCommittedReplacement():Void {
        var attempt:Object = fixture();
        var replacement:Object = {name:"光斧金牛", value:{level:1}};
        check(press(attempt.unit), "transaction fixture starts Taurus");
        check(attempt.inventory.transactionWrite("刀", replacement) && _root.打怪掉钱机率 == 2,
            "unpublished slot write does not cancel a live effect");
        check(attempt.inventory.transactionWrite("刀", attempt.axe) && _root.打怪掉钱机率 == 2,
            "a rolled-back write leaves the original effect running");
        attempt.inventory.add("头部装备", {name:"测试头部", value:{level:1}}, null);
        attempt.inventory.remove("头部装备");
        attempt.inventory.publishTransactionChange("刀", "value");
        check(_root.打怪掉钱机率 == 2,
            "other-slot removal and same-instance value changes preserve Taurus");
        var wrote:Boolean = attempt.inventory.transactionWrite("刀", replacement);
        attempt.inventory.publishTransactionChange("刀", "replaced");
        check(wrote && attempt.inventory.getItem("刀") === replacement && _root.打怪掉钱机率 == 6 && !snapshot().ready,
            "committed replacement cancels even when the new axe has the same name");
    }

    private static function testResetAndInventoryReplacement():Void {
        var attempt:Object = fixture();
        check(press(attempt.unit), "reset fixture starts Taurus");
        TaurusBattleSkillEffect.reconcileEquipment();
        check(_root.打怪掉钱机率 == 2, "rebuilding with the same equipped instance preserves the effect");
        ManualCooldownService.reset(ManualCooldownService.WEAPON_SKILL_KEY);
        check(snapshot().ready && _root.打怪掉钱机率 == 6, "an explicit CD reset ends its own effect");
        check(press(attempt.unit), "new generation can release after explicit reset");
        wheel.tick();
        check(snapshot().currentStep == 1 && _root.打怪掉钱机率 == 2,
            "a queued tick of the old generation cannot advance or cancel the new one");
        _root.物品栏.装备栏 = new EquipmentInventory(null);
        TaurusBattleSkillEffect.reconcileEquipment();
        check(!snapshot().ready && _root.打怪掉钱机率 == 6,
            "a replaced equipment container cancels the effect and preserves CD");
    }

    private static function startLowFrameRateTest():Void {
        var attempt:Object = fixture();
        check(press(attempt.unit) && snapshot().totalSteps == 901, "slow-frame fixture starts the real 30000ms cooldown");
        var start:Number = getTimer();
        var sample:Object = {start:start, lastTick:start, ticks:0, wall30sTick:-1, buffEndTick:-1, cdEndTick:-1};
        var driver:MovieClip = _root.createEmptyMovieClip("taurusSlowFrameProbe", _root.getNextHighestDepth());
        driver.onEnterFrame = function():Void { TaurusBattleSkillEffectTest.sampleSlowFrame(this, sample); };
    }

    private static function sampleSlowFrame(driver:MovieClip, sample:Object):Void {
        var now:Number = getTimer();
        if (now - sample.start >= 30000 && sample.wall30sTick == -1) {
            sample.wall30sTick = sample.ticks;
            check(_root.打怪掉钱机率 == 2 && !snapshot().ready && sample.ticks < 901,
                "after 30 real seconds at reduced tick rate both effect and CD are still running");
        }
        // Every accepted tick drives the real CooldownWheel, with no catch-up during slow frames.
        if (now - sample.lastTick < 60) return;
        sample.lastTick = now;
        sample.ticks++;
        wheel.tick();
        if (_root.打怪掉钱机率 == 6 && sample.buffEndTick == -1) sample.buffEndTick = sample.ticks;
        if (snapshot().ready && sample.cdEndTick == -1) sample.cdEndTick = sample.ticks;
        if (sample.ticks < 901) return;

        check(sample.wall30sTick >= 0 && sample.buffEndTick == 901 && sample.cdEndTick == 901,
            "effect and CD finish on the same authoritative tick under slow frames");
        trace("Taurus slow-frame result: wall30sTick=" + sample.wall30sTick + " buffEndTick=" + sample.buffEndTick
            + " cdEndTick=" + sample.cdEndTick + " elapsedMs=" + (now - sample.start));
        driver.removeMovieClip();
        _root._cdWheel.onEnterFrame = saved.driver;
        ManualCooldownService.resetForTests();
        wheel.reset();
        _root.物品栏 = saved.items;
        _root.帧计时器 = saved.timer;
        _root.打怪掉钱机率 = saved.rate;
        _root.发布消息 = saved.notice;
        _root.getItemData = saved.getItemData;
        trace("--- TaurusBattleSkillEffectTest: " + passed + "/" + (passed + failed) + " passed, " + failed + " failed ---");
        if (onFinished != null) onFinished();
    }

    private static function check(ok:Boolean, label:String):Void {
        if (ok) {
            passed++;
            trace("[PASS] " + label);
        } else {
            failed++;
            trace("[TEST_FAIL] " + label);
        }
    }
}
