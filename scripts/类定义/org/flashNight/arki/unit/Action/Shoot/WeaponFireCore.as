import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.BorrowedLongGunShot;
import org.flashNight.arki.unit.Action.Shoot.WeaponAmmoRuntime;
// File: org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as
import org.flashNight.arki.unit.*;
import org.flashNight.sara.util.*;
import org.flashNight.neur.Event.*;
import org.flashNight.arki.render.RayVisualBridge;
import org.flashNight.arki.unit.Action.Shoot.WeaponSpreadRuntime;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentFireIntent;
import org.flashNight.arki.unit.Action.Shoot.TacticalAimController;

/**
 * @class WeaponFireCore
 * @description 武器射击核心类
 * 
 * 该类采用策略模式实现了对不同武器类型射击逻辑的统一处理，
 * 减少了代码重复，提高了可维护性，同时保持了良好的性能表现。
 * 
 * 主要功能：
 * 1. 统一处理不同武器类型的射击逻辑
 * 2. 处理子弹散射度计算
 * 3. 处理四枪态手动瞄准和原有长枪主动目镜
 * 4. 弹药管理
 * 5. 提供射击函数工厂方法，减少重复代码
 * 
 */
class org.flashNight.arki.unit.Action.Shoot.WeaponFireCore {
    
    public static var LONG_GUN_SHOOT:Function   = createWeaponFireFunction("长枪");
    public static var PISTOL_SHOOT:Function     = createWeaponFireFunction("手枪");
    public static var PISTOL2_SHOOT:Function    = createWeaponFireFunction("手枪2");


    /**
     * 创建武器射击函数的工厂方法
     * 
     * 该方法是一个高阶函数，接受武器类型参数，返回一个预先绑定该武器类型的射击函数。
     * 通过使用函数工厂模式，我们可以：
     * 1. 减少重复代码，提高代码的可维护性
     * 2. 直接赋值给武器射击函数，避免额外的包装函数
     * 3. 在返回的函数中保持正确的上下文（this引用）
     * 
     * @param weaponType 武器类型字符串，如"长枪"、"手枪"或"手枪2"
     * 
     * @return Function 返回一个接受枪口位置和子弹属性的函数
     */
    public static function createWeaponFireFunction(weaponType:String):Function {
        return function(muzzlePosition:MovieClip, bulletProps:Object):Boolean {
            // 这里的'this'在调用时会指向函数的拥有者（例如，_root.主角函数）
            return WeaponFireCore.executeShot(this, weaponType, muzzlePosition, bulletProps);
        };
    }
    
    /**
     * 执行武器射击的核心方法
     * 
     * 该方法是策略模式的主入口，根据传入的武器类型参数执行对应的射击逻辑。
     * 它将处理通用的射击流程：弹药检查、弹药计数增加、枪口位置刷新、
     * 散射度设置、自动瞄准应用，以及最终的子弹发射。
     * 
     * @param owner 武器拥有者对象（通常是玩家角色或NPC）
     * @param weaponType 武器类型字符串，如"长枪"、"手枪"或"手枪2"
     * @param muzzlePosition 枪口位置的MovieClip对象
     * @param bulletProps 子弹属性对象，包含速度、散射度等参数
     * 
     * @return Boolean 射击是否成功执行（弹药不足时返回false）
     */
    public static function executeShot(owner, weaponType:String, muzzlePosition:MovieClip, bulletProps:Object, commitGuard:Function):Boolean {
        if(ShootCore.isPresentationControlled(owner)) {owner.__pendingFireInterval=0;return false;}
        // 可复用模板不携带上一发倍率；暂停拒绝在弹药提交与密度记录之前。
        if (bulletProps != null) bulletProps.武器扩散倍率 = 1;
        if (_root.暂停) {
            owner.__pendingFireInterval = 0;
            return false;
        }
        if (muzzlePosition == null || bulletProps == null || typeof _root.子弹区域shoot传递 != "function"
                || (typeof muzzlePosition == "movieclip" && !isFinite(muzzlePosition._x))) {
            owner.__pendingFireInterval = 0;
            return false;
        }
        var cadence:Object = owner.__pendingFireCadence;
        var migrated:Boolean = cadence != null;
        if (migrated) {
            cadence = ShootCore.claimCadence(owner, weaponType);
            if (cadence == null) { owner.__pendingFireInterval = 0; return false; }
        } else {
            var directInterval:Number = owner.__pendingFireInterval;
            if (!(directInterval > 0)) directInterval = owner[weaponType + "属性"].interval;
            cadence = ShootCore.claimDirectCadence(owner, weaponType, directInterval);
            if (cadence == null) { owner.__pendingFireInterval = 0; return false; }
        }
        // 获取当前武器的弹药信息
        WeaponAmmoRuntime.ensure(owner, weaponType);
        var currentShot:Number = owner[weaponType].value.shot;
        var maxAmmo:Number = owner[weaponType + "弹匣容量"];
        
        // 检查是否有足够的弹药
        if (currentShot >= maxAmmo) {
            owner.__pendingFireInterval = 0;
            ShootCore.finishCadence(owner, cadence, false);
            return false;
        }

        var fixedActor:Boolean=typeof owner.cf6UnitIdentity=="string";
        if (fixedActor && (typeof owner.cf6FixedArmShot!="function" || !owner.cf6FixedArmShot(weaponType,bulletProps))) {
            owner.__pendingFireInterval=0;ShootCore.finishCadence(owner,cadence,false);return false;
        }
        if (commitGuard != null && !commitGuard(owner, weaponType, bulletProps)) {
            if(fixedActor)owner.cf6PendingShot=null;
            owner.__pendingFireInterval = 0;
            ShootCore.finishCadence(owner, cadence, false);
            return false;
        }
        
        var borrow:Object = weaponType == "长枪" && commitGuard == null ? owner.__borrowedLongGunShot : null;
        if (borrow != null && (typeof _root.子弹区域shoot传递 != "function" || !BorrowedLongGunShot.commit(owner, borrow))) {
            owner.__pendingFireInterval = 0;
            ShootCore.finishCadence(owner, cadence, false);
            return false;
        }
        var dispatcher:EventDispatcher = owner.dispatcher;

        var firedWeapon:Object = owner[weaponType];
        // MC 引用会同路径重定向，必须在任何 processShot 回调之前捕获普通对象代次。
        var poseMan:Object = owner.man;
        var poseToken:Object = poseMan.__gunPoseToken;
        var poseReceipt:Object = null;
        if (poseToken != null && typeof poseMan.commitGunPoseShot == "function"
                && poseMan.射击许可标签 && !poseMan.换弹标签) {
            var heldMuzzle:Object = weaponType == "手枪2" && owner.攻击模式 == "双枪"
                ? poseMan.枪2.枪.装扮.枪口位置 : poseMan.枪.枪.装扮.枪口位置;
            if (heldMuzzle === muzzlePosition) {
                poseReceipt = poseToken[weaponType];
                if (poseReceipt == null) { poseReceipt = {rounds:0}; poseToken[weaponType] = poseReceipt; }
            }
        }
        // 条件百分比只投影到这一发；持久枪械模板和人物全局属性不承接套装贡献。
        if (owner.__titaniumType61) {
            bulletProps = owner.__titaniumType61.projectShot(owner, weaponType, firedWeapon, bulletProps);
        }
        // Only an exact in-flight channel may publish a planned next delay.
        // Old timeline/action emitters keep the scalar/static fallback, never a stale planned stamp.
        var pendingInterval:Number = owner.__pendingFireInterval;
        owner.__pendingFireInterval = 0;
        if (migrated) {
            bulletProps.发射间隔毫秒 = cadence.candidateStamp;
            bulletProps.发射计划帧数 = cadence.phase.candidateFrames;
        } else {
            bulletProps.发射间隔毫秒 = pendingInterval > 0 ? pendingInterval : owner[weaponType + "属性"].interval;
            delete bulletProps.发射计划帧数;
        }

        var ghostSpread:Number = WeaponAmmoRuntime.ghostMultiplier(owner, weaponType);
        var shotBinding:Object = owner.__gunShotBindings[weaponType];
        var shot:Object = null;
        if (shotBinding != null) {
            if (shotBinding.item === firedWeapon && GunLifecycleBinding.isLive(shotBinding)
                    && EquipmentFireIntent.isHeld(owner, weaponType)) {
                // 固定火力动作按先扣一发的原生回执验收，再核定发射预算。
                if (shotBinding.prepareShot != null && (!fixedActor || shotBinding.commitShot == null)) {
                    shot = shotBinding.prepareShot(shotBinding.ref, muzzlePosition, bulletProps);
                    if (shot != null) {
                        if (shot.muzzle != null) muzzlePosition = shot.muzzle;
                        if (shot.props != null) bulletProps = shot.props;
                    }
                }
            } else shotBinding = null;
        }

        var receipt:Object = shot != null && shotBinding.commitShot != null ? shot : null;
        if (receipt == null) dispatcher.publish("processShot", owner, weaponType, muzzlePosition, bulletProps, firedWeapon);
        else dispatcher.publish("processShot", owner, weaponType, muzzlePosition, bulletProps, firedWeapon, receipt);
        // 特殊武器可在 prepareShot 替换端点；默认不把这种发射承接为持枪表现。
        if (poseReceipt != null && heldMuzzle !== muzzlePosition) poseReceipt = null;
        var tacticalProjection:Boolean = bulletProps.__tacticalProjection === true;
        delete bulletProps.__tacticalProjection;
        WeaponSpreadRuntime.applyShot(owner, weaponType, firedWeapon, bulletProps);
        // 只扩大本发弹群角度，不修改原始散射或旧远距衰减参照；移动额外散射不重复放大。
        if (ghostSpread > 1 && bulletProps.子弹散射度 > 0) {
            var baseSpread:Number = bulletProps.站立子弹散射度;
            var rawSpread:Number = bulletProps.子弹散射度;
            var moveSpread:Number = Math.max(0, rawSpread - baseSpread);
            bulletProps.武器扩散倍率 = Math.min(3,
                ((rawSpread * bulletProps.武器扩散倍率 - moveSpread) * ghostSpread + moveSpread) / rawSpread);
        }

        if(fixedActor && !owner.cf6FixedFinalizeShot(weaponType,bulletProps)) {
            if (tacticalProjection) clearTacticalProjection(bulletProps);
            ShootCore.finishCadence(owner,cadence,false); return false;
        }
        if (shot != null && !GunLifecycleBinding.isLive(shotBinding)) {
            if (tacticalProjection) clearTacticalProjection(bulletProps);
            ShootCore.finishCadence(owner, cadence, false);
            return false;
        }
        // 只冻结真实发射槽/枪口/物件的表现身份；不更改命中、弹药或随机数。
        RayVisualBridge.captureShot(owner, weaponType, muzzlePosition, bulletProps, firedWeapon);

        // 潜行瞄准一击（池 B）：在子弹派发瞬间消费状态并写入临时战术暴击倍率，发送后立即还原可复用模板。
        var stealthHook:Object = owner.__stealthSnipeBuff;
        var stealthApplied:Boolean = false;
        var prevCritForStealth:Object;
        if (stealthHook != null && typeof stealthHook.consumeOnShot == "function") {
            prevCritForStealth = bulletProps.暴击;
            stealthApplied = (stealthHook.consumeOnShot(owner, weaponType, bulletProps) === true);
        }

        // 只为需要击杀归属的枪盖戳。可复用的发射模板在派发后还原。
        var trackKills:Boolean = shotBinding != null && shotBinding.killStamp != null && GunLifecycleBinding.isLive(shotBinding);
        var previousSource:Object;
        if (trackKills) {
            previousSource = bulletProps.gunLifecycleSource;
            bulletProps.gunLifecycleSource = shotBinding.killStamp;
        }
        // 普通枪仍在 processShot 扣原来的一发；只为采用姿态的实例请求创建观察回执。
        // 它不进入特殊武器的耗弹提交分支，也不解释 legacy 返回的最后一个弹体。
        var emissionReceipt:Object = receipt != null ? receipt : poseReceipt;
        var aimedFx:Boolean=poseReceipt!=null && owner.__tacticalAimSession!=null
            && (weaponType=="手枪2" && owner.攻击模式=="双枪" ? poseMan.__gunAimBasis.second.plan : poseMan.__gunAimBasis.plan)!=null && bulletProps.固定枪口方向!==true;
        var scopeProbe:Object;
        if (aimedFx) {
            bulletProps.__tacticalMuzzle=TacticalAimController.muzzleRotation(owner,muzzlePosition);
            if (weaponType=="长枪") {
                if (_root._agentHarnessActive===true) {
                    scopeProbe=owner.__tacticalAimSession.pendingScopeShot;
                    owner.__tacticalAimSession.pendingScopeShot=null;
                }
                if (scopeProbe!=null || (bulletProps.__tacticalDepth!=null && bulletProps.__tacticalDepth.muzzleCandidate===true))
                    TacticalAimController.finishScopeShot(owner,poseToken,firedWeapon,muzzlePosition,bulletProps,scopeProbe);
            }
        }
        var emissionFault:Boolean = false;
        var emissionError;
        if (receipt != null) {
            // Factory increments this receipt before muzzle/audio callbacks. A
            // later fault cannot turn already created rounds into a free retry.
            receipt.rounds = 0;
            try { _root.子弹区域shoot传递(bulletProps, receipt); }
            catch (error) { emissionFault = true; emissionError = error; }
        } else if (emissionReceipt != null) {
            emissionReceipt.rounds = 0;
            _root.子弹区域shoot传递(bulletProps, emissionReceipt);
        } else _root.子弹区域shoot传递(bulletProps);
        if (aimedFx) delete bulletProps.__tacticalMuzzle;
        var createdRounds:Number = emissionReceipt == null ? 0 : emissionReceipt.rounds;
        if (scopeProbe!=null && createdRounds>0) {
            scopeProbe.rounds=createdRounds;
            var history:Array=owner.__scopeShotHistory;
            if (history==null) history=owner.__scopeShotHistory=[];
            if (history.length>=4) history.shift();
            history.push(scopeProbe);
        }
        if (tacticalProjection) clearTacticalProjection(bulletProps);
        if (stealthApplied) {
            delete bulletProps.__tacticalCritMult;
            if (bulletProps.slotWeaponProjected === true) {
                bulletProps.暴击 = bulletProps.__slotBaseCrit;
            } else if (prevCritForStealth === undefined) {
                delete bulletProps.暴击;
            } else {
                bulletProps.暴击 = prevCritForStealth;
            }
        }
        if (trackKills) {
            if (previousSource == undefined) delete bulletProps.gunLifecycleSource;
            else bulletProps.gunLifecycleSource = previousSource;
        }
        if (receipt != null) {
            if (!(receipt.rounds > 0)) {
                if (fixedActor) owner.cf6PendingShot = null;
                if (emissionFault) rethrowAfterCadence(owner, cadence, false, emissionError);
                ShootCore.finishCadence(owner, cadence, false);
                return false;
            }
            var cost:Number = receipt.perRound ? receipt.rounds : (receipt.roundCost || 1);
            try {
                for (var i:Number = 0; i < cost; i++) WeaponAmmoRuntime.consume(owner, weaponType, firedWeapon);
                if (GunLifecycleBinding.isLive(shotBinding)) shotBinding.commitShot(shotBinding.ref, shot);
            } catch (commitError) {
                rethrowAfterCadence(owner, cadence, true, emissionFault ? emissionError : commitError);
            }
            if (emissionFault) rethrowAfterCadence(owner, cadence, true, emissionError);
        }
        ShootCore.finishCadence(owner,cadence,true);
        if (borrow != null) BorrowedLongGunShot.dispatched(owner, borrow);
        if(fixedActor)owner.cf6FixedShotDispatched(weaponType,bulletProps);

        if (poseReceipt != null && createdRounds > 0 && owner.man === poseMan
                && poseMan.__gunPoseToken === poseToken && owner[weaponType] === firedWeapon) {
            poseMan.commitGunPoseShot(weaponType, firedWeapon, poseToken, createdRounds);
        }

        return true;
    }

    /** Cold fault boundary: keep the original error even if cleanup reports another fault. */
    private static function rethrowAfterCadence(owner:Object, cadence:Object, accepted:Boolean, error):Void {
        try { ShootCore.finishCadence(owner, cadence, accepted); }
        catch (cleanupError) { trace("[WeaponFireCore] cadence cleanup fault: " + cleanupError); }
        throw error;
    }
    
    /**
     * 应用武器特定的瞄准逻辑
     * 
     * 该方法根据武器类型应用不同的瞄准策略。目前只有长枪支持自动瞄准功能。
     * 自动瞄准时，会计算从射击位置到目标之间的弹道轨迹，并设置相应的速度参数。
     * 
     * @param owner 武器拥有者对象
     * @param weaponType 武器类型字符串
     * @param bulletProps 子弹属性对象
     * 
     * @return Void
     */
    public static function applyAimingLogic(owner, weaponType:String, bulletProps:Object, muzzlePosition:MovieClip):Void {
        if (_root._agentHarnessActive===true && owner.__tacticalAimSession!=null) owner.__tacticalAimSession.pendingScopeShot=null;
        // 另有直接调用本函数的枪械。新一发不得沿用上发深度，shootZ 已由枪口重新采样。
        if (bulletProps.__tacticalDepth != null) delete bulletProps.__tacticalDepth;
        // 原生演出已固定枪管方向的战技仍走正常弹药/枪口提交，但不追踪自瞄目标。
        if (bulletProps.固定枪口方向 === true) {
            resetAimingProperties(bulletProps);
            return;
        }
        // 只在本次目镜/当前姿态和有效 Host 指针身份内投影，不改共享准星目标。
        if (owner.__tacticalAimSession != null && muzzlePosition != null
                && muzzlePosition === (weaponType=="手枪2" && owner.攻击模式=="双枪"
                    ? owner.man.枪2.枪.装扮.枪口位置 : owner.man.枪.枪.装扮.枪口位置)
                && !isFinite(bulletProps.fixedRotation)) {
            var point:Object = TacticalAimController.manualShotPoint(owner, owner.man, weaponType);
            // A hovered enemy may itself be the automatic target behind the tip.
            // Use this shot's original keyboard trajectory instead of aiming back at it.
            if (point == null && owner.__tacticalAimSession!=null && !owner.__tacticalAimSession.mouseEquipped
                    && owner.__tacticalAimSession.lastReason === "manual-behind-muzzle") {
                resetAimingProperties(bulletProps);
                return;
            }
            // 极陡俯射时枪口可能低过角色脚底。只调整本次发射的出生纵深，
            // 为运动采样留 1 个世界单位的离地间隙，不移动枪口、角色或准星。
            var depthShot:Boolean=point!=null && owner.__tacticalAimSession.mouseEquipped && bulletProps.子弹速度>0;
            var originalZ:Number=bulletProps.shootZ;
            if (depthShot && bulletProps.shootY>originalZ) bulletProps.shootZ=bulletProps.shootY+1;
            if (point != null && projectAimPoint(bulletProps, point.worldX, point.worldY, point.worldZ)) {
                bulletProps.fixedRotation = Math.atan2(bulletProps.速度Y, bulletProps.速度X) * 180 / Math.PI;
                // 在军械出弹时冻结纵深，不保留目标或准星引用。用主轴飞行时间处理平射跨 Z。
                if (depthShot) {
                    var travel:Number = Math.max(Math.abs(point.worldX-bulletProps.shootX),
                        Math.abs(point.worldY-bulletProps.shootY)) / bulletProps.子弹速度;
                    bulletProps.__tacticalDepth = {frames:travel, z:point.worldZ, originalZ:originalZ,
                        step:(point.worldZ-bulletProps.shootZ)/travel,
                        ground:point.source=="mouse-ground" && point.worldY==point.worldZ, x:point.worldX};
                }
                bulletProps.__tacticalProjection = true;
                return;
            }
            if (depthShot) bulletProps.shootZ=originalZ;
        }
        // 只有长枪且处于自瞄模式时才应用自动瞄准逻辑
        if (weaponType == "长枪" && owner.自瞄中) {
            var target = _root.gameworld[owner.攻击目标];

            // 2026-12-03 修复：显式判空。目标名失效/被覆盖时此前靠 undefined.hp>0 隐式降级，
            // 现显式走重置分支，语义一致且防御明确。
            if (target != null && target.hp > 0) {
                var vertical:Boolean = bulletProps.子弹种类.indexOf("纵向机枪联弹-") == 0;
                var session:Object = owner.__tacticalAimSession;
                var lock:Object = session!=null && session.scope!=null
                    ? TacticalAimController.scopePoint(owner,target,bulletProps,vertical || _root._agentHarnessActive===true) : null;
                var aimX:Number = target._x;
                var aimY:Number;
                var aimZ:Number = Number(target.Z轴坐标);
                if (lock!=null) {
                    aimX=lock.worldX; aimY=lock.worldY;
                    // 只在真实枪口已知后检查。普通弹近水平会冻结 Z，不能新引入跨 Z 拒绝。
                    if (lock.adjusted && isFinite(lock.legacyX) && isFinite(lock.legacyY)) {
                        var oldDX:Number=lock.legacyX-bulletProps.shootX;
                        var newDX:Number=aimX-bulletProps.shootX;
                        if ((oldDX!=0 && oldDX*newDX<=0) || (newDX==0 && aimY==bulletProps.shootY)
                                || (!vertical && Math.abs(aimY-bulletProps.shootY)<1
                                && Math.abs(lock.legacyY-bulletProps.shootY)>=1
                                && Math.abs(aimZ-bulletProps.shootZ)>=(bulletProps.Z轴攻击范围 || 50))) {
                            aimX=lock.legacyX; aimY=lock.legacyY;
                        }
                    }
                } else {
                    var defaultHeight:Number = UnitUtil.calculateCenterOffset(target);
                    var airCoef:Number = (target.身高 != undefined && isFinite(Number(target.身高)) && Number(target.身高) > 0)
                        ? Number(target.身高) / 175 : 1;
                    if (target.浮空高度) defaultHeight += Number(target.浮空高度) * airCoef;
                    aimY = target._y - defaultHeight;
                }
                if (!projectAimPoint(bulletProps, aimX, aimY, aimZ)) {
                    resetAimingProperties(bulletProps);
                } else if ((bulletProps.子弹种类 == "榴弹" || bulletProps.子弹种类 == "小榴弹" || vertical)
                        && bulletProps.子弹速度 > 0
                        && isFinite(bulletProps.shootZ) && isFinite(aimZ)) {
                    // 两种榴弹的重力和纵向机枪补弹都会改变 Y，纵深需独立按本发主轴时间推进。
                    var ticks:Number = Math.max(Math.abs(aimX - bulletProps.shootX),
                        Math.abs(aimY - bulletProps.shootY)) / bulletProps.子弹速度;
                    bulletProps.__tacticalDepth = {frames:ticks, z:aimZ, originalZ:bulletProps.shootZ,
                        step:(aimZ - bulletProps.shootZ) / ticks, ground:false, automatic:true};
                    if (vertical && lock!=null && session.clipLowMuzzle && bulletProps.shootY>bulletProps.shootZ)
                        bulletProps.__tacticalDepth.scopeGun=true;
                    bulletProps.__tacticalProjection = true;
                    // #532 只承认当前自动投影和同层框。沿用实际弹种更窄的 Z 限制，不放宽 BQP。
                    if (vertical && lock!=null && lock.atMuzzle && bulletProps.shootY<=bulletProps.shootZ
                            && Math.abs(aimZ-bulletProps.shootZ)<12
                            && Math.abs(aimZ-bulletProps.shootZ)<bulletProps.Z轴攻击范围
                            && (bulletProps.子弹种类=="纵向机枪联弹-加强普通子弹"
                                || bulletProps.子弹种类=="纵向机枪联弹-次级穿刺子弹")) {
                        bulletProps.__tacticalDepth.muzzleCandidate=true;
                        bulletProps.__tacticalDepth.targetKey=owner.攻击目标;
                    }
                }
                if (_root._agentHarnessActive===true && lock!=null && muzzlePosition!=null) {
                    var prepared:Object=session.point;
                    var observation:Object={frame:_root.帧计时器.当前帧数, kind:bulletProps.子弹种类,
                        mx:bulletProps.shootX,my:bulletProps.shootY,mz:bulletProps.shootZ,
                        px:prepared.worldX,py:prepared.worldY,fx:aimX,fy:aimY,fz:aimZ,
                        inside:lock.atMuzzle===true, corrected:false, vx:bulletProps.速度X, vy:bulletProps.速度Y,
                        hits:0, used:0, damage:0};
                    session.pendingScopeShot=observation;
                    if (vertical && bulletProps.__tacticalDepth!=null) bulletProps.__tacticalDepth.scopeProbe=observation;
                }
            } else {
                // 目标已死亡，重置瞄准属性
                resetAimingProperties(bulletProps);
            }
        } else {
            // 非长枪或未开启自瞄，重置瞄准属性
            resetAimingProperties(bulletProps);
        }
    }
    
    /**
     * 保留现役主轴速度上限和 Y→Z 仿射映射。只修正同投影点的 0/0；
     * |dy|<1 仍冻结出生 Z，不在姿态试点中改全局运动/碰撞模型。
     */
    public static function projectAimPoint(props:Object, px:Number, py:Number, pz:Number):Boolean {
        var dx:Number = px - Number(props.shootX);
        var dy:Number = py - Number(props.shootY);
        var speed:Number = props.子弹速度;
        if ((dx - dx) != 0 || (dy - dy) != 0 || (speed - speed) != 0) return false;
        var ax:Number = dx < 0 ? -dx : dx;
        var ay:Number = dy < 0 ? -dy : dy;
        var dominant:Number = ax > ay ? ax : ay;
        if (!(dominant > 0.000001)) return false;
        // 沿用原有速度符号/主轴限幅顺序；负速自定义弹种不在本单重新解释。
        var vx:Number = dx >= 0 ? speed : -speed;
        var vy:Number = vx * dy / dx;
        if (vy > speed || vy < -speed) {
            vy = vy >= 0 ? speed : -speed;
            vx = vy * dx / dy;
        }
        if ((vx - vx) != 0 || (vy - vy) != 0) return false;
        props.速度X = vx;
        props.速度Y = vy;
        var dz:Number = pz - Number(props.shootZ);
        if ((dz - dz) == 0 && ay >= 1 && isFinite(props.shootZ) && isFinite(props.shootY)) {
            props.ZY比例 = dz / dy;
            props.Z偏移 = Number(props.shootZ) - props.ZY比例 * Number(props.shootY);
        } else {
            props.ZY比例 = 0;
            props.Z偏移 = isFinite(props.shootZ) ? Number(props.shootZ) : 0;
        }
        return true;
    }

    private static function clearTacticalProjection(props:Object):Void {
        resetAimingProperties(props);
        if (props.__tacticalDepth == null || !props.__tacticalDepth.automatic) delete props.fixedRotation;
        if (props.__tacticalDepth!=null) {
            props.shootZ=props.__tacticalDepth.originalZ;
            delete props.__tacticalDepth;
        }
    }

    /**
     * 重置瞄准属性
     * 
     * 当不需要自动瞄准时，将子弹的自动瞄准相关属性重置为undefined，
     * 使子弹按默认散射规则飞行。
     * 
     * @param bulletProps 子弹属性对象
     * 
     * @return Void
     */
    private static function resetAimingProperties(bulletProps:Object):Void {
        bulletProps.速度X = undefined;
        bulletProps.速度Y = undefined;
        bulletProps.ZY比例 = undefined;
        bulletProps.Z偏移 = undefined;
    }

    public static var position:Vector = new Vector(null);

    /**
     * 更新枪口位置
     * 
     * 该方法将枪口局部坐标转换为游戏世界坐标，并更新子弹发射属性。
     * 原先位于角色函数中，现移入核心类以提高代码内聚性。
     * 
     * @param owner 武器拥有者对象（玩家角色或NPC）
     * @param muzzlePosition 枪口位置的MovieClip对象
     * @param bulletProps 子弹属性对象
     * 
     * @return Void
     */
    public static function updateMuzzlePosition(owner, muzzlePosition:MovieClip, bulletProps:Object):Void {
        if (isNaN(muzzlePosition._x)) return;
        
        var myPoint:Vector = position;

        myPoint.x = muzzlePosition._x;
        myPoint.y = muzzlePosition._y

        muzzlePosition._parent.localToGlobal(myPoint); 
        _root.gameworld.globalToLocal(myPoint); 
        
        bulletProps.shootX = myPoint.x; 
        bulletProps.shootY = myPoint.y; 
        bulletProps.shootZ = owner.Z轴坐标;
    }
}
