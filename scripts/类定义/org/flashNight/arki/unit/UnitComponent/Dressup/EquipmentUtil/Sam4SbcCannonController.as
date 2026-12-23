import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.audio.Sam4SbcSoundVoice;
import org.flashNight.arki.render.Sam4SbcFlameVisual;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import org.flashNight.arki.unit.Action.Shoot.ReloadManager;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupSubscriber;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4PierceDetonate;

/** 主角蓄力和炮弹的逐发投影。射击、装填和射速仍由原射击链路提交。 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4SbcCannonController {
    private static var CANNONBALL:String = "SBC穿刺铀制炮弹";
    private static var VISUAL_LABELS:Array = ["idle", "charge1", "charge2", "charge3"];

    private var ref:Object;
    private var unit:MovieClip;
    private var equipment:Object;
    private var dispatcher:Object;
    private var active:Boolean;
    private var oldAttack:Function;
    private var wrappedAttack:Function;
    private var oldFire:Function;
    private var wrappedFire:Function;
    private var startBinding:Object;
    private var pauseSubscription:String;
    private var visualSkin:MovieClip;
    private var visualIdentity:Object;

    private var stage2Frames:Number;
    private var stage3Frames:Number;
    private var stages:Array;
    private var charging:Boolean;
    private var chargeFrames:Number;
    private var chargeStage:Number;
    private var lastChargeFrame:Number;
    private var waitForRelease:Boolean;
    private var pressFloor:Number;
    private var gesture:Object;
    private var pendingShot:Object;
    private var committing:Boolean;
    private var forwardingReload:Boolean;
    private var chargeVoice:Sam4SbcSoundVoice;
    private var holsterSkin:MovieClip;
    private var holsterIdentity:Object;
    private var holsterBase:Object;
    private var holsterState:String;
    // 满蓄自动开火后仍按住按键：同一按压续蓄的新手势在松键时静默取消，避免再打出一发一档弹。
    private var autoChain:Boolean;
    private var autoChainPress:Number;
    // 满蓄自动开火的载荷尚未成功提交时，后续帧继续重试。
    private var autoPending:Boolean;

    public static function initialize(ref:Object, param:Object):Void {
        if (ref.gunBinding != null && ref.装备类型 != "长枪") {
            ref.sbcStageOne = makeStage(param || {}, 1, 1, 18, 3, 900, 1);
            org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.configureShot(ref, prepareDualStage);
            return;
        }
        var previous:Sam4SbcCannonController = ref.自机.__sam4SbcCannon;
        if (previous != null) previous.dispose();
        ref.sbcCannonController = new Sam4SbcCannonController(ref, param || {});
    }

    public function Sam4SbcCannonController(ownerRef:Object, param:Object) {
        ref = ownerRef;
        unit = ref.自机;
        equipment = unit.长枪;
        dispatcher = unit.dispatcher;
        active = true;
        charging = committing = forwardingReload = false;
        chargeFrames = chargeStage = 0;
        waitForRelease = !!unit.动作A;
        pressFloor = ref.inputPressFloor || 0;
        autoChain = false;
        autoChainPress = -1;
        autoPending = false;

        stage2Frames = Math.max(2, Math.ceil(readNumber(param.stage2Frames, 21, 1)));
        stage3Frames = Math.max(stage2Frames + 1, Math.ceil(readNumber(param.stage3Frames, 45, 1)));
        stages = [null,
            makeStage(param, 1, 1, 18, 3, 900, 1),
            makeStage(param, 2, 1.55, 24, 7, 1350, 1.25),
            makeStage(param, 3, 2.25, 30, 15, 1800, 1.5)];

        unit.__sam4SbcCannon = this;
        oldFire = unit.长枪射击;
        if (typeof oldFire == "function") {
            wrappedFire = bindFire(this, oldFire);
            unit.长枪射击 = wrappedFire;
        }
        if (ref.是否为主角) {
            oldAttack = unit.攻击;
            if (typeof oldAttack == "function") {
                wrappedAttack = bindPrimary(this, oldAttack, null);
                unit.攻击 = wrappedAttack;
            }
            DressupSubscriber.onPlacement(unit, "长枪_引用", onPlacement, this);
            PauseManager.install();
            pauseSubscription = PauseManager.subscribe(onPause, this);
            onPlacement();
        }
        ref.生命周期函数列表.push({动作:cleanup, 额外参数:this});
    }

    private static function readNumber(value, fallback:Number, minimum:Number):Number {
        var parsed:Number = Number(value);
        return value != null && String(value) != "" && isFinite(parsed) && parsed >= minimum ? parsed : fallback;
    }

    private static function makeStage(param:Object, stage:Number, mult:Number, velocity:Number,
            pierceLimit:Number, timeoutMs:Number, knockbackMult:Number):Object {
        var key:String = "stage" + stage;
        return {stage:stage, powerMult:readNumber(param[key + "PowerMult"], mult, 0),
            velocity:readNumber(param[key + "Velocity"], velocity, 0),
            pierceLimit:Math.floor(readNumber(param[key + "PierceLimit"], pierceLimit, 0)),
            timeoutMs:readNumber(param[key + "TimeoutMs"], timeoutMs, 0), knockbackMult:knockbackMult};
    }

    private static function bindPrimary(self:Sam4SbcCannonController, original:Function, binding:Object):Function {
        return function(request:Object) {
            if (binding != null && (self.startBinding !== binding || this !== self.unit.man)) {
                return original.call(this, request);
            }
            return self.requestPrimary(this, original, request);
        };
    }

    private static function bindFire(self:Sam4SbcCannonController, original:Function):Function {
        return function(muzzle:MovieClip, props:Object):Boolean {
            return self.processShot(this, original, muzzle, props);
        };
    }

    private function ownsEquipment():Boolean {
        return active && unit.__sam4SbcCannon === this && unit.长枪 === equipment
            && unit.version === ref.版本号 && unit.dispatcher === dispatcher;
    }

    private function combatReady():Boolean {
        return !_root.暂停 && unit.hp > 0 && !unit.倒地 && !ShootCore.isPresentationControlled(unit)
            && _root.gameworld.__stageIntroExecutionHeld !== true;
    }

    private function hasAmmo():Boolean {
        // value.shot 是总余弹的旧口径，负数也可能是合法的额外弹药。
        return unit.长枪弹匣容量 - equipment.value.shot > 0;
    }

    private function requestPrimary(receiver:Object, original:Function, request:Object) {
        if (!ownsEquipment() || request != null || unit.__borrowedLongGunShot != null || committing || forwardingReload) {
            return original.call(receiver, request);
        }
        if (unit.攻击模式 != "长枪") {
            cancelCharge();
            return original.call(receiver, request);
        }
        if (!combatReady()) {
            cancelCharge();
            return;
        }
        if (unit.man.换弹标签) {
            // 新按压由原装填链裁决是否可打断。装填开始前的蓄力已失效。
            forwardingReload = gesture == null && !waitForRelease;
            cancelCharge();
            try {
                return original.call(receiver, request);
            } finally {
                forwardingReload = false;
            }
        }
        if (!hasAmmo()) {
            cancelCharge();
            return original.call(receiver, request);
        }
        if (!unit.动作C) beginCharge();
    }

    private function observeStart():Void {
        // 持枪站/走时间轴直接调用 man.开始射击。新上身会由 ShootInitCore 重绑它。
        var man:MovieClip = unit.man;
        var original:Function = man.开始射击;
        if (unit.攻击模式 == "长枪" && startBinding != null && man === startBinding.man
                && original === startBinding.wrapper) return;
        releaseStart();
        if (unit.攻击模式 != "长枪" || typeof original != "function") return;
        var binding:Object = {man:man, original:original};
        binding.wrapper = bindPrimary(this, original, binding);
        startBinding = binding;
        man.开始射击 = binding.wrapper;
    }

    private function releaseStart():Void {
        var binding:Object = startBinding;
        if (binding == null) return;
        if (binding.man.开始射击 === binding.wrapper) binding.man.开始射击 = binding.original;
        startBinding = null;
    }

    private function beginCharge():Void {
        if (gesture != null || !unit.动作A) return;
        var input:Object = _root.GameInput;
        var passive:Boolean = input.passiveActive === true;
        var press:Number = passive ? input.getActorPress(unit, unit.A键) : 0;
        if (passive ? !(press > pressFloor) : waitForRelease) return;
        if (passive) pressFloor = press;

        // 自动开火后同一次按压续蓄的链式手势：松键时取消，不再补发一档弹。
        var chained:Boolean = autoChain && (!passive || press === autoChainPress);
        if (passive && !chained) { autoChain = false; autoChainPress = -1; }
        gesture = {world:StageReturnFlow.worldIdentity(_root.gameworld), start:startIdentity(),
            reloadGeneration:ReloadManager.getReloadGeneration(unit.man), input:passive ? input : null,
            key:unit.A键, press:press, actorInc:input.actorInc, epoch:passive ? input.getKeyboardEpoch() : 0,
            cancelSerial:input.cancelSerial, configInc:input.configInc, autoChain:chained};
        charging = true;
        chargeFrames = chargeStage = 1;
        lastChargeFrame = EnhancedCooldownWheel.nowGameFrame();
        startChargeSound();
        syncVisual();
    }

    private function startIdentity():Function {
        var start:Function = unit.man.开始射击;
        return startBinding != null && start === startBinding.wrapper ? startBinding.original : start;
    }

    private function gestureCurrent():Boolean {
        if (gesture == null || gesture.world !== StageReturnFlow.worldIdentity(_root.gameworld)) return false;
        var input:Object = _root.GameInput;
        if (input.passiveActive === true) {
            if (gesture.input !== input || gesture.key !== unit.A键 || gesture.actorInc !== input.actorInc
                    || !input.isCurrentActor(unit)
                    || !input.isInputCurrent(gesture.epoch, gesture.cancelSerial, gesture.configInc)) return false;
        } else if (gesture.input != null) return false;

        // 正常站/走重建可延续按压。原上身换弹代次变化时，即使标签已清也取消。
        var start:Function = startIdentity();
        var generation:Number = ReloadManager.getReloadGeneration(unit.man);
        if (start === gesture.start) return generation === gesture.reloadGeneration;
        gesture.start = start;
        gesture.reloadGeneration = generation;
        return true;
    }

    public function tick():Void {
        if (!ownsEquipment()) { dispose(); return; }
        Sam4SbcFlameVisual.rememberBodyHeight(unit);
        syncHolster();
        if (!ref.是否为主角) return;
        observeStart();
        if (!_root.暂停 && !unit.动作A) { waitForRelease = false; autoChain = false; autoChainPress = -1; }
        if (unit.攻击模式 != "长枪" || !combatReady() || unit.动作C || unit.man.换弹标签 || !hasAmmo()) {
            cancelCharge();
            return;
        }
        if (gesture == null) {
            // 跑姿切换可先卸载控制块，令本帧没有开始射击调用。保留已投影的一帧按压。
            // 满蓄自动开火后的连续发射：按住期间即使处于其它长枪姿态也立即续蓄下一发；
            // 续蓄只在新的有效帧推进后才开始，同一帧重复 tick 不会重播蓄力起音。
            var state:String = unit.状态;
            var chainedRecharge:Boolean = autoChain && unit.动作A && unit.__borrowedLongGunShot == null
                && _root.server.gameFrameAdvanced === true
                && state != null && state.indexOf("长枪") == 0;
            if (unit.动作A && unit.__borrowedLongGunShot == null
                    && (state == "长枪站立" || state == "长枪行走" || state == "长枪跑" || chainedRecharge)) beginCharge();
            return;
        }
        if (!gestureCurrent()) { cancelCharge(); return; }

        if (autoPending) {
            if (pendingShot == null) {
                autoPending = false;
            } else {
                tryCommitHeld();
                if (pendingShot == null) autoPending = false;
                return;
            }
        }

        if (charging) {
            var held:Boolean = !!unit.动作A;
            var input:Object = gesture.input;
            if (input != null && input.getActorPress(unit, gesture.key) !== gesture.press) {
                if (!input.wasActorPressReleased(unit, gesture.key, gesture.press)) { cancelCharge(); return; }
                held = false;
            } else if (input != null && !held) { cancelCharge(); return; }
            if (held) {
                var frame:Number = EnhancedCooldownWheel.nowGameFrame();
                if (_root.server.gameFrameAdvanced === true && frame !== lastChargeFrame) {
                    lastChargeFrame = frame;
                    chargeFrames++;
                    chargeStage = chargeFrames < stage2Frames ? 1 : (chargeFrames < stage3Frames ? 2 : 3);
                }
                if (chargeStage == 3 && chargeFrames >= stage3Frames) {
                    autoFire();
                    return;
                }
                syncVisual();
                return;
            }
            pendingShot = stages[chargeStage];
            clearChargeVisual();
            if (gesture.autoChain == true) { cancelCharge(); return; }
        }
        commitRelease();
    }

    /** 同一次按压续蓄：autoChain 标记松键时静默取消而非补发一档弹。 */
    private function allowHeldRecharge():Void {
        waitForRelease = false;
        var input:Object = _root.GameInput;
        if (input == null || input.passiveActive !== true) return;
        var press:Number = 0;
        try { press = Number(input.getActorPress(unit, unit.A键)); } catch (ePress:Error) { press = 0; }
        if (isFinite(press) && press > 0) pressFloor = press - 1;
    }

    /** 松手提交路径要求 unit.动作A 为假；自动开火时按键仍被按住，暂借该门提交同一发载荷。 */
    private function tryCommitHeld():Boolean {
        var held:Boolean = (unit.动作A == true);
        unit.动作A = false;
        try {
            commitRelease();
        } catch (eCommit:Error) {
        } finally {
            if (unit.dispatcher === dispatcher) unit.动作A = held;
        }
        return pendingShot == null;
    }

    /** 移除主手半自动锁：发射后 ShootCore 为 singleshoot 武器布防，只在看到按键松开后才解锁；
     *  满蓄自动开火时按键仍按住，不清理会让后续连发全部被拒。 */
    private static function releaseSemiLock(core:Object):Void {
        if (core == null) return;
        var wheel:Object = null;
        try { wheel = EnhancedCooldownWheel.I(); } catch (e0:Error) { wheel = null; }
        if (wheel == null) return;
        var params:Object = ShootCore.primaryParams;
        var taskName:String = (params != null && params.taskName != null)
            ? String(params.taskName) : "keepshooting";
        var lockProp:String = "_semiLock_" + taskName;
        // CS6 会检查字面量下标的私有访问。这里只清理本次续蓄对应的主手锁。
        if (core[lockProp] !== undefined || core[lockProp + "_owner"] !== undefined) {
            var owner:Object = core[lockProp + "_owner"];
            if (owner != null) {
                try { if (owner.pendingId != null) wheel.removeTask(owner.pendingId); } catch (e2:Error) {}
                try { if (owner.pollId != null) wheel.removeTask(owner.pollId); } catch (e3:Error) {}
            }
            delete core[lockProp + "_owner"];
            var val = core[lockProp];
            if (val != null) {
                if (typeof val == "number") {
                    try { wheel.removeTask(val); } catch (e4:Error) {}
                }
                delete core[lockProp];
            }
        }
    }

    /** 满蓄立即自动开火（三档），不等待松键；按住则续蓄下一发，松开则静默收尾。 */
    private function autoFire():Void {
        if (committing || pendingShot != null) return;
        var stage:Object = stages[3];
        if (stage == null) stage = stages[stages.length - 1];
        if (stage == null) return;
        releaseSemiLock(unit);
        pendingShot = stage;
        clearChargeVisual();
        waitForRelease = false;
        allowHeldRecharge();
        var heldNow:Boolean = (unit.动作A == true);
        autoChain = heldNow;
        autoChainPress = -1;
        if (heldNow) {
            var gi:Object = _root.GameInput;
            if (gi != null && gi.passiveActive === true) {
                try { autoChainPress = Number(gi.getActorPress(unit, unit.A键)); } catch (e5:Error) { autoChainPress = -1; }
            }
        }
        tryCommitHeld();
        autoPending = pendingShot != null;
    }

    private function commitRelease():Void {
        if (committing || pendingShot == null || unit.动作A || unit.主手射击中 || unit.__borrowedLongGunShot != null
                || typeof unit.攻击 != "function" || typeof unit.man.开始射击 != "function") return;
        // ShootCore 只在同步开火调用中需要动作 A。松键、半自动锁和射速任务仍由核心观察与更新。
        var previousAction = unit.动作A;
        var returned:Boolean = false;
        committing = true;
        unit.动作A = true;
        try {
            unit.攻击();
            returned = true;
        } finally {
            if (unit.dispatcher === dispatcher && unit.动作A === true) unit.动作A = previousAction;
            committing = false;
            if (!returned) cancelCharge();
        }
    }

    private static function prepareDualStage(ref:Object, muzzle:MovieClip, props:Object):Object {
        return props.子弹种类 == CANNONBALL ? {props:stagePayload(props, ref.sbcStageOne)} : null;
    }

    private static function stagePayload(props:Object, stage:Object):Object {
        var shot:Object = _root.对象浅拷贝(props);
        shot.子弹威力 = Math.round(shot.子弹威力 * stage.powerMult);
        shot.子弹速度 = stage.velocity;
        if (stage.knockbackMult != 1 && isFinite(shot.水平击退速度)) shot.水平击退速度 *= stage.knockbackMult;
        Sam4PierceDetonate.attachToProps(shot, stage.pierceLimit, stage.timeoutMs, stage.stage);
        // 二/三档冲伤由SBC专用manager合入一次直击；真伤插件不追加冲伤，
        // 避免普通Calculator的真伤盾路由把魔法分量也升级成无视盾。见#462裁决。
        return shot;
    }

    private function processShot(receiver:Object, original:Function, muzzle:MovieClip, props:Object):Boolean {
        if (!ownsEquipment() || unit.__borrowedLongGunShot != null) return original.call(receiver, muzzle, props);
        if (props.子弹种类 != CANNONBALL) return original.call(receiver, muzzle, props);
        var stage:Object = stages[1];
        var claimed:Object = null;
        if (ref.是否为主角 && unit.攻击模式 == "长枪") {
            if (committing && pendingShot != null && combatReady() && !unit.man.换弹标签 && gestureCurrent()) {
                // 暂领载荷阻断同步重入；只有实际发射成功才销毁手势。
                stage = pendingShot;
                claimed = gesture;
                pendingShot = null;
            } else if (!forwardingReload) {
                // 兜住刚重建尚未挂钩的上身，以及 ShootCore 自己调度的连射。
                if (!committing && combatReady() && !unit.动作C && !unit.man.换弹标签 && hasAmmo()) beginCharge();
                unit.__pendingFireInterval = 0;
                return false;
            }
        }
        var fired:Boolean = original.call(receiver, muzzle, stagePayload(props, stage));
        if (claimed != null && gesture === claimed && ownsEquipment()) {
            if (fired) gesture = null;
            else pendingShot = stage;
        }
        return fired;
    }

    private function startChargeSound():Void {
        if (chargeVoice == null || !chargeVoice.isAvailable()) {
            if (chargeVoice != null) chargeVoice.dispose();
            // Unit survives normal upper-body/skin placement changes.
            chargeVoice = new Sam4SbcSoundVoice(unit, "Sam4CannonChargeFull", false, 1);
        }
        if (!chargeVoice.start()) ref.sbcAudioFailure = chargeVoice.getFailure();
        else delete ref.sbcAudioFailure;
    }

    private function onPlacement():Void {
        if (!ownsEquipment()) return;
        observeStart();
        syncVisual();
        syncHolster();
    }

    private function syncVisual():Void {
        var skin:MovieClip = unit.长枪_引用;
        var placement:Object = unit.dressupRegistry["长枪_引用@装扮"].identity;
        if (placement == null || skin.__dressupPlacementIdentity !== placement || !skin._parent) return;
        if (charging && skin._parent._parent._parent !== unit.man) return;
        if (visualIdentity !== placement) {
            resetVisual();
            visualSkin = skin;
            visualIdentity = placement;
        }
        var animation:MovieClip = skin.动画;
        if (animation && animation._currentframe != chargeStage + 1) animation.gotoAndStop(VISUAL_LABELS[chargeStage]);
    }

    private function resetVisual():Void {
        if (visualIdentity != null && visualSkin.__dressupPlacementIdentity === visualIdentity) {
            var animation:MovieClip = visualSkin.动画;
            if (animation && animation._currentframe != 1) animation.gotoAndStop("idle");
        }
        visualSkin = null;
        visualIdentity = null;
    }

    /** Back placement is a pose-edge projection, never a second skeletal/frame driver. */
    private function syncHolster():Void {
        var skin:MovieClip = unit.长枪_引用;
        var placement:Object = unit.dressupRegistry["长枪_引用@装扮"].identity;
        var state:String = unit.状态;
        if (unit.长枪.value.dressup != "枪-长枪-Antigravity-SBC大炮"
                || placement == null || skin.__dressupPlacementIdentity !== placement || skin._parent == null) {
            resetHolster();
            return;
        }
        if (holsterIdentity === placement && holsterSkin === skin && holsterState === state) return;
        resetHolster();
        // Held placement stays under the authored rig. The historical correction is back-only.
        if (state == null || state.indexOf("长枪") > -1) return;
        var pose:Object = solveHolster(unit, skin);
        if (pose == null) return;
        holsterSkin = skin;
        holsterIdentity = placement;
        holsterState = state;
        holsterBase = {x:skin._x, y:skin._y, rotation:skin._rotation, sx:skin._xscale, sy:skin._yscale};
        skin.__sam4SbcHolsterOwner = this;
        skin._x = pose.x;
        skin._y = pose.y;
        skin._rotation = pose.rotation;
        skin._xscale = pose.sx;
        skin._yscale = pose.sy;
    }

    /** Author measurements, solved in unit space; three probes only on placement/pose edges. */
    private static function solveHolster(actor:Object, skin:Object):Object {
        var height:Number = Number(actor.man._height);
        if (!(height > 20)) height = Number(actor._height);
        if (!(height > 20) || !isFinite(height)) return null;
        var art:Number = 336.5;
        var width:Number = Number(skin._width);
        var scale:Number = Number(skin._xscale) / 100;
        if (width > 20 && scale > 0.01 && isFinite(width) && isFinite(scale)) art = width / scale;
        var k:Number = 0.4855 * height / art;
        if (!(k > 0.02) || !(k < 4)) return null;
        var parent:Object = skin._parent;
        if (parent == null || typeof parent.localToGlobal != "function"
                || typeof actor.globalToLocal != "function") return null;
        var p:Object = {x:0, y:0};
        var px:Object = {x:100, y:0};
        var py:Object = {x:0, y:100};
        parent.localToGlobal(p); actor.globalToLocal(p);
        parent.localToGlobal(px); actor.globalToLocal(px);
        parent.localToGlobal(py); actor.globalToLocal(py);
        var a:Number = (px.x-p.x)/100;
        var b:Number = (px.y-p.y)/100;
        var c:Number = (py.x-p.x)/100;
        var d:Number = (py.y-p.y)/100;
        var det:Number = a*d-b*c;
        if (!isFinite(det) || Math.abs(det) < 0.000001) return null;
        var angle:Number = -91.1 * Math.PI / 180;
        var cs:Number = Math.cos(angle);
        var sn:Number = Math.sin(angle);
        var ta:Number = k*cs;
        var tb:Number = k*sn;
        var tc:Number = k*sn;
        var td:Number = -k*cs;
        var la:Number = (d*ta-c*tb)/det;
        var lb:Number = (a*tb-b*ta)/det;
        var lc:Number = (d*tc-c*td)/det;
        var ld:Number = (a*td-b*tc)/det;
        var areaScale:Number = Math.sqrt(Math.abs(la*ld-lb*lc));
        if (!isFinite(areaScale) || !(areaScale > 0.05) || !(areaScale < 6)) return null;
        var sx:Number = Math.sqrt(la*la+lb*lb);
        var sy:Number = (la*ld-lb*lc)/sx;
        var tx:Number = (-0.0609-0.07)*height-p.x;
        var ty:Number = -0.5394*height-p.y;
        return {x:(d*tx-c*ty)/det, y:(a*ty-b*tx)/det,
            rotation:Math.atan2(lb,la)*180/Math.PI, sx:sx*100, sy:sy*100};
    }

    private function resetHolster():Void {
        if (holsterIdentity != null && holsterSkin.__dressupPlacementIdentity === holsterIdentity
                && holsterSkin.__sam4SbcHolsterOwner === this && holsterSkin._parent != null) {
            holsterSkin._x = holsterBase.x;
            holsterSkin._y = holsterBase.y;
            holsterSkin._rotation = holsterBase.rotation;
            holsterSkin._xscale = holsterBase.sx;
            holsterSkin._yscale = holsterBase.sy;
            delete holsterSkin.__sam4SbcHolsterOwner;
        }
        holsterSkin = null;
        holsterIdentity = holsterBase = null;
        holsterState = null;
    }

    private function clearChargeVisual():Void {
        charging = false;
        chargeFrames = chargeStage = 0;
        if (chargeVoice != null) chargeVoice.stop();
        resetVisual();
    }

    private function cancelCharge():Void {
        if (charging || unit.动作A) waitForRelease = true;
        var input:Object = _root.GameInput;
        if (input.passiveActive === true) {
            var press:Number = input.getActorPress(unit, unit.A键);
            if (press > pressFloor) pressFloor = press;
        }
        gesture = pendingShot = null;
        autoPending = false;
        clearChargeVisual();
    }

    private function onPause(paused:Boolean):Void {
        // 暂停会把动作 A 的投影清零，不能将它当作有效松键。
        if (paused && ownsEquipment()) cancelCharge();
    }

    public function dispose():Void {
        if (!active) return;
        active = false;
        gesture = pendingShot = null;
        autoPending = false;
        autoChain = false;
        autoChainPress = -1;
        clearChargeVisual();
        if (chargeVoice != null) {
            chargeVoice.dispose();
            chargeVoice = null;
        }
        resetHolster();
        releaseStart();
        if (wrappedAttack != null && unit.攻击 === wrappedAttack) unit.攻击 = oldAttack;
        if (wrappedFire != null && unit.长枪射击 === wrappedFire) unit.长枪射击 = oldFire;
        if (unit.__sam4SbcCannon === this) delete unit.__sam4SbcCannon;
        if (ref.sbcCannonController === this) delete ref.sbcCannonController;
        if (pauseSubscription != null) {
            dispatcher.unsubscribe("长枪_引用", onPlacement, this);
            PauseManager.unsubscribe(pauseSubscription);
        }
    }

    private static function cleanup(controller:Sam4SbcCannonController):Void { controller.dispose(); }
}
