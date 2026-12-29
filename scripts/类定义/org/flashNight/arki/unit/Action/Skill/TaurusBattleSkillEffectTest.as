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
        saved = {world:_root.gameworld, player:_root.控制目标, items:_root.物品栏, timer:_root.帧计时器, rate:_root.打怪掉钱机率,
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
        testContinuation();
        testLoadDuration();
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
        // The production release verifies both the owner and the current world's actor.
        _root.gameworld = {hero:unit};
        unit._parent = _root.gameworld;
        _root.控制目标 = unit._name;
        unit.等级 = 60;
        unit.重量 = 96;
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

    private static function testContinuation():Void {
        var f:Object=fixture();
        var oldNotice:Function=_root.发布消息;
        var calls:Object={notices:0};
        _root.发布消息=function():Void {calls.notices++;};
        check(press(f.unit),"continuation begins with a real cast");
        wheel.tick();
        var active:Object=ManualCooldownService.captureContinuation();
        check(active.taurusActive===true && active.cooldowns.length==1 && active.cooldowns[0].remainingSteps==900,
            "live Taurus and 900 remaining steps are sampled together");
        var newAxe:Object={name:"光斧金牛",value:{level:1}};
        f.inventory.remove("刀");f.inventory.add("刀",newAxe,null);f.unit.刀=newAxe;
        var revoked:Object=ManualCooldownService.captureContinuation();
        check(revoked.taurusActive===false && revoked.cooldowns[0].remainingSteps==900 && _root.打怪掉钱机率==6,
            "same serialized knife and cooldown distinguish revoked from active");
        check(ManualCooldownService.restoreContinuation(revoked.cooldowns,false,f.unit) && _root.打怪掉钱机率==6,
            "a cancelled cast imports the cooldown without activating its effect");
        check(!ManualCooldownService.restoreContinuation([],true,f.unit) && !snapshot().ready,
            "bad active input cannot retire a current generation");
        check(ManualCooldownService.restoreContinuation(active.cooldowns,true,f.unit)
                && calls.notices==1 && _root.打怪掉钱机率==2 && snapshot().currentStep==1,
            "one silent activation uses the newly equipped instance at the saved step");
        for (var i:Number=0;i<899;i++) wheel.tick();
        check(!snapshot().ready && snapshot().currentStep==900 && _root.打怪掉钱机率==2,
            "retired callbacks leave the active generation alone");
        wheel.tick();
        check(snapshot().ready && _root.打怪掉钱机率==6 && !ManualCooldownService.captureContinuation().taurusActive,
            "restored buff and CD expire together");
        check(active.taurusActive===true && active.cooldowns[0].remainingSteps==900,
            "sampling returns a detached image");
        check(ManualCooldownService.restoreContinuation(active.cooldowns,true,f.unit),"second import establishes a fresh cast");
        ManualCooldownService.retireContinuation();wheel.tick();
        check(snapshot().ready && _root.打怪掉钱机率==6 && calls.notices==1,
            "leaving the temporary slot retires the exact effect and every callback");
        var hero:Object={hp:1,mp:12,hp满血值:600,mp满血值:20,__resourceTransferCaps:{}};
        check(org.flashNight.arki.scene.PlayerResourceTransfer.applyContinuation({hp:228,mp:0,hpMax:400,mpMax:25},hero)
                && hero.hp==228 && hero.mp===0,"new maxima preserve absolute HP and zero MP");
        _root.发布消息=oldNotice;
    }

    private static function testLoadDuration():Void {
        var f:Object = fixture();
        f.unit.重量 = 192;
        check(press(f.unit) && snapshot().totalSteps == 1009 && _root.打怪掉钱机率 == 2,
            "full load and its effect start as a single 1009-step cast");
        f.unit.重量 = 0;
        for (var i:Number = 0; i < 1008; i++) wheel.tick();
        check(!snapshot().ready && snapshot().currentStep == 1008 && _root.打怪掉钱机率 == 2,
            "weight changes do not shorten the active cooldown or its bound effect");
        wheel.tick();
        check(snapshot().ready && _root.打怪掉钱机率 == 6, "loaded effect and CD end together");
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
        _root.gameworld = saved.world;
        _root.控制目标 = saved.player;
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
