import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.unit.UnitUtil;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.GunPoseMath;
import org.flashNight.arki.unit.Action.Shoot.GunRigPolicy;
import org.flashNight.arki.unit.Action.Shoot.AimPointResolver;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.neur.Server.ServerManager;

/**
 * 主动目镜的期限和攻击目标仍归技能与准星。装备被动只接收已准入的世界指针，
 * 主副武器分别走原有起射、冷却和扣费通道，不改动作键、主动目标或伤害倍率。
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
                || !GunRigPolicy.controls(unit)) return false;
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
            pointer:{}, point:{}, depthPoint:{}, angle:{}, secondAngle:{}, displayMain:{valid:false}, displaySecond:{valid:false},
            axis:{}, mouth:{}, manualValid:false, hoverName:null,
            sampleCount:0, projectionCount:0, lastReason:"begin"};
        unit.__tacticalAimSession = session;
        // 只给本次主动目镜分配临时结果。两个试点可在当前会话独立关闭。
        if (reticle!=null) {
            session.lockPoint={};
            session.constrainPoint=true;
            session.clipLowMuzzle=true;
            session.placeScopeReticle=placeScopeReticle;
            reticle.__tacticalAimSession = session;
        }
        session.trigger=session.secondary=session.mouseFacing=false;
        session.mouseEquipped=equipped(unit);
        if (session.mouseEquipped) unit.__tacticalMouseAim=true;
    }

    /** 兼容显式切换瞄准的调用者。装备检测独立于主动目镜的持续时间。 */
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
        session.trigger = session.secondary = session.mouseFacing = false;
        session.manualValid = false;
        session.hoverName = null;
        session.displayMain.valid=session.displaySecond.valid=false;
        session.poseToken = null;
        session.comboHeld = false;
        session.comboRun = null;
        session.lastReason = "suspended";
    }

    public static function end(unit:Object):Void {
        var session:Object = unit.__tacticalAimSession;
        if (session == null) return;
        suspend(unit);
        if (session.reticle != null && session.reticle.__tacticalAimSession === session) session.reticle.__tacticalAimSession = null;
        if (session.mouseEquipped) delete unit.__tacticalMouseAim;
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
        out.worldX = px; out.worldY = py; out.worldZ = pz;
        return (px - px) == 0 && (py - py) == 0 && (pz - pz) == 0;
    }

    /** 准星、姿态和出射共用同一规则。不同回调之间目标或 area 可在同一帧换代。
     * 只借用会话内的数值容器，不跨回调复用几何，不把引用放进弹道。 */
    public static function scopePoint(unit:Object, target:MovieClip, props:Object, firing:Boolean):Object {
        var session:Object=unit.__tacticalAimSession;
        if (session==null || session.scope==null || !unit.自瞄中 || unit.攻击模式!="长枪"
                || unit._name!=_root.控制目标 || !(unit.hp>0) || target==null || !(target.hp>0)
                || _root.gameworld.__stageReturnWorldIdentity!==session.world
                || unit.自瞄特效==null || unit.自瞄特效.__tacticalAimSession!==session
                || unit.buffManager.getBuffById(BUFF_ID)!==session.scope) return null;
        if (props==null && unit.man!=null) props=unit.man.子弹属性;
        if (props==null || props.固定枪口方向===true || isFinite(props.fixedRotation)) return null;
        var kind:String=props.子弹种类;
        if (kind==null || (kind!="普通子弹" && kind!="加强普通子弹" && kind!="穿刺子弹"
                && kind!="次级穿刺子弹" && kind.indexOf("纵向机枪联弹-")!=0)) return null;
        var out:Object=session.lockPoint;
        var valid:Boolean=targetPoint(target,out);
        out.legacyX=out.worldX; out.legacyY=out.worldY;
        if (session.constrainPoint) valid=AimPointResolver.constrain(target,out,firing ? props : null);
        else { out.adjusted=false; out.atMuzzle=false; }
        return valid ? out : null;
    }

    public static function placeScopeReticle(unit:Object, reticle:MovieClip, target:MovieClip):Boolean {
        if (unit==null || reticle==null || unit.自瞄特效!==reticle) return false;
        var point:Object=scopePoint(unit,target,null);
        if (point==null) return false;
        reticle._x=point.worldX;
        reticle._y=point.worldY;
        return true;
    }

    private static function eligible(unit:Object, man:Object, slot:String):Object {
        var session:Object = unit.__tacticalAimSession;
        if (session == null) return null;
        var mode:String=unit.攻击模式;
        if (session.poseToken!=null && session.mode!=mode) suspend(unit);
        var dual:Boolean=mode=="双枪";
        if (mode!="长枪" && mode!="手枪" && mode!="手枪2" && !dual) return null;
        if (dual ? (slot!="手枪" && slot!="手枪2") : slot!=mode) return null;
        if (mode!="长枪" && (!session.mouseEquipped || man.__persistentGunMode!=mode)) return null;
        if (unit._name != _root.控制目标 || !(unit.hp > 0)
                || (session.mouseEquipped && !GunRigPolicy.controls(unit))
                || _root.gameworld.__stageReturnWorldIdentity !== session.world
                || (session.scope!=null && (unit.buffManager.getBuffById(BUFF_ID) !== session.scope
                    || unit.自瞄特效==null || unit.自瞄特效.__tacticalAimSession !== session))) {
            end(unit); return null;
        }
        if (!session.mouseEquipped && equipped(unit)) {
            suspend(unit);
            session.mouseEquipped=true;
            unit.__tacticalMouseAim=true;
        } else if (session.mouseEquipped && !equipped(unit)) {
            suspend(unit);
            delete unit.__tacticalMouseAim;
            session.mouseEquipped=false;
            if (session.scope==null) {end(unit);return null;}
        }
        if (_root.暂停 || _root.gameworld.__combatAdmitted === false || _root.控制目标全自动
                || unit.man !== man || (session.scope!=null && !unit.自瞄中)
                || man.__gunPoseToken == null || !man.射击许可标签
                || man.换弹标签 || man.reloadFrameControlActive || ShootCore.isPresentationControlled(unit)
                || (unit.状态 != mode+"站立" && unit.状态 != mode+"行走" && unit.状态 != mode+"蹲"
                    && !(man.__allowRunShoot === true && unit.状态 == mode+"跑"))
                || (unit.状态 == mode+"行走" && !unit.移动射击)
                || unit.__手枪搓招方向守卫!=null || unit.__手枪搓招输入!=null) {
            suspend(unit); return null;
        }
        // 姿态已回退时，不能沿用仍在 Host 缓存窗口内的手动弹道。
        var basis:Object = man.__gunAimBasis;
        if (basis == null || basis.valid !== true || basis.token !== man.__gunPoseToken
                || basis.item !== unit[dual ? "手枪" : mode]
                || (dual && (basis.second==null || !basis.second.valid || basis.second.token!==basis.token
                        || basis.second.item!==unit.手枪2))) {
            suspend(unit); return null;
        }
        if (session.poseToken !== man.__gunPoseToken || session.weapon !== basis.item
                || (dual && session.otherWeapon!==unit.手枪2)) {
            suspend(unit);
            session.mode=mode;
            session.poseToken = man.__gunPoseToken;
            session.weapon = basis.item;
            session.otherWeapon = dual ? unit.手枪2 : null;
        }
        return session;
    }

    /** 只借敌人的纵深。使用显示平面的受击框，不改准星、不跟随上一帧的敌人。 */
    private static function hover(unit:Object, session:Object, px:Number, py:Number):MovieClip {
        var limit:Number = session.reticle!=null ? Number(session.reticle.索敌距离)
            : 800+25*Number(unit.被动技能.战术目镜.等级);
        if (!(limit > 0) || (limit - limit) != 0) return null;
        var candidates:Array = TargetCacheManager.getCachedEnemy(unit, 1);
        var best:MovieClip = null;
        var bestScore:Number = 1e30;
        var bestCenter:Number = 1e30;
        var count:Number = candidates.length;
        for (var i:Number = 0; i < count; i++) {
            var target:MovieClip = candidates[i];
            if (target==null || target===unit || !(target.hp>0) || target.防止无限飞==true) continue;
            var distanceX:Number = target._x - unit._x;
            var distanceZ:Number = target.Z轴坐标 - unit.Z轴坐标;
            if (!(distanceX * distanceX + distanceZ * distanceZ <= limit * limit)) continue;
            var box:Object=target.aabbCollider;
            var cx:Number;
            var cy:Number;
            var dx:Number;
            var dy:Number;
            var radius:Number;
            if (box!=null && box.right>box.left && box.bottom>box.top) {
                // 当前碰撞框已含腾空、倒地和体型。不能再叠加一次浮空高度。
                cx=(box.left+box.right)*0.5-px;
                cy=(box.top+box.bottom)*0.5-py;
                dx=px<box.left ? box.left-px : (px>box.right ? px-box.right : 0);
                dy=py<box.top ? box.top-py : (py>box.bottom ? py-box.bottom : 0);
                radius=16;
            } else {
                if (!targetPoint(target,session.depthPoint)) continue;
                dx=cx=session.depthPoint.worldX-px;
                dy=cy=session.depthPoint.worldY-py;
                radius=32;
            }
            var score:Number=dx*dx+dy*dy;
            var center:Number=cx*cx+cy*cy;
            if (!(score<=radius*radius)) continue;
            if (score<bestScore || (score==bestScore && (center<bestCenter
                    || (center==bestCenter && (best==null || target._name<best._name))))) {
                best=target; bestScore=score; bestCenter=center;
            }
        }
        return best;
    }

    /** 返回 man-local x/y，并保留独立的世界目标和目标 Z。 */
    public static function samplePoint(unit:Object, man:Object, slot:String, out:Object, poseOnly:Boolean, manualOnly:Boolean):Boolean {
        var session:Object = eligible(unit, man, slot);
        if (session == null) return false;
        session.sampleCount++;
        session.manualValid = false;
        var target:MovieClip = null;
        var manual:Boolean = unit.__tacticalMouseAim === true;
        session.trigger=session.secondary=session.mouseFacing=false;
        if (manual) {
            if (session.pointerOwner == null) session.pointerOwner = {worldLeft:session.mouseEquipped,worldBoth:session.mouseEquipped};
            var received:Boolean=ServerManager.instance.sampleWorldAim(session.pointerOwner,_root.gameworld,session.pointer);
            if (received && session.mouseEquipped) {
                // 同一路键盘优先。另一只手仍可独立开火。U 未手动开火时只跟随技能目标。
                var primary:Boolean=!unit.动作A && (session.pointer.trigger==1 || session.pointer.trigger==2);
                var dual:Boolean=unit.攻击模式=="双枪";
                var sub:Boolean=!unit.动作B && (dual || (unit.攻击模式=="长枪"
                    && unit.长枪副武器配置!=null && unit.长枪副武器状态!=null))
                    && (session.pointer.secondary==1 || session.pointer.secondary==2);
                received=unit.__borrowedLongGunShot==null && (primary || sub ||
                    (session.scope==null && !unit.动作A && !unit.动作B));
                session.trigger=received && primary;
                session.secondary=received && sub;
            }
            if (received) {
                var px:Number = session.pointer.x;
                var py:Number = session.pointer.y;
                if ((px - px) == 0 && (py - py) == 0) {
                    // 先按原始世界指针转身，再在镜像后的 man 上求解。枪口、吸附目标和后坐均不参与翻面。
                    var dx:Number = px - unit._x;
                    if (session.mouseEquipped && !unit.锁定方向 && !unit.飞行浮空
                            && (session.pointer.turn==2 || (session.pointer.turn==1 && (session.trigger || session.secondary)))
                            && typeof unit.方向改变=="function") {
                        session.mouseFacing=true;
                        if (dx < -8 && unit.方向 != "左") unit.方向改变("左");
                        else if (dx > 8 && unit.方向 != "右") unit.方向改变("右");
                        // 仅将防抖带内刚越线的点投到垂直方向，不让越线打断连射。
                        if (dx >= -8 && dx <= 8 && (unit.方向=="左" ? dx>0 : dx<0)) px=unit._x;
                    }
                    out.worldX=px;
                    out.worldY=py;
                    // 只在发射投影时查询受击框。姿势和发射许可只依赖玩家给出的 X/Y。
                    if (!poseOnly) target=hover(unit,session,px,py);
                    if (target!=null) {
                        out.worldZ=Number(target.Z轴坐标);
                        out.source="mouse-target";
                    } else if (py < _root.Ymin || (_root.Ymin==null && py<unit.Z轴坐标)) {
                        // 远端地界上方没有可点击的地面，保留仰射。
                        out.worldZ=Number(unit.Z轴坐标);
                        out.source="mouse-corridor";
                    } else {
                        out.worldZ=py>_root.Ymax ? Number(_root.Ymax) : py;
                        out.source="mouse-ground";
                    }
                    if (!poseOnly) session.hoverName=target==null ? null : target._name;
                    session.manualValid = true;
                }
            }
        } else if (session.pointerOwner != null) {
            ServerManager.instance.revokeWorldAim(session.pointerOwner);
            session.pointerOwner = null;
            session.hoverName = null;
        }
        if (!session.manualValid) {
            session.trigger=session.secondary=false;
            // 开火前的手动探测不消费自动点。交给本发实际弹种处理，避免重复取框。
            if (manualOnly || session.scope==null || unit.攻击模式!="长枪") {session.lastReason="keyboard";return false;}
            target = _root.gameworld[unit.攻击目标];
            var lock:Object=scopePoint(unit,target,null);
            if (lock!=null) {
                out.worldX=lock.worldX; out.worldY=lock.worldY; out.worldZ=lock.worldZ;
            } else if (!targetPoint(target, out)) { session.lastReason = "no-target"; return false; }
            out.source = "scope-auto";
            // #530 在世界到 man 的转换之前翻面。只看本次已选目标，角色中线两侧各留 8。
            // 原点和修正点分居两侧时不翻，避免贴身偏心框或后坐导致反复转向。
            if (session.turnToken!=null && session.turnToken===man.__gunPoseToken
                    && poseOnly && unit.动作A && unit.__borrowedLongGunShot==null
                    && !unit.锁定方向 && !unit.飞行浮空 && !man.reloadFrameControlRequest
                    && man.子弹属性!=null && man.子弹属性.固定枪口方向!==true && !isFinite(man.子弹属性.fixedRotation)
                    && typeof unit.方向改变=="function") {
                var sign:Number=unit.方向=="左" ? -1 : 1;
                if ((target._x-unit._x)*sign < -8 && (out.worldX-unit._x)*sign < 0) {
                    var side:String=sign==1 ? "左" : "右";
                    var identity:Object=target.dispatcher;
                    unit.方向改变(side);
                    // 转向若触发换人、换枪或换靶，准备事务须在扣弹之前作废。
                    if (unit.方向!=side || unit.__tacticalAimSession!==session || !unit.动作A
                            || man.__gunPoseToken!==session.turnToken || session.turnToken.retired
                            || _root.gameworld[unit.攻击目标]!==target || target.dispatcher!==identity || !(target.hp>0)
                            || eligible(unit,man,slot)!==session) {
                        session.turnToken=null;
                        session.lastReason="scope-turn-stale";
                        return false;
                    }
                }
            }
        }
        // 锁向或未启用自动转身时不向背后投射手动弹道。U 的原有弹道另行计算。
        var forward:Number = unit.方向 == "左" ? -1 : 1;
        if ((out.worldX - unit._x) * forward < 0) {
            session.trigger=session.secondary=false;
            session.manualValid = false; session.lastReason = "rear-or-near"; return false;
        }
        out.x = out.worldX; out.y = out.worldY;
        _root.gameworld.localToGlobal(out);
        man.globalToLocal(out);
        if ((out.x - out.x) != 0 || (out.y - out.y) != 0 || (out.worldZ - out.worldZ) != 0) {
            session.trigger=session.secondary=false; session.manualValid = false; return false;
        }
        session.lastReason = out.source;
        return true;
    }

    /** 独立手枪的数学切线仍可能落在枪口后面。只给当前可发射方向 plan；
     * 丢解时将当次指针连续投到本手可见枪线边缘，不缓存目标或借另一手的解。
     * displayPlan 只供表现，不能被 held / manualShotPoint 当作射击计划。 */
    private static function handPlan(out:Object, display:Object, basis:Object, x:Number, y:Number):Boolean {
        var solved:Boolean=GunPoseMath.planHandAim(out,basis,x,y);
        var back:Number=Number(basis.recoilBack);
        if ((back-back)!=0 || back<0) back=0;
        var clearance:Number=solved ? (x-basis.pivotX)*out.cos+(y-basis.pivotY)*out.sin
            -basis.lengthAlong+out.tuck+back : -1;
        if (solved && clearance>0) {
            out.targetX=x;out.targetY=y;
            basis.plan=out;basis.displayPlan=out;
            display.angle=out.angle;display.tuck=out.tuck;
            display.cos=out.cos;display.sin=out.sin;display.valid=true;
            return true;
        }
        // 最大收枪后，仍在枪口后方的目标构成一个圆。锚在该圆后缘，
        // 沿锚点→当前指针求另一圆交点；在圆边界与正常瞄准连续。
        // 单纯冻结上次角度会在指针穿过无解区、从另一侧恢复时突然翻转。
        // 当前主角/牛仔枪架的后缘在角色前向输入半面之外（含最大后坐）；
        // 不宣称任意新资产的整圆可连续缩回圆周。后缘奇点/非有限几何走下方
        // 只读表现回退，仍不给 plan；新枪架要复验这个输入域条件。
        // 0.52 是 planHandAim 已有的收枪上限；这里不增加活动范围限制。
        var along:Number=basis.lengthAlong-back-0.52*basis.span;
        if (along<0.0001) along=0.0001;
        along+=0.0001;
        var radius:Number=Math.sqrt(along*along+basis.boreOffset*basis.boreOffset);
        var vx:Number=x-basis.pivotX+radius;
        var vy:Number=y-basis.pivotY;
        var distance:Number=vx*vx+vy*vy;
        if ((distance-distance)==0 && distance>0.000001 && vx>0) {
            var scale:Number=2*radius*vx/distance;
            if (scale>1 && GunPoseMath.planHandAim(display,basis,
                    basis.pivotX-radius+vx*scale,basis.pivotY+vy*scale)) {
                basis.displayPlan=display;
                return false;
            }
        }
        if (!display.valid) {
            // 没有本会话的有效表现角时，退化锚点使用不可发射的零角。
            // 不读取旧目标，也不把前帧包含后坐的 appliedAngle 再加一次。
            var theta:Number=basis.bindBoreAngle;
            if ((theta-theta)!=0) return false;
            display.angle=0;display.tuck=0;
            display.cos=Math.cos(theta);display.sin=Math.sin(theta);display.valid=true;
        }
        basis.displayPlan=display;
        return false;
    }

    public static function sampleAngle(unit:Object, man:Object, slot:String):Number {
        var session:Object = unit.__tacticalAimSession;
        var basis:Object = man.__gunAimBasis;
        if (basis==null) return NaN;
        basis.plan=null;basis.displayPlan=null;
        if (basis.second!=null) {basis.second.plan=null;basis.second.displayPlan=null;}
        if (session!=null && session.scope!=null && session.mouseEquipped
                && unit.buffManager.getBuffById(BUFF_ID)!==session.scope) {
            end(unit);session=null;
        }
        if (session==null && equipped(unit)) {
            createSession(unit,null,null);
            session=unit.__tacticalAimSession;
        }
        if (session == null) return NaN;
        var out:Object = session.point;
        if (!samplePoint(unit, man, slot, out, true)) {
            session.displayMain.valid=session.displaySecond.valid=false;
            return NaN;
        }
        var angle:Object = session.angle;
        // 两个独立的肩、枪轴和后坐。一次读取同一世界点，不能把主手解复制给副手。
        if (basis.independent && unit.攻击模式!="双枪") {
            if (!handPlan(angle,session.displayMain,basis,out.x,out.y)) {session.trigger=false;return NaN;}
            return angle.angle;
        }
        if (unit.攻击模式=="双枪") {
            var mainOK:Boolean=false;
            var otherOK:Boolean=false;
            if (!unit.动作A) mainOK=handPlan(angle,session.displayMain,basis,out.x,out.y);
            else session.displayMain.valid=false;
            // 牛仔双枪使用一个扳机，K 控制蹲姿。普通双枪仍按 J/K 独立分配两路。
            var sharedTrigger:Boolean=man.__cowboyDualTrigger===true;
            if (sharedTrigger ? !unit.动作A : !unit.动作B) otherOK=handPlan(session.secondAngle,session.displaySecond,basis.second,out.x,out.y);
            else session.displaySecond.valid=false;
            if (sharedTrigger || !otherOK) session.secondary=false;
            if (mainOK) return angle.angle;
            if (sharedTrigger && otherOK) return NaN;
            session.trigger=false;
            return NaN;
        }
        if (basis.span>0 && GunRigPolicy.controls(unit)) {
            if (!GunPoseMath.planLongAim(angle,basis,out.x,out.y)) {session.trigger=session.secondary=false;return NaN;}
            basis.plan=angle;
            return angle.angle;
        }
        if (!GunPoseMath.aimAngle(angle, basis.pivotX, basis.pivotY, out.x, out.y,
                basis.boreOffset, basis.bindBoreAngle, basis.minAngle, basis.maxAngle)) return NaN;
        return angle.angle;
    }

    // #532 只消费发射前同一次枪焰采样。轴向判据可供别的技能复用，出生策略仅归此主攻。
    public static function finishScopeShot(unit:Object, token:Object, weapon:Object, tip:MovieClip,
            props:Object, probe:Object):Void {
        var s:Object=unit.__tacticalAimSession, man:Object=unit.man;
        var basis:Object=man.__gunAimBasis;
        if (s==null || token==null || token.retired || man.__gunPoseToken!==token
                || s.poseToken!==token || s.mode!="长枪" || unit.攻击模式!="长枪"
                || weapon==null || s.weapon!==weapon || unit.长枪!==weapon
                || basis==null || !basis.valid || basis.token!==token || basis.item!==weapon || basis.plan==null
                || tip==null || man.枪.枪.装扮.枪口位置!==tip
                || unit.__borrowedLongGunShot!=null || !unit.动作A || !unit.自瞄中
                || s.scope==null || s.point.source!="scope-auto" || s.manualValid
                || s.mouth.x!==props.shootX || s.mouth.y!==props.shootY) return;
        var ax:Number=s.axis.x-props.shootX, ay:Number=s.axis.y-props.shootY;
        var vx:Number=props.速度X, vy:Number=props.速度Y;
        var side:Number=AimPointResolver.axialSide(ax,ay,vx,vy);
        var depth:Object=props.__tacticalDepth;
        if (probe!=null) {
            probe.axisX=ax; probe.axisY=ay; probe.side=side;
            probe.preparedSide=AimPointResolver.axialSide(ax,ay,probe.px-props.shootX,probe.py-props.shootY);
            probe.finalSide=AimPointResolver.axialSide(ax,ay,probe.fx-props.shootX,probe.fy-props.shootY);
        }
        if (depth==null || depth.muzzleCandidate!==true || side!=-1 || weapon.name!="M134"
                || unit._name!=_root.控制目标 || unit.攻击目标!==depth.targetKey || !(_root.gameworld[depth.targetKey].hp>0)
                || unit.自瞄特效!==s.reticle || s.reticle.__tacticalAimSession!==s
                || _root.gameworld.__stageReturnWorldIdentity!==s.world
                || AimPointResolver.axialSide(ax,ay,vx*depth.frames,vy*depth.frames)!=-1
                || !(props.霰弹值>1 && props.霰弹值<=5) || !(props.子弹速度>0)
                || (unit.方向=="左" ? !(ax<0) : !(ax>0))
                || !((unit.方向=="左" ? -1 : 1)*(s.point.worldX-unit._x)>0)
                || _root.联弹系统.对象化模板["纵向机枪联弹"]==null) return;
        // 仍由本发主轴限速，保留原始 X/Y/Z、到达目标层的时间及独立深度步长。
        // 不改准星/姿态，不重投、不补发；只为真实枪口内的反向解换用枪焰轴。
        var scale:Number=props.子弹速度/Math.max(Math.abs(ax),Math.abs(ay));
        vx=ax*scale; vy=ay*scale;
        if ((vx-vx)!=0 || (vy-vy)!=0 || !(vx*ax+vy*ay>0)) return;
        props.速度X=vx; props.速度Y=vy;
        props.ZY比例=Math.abs(vy*depth.frames)>=1 ? depth.step/vy : 0;
        props.Z偏移=props.shootZ-props.ZY比例*props.shootY;
        depth.birthContact=true;
        if (probe!=null) { probe.vx=vx; probe.vy=vy; probe.corrected=true; }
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

    /** A reload may observe a fresh interrupt or combo edge. It cannot
     * supply a projectile position while the hands are away from the grip. */
    public static function reloadPointer(unit:Object,man:Object):Object {
        var s:Object=unit.__tacticalAimSession;
        var mode:String=unit.攻击模式;
        if (s==null || !s.mouseEquipped || s.pointerOwner==null || s.mode!=mode
                || man==null || unit.man!==man || s.poseToken!==man.__gunPoseToken
                || man.__reloadDriver==null || !man.__reloadDriver.active()
                || s.weapon!==unit[mode=="双枪" ? "手枪" : mode]
                || (mode=="双枪" && s.otherWeapon!==unit.手枪2)
                || _root.暂停 || _root.控制目标全自动 || _root.控制目标!=unit._name || !(unit.hp>0)
                || s.world!==_root.gameworld.__stageReturnWorldIdentity || _root.gameworld.__combatAdmitted===false
                || !equipped(unit) || ShootCore.isPresentationControlled(unit) || !man.射击许可标签
                || (unit.状态!=mode+"站立" && unit.状态!=mode+"蹲" && !(unit.状态==mode+"行走" && unit.移动射击))
                || unit.__手枪搓招方向守卫!=null || unit.__手枪搓招输入!=null || unit.__borrowedLongGunShot!=null
                || (s.scope!=null && (!unit.自瞄中 || unit.buffManager.getBuffById(BUFF_ID)!==s.scope
                    || unit.自瞄特效==null || unit.自瞄特效.__tacticalAimSession!==s))) return null;
        return ServerManager.instance.sampleWorldAim(s.pointerOwner,_root.gameworld,s.pointer) ? s.pointer : null;
    }

    /** 两路借用各自的按住状态，不写入键盘或其他武器的动作标志。 */
    /** 单持的 B 路只消费一次输入沿。不能注入按键、污染键盘序号，或把它解释成副手射击。 */
    public static function takePistolCombo(unit:Object,man:Object):Boolean {
        var mode:String=unit.攻击模式;
        if ((mode!="手枪" && mode!="手枪2") || unit.兵种!="主角-男") return false;
        var session:Object=unit.__tacticalAimSession;
        if (unit.状态==mode+"跑" || unit.状态==mode+"行走" && !unit.移动射击) {
            // 原生跑步没有持枪姿态，仅向原搓招表提供 B。不可授权跑射或主手开火。
            if (man==null || man!==unit.man || unit._name!=_root.控制目标 || unit.hp<=0 || _root.暂停
                    || _root.控制目标全自动 || _root.gameworld.__combatAdmitted===false || !equipped(unit)
                    || unit.__手枪搓招方向守卫!=null || unit.__手枪搓招输入!=null
                    || man.换弹标签 || man.reloadFrameControlActive || man.reloadFrameControlRequest
                    || ShootCore.isPresentationControlled(unit)) {
                if (session!=null && session.comboRun!=null) suspend(unit);
                return false;
            }
            if (session!=null && session.world!==_root.gameworld.__stageReturnWorldIdentity) {
                end(unit);session=null;
            }
            if (session==null) {createSession(unit,null,null);session=unit.__tacticalAimSession;}
            if (!session.mouseEquipped) return false;
            if (session.comboRun==null || session.comboRun!==man.__pistolComboRun
                    || session.weapon!==unit[mode] || session.mode!=mode) {
                suspend(unit);
                session.comboRun=man.__pistolComboRun={};
                session.mode=mode;session.weapon=unit[mode];
                session.pointerOwner={worldLeft:true,worldBoth:true};
            }
        } else if (man!=null && man.换弹标签 && man.__reloadDriver!=null) {
            if (reloadPointer(unit,man)==null) return false;
        } else if (session==null || !session.mouseEquipped || session.poseToken!==man.__gunPoseToken
                || session.pointerOwner==null || man.__gunPoseProbe.ready!==true
                || eligible(unit,man,mode)!==session || session.pointerOwner==null) return false;
        if (!man.换弹标签 && !ServerManager.instance.sampleWorldAim(session.pointerOwner,_root.gameworld,session.pointer)) {
            return false;
        }
        var value:Number=session.pointer.secondary;
        var down:Boolean=value==1 || value==2;
        // Only an explicit host revocation can stand in for a missed Up.
        // A temporary gap between polls must not repeat a held pistol command.
        var released:Boolean=session.comboReleaseSequence!==session.pointer.lastReleaseSequence;
        session.comboReleaseSequence=session.pointer.lastReleaseSequence;
        var edge:Boolean=down && (!session.comboHeld || released || value==2);
        session.comboHeld=down;
        return edge && !unit.动作B && !man.reloadFrameControlRequest && unit.__borrowedLongGunShot==null;
    }

    public static function held(unit:Object, secondary:Boolean):Boolean {
        var session:Object=unit.__tacticalAimSession;
        if (session==null || !session.mouseEquipped || (secondary
                ? (!session.secondary || unit.动作B || (unit.攻击模式!="双枪" &&
                    (unit.攻击模式!="长枪" || unit.长枪副武器配置==null || unit.长枪副武器状态==null)))
                : (!session.trigger || unit.动作A))
                || unit.__borrowedLongGunShot!=null || eligible(unit,unit.man,unit.攻击模式=="双枪" ? "手枪" : unit.攻击模式)!==session
                || session.pointerOwner==null) return false;
        var basis:Object=unit.man.__gunAimBasis;
        if (unit.攻击模式=="双枪" && unit.man.__cowboyDualTrigger===true) {
            if (secondary || (basis.plan==null && basis.second.plan==null)) return false;
        } else {
            if (unit.攻击模式=="双枪" && secondary) basis=basis.second;
            if ((unit.攻击模式=="双枪" || basis.independent) && basis.plan==null) return false;
        }
        if (!ServerManager.instance.sampleWorldAim(session.pointerOwner,_root.gameworld,session.pointer)) {
            session.trigger=session.secondary=session.mouseFacing=false;
            return false;
        }
        var value:Number=secondary ? session.pointer.secondary : session.pointer.trigger;
        if (value==1 || value==2) return true;
        if (secondary) session.secondary=false;
        else session.trigger=false;
        return false;
    }

    public static function driveMouse(unit:Object,man:Object):Void {
        if (man!==unit.man || man.reloadFrameControlRequest || !man.__gunPoseProbe.ready) return;
        if (unit.攻击模式=="双枪") {
            if (man.__cowboyDualTrigger === true) {
                if (held(unit,false) && typeof man.开始射击=="function") {
                    unit.格斗架势=true;
                    man.开始射击();
                }
                return;
            }
            var token:Object=man.__gunPoseToken;
            if (held(unit,false) && typeof man.主手开始射击=="function") {
                unit.格斗架势=true;
                man.主手开始射击();
            }
            if (unit.man===man && man.__gunPoseToken===token && !man.reloadFrameControlRequest
                    && man.__gunPoseProbe.ready && held(unit,true) && typeof man.副手开始射击=="function") {
                unit.格斗架势=true;
                man.副手开始射击();
            }
            return;
        }
        if (held(unit,false) && typeof man.开始射击=="function") {
            unit.格斗架势=true;
            man.开始射击();
        }
        // 主手可能刚进入换弹、切姿或卸装。只借当前 man，绝不补造 K 的跨姿态按压。
        if (man===unit.man && !man.reloadFrameControlRequest && man.__gunPoseProbe.ready && held(unit,true)) {
            unit.格斗架势=true;
            org.flashNight.arki.unit.Action.Shoot.LongGunSubWeaponCore.requestShoot(unit);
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
        var offhand:Boolean=slot=="手枪2" && unit.攻击模式=="双枪";
        var sub:Boolean = slot=="长枪副武器" || (offhand && man.__cowboyDualTrigger !== true);
        if (sub && (!session.mouseEquipped || !session.secondary)) return null;
        if (!samplePoint(unit, man, slot=="长枪副武器" ? "长枪" : slot, out, probeOnly,true) || !session.manualValid
                || (session.mouseEquipped && !(sub ? session.secondary : session.trigger))) return null;
        var basis:Object = man.__gunAimBasis;
        if (offhand) basis=basis.second;
        if (unit.攻击模式=="双枪" || basis.independent) {
            if (basis.plan==null) return null;
            // 准备后 Host 若已换了目标，本次不能拿旧姿态投影新点。
            // 起射/每发原入口仍先 prepare，再按同一新鲜点读取实际枪口。
            if (basis.plan.targetX!=out.x || basis.plan.targetY!=out.y) {
                session.lastReason="manual-stale-pose";
                return null;
            }
        }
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
        var tip:MovieClip = offhand ? man.枪2.枪.装扮.枪口位置 : man.枪.枪.装扮.枪口位置;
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
                || (basis.plan!=null && unit.攻击模式!="双枪" && !basis.independent && (unit.方向 == "左" ? -dx : dx)<-0.2)) {
            session.manualValid = false;
            session.lastReason = "manual-behind-muzzle";
            return null;
        }
        if (!probeOnly) session.projectionCount++;
        return out;
    }
}
