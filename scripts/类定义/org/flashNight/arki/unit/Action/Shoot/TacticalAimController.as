import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.unit.UnitUtil;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.GunPoseMath;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.neur.Server.ServerManager;

/**
 * 主动目镜的期限和攻击目标仍归技能与准星。装备被动只接收已准入的世界左键，
 * 走原有长枪起射和冷却通道，不改动作A、键盘位图、主动目标或伤害倍率。
 */
class org.flashNight.arki.unit.Action.Shoot.TacticalAimController {
    private static var BUFF_ID:String = "skill.weapon.tacticalScope";

    public static function begin(unit:Object):Void {
        end(unit);
        var scope:Object = unit.buffManager.getBuffById(BUFF_ID);
        var reticle:Object = unit.自瞄特效;
        if (scope == null || reticle == null || unit._name != _root.控制目标) return;
        createSession(unit,scope,reticle);
    }

    private static function equipped(unit:Object):Boolean {
        var passive:Object=unit.被动技能==null ? null : unit.被动技能.战术目镜;
        if (passive==null || passive.启用!==true || !(passive.等级>0)
                || _root._agentHarnessBridge==null || _root._agentHarnessBridge.gunPoseTrial(unit)!=2) return false;
        var key:String=unit.__scopeQuickKey;
        if (key!=null && _root[key]=="战术目镜") return true;
        for (var i:Number=1;i<=12;i++) {
            key="快捷技能栏"+i;
            if (_root[key]=="战术目镜") { unit.__scopeQuickKey=key; return true; }
        }
        return false;
    }

    private static function createSession(unit:Object,scope:Object,reticle:Object):Void {
        var session:Object = {scope:scope, world:StageReturnFlow.worldIdentity(_root.gameworld),
            reticle:reticle, pointerOwner:null, poseToken:null, weapon:null,
            pointer:{}, point:{}, angle:{}, axis:{}, mouth:{}, manualValid:false, hoverName:null,
            sampleCount:0, projectionCount:0, lastReason:"begin"};
        unit.__tacticalAimSession = session;
        // 仅给本次目镜实例盖普通对象身份；不修改共享准星的控制脚本或攻击目标。
        if (reticle!=null) reticle.__tacticalAimSession = session;
        session.trigger=false;
        session.trialMouse=equipped(unit);
        if (session.trialMouse) unit.__tacticalMouseAim=true;
    }

    /** 显式实验入口；缺省仍是自动目镜和现役按键开火。 */
    public static function setMouseAim(unit:Object, enabled:Boolean):Void {
        if (unit._name != _root.控制目标) return;
        suspend(unit);
        unit.__tacticalMouseAim = enabled === true;
    }

    public static function suspend(unit:Object):Void {
        var session:Object = unit.__tacticalAimSession;
        if (session == null) return;
        if (session.pointerOwner != null) ServerManager.instance.revokeWorldAim(session.pointerOwner);
        session.pointerOwner = null;
        session.trigger = false;
        session.manualValid = false;
        session.hoverName = null;
        session.poseToken = null;
        session.lastReason = "suspended";
    }

    public static function end(unit:Object):Void {
        var session:Object = unit.__tacticalAimSession;
        if (session == null) return;
        suspend(unit);
        if (session.reticle != null && session.reticle.__tacticalAimSession === session) session.reticle.__tacticalAimSession = null;
        if (session.trialMouse) delete unit.__tacticalMouseAim;
        unit.__tacticalAimSession = null;
    }

    /** 单位中心/浮空口径与现役 WeaponFireCore 一致，拒绝畸形坐标。 */
    public static function targetPoint(target:MovieClip, out:Object):Boolean {
        if (target == null || !(target.hp > 0)) return false;
        var height:Number = UnitUtil.calculateCenterOffset(target);
        var scale:Number = Number(target.身高);
        scale = (scale - scale) == 0 && scale > 0 ? scale / 175 : 1;
        if (target.浮空高度) height += Number(target.浮空高度) * scale;
        var px:Number = Number(target._x);
        var py:Number = Number(target._y) - height;
        var pz:Number = Number(target.Z轴坐标);
        if ((px - px) != 0 || (py - py) != 0 || (pz - pz) != 0) return false;
        out.worldX = px; out.worldY = py; out.worldZ = pz;
        return true;
    }

    private static function eligible(unit:Object, man:Object, slot:String):Object {
        var session:Object = unit.__tacticalAimSession;
        if (session == null || slot != "长枪") return null;
        if (unit._name != _root.控制目标 || !(unit.hp > 0)
                || (session.trialMouse && _root._agentHarnessBridge.gunPoseTrial(unit) != 2)
                || _root.gameworld.__stageReturnWorldIdentity !== session.world
                || (session.scope!=null && (unit.buffManager.getBuffById(BUFF_ID) !== session.scope
                    || unit.自瞄特效==null || unit.自瞄特效.__tacticalAimSession !== session))) {
            end(unit); return null;
        }
        if (!session.trialMouse && equipped(unit)) {
            suspend(unit);
            session.trialMouse=true;
            unit.__tacticalMouseAim=true;
        } else if (session.trialMouse && !equipped(unit)) {
            suspend(unit);
            delete unit.__tacticalMouseAim;
            session.trialMouse=false;
            if (session.scope==null) {end(unit);return null;}
        }
        if (_root.暂停 || _root.gameworld.__combatAdmitted === false || _root.控制目标全自动
                || unit.攻击模式 != "长枪" || unit.man !== man || (session.scope!=null && !unit.自瞄中)
                || man.__gunPoseToken == null || !man.射击许可标签
                || man.换弹标签 || man.reloadFrameControlActive || ShootCore.isPresentationControlled(unit)
                || (unit.状态 != "长枪站立" && unit.状态 != "长枪行走" && unit.状态 != "长枪蹲")
                || (unit.状态 == "长枪行走" && !unit.移动射击)) {
            suspend(unit); return null;
        }
        // 姿态已回退时，不能沿用仍在 Host 缓存窗口内的手动弹道。
        var basis:Object = man.__gunAimBasis;
        if (basis == null || basis.valid !== true || basis.token !== man.__gunPoseToken
                || basis.item !== unit[slot]) {
            suspend(unit); return null;
        }
        if (session.poseToken !== man.__gunPoseToken || session.weapon !== unit.长枪) {
            suspend(unit);
            session.poseToken = man.__gunPoseToken;
            session.weapon = unit.长枪;
        }
        return session;
    }

    /** 缓存是现役阵营缓存的本帧只读借用；不扫描显示树、不劫持 AI 目标。 */
    private static function hover(unit:Object, session:Object, px:Number, py:Number):MovieClip {
        var candidates:Array = TargetCacheManager.getCachedEnemy(unit, 1);
        var limit:Number = session.reticle!=null ? Number(session.reticle.索敌距离)
            : 800+25*Number(unit.被动技能.战术目镜.等级);
        if (!(limit > 0) || (limit - limit) != 0) return null;
        var best:MovieClip = null;
        var bestScore:Number = 1e30;
        var out:Object = session.point;
        var count:Number = candidates.length;
        for (var i:Number = 0; i < count; i++) {
            var target:MovieClip = candidates[i];
            if (!targetPoint(target, out)) continue;
            var distanceX:Number = target._x - unit._x;
            var distanceZ:Number = target.Z轴坐标 - unit.Z轴坐标;
            if (distanceX * distanceX + distanceZ * distanceZ > limit * limit) continue;
            var dx:Number = out.worldX - px;
            var dy:Number = out.worldY - py;
            var score:Number = dx * dx + dy * dy;
            var retained:Boolean = target._name == session.hoverName;
            if (score > (retained ? 36 * 36 : 24 * 24)) continue;
            if (retained) score *= 0.5;
            if (score < bestScore || (score == bestScore && (best == null || target._name < best._name))) {
                best = target; bestScore = score;
            }
        }
        return best;
    }

    /** 返回 man-local x/y，并保留独立的世界目标和目标 Z。 */
    public static function samplePoint(unit:Object, man:Object, slot:String, out:Object):Boolean {
        var session:Object = eligible(unit, man, slot);
        if (session == null) return false;
        session.sampleCount++;
        session.manualValid = false;
        var target:MovieClip = null;
        var manual:Boolean = unit.__tacticalMouseAim === true;
        session.trigger=false;
        if (manual) {
            if (session.pointerOwner == null) session.pointerOwner = {worldLeft:session.trialMouse};
            var received:Boolean=ServerManager.instance.sampleWorldAim(session.pointerOwner,_root.gameworld,session.pointer);
            if (received && session.trialMouse) {
                // J always owns the original keyboard trajectory, including U auto-lock.
                var left:Boolean=session.pointer.trigger==1 || session.pointer.trigger==2;
                received=!unit.动作A && !unit.动作B && unit.__borrowedLongGunShot==null && (left || session.scope==null);
                session.trigger=received && left;
            }
            if (received) {
                var px:Number = session.pointer.x;
                var py:Number = session.pointer.y;
                if ((px - px) == 0 && (py - py) == 0) {
                    target = hover(unit, session, px, py);
                    if (target != null) {
                        targetPoint(target, out);
                        session.hoverName = target._name;
                        out.source = "mouse-target";
                    } else {
                        out.worldX = px; out.worldY = py; out.worldZ = Number(unit.Z轴坐标);
                        session.hoverName = null;
                        out.source = "mouse-corridor";
                    }
                    session.manualValid = true;
                }
            }
        } else if (session.pointerOwner != null) {
            ServerManager.instance.revokeWorldAim(session.pointerOwner);
            session.pointerOwner = null;
            session.hoverName = null;
        }
        if (!session.manualValid) {
            session.trigger=false;
            if (session.scope==null) {session.lastReason="keyboard";return false;}
            target = _root.gameworld[unit.攻击目标];
            if (!targetPoint(target, out)) { session.lastReason = "no-target"; return false; }
            out.source = "scope-auto";
        }
        // 后半球交还现役转身输入。这里不绕过移动/换弹/动作门强制转身。
        var forward:Number = unit.方向 == "左" ? -1 : 1;
        if ((out.worldX - unit._x) * forward < 0) {
            session.trigger=false;
            session.manualValid = false; session.lastReason = "rear-or-near"; return false;
        }
        out.x = out.worldX; out.y = out.worldY;
        _root.gameworld.localToGlobal(out);
        man.globalToLocal(out);
        if ((out.x - out.x) != 0 || (out.y - out.y) != 0 || (out.worldZ - out.worldZ) != 0) {
            session.trigger=false; session.manualValid = false; return false;
        }
        session.lastReason = out.source;
        return true;
    }

    public static function sampleAngle(unit:Object, man:Object, slot:String):Number {
        var session:Object = unit.__tacticalAimSession;
        var basis:Object = man.__gunAimBasis;
        if (basis==null) return NaN;
        basis.plan=null;
        if (session!=null && session.scope!=null && session.trialMouse
                && unit.buffManager.getBuffById(BUFF_ID)!==session.scope) {
            end(unit);session=null;
        }
        if (session==null && slot=="长枪" && equipped(unit)) {
            createSession(unit,null,null);
            session=unit.__tacticalAimSession;
        }
        if (session == null) return NaN;
        var out:Object = session.point;
        if (!samplePoint(unit, man, slot, out)) return NaN;
        var angle:Object = session.angle;
        if (basis.span>0 && (session.trialMouse || _root._agentHarnessBridge==null
                || _root._agentHarnessBridge.gunPoseTrial(unit)>0)) {
            if (!GunPoseMath.planLongAim(angle,basis,out.x,out.y)) {session.trigger=false;return NaN;}
            basis.plan=angle;
            return angle.angle;
        }
        if (!GunPoseMath.aimAngle(angle, basis.pivotX, basis.pivotY, out.x, out.y,
                basis.boreOffset, basis.bindBoreAngle, basis.minAngle, basis.maxAngle)) return NaN;
        return angle.angle;
    }

    /** xscale mirrors the effect separately, so remove that half-turn from its rotation. */
    public static function muzzleRotation(unit:Object,tip:MovieClip):Number {
        var s:Object=unit.__tacticalAimSession;
        var skin:MovieClip=tip._parent;
        var p:Object=s.mouth;var q:Object=s.axis;
        p.x=tip._x;p.y=tip._y;q.x=p.x+256;q.y=p.y;
        skin.localToGlobal(p);_root.gameworld.globalToLocal(p);
        skin.localToGlobal(q);_root.gameworld.globalToLocal(q);
        var dx:Number=q.x-p.x;var dy:Number=q.y-p.y;
        if (!(dx*dx+dy*dy>0.000001)) return NaN;
        return unit._xscale<0 ? Math.atan2(-dy,-dx)*57.29577951308232 : Math.atan2(dy,dx)*57.29577951308232;
    }

    /** Input is borrowed only by the live primary long-gun lane. */
    public static function held(unit:Object):Boolean {
        var session:Object=unit.__tacticalAimSession;
        if (session==null || !session.trigger || !session.trialMouse || unit.动作A || unit.动作B
                || unit.__borrowedLongGunShot!=null || eligible(unit,unit.man,"长枪")!==session
                || session.pointerOwner==null) return false;
        if (!ServerManager.instance.sampleWorldAim(session.pointerOwner,_root.gameworld,session.pointer)
                || (session.pointer.trigger!=1 && session.pointer.trigger!=2)) {
            session.trigger=false;
            return false;
        }
        return true;
    }

    public static function driveMouse(unit:Object,man:Object):Void {
        if (held(unit) && man===unit.man && !man.reloadFrameControlRequest
                && typeof man.开始射击=="function" && man.__gunPoseProbe.ready) {
            unit.格斗架势=true;
            man.开始射击();
        }
    }

    /** 只返回本次有效手动目标；普通自动模式继续使用原有弹道投影。 */
    public static function manualShotPoint(unit:Object, man:Object, slot:String, probeOnly:Boolean):Object {
        var session:Object = unit.__tacticalAimSession;
        if (session == null || unit.__tacticalMouseAim !== true) return null;
        if (man.__gunPoseProbe != null && man.__gunPoseProbe.ready !== true) {
            suspend(unit); return null;
        }
        var out:Object = session.point;
        if (!samplePoint(unit, man, slot, out) || !session.manualValid
                || (session.trialMouse && !session.trigger)) return null;
        var basis:Object = man.__gunAimBasis;
        if (basis.plan!=null ? basis.plan.limited :
                (!GunPoseMath.aimAngle(session.angle, basis.pivotX, basis.pivotY, out.x, out.y,
                basis.boreOffset, basis.bindBoreAngle, basis.minAngle, basis.maxAngle)
                || session.angle.limited)) {
            session.manualValid = false;
            session.lastReason = "manual-outside-profile";
            return null;
        }
        // A point can be in front of the actor yet behind the moving barrel.
        // Measure both points in world space after pose/skin and mechanical updates.
        var tip:MovieClip = man.枪.枪.装扮.枪口位置;
        var skin:MovieClip = tip._parent;
        var mouth:Object = session.mouth;
        var front:Object = session.axis;
        mouth.x = tip._x; mouth.y = tip._y;
        front.x = mouth.x + 256; front.y = mouth.y;
        skin.localToGlobal(mouth); _root.gameworld.globalToLocal(mouth);
        skin.localToGlobal(front); _root.gameworld.globalToLocal(front);
        var dx:Number = out.worldX - mouth.x;
        var dy:Number = out.worldY - mouth.y;
        var ax:Number = front.x - mouth.x;
        var ay:Number = front.y - mouth.y;
        var dot:Number = dx * ax + dy * ay;
        var norm:Number = ax * ax + ay * ay;
        // Require at least one twip of forward clearance, independent of scale.
        if ((dot-dot) != 0 || !(norm > 0) || !(dot > 0) || !(dot*dot > norm*0.0025)
                || (basis.plan==null && !((unit.方向 == "左" ? -dx : dx) > 0))
                || (basis.plan!=null && (unit.方向 == "左" ? -dx : dx)<-0.2)) {
            session.manualValid = false;
            session.lastReason = "manual-behind-muzzle";
            return null;
        }
        if (!probeOnly) session.projectionCount++;
        return out;
    }
}
