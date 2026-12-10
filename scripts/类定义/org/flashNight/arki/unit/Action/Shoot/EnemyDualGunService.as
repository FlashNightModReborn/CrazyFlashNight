import org.flashNight.arki.unit.Action.Shoot.*;

/** 常驻双枪敌人的攻击窗口。武器提交与换弹仍使用标准枪械核心。 */
class org.flashNight.arki.unit.Action.Shoot.EnemyDualGunService {
    private static var nextSessionId:Number = 0;

    public static function prepareUnit(target:Object):Void {
        var shared:Object = _root.主角函数;
        var entries:Array = ["装载主动战技", "装载副武器控制槽", "装载生命周期函数", "完成生命周期函数装载"];
        for (var i:Number = 0; i < entries.length; i++) {
            var key:String = entries[i];
            if (typeof target[key] != "function" && typeof shared[key] == "function") {
                target[key] = shared[key];
            }
        }
        if (target.装备能力 == null) target.装备能力 = {};
        target.装备能力.复合枪械 = false;
        target.装备能力.自动抡枪 = false;
        target.hasDressup = true;
        target.enableShoot = true;
    }

    private static var RELOAD_MAX_TICKS:Number = 60;
    private static var RELOAD_NUDGE_STALL:Number = 2;
    private static var RELOAD_ABORT_STALL:Number = 6;
    private static var RELOAD_START_FRAME:Number = 17;
    private static var RELOAD_END_FRAME:Number = 49;

    // 削弱版重装外骨骼移动射击：仅慢速拉距/前压（约 0.35 倍步速，无冲刺/滑铲），换弹仍站桩。
    private static var MOVE_SHOOT_START_FRAME:Number = 50;
    private static var MOVE_SHOOT_FRAMES:Number = 32;
    // 双枪攻击时间轴依次存放完整步态、低幅度过渡、高幅度过渡，各 32 帧。
    private static var STRIDE_BLEND_LEVELS:Number = 3;
    private static var STRIDE_RATE:Number = 0.5;
    private static var STRIDE_RATE_STEP:Number = STRIDE_RATE / STRIDE_BLEND_LEVELS;
    private static var OVERLAP_MIN_X:Number = 95;
    private static var FIRE_CLEARANCE_X:Number = 24;
    private static var ADVANCE_START_X:Number = 240;
    private static var MAX_FIRE_RANGE_X:Number = 540;
    private static var Z_ALIGN_DEADZONE:Number = 12;
    private static var MAX_MOVE_X_SPEED:Number = 1.5;
    private static var MAX_MOVE_Z_SPEED:Number = 0.75;
    private static var MOVE_SPEED_RATIO:Number = 0.35;
    private static var TURN_DEADZONE_X:Number = 18;
    private static var TURN_COOLDOWN:Number = 12;
    private static var OVERLAP_FIRE_FALLBACK_TICKS:Number = 15;
    private static var WALL_FIRE_FALLBACK_TICKS:Number = 4;

    public static function initAndStartDualShoot(man:MovieClip, unit:MovieClip, maxShootFrames:Number):Void {
        if (unit == null || man == null || unit.man !== man || unit._parent == undefined
                || !(unit.hp > 0) || unit.状态 != "双枪攻击" || unit.攻击模式 != "双枪") return;
        stopForUnit(unit);

        unit.手枪射击 = WeaponFireCore.PISTOL_SHOOT;
        unit.手枪2射击 = WeaponFireCore.PISTOL2_SHOOT;
        ShootInitCore.initDualGun(man, unit);
        // 本窗口只从控制器调度，时间轴仍可调用标准的三段换弹入口。
        man.开始射击 = ignoreTimelineFire;
        man.主手开始射击 = ignoreTimelineFire;
        man.副手开始射击 = ignoreTimelineFire;
        unit.上行 = false;
        unit.下行 = false;
        unit.动作A = false;
        unit.动作B = false;

        var sessionId:Number = ++nextSessionId;
        var mobileCapable:Boolean = canMobileShoot(unit, man);
        var session:Object = {
            id:sessionId, man:man, elapsed:0,
            main:createLane(man, "手枪", ShootCore.primaryParams, man.主手射击速度),
            sub:createLane(man, "手枪2", ShootCore.secondaryParams, man.副手射击速度),
            limit:maxShootFrames > 1 ? maxShootFrames : 65,
            reloading:false, reloadTicks:0, lastReloadFrame:-1, reloadStallTicks:0,
            reloadActions:man.重装换弹回调, reloadFrame:0,
            mobileCapable:mobileCapable, blendedStride:Number(man._totalframes)
                >= MOVE_SHOOT_START_FRAME + MOVE_SHOOT_FRAMES * STRIDE_BLEND_LEVELS - 1,
            strideBlend:0, strideRate:0, strideAccum:0, finishing:false,
            nextTurnAt:0, overlapHoldTicks:0, retreatBlockedTicks:0,
            recoilPrimary:{holder:null, baseX:0, until:0},
            recoilSecondary:{holder:null, baseX:0, until:0}
        };
        // 优先挂在 unit 自身动态子剪辑（随 unit 卸载自动回收，不争用 _root 层级），失败再回退 _root。
        var clock:MovieClip = createClock(unit, sessionId);
        if (clock == undefined) {
            if (typeof unit.动画完毕 == "function") unit.动画完毕();
            return;
        }
        if (mobileCapable && typeof man.prepareStandardShotPose != "function") {
            session.poseHandler = createShotPoseHandler(unit, session);
            man.prepareStandardShotPose = session.poseHandler;
        }
        session.clock = clock;
        clock.onEnterFrame = createHeartbeat(unit, session);
        unit.__enemyDualGunSession = session;
        man.__enemyDualGunSession = session;
        advance(unit, session, false);
    }

    private static function createClock(unit:MovieClip, sessionId:Number):MovieClip {
        var name:String = "__enemyDualGunClock" + sessionId;
        var clock:MovieClip = null;
        if (typeof unit.createEmptyMovieClip == "function" && typeof unit.getNextHighestDepth == "function") {
            clock = unit.createEmptyMovieClip(name, unit.getNextHighestDepth());
        }
        if (clock == undefined && _root != undefined && typeof _root.createEmptyMovieClip == "function") {
            clock = _root.createEmptyMovieClip(name, _root.getNextHighestDepth());
        }
        return clock;
    }

    private static function ignoreTimelineFire():Void {}

    /** @10/@14 停帧校验：挡住 AVM1 已入队旧 Stop 误停换弹帧，并在无活会话时直接退场。 */
    public static function handleHoldFrame(man:MovieClip, expectedFrame:Number):Void {
        if (man == null || man._currentframe != expectedFrame || man.换弹标签 === true) return;
        var unit:Object = man._parent;
        var session:Object = man.__enemyDualGunSession;
        if (session != null && ownsAttack(unit, session) && !session.reloading && session.clock != undefined) {
            man.stop();
        } else if (session != null && unit != null && unit.__enemyDualGunSession === session) {
            retire(unit, session, unit.man === man);
        } else if (unit != null && unit.man === man && typeof unit.动画完毕 == "function") {
            unit.动画完毕();
        }
    }

    /** @16 换弹段入口校验：禁止外部裸 play() 在未授权换弹时跌进换弹段丢失射击许可。 */
    public static function checkReloadEntry(man:MovieClip):Void {
        if (man == null || man.换弹标签 === true) return;
        var unit:Object = man._parent;
        var session:Object = man.__enemyDualGunSession;
        if (session != null && ownsAttack(unit, session) && !session.reloading && session.clock != undefined) {
            man.gotoAndStop(15);
            return;
        }
        if (session != null && unit != null && unit.__enemyDualGunSession === session) {
            retire(unit, session, unit.man === man);
            return;
        }
        if (unit != null && unit.man === man && typeof unit.动画完毕 == "function") {
            unit.动画完毕();
        }
    }

    /** @48 收尾入口：由时间轴自然结束时先退休会话，再走敌人模板退场。 */
    public static function finishFromTimeline(man:MovieClip):Void {
        if (man == null) return;
        var unit:Object = man._parent;
        if (unit == null || unit.man !== man) return;
        var session:Object = unit.__enemyDualGunSession;
        if (session != null && session.man === man) {
            retire(unit, session, true);
        } else if (typeof unit.动画完毕 == "function") {
            unit.动画完毕();
        }
    }

    private static function createHeartbeat(unit:Object, session:Object):Function {
        return function():Void {
            EnemyDualGunService.advance(unit, session, true);
        };
    }

    private static function ownsAttack(unit:Object, session:Object):Boolean {
        return unit.__enemyDualGunSession === session && unit._parent != undefined
            && unit.hp > 0 && unit.状态 == "双枪攻击" && unit.攻击模式 == "双枪"
            && unit.man === session.man && session.man.__enemyDualGunSession === session;
    }

    private static function canMobileShoot(unit:Object, man:Object):Boolean {
        return unit != null && man != null
            && Number(man._totalframes) >= (MOVE_SHOOT_START_FRAME + MOVE_SHOOT_FRAMES - 1)
            && typeof unit.移动 == "function";
    }

    private static function createShotPoseHandler(unit:Object, session:Object):Function {
        return function(frame:String):Void {
            if (unit.__enemyDualGunSession !== session || session.reloading) return;
            if (session.strideBlend > 0) {
                EnemyDualGunService.armMobileRecoil(session, frame == "射击2");
                return;
            }
            EnemyDualGunService.clearMobileRecoil(session);
            this.gotoAndPlay(frame);
        };
    }

    private static function restoreRecoilSlot(slot:Object):Void {
        if (slot == null || slot.holder == null) return;
        if (slot.holder._parent != undefined) {
            slot.holder._x = slot.baseX;
        }
        slot.holder = null;
    }

    private static function resetMobileRecoil(session:Object):Void {
        if (session == null) return;
        restoreRecoilSlot(session.recoilPrimary);
        restoreRecoilSlot(session.recoilSecondary);
    }

    private static function clearMobileRecoil(session:Object):Void {
        if (session == null) return;
        resetMobileRecoil(session);
        if (session.recoilPrimary != null) session.recoilPrimary.until = 0;
        if (session.recoilSecondary != null) session.recoilSecondary.until = 0;
    }

    private static function armMobileRecoil(session:Object, offhand:Boolean):Void {
        var slot:Object = offhand ? session.recoilSecondary : session.recoilPrimary;
        if (slot != null) slot.until = session.elapsed + 2;
    }

    private static function applyRecoilSlot(man:Object, outerName:String, slot:Object, now:Number):Void {
        if (slot == null || !(now < slot.until)) return;
        var outer:MovieClip = man[outerName];
        var holder:MovieClip = outer != null ? outer.枪 : null;
        if (holder == null || holder._parent !== outer) return;
        slot.holder = holder;
        slot.baseX = holder._x;
        holder._x = slot.baseX - 2.5;
    }

    private static function applyMobileRecoil(session:Object):Void {
        if (session == null || session.reloading || session.man == null) return;
        applyRecoilSlot(session.man, "枪", session.recoilPrimary, session.elapsed);
        applyRecoilSlot(session.man, "枪2", session.recoilSecondary, session.elapsed);
    }

    private static function targetInRange(unit:Object, session:Object):Boolean {
        var target:Object = _root.gameworld[unit.攻击目标];
        if (target == null || !(target.hp > 0)) return false;
        var rawDx:Number = target._x - unit._x;
        var absZ:Number = Math.abs(target.Z轴坐标 - unit.Z轴坐标);
        if (session != null && session.mobileCapable === true) {
            return isFinite(rawDx) && Math.abs(rawDx) <= MAX_FIRE_RANGE_X
                && isFinite(absZ) && absZ <= (unit.y轴攻击范围 + 40);
        }
        var dx:Number = unit.方向 == "左" ? -rawDx : rawDx;
        return dx > 0 && isFinite(absZ) && absZ <= unit.y轴攻击范围;
    }

    /** 实际位移触发半速步态，起停时切过两个低幅度姿势，换向时连续反转步相。 */
    private static function updateStridePose(session:Object, desiredRate:Number):Void {
        if (desiredRate == 0 && session.strideBlend == 0) return;
        var man:Object = session.man;
        var direction:Number = desiredRate == 0 ? -1 : 1;
        session.strideBlend = Math.max(0, Math.min(STRIDE_BLEND_LEVELS, session.strideBlend + direction));
        var delta:Number = desiredRate - session.strideRate;
        session.strideRate += Math.max(-STRIDE_RATE_STEP, Math.min(STRIDE_RATE_STEP, delta));
        resetMobileRecoil(session);
        if (session.strideBlend == 0) {
            session.strideRate = 0;
            clearMobileRecoil(session);
            man.gotoAndStop(15);
            return;
        }
        session.strideAccum = (session.strideAccum + session.strideRate + MOVE_SHOOT_FRAMES) % MOVE_SHOOT_FRAMES;
        var phase:Number = Math.floor(session.strideAccum + 0.000001) % MOVE_SHOOT_FRAMES;
        var group:Number = session.blendedStride && session.strideBlend < STRIDE_BLEND_LEVELS ? session.strideBlend : 0;
        man.gotoAndStop(MOVE_SHOOT_START_FRAME + group * MOVE_SHOOT_FRAMES + phase);
        applyMobileRecoil(session);
    }

    /** 削弱版移动射击：过近后撤、远距前压、中距站定，每次开火复核朝向和距离。 */
    private static function updateMobileShoot(unit:Object, session:Object, advanceFrame:Boolean):Boolean {
        if (session.mobileCapable !== true) return true;
        var target:Object = _root.gameworld[unit.攻击目标];
        if (target == null || !(target.hp > 0)) return false;
        var rawDx:Number = target._x - unit._x;
        var rawDz:Number = target.Z轴坐标 - unit.Z轴坐标;
        if (!isFinite(rawDx) || !isFinite(rawDz)) return false;
        var absDx:Number = Math.abs(rawDx);
        var absDz:Number = Math.abs(rawDz);
        if (session.target !== target) {
            session.target = target;
            session.overlapHoldTicks = session.retreatBlockedTicks = 0;
        }
        if (absDx > MAX_FIRE_RANGE_X) {
            if (advanceFrame) updateStridePose(session, 0);
            session.overlapHoldTicks = session.retreatBlockedTicks = 0;
            return false;
        }

        var faceSign:Number = unit.方向 == "左" ? -1 : 1;
        if (advanceFrame && rawDx * faceSign < 0 && session.elapsed >= session.nextTurnAt
                && (absDx >= TURN_DEADZONE_X || session.overlapHoldTicks >= OVERLAP_FIRE_FALLBACK_TICKS)
                && typeof unit.方向改变 == "function") {
            unit.方向改变(rawDx < 0 ? "左" : "右");
            var newSign:Number = unit.方向 == "左" ? -1 : 1;
            if (newSign != faceSign) {
                faceSign = newSign;
                session.nextTurnAt = session.elapsed + TURN_COOLDOWN;
                session.retreatBlockedTicks = 0;
            }
        }
        var signedDx:Number = rawDx * faceSign;

        if (advanceFrame && unit.倒地 !== true && unit.浮空 !== true && unit.硬直中 !== true && unit.stiffID == null) {
            var walkX:Number = Number(unit.行走X速度);
            var walkZ:Number = Number(unit.行走Y速度);
            if (!(walkX > 0) || !isFinite(walkX)) walkX = 3;
            if (!(walkZ > 0) || !isFinite(walkZ)) walkZ = 1.5;
            var stepXMax:Number = Math.min(MAX_MOVE_X_SPEED, Math.max(0.6, walkX * MOVE_SPEED_RATIO));
            var stepZMax:Number = Math.min(MAX_MOVE_Z_SPEED, Math.max(0.35, walkZ * MOVE_SPEED_RATIO));
            var initialX:Number = unit._x;
            var initialZ:Number = unit.Z轴坐标;

            if (signedDx >= 0 && signedDx < OVERLAP_MIN_X) {
                unit.移动(faceSign > 0 ? "左" : "右", Math.min(stepXMax, OVERLAP_MIN_X - signedDx));
                if (Math.abs(unit._x - initialX) < 0.05) session.retreatBlockedTicks++;
                else session.retreatBlockedTicks = 0;
            } else {
                session.retreatBlockedTicks = 0;
                if (signedDx > ADVANCE_START_X) {
                    unit.移动(faceSign > 0 ? "右" : "左", Math.min(stepXMax, signedDx - ADVANCE_START_X));
                }
            }
            if (absDz > Z_ALIGN_DEADZONE) {
                unit.移动(rawDz < 0 ? "上" : "下", Math.min(stepZMax, absDz - Z_ALIGN_DEADZONE));
            }

            var signedMoveX:Number = (unit._x - initialX) * faceSign;
            var movedZ:Number = Math.abs(unit.Z轴坐标 - initialZ);
            var rate:Number = 0;
            if (Math.abs(signedMoveX) + movedZ > 0.05) {
                rate = signedMoveX < -0.05 ? -STRIDE_RATE : STRIDE_RATE;
            }
            updateStridePose(session, rate);
            signedDx = (target._x - unit._x) * faceSign;
            absDz = Math.abs(target.Z轴坐标 - unit.Z轴坐标);
        }

        if (Math.abs(signedDx) < FIRE_CLEARANCE_X) {
            if (advanceFrame) session.overlapHoldTicks++;
        } else {
            session.overlapHoldTicks = 0;
        }
        return signedDx >= 0 && signedDx <= MAX_FIRE_RANGE_X && absDz <= unit.y轴攻击范围 + 14
            && (signedDx >= FIRE_CLEARANCE_X || session.retreatBlockedTicks >= WALL_FIRE_FALLBACK_TICKS
                || session.overlapHoldTicks >= OVERLAP_FIRE_FALLBACK_TICKS);
    }

    private static function hasAmmo(unit:Object, slot:String):Boolean {
        return unit[slot].value.shot < unit[slot + "弹匣容量"];
    }

    private static function createLane(man:MovieClip, slot:String, params:Object, interval:Number):Object {
        return {
            man:man, weaponType:slot, params:params, interval:interval,
            fireMethodName:slot + "射击", preFireEventName:slot + "射击",
            recoilPolicy:"aggregate", useGlobalRecoilTask:false
        };
    }

    private static function fireHand(unit:Object, session:Object, lane:Object):Void {
        var action:String = lane.params.actionFlagName;
        if (!unit[action]) return;
        // 沿用现有 AI 心跳；射击期限只由标准通道的有效游戏帧相位裁决。
        if (!ShootCore.continuousShootAs(unit, lane, lane.interval, true)) return;
        if (ownsAttack(unit, session) && !hasAmmo(unit, lane.weaponType)) {
            unit[action] = false;
            ShootCore.cleanupLane(unit, lane.params, false);
        }
    }

    private static function enterReload(session:Object):Void {
        clearMobileRecoil(session);
        session.strideBlend = 0;
        session.strideRate = 0;
        session.reloading = true;
        session.reloadTicks = 0;
        session.lastReloadFrame = -1;
        session.reloadStallTicks = 0;
    }

    private static function bindReloadFrame(session:Object):Void {
        if (session.reloadActions == null) return;
        session.reloadFrame = Number(session.man._currentframe);
        session.man.stop();
    }

    private static function beginReload(unit:Object, session:Object):Void {
        enterReload(session);
        session.man.开始换弹();
        if (!ownsAttack(unit, session)) return;
        if (session.man.换弹标签 === true) bindReloadFrame(session);
        else retire(unit, session, true);
    }

    private static function advance(unit:Object, session:Object, advanceFrame:Boolean):Void {
        if (session == null) return;
        if (!ownsAttack(unit, session)) {
            retire(unit, session, false);
            return;
        }
        var man:Object = session.man;
        if (_root.暂停 === true) {
            if (session.reloading && session.reloadActions != null) {
                if (Number(man._currentframe) != session.reloadFrame) man.gotoAndStop(session.reloadFrame);
                else man.stop();
            }
            return;
        }
        if (session.reloading) {
            advanceReload(unit, session, man, advanceFrame);
            return;
        }
        if (man.换弹标签 === true) {
            enterReload(session);
            bindReloadFrame(session);
            unit.动作A = false;
            unit.动作B = false;
            ShootCore.stopForReload(unit);
            return;
        }

        if (advanceFrame) session.elapsed++;
        // 新窗口沿用各手余弹，双空直接换弹。单空沿用有弹手直到窗口结束或双空。
        unit.动作A = hasAmmo(unit, "手枪");
        unit.动作B = hasAmmo(unit, "手枪2");
        if (!unit.动作A && !unit.动作B && !session.finishing) {
            updateStridePose(session, 0);
            if (session.strideBlend == 0) beginReload(unit, session);
            return;
        }
        if (session.finishing || session.elapsed >= session.limit
                || (session.elapsed % 12 == 0 && !targetInRange(unit, session))) {
            session.finishing = true;
            updateStridePose(session, 0);
            if (session.strideBlend == 0) retire(unit, session, true);
            return;
        }

        var allowFire:Boolean = updateMobileShoot(unit, session, advanceFrame);
        if (!allowFire || !ownsAttack(unit, session) || _root.暂停 === true) return;

        fireHand(unit, session, session.main);
        if (ownsAttack(unit, session) && _root.暂停 !== true) {
            fireHand(unit, session, session.sub);
            if (ownsAttack(unit, session) && !unit.动作A && !unit.动作B && session.strideBlend == 0) {
                beginReload(unit, session);
            }
        }
    }

    private static function advanceReload(unit:Object, session:Object, man:Object, advanceFrame:Boolean):Void {
        var total:Number = Number(man._totalframes);
        if (!(total > 1)) {
            // 合成单帧夹具没有时间轴推进，仅在换弹结束标记清理或超过上限时退休。
            if (man.换弹标签 !== true) {
                retire(unit, session, false);
            } else if (advanceFrame && ++session.reloadTicks > RELOAD_MAX_TICKS) {
                retire(unit, session, true);
            }
            return;
        }
        if (!advanceFrame) return;
        if (session.reloadActions != null) {
            advanceAuthoredReload(unit, session, man);
            return;
        }
        session.reloadTicks++;
        var frame:Number = Number(man._currentframe);
        var reloadCap:Number = total < RELOAD_END_FRAME ? total : RELOAD_END_FRAME;
        if (frame < RELOAD_START_FRAME || frame > reloadCap) {
            if (session.reloadTicks == 1 && man.换弹标签 === true) {
                man.gotoAndPlay("主手换弹匣");
                session.lastReloadFrame = Number(man._currentframe);
                session.reloadStallTicks = 0;
            } else {
                retire(unit, session, true);
            }
            return;
        }
        if (frame != session.lastReloadFrame) {
            session.lastReloadFrame = frame;
            session.reloadStallTicks = 0;
        } else if (unit.stiffID == null) {
            session.reloadStallTicks++;
            if (session.reloadStallTicks == RELOAD_NUDGE_STALL) {
                man.play();
            } else if (session.reloadStallTicks >= RELOAD_ABORT_STALL) {
                retire(unit, session, true);
                return;
            }
        }
        if (session.reloadTicks > RELOAD_MAX_TICKS) {
            retire(unit, session, true);
        }
    }

    /** 拾荒者的换弹帧只由未暂停的心跳推进，按 XFL 标记提交一次。 */
    private static function advanceAuthoredReload(unit:Object, session:Object, man:Object):Void {
        if (unit.stiffID != null) return;
        var frame:Number = session.reloadFrame;
        if (!(frame >= RELOAD_START_FRAME && frame <= RELOAD_END_FRAME)) {
            if (session.reloadTicks > 0 || man.换弹标签 !== true) {
                retire(unit, session, true);
                return;
            }
            frame = RELOAD_START_FRAME;
        }
        if (++session.reloadTicks > RELOAD_MAX_TICKS || frame == RELOAD_END_FRAME) {
            retire(unit, session, true);
            return;
        }
        if (Number(man._currentframe) != frame) man.gotoAndStop(frame);
        var action:String = session.reloadActions[frame];
        if (action != undefined && session.lastReloadFrame != frame) man[action]();
        if (!ownsAttack(unit, session)) return;
        session.lastReloadFrame = frame;
        var actual:Number = Number(man._currentframe);
        // 标准换弹回调可直接跳到收尾。跟随该帧，同时收回时间轴的自主播放。
        if (actual != frame) {
            session.reloadFrame = actual;
            man.stop();
        } else {
            session.reloadFrame = frame + 1;
            man.gotoAndStop(session.reloadFrame);
        }
    }

    public static function reloadEquipment(unit:MovieClip):Void {
        var man:MovieClip = unit.man;
        var session:Object = unit.__enemyDualGunSession;
        var reuse:Boolean = session != null && man.__enemyDualGunSession === session && ownsAttack(unit, session);
        if (session != null && !reuse) stopForUnit(unit);
        if (reuse) clearMobileRecoil(session);
        ShootCore.cleanup(unit, false);
        if (man.换弹标签 === true) ReloadManager.cancelReload(man, false);
        ShootInitCore.initDualGun(man, unit);
        if (!reuse) return;

        // 同一动作保留射击窗口与冷却预算，双手的弹匣、弹体和换弹回调重建。
        man.开始射击 = ignoreTimelineFire;
        man.主手开始射击 = ignoreTimelineFire;
        man.副手开始射击 = ignoreTimelineFire;
        session.main = createLane(man, "手枪", ShootCore.primaryParams, man.主手射击速度);
        session.sub = createLane(man, "手枪2", ShootCore.secondaryParams, man.副手射击速度);
        session.reloadActions = man.重装换弹回调;
        session.reloading = false;
        session.reloadTicks = 0;
        session.lastReloadFrame = -1;
        session.reloadStallTicks = 0;
    }

    public static function stopForUnit(unit:Object):Void {
        if (unit == null || unit.__enemyDualGunSession == null) return;
        retire(unit, unit.__enemyDualGunSession, false);
    }

    private static function retire(unit:Object, session:Object, finishAttack:Boolean):Void {
        var clock:MovieClip = session.clock;
        delete session.clock;
        if (clock != undefined) {
            delete clock.onEnterFrame;
        }
        var shouldFinish:Boolean = false;
        try {
            clearMobileRecoil(session);
            if (unit.__enemyDualGunSession === session) {
                delete unit.__enemyDualGunSession;
                unit.动作A = false;
                unit.动作B = false;
                // 退休攻击任务和后摇；标准通道保留尚未结束的射速预算，重入不能提前射击。
                ShootCore.cleanup(unit, false);
                var man:Object = session.man;
                if (man != null && man.__enemyDualGunSession === session) {
                    delete man.__enemyDualGunSession;
                    if (session.poseHandler != undefined && man.prepareStandardShotPose === session.poseHandler) {
                        delete man.prepareStandardShotPose;
                    }
                    if (man.换弹标签 === true) ReloadManager.cancelReload(man, false);
                }
                shouldFinish = finishAttack;
            }
        } finally {
            if (shouldFinish && unit != null) {
                if (typeof unit.动画完毕 == "function") {
                    unit.动画完毕();
                }
                if (unit.状态 == "双枪攻击" && typeof unit.状态改变 == "function") {
                    unit.状态改变(unit.hp <= 0 ? "血腥死" : unit.攻击模式 + "站立");
                }
            }
            // onEnterFrame 的执行上下文属于这个剪辑，移除须在退场通知之后。
            if (clock != undefined) clock.removeMovieClip();
        }
    }
}
