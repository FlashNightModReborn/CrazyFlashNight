import flash.geom.Matrix;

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
    private var _reloadCommitted:Boolean;
    private var _initialized:Boolean;
    private var _partSx:Array;
    private var _partSy:Array;
    private var _partMats:Array;

    public static function attach(man:MovieClip, poseConfig:Object):CowboyLongGunRig {
        if (man == undefined || poseConfig == undefined) return null;
        var rig:CowboyLongGunRig = new CowboyLongGunRig(man, poseConfig);
        man.__cowboyLongGunRig = rig;
        return rig;
    }

    public function CowboyLongGunRig(man:MovieClip, poseConfig:Object) {
        _man = man;
        _cfg = poseConfig;
        _bodyState = "";
        _bodyFrame = BODY_STAND_START;
        _upperState = "idle";
        _poseFrame = poseConfig.idleFrame;
        _aimPitch = 0;
        _reloadCommitted = false;
        _initialized = false;

        // 缓存 7 个代码控制部件的初始 (sx, sy) 与可复用 Matrix，避免写 _rotation 破坏负 _xscale 镜像矩阵
        _partSx = [];
        _partSy = [];
        _partMats = [];
        var initParts:Array = [man.右上臂, man.右下臂, man.右手, man.枪, man.左上臂, man.左下臂, man.左手];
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
        }

        // 标记统一持枪动作模板，供 StateTransitionPlan.poseOnly 在 站立/行走/蹲 互切时保留换弹与连射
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
        stepBodyState();
        applyPose();
    }

    public function tick():Void {
        if (_root.暂停) return;
        stepBodyState();
        stepUpperState();
        applyPose();
    }

    public function syncBodyState():Void {
        stepBodyState();
        applyPose();
    }

    public function onShotPose(jumpFrameName:String):Void {
        if (jumpFrameName == "上射击") {
            _aimPitch = -30;
        } else if (jumpFrameName == "下射击") {
            _aimPitch = 30;
        } else {
            _aimPitch = 0;
        }
        _upperState = "shoot";
        _poseFrame = _cfg.shootStart;
        // 同步更新当帧姿态，保证紧随其后的枪口坐标采样精准无延迟
        applyPose();
    }

    public function onStartReloadPose(label:String):Void {
        _upperState = "reload";
        _aimPitch = 0;
        _poseFrame = _cfg.reloadStart;
        _reloadCommitted = false;
        applyPose();
    }

    public function onCancelReloadPose():Void {
        if (_upperState == "reload") {
            _upperState = (_bodyState == "长枪跑") ? "run" : "idle";
            _aimPitch = 0;
            _poseFrame = (_upperState == "run") ? _cfg.runStart : _cfg.idleFrame;
            _reloadCommitted = false;
            applyPose();
        }
    }

    public function dispose():Void {
        if (_man == undefined) return;
        delete _man.onEnterFrame;
        if (_root.主角函数 != undefined) {
            if (typeof _root.主角函数.清理射击任务 == "function") {
                _root.主角函数.清理射击任务(_man._parent, true);
            }
            if (_man.换弹标签 && typeof _root.主角函数.取消混合换弹 == "function") {
                _root.主角函数.取消混合换弹.call(_man);
            }
        }
        delete _man.__cowboyLongGunRig;
    }

    private function stepBodyState():Void {
        var unit:MovieClip = _man._parent;
        var st:String = unit.状态;
        var stateChanged:Boolean = (st != _bodyState);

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
                if (!unit.下蹲) {
                    _bodyFrame = BODY_CROUCH_RISE;
                } else if (unit.上行 || unit.下行) {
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
        _man.gotoAndStop(_bodyFrame);
    }

    private function stepUpperState():Void {
        if (_upperState == "reload") {
            if (!_man.换弹标签) {
                _upperState = (_bodyState == "长枪跑") ? "run" : "idle";
                _aimPitch = 0;
                _poseFrame = _cfg.idleFrame;
                return;
            }
            _poseFrame++;
            if (_poseFrame == _cfg.reloadCommit && !_reloadCommitted) {
                _reloadCommitted = true;
                if (typeof _man.换弹匣 == "function") _man.换弹匣();
            }
            if (_poseFrame > _cfg.reloadEnd) {
                _poseFrame = _cfg.reloadEnd;
                if (typeof _man.结束换弹 == "function") _man.结束换弹();
            }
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
        mc.transform.matrix = mat;
    }

    public function applyPose():Void {
        var bodyMc:MovieClip = _man.身体;
        if (bodyMc == undefined) return;

        var m:Matrix = bodyMc.transform.matrix;
        if (m == undefined) return;

        var prx:Number = m.a * _cfg.rightMtX + m.c * _cfg.rightMtY + m.tx;
        var pry:Number = m.b * _cfg.rightMtX + m.d * _cfg.rightMtY + m.ty;
        var plx:Number = m.a * _cfg.leftMtX  + m.c * _cfg.leftMtY  + m.tx;
        var ply:Number = m.b * _cfg.leftMtX  + m.d * _cfg.leftMtY  + m.ty;

        var pf:Number = _poseFrame;
        if (pf < 0) pf = 0;
        else if (pf >= _cfg.frameCount) pf = _cfg.frameCount - 1;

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
    }
}