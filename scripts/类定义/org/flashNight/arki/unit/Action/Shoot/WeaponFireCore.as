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
 * 3. 处理自动瞄准逻辑（仅长枪支持）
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
            ShootCore.finishCadence(owner,cadence,false); return false;
        }
        if (shot != null && !GunLifecycleBinding.isLive(shotBinding)) {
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
        if (receipt != null) {
            receipt.rounds = 0;
            _root.子弹区域shoot传递(bulletProps, receipt);
        } else _root.子弹区域shoot传递(bulletProps);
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
                ShootCore.finishCadence(owner, cadence, false);
                return false;
            }
            var cost:Number = receipt.perRound ? receipt.rounds : (receipt.roundCost || 1);
            for (var i:Number = 0; i < cost; i++) WeaponAmmoRuntime.consume(owner, weaponType, firedWeapon);
            if (GunLifecycleBinding.isLive(shotBinding)) shotBinding.commitShot(shotBinding.ref, shot);
        }
        ShootCore.finishCadence(owner,cadence,true);
        if (borrow != null) BorrowedLongGunShot.dispatched(owner, borrow);
        if(fixedActor)owner.cf6FixedShotDispatched(weaponType,bulletProps);

        return true;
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
    public static function applyAimingLogic(owner, weaponType:String, bulletProps:Object):Void {
        // 原生演出已固定枪管方向的战技仍走正常弹药/枪口提交，但不追踪自瞄目标。
        if (bulletProps.固定枪口方向 === true) {
            resetAimingProperties(bulletProps);
            return;
        }
        // 只有长枪且处于自瞄模式时才应用自动瞄准逻辑
        if (weaponType == "长枪" && owner.自瞄中) {
            var target = _root.gameworld[owner.攻击目标];

            // 2026-12-03 修复：显式判空。目标名失效/被覆盖时此前靠 undefined.hp>0 隐式降级，
            // 现显式走重置分支，语义一致且防御明确。
            if (target != null && target.hp > 0) {
                // 计算到目标的轨迹
                var distX:Number = target._x - bulletProps.shootX;
                // 瞄准点高度：身体中心 + 浮空抬升（2026-12-03 修复：此前不含浮空高度，
                // 与准星端 自瞄准星/手枪搓招瞄准角 的口径不一致，打浮空目标时子弹
                // 从准星上方掠过）。浮空抬升同样乘身高系数，与准星端一致。
                var defaultHeight:Number = UnitUtil.calculateCenterOffset(target);
                var airCoef:Number = (target.身高 != undefined && isFinite(Number(target.身高)) && Number(target.身高) > 0)
                    ? Number(target.身高) / 175 : 1;
                if (target.浮空高度) defaultHeight += Number(target.浮空高度) * airCoef;
                var distY:Number = target._y - defaultHeight - bulletProps.shootY;
                
                // 计算水平速度，保持子弹速度恒定
                var speedX:Number = distX >= 0 ? bulletProps.子弹速度 : -bulletProps.子弹速度;
                var speedY:Number = speedX * distY / distX;
                
                // 限制垂直速度，确保不超过子弹速度上限
                // 如果垂直速度超限，则重新计算水平速度
                if (speedY > bulletProps.子弹速度 || speedY < -bulletProps.子弹速度) {
                    speedY = speedY >= 0 ? bulletProps.子弹速度 : -bulletProps.子弹速度;
                    speedX = speedY * distX / distY;
                }
                
                // 设置子弹速度和Z轴比例参数
                bulletProps.速度X = speedX;
                bulletProps.速度Y = speedY;

                // 2026-12-04 吞子弹修复：Z 改为仿射映射（Z = _y × ZY比例 + Z偏移）。
                // 旧纯比例式 ZY比例 = 目标瞄准点Z/目标瞄准点Y 锚在目标端，而子弹出生在
                // 枪口（_y = shootY ≠ 0），出生帧 Z 跳到 shootY × 比例 ≠ shootZ ——
                // 深度向镜头侧过冲，扫进碰撞层障碍足迹就被 NormalBulletLifecycle 判
                // "撞墙"销毁（表现为锁定子弹偶尔像打到墙壁一样消失）。
                // 仿射锚定出生点：Z(shootY) = shootZ、Z(瞄准Y) = 目标Z，
                // 深度全程在 [shootZ, 目标Z] 间线性推进，收敛点不变、过冲消失。
                var aimY:Number = target._y - defaultHeight;
                var dz:Number = Number(target.Z轴坐标) - Number(bulletProps.shootZ);
                var dyAim:Number = aimY - Number(bulletProps.shootY);
                if (isFinite(dz) && isFinite(dyAim) && Math.abs(dyAim) >= 1
                        && isFinite(bulletProps.shootZ) && isFinite(bulletProps.shootY)) {
                    bulletProps.ZY比例 = dz / dyAim;
                    bulletProps.Z偏移 = Number(bulletProps.shootZ) - bulletProps.ZY比例 * Number(bulletProps.shootY);
                } else {
                    // 退化（Y 向几乎不前进 / shootZ 缺失）：Z 冻结在出生深度（等价无 Z 跟随），
                    // 避免比例爆炸把 Z 抛到碰撞层外或障碍里。
                    bulletProps.ZY比例 = 0;
                    bulletProps.Z偏移 = isFinite(bulletProps.shootZ) ? Number(bulletProps.shootZ) : 0;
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
