import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.scene.StageReturnFlow;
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
    private var chargeSoundFrames:Number;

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

        gesture = {world:StageReturnFlow.worldIdentity(_root.gameworld), start:startIdentity(),
            reloadGeneration:ReloadManager.getReloadGeneration(unit.man), input:passive ? input : null,
            key:unit.A键, press:press, actorInc:input.actorInc, epoch:passive ? input.getKeyboardEpoch() : 0,
            cancelSerial:input.cancelSerial, configInc:input.configInc};
        charging = true;
        chargeFrames = chargeStage = 1;
        lastChargeFrame = EnhancedCooldownWheel.nowGameFrame();
        chargeSoundFrames = soundFrames(500);
        playChargeSound("Cannon_Charging_04_Start.wav");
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
        if (!ref.是否为主角) return;
        observeStart();
        if (!_root.暂停 && !unit.动作A) waitForRelease = false;
        if (unit.攻击模式 != "长枪" || !combatReady() || unit.动作C || unit.man.换弹标签 || !hasAmmo()) {
            cancelCharge();
            return;
        }
        if (gesture == null) {
            // 跑姿切换可先卸载控制块，令本帧没有开始射击调用。保留已投影的一帧按压。
            var state:String = unit.状态;
            if (unit.动作A && unit.__borrowedLongGunShot == null
                    && (state == "长枪站立" || state == "长枪行走" || state == "长枪跑")) beginCharge();
            return;
        }
        if (!gestureCurrent()) { cancelCharge(); return; }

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
                    var previousStage:Number = chargeStage;
                    chargeStage = chargeFrames < stage2Frames ? 1 : (chargeFrames < stage3Frames ? 2 : 3);
                    if (chargeStage == 3 && previousStage != 3) {
                        playChargeSound("Cannon_Charging_04_Peak.wav");
                        chargeSoundFrames = soundFrames(505);
                    } else if (--chargeSoundFrames <= 0) {
                        playChargeSound("Cannon_Charging_04_Loop.wav");
                        chargeSoundFrames = soundFrames(320);
                    }
                }
                syncVisual();
                return;
            }
            pendingShot = stages[chargeStage];
            clearChargeVisual();
        }
        commitRelease();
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

    private static function soundFrames(milliseconds:Number):Number {
        var fps:Number = _root.帧计时器.帧率;
        if (!(fps > 0) || !isFinite(fps)) fps = 30;
        return Math.ceil(milliseconds * fps / 1000);
    }

    private static function playChargeSound(id:String):Void {
        if (_root.soundEffectManager != null) _root.soundEffectManager.playSound(id, "SBC");
    }

    private function onPlacement():Void {
        if (!ownsEquipment()) return;
        observeStart();
        syncVisual();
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

    private function clearChargeVisual():Void {
        charging = false;
        chargeFrames = chargeStage = 0;
        chargeSoundFrames = 0;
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
        clearChargeVisual();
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
