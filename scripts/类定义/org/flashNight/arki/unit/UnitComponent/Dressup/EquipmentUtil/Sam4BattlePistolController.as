import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;
import org.flashNight.arki.unit.Action.Shoot.ReloadManager;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupSubscriber;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding;

/**
 * 战斗手枪-满配【连发射击】控制器。
 *
 * 规则（武器介绍）：轻点射击键（未跨档、无蓄力音）松开发射 1 发直射小型榴弹（一般射击），
 * 点按间隔按武器数据 <interval>（555.6ms≈17 帧，约 1.8 发/s）限制，避免轻点连按突破射速；
 * 按住蓄力跨两档各响一次蓄力音：响一下（第 2 档）松开射 2 发，响两下（第 3 档）松开射 3 发
 * （连发间隔 burstIntervalMs=100ms，即 3 帧一发）；第二声蓄力音刚响的极短窗口（STAGE3_RELEASE_GRACE_FRAMES）
 * 内松手仍按第 2 档（响一下 = 2 发）结算，保证「听到几声打几发」。
 * 弹种、弹药与每发威力语义仍来自武器数据（小型榴弹直射 / 榴弹弹药 / 子弹威力 3000），
 * 控制器只负责蓄力计时、连发节拍与一般射击的点按间隔，不改变基础单发伤害口径（倍率默认 1）。
 * 基础型战斗手枪没有 <lifecycle>，不会进入本控制器，按普通连发短枪工作。
 *
 * 兼容全部持枪姿态：
 *  - 单持「手枪」/「手枪2」：拦截 man.开始射击，槽位即攻击模式；
 *  - 双持「双枪」：主手（手枪槽）拦截 man.主手开始射击 并按动作A蓄力，
 *    副手（手枪2槽）拦截 man.副手开始射击 并按动作B蓄力；另一只手的开火不受影响。
 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4BattlePistolController {
    private static var MAIN_SLOT:String = "手枪";
    private static var SUB_SLOT:String = "手枪2";
    private static var DUAL_MODE:String = "双枪";
    private static var DIRECT_BULLET:String = "小型榴弹直射";
    // 第 3 档（第二声蓄力音）刚跨档的最初几帧内松手：按上一档结算（响一下 = 2 发）。
    // 第二声此刻才刚入队（还叠着音频播放延迟），玩家不可能已经听到它并据此松手；
    // 没有这个宽限，凭第一声蓄力音松手的玩家只要反应慢 1~3 帧就会被判成「只听到一下却打出三连发」。
    private static var STAGE3_RELEASE_GRACE_FRAMES:Number = 3;
    // 蓄力跨档提示音（Wolf2 sb_pl_kp 399062515，转 48k 16bit WAV）；整段蓄力跨两档共响两下。
    private static var CHARGE_SOUND:String = "wolf2_kp_charge.wav";
    // 一般射击（第 1 档、轻点未响蓄力音）的点按间隔兜底：武器数据 <interval> 缺失时按 555.6ms。
    private static var NORMAL_SHOT_FALLBACK_MS:Number = 555.6;
    private static var FRAME_MS:Number = 1000 / 30;

    private var ref:Object;
    private var slot:String;
    private var unit:MovieClip;
    private var equipment:Object;
    private var dispatcher:Object;
    private var active:Boolean;
    private var oldAttack:Function;
    private var wrappedAttack:Function;
    private var startBinding:Object;
    private var pauseSubscription:String;
    private var forwarding:Boolean;

    private var stage2Frames:Number;
    private var stage3Frames:Number;
    private var burstIntervalMs:Number;
    private var stages:Array;

    private var gesture:Object;
    private var charging:Boolean;
    private var chargeFrames:Number;
    private var chargeStage:Number;
    private var lastChargeFrame:Number;
    private var waitForRelease:Boolean;
    private var pressFloor:Number;

    private var burst:Object;
    private var burstSeq:Number;
    // 最近一次「一般射击」（第 1 档单发）成功的 gameFrame；用于按武器 interval 限制点按射速。
    private var lastNormalShotFrame:Number;

    public static function initialize(ref:Object, param:Object):Void {
        var slot:String = String(ref.装备类型);
        if (slot != MAIN_SLOT && slot != SUB_SLOT) return; // 其他槽位/借枪不走蓄力
        var unit:MovieClip = ref.自机;
        if (unit == null) return;
        var map:Object = unit.__sam4BattlePistolMap;
        if (map == null) {
            map = {};
            unit.__sam4BattlePistolMap = map;
        }
        var previous:Object = map[slot];
        if (previous != null) previous.dispose();
        var controller:Sam4BattlePistolController = new Sam4BattlePistolController(ref, param || {});
        map[slot] = controller;
        unit.__sam4BattlePistol = controller;
        ref.battlePistolController = controller;
    }

    public function Sam4BattlePistolController(ownerRef:Object, param:Object) {
        ref = ownerRef;
        slot = String(ref.装备类型);
        unit = ref.自机;
        equipment = unit[slot];
        dispatcher = unit.dispatcher;
        active = true;
        forwarding = false;
        gesture = null;
        burst = null;
        burstSeq = 0;
        lastNormalShotFrame = -1000000;
        charging = false;
        chargeFrames = chargeStage = 0;
        waitForRelease = !!unit[holdFlag()];
        pressFloor = ref.inputPressFloor || 0;

        stage2Frames = Math.max(2, Math.ceil(readNumber(param.stage2Frames, 10, 1)));
        stage3Frames = Math.max(stage2Frames + 1, Math.ceil(readNumber(param.stage3Frames, 20, 1)));
        burstIntervalMs = readNumber(param.burstIntervalMs, 100, 1);
        stages = [null,
            makeStage(param, 1, 1, 1),
            makeStage(param, 2, 2, 1),
            makeStage(param, 3, 3, 1)];

        var slotMap:Object = unit.__sam4BattlePistolMap;
        if (slotMap == null) {
            slotMap = {};
            unit.__sam4BattlePistolMap = slotMap;
        }
        slotMap[slot] = this;
        unit.__sam4BattlePistol = this;

        if (ref.是否为主角) {
            oldAttack = unit.攻击;
            if (typeof oldAttack == "function") {
                wrappedAttack = bindPrimary(this, oldAttack, null);
                unit.攻击 = wrappedAttack;
            }
            DressupSubscriber.onPlacement(unit, "手枪_引用", onPlacement, this);
            PauseManager.install();
            pauseSubscription = PauseManager.subscribe(onPause, this);
            onPlacement();
        }
        var lc:Object = {};
        lc["动作"] = cleanup;
        lc["额外参数"] = this;
        ref.生命周期函数列表.push(lc);
    }

    private function playChargeSound():Void {
        if (_root.soundEffectManager != null) _root.soundEffectManager.playSound(CHARGE_SOUND);
    }

    private static function readNumber(value, fallback:Number, minimum:Number):Number {
        var parsed:Number = Number(value);
        return value != null && String(value) != "" && isFinite(parsed) && parsed >= minimum ? parsed : fallback;
    }

    private static function makeStage(param:Object, stage:Number, defaultRounds:Number, defaultPowerMult:Number):Object {
        var key:String = "stage" + stage;
        return {stage:stage,
            rounds:Math.floor(readNumber(param[key + "Rounds"], defaultRounds, 1)),
            powerMult:readNumber(param[key + "PowerMult"], defaultPowerMult, 0)};
    }

    private static function bindPrimary(self:Sam4BattlePistolController, original:Function, binding:Object):Function {
        return function(request:Object) {
            if (binding != null && (self.startBinding !== binding || this !== self.unit.man)) {
                return original.call(this, request);
            }
            return self.requestPrimary(this, original, request);
        };
    }

    /** 当前攻击模式下是否由本槽位接管开火。 */
    private function modeAllows():Boolean {
        var mode:String = String(unit.攻击模式);
        return mode == slot || mode == DUAL_MODE;
    }

    private function isDual():Boolean {
        return String(unit.攻击模式) == DUAL_MODE;
    }

    /** 触发本槽蓄力的动作键（双枪副手用动作B，其余用动作A）。 */
    private function holdFlag():String {
        return (slot == SUB_SLOT && isDual()) ? "动作B" : "动作A";
    }

    private function holdKey():Number {
        return (slot == SUB_SLOT && isDual()) ? unit.B键 : unit.A键;
    }

    /** 本槽当前应拦截的上身开火入口。 */
    private function entryKey():String {
        if (isDual()) return slot == MAIN_SLOT ? "主手开始射击" : "副手开始射击";
        return "开始射击";
    }

    /** 持枪站/走/跑姿态才能蓄力（单持为 手枪/手枪2+姿态，双持为 双枪+姿态）。 */
    private function poseReady():Boolean {
        var mode:String = String(unit.攻击模式);
        var state:String = String(unit.状态);
        return state == mode + "站立" || state == mode + "行走" || state == mode + "跑";
    }

    /** 本槽当前所属射击通道参数（双枪副手走 secondaryParams，其余走 primaryParams）。 */
    private function shotParams():Object {
        if (slot == SUB_SLOT && isDual()) return ShootCore.secondaryParams;
        return ShootCore.primaryParams;
    }

    private function ownsEquipment():Boolean {
        var map:Object = unit.__sam4BattlePistolMap;
        return active && map != null && map[slot] === this && unit[slot] === equipment
            && unit.version === ref.版本号 && unit.dispatcher === dispatcher;
    }

    private function combatReady():Boolean {
        return !_root.暂停 && unit.hp > 0 && !unit.倒地 && !ShootCore.isPresentationControlled(unit)
            && _root.gameworld.__stageIntroExecutionHeld !== true;
    }

    private function hasAmmo():Boolean {
        if (equipment == null || equipment.value == null) return false;
        return Number(unit[slot + "弹匣容量"]) - Number(equipment.value.shot || 0) > 0;
    }

    private function requestPrimary(receiver:Object, original:Function, request:Object) {
        if (!ownsEquipment() || request != null || unit.__borrowedLongGunShot != null || forwarding) {
            return original.call(receiver, request);
        }
        if (!modeAllows()) {
            cancelCharge();
            return original.call(receiver, request);
        }
        if (!combatReady()) {
            cancelCharge();
            return;
        }
        var man:Object = unit.man;
        if (man == null) return;
        if (man.换弹标签) {
            // 新按压由原装填链裁决是否可打断。装填开始前的蓄力已失效。
            forwarding = gesture == null && !waitForRelease;
            cancelCharge();
            try {
                return original.call(receiver, request);
            } finally {
                forwarding = false;
            }
        }
        if (!hasAmmo()) {
            cancelCharge();
            return original.call(receiver, request);
        }
        if (unit.动作C) return;
        if (burst != null) return;
        beginCharge();
    }

    private function observeStart():Void {
        // 持枪站/走时间轴直接调用 man.开始射击（双枪走 主手/副手开始射击）。新上身会由 ShootInitCore 重绑它。
        var man:MovieClip = unit.man;
        if (man == null || !modeAllows()) { releaseStart(); return; }
        var key:String = entryKey();
        var original:Function = man[key];
        if (startBinding != null && startBinding.man === man && startBinding.key === key
                && original === startBinding.wrapper) return;
        releaseStart();
        if (typeof original != "function") return;
        var binding:Object = {man:man, key:key, original:original};
        binding.wrapper = bindPrimary(this, original, binding);
        startBinding = binding;
        man[key] = binding.wrapper;
    }

    private function releaseStart():Void {
        var binding:Object = startBinding;
        if (binding == null) return;
        startBinding = null;
        try {
            if (binding.man != null && binding.man[binding.key] === binding.wrapper) {
                binding.man[binding.key] = binding.original;
            }
        } catch (eRelease:Error) {}
    }

    /** 一般射击的最小间隔（帧）：武器数据 <interval>（毫秒）换算，受枪械师点按倍率影响。 */
    private function normalShotIntervalFrames():Number {
        var data:Object = unit[slot + "属性"];
        var ms:Number = data != null ? Number(data.interval) : NaN;
        if (!(ms > 0) || !isFinite(ms)) ms = NORMAL_SHOT_FALLBACK_MS;
        var skills:Object = unit.被动技能;
        if (skills != null && skills.枪械师 != null && skills.枪械师.启用) {
            ms *= ShootCore.calcGunslingerTapMultiplier(Number(skills.枪械师.等级 || 1));
        }
        return Math.max(1, Math.ceil(ms / FRAME_MS));
    }

    private function normalShotReady():Boolean {
        var now:Number = EnhancedCooldownWheel.nowGameFrame();
        // 轻点松手至少比按压晚 1 帧出手：按压放行阈值少 1 帧，保证实际两发间隔仍 >= intervalFrames。
        return now - lastNormalShotFrame >= normalShotIntervalFrames() - 1;
    }

    private function beginCharge():Void {
        if (gesture != null || !unit[holdFlag()]) return;
        // 一般射击后的点按间隔内忽略新按压（等同原生半自动锁），避免轻点连按突破武器射速。
        if (!normalShotReady()) return;
        var input:Object = _root.GameInput;
        var passive:Boolean = input.passiveActive === true;
        var key:Number = holdKey();
        var press:Number = passive ? input.getActorPress(unit, key) : 0;
        if (passive ? !(press > pressFloor) : waitForRelease) return;
        if (passive) pressFloor = press;
        gesture = {world:StageReturnFlow.worldIdentity(_root.gameworld), mode:String(unit.攻击模式),
            start:startIdentity(),
            reloadGeneration:ReloadManager.getReloadGeneration(unit.man), input:passive ? input : null,
            key:key, press:press, actorInc:input.actorInc, epoch:passive ? input.getKeyboardEpoch() : 0,
            cancelSerial:input.cancelSerial, configInc:input.configInc};
        charging = true;
        chargeFrames = chargeStage = 1;
        lastChargeFrame = EnhancedCooldownWheel.nowGameFrame();
    }

    private function startIdentity():Function {
        var man:MovieClip = unit.man;
        var key:String = startBinding != null ? startBinding.key : entryKey();
        var start:Function = man != null ? man[key] : null;
        return startBinding != null && start === startBinding.wrapper ? startBinding.original : start;
    }

    private function gestureCurrent():Boolean {
        if (gesture == null || gesture.world !== StageReturnFlow.worldIdentity(_root.gameworld)) return false;
        if (gesture.mode !== String(unit.攻击模式)) return false;
        var input:Object = _root.GameInput;
        if (input.passiveActive === true) {
            if (gesture.input !== input || gesture.key !== holdKey() || gesture.actorInc !== input.actorInc
                    || !input.isCurrentActor(unit)
                    || !input.isInputCurrent(gesture.epoch, gesture.cancelSerial, gesture.configInc)) return false;
        } else if (gesture.input != null) return false;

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
        if (!_root.暂停 && !unit[holdFlag()]) waitForRelease = false;
        var man:Object = unit.man;
        if (!modeAllows() || !combatReady() || unit.动作C || man == null || man.换弹标签 || !hasAmmo()) {
            cancelCharge();
            if (burst != null) abortBurst();
            return;
        }
        if (gesture == null) {
            if (burst != null) return;
            if (unit[holdFlag()] && unit.__borrowedLongGunShot == null && poseReady()) beginCharge();
            return;
        }
        if (!gestureCurrent()) { cancelCharge(); return; }
        if (!charging) { gesture = null; return; }

        var held:Boolean = !!unit[holdFlag()];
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
                // 1→2、2→3 跨档时各播一次蓄力音（满蓄力过程正好两下）。
                if (chargeStage > previousStage && chargeStage >= 2) playChargeSound();
            }
            return;
        }
        // 松开：第 1 档（无蓄力音）= 一般射击单发；第 2 档（响一下）= 2 发；第 3 档（响两下）= 3 发。
        var stageNum:Number = chargeStage;
        // 第 3 档刚跨档的极短宽限窗口内松手：第二声蓄力音才刚入队（还叠着音频延迟），
        // 玩家来不及听到它，按上一档（响一下 = 2 发）结算，避免「只听到第一下却打出三连发」。
        if (stageNum >= 3 && stages[2] != null && chargeFrames < stage3Frames + STAGE3_RELEASE_GRACE_FRAMES) {
            stageNum = 2;
        }
        gesture = null;
        charging = false;
        chargeFrames = chargeStage = 0;
        fireBurst(stageNum);
    }

    private function fireBurst(stageNum:Number):Void {
        if (burst != null) return;
        var man:Object = unit.man;
        if (!ownsEquipment() || !combatReady() || !modeAllows() || man == null || man.换弹标签 || !hasAmmo()) return;
        var stage:Object = stages[stageNum];
        if (stage == null) stage = stages[1];
        if (stage == null) return;
        var params:Object = shotParams();
        // 清掉此前半自动/点射遗留的本槽主/副手锁，避免误拦后续蓄力。
        releaseSemiLock(unit, params);
        burstSeq = Number(burstSeq) + 1;
        var seq:Number = burstSeq;
        var b:Object = {seq:seq, world:StageReturnFlow.worldIdentity(_root.gameworld),
            mode:String(unit.攻击模式), params:params,
            left:Math.max(1, Math.floor(stage.rounds)), powerMult:stage.powerMult,
            task:null, wheel:EnhancedCooldownWheel.I(), dispatcher:dispatcher};
        burst = b;
        if (!fireRound(b)) { abortBurst(); return; }
        if (stageNum == 1) lastNormalShotFrame = EnhancedCooldownWheel.nowGameFrame();
        b.left--;
        if (b.left > 0) {
            var frames:Number = Math.max(1, Math.round(burstIntervalMs / FRAME_MS));
            b.task = b.wheel.addGameFrameTask(burstTick, frames, [this, seq]);
            if (b.task == null) abortBurst();
        } else {
            burst = null;
        }
    }

    private static function burstTick(self:Sam4BattlePistolController, seq:Number):Number {
        if (self == null || self.burst == null || self.burst.seq !== seq) return 0;
        var b:Object = self.burst;
        if (!self.burstValid(b)) { self.abortBurst(); return 0; }
        if (_root.暂停 === true) return 1;
        var ok:Boolean = false;
        try {
            ok = self.fireRound(b);
        } catch (eRound:Error) {
            ok = false;
        }
        if (!ok) { self.abortBurst(); return 0; }
        b.left--;
        if (b.left > 0) return Math.max(1, Math.round(self.burstIntervalMs / FRAME_MS));
        b.task = null;
        self.burst = null;
        return 0;
    }

    private function burstValid(b:Object):Boolean {
        if (b == null || !ownsEquipment() || !modeAllows()) return false;
        if (b.world !== StageReturnFlow.worldIdentity(_root.gameworld)) return false;
        if (b.mode !== String(unit.攻击模式)) return false;
        var man:Object = unit.man;
        return _root.gameworld[unit._name] === unit && unit.hp > 0 && !unit.倒地
            && unit.enableShoot !== false && man != null && !man.换弹标签
            && _root.gameworld.__stageIntroExecutionHeld !== true
            && !ShootCore.isPresentationControlled(unit);
    }

    private function fireRound(b:Object):Boolean {
        if (!burstValid(b) || _root.暂停 === true) return false;
        var man:Object = unit.man;
        if (man == null || man.换弹标签 || !man.射击许可标签) return false;
        var cap:Number = Number(unit[slot + "弹匣容量"]);
        if (!(cap > 0) || equipment == null || equipment.value == null) return false;
        if (Number(equipment.value.shot || 0) >= cap) return false;
        var params:Object = b.params != null ? b.params : shotParams();
        // 与原生 ShootCore 一致：主角按住上/下瞄准时换上射击/下射击姿态，子弹角度偏移 -30/30。
        var offset:Number = 0;
        var frameName:String = "射击" + params.prefix;
        if (_root.控制目标 === unit._name && !unit.上下移动射击) {
            if (unit.下行) {
                offset = 30;
                frameName = "下射击" + params.prefix;
            } else if (unit.上行) {
                offset = -30;
                frameName = "上射击" + params.prefix;
            }
        }
        var attrKeys:Array = params.bulletAttrKeys;
        if (attrKeys != null) {
            for (var ki:Number = 0; ki < attrKeys.length; ki++) {
                var attr:Object = man[attrKeys[ki]];
                if (attr != null) attr.角度偏移 = offset;
            }
        }
        if (typeof man.prepareStandardShotPose == "function") man.prepareStandardShotPose(frameName);
        else if (typeof man.gotoAndPlay == "function") man.gotoAndPlay(frameName);
        // 姿态钩子可能同步卸装/换枪或暂停。
        if (!burstValid(b) || _root.暂停 === true) return false;

        var muzzle = man;
        var path:Array = String(params.gunPath).split(".");
        for (var i:Number = 0; i < path.length && muzzle != null; i++) muzzle = muzzle[path[i]];
        var template:Object = man[params.shootBulletAttrKey];
        if (muzzle == null || template == null || isNaN(muzzle._x)) return false;

        var prop:Object = _root.对象浅拷贝(template);
        prop.发射者 = unit._name;
        prop.子弹种类 = DIRECT_BULLET;
        prop.霰弹值 = 1;
        prop.子弹威力 = Math.round(Number(prop.子弹威力) * b.powerMult);
        prop.角度偏移 = offset;
        WeaponFireCore.updateMuzzlePosition(unit, muzzle, prop);
        var moving:Boolean = false;
        if (typeof unit.standardShotMoving == "boolean") moving = unit.standardShotMoving;
        else moving = String(unit.状态).indexOf("行走") > -1;
        prop.子弹散射度 = moving ? prop.移动子弹散射度 : prop.站立子弹散射度;
        WeaponFireCore.applyAimingLogic(unit, slot, prop, muzzle);

        var created:Object = _root.子弹区域shoot传递(prop);
        if (created == null) return false;
        WeaponAmmoRuntime.consume(unit, slot, equipment);
        var remaining:Number = Math.max(0, cap - Number(equipment.value.shot || 0));
        if (dispatcher != null) {
            dispatcher.publish("updateBullet", unit, params.shootingStateName, remaining,
                params.playerBulletField, slot);
        }
        return true;
    }

    private function abortBurst():Void {
        var b:Object = burst;
        burst = null;
        if (b == null) return;
        if (b.task != null && b.wheel != null) {
            try { b.wheel.removeTask(b.task); } catch (eTask:Error) {}
        }
        b.task = null;
        b.wheel = null;
        b.dispatcher = null;
    }

    /** 移除本槽半自动锁：蓄力武器由本控制器掌握节拍，不保留半自动点射锁。 */
    private static function releaseSemiLock(core:Object, params:Object):Void {
        if (core == null) return;
        var wheel:Object = null;
        try { wheel = EnhancedCooldownWheel.I(); } catch (e0:Error) { wheel = null; }
        if (wheel == null) return;
        var taskName:String = (params != null && params.taskName != null)
            ? String(params.taskName) : "keepshooting";
        var lockProp:String = "_semiLock_" + taskName;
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

    private function onPlacement():Void {
        if (!ownsEquipment()) return;
        observeStart();
    }

    private function cancelCharge():Void {
        if (charging || unit[holdFlag()]) waitForRelease = true;
        var input:Object = _root.GameInput;
        if (input.passiveActive === true) {
            var press:Number = input.getActorPress(unit, holdKey());
            if (press > pressFloor) pressFloor = press;
        }
        gesture = null;
        charging = false;
        chargeFrames = chargeStage = 0;
    }

    private function onPause(paused:Boolean):Void {
        // 暂停会把动作 A/B 的投影清零，不能将它当作有效松键。
        if (paused && ownsEquipment()) cancelCharge();
    }

    public function dispose():Void {
        if (!active) return;
        active = false;
        gesture = null;
        abortBurst();
        charging = false;
        chargeFrames = chargeStage = 0;
        releaseStart();
        if (wrappedAttack != null && unit.攻击 === wrappedAttack) unit.攻击 = oldAttack;
        var map:Object = unit.__sam4BattlePistolMap;
        if (map != null && map[slot] === this) delete map[slot];
        if (unit.__sam4BattlePistol === this) delete unit.__sam4BattlePistol;
        if (ref.battlePistolController === this) delete ref.battlePistolController;
        if (pauseSubscription != null) {
            PauseManager.unsubscribe(pauseSubscription);
            pauseSubscription = null;
        }
    }

    private static function cleanup(controller:Sam4BattlePistolController):Void { controller.dispose(); }
}
