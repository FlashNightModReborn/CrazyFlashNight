import org.flashNight.arki.component.Buff.*;
import org.flashNight.arki.component.Buff.Component.*;
import org.flashNight.arki.component.Shield.IShield;
import org.flashNight.naki.DataStructures.Dictionary;

/**
 * 护盾破击命中控制器（声明式 hitBehavior.type == "shieldBreaker"）。
 *
 * 契约：
 * 1. 真实命中存活且持有非空护盾的目标时，无视护盾强度门槛直接消耗护盾容量；
 * 2. 溢出削盾量不转化为对目标 HP 或损伤值的额外伤害；对无盾或空盾目标无效；
 * 3. 按 (stackGroup, shooter) 挂载内置冷却（cooldownFrames 帧），且不按联弹段数放大触发或数值。
 */
class org.flashNight.arki.component.Buff.Effect.ShieldBreakerEffect extends MetaBuff {
    private static var ID_PREFIX:String = "破盾冷却_";
    private static var DEFAULT_STACK_GROUP:String = "shieldBreaker";

    private var _timer:TimeLimitComponent;

    public function ShieldBreakerEffect(cooldownFrames:Number) {
        super([], [], 0);
        this._timer = new TimeLimitComponent(cooldownFrames);
        this.addComponent(this._timer);
    }

    public static function getStackGroupFor(config:Object):String {
        var value:Object = config ? config.stackGroup : null;
        var group:String = value != null ? String(value) : "";
        return group.length > 0 ? group : DEFAULT_STACK_GROUP;
    }

    public static function getBuffIdFor(config:Object, shooter:Object):String {
        var shooterKey:String = (shooter != null) ? String(Dictionary.getStaticUID(shooter)) : "anon";
        return ID_PREFIX + getStackGroupFor(config) + "_" + shooterKey;
    }

    public static function applyToTarget(target:Object, shooter:Object,
                                         config:Object, bullet:Object,
                                         damageResult:Object):Boolean {
        if (!target || !(target.hp > 0) || target._killed === true || !config || !bullet) {
            return false;
        }

        var shield:IShield = target.shield;
        if (shield == null) {
            return false;
        }
        var shieldEmpty:Boolean = (typeof shield.isEmpty == "function")
            ? (shield.isEmpty() === true)
            : (typeof shield.getCapacity == "function" && !(Number(shield.getCapacity()) > 0));
        if (shieldEmpty) {
            return false;
        }
        var curCap:Number = Number(shield.getCapacity());
        if (!(curCap > 0) || !isFinite(curCap)) {
            return false;
        }

        var cooldownFrames:Number = Math.floor(Number(config.cooldownFrames));
        if (!(cooldownFrames >= 1) || !isFinite(cooldownFrames)) {
            return false;
        }

        var manager:Object = target.buffManager;
        var buffId:String = getBuffIdFor(config, shooter);
        if (manager != null) {
            var existing:Object = manager.getBuffById(buffId);
            if (existing != null && typeof existing.isCooling == "function" && existing.isCooling() === true) {
                return false;
            }
        }

        var flatDrain:Number = Number(config.flatDrain);
        if (!(flatDrain >= 0) || !isFinite(flatDrain)) flatDrain = 0;

        var powerRatio:Number = Number(config.powerRatio);
        if (!(powerRatio >= 0) || !isFinite(powerRatio)) powerRatio = 0;

        var maxCapRatio:Number = Number(config.maxCapRatio);
        if (!(maxCapRatio >= 0) || !isFinite(maxCapRatio)) maxCapRatio = 0;

        var maxCapRatioCap:Number = Number(config.maxCapRatioCap);
        if (!(maxCapRatioCap >= 0) || !isFinite(maxCapRatioCap)) maxCapRatioCap = 0;

        var bulletPower:Number = Number(bullet.子弹威力);
        if (!(bulletPower >= 0) || !isFinite(bulletPower)) bulletPower = 0;

        var maxCap:Number = curCap;
        if (typeof shield.getMaxCapacity == "function") {
            var reportedMax:Number = Number(shield.getMaxCapacity());
            if (reportedMax > 0 && isFinite(reportedMax)) {
                maxCap = reportedMax;
            }
        }

        var rawDrain:Number = flatDrain
            + Math.floor(bulletPower * powerRatio)
            + Math.floor(maxCap * maxCapRatio);

        if (maxCapRatioCap > 0) {
            var capLimit:Number = Math.floor(maxCap * maxCapRatioCap);
            if (capLimit < flatDrain) capLimit = flatDrain;
            if (rawDrain > capLimit) rawDrain = capLimit;
        }

        var drain:Number = Math.floor(rawDrain);
        if (!(drain > 0) || !isFinite(drain)) {
            return false;
        }

        if (manager != null && typeof manager.addBuffImmediate == "function") {
            var icdBuff:ShieldBreakerEffect = new ShieldBreakerEffect(cooldownFrames);
            if (manager.addBuffImmediate(icdBuff, buffId) == null) {
                icdBuff.destroy();
                return false;
            }
        }

        var consumed:Number = Number(shield.consumeCapacity(drain));
        if (isFinite(consumed) && consumed > 0) {
            if (damageResult != null) {
                var hadShieldFlag:Boolean = (damageResult._efFlags & 256) != 0;
                damageResult._efFlags |= 256; // EF_SHIELD
                var scatter:Number = Number(damageResult.actualScatterUsed);
                if (!(scatter > 0) || !isFinite(scatter)) scatter = 1;
                var prevAbsorb:Number = hadShieldFlag ? Number(damageResult._efShieldAbsorb) : 0;
                if (!(prevAbsorb >= 0) || !isFinite(prevAbsorb)) prevAbsorb = 0;
                damageResult._efShieldAbsorb = prevAbsorb + Math.floor(consumed / scatter);
            }
            return true;
        }
        return false;
    }

    public function isCooling():Boolean {
        return !this.isDestroyed() && this._timer != null && this._timer.getRemaining() > 0;
    }

    public function destroy():Void {
        this._timer = null;
        super.destroy();
    }
}
