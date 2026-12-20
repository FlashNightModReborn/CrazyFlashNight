import flash.geom.Matrix;
import org.flashNight.arki.unit.Action.Shoot.GunPoseMath;
import org.flashNight.arki.unit.Action.Shoot.GunPoseTransition;
import org.flashNight.arki.unit.Action.Shoot.GunReloadDriver;
import org.flashNight.arki.unit.Action.Shoot.GunRecoilState;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.TacticalAimController;

/**
 * 主角牛仔长枪统一动作模板双状态机控制器。
 * - 状态机 A（身体动作）：驱动 man 主时间轴 2..119（永不跳回第 1 帧初始化帧）
 * - 状态机 B（射击/换弹/跑姿）：通过读取每帧 身体 的 EDAPT 肩部连接点实时驱动 7 个代码控制 MC
 * - 姿态数据由素材库第 0 帧 #include CowboyLongGunPoseData.as 后传入，逻辑与美术数据解耦
 */
class org.flashNight.arki.unit.Action.Shoot.CowboyLongGunRig {

    // 1-based Flash 帧号常量（对应 长枪动作模板.xml 的 0-based index + 1）
    private static var BODY_STAND_START:Number      = 2;
    private static var BODY_STAND_END:Number        = 55;
    private static var BODY_WALK_START:Number       = 56;
    private static var BODY_WALK_END:Number         = 80;
    private static var BODY_RUN_INTRO:Number        = 81;
    private static var BODY_RUN_START:Number        = 84;
    private static var BODY_RUN_END:Number          = 103;
    private static var BODY_CROUCH_START:Number         = 104;
    private static var BODY_CROUCH_HOLD:Number          = 110;
    private static var BODY_CROUCH_HOLD_END:Number      = 112;
    private static var BODY_CROUCH_JUMP_START:Number    = 113;
    private static var BODY_CROUCH_JUMP_AIR_START:Number = 113; // 注释：起跳（113..121，共9帧）
    private static var BODY_CROUCH_JUMP_AIR_END:Number   = 121; // 注释：起跳末帧（122为落地）
    private static var BODY_CROUCH_JUMP_END:Number      = 124;  // 注释：回到蹲姿
    private static var BODY_CROUCH_RISE:Number          = 125;  // 标签：结束蹲姿
    private static var BODY_CROUCH_END:Number           = 130;
    private static var CROUCH_JUMP_MOVE_SPEED:Number    = 10;

    private var _man:MovieClip;
    private var _cfg:Object;
    private var _bodyState:String;
    private var _bodyFrame:Number;
    private var _upperState:String;
    private var _poseFrame:Number;
    private var _aimPitch:Number;
    private var _reload:GunReloadDriver;
    private var _initialized:Boolean;
    private var _partSx:Array;
    private var _partSy:Array;
    private var _partMats:Array;
    private var _transition:GunPoseTransition;
    private var _parts:Array;
    private var _bindMats:Array;
    private var _owner:MovieClip;
    private var _token:Object;
    private var _profile:Object;
    private var _basis:Object;
    private var _probe:Object;
    private var _rightArm:Object;
    private var _leftArm:Object;
    private var _rightSolve:Object;
    private var _leftSolve:Object;
    private var _shared:Object;
    private var _mouth:Object;
    private var _front:Object;
    private var _bodyBind:Matrix;
    private var _headBind:Matrix;
    private var _bodyPose:Matrix;
    private var _headPose:Matrix;
    private var _recoil:GunRecoilState;
    private var _item:Object;
    private var _skin:MovieClip;
    private var _skinIdentity:Object;
    private var _lastTick:Number;
    private var _bodySampleFrame:Number;
    private var _bodyWasDriven:Boolean;
    private var _leftGripX:Number;
    private var _leftGripY:Number;
    private var _gripsBound:Boolean;
    private var _resolvedPitch:Number;
    private var _disposed:Boolean;

    public static function attach(man:MovieClip, poseConfig:Object):CowboyLongGunRig {
        if (man == undefined || !validPoseConfig(poseConfig)) return null;
        var previous:CowboyLongGunRig = man.__cowboyLongGunRig;
        if (previous != undefined && previous.owns(man)) return previous;
        var rig:CowboyLongGunRig = new CowboyLongGunRig(man, poseConfig);
        man.__cowboyLongGunRig = rig;
        return rig;
    }

    private static function validPoseConfig(cfg:Object):Boolean {
        if (cfg == undefined || cfg.stride !== 21 || !(cfg.frameCount > 0)
                || (cfg.frameCount-cfg.frameCount) != 0 || (cfg.idleFrame-cfg.idleFrame) != 0
                || cfg.idleFrame < 0 || !(cfg.idleFrame < cfg.frameCount)
                || !(cfg.poses.length > cfg.idleFrame*21+20)
                || (cfg.rightMtX-cfg.rightMtX) != 0 || (cfg.rightMtY-cfg.rightMtY) != 0
                || (cfg.leftMtX-cfg.leftMtX) != 0 || (cfg.leftMtY-cfg.leftMtY) != 0) return false;
        var base:Number=cfg.idleFrame*21;
        for(var i:Number=0;i<21;i++) {
            var value:Number=cfg.poses[base+i];
            if ((value-value) != 0) return false;
        }
        return true;
    }

    public function CowboyLongGunRig(man:MovieClip, poseConfig:Object) {
        _man = man;
        _cfg = poseConfig;
        _owner = man._parent;
        _token = {};
        _disposed = false;
        _lastTick = -1;
        _bodySampleFrame = -1;
        _bodyWasDriven = false;
        _resolvedPitch = 0;
        _gripsBound = false;
        _profile = poseConfig.gunPoseProfile;
        if (_profile == undefined) {
            // Default amplitude is the authored f6..11 gun delta, not weapon damage.
            _profile = {minAngle:-55,maxAngle:55,torsoShare:0.12,headFollow:0.12,
                kickBack:2.5,kickPitch:-3.74,maxBack:7.5,maxPitch:9,spring:0.5,damping:0.55};
        }
        _recoil = new GunRecoilState(_profile);
        _basis = {valid:false,token:_token,item:null,pivotX:0,pivotY:0,boreOffset:0,
            bindBoreAngle:0,minAngle:_profile.minAngle,maxAngle:_profile.maxAngle};
        _probe = {advances:0,samples:0,poseWrites:0,fallbacks:0,commits:0,ready:false,
            lastAdvanceFrame:-1,profileName:poseConfig.gunPoseProfile == undefined ? "default" : "custom",
            profileMinAngle:_profile.minAngle,profileMaxAngle:_profile.maxAngle};
        _rightArm = {};
        _leftArm = {};
        _rightSolve = {};
        _leftSolve = {};
        _shared = {};
        _mouth = {x:0,y:0};
        _front = {x:0,y:0};
        _bodyBind = new Matrix();
        _headBind = new Matrix();
        _bodyPose = new Matrix();
        _headPose = new Matrix();
        man.__gunPoseToken = _token;
        man.__gunAimBasis = _basis;
        man.__gunPoseProbe = _probe;
        _bodyState = "";
        _bodyFrame = BODY_STAND_START;
        _upperState = "idle";
        _poseFrame = poseConfig.idleFrame;
        _aimPitch = 0;
        _reload=new GunReloadDriver(man,"长枪",true,poseConfig);
        _initialized = false;

        // 缓存 7 个代码控制部件的初始 (sx, sy) 与可复用 Matrix，避免写 _rotation 破坏负 _xscale 镜像矩阵
        _partSx = [];
        _partSy = [];
        _partMats = [];
        _parts = [man.右上臂, man.右下臂, man.右手, man.枪, man.左上臂, man.左下臂, man.左手];
        _bindMats = [];
        var initParts:Array = _parts;
        var defaultSx:Array = [-0.4920, -0.4912, -0.4912, -0.3279, -0.4919, -0.4912, -0.4911];
        var defaultSy:Array = [ 0.4920,  0.4912,  0.4912,  0.3279,  0.4919,  0.4912,  0.4911];
        for (var i:Number = 0; i < 7; i++) {
            var pm:Matrix = initParts[i] != undefined ? initParts[i].transform.matrix : null;
            if (pm != null && isFinite(pm.a) && isFinite(pm.d)) {
                var sx:Number = Math.sqrt(pm.a * pm.a + pm.b * pm.b);
                var sy:Number = Math.sqrt(pm.c * pm.c + pm.d * pm.d);
                if (pm.a * pm.d - pm.b * pm.c < 0) sx = -sx;
                _partSx[i] = sx;
                _partSy[i] = sy;
            } else {
                _partSx[i] = defaultSx[i];
                _partSy[i] = defaultSy[i];
            }
            _partMats[i] = new Matrix();
            var bind:Matrix = new Matrix();
            var radians:Number = _cfg.poses[_cfg.idleFrame*_cfg.stride+i*3+2]*0.017453292519943295;
            var c:Number = Math.cos(radians);
            var sn:Number = Math.sin(radians);
            bind.a = _partSx[i]*c;
            bind.b = _partSx[i]*sn;
            bind.c = -_partSy[i]*sn;
            bind.d = _partSy[i]*c;
            _bindMats[i] = bind;
        }

        // 标记统一持枪动作模板，供 StateTransitionPlan.poseOnly 在 站立/行走/蹲 互切时保留换弹与连射
        _transition=new GunPoseTransition("长枪",_probe,
            ["nearUpper","nearFore","nearHand","枪","farUpper","farFore","farHand","body","head"],
            _partMats.concat([_bodyPose,_headPose]));
        man.__unifiedGunRig = true;
        man.射击许可标签 = true;

        if (!man.初始化长枪射击函数) {
            man.初始化长枪射击函数 = _root.主角函数.初始化长枪射击函数;
        }
        if (typeof man.初始化长枪射击函数 == "function") {
            man.初始化长枪射击函数();
        }

        var self:CowboyLongGunRig = this;
        man.prepareStandardShotPose = function(jumpFrameName:String):Void {
            self.onShotPose(jumpFrameName);
        };
        man.startReloadPose = function(label:String):Void {
            self.onStartReloadPose(label);
        };
        man.cancelReloadPose = function():Void {
            self.onCancelReloadPose();
        };
        man.commitGunPoseShot = function(slot:String, item:Object, token:Object, createdCount:Number):Void {
            self.onCommittedShot(slot,item,token,createdCount);
        };
        man.onRigUnload = function():Void {
            self.dispose();
        };
        man.syncCowboyBodyState = function():Void {
            self.syncBodyState();
        };
        man.onEnterFrame = function():Void {
            self.tick();
        };

        // 立即完成首帧定位，避免第 0 帧闪烁
        stepBodyState(true);
        var initialFrame:Number = _root.帧计时器.当前帧数;
        if ((initialFrame-initialFrame) == 0) _lastTick=initialFrame;
        applyPose();
    }

    public function owns(man:MovieClip):Boolean {
        return !_disposed && _man === man && man.__gunPoseToken === _token
            && _owner.man === man;
    }

    public function tick():Void {
        if (_root.暂停 || !owns(_man)) return;
        var frame:Number = _root.帧计时器.当前帧数;
        if ((frame-frame) != 0 || !(frame > _lastTick)) return;
        _lastTick = frame;
        _probe.advances++;
        _probe.lastAdvanceFrame=frame;
        stepBodyState(true);
        if (!owns(_man)) return;
        if (_man.换弹标签) {
            _reload.advance(frame);
            if (!owns(_man)) return;
        }
        stepUpperState();
        _recoil.advance(frame,false);
        applyPose();
        if (_owner.__tacticalAimSession!=null && (_owner.__tacticalAimSession.trigger || _owner.__tacticalAimSession.secondary) && _probe.ready) TacticalAimController.driveMouse(_owner,_man);
    }

    public function syncBodyState():Void {
        if (_root.暂停 || !owns(_man)) return;
        // A routing refresh selects a body state; only the game tick advances it.
        stepBodyState(false);
        if (owns(_man)) applyPose();
    }

    public function onShotPose(jumpFrameName:String):Void {
        if (_root.暂停 || !owns(_man) || _man.换弹标签 === true) return;
        if (jumpFrameName == "上射击") _aimPitch = -30;
        else if (jumpFrameName == "下射击") _aimPitch = 30;
        else _aimPitch = 0;
        _upperState = "shoot";
        _poseFrame = _cfg.shootStart;
        // Preparation is not a recoil receipt. It only places the real muzzle.
        _basis.preparing=true;
        applyPose();
        _basis.preparing=false;
    }

    public function onCommittedShot(slot:String, item:Object, token:Object, createdCount:Number):Void {
        if (_root.暂停 || !owns(_man) || token !== _token || slot != "长枪"
                || _owner.长枪 !== item || item !== _item || !_probe.ready || !_basis.valid
                || _man.换弹标签 === true) return;
        var skin:MovieClip = _man.枪.枪.装扮;
        if (skin !== _owner.长枪_引用 || skin !== _skin
                || skin.__dressupPlacementIdentity !== _skinIdentity
                || skin.枪口位置._parent !== skin) return;
        if (_recoil.commit(_root.帧计时器.当前帧数,createdCount)) {
            _probe.commits++;
            applyPose();
        }
    }

    public function onStartReloadPose(label:String):Void {
        if (!owns(_man)) return;
        _recoil.reset();
        _basis.valid = false;
        _probe.ready = false;
        _upperState = "reload";
        _aimPitch = 0;
        _transition.enterReload();
        _reload.start(label);
        _poseFrame = _reload.position;
        applyPose();
    }

    public function onCancelReloadPose():Void {
        if (!owns(_man)) return;
        if (_upperState == "reload") {
            _upperState = (_bodyState == "长枪跑") ? "run" : "idle";
            _aimPitch = 0;
            _poseFrame = (_upperState == "run") ? _cfg.runStart : _cfg.idleFrame;
            _reload.stop();
            _transition.leaveReload(Number(_root.帧计时器.当前帧数));
            applyPose();
        }
    }

    public function dispose():Void {
        if (_disposed) return;
        // AVM1 may rebind an old MovieClip reference to a replacement with the
        // same path. The ordinary token is captured before that can happen.
        var live:Boolean = owns(_man);
        _disposed = true;
        _reload.dispose();
        if (!live) {_man=null;_owner=null;return;}
        _basis.valid = false;
        _probe.ready = false;
        delete _man.onEnterFrame;
        delete _man.prepareStandardShotPose;
        delete _man.commitGunPoseShot;
        delete _man.startReloadPose;
        delete _man.cancelReloadPose;
        delete _man.syncCowboyBodyState;
        if (_root.主角函数 != undefined) {
            if (typeof _root.主角函数.清理射击任务 == "function") {
                _root.主角函数.清理射击任务(_owner, true);
            }
            if (_man.换弹标签 && typeof _root.主角函数.取消混合换弹 == "function") {
                _root.主角函数.取消混合换弹.call(_man);
            }
        }
        delete _man.__cowboyLongGunRig;
        delete _man.__gunPoseToken;
        delete _man.__gunAimBasis;
        _man=null;
        _owner=null;
    }

    private function stepBodyState(advance:Boolean):Void {
        var unit:MovieClip = _man._parent;
        var st:String = unit.状态;
        var stateChanged:Boolean = (st != _bodyState);
        if (!advance && !stateChanged) return;

        if (st == "长枪行走") {
            _man.射击许可标签 = true;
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
        } else if (st == "长枪跑") {
            // 长枪跑禁止跑射
            _man.射击许可标签 = false;
            if (stateChanged) {
                _bodyState = st;
                _bodyFrame = BODY_RUN_INTRO;
            } else {
                _bodyFrame++;
                if (_bodyFrame > BODY_RUN_END) _bodyFrame = BODY_RUN_START;
            }
        } else if (st == "长枪蹲") {
            _man.射击许可标签 = true;
            if (stateChanged) {
                _bodyState = st;
                _bodyFrame = BODY_CROUCH_START;
            } else if (_bodyFrame < BODY_CROUCH_HOLD) {
                _bodyFrame++;
            } else if (_bodyFrame <= BODY_CROUCH_HOLD_END) {
                var crouchShooting:Boolean = (_upperState == "shoot") || (unit.动作A === true) || ShootCore.isAnyShooting(unit);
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
                    _bodyState = "长枪站立";
                    unit.状态改变("长枪站立");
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
            _man.射击许可标签 = true;
            if (stateChanged) {
                _bodyState = "长枪站立";
                _bodyFrame = _initialized ? BODY_STAND_START : (BODY_STAND_START + random(15));
            } else {
                _bodyFrame++;
                if (_bodyFrame > BODY_STAND_END) _bodyFrame = BODY_STAND_START;
            }
        }

        _initialized = true;
        _bodySampleFrame = -1;
        _man.gotoAndStop(_bodyFrame);
    }

    private function stepUpperState():Void {
        if (_upperState == "reload") {
            if (!_man.换弹标签) onCancelReloadPose();
            else _poseFrame=Math.min(_cfg.reloadEnd,_reload.position);
            return;
        }

        if (_upperState == "shoot") {
            _poseFrame++;
            if (_poseFrame > _cfg.shootEnd) {
                _aimPitch = 0;
                if (_bodyState == "长枪跑") {
                    _upperState = "run";
                } else {
                    _upperState = "idle";
                    _poseFrame = _cfg.idleFrame;
                    return;
                }
            } else {
                return;
            }
        }

        if (_bodyState == "长枪跑") {
            _upperState = "run";
            _aimPitch = 0;
            var runOff:Number = _bodyFrame >= BODY_RUN_START ? (_bodyFrame - BODY_RUN_START) : 0;
            var runMax:Number = _cfg.runEnd - _cfg.runStart;
            if (runOff > runMax) runOff = runMax;
            _poseFrame = _cfg.runStart + runOff;
        } else {
            _upperState = "idle";
            _aimPitch = 0;
            _poseFrame = _cfg.idleFrame;
        }
    }

    private function writePartTransform(idx:Number, mc:MovieClip, tx:Number, ty:Number, rotDeg:Number):Void {
        if (mc == undefined) return;
        var rad:Number = rotDeg * 0.017453292519943295;
        var cosR:Number = Math.cos(rad);
        var sinR:Number = Math.sin(rad);
        var sx:Number = _partSx[idx];
        var sy:Number = _partSy[idx];
        var mat:Matrix = _partMats[idx];
        mat.a = sx * cosR;
        mat.b = sx * sinR;
        mat.c = -sy * sinR;
        mat.d = sy * cosR;
        mat.tx = tx;
        mat.ty = ty;
    }

    private function applyAuthoredPose(m:Matrix):Void {
        // Authored run/fallback poses use the same complete staging transaction
        // as IK and reload. The next transition must start from what was shown.
        copyMatrix(_bodyPose,m);
        if (_bodyWasDriven) copyMatrix(_headPose,_headBind);
        else copyMatrix(_headPose,_man.头.transform.matrix);
        var prx:Number = m.a * _cfg.rightMtX + m.c * _cfg.rightMtY + m.tx;
        var pry:Number = m.b * _cfg.rightMtX + m.d * _cfg.rightMtY + m.ty;
        var plx:Number = m.a * _cfg.leftMtX  + m.c * _cfg.leftMtY  + m.tx;
        var ply:Number = m.b * _cfg.leftMtX  + m.d * _cfg.leftMtY  + m.ty;

        var pf:Number = _poseFrame;
        if (pf < 0) pf = 0;
        else if (pf >= _cfg.frameCount) pf = _cfg.frameCount - 1;

        if (_upperState=="reload") {
            // Position and rotation are shoulder-relative in this donor.
            var frame:Number=Math.floor(pf);
            var part:Number=pf-frame;
            var next:Number=Math.min(frame+1,_cfg.reloadEnd)*_cfg.stride;
            var data:Array=_cfg.poses;
            for (var j:Number=0;j<7;j++) {
                var ia:Number=frame*_cfg.stride+j*3;
                var ib:Number=next+j*3;
                var arc:Number=(data[ib+2]-data[ia+2]+540)%360-180;
                writePartTransform(j,_parts[j],(j<4 ? prx : plx)+data[ia]+(data[ib]-data[ia])*part,
                    (j<4 ? pry : ply)+data[ia+1]+(data[ib+1]-data[ia+1])*part,data[ia+2]+arc*part);
            }
            if (!_transition.sampleReload(_reload.elapsed)) {
                // Failed blending keeps the last complete display pose. A
                // restored matrix set never restores a previous firing grant.
                _basis.valid=false;_probe.ready=false;
                _probe.poseMode="transition-rejected";
                return;
            }
            _man.身体.transform.matrix=_bodyPose;
            _man.头.transform.matrix=_headPose;
            for (j=0;j<7;j++) _parts[j].transform.matrix=_partMats[j];
            return;
        }
        var base:Number = pf * _cfg.stride;
        var poses:Array = _cfg.poses;
        var pitch:Number = _aimPitch;

        var p0:MovieClip = _man.右上臂;
        var p1:MovieClip = _man.右下臂;
        var p2:MovieClip = _man.右手;
        var p3:MovieClip = _man.枪;
        var p4:MovieClip = _man.左上臂;
        var p5:MovieClip = _man.左下臂;
        var p6:MovieClip = _man.左手;

        if (pitch == 0) {
            writePartTransform(0, p0, prx + poses[base],      pry + poses[base + 1],  poses[base + 2]);
            writePartTransform(1, p1, prx + poses[base + 3],  pry + poses[base + 4],  poses[base + 5]);
            writePartTransform(2, p2, prx + poses[base + 6],  pry + poses[base + 7],  poses[base + 8]);
            writePartTransform(3, p3, prx + poses[base + 9],  pry + poses[base + 10], poses[base + 11]);
            writePartTransform(4, p4, plx + poses[base + 12], ply + poses[base + 13], poses[base + 14]);
            writePartTransform(5, p5, plx + poses[base + 15], ply + poses[base + 16], poses[base + 17]);
            writePartTransform(6, p6, plx + poses[base + 18], ply + poses[base + 19], poses[base + 20]);
        } else {
            var rad:Number = pitch * 0.017453292519943295;
            var cosA:Number = Math.cos(rad);
            var sinA:Number = Math.sin(rad);
            var vx:Number;
            var vy:Number;

            vx = poses[base];      vy = poses[base + 1];
            writePartTransform(0, p0, prx + vx * cosA - vy * sinA, pry + vx * sinA + vy * cosA, poses[base + 2] + pitch);

            vx = poses[base + 3];  vy = poses[base + 4];
            writePartTransform(1, p1, prx + vx * cosA - vy * sinA, pry + vx * sinA + vy * cosA, poses[base + 5] + pitch);

            vx = poses[base + 6];  vy = poses[base + 7];
            writePartTransform(2, p2, prx + vx * cosA - vy * sinA, pry + vx * sinA + vy * cosA, poses[base + 8] + pitch);

            vx = poses[base + 9];  vy = poses[base + 10];
            writePartTransform(3, p3, prx + vx * cosA - vy * sinA, pry + vx * sinA + vy * cosA, poses[base + 11] + pitch);

            vx = (plx + poses[base + 12]) - prx; vy = (ply + poses[base + 13]) - pry;
            writePartTransform(4, p4, prx + vx * cosA - vy * sinA, pry + vx * sinA + vy * cosA, poses[base + 14] + pitch);

            vx = (plx + poses[base + 15]) - prx; vy = (ply + poses[base + 16]) - pry;
            writePartTransform(5, p5, prx + vx * cosA - vy * sinA, pry + vx * sinA + vy * cosA, poses[base + 17] + pitch);

            vx = (plx + poses[base + 18]) - prx; vy = (ply + poses[base + 19]) - pry;
            writePartTransform(6, p6, prx + vx * cosA - vy * sinA, pry + vx * sinA + vy * cosA, poses[base + 20] + pitch);
        }
        if (!_transition.acceptAuthored()) {
            _basis.valid=false;_probe.ready=false;
            _probe.poseMode="transition-rejected";
            return;
        }
        // Older assets without guides still belong to the native timeline.
        // Cache their sampled matrices without claiming their display writer.
        if (_bodyWasDriven) {
            _man.身体.transform.matrix=_bodyPose;
            _man.头.transform.matrix=_headPose;
        }
        for (var i:Number=0;i<7;i++) _parts[i].transform.matrix=_partMats[i];
    }

    private function copyMatrix(out:Matrix, src:Matrix):Void {
        out.a=src.a;out.b=src.b;out.c=src.c;out.d=src.d;out.tx=src.tx;out.ty=src.ty;
    }

    private function validAuthorMatrix(m:Matrix):Boolean {
        if (m == undefined || (m.a-m.a) != 0 || (m.b-m.b) != 0 || (m.c-m.c) != 0
                || (m.d-m.d) != 0 || (m.tx-m.tx) != 0 || (m.ty-m.ty) != 0) return false;
        var det:Number=m.a*m.d-m.b*m.c;
        return (det-det) == 0 && Math.abs(det) > 0.00000001;
    }

    private function sampleAuthorGuides():Boolean {
        // A scripted transform can retain ownership across gotoAndStop. These
        // two empty native tracks are never written and retain authored easing.
        var bodyGuide:MovieClip=_man.__cowboyBodyAuthor;
        var headGuide:MovieClip=_man.__cowboyHeadAuthor;
        if (bodyGuide == undefined || headGuide == undefined
                || bodyGuide._parent !== _man || headGuide._parent !== _man) {
            _bodySampleFrame=-1;
            return false;
        }
        if (_bodySampleFrame == _bodyFrame) return true;
        var body:Matrix=bodyGuide.transform.matrix;
        var head:Matrix=headGuide.transform.matrix;
        if (!validAuthorMatrix(body) || !validAuthorMatrix(head)) {
            _bodySampleFrame=-1;
            return false;
        }
        copyMatrix(_bodyBind,body);
        copyMatrix(_headBind,head);
        _bodySampleFrame=_bodyFrame;
        return true;
    }

    private function updateBindParts(prx:Number, pry:Number, plx:Number, ply:Number):Void {
        var poses:Array = _cfg.poses;
        var base:Number = _cfg.idleFrame*_cfg.stride;
        var i:Number;
        var mat:Matrix;
        for (i=0;i<7;i++) {
            mat=_bindMats[i];
            mat.tx=(i<4 ? prx : plx)+poses[base+i*3];
            mat.ty=(i<4 ? pry : ply)+poses[base+i*3+1];
        }
        if (!_gripsBound) {
            _leftGripX=_bindMats[6].tx-_bindMats[3].tx;
            _leftGripY=_bindMats[6].ty-_bindMats[3].ty;
            _gripsBound=true;
        }
    }

    private function updateAimBasis(prx:Number, pry:Number):Boolean {
        _basis.valid=false;
        _probe.ready=false;
        var gun:MovieClip=_man.枪;
        var holder:MovieClip=gun.枪;
        var skin:MovieClip=holder.装扮;
        var tip:MovieClip=skin.枪口位置;
        var item:Object=_owner.长枪;
        if (item == undefined || skin == undefined || skin !== _owner.长枪_引用
                || skin._parent !== holder || holder._parent !== gun
                || tip._parent !== skin || gun._parent !== _man
                || skin.__dressupPlacementIdentity == null) return false;
        for (var i:Number=0;i<7;i++) {
            if (_parts[i]._parent !== _man) return false;
        }
        if (_item !== item || _skin !== skin || _skinIdentity !== skin.__dressupPlacementIdentity) {
            _item=item;_skin=skin;_skinIdentity=skin.__dressupPlacementIdentity;_recoil.reset();
        }
        // Convert through the live skin, then cancel its outer rack transform.
        // This preserves weapon-internal mechanics and negative skin scaling.
        _mouth.x=0;_mouth.y=0;
        tip.localToGlobal(_mouth);gun.globalToLocal(_mouth);
        _front.x=tip._x+256;_front.y=tip._y;
        skin.localToGlobal(_front);gun.globalToLocal(_front);
        var bind:Matrix=_bindMats[3];
        var mx:Number=bind.a*_mouth.x+bind.c*_mouth.y+bind.tx;
        var my:Number=bind.b*_mouth.x+bind.d*_mouth.y+bind.ty;
        var dx:Number=bind.a*(_front.x-_mouth.x)+bind.c*(_front.y-_mouth.y);
        var dy:Number=bind.b*(_front.x-_mouth.x)+bind.d*(_front.y-_mouth.y);
        var norm:Number=Math.sqrt(dx*dx+dy*dy);
        if (!(norm > 0.00001) || (mx-mx) != 0 || (my-my) != 0 || (norm-norm) != 0) return false;
        _basis.pivotX=prx;
        _basis.pivotY=pry;
        _basis.boreOffset=(dx*(my-pry)-dy*(mx-prx))/norm;
        _basis.bindBoreAngle=Math.atan2(dy,dx);
        _basis.lengthAlong=(dx*(mx-prx)+dy*(my-pry))/norm;
        var spanX:Number=_bindMats[4].tx-_bindMats[0].tx;
        var spanY:Number=_bindMats[4].ty-_bindMats[0].ty;
        _basis.span=Math.sqrt(spanX*spanX+spanY*spanY);
        _basis.item=item;
        _basis.valid=true;
        _probe.ready=true;
        return true;
    }

    private function setArm(arm:Object, first:Number, sx:Number, sy:Number, wx:Number, wy:Number):Void {
        var upper:Matrix=_bindMats[first];
        var lower:Matrix=_bindMats[first+1];
        var hand:Matrix=_bindMats[first+2];
        var ux:Number=lower.tx-upper.tx;
        var uy:Number=lower.ty-upper.ty;
        var lx:Number=hand.tx-lower.tx;
        var ly:Number=hand.ty-lower.ty;
        arm.sx=sx;arm.sy=sy;arm.wx=wx;arm.wy=wy;
        arm.upper=Math.sqrt(ux*ux+uy*uy);
        arm.lower=Math.sqrt(lx*lx+ly*ly);
        arm.upperBindAngle=Math.atan2(uy,ux);
        arm.lowerBindAngle=Math.atan2(ly,lx);
        // (肩→腕) × (肩→肘) 决定肘侧。父容器镜像不改变这个局部方向。
        arm.bend=uy*lx-ux*ly < 0 ? -1 : 1;
    }

    private function writeArm(first:Number, arm:Object, solved:Object):Void {
        var upper:Matrix=_bindMats[first];
        var lower:Matrix=_bindMats[first+1];
        GunPoseMath.writeDelta(_partMats[first],upper,upper.tx,upper.ty,arm.sx,arm.sy,
            solved.upperAngle-arm.upperBindAngle);
        GunPoseMath.writeDelta(_partMats[first+1],lower,lower.tx,lower.ty,solved.elbowX,solved.elbowY,
            solved.lowerAngle-arm.lowerBindAngle);
    }

    public function applyPose():Void {
        if (!owns(_man) || _root.暂停) return;
        var body:MovieClip=_man.身体;
        var head:MovieClip=_man.头;
        if (body == undefined || head == undefined || body._parent !== _man || head._parent !== _man) {
            _basis.valid=false;_probe.ready=false;_probe.poseMode="not-ready";return;
        }
        _probe.samples++;
        if (!sampleAuthorGuides()) {
            _basis.valid=false;_probe.ready=false;_probe.fallbacks++;
            _probe.poseMode="not-ready-author-guide";
            // Never read a previously driven body/head as an authored baseline.
            // An older asset may still use the original keyboard path as long
            // as this controller has never claimed body/head matrix ownership.
            if (_bodyWasDriven) return;
            var author:Matrix=body.transform.matrix;
            if (!validAuthorMatrix(author)) return;
            var arx:Number=author.a*_cfg.rightMtX+author.c*_cfg.rightMtY+author.tx;
            var ary:Number=author.b*_cfg.rightMtX+author.d*_cfg.rightMtY+author.ty;
            var alx:Number=author.a*_cfg.leftMtX+author.c*_cfg.leftMtY+author.tx;
            var aly:Number=author.b*_cfg.leftMtX+author.d*_cfg.leftMtY+author.ty;
            updateBindParts(arx,ary,alx,aly);
            updateAimBasis(arx,ary);
            _basis.valid=false;
            if (_upperState == "reload" || _bodyState == "长枪跑") _probe.ready=false;
            _probe.poseMode="authored-no-guide";
            _resolvedPitch=_aimPitch;
            applyAuthoredPose(author);
            return;
        }
        _bodyWasDriven=true;
        if (_upperState == "reload" || _bodyState == "长枪跑") {
            if (_upperState!="reload") _transition.reset();
            _probe.poseMode="authored-control";
            _basis.valid=false;
            _probe.ready=false;
            applyAuthoredPose(_bodyBind);
            return;
        }
        var m:Matrix=_bodyBind;
        var prx:Number=m.a*_cfg.rightMtX+m.c*_cfg.rightMtY+m.tx;
        var pry:Number=m.b*_cfg.rightMtX+m.d*_cfg.rightMtY+m.ty;
        var plx:Number=m.a*_cfg.leftMtX+m.c*_cfg.leftMtY+m.tx;
        var ply:Number=m.b*_cfg.leftMtX+m.d*_cfg.leftMtY+m.ty;
        updateBindParts(prx,pry,plx,ply);
        if (!updateAimBasis(prx,pry)) {
            _probe.poseMode="not-ready";
            _probe.fallbacks++;
            applyAuthoredPose(_bodyBind);
            return;
        }
        var sample:Number=TacticalAimController.sampleAngle(_owner,_man,"长枪");
        // Preserve both native sockets and the foregrip. A resting muzzle
        // never feeds the first projectile: onShotPose sets preparing first.
        var down:Boolean=_transition.begin(Number(_root.帧计时器.当前帧数),_owner,
            _basis.preparing || _upperState!="idle" || _man.换弹标签 || _man.reloadFrameControlRequest || _man.reloadFrameControlActive);
        var pitch:Number=(sample-sample) == 0 ? sample : _aimPitch;
        if (down) pitch=47;
        _resolvedPitch=pitch;
        var plan:Object=_basis.plan;
        var rad:Number=(pitch+(plan!=null && _basis.preparing ? 0 : _recoil.pitch))*0.017453292519943295;
        var cosine:Function=Math.cos;
        var sine:Function=Math.sin;
        var c:Number=cosine(rad);
        var sn:Number=sine(rad);
        var bore:Number=_basis.bindBoreAngle+pitch*0.017453292519943295;
        var kickX:Number=-_recoil.back*cosine(bore);
        var kickY:Number=-_recoil.back*sine(bore);
        var torso:Number=_profile.torsoShare;
        if ((torso-torso) != 0 || torso < 0 || torso > 1) torso=0;
        // Body and head share the small shoulder displacement; arm/grip targets
        // include the whole impulse, so this does not multiply recoil amplitude.
        var moveX:Number=kickX*torso;
        var moveY:Number=kickY*torso;
        moveY-=0.85*_transition.breath;kickY-=0.85*_transition.breath;
        var lean:Number=0;
        if (plan!=null) {
            lean=plan.lean;
            moveX+=plan.dx;moveY+=plan.dy;
            kickX+=plan.dx-plan.cos*plan.tuck;
            kickY+=plan.dy-plan.sin*plan.tuck;
        }
        GunPoseMath.writeDelta(_bodyPose,_bodyBind,prx,pry,prx+moveX,pry+moveY,lean);
        if (head != undefined) {
            var follow:Number=_profile.headFollow;
            if ((follow-follow) != 0 || follow < 0 || follow > 1) follow=0;
            GunPoseMath.writeDelta(_headPose,_headBind,prx,pry,prx+moveX,pry+moveY,lean);
            GunPoseMath.writeDelta(_headPose,_headBind,_headBind.tx,_headBind.ty,
                _headPose.tx,_headPose.ty,lean+pitch*follow*0.017453292519943295);
        }
        var right:Matrix=_bindMats[2];
        var gun:Matrix=_bindMats[3];
        var left:Matrix=_bindMats[6];
        // Keep the support grip at its bound offset on this same gun as the
        // live shoulder sockets move with breathing/walking/crouching.
        var rx:Number=right.tx-prx;
        var ry:Number=right.ty-pry;
        var lx:Number=gun.tx+_leftGripX-prx;
        var ly:Number=gun.ty+_leftGripY-pry;
        setArm(_rightArm,0,_bindMats[0].tx+moveX,_bindMats[0].ty+moveY,
            prx+c*rx-sn*ry+kickX,pry+sn*rx+c*ry+kickY);
        setArm(_leftArm,4,_bindMats[4].tx+moveX,_bindMats[4].ty+moveY,
            prx+c*lx-sn*ly+kickX,pry+sn*lx+c*ly+kickY);
        if (plan!=null) {
            GunPoseMath.turnSocket(_rightArm,prx+moveX,pry+moveY,plan.turn);
            GunPoseMath.turnSocket(_leftArm,prx+moveX,pry+moveY,plan.turn);
        }
        if (!GunPoseMath.fitSharedGrip(_shared,_rightArm,_leftArm)
                || !GunPoseMath.solveTwoBone(_rightSolve,_rightArm.sx,_rightArm.sy,
                    _rightArm.wx+_shared.dx,_rightArm.wy+_shared.dy,_rightArm.upper,_rightArm.lower,_rightArm.bend)
                || !GunPoseMath.solveTwoBone(_leftSolve,_leftArm.sx,_leftArm.sy,
                    _leftArm.wx+_shared.dx,_leftArm.wy+_shared.dy,_leftArm.upper,_leftArm.lower,_leftArm.bend)
                || !_rightSolve.reachable || !_leftSolve.reachable) {
            // Match the persistent rig's pose transaction: keep both the
            // last display and its staging source, and revoke old fire rights.
            _transition.restore();
            _basis.valid=false;_probe.ready=false;
            _probe.poseMode="not-ready-solve";
            _probe.fallbacks++;
            return;
        }
        writeArm(0,_rightArm,_rightSolve);
        writeArm(4,_leftArm,_leftSolve);
        var shiftX:Number=kickX+_shared.dx;
        var shiftY:Number=kickY+_shared.dy;
        GunPoseMath.writeDelta(_partMats[2],right,prx,pry,prx+shiftX,pry+shiftY,rad);
        GunPoseMath.writeDelta(_partMats[3],gun,prx,pry,prx+shiftX,pry+shiftY,rad);
        // The original left hand matrix is translated onto the fixed grip first.
        left.tx=gun.tx+_leftGripX;
        left.ty=gun.ty+_leftGripY;
        GunPoseMath.writeDelta(_partMats[6],left,prx,pry,prx+shiftX,pry+shiftY,rad);
        if (!_transition.apply()) {
            _basis.valid=false;_probe.ready=false;
            _probe.poseMode="transition-rejected";
            return;
        }
        body.transform.matrix=_bodyPose;
        head.transform.matrix=_headPose;
        for (var i:Number=0;i<7;i++) _parts[i].transform.matrix=_partMats[i];
        _probe.poseMode=_probe.restPhase>0 ? "rest" : "procedural";
        _basis.reachShiftX=_shared.dx;
        _basis.reachShiftY=_shared.dy;
        _basis.appliedAngle=rad*57.29577951308232;
        _probe.poseWrites++;
    }

}
