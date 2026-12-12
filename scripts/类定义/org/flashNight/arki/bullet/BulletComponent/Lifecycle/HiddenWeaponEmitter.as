import org.flashNight.arki.component.Damage.CritResolver;
import org.flashNight.arki.component.Buff.MetaBuff;
import org.flashNight.arki.component.Buff.PodBuff;
import org.flashNight.arki.component.Buff.BuffCalculationType;
import org.flashNight.arki.component.Buff.Component.TimeLimitComponent;

/**
 * 暗器统一发射器。
 *
 * 将原本分散在 4 份 *中转.xml 帧脚本中的硬编码暗器生成逻辑收敛到单一真源：
 * - 统一空手 + 0.3*内力 成长公式与 36px Z 轴范围；
 * - 修正左向发射时角度偏移双重翻转，并区分高抛/低抛及平/下/上漫天花雨散射；
 * - 修复经由中转弹造成的酒水暴击双倍叠加问题；
 * - 为寒铁镖提供命中非叠加减速（60 帧，0.72x 行走X速度）。
 */
class org.flashNight.arki.bullet.BulletComponent.Lifecycle.HiddenWeaponEmitter {

    public static var SLOW_BUFF_ID:String = "debuff_寒铁缓速";
    public static var SLOW_MULTIPLIER:Number = 0.72;
    public static var SLOW_DURATION_FRAMES:Number = 60;

    private static var _specs:Object = null;
    private static var _relayKindMap:Object = null;

    private function HiddenWeaponEmitter() {
    }

    /** 判定子弹名是否为暗器中转名，返回正式暗器种类（非中转返回 null）。 */
    public static function resolveRelayWeaponKind(bulletKind:String):String {
        if (_relayKindMap == null) {
            _relayKindMap = {};
            _relayKindMap["十字螺旋手里剑中转"] = "十字螺旋手里剑";
            _relayKindMap["鎏金雀翎中转"] = "鎏金雀翎";
            _relayKindMap["寒铁镖中转"] = "寒铁镖";
            _relayKindMap["翼炎钉针中转"] = "翼炎钉针";
        }
        var kind:String = _relayKindMap[bulletKind];
        return (kind != undefined) ? kind : null;
    }

    /** 懒初始化暗器配置表，规避 AS2 静态字段初始化时序风险。 */
    public static function getSpec(weaponKind:String):Object {
        if (_specs == null) {
            _specs = {};
            _specs["十字螺旋手里剑"] = {
                basePower: 400,
                scale: 4.5,
                split: 3,
                velocity: 42,
                impact: 25,
                flatDiff: 4,
                lowDiff: 2,
                upFanDiff: 12,
                zRange: 36,
                damageType: undefined,
                magicType: undefined,
                defaultCrit: 15,
                hitSlow: false
            };
            _specs["鎏金雀翎"] = {
                basePower: 1200,
                scale: 14,
                split: 1,
                velocity: 38,
                impact: 1,
                flatDiff: 1,
                lowDiff: 1,
                upFanDiff: 2,
                zRange: 36,
                damageType: "破击",
                magicType: "冲",
                defaultCrit: "满血暴击",
                hitSlow: false
            };
            _specs["寒铁镖"] = {
                basePower: 350,
                scale: 3.5,
                split: 3,
                velocity: 42,
                impact: 8,
                flatDiff: 3,
                lowDiff: 1.5,
                upFanDiff: 10,
                zRange: 36,
                damageType: "魔法",
                magicType: "冷",
                defaultCrit: 15,
                hitSlow: true
            };
            _specs["翼炎钉针"] = {
                basePower: 150,
                scale: 1.5,
                split: 3,
                velocity: 28,
                impact: 40,
                flatDiff: 3,
                lowDiff: 1.5,
                upFanDiff: 10,
                zRange: 36,
                damageType: "魔法",
                magicType: "热",
                defaultCrit: 15,
                hitSlow: false
            };
        }
        return _specs[weaponKind];
    }

    /** 对命中目标施加寒铁缓速（同 ID 替换续时，不叠加乘区）。 */
    public static function applyColdSlow(target:Object):Boolean {
        if (target == null || target.buffManager == null) {
            return false;
        }
        var slowBuff:MetaBuff = new MetaBuff(
            [new PodBuff("行走X速度", BuffCalculationType.MULT_NEGATIVE, SLOW_MULTIPLIER)],
            [new TimeLimitComponent(SLOW_DURATION_FRAMES)],
            0
        );
        if (typeof target.buffManager.addBuffImmediate == "function") {
            target.buffManager.addBuffImmediate(slowBuff, SLOW_BUFF_ID);
        } else {
            target.buffManager.addBuff(slowBuff, SLOW_BUFF_ID);
        }
        return true;
    }

    /** 构造正式暗器子弹属性包（支持手雷属性直传与遗留中转 MC，供 intercept/emit 与单测调用）。 */
    public static function buildBulletProps(source:Object, weaponKind:String):Object {
        var spec:Object = getSpec(weaponKind);
        if (spec == null) {
            return null;
        }

        var shooterName:String;
        if (source != null && source.发射者名 != undefined) {
            shooterName = String(source.发射者名);
        } else if (source != null && source.发射者 != undefined) {
            shooterName = String(source.发射者);
        } else {
            shooterName = String(_root.控制目标);
        }
        var shooter:Object = (_root.gameworld != null) ? _root.gameworld[shooterName] : null;

        var isFriendly:Boolean;
        if (source != null && source.子弹敌我属性值 != undefined) {
            isFriendly = Boolean(source.子弹敌我属性值);
        } else if (source != null && source.子弹敌我属性 != undefined) {
            isFriendly = Boolean(source.子弹敌我属性);
        } else {
            isFriendly = (shooter != null ? (shooter.是否为敌人 !== true) : true);
        }

        var grenadeData:Object = resolveGrenadeData(source, shooter, weaponKind);

        var unarmed:Number = (source != null && source.力量投射 != undefined && isFinite(Number(source.力量投射)))
            ? Number(source.力量投射)
            : ((shooter != null && isFinite(Number(shooter.空手攻击力))) ? Number(shooter.空手攻击力) : 0);
        if (!(unarmed > 0)) unarmed = 0;

        var force:Number = (shooter != null && isFinite(Number(shooter.内力))) ? Number(shooter.内力) : 0;
        if (!(force > 0)) force = 0;

        var powerBase:Number = unarmed + 0.3 * force;

        var basePower:Number = (grenadeData != null && isFinite(Number(grenadeData.power)) && Number(grenadeData.power) > 0)
            ? Number(grenadeData.power) : spec.basePower;
        var split:Number = (grenadeData != null && isFinite(Number(grenadeData.split)) && Number(grenadeData.split) >= 1)
            ? Math.floor(Number(grenadeData.split)) : spec.split;
        var velocity:Number = (grenadeData != null && isFinite(Number(grenadeData.velocity)) && Number(grenadeData.velocity) > 0)
            ? Number(grenadeData.velocity) : spec.velocity;
        var impact:Number = (grenadeData != null && isFinite(Number(grenadeData.impact)) && Number(grenadeData.impact) > 0)
            ? Number(grenadeData.impact) : spec.impact;
        var zRange:Number = (grenadeData != null && isFinite(Number(grenadeData.bulletsize)) && Number(grenadeData.bulletsize) > 0)
            ? Number(grenadeData.bulletsize) : spec.zRange;

        var damageType:String = (grenadeData != null && grenadeData.damagetype)
            ? String(grenadeData.damagetype) : spec.damageType;
        var magicType:String = (grenadeData != null && grenadeData.damagetype)
            ? (grenadeData.magictype ? String(grenadeData.magictype) : undefined)
            : spec.magicType;

        // 严禁读取 source.角度偏移：左朝向射手的属性包可能已由或将被 ShootingAngleCalculator 取反。
        var throwMode:String = (source != null && source.暗器抛掷模式 == "低抛") ? "低抛" : "高抛";
        var throwDir:String = (source != null && typeof source.暗器方向 == "string") ? String(source.暗器方向) : "平";
        var angleOffset:Number = (throwDir == "上") ? ((throwMode == "低抛") ? -12 : -22) : 0;

        var diffusion:Number;
        if (throwDir == "上") {
            diffusion = spec.upFanDiff;
        } else if (throwMode == "低抛") {
            diffusion = spec.lowDiff;
        } else {
            diffusion = (grenadeData != null && isFinite(Number(grenadeData.diffusion)) && Number(grenadeData.diffusion) > 0)
                ? Number(grenadeData.diffusion) : spec.flatDiff;
        }

        // 严禁拷贝 source.暴击：改读未合成过酒水暴击率的底层基础配置。
        var baseCrit:Function = resolveBaseCrit(source, shooter, grenadeData, weaponKind, spec);

        var props:Object = null;
        if (source != null && typeof source == "movieclip" && typeof _root.子弹属性初始化 == "function") {
            props = _root.子弹属性初始化(source, weaponKind, shooter);
        }
        if (props == null) {
            props = {
                最小霰弹值: 1,
                不硬直: false,
                水平击退反向: false,
                角度偏移: 0
            };
        }

        props.声音 = "";
        props.发射效果 = "";
        props.击中地图效果 = "";
        props.击中后子弹的效果 = "";
        props.子弹种类 = weaponKind;
        props.霰弹值 = split;
        props.子弹散射度 = diffusion;
        props.子弹速度 = velocity;
        props.Z轴攻击范围 = zRange;
        props.击倒率 = impact;
        props.子弹敌我属性 = isFriendly;
        props.子弹威力 = Math.round(basePower + spec.scale * powerBase);
        props.角度偏移 = angleOffset;
        props.暴击 = baseCrit;

        if (source != null && isFinite(Number(source.shootX))) {
            props.shootX = Number(source.shootX);
        } else if (source != null && isFinite(Number(source._x))) {
            props.shootX = Number(source._x);
        } else {
            props.shootX = 0;
        }

        if (source != null && isFinite(Number(source.shootY))) {
            props.shootY = Number(source.shootY);
        } else if (source != null && isFinite(Number(source._y))) {
            props.shootY = Number(source._y);
        } else {
            props.shootY = 0;
        }

        if (source != null && isFinite(Number(source.shootZ))) {
            props.shootZ = Number(source.shootZ);
        } else if (source != null && isFinite(Number(source.Z轴坐标))) {
            props.shootZ = Number(source.Z轴坐标);
        } else if (shooter != null && isFinite(Number(shooter.Z轴坐标))) {
            props.shootZ = Number(shooter.Z轴坐标);
        } else {
            props.shootZ = 0;
        }
        props.发射者 = shooterName;

        if (source != null) {
            var srcPoison:Number = Number(source.毒);
            if (isFinite(srcPoison) && srcPoison > 0) {
                props.毒 = srcPoison;
            }
            var srcVamp:Number = Number(source.吸血);
            if (isFinite(srcVamp) && srcVamp > 0) {
                props.吸血 = srcVamp;
            }
            var srcCrumble:Number = Number(source.血量上限击溃);
            if (isFinite(srcCrumble) && srcCrumble > 0) {
                props.血量上限击溃 = srcCrumble;
            }
        }

        if (damageType != undefined && damageType != "") {
            props.伤害类型 = damageType;
            if (magicType != undefined && magicType != "") {
                props.魔法伤害属性 = magicType;
            }
        }

        if (spec.hitSlow === true) {
            props.击中时触发函数 = function():Void {
                HiddenWeaponEmitter.applyColdSlow(this.hitTarget);
            };
        }

        return props;
    }

    /** 发射正式暗器子弹。 */
    public static function emit(relayClip:Object, weaponKind:String) {
        var props:Object = buildBulletProps(relayClip, weaponKind);
        if (props == null) {
            return null;
        }
        return _root.子弹区域shoot传递(props);
    }

    private static function isMatchingGrenadeData(cand:Object, weaponKind:String):Boolean {
        if (cand == null) return false;
        return cand.bullet == (weaponKind + "中转") || cand.bullet == weaponKind;
    }

    private static function resolveGrenadeData(relayClip:Object, shooter:Object, weaponKind:String):Object {
        if (relayClip != null && isMatchingGrenadeData(relayClip.暗器属性快照, weaponKind)) {
            return relayClip.暗器属性快照;
        }
        if (shooter != null && isMatchingGrenadeData(shooter.手雷属性, weaponKind)) {
            return shooter.手雷属性;
        }
        return null;
    }

    private static function resolveBaseCrit(relayClip:Object, shooter:Object, grenadeData:Object, weaponKind:String, spec:Object):Function {
        if (relayClip != null && relayClip.暗器基础暴击 != undefined) {
            return CritResolver.fromConfig(relayClip.暗器基础暴击);
        }
        if (shooter != null && shooter.手雷暴击 != undefined && isMatchingGrenadeData(shooter.手雷属性, weaponKind)) {
            return CritResolver.fromConfig(shooter.手雷暴击);
        }
        if (grenadeData != null && grenadeData.criticalhit != undefined) {
            return CritResolver.fromConfig(grenadeData.criticalhit);
        }
        return CritResolver.fromConfig(spec.defaultCrit);
    }
}
