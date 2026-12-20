import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.GunPoseMath;
import org.flashNight.arki.unit.Action.Shoot.GunPoseTransition;
import org.flashNight.arki.unit.Action.Shoot.GunReloadDriver;
import org.flashNight.arki.unit.Action.Shoot.GunRecoilState;
import org.flashNight.arki.unit.Action.Shoot.ReloadManager;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.ShootInitCore;
import org.flashNight.arki.unit.Action.Shoot.TacticalAimController;
import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;

/**
 * 主角牛仔双枪（双左轮）统一动作模板双状态机控制器。
 * - 状态机 A（身体动作）：驱动 158 帧主时间轴（站立 2..55 / 行走 56..80 / 跑 81..103 / 双枪蹲&蹲跳 131..158）
 *   支持 K 键下蹲、蹲姿上/下键 Z 轴起跳（141..149 帧 10px/帧）、双枪跑边跑边射。
 * - 状态机 B（双臂 IK / 换弹 / 垂臂呼吸）：读取只读基准导轨计算实时双肩连接点，
 *   驱动主/副手两套独立双骨 IK 与独立弹簧后坐力；单 J 键 / 战术目镜左键交替射击，
 *   静止蹲姿 3 帧（100ms），其余状态 5 帧（166ms）。
 */
class org.flashNight.arki.unit.Action.Shoot.CowboyDualGunRig {

    // 1-based Flash 帧号常量（对应 双枪动作模板.xml 的 0-based index + 1）
    private static var BODY_STAND_START:Number         = 2;
    private static var BODY_STAND_END:Number           = 55;
    private static var BODY_WALK_START:Number          = 56;
    private static var BODY_WALK_END:Number            = 80;
    private static var BODY_RUN_INTRO:Number           = 81;
    private static var BODY_RUN_START:Number           = 84;
    private static var BODY_RUN_END:Number             = 103;
    private static var BODY_CROUCH_START:Number        = 131; // 标签：双枪蹲（131..137）
    private static var BODY_CROUCH_HOLD:Number         = 138; // 标签：双枪蹲姿（138）
    private static var BODY_CROUCH_HOLD_END:Number     = 138;
    private static var BODY_CROUCH_JUMP_START:Number   = 139; // 标签：双枪跳（139..140 蓄力）
    private static var BODY_CROUCH_JUMP_AIR_START:Number = 141; // 注释：起跳（141..149，共9帧）
    private static var BODY_CROUCH_JUMP_AIR_END:Number = 149;   // 注释：起跳末帧（150为落地）
    private static var BODY_CROUCH_JUMP_END:Number     = 151;   // 注释：回到蹲姿
    private static var BODY_CROUCH_RISE:Number         = 152;   // 标签：结束双枪蹲姿（152..158）
    private static var BODY_CROUCH_END:Number          = 158;
    private static var CROUCH_JUMP_MOVE_SPEED:Number   = 10;

    // 身体.xml 的 EDAPT 左右肩 MagnetTarget 局部坐标
    private static var RIGHT_MT_X:Number = 20.05;
    private static var RIGHT_MT_Y:Number = -36.7;
    private static var LEFT_MT_X:Number  = -13.55;
    private static var LEFT_MT_Y:Number  = -36.0;

    // 单 J 键双枪交替节拍：常规 5 帧（166ms），静止蹲姿 3 帧（100ms）
    // 30fps 下 166ms 经 ShootCore Math.ceil(ms / (1000/30)) 精确为 5 帧，100ms 精确为 3 帧
    public static var ALT_FIRE_FRAMES:Number             = 5;
    public static var ALT_FIRE_INTERVAL_MS:Number        = 166;
    public static var CROUCH_ALT_FIRE_FRAMES:Number      = 3;
    public static var CROUCH_ALT_FIRE_INTERVAL_MS:Number = 100;
    private static var POST_FIRE_HOLD_FRAMES:Number = 12;

    private static var PART_NAMES:Array = [
        "nearHand", "nearUpper", "nearFore", "枪",
        "头", "身体",
        "farHand", "farFore", "farUpper", "枪2"
    ];

    private var _man:MovieClip;
    private var _owner:MovieClip;
    private var _token:Object;
    private var _disposed:Boolean;
    private var _initialized:Boolean;

    private var _bodyState:String;
    private var _bodyFrame:Number;
    private var _bodySampleFrame:Number;
    private var _bodyWasDriven:Boolean;
    private var _lastTick:Number;

    private var _parts:Array;
    private var _bind:Array;
    private var _write:Array;
    private var _arms:Array;
    private var _recoil:Array;
    private var _angles:Array;
    private var _skins:Array;
    private var _skinTokens:Array;

    private var _bindRx:Number;
    private var _bindRy:Number;
    private var _bindLx:Number;
    private var _bindLy:Number;

    private var _bodyBind:Matrix;
    private var _headBind:Matrix;
    private var _bodyPose:Matrix;
    private var _headPose:Matrix;
    private var _mouth:Object;
    private var _front:Object;

    private var _basis:Object;
    private var _probe:Object;
    private var _transition:GunPoseTransition;
    private var _reload:GunReloadDriver;
    private var _wasReloading:Boolean;

    // 交替火控状态
    private var _burstActive:Boolean;
    private var _nextHand:Number;
    private var _nextFireFrame:Number;
    private var _lastFireFrame:Number;

    public static function chooseLeadHand(remMain:Number, remSub:Number):Number {
        return (remSub > remMain) ? 1 : 0;
    }

    public static function isCrouchRapidFirePose(bodyState:String, bodyFrame:Number):Boolean {
        return bodyState == "双枪蹲"
            && bodyFrame >= BODY_CROUCH_HOLD
            && bodyFrame <= BODY_CROUCH_HOLD_END;
    }

    public static function resolveAltFireFrames(bodyState:String, bodyFrame:Number):Number {
        return isCrouchRapidFirePose(bodyState, bodyFrame) ? CROUCH_ALT_FIRE_FRAMES : ALT_FIRE_FRAMES;
    }

    public static function resolveAltFireIntervalMs(bodyState:String, bodyFrame:Number):Number {
        return isCrouchRapidFirePose(bodyState, bodyFrame) ? CROUCH_ALT_FIRE_INTERVAL_MS : ALT_FIRE_INTERVAL_MS;
    }

    public static function attach(man:MovieClip):CowboyDualGunRig {
        if (man == undefined) return null;
        var previous:CowboyDualGunRig = man.__cowboyDualGunRig;
        if (previous != undefined && previous.owns(man)) return previous;
        var unit:MovieClip = man._parent;
        if (unit == undefined || unit.man !== man) return null;
        var rig:CowboyDualGunRig = new CowboyDualGunRig(man);
        man.__cowboyDualGunRig = rig;
        return rig;
    }

    public function CowboyDualGunRig(man:MovieClip) {
        _man = man;
        _owner = man._parent;
        _token = {actor:_owner, mode:"双枪", retired:false, ready:false, cowboy:true,
            primary:_owner.手枪, secondary:_owner.手枪2};
        _disposed = false;
        _initialized = false;
        _wasReloading = false;
        _lastTick = -1;
        _bodySampleFrame = -1;
        _bodyWasDriven = false;
        _bodyState = "";
        _bodyFrame = BODY_STAND_START;

        _burstActive = false;
        _nextHand = 0;
        _nextFireFrame = -1;
        _lastFireFrame = -9999;

        _owner.__persistentGunToken = _token;
        _owner.__persistentGunAttachCount = (Number(_owner.__persistentGunAttachCount) || 0) + 1;
        man.__gunPoseToken = _token;
        man.__persistentGunMode = "双枪";
        man.__unifiedGunRig = true;
        man.__allowRunShoot = true;
        man.__allowRunReload = true;
        man.__cowboyDualTrigger = true;
        man.射击许可标签 = true;

        _parts = [];
        _bind = [];
        _write = [];
        _skins = [];
        _skinTokens = [];
        _angles = [0, 0];
        _mouth = {x:0, y:0};
        _front = {x:0, y:0};
        _bodyBind = new Matrix();
        _headBind = new Matrix();
        _bodyPose = new Matrix();
        _headPose = new Matrix();

        var i:Number;
        for (i = 0; i < PART_NAMES.length; i++) {
            var mc:MovieClip = man[PART_NAMES[i]];
            _parts[i] = mc;
            var pm:Matrix = (mc != undefined) ? mc.transform.matrix : null;
            if (pm != null && isFinite(pm.a) && isFinite(pm.d)) {
                _bind[i] = new Matrix(pm.a, pm.b, pm.c, pm.d, pm.tx, pm.ty);
            } else {
                _bind[i] = new Matrix();
            }
            _write[i] = new Matrix();
        }

        // 记录 CFN107 初始绑定姿态下的左右肩连接点世界坐标（man 空间）
        var bb:Matrix = _bind[5]; // body
        _bindRx = bb.a * RIGHT_MT_X + bb.c * RIGHT_MT_Y + bb.tx;
        _bindRy = bb.b * RIGHT_MT_X + bb.d * RIGHT_MT_Y + bb.ty;
        _bindLx = bb.a * LEFT_MT_X  + bb.c * LEFT_MT_Y  + bb.tx;
        _bindLy = bb.b * LEFT_MT_X  + bb.d * LEFT_MT_Y  + bb.ty;

        _arms = [
            makeArm(1, 2, 0, 1), // nearUpper, nearFore, nearHand
            makeArm(8, 7, 6, 1)  // farUpper,  farFore,  farHand
        ];

        var recoilProfile:Object = {kickBack:1.6, kickPitch:-2, maxBack:4.5, maxPitch:7, spring:0.28, damping:0.5};
        _recoil = [new GunRecoilState(recoilProfile), new GunRecoilState(recoilProfile)];

        var spanX:Number = _arms[1].sx - _arms[0].sx;
        var spanY:Number = _arms[1].sy - _arms[0].sy;
        _basis = {valid:false, token:_token, item:null, pivotX:0, pivotY:0, boreOffset:0,
            bindBoreAngle:0, minAngle:-55, maxAngle:55,
            span:Math.sqrt(spanX * spanX + spanY * spanY), pistol:true, independent:true,
            second:{valid:false, token:_token, item:null, span:Math.sqrt(spanX * spanX + spanY * spanY)}};
        _probe = {ready:false, token:_token, advances:0, samples:0, solves:0, rejected:0,
            commits:0, projectiles:0, commitsMain:0, commitsSub:0,
            reloadSamples:0, fallbacks:0, lastAdvanceFrame:-1,
            profileName:"cowboy-dual", profileMinAngle:-55, profileMaxAngle:55};

        man.__gunAimBasis = _basis;
        man.__gunPoseProbe = _probe;

        _transition = new GunPoseTransition("双枪", _probe, PART_NAMES, _write);
        _reload = new GunReloadDriver(man, "双枪", true, null);

        // 挂载左右手手枪装扮（与 PersistentGunMan.initializeCowboy 一致）
        for (var h:Number = 0; h < 2; h++) {
            var slot:String = (h == 0) ? "手枪" : "手枪2";
            var gunMc:MovieClip = man[h == 0 ? "枪" : "枪2"];
            if (gunMc != undefined) {
                var holder:MovieClip = gunMc.createEmptyMovieClip("枪", 1);
                DressupReferenceManager.attach(holder, _owner[slot + "_装扮"], "装扮", slot + "_引用");
            }
        }

        // 初始化标准双枪射击与换弹系统
        if (typeof _root.主角函数.初始化双枪射击函数 == "function") {
            man.初始化双枪射击函数 = _root.主角函数.初始化双枪射击函数;
            man.初始化双枪射击函数();
        } else {
            ShootInitCore.initDualGun(man, _owner);
        }
        // 覆盖为常规交替节拍（5 帧 / 166ms），实际开火时按姿态动态传入 ShootCore.fireSingleChannel
        man.主手射击速度 = ALT_FIRE_INTERVAL_MS;
        man.副手射击速度 = ALT_FIRE_INTERVAL_MS;

        var self:CowboyDualGunRig = this;
        man.开始射击 = function(request:Object):Void {
            self.onStartShoot(request);
        };
        man.prepareStandardShotPose = function(label:String):Void {
            self.onShotPose(label);
        };
        man.commitGunPoseShot = function(slot:String, item:Object, token:Object, count:Number):Void {
            self.onCommittedShot(slot, item, token, count);
        };
        man.startReloadPose = function(label:String):Void {
            self.onStartReloadPose(label);
        };
        man.cancelReloadPose = function():Void {
            self.onCancelReloadPose();
        };
        man.syncCowboyBodyState = function():Void {
            self.syncBodyState();
        };
        man.onRigUnload = function():Void {
            self.dispose();
        };
        man.onEnterFrame = function():Void {
            self.tick();
        };

        _token.ready = true;
        stepBodyState(true);
        var initialFrame:Number = Number(_root.帧计时器.当前帧数);
        if ((initialFrame - initialFrame) == 0) _lastTick = initialFrame;
        applyPose();
    }

    private function makeArm(upperIndex:Number, foreIndex:Number, handIndex:Number, defaultBend:Number):Object {
        var upper:Matrix = _bind[upperIndex];
        var fore:Matrix = _bind[foreIndex];
        var hand:Matrix = _bind[handIndex];
        var ux:Number = fore.tx - upper.tx;
        var uy:Number = fore.ty - upper.ty;
        var lx:Number = hand.tx - fore.tx;
        var ly:Number = hand.ty - fore.ty;
        var u:Number = Math.sqrt(ux * ux + uy * uy);
        var v:Number = Math.sqrt(lx * lx + ly * ly);
        var cross:Number = uy * lx - ux * ly;
        return {
            sx:upper.tx, sy:upper.ty, wx:hand.tx, wy:hand.ty,
            upper:u, lower:v,
            upperAngle:Math.atan2(uy, ux), lowerAngle:Math.atan2(ly, lx),
            // (肩→腕) × (肩→肘) 决定肘侧，与 GunPoseMath.solveTwoBone 及 CowboyLongGunRig 一致
            bend:Math.abs(cross) <= u * v * 0.01 ? defaultBend : (cross < 0 ? -1 : 1),
            upperIndex:upperIndex, foreIndex:foreIndex, handIndex:handIndex,
            solution:{}, target:{}, angle:0
        };
    }

    public function owns(man:MovieClip):Boolean {
        return !_disposed && !_token.retired && _man === man
            && _owner.man === man && man.__gunPoseToken === _token
            && _owner.__persistentGunToken === _token && _owner.攻击模式 == "双枪";
    }

    private function isTriggerHeld():Boolean {
        if (_owner.动作A === true) return true;
        return _owner.__tacticalAimSession != null
            && TacticalAimController.held(_owner, false);
    }

    private function isFireReady(frame:Number):Boolean {
        return frame - _lastFireFrame >= resolveAltFireFrames(_bodyState, _bodyFrame);
    }

    public function tick():Void {
        if (_root.暂停 === true || !owns(_man)) return;
        var frame:Number = Number(_root.帧计时器.当前帧数);
        if ((frame - frame) != 0 || !(frame > _lastTick)) return;
        _lastTick = frame;
        _probe.advances++;
        _probe.lastAdvanceFrame = frame;

        stepBodyState(true);
        if (!owns(_man)) return;

        if (_man.换弹标签 === true) {
            _burstActive = false;
            _reload.advance(frame);
            if (!owns(_man)) return;
        } else if (_wasReloading) {
            onCancelReloadPose();
        }

        // 驱动双枪交替连射（静止蹲姿 3 帧 / 其余状态 5 帧）或松键收尾
        if (_burstActive) {
            if (isFireReady(frame)) {
                if (isTriggerHeld()) {
                    fireNextAlternatingShot(frame, false);
                } else {
                    _burstActive = false;
                }
            }
        } else if (isTriggerHeld() && _man.换弹标签 !== true && _man.射击许可标签 === true
                && isFireReady(frame) && _owner.状态 == "双枪跑") {
            fireNextAlternatingShot(frame, true);
        }

        if (!_burstActive && !isTriggerHeld() && frame - _lastFireFrame > POST_FIRE_HOLD_FRAMES) {
            _angles[0] = 0;
            _angles[1] = 0;
        }

        GunRecoilState(_recoil[0]).advance(frame, false);
        GunRecoilState(_recoil[1]).advance(frame, false);
        applyPose();

        if (_owner.__tacticalAimSession != null && _owner.__tacticalAimSession.trigger && _probe.ready) {
            TacticalAimController.driveMouse(_owner, _man);
        }
    }

    public function syncBodyState():Void {
        if (_root.暂停 === true || !owns(_man)) return;
        stepBodyState(false);
        if (owns(_man)) applyPose();
    }

    public function onStartShoot(request:Object):Void {
        if (_root.暂停 === true || !owns(_man) || !_man.射击许可标签) return;
        var cancelSlot:String = (_nextHand == 1) ? "手枪2" : "手枪";
        if (_man.换弹标签 === true && !ReloadManager.tryCancelForFire(_man, _owner, cancelSlot)) return;
        var frame:Number = Number(_root.帧计时器.当前帧数);
        if ((frame - frame) != 0) return;
        if (!isFireReady(frame)) return;
        fireNextAlternatingShot(frame, !_burstActive);
    }

    private function fireNextAlternatingShot(frame:Number, isFreshBurst:Boolean):Void {
        var capMain:Number = Number(_owner.手枪弹匣容量);
        var capSub:Number  = Number(_owner.手枪2弹匣容量);
        var shotMain:Number = (_owner.手枪 != null && _owner.手枪.value != null) ? Number(_owner.手枪.value.shot) : capMain;
        var shotSub:Number  = (_owner.手枪2 != null && _owner.手枪2.value != null) ? Number(_owner.手枪2.value.shot) : capSub;
        var remMain:Number = capMain - shotMain;
        var remSub:Number  = capSub - shotSub;

        if (remMain <= 0 && remSub <= 0) {
            _burstActive = false;
            var canReloadMain:Boolean = _man.主手剩余弹匣数 > 0 || WeaponAmmoRuntime.reserve(_owner, "手枪") > 0;
            var canReloadSub:Boolean  = _man.副手剩余弹匣数 > 0 || WeaponAmmoRuntime.reserve(_owner, "手枪2") > 0;
            if ((canReloadMain || canReloadSub || _root.控制目标 != _owner._name) && typeof _man.开始换弹 == "function") {
                _man.开始换弹();
            }
            return;
        }

        var hand:Number = isFreshBurst ? chooseLeadHand(remMain, remSub) : _nextHand;
        if (hand == 0 && remMain <= 0) hand = 1;
        else if (hand == 1 && remSub <= 0) hand = 0;

        // 单扳机只在本次仍有实弹和有效瞄线的手之间选择。键盘沿用原交替节拍。
        // 真正提交前 ShootCore 仍须重新准备姿态并核对这一手的枪口。
        if (!_owner.动作A && _owner.__tacticalAimSession != null) {
            if (hand == 0 && _basis.plan == null) {
                if (remSub <= 0 || _basis.second.plan == null) return;
                hand = 1;
            } else if (hand == 1 && _basis.second.plan == null) {
                if (remMain <= 0 || _basis.plan == null) return;
                hand = 0;
            }
        }
        var params:Object = (hand == 0) ? ShootCore.primaryParams : ShootCore.cowboySecondaryParams;
        var slot:String   = (hand == 0) ? "手枪" : "手枪2";
        var intervalMs:Number = resolveAltFireIntervalMs(_bodyState, _bodyFrame);
        var fireFrames:Number = resolveAltFireFrames(_bodyState, _bodyFrame);
        _man.主手射击速度 = intervalMs;
        _man.副手射击速度 = intervalMs;

        var fired:Boolean = ShootCore.fireSingleChannel(_owner, _man, params, slot, intervalMs);
        if (fired) {
            _burstActive = true;
            _nextHand = 1 - hand;
            _lastFireFrame = frame;
            _nextFireFrame = frame + fireFrames;
        }
    }

    public function onShotPose(label:String):Void {
        if (!owns(_man) || _root.暂停 === true || _man.换弹标签 === true) {
            _basis.valid = false;
            _probe.ready = false;
            return;
        }
        var hand:Number = (label.charAt(length(label) - 1) == "2") ? 1 : 0;
        var pitch:Number = (label.indexOf("上") == 0) ? -30 : ((label.indexOf("下") == 0) ? 30 : 0);
        _angles[hand] = pitch;
        _probe.samples++;
        _basis.preparing = true;
        applyPose();
        _basis.preparing = false;
    }

    public function onCommittedShot(slot:String, item:Object, expected:Object, count:Number):Void {
        if (!owns(_man) || !_probe.ready || expected !== _token || _root.暂停 === true
                || _man.换弹标签 === true || item == null || _owner[slot] !== item) {
            _probe.rejected++;
            return;
        }
        var hand:Number;
        if (slot == "手枪") hand = 0;
        else if (slot == "手枪2") hand = 1;
        else { _probe.rejected++; return; }

        var gun:MovieClip = _man[hand == 0 ? "枪" : "枪2"];
        var skin:MovieClip = _skins[hand];
        if (gun._parent !== _man || skin !== _owner[slot + "_引用"]
                || skin._parent !== gun.枪 || gun.枪.装扮 !== skin
                || skin.__dressupPlacementIdentity !== _skinTokens[hand]) {
            _basis.valid = false;
            _probe.ready = false;
            _probe.rejected++;
            return;
        }
        if (GunRecoilState(_recoil[hand]).commit(Number(_root.帧计时器.当前帧数), count)) {
            _probe.commits++;
            _probe.projectiles += count;
            if (hand == 0) _probe.commitsMain++;
            else _probe.commitsSub++;
        }
    }

    public function onStartReloadPose(label:String):Void {
        if (!owns(_man)) return;
        _burstActive = false;
        _wasReloading = true;
        _transition.enterReload();
        _basis.valid = false;
        if (_basis.second != null) _basis.second.valid = false;
        _probe.ready = false;
        GunRecoilState(_recoil[0]).reset();
        GunRecoilState(_recoil[1]).reset();
        _reload.start(label);
        applyPose();
    }

    public function onCancelReloadPose():Void {
        if (!owns(_man)) return;
        _reload.stop();
        _wasReloading = false;
        _angles[0] = 0;
        _angles[1] = 0;
        _transition.leaveReload(Number(_root.帧计时器.当前帧数));
        applyPose();
    }

    public function dispose():Void {
        if (_disposed) return;
        var live:Boolean = owns(_man);
        _disposed = true;
        _burstActive = false;
        _reload.dispose();
        if (_owner.__tacticalAimSession != null && _owner.__tacticalAimSession.poseToken === _token) {
            TacticalAimController.suspend(_owner);
        }
        _basis.valid = false;
        _probe.ready = false;
        _token.retired = true;
        _token.ready = false;
        if (_owner.__persistentGunToken === _token) delete _owner.__persistentGunToken;
        if (live) {
            delete _man.onEnterFrame;
            delete _man.开始射击;
            delete _man.prepareStandardShotPose;
            delete _man.commitGunPoseShot;
            delete _man.startReloadPose;
            delete _man.cancelReloadPose;
            delete _man.syncCowboyBodyState;
            delete _man.__allowRunShoot;
            delete _man.__allowRunReload;
            delete _man.__cowboyDualTrigger;
            delete _man.__cowboyDualGunRig;
            delete _man.__gunAimBasis;
            if (_root.主角函数 != undefined) {
                if (typeof _root.主角函数.清理射击任务 == "function") {
                    _root.主角函数.清理射击任务(_owner, true);
                }
                if (_man.换弹标签 && typeof _root.主角函数.取消混合换弹 == "function") {
                    _root.主角函数.取消混合换弹.call(_man);
                }
            }
        }
        DressupReferenceManager.retirePersistentMan(_owner, _token);
        _man = null;
        _owner = null;
    }

    private function stepBodyState(advance:Boolean):Void {
        var unit:MovieClip = _owner;
        var st:String = unit.状态;
        var stateChanged:Boolean = (st != _bodyState);
        if (!advance && !stateChanged) return;

        _man.射击许可标签 = true;
        if (st == "双枪行走") {
            if (stateChanged) {
                _bodyState = st;
                _bodyFrame = BODY_WALK_START;
            } else if (unit.移动射击倒退) {
                _bodyFrame--;
                if (_bodyFrame < BODY_WALK_START) _bodyFrame = BODY_WALK_END;
            } else {
                _bodyFrame++;
                if (_bodyFrame > BODY_WALK_END) _bodyFrame = BODY_WALK_START;
            }
        } else if (st == "双枪跑") {
            // 双枪允许边跑边射
            if (stateChanged) {
                _bodyState = st;
                _bodyFrame = BODY_RUN_INTRO;
            } else {
                _bodyFrame++;
                if (_bodyFrame > BODY_RUN_END) _bodyFrame = BODY_RUN_START;
            }
        } else if (st == "双枪蹲") {
            if (stateChanged) {
                _bodyState = st;
                _bodyFrame = BODY_CROUCH_START;
            } else if (_bodyFrame < BODY_CROUCH_HOLD) {
                _bodyFrame++;
            } else if (_bodyFrame <= BODY_CROUCH_HOLD_END) {
                var crouchShooting:Boolean = _burstActive || isTriggerHeld() || ShootCore.isAnyShooting(unit);
                if (!unit.下蹲) {
                    _bodyFrame = BODY_CROUCH_RISE;
                } else if ((unit.上行 || unit.下行) && (unit.上下移动射击 === true || !crouchShooting)) {
                    _bodyFrame = BODY_CROUCH_JUMP_START;
                }
            } else if (_bodyFrame <= BODY_CROUCH_JUMP_END) {
                _bodyFrame++;
                if (_bodyFrame > BODY_CROUCH_JUMP_END) {
                    _bodyFrame = unit.下蹲 ? BODY_CROUCH_HOLD : BODY_CROUCH_RISE;
                }
            } else {
                _bodyFrame++;
                if (_bodyFrame > BODY_CROUCH_END) {
                    _bodyFrame = BODY_STAND_START;
                    _bodyState = "双枪站立";
                    unit.状态改变("双枪站立");
                }
            }
            if (_bodyFrame >= BODY_CROUCH_JUMP_AIR_START && _bodyFrame <= BODY_CROUCH_JUMP_AIR_END) {
                if (unit.上行) {
                    unit.移动("上", CROUCH_JUMP_MOVE_SPEED);
                } else if (unit.下行) {
                    unit.移动("下", CROUCH_JUMP_MOVE_SPEED);
                }
            }
        } else {
            if (stateChanged) {
                _bodyState = "双枪站立";
                _bodyFrame = _initialized ? BODY_STAND_START : (BODY_STAND_START + random(15));
            } else {
                _bodyFrame++;
                if (_bodyFrame > BODY_STAND_END) _bodyFrame = BODY_STAND_START;
            }
        }

        _initialized = true;
        _man.gotoAndStop(_bodyFrame);
    }

    private function copyMatrix(out:Matrix, src:Matrix):Void {
        out.a = src.a; out.b = src.b; out.c = src.c; out.d = src.d; out.tx = src.tx; out.ty = src.ty;
    }

    private function validAuthorMatrix(m:Matrix):Boolean {
        if (m == undefined || (m.a - m.a) != 0 || (m.b - m.b) != 0 || (m.c - m.c) != 0
                || (m.d - m.d) != 0 || (m.tx - m.tx) != 0 || (m.ty - m.ty) != 0) return false;
        var det:Number = m.a * m.d - m.b * m.c;
        return (det - det) == 0 && Math.abs(det) > 0.00000001;
    }

    private function sampleAuthorGuides():Boolean {
        var bodyGuide:MovieClip = _man.__cowboyBodyAuthor;
        var headGuide:MovieClip = _man.__cowboyHeadAuthor;
        if (bodyGuide == undefined || headGuide == undefined
                || bodyGuide._parent !== _man || headGuide._parent !== _man) {
            _bodySampleFrame = -1;
            return false;
        }
        if (_bodySampleFrame == _bodyFrame) return true;
        var body:Matrix = bodyGuide.transform.matrix;
        var head:Matrix = headGuide.transform.matrix;
        if (!validAuthorMatrix(body) || !validAuthorMatrix(head)) {
            _bodySampleFrame = -1;
            return false;
        }
        copyMatrix(_bodyBind, body);
        copyMatrix(_headBind, head);
        _bodySampleFrame = _bodyFrame;
        return true;
    }

    private function stagePart(index:Number, originX:Number, originY:Number, targetX:Number, targetY:Number, angle:Number):Boolean {
        var out:Matrix = _write[index];
        return GunPoseMath.writeDelta(out, _bind[index], originX, originY, targetX, targetY, angle);
    }

    private function bindCurrentParts(rdx:Number, rdy:Number, ldx:Number, ldy:Number):Boolean {
        _basis.valid = false;
        _basis.second.valid = false;
        _probe.ready = false;
        var i:Number;
        for (i = 0; i < PART_NAMES.length; i++) {
            var part:MovieClip = _man[PART_NAMES[i]];
            if (part == null || part._parent !== _man) return false;
            _parts[i] = part;
        }
        for (i = 0; i < 2; i++) {
            var slot:String = (i == 0) ? "手枪" : "手枪2";
            var gunIdx:Number = (i == 0) ? 3 : 9;
            var gun:MovieClip = _parts[gunIdx];
            var holder:MovieClip = gun.枪;
            if (holder == null || holder._parent !== gun) return false;
            var skin:MovieClip = holder.装扮;
            if (skin == null || skin._parent !== holder || skin !== _owner[slot + "_引用"]) return false;
            var tip:MovieClip = skin.枪口位置;
            if (_owner[slot] == null || tip == null || tip._parent !== skin
                    || skin.__dressupPlacementIdentity == null) return false;
            if (_skins[i] !== skin || _skinTokens[i] !== skin.__dressupPlacementIdentity) {
                _skins[i] = skin;
                _skinTokens[i] = skin.__dressupPlacementIdentity;
                GunRecoilState(_recoil[i]).reset();
            }
            var basis:Object = (i == 0) ? _basis : _basis.second;
            _mouth.x = 0; _mouth.y = 0;
            tip.localToGlobal(_mouth); gun.globalToLocal(_mouth);
            _front.x = tip._x + 256; _front.y = tip._y;
            skin.localToGlobal(_front); gun.globalToLocal(_front);
            var b:Matrix = _bind[gunIdx];
            var mx:Number = b.a * _mouth.x + b.c * _mouth.y + b.tx;
            var my:Number = b.b * _mouth.x + b.d * _mouth.y + b.ty;
            var bx:Number = b.a * (_front.x - _mouth.x) + b.c * (_front.y - _mouth.y);
            var by:Number = b.b * (_front.x - _mouth.x) + b.d * (_front.y - _mouth.y);
            var norm:Number = Math.sqrt(bx * bx + by * by);
            if (!(norm > 0.00001) || (mx - mx) != 0 || (my - my) != 0 || (norm - norm) != 0) return false;
            var dx:Number = (i == 0) ? rdx : ldx;
            var dy:Number = (i == 0) ? rdy : ldy;
            basis.pivotX = _arms[i].sx + dx;
            basis.pivotY = _arms[i].sy + dy;
            basis.boreOffset = (bx * (my - _arms[i].sy) - by * (mx - _arms[i].sx)) / norm;
            basis.bindBoreAngle = Math.atan2(by, bx);
            basis.lengthAlong = (bx * (mx - _arms[i].sx) + by * (my - _arms[i].sy)) / norm;
            basis.recoilBack = _recoil[i].back;
            basis.item = _owner[slot];
            basis.valid = true;
        }
        return true;
    }

    private function targetArm(hand:Number, angle:Number, back:Number, dx:Number, dy:Number, pivotX:Number, pivotY:Number):Void {
        var arm:Object = _arms[hand];
        var b:Matrix = _bind[arm.handIndex];
        var c:Number = Math.cos(angle);
        var s:Number = Math.sin(angle);
        var x:Number = b.tx - pivotX;
        var y:Number = b.ty - pivotY;
        var t:Object = arm.target;
        t.sx = arm.sx + dx; t.sy = arm.sy + dy;
        t.wx = pivotX + x * c - y * s - back * c + dx;
        t.wy = pivotY + x * s + y * c - back * s + dy;
        t.upper = arm.upper; t.lower = arm.lower;
        arm.angle = angle;
    }

    private function solveArm(hand:Number):Boolean {
        var arm:Object = _arms[hand];
        var t:Object = arm.target;
        var out:Object = arm.solution;
        if (!GunPoseMath.solveTwoBone(out, t.sx, t.sy, t.wx, t.wy, arm.upper, arm.lower, arm.bend)) return false;
        if (!out.reachable) return false;
        return stagePart(arm.upperIndex, arm.sx, arm.sy, t.sx, t.sy, out.upperAngle - arm.upperAngle)
            && stagePart(arm.foreIndex, _bind[arm.foreIndex].tx, _bind[arm.foreIndex].ty, out.elbowX, out.elbowY, out.lowerAngle - arm.lowerAngle)
            && stagePart(arm.handIndex, _bind[arm.handIndex].tx, _bind[arm.handIndex].ty, out.wristX, out.wristY, arm.angle);
    }

    private function relaxArm(hand:Number, angle:Number, dx:Number, dy:Number):Boolean {
        var arm:Object = _arms[hand];
        var sx:Number = arm.sx; var sy:Number = arm.sy;
        var gunIdx:Number = (hand == 0) ? 3 : 9;
        return stagePart(arm.upperIndex, sx, sy, sx + dx, sy + dy, angle)
            && stagePart(arm.foreIndex, sx, sy, sx + dx, sy + dy, angle)
            && stagePart(arm.handIndex, sx, sy, sx + dx, sy + dy, angle)
            && stagePart(gunIdx, sx, sy, sx + dx, sy + dy, angle);
    }

    // _write 同时是过渡起点。失败时恢复整套已提交矩阵，禁用两路旧开火许可。
    private function rejectPose():Void {
        _transition.restore();
        _basis.valid = _basis.second.valid = false;
        _probe.ready = false;
        _probe.rejected++;
    }

    private function commitPose():Boolean {
        var body:MovieClip = _man.身体;
        var head:MovieClip = _man.头;
        if (!_transition.apply()) return false;
        if (body != undefined) body.transform.matrix = _bodyPose;
        if (head != undefined) head.transform.matrix = _headPose;
        for (var i:Number = 0; i < PART_NAMES.length; i++) {
            if (i == 4 || i == 5) continue;
            var mc:MovieClip = _parts[i];
            if (mc != undefined && mc._parent === _man) mc.transform.matrix = _write[i];
        }
        _probe.ready = true;
        return true;
    }

    private function renderReload(rdx:Number, rdy:Number, ldx:Number, ldy:Number):Boolean {
        if (!_reload.sample(_write, 0, 0)) return false;
        var i:Number;
        for (i = 0; i < PART_NAMES.length; i++) {
            var part:MovieClip = _man[PART_NAMES[i]];
            if (part == null || part._parent !== _man) return false;
            _parts[i] = part;
        }
        // 左轮绕手腕旋转，并对齐到实时双肩位移
        for (var h:Number = 0; h < 2; h++) {
            var dx:Number = (h == 0) ? rdx : ldx;
            var dy:Number = (h == 0) ? rdy : ldy;
            var indices:Array = (h == 0) ? [0, 1, 2, 3] : [6, 7, 8, 9];
            var gun:Matrix = _write[indices[3]];
            var wrist:Matrix = _write[indices[0]];
            gun.tx = wrist.tx + 6 * gun.a;
            gun.ty = wrist.ty + 6 * gun.b;
            for (var k:Number = 0; k < 4; k++) {
                var wm:Matrix = _write[indices[k]];
                wm.tx += dx;
                wm.ty += dy;
            }
        }
        copyMatrix(_bodyPose, _bodyBind);
        copyMatrix(_headPose, _headBind);
        if (!_transition.sampleReload(_reload.elapsed)) return false;
        if (_man.身体 != undefined) _man.身体.transform.matrix = _bodyPose;
        if (_man.头 != undefined) _man.头.transform.matrix = _headPose;
        for (i = 0; i < PART_NAMES.length; i++) {
            if (i == 4 || i == 5) continue;
            _parts[i].transform.matrix = _write[i];
        }
        _probe.reloadSamples++;
        return true;
    }

    public function applyPose():Void {
        if (!owns(_man) || _root.暂停 === true) {
            _basis.valid = false;
            _probe.ready = false;
            return;
        }
        var body:MovieClip = _man.身体;
        var head:MovieClip = _man.头;
        if (body == undefined || head == undefined || body._parent !== _man || head._parent !== _man) {
            _basis.valid = false;
            _probe.ready = false;
            return;
        }
        if (!sampleAuthorGuides()) {
            _basis.valid = false;
            _probe.ready = false;
            _probe.fallbacks++;
            return;
        }
        _bodyWasDriven = true;

        var m:Matrix = _bodyBind;
        var prx:Number = m.a * RIGHT_MT_X + m.c * RIGHT_MT_Y + m.tx;
        var pry:Number = m.b * RIGHT_MT_X + m.d * RIGHT_MT_Y + m.ty;
        var plx:Number = m.a * LEFT_MT_X  + m.c * LEFT_MT_Y  + m.tx;
        var ply:Number = m.b * LEFT_MT_X  + m.d * LEFT_MT_Y  + m.ty;
        var rdx:Number = prx - _bindRx;
        var rdy:Number = pry - _bindRy;
        var ldx:Number = plx - _bindLx;
        var ldy:Number = ply - _bindLy;

        if (_man.换弹标签 === true) {
            _basis.valid = false;
            if (_basis.second != null) _basis.second.valid = false;
            _probe.ready = false;
            if (!renderReload(rdx, rdy, ldx, ldy)) rejectPose();
            return;
        }

        if (!bindCurrentParts(rdx, rdy, ldx, ldy)) {
            rejectPose();
            return;
        }

        copyMatrix(_bodyPose, _bodyBind);
        copyMatrix(_headPose, _headBind);

        var frame:Number = Number(_root.帧计时器.当前帧数);
        TacticalAimController.sampleAngle(_owner, _man, "手枪");
        var fighting:Boolean = _basis.preparing === true || _burstActive || isTriggerHeld()
            || (frame - _lastFireFrame <= POST_FIRE_HOLD_FRAMES);

        if (_transition.begin(frame, _owner, fighting)) {
            var lift:Number = -0.85 * _transition.breath;
            if (!relaxArm(0, 1.45, rdx, rdy + lift) || !relaxArm(1, 1.07, ldx, ldy + lift)) {
                rejectPose();
                return;
            }
            if (!commitPose()) { rejectPose(); return; }
            _basis.appliedAngle = 0;
            _basis.second.appliedAngle = 0;
            return;
        }

        // 未开火的跑步态：自然垂臂持枪随双肩律动；按下射击/目镜左键立即切回 IK 瞄准
        var first:Object = _basis.plan != null ? _basis.plan : _basis.displayPlan;
        var second:Object = _basis.second.plan != null ? _basis.second.plan : _basis.second.displayPlan;
        if (_bodyState == "双枪跑" && !fighting && first == null && second == null) {
            if (!relaxArm(0, 1.25, rdx, rdy) || !relaxArm(1, 0.95, ldx, ldy)) {
                rejectPose();
                return;
            }
            if (!commitPose()) { rejectPose(); return; }
            _basis.appliedAngle = 0;
            _basis.second.appliedAngle = 0;
            return;
        }

        var mainAngle:Number = _angles[0];
        var subAngle:Number = _angles[1];
        if (first != null) mainAngle = first.angle;
        if (second != null) subAngle = second.angle;
        if (first == null) {
            if (mainAngle < _basis.minAngle) mainAngle = _basis.minAngle;
            else if (mainAngle > _basis.maxAngle) mainAngle = _basis.maxAngle;
        }
        if (second == null) {
            if (subAngle < _basis.minAngle) subAngle = _basis.minAngle;
            else if (subAngle > _basis.maxAngle) subAngle = _basis.maxAngle;
        }

        var r0:GunRecoilState = _recoil[0];
        var r1:GunRecoilState = _recoil[1];
        var rad:Number = 0.0174532925199433;
        var a0:Number = (mainAngle + (first != null && _basis.preparing ? 0 : r0.pitch)) * rad;
        var a1:Number = (subAngle  + (second != null && _basis.preparing ? 0 : r1.pitch)) * rad;

        var back0:Number = r0.back; var bx0:Number = 0; var by0:Number = 0;
        var back1:Number = r1.back; var bx1:Number = 0; var by1:Number = 0;
        if (first != null) {
            bx0 = -(back0 + first.tuck) * first.cos;
            by0 = -(back0 + first.tuck) * first.sin;
            back0 = 0;
        }
        if (second != null) {
            bx1 = -(back1 + second.tuck) * second.cos;
            by1 = -(back1 + second.tuck) * second.sin;
            back1 = 0;
        }

        var near:Object = _arms[0];
        var far:Object = _arms[1];
        targetArm(0, a0, back0, rdx, rdy, near.sx, near.sy);
        targetArm(1, a1, back1, ldx, ldy, far.sx, far.sy);
        near.target.wx += bx0; near.target.wy += by0;
        far.target.wx  += bx1; far.target.wy  += by1;

        if (!solveArm(0) || !solveArm(1)) {
            rejectPose();
            return;
        }

        if (!stagePart(3, near.sx, near.sy, near.sx - back0 * Math.cos(a0) + rdx + bx0, near.sy - back0 * Math.sin(a0) + rdy + by0, a0)
                || !stagePart(9, far.sx, far.sy, far.sx - back1 * Math.cos(a1) + ldx + bx1, far.sy - back1 * Math.sin(a1) + ldy + by1, a1)) {
            rejectPose();
            return;
        }

        if (!commitPose()) { rejectPose(); return; }
        _basis.appliedAngle = a0 / rad;
        _basis.second.appliedAngle = a1 / rad;
        _basis.reachShiftX = 0;
        _basis.reachShiftY = 0;
        _probe.solves++;
    }
}
