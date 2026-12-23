import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.unit.Action.Shoot.*;
import org.flashNight.arki.audio.Sam4SbcSoundVoice;
import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4SbcCannonController;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4PierceDetonate;
import org.flashNight.arki.bullet.BulletComponent.Lifecycle.Sam4SbcProjectile;
import org.flashNight.arki.component.Damage.DamageManager;
import org.flashNight.arki.component.Damage.UniversalDamageHandle;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.FireEventComponent;
import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;

/** Focused TestLoader suite. Real ShootCore, reload, ammo and dispatch with an isolated projectile sink. */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4SbcCannonTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var stock:Number;
    private static var spending:Number;
    private static var actor:MovieClip;
    private static var shots:Array;
    private static var serial:Number;
    private static var sounds:Array;
    private static var nativeAudioProbe:Object;

    /**
     * Run only in an isolated native fixture after the actual Antigravity library is loaded.
     * owner must be a normal world/unit clip: this exercises the production cross-library
     * attachMovie -> Sound(anchor).attachSound path, not a replacement audio API.
     * The asynchronous probe prints its own result; runAllTests does not claim to run it.
     */
    public static function beginNativeAudioProbe(owner:MovieClip, complete:Function):Boolean {
        if (nativeAudioProbe != null || owner == null || _root.暂停) return false;
        var first:Sam4SbcSoundVoice = new Sam4SbcSoundVoice(owner, "Sam4CannonChargeFull", false, 1);
        var second:Sam4SbcSoundVoice = new Sam4SbcSoundVoice(owner, "Sam4CannonRollLoop", true, 0.62);
        if (!first.isAvailable() || !second.isAvailable()) {
            trace("[TEST_FAIL] SBC541_NATIVE_AUDIO linkage: " + first.getFailure() + "/" + second.getFailure());
            first.dispose(); second.dispose();
            return false;
        }
        var driver:MovieClip = _root.createEmptyMovieClip("__sam4SbcAudioNativeProbe", _root.getNextHighestDepth());
        nativeAudioProbe = {first:first, second:second, driver:driver, frames:0, failures:0,
            assertions:0, lease:null, heldPosition:0, firstPosition:0, loopPosition:0,
            firstProgress:false, loopProgress:false, resumedProgress:false,
            loopDuration:second.getDuration(), done:false, finished:false, complete:complete};
        first.start(); second.start();
        driver.onEnterFrame = advanceNativeAudioProbe;
        driver.onUnload = abortNativeAudioProbe;
        trace("[SBC541_NATIVE_AUDIO] started; real Sound/linkage API, listening remains a separate gate");
        return true;
    }

    private static function nativeAudioCheck(value:Boolean, label:String):Void {
        var probe:Object = nativeAudioProbe;
        probe.assertions++;
        if (!value) {
            probe.failures++;
            trace("[TEST_FAIL] SBC541_NATIVE_AUDIO " + label);
        }
    }

    private static function advanceNativeAudioProbe():Void {
        var probe:Object = nativeAudioProbe;
        if (probe == null || probe.done) return;
        probe.frames++;
        var firstPosition:Number = probe.first.getPosition();
        var loopPosition:Number = probe.second.getPosition();
        // 逐帧观察窗口，不能把第18帧恰好回到0当成声音停止。
        // 很短的一次性charge也可能已自然完成；其完成回调与stop隔离分别验证。
        if (probe.frames < 7) {
            if (firstPosition != probe.firstPosition || !probe.first.isActive()) probe.firstProgress = true;
            if (loopPosition != probe.loopPosition) probe.loopProgress = true;
        } else if (probe.frames > 12 && loopPosition != probe.loopPosition) {
            probe.resumedProgress = true;
        }
        probe.firstPosition = firstPosition;
        probe.loopPosition = loopPosition;
        if (probe.frames == 6) {
            nativeAudioCheck(probe.firstProgress && probe.loopProgress && probe.loopDuration > 0,
                "native voices advance or one-shot completes across samples; duration comes from current source");
            probe.first.stop();
            nativeAudioCheck(!probe.first.isActive() && probe.second.isActive(),
                "one owner stops without stopping its peer");
            probe.lease = PauseManager.lease(true, "sbc541_native_audio");
            probe.heldPosition = probe.second.getPosition();
            nativeAudioCheck(probe.second.isPaused(), "pause event reaches voice without equipment tick");
        } else if (probe.frames == 12) {
            nativeAudioCheck(probe.second.getPosition() == probe.heldPosition,
                "position is held while game time is paused");
            PauseManager.releaseLease(probe.lease);
            probe.lease = null;
            nativeAudioCheck(!probe.second.isPaused(), "release resumes the owned loop");
        } else if (probe.frames == 18) {
            var position:Number = probe.second.getPosition();
            // position允许0及原生循环累计值；源体变异测试独立核对start参数的毫秒→秒。
            // 若短loop与采样完全同相，报告观测不足，复跑不同起始相位，不要求作者换音源。
            if (!probe.resumedProgress) trace("[SBC541_NATIVE_AUDIO_INCONCLUSIVE] no phase change observed; repeat with another start phase");
            nativeAudioCheck(isFinite(position) && position >= 0 && probe.resumedProgress,
                "current-duration loop resumes across samples, including an exact zero loop boundary");
            probe.second.dispose();
            nativeAudioCheck(!probe.second.isActive(), "owner disposal stops the looping voice");
            trace("--- SBC541_NATIVE_AUDIO: " + (probe.assertions-probe.failures) + "/"
                + probe.assertions + " passed, " + probe.failures + " failed ---");
            probe.finished = true;
            abortNativeAudioProbe();
        }
    }

    public static function cancelNativeAudioProbe():Void { abortNativeAudioProbe(); }

    private static function abortNativeAudioProbe():Void {
        var probe:Object = nativeAudioProbe;
        if (probe == null || probe.done) return;
        probe.done = true;
        if (probe.lease != null) PauseManager.releaseLease(probe.lease);
        probe.first.dispose(); probe.second.dispose();
        delete probe.driver.onEnterFrame;
        delete probe.driver.onUnload;
        probe.driver.removeMovieClip();
        nativeAudioProbe = null;
        if (typeof probe.complete == "function") probe.complete(probe.finished && probe.failures == 0);
    }

    public static function runAllTests():Void {
        passed = failed = serial = 0;
        sounds = [];
        var keys:Array = ["gameworld", "暂停", "控制目标", "帧计时器", "GameInput", "玩家信息界面",
            "对象浅拷贝", "子弹区域shoot传递", "server", "soundEffectManager", "效果"];
        var saved:Object = {};
        for (var i:Number = 0; i < keys.length; i++) saved[keys[i]] = _root[keys[i]];
        var savedContain:Function = ItemUtil.singleContain;
        var savedSubmit:Function = ItemUtil.singleSubmit;
        var savedTotal:Function = ItemUtil.getTotal;
        var savedCooldowns:Object = ShootCore._lastShotTimes;
        var world:MovieClip = _root.createEmptyMovieClip("__sam4SbcTestWorld", _root.getNextHighestDepth());

        try {
            _root.gameworld = world;
            _root.暂停 = false;
            _root.帧计时器 = {当前帧数:0, 帧率:30};
            _root.server = {gameFrame:0, gameFrameAdvanced:false};
            _root.玩家信息界面 = {玩家必要信息界面:{}};
            _root.对象浅拷贝 = shallowCopy;
            _root.子弹区域shoot传递 = captureProjectile;
            _root.soundEffectManager = {playSound:captureSound};
            _root.效果 = function():Void {};
            ItemUtil.singleContain = availableStock;
            ItemUtil.singleSubmit = spendStock;
            ItemUtil.getTotal = countStock;
            ShootCore._lastShotTimes = {};

            testStages();
            testConfiguredStages();
            testReload();
            testAborts();
            testPassiveInput();
            testCadence();
            testBypasses();
            testTapAcrossUnreadyPose();
            testPoseAndCleanup();
            testChargeSoundAndRejectedCommit();
            testAutoFireContinuous();
            testProjectileLifecycle();
        } catch (error) {
            check(false, "unexpected exception: " + error);
        } finally {
            closeFixture();
            ShootCore._lastShotTimes = savedCooldowns;
            ItemUtil.singleContain = savedContain;
            ItemUtil.singleSubmit = savedSubmit;
            ItemUtil.getTotal = savedTotal;
            for (i = 0; i < keys.length; i++) _root[keys[i]] = saved[keys[i]];
            world.removeMovieClip();
        }
        trace("--- Sam4SbcCannonTest: " + passed + "/" + (passed + failed) + " passed, " + failed + " failed ---");
    }

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else {
            failed++;
            trace("[TEST_FAIL] Sam4SbcCannonTest: " + label);
        }
    }

    private static function shallowCopy(source:Object):Object {
        var copy:Object = {};
        for (var key:String in source) copy[key] = source[key];
        return copy;
    }

    private static function captureProjectile(props:Object):Void { shots.push(props); }
    private static function captureSound(id:String):Void { sounds.push(id); }

    private static function availableStock(name:String, count:Number):Object {
        return name == "炮弹弹药" && stock >= count ? {} : null;
    }

    private static function countStock(name:String):Number { return name == "炮弹弹药" ? stock : 0; }

    private static function spendStock(name:String, count:Number, context:Object):Boolean {
        if (availableStock(name, count) == null || context.source != "reload") return false;
        stock -= count;
        spending += count;
        return true;
    }

    private static function createStart(unit:MovieClip, man:MovieClip):Function {
        return function(request:Object):Void {
            man.startCalls++;
            ShootCore.startShooting(unit, man, ShootCore.primaryParams, request);
        };
    }

    private static function createReload(unit:MovieClip, man:MovieClip):Function {
        return function():Void { ReloadManager.startReload(man, unit, _root); };
    }

    private static var attack:Function;

    private static function ensureAttack():Function {
        if (attack == null) {
            attack = function(request:Object):Void {
                this.attackCalls++;
                this.man.开始射击(request);
            };
        }
        return attack;
    }

    private static function pose(unit:MovieClip):Object {
        var man:MovieClip = unit.createEmptyMovieClip("upper" + unit.getNextHighestDepth(), unit.getNextHighestDepth());
        unit.man = man;
        man.射击许可标签 = true;
        man.射击速度 = 800;
        man.是否单发 = true;
        man.使用弹匣名称 = "炮弹弹药";
        man.剩余弹匣数 = stock;
        man.startCalls = 0;
        man.gotoAndPlay = function(label:String):Void { this.lastPose = label; };
        man.gotoAndStop = man.gotoAndPlay;
        man.开始射击 = createStart(unit, man);
        man.开始换弹 = createReload(unit, man);
        man.子弹属性 = {子弹种类:"SBC穿刺铀制炮弹", 子弹威力:101, 子弹速度:13, 水平击退速度:8,
            站立子弹散射度:2, 移动子弹散射度:6, ammoCost:1, 霰弹值:1, 声音:"炮声", 发射效果:"枪火"};

        var arm:MovieClip = man.createEmptyMovieClip("枪", 1);
        var holder:MovieClip = arm.createEmptyMovieClip("枪", 1);
        var skin:MovieClip = holder.createEmptyMovieClip("装扮", 1);
        var muzzle:MovieClip = skin.createEmptyMovieClip("枪口位置", 1);
        muzzle._x = 16;
        muzzle._y = -7;
        var animation:Object = {_currentframe:1, history:["idle"], gotoAndStop:function(label:String):Void {
            this.history.push(label);
            var frames:Object = {idle:1, charge1:2, charge2:3, charge3:4};
            this._currentframe = frames[label];
        }};
        var identity:Object = {};
        skin.动画 = animation;
        skin.__dressupPlacementIdentity = identity;
        unit.长枪_引用 = skin;
        unit.dressupRegistry["长枪_引用@装扮"] = {identity:identity, mc:holder};
        return animation;
    }

    private static function fixture(hero:Boolean, capacity:Number, spent:Number, param:Object):MovieClip {
        closeFixture();
        EnhancedCooldownWheel.I().reset();
        shots = [];
        stock = 4;
        spending = 0;
        _root.暂停 = false;
        _root.帧计时器.当前帧数 = 0;
        _root.server = {gameFrame:0, gameFrameAdvanced:false};
        _root.GameInput = {passiveActive:false};
        _root.gameworld.__combatAdmitted = true;
        _root.gameworld.__stageIntroExecutionHeld = false;
        var world:MovieClip = _root.gameworld;
        var unit:MovieClip = world.createEmptyMovieClip("sbcFixture" + (++serial), world.getNextHighestDepth());
        actor = unit;
        _root.控制目标 = hero ? unit._name : "";
        unit.version = 1;
        unit.hp = 100;
        unit.Z轴坐标 = 8;
        unit.攻击模式 = "长枪";
        unit.状态 = "长枪站立";
        unit.动作A = unit.动作B = unit.动作C = false;
        unit.长枪 = {value:{shot:spent}};
        unit.长枪弹匣容量 = capacity;
        unit.长枪属性 = {overload:{}, interval:800, clipname:"炮弹弹药", bullet:"SBC穿刺铀制炮弹"};
        unit.长枪数据 = {weapontype:"发射器"};
        unit.被动技能 = {枪械师:{启用:false, 等级:10}};
        unit.攻击 = ensureAttack();
        unit.长枪射击 = WeaponFireCore.LONG_GUN_SHOOT;
        if (param != null && param.__rejectFirst === true) {
            unit.rejectFirstSbcShot = true;
            unit.长枪射击 = function(muzzle:MovieClip, props:Object):Boolean {
                if (this.rejectFirstSbcShot) { this.rejectFirstSbcShot = false; return false; }
                return WeaponFireCore.LONG_GUN_SHOOT.call(this, muzzle, props);
            };
        }
        unit.attackCalls = 0;
        unit.syncRefs = {};
        unit.__gunShotBindings = {};
        unit.dressupRegistry = {};
        unit.dispatcher = new EventDispatcher();
        unit.dispatcher.unsubscribeOriginal = unit.dispatcher.unsubscribe;
        unit.dispatcher.placementUnsubscribed = false;
        unit.dispatcher.unsubscribe = function(eventName:String, callback:Function, scope:Object):Boolean {
            var removed:Boolean = this.unsubscribeOriginal(eventName, callback, scope);
            if (eventName == "长枪_引用") this.placementUnsubscribed = removed;
            return removed;
        };
        unit.enableShoot = true;
        FireEventComponent.initialize(unit);
        unit.dispatcher.subscribe("updateBullet", recordAmmoDisplay, unit);
        unit.生命周期函数列表 = [];
        unit.animation = pose(unit);
        unit.originalStart = unit.man.开始射击;
        unit.sbcRef = {自机:unit, 装备类型:"长枪", 是否为主角:hero, 版本号:unit.version,
            inputItem:unit.长枪, inputPressFloor:0, 生命周期函数列表:unit.生命周期函数列表};
        Sam4SbcCannonController.initialize(unit.sbcRef, param);
        return unit;
    }

    private static function recordAmmoDisplay(unit:MovieClip, shooting:String, remaining:Number):Void {
        unit.hudRemaining = remaining;
    }

    private static function testChargeSoundAndRejectedCommit():Void {
        var unit:MovieClip = fixture(true, 4, 0, {__rejectFirst:true});
        var first:Number = sounds.length;
        press(unit, true);
        ticks(unit, 10);
        check(sounds.length == first, "charge uses an owned Sound rather than unstoppable short SFX");
        var cues:Number = sounds.length;
        unit.__sam4SbcCannon.tick();
        check(sounds.length == cues, "same effective frame does not replay charge cue");
        ticks(unit, 34);
        check(shots.length == 0 && unit.长枪.value.shot == 0,
            "rejected full-charge auto fire parks payload without consuming ammo");
        ticks(unit, 1);
        check(shots.length == 1 && shots[0].samChargeStage == 3 && unit.长枪.value.shot == 1,
            "held trigger retries and commits the parked stage 3 shell once");
        cues = sounds.length;
        release(unit);
        ticks(unit, 30);
        check(shots.length == 1 && unit.长枪.value.shot == 1, "release after auto fire adds no stage 1 shell");
        check(sounds.length == cues, "released charge owns no loop task");
    }

    private static function testAutoFireContinuous():Void {
        var unit:MovieClip = fixture(true, 3, 0);
        press(unit, false);
        ticks(unit, 44);
        check(shots.length == 1 && shots[0].samChargeStage === 3 && unit.长枪.value.shot === 1,
            "held full charge fires stage 3 on the 45th charge frame");
        check(unit.动作A === true && unit.animation._currentframe == 1,
            "auto shot returns the cannon visual to idle while the key stays held");
        ticks(unit, 1);
        check(shots.length == 1 && unit.animation._currentframe == 2, "held key starts a chained recharge");
        ticks(unit, 44);
        check(shots.length == 2 && shots[1].samChargeStage === 3 && unit.长枪.value.shot === 2,
            "continuous hold auto-fires a second full charge");
        ticks(unit, 1);
        check(shots.length == 2 && unit.animation._currentframe == 2, "third chained charge starts while held");
        release(unit);
        check(shots.length == 2 && unit.长枪.value.shot === 2 && unit.animation._currentframe == 1,
            "releasing during chained recharge cancels without a stage 1 shell");

        unit = fixture(true, 3, 0);
        press(unit, false);
        ticks(unit, 44);
        release(unit);
        check(shots.length == 1 && shots[0].samChargeStage === 3 && unit.长枪.value.shot === 1
            && unit.animation._currentframe == 1, "release right after auto fire adds no extra shell");
    }

    private static function makeProjectile(unit:MovieClip, stage:Number, budget:Number):MovieClip {
        var world:MovieClip = _root.gameworld;
        var bullet:MovieClip = world.createEmptyMovieClip("sbcBall"+(++serial), world.getNextHighestDepth());
        bullet._x = 0;
        bullet._y = -30;
        bullet.xmov = 18;
        bullet.ymov = 0;
        bullet.发射者名 = unit._name;
        bullet.子弹种类 = "SBC穿刺铀制炮弹";
        bullet.Z轴坐标 = unit.Z轴坐标;
        bullet.damageManager = new DamageManager([UniversalDamageHandle.getInstance()]);
        bullet.createEmptyMovieClip("球体", 1);
        bullet.createEmptyMovieClip("烈焰层", 2);
        bullet.onEnterFrame = function():Boolean { return true; };
        bullet.vanishes = 0;
        bullet.gotoAndPlay = function(label:String):Void { if (label == "消失") this.vanishes++; };
        Sam4PierceDetonate.attachToProps(bullet, budget, 900, stage);
        Sam4PierceDetonate.bindFlight(bullet);
        return bullet;
    }

    /** 不用假伤害器；此处覆盖真实MovieClip绑定/驱动与退役，完整伤害另由BQP专项验收。 */
    private static function testProjectileLifecycle():Void {
        var unit:MovieClip = fixture(true, 4, 0, {});
        var bullet:MovieClip = makeProjectile(unit, 3, 15);
        var precheck:Function = bullet.onEnterFrame;
        Sam4PierceDetonate.bindFlight(bullet);
        check(bullet.onEnterFrame === precheck, "projectile binding is idempotent");
        _root.server.gameFrameAdvanced = true;
        _root.server.gameFrame++;
        Sam4SbcProjectile.advance(bullet);
        var x:Number = bullet._x;
        Sam4SbcProjectile.advance(bullet);
        check(bullet._x == x, "duplicate effective frame does not move twice");
        _root.暂停 = true;
        _root.server.gameFrame++;
        Sam4SbcProjectile.advance(bullet);
        check(bullet._x == x && !bullet.onEnterFrame(), "pause freezes movement and queue admission");
        _root.暂停 = false;
        var target:Object = {dispatcher:{}, 韧性:100, hp:100};
        bullet.hitTarget = target;
        Sam4SbcProjectile.handleHit(bullet);
        check(bullet.__sam4HitsRemaining == 14 && target.韧性 == 60, "actual contact consumes one configured budget");
        check(!Sam4SbcProjectile.acceptsContact(bullet, target), "same incarnation rejected before settlement");
        target.dispatcher = {};
        check(Sam4SbcProjectile.acceptsContact(bullet, target), "new incarnation accepted without name alias");
        for (var i:Number = 0; i < 150; i++) {
            _root.server.gameFrame++;
            Sam4SbcProjectile.advance(bullet);
        }
        check(Math.abs(bullet._x-1500) < 0.001 && bullet.vanishes == 1, "stage3 complete finite arc and roll");
        check(!Sam4SbcProjectile.detonate(bullet), "duplicate map/range explosion denied");
        bullet.removeMovieClip();

        // 同一命中同时覆盖不可穿透、削韧、一次爆炸、晚到回调。
        bullet = makeProjectile(unit, 2, 8);
        target = {dispatcher:{}, 韧性:100, hp:10000, 兵种:"敌人-武装JK"};
        bullet.hitTarget = target;
        check(Sam4SbcProjectile.handleHit(bullet) && target.韧性 == 60 && bullet.vanishes == 1
            && bullet.__sam4HitsRemaining == 8, "terminal target takes one crush before detonation, no continuation debit");
        check(!Sam4SbcProjectile.handleHit(bullet) && target.韧性 == 60 && bullet.vanishes == 1, "terminal cannot repeat crush");
        bullet.removeMovieClip();
        var ends:Array = [0,400,900,1500];
        var frames:Array = [0,41,47,44];
        for (var charge:Number = 1; charge <= 3; charge++) {
            bullet = makeProjectile(unit, charge, 4);
            var n:Number = 0;
            while (!bullet.__sam4Sbc.done && n < 140) {
                _root.server.gameFrame++; n++;
                Sam4SbcProjectile.advance(bullet);
                if (n == 15) check(Math.abs(bullet._y+bullet.__sam4Sbc.radius-bullet.__sam4Sbc.ground)<0.11,
                    "physical floor row matches visible radius");
            }
            check(n == frames[charge] && Math.abs(bullet._x-ends[charge])<1.6 && bullet.vanishes == 1,
                "horizontal stage "+charge+" author frame and distance "+n+"/"+bullet._x);
            bullet.removeMovieClip();
        }

        bullet = makeProjectile(unit, 2, 0);
        check(bullet.__sam4HitsRemaining == 8, "invalid zero budget falls back to actual stage config");
        var callback:Function = bullet.onEnterFrame;
        _root.gameworld.__stageReturnWorldIdentity = {};
        callback.call(bullet);
        check(!bullet._parent, "world retirement removes without explosion");
    }

    private static function closeFixture():Void {
        if (actor == null) return;
        if (actor.__sam4SbcCannon != null) actor.__sam4SbcCannon.dispose();
        ShootCore.cleanup(actor);
        actor.dispatcher.destroy();
        actor.removeMovieClip();
        actor = null;
    }

    private static function ticks(unit:MovieClip, count:Number):Void {
        for (var i:Number = 0; i < count; i++) {
            _root.帧计时器.当前帧数++;
            _root.server.gameFrameAdvanced = !_root.暂停;
            if (_root.server.gameFrameAdvanced) _root.server.gameFrame++;
            EventBus.getInstance().publish("frameUpdate", _root.帧计时器.当前帧数);
            unit.__sam4SbcCannon.tick();
            EnhancedCooldownWheel.I().tick();
        }
    }

    private static function press(unit:MovieClip, throughAttack:Boolean):Void {
        unit.动作A = true;
        if (throughAttack) unit.攻击();
        else unit.man.开始射击();
    }

    private static function release(unit:MovieClip):Void {
        unit.动作A = false;
        ticks(unit, 1);
    }

    private static function expectShot(index:Number, stage:Number, power:Number, velocity:Number,
            limit:Number, timeoutMs:Number, knockback:Number, label:String):Void {
        var shot:Object = shots[index];
        check(shot != null && shot.samChargeStage === stage, label + " stage");
        check(shot.子弹威力 === power && shot.子弹速度 === velocity, label + " rounded power and velocity");
        check(shot.sam4PierceLimit === limit && shot.pierceLimit === limit && shot.sam4TimeoutMs === timeoutMs,
            label + " pierce limit and timeout");
        check(typeof shot.击中时触发函数 == "function" && typeof shot.击中地图时触发函数 == "function",
            label + " shared detonation callbacks");
        check(shot.水平击退速度 === knockback, label + " knockback");
    }

    private static function testStages():Void {
        var durations:Array = [1, 5, 25, 50];
        var histories:Array = ["idle,charge1,idle", "idle,charge1,idle", "idle,charge1,charge2,idle",
            "idle,charge1,charge2,idle"];
        for (var i:Number = 0; i < durations.length; i++) {
            var unit:MovieClip = fixture(true, 1, 0);
            press(unit, i == 0);
            unit.__sam4SbcCannon.tick();
            check(unit.animation._currentframe == 2 && unit.man.startCalls == 0, "charge on the press frame " + durations[i]);
            ticks(unit, durations[i] - 1);
            if (i == 3) {
                check(shots.length == 1 && shots[0].samChargeStage === 3 && unit.长枪.value.shot === 1,
                    "held full charge auto-fires at the stage 3 threshold " + durations[i]);
                check(unit.动作A === true && unit.animation._currentframe == 1,
                    "auto shot empties the last round and returns the visual to idle " + durations[i]);
            } else {
                check(shots.length == 0 && unit.长枪.value.shot === 0, "no shot or ammo consumption while held " + durations[i]);
            }
            release(unit);
            check(shots.length == 1 && unit.长枪.value.shot === 1 && unit.hudRemaining === 0, "single native consumption and HUD update " + durations[i]);
            check(unit.动作A === false && unit.主手射击中 && unit.man.lastPose == "射击", "temporary fire flag and native recoil " + durations[i]);
            check(unit.animation.history.join(",") == histories[i], "dressup frame history " + durations[i]);
            var template:Object = unit.man.子弹属性;
            check(shots[0] !== template && template.子弹威力 == 101 && template.子弹速度 == 13
                && template.水平击退速度 == 8 && template.samChargeStage == undefined, "base props remain reusable " + durations[i]);
            check(shots[0].shootX === 16 && shots[0].shootY === -7 && shots[0].shootZ === 8
                && shots[0].声音 == "炮声" && shots[0].发射效果 == "枪火", "native muzzle coordinates and audio/FX payload " + durations[i]);
            if (i < 2) expectShot(0, 1, 101, 18, 3, 900, 8, "tap " + durations[i]);
            else if (i == 2) expectShot(0, 2, 157, 24, 7, 1350, 10, "mid charge");
            else expectShot(0, 3, 227, 30, 15, 1800, 12, "full charge");
        }
    }

    private static function testConfiguredStages():Void {
        var unit:MovieClip = fixture(true, 1, 0, {stage2Frames:"3", stage3Frames:"6", stage3PowerMult:"2.5",
            stage3Velocity:"32", stage3PierceLimit:"19", stage3TimeoutMs:"2000"});
        press(unit, false);
        ticks(unit, 1);
        check(unit.animation._currentframe == 2, "frame before stage 2 stays stage 1");
        ticks(unit, 1);
        check(unit.animation._currentframe == 3, "stage 2 threshold is inclusive");
        ticks(unit, 2);
        check(unit.animation._currentframe == 3, "frame before stage 3 stays stage 2");
        ticks(unit, 1);
        check(unit.animation._currentframe == 1 && shots.length == 1 && shots[0].samChargeStage === 3,
            "stage 3 threshold is inclusive and auto-fires immediately");
        release(unit);
        check(shots.length == 1 && unit.长枪.value.shot === 1,
            "release after the auto shot adds no extra shell");
        expectShot(0, 3, 253, 32, 19, 2000, 12, "XML string tuning");
    }

    private static function testReload():Void {
        var unit:MovieClip = fixture(true, 1, 1);
        press(unit, true);
        check(unit.attackCalls == 1 && unit.man.startCalls == 1 && unit.man.换弹标签, "empty magazine enters native reload through original attack");
        check(shots.length == 0 && unit.animation._currentframe == 1 && spending == 0, "empty press leaves visual idle and pays at reload commit");
        release(unit);
        ReloadManager.reloadMagazine(unit.man, unit, _root);
        ReloadManager.finishReload(unit.man);
        check(unit.长枪.value.shot === 0 && spending == 1, "native reload commits one pack");

        press(unit, false);
        release(unit);
        check(shots.length == 1 && unit._semiLock_keepshooting, "first charged shot arms the standard semi-auto lock");
        ticks(unit, 10);
        press(unit, true);
        check(unit.man.换弹标签 && shots.length == 1, "empty press reaches reload even while the semi-auto budget is live");
        ticks(unit, 1);
        check(unit.animation._currentframe == 1 && shots.length == 1, "held fire during reload does not arm a charge");
        release(unit);
        ReloadManager.reloadMagazine(unit.man, unit, _root);
        ReloadManager.finishReload(unit.man);
        press(unit, false);
        release(unit);
        ticks(unit, 28);
        check(shots.length == 2 && spending == 2 && unit.长枪.value.shot === 1, "second charge commits after reload and native cooldown");
        check(unit.动作A === false && unit.animation._currentframe == 1, "second discharge leaves the input and dressup idle");
        expectShot(1, 1, 101, 18, 3, 900, 8, "second charge after reload");

        unit = fixture(true, 2, 1);
        unit.man.开始换弹();
        check(unit.man.换弹标签 && spending == 0, "loaded magazine can enter normal manual reload");
        press(unit, true);
        check(!unit.man.换弹标签 && unit.attackCalls == 1 && unit.man.startCalls == 1 && unit.animation._currentframe == 1,
            "fresh press during reload preserves the native interrupt path without arming a charge");
        release(unit);
        check(shots.length == 1 && unit.长枪.value.shot == 2 && spending == 0,
            "reload interrupted by fire commits one shot without spending a reload pack");
        expectShot(0, 1, 101, 18, 3, 900, 8, "native interrupt shot");
    }

    private static function testAborts():Void {
        var cases:Array = ["switch", "knockdown", "death", "reload", "reload generation", "combat admission", "world identity", "pause"];
        for (var i:Number = 0; i < cases.length; i++) {
            var unit:MovieClip = fixture(true, 2, 1);
            press(unit, false);
            ticks(unit, 24);
            if (i == 0) unit.攻击模式 = "手枪";
            else if (i == 1) unit.倒地 = true;
            else if (i == 2) unit.hp = 0;
            else if (i == 3) unit.man.开始换弹();
            else if (i == 4) ReloadManager.bumpReloadGeneration(unit.man);
            else if (i == 5) _root.gameworld.__combatAdmitted = false;
            else if (i == 6) _root.gameworld.__stageReturnWorldIdentity = {};
            else _root.暂停 = true;
            ticks(unit, 1);
            check(unit.animation._currentframe == 1 && shots.length == 0, "abort while held on " + cases[i]);
            release(unit);
            _root.暂停 = false;
            _root.gameworld.__combatAdmitted = true;
            unit.攻击模式 = "长枪";
            unit.hp = 100;
            unit.倒地 = false;
            if (i == 3) ReloadManager.finishReload(unit.man);
            ticks(unit, 2);
            check(shots.length == 0 && unit.长枪.value.shot == 1 && !unit._semiLock_keepshooting,
                "aborted release spends no ammo or lock on " + cases[i]);
            press(unit, true);
            release(unit);
            check(shots.length == 1 && shots[0].samChargeStage === 1 && unit.动作A === false,
                "fresh tap after " + cases[i]);
        }
    }

    private static function passiveInput(unit:MovieClip):Object {
        return {passiveActive:true, actor:unit, actorInc:1, epoch:4, cancelSerial:0, configInc:0,
            held:0, released:0, getKeyboardEpoch:function():Number { return this.epoch; },
            isCurrentActor:function(owner:Object):Boolean { return owner === this.actor; },
            isInputCurrent:function(epoch:Number, cancelSerial:Number, configInc:Number):Boolean {
                return this.epoch === epoch && this.cancelSerial === cancelSerial && this.configInc === configInc;
            }, getActorPress:function(owner:Object, keyCode:Number):Number {
                return owner === this.actor && keyCode == owner.A键 ? this.held : 0;
            }, wasActorPressReleased:function(owner:Object, keyCode:Number, pressId:Number):Boolean {
                return owner === this.actor && keyCode == owner.A键 && this.released === pressId;
            }};
    }

    private static function testPassiveInput():Void {
        var unit:MovieClip = fixture(true, 1, 0);
        unit.A键 = 74;
        var input:Object = _root.GameInput = passiveInput(unit);
        input.held = 1;
        press(unit, false);
        ticks(unit, 25);
        input.held = 0;
        input.cancelSerial++;
        release(unit);
        check(shots.length == 0 && unit.animation._currentframe == 1, "passive cancellation is not a release");

        input.held = 2;
        press(unit, false);
        input.epoch++;
        input.held = 0;
        input.released = 2;
        release(unit);
        check(shots.length == 0 && unit.animation._currentframe == 1, "passive release from a prior keyboard epoch is discarded");

        input.held = 3;
        press(unit, false);
        input.held = 0;
        release(unit);
        check(shots.length == 0 && unit.animation._currentframe == 1, "passive level loss needs a matching release receipt");

        input.held = 4;
        press(unit, false);
        input.held = 0;
        input.released = 4;
        release(unit);
        check(shots.length == 1, "fresh passive one-frame tap commits once");
        expectShot(0, 1, 101, 18, 3, 900, 8, "passive stage 1");
    }

    private static function testCadence():Void {
        var unit:MovieClip = fixture(true, 2, 0);
        press(unit, false);
        release(unit);
        press(unit, false);
        release(unit);
        check(shots.length == 1 && unit._semiLock_keepshooting && unit.animation._currentframe == 1,
            "second tap releases to idle while native cooldown defers dispatch");
        ticks(unit, 20);
        check(shots.length == 1 && unit.长枪.value.shot === 1, "buffered release cannot bypass minimum fire interval");
        ticks(unit, 9);
        check(shots.length == 2 && shots[1].samChargeStage == 1 && unit.动作A === false, "buffered tap fires after native cooldown");

        unit = fixture(true, 2, 0);
        press(unit, false);
        release(unit);
        press(unit, false);
        release(unit);
        unit.攻击模式 = "手枪";
        ticks(unit, 1);
        unit.攻击模式 = "长枪";
        ticks(unit, 30);
        check(shots.length == 1 && unit.长枪.value.shot === 1, "weapon switch discards a buffered release before the rate gate opens");

        unit = fixture(true, 3, 0);
        unit.被动技能.枪械师.启用 = true;
        press(unit, false);
        unit.动作A = false;
        _root.帧计时器.当前帧数++;
        _root.server.gameFrame++;
        _root.server.gameFrameAdvanced = true;
        unit.__sam4SbcCannon.tick();
        // Run the next press before the cooldown wheel has sampled the released flag.
        press(unit, false);
        check(unit._gunslingerChain_keepshooting != null, "new hold arrives before the gunslinger release poll");
        ticks(unit, 49);
        check(shots.length == 2 && unit.长枪.value.shot === 2 && shots[1].samChargeStage === 3,
            "held full charge auto-fires stage 3 through the gunslinger lane");
        release(unit);
        ticks(unit, 34);
        check(shots.length == 2 && unit.长枪.value.shot === 2 && unit.动作A === false,
            "release after the gunslinger auto shot adds no second shell");
        expectShot(1, 3, 227, 30, 15, 1800, 12, "gunslinger full charge");
    }

    private static function testBypasses():Void {
        var unit:MovieClip = fixture(true, 2, 0);
        unit.突击者之眼数 = 0;
        check(BorrowedLongGunShot.run(unit, "动作A", "eye") === false, "unfunded borrowed fire is denied by its original gate");
        unit.突击者之眼数 = 1;
        check(BorrowedLongGunShot.run(unit, "动作A", "eye"), "funded borrowed fire reaches the native path without charging");
        check(shots.length == 1 && shots[0].子弹速度 === 13 && shots[0].samChargeStage == undefined
            && unit.animation._currentframe == 1 && unit.动作A === false, "borrowed projectile and restored action flag remain authoritative");

        unit = fixture(false, 1, 0);
        press(unit, true);
        check(unit.攻击 === attack && shots.length == 1 && unit.长枪.value.shot === 1, "mercenary fires directly on press");
        expectShot(0, 1, 101, 18, 3, 900, 8, "mercenary stage 1");
    }

    private static function testTapAcrossUnreadyPose():Void {
        var unit:MovieClip = fixture(true, 1, 0);
        unit.状态 = "长枪跑";
        delete unit.man.开始射击;
        unit.动作A = true;
        ticks(unit, 1);
        check(shots.length == 0 && unit.animation._currentframe == 2, "one-frame tap arms while the shooting pose is unready");
        release(unit);
        check(shots.length == 0 && unit.animation._currentframe == 1, "tap is latched while waiting for the native start method");
        unit.状态 = "长枪行走";
        pose(unit);
        unit.dispatcher.publish("长枪_引用", unit);
        ticks(unit, 1);
        check(shots.length == 1 && unit.长枪.value.shot === 1, "new upper body commits the original one-frame tap");
        expectShot(0, 1, 101, 18, 3, 900, 8, "tap across a pose rebuild");
    }

    private static function testPoseAndCleanup():Void {
        var unit:MovieClip = fixture(true, 1, 0);
        var oldMan:MovieClip = unit.man;
        var firstVisual:Object = unit.animation;
        press(unit, false);
        ticks(unit, 24);
        var newVisual:Object = pose(unit);
        var newStart:Function = unit.man.开始射击;
        unit.dispatcher.publish("长枪_引用", unit);
        check(firstVisual._currentframe == 1 && newVisual._currentframe == 3, "placement replays charge on the new cannon and resets the old one");
        check(oldMan.开始射击 === unit.originalStart && unit.man.开始射击 !== newStart, "start hook transfers to the current upper body");
        unit.man.开始射击();
        check(shots.length == 0 && unit.man.startCalls == 0, "rebuilt upper body still suppresses immediate fire");
        release(unit);
        expectShot(0, 2, 157, 24, 7, 1350, 10, "pose change preserves stage 2");
        var registration:Object = unit.生命周期函数列表[0];
        registration.动作(registration.额外参数);
        check(unit.攻击 === attack && unit.长枪射击 === WeaponFireCore.LONG_GUN_SHOOT && unit.man.开始射击 === newStart,
            "lifecycle cleanup restores all three owned hooks");
        check(unit.__sam4SbcCannon == undefined && unit.sbcRef.sbcCannonController == undefined
            && unit.dispatcher.placementUnsubscribed && newVisual._currentframe == 1, "cleanup removes controller, listener and charge visual");

        unit = fixture(true, 1, 0);
        var oldRegistration:Object = unit.生命周期函数列表[0];
        Sam4SbcCannonController.initialize(unit.sbcRef, {});
        var liveController:Object = unit.__sam4SbcCannon;
        oldRegistration.动作(oldRegistration.额外参数);
        check(liveController != null && unit.__sam4SbcCannon === liveController && unit.攻击 !== attack,
            "cleanup from an earlier lifecycle cannot remove the new controller");
        press(unit, true);
        var controller:Sam4SbcCannonController = unit.__sam4SbcCannon;
        var replacement:Function = function():Void {};
        unit.攻击 = unit.长枪射击 = unit.man.开始射击 = replacement;
        controller.dispose();
        controller.dispose();
        check(unit.攻击 === replacement && unit.长枪射击 === replacement && unit.man.开始射击 === replacement,
            "idempotent cleanup preserves newer bindings");
        check(unit.动作A === true && unit.animation._currentframe == 1 && shots.length == 0,
            "dispose while held resets the visual without firing or changing player input");
    }
}
