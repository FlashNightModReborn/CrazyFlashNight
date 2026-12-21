class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4PierceDetonate {
    private static var DEVASTATOR_BULLET:String = "毁灭者穿刺榴弹";
    /** A-24 武器 XML 的基础威力（不含升级、装备与伤害加成）；精英阈值 = 2800 × 3.25 = 9100。 */
    private static var DEVASTATOR_BASE_POWER:Number = 2800;
    private static var ELITE_POWER_MULTIPLIER:Number = 3.25;
    private static var NORMAL_BASE_HP_LIMIT:Number = 21000;
    private static var PIERCE_POWER_MULTIPLIER:Number = 1.5;
    private static var MAX_PIERCE:Number = 6;
    private static var SBC_BULLET:String = "SBC穿刺铀制炮弹";
    /** SBC 大炮武器 XML 的基础威力（不含蓄力倍率、升级与装备加成）。 */
    private static var SBC_BASE_POWER:Number = 13500;
    private static var SBC_PIERCE_POWER_MULTIPLIER:Number = 1.2;
    /** 三档蓄力下精英/普通生命值阈值倍率；普通巨体一档为无条件不可穿透。 */
    private static var SBC_ELITE_LIMIT_MULT:Array = [0, 1.0, 1.5, 3.0];
    private static var SBC_NORMAL_LIMIT_MULT:Array = [0, 1.8, 3.0, 6.0];
    private static var SBC_GIANT_LIMIT_MULT:Array = [0, 0, 1.5, 3.0];
    /** 挑战人形 Boss：BPK 三人、Blue、Andy 不可穿透。 */
    private static var CHALLENGE_HUMAN_BOSSES:Array = ["Pig", "Boy", "King", "Blue", "Andy"];

    private static var _preHitCallback:Function;
    private static var _hitCallback:Function;
    private static var _mapCallback:Function;
    private static var _flightFrame:Function;

    private static function getPreHitCallback():Function {
        if (_preHitCallback == null) {
            _preHitCallback = function(target:Object):Object {
                return Sam4PierceDetonate.beforeHit(this, target);
            };
        }
        return _preHitCallback;
    }

    private static function getHitCallback():Function {
        if (_hitCallback == null) {
            _hitCallback = function():Boolean {
                return Sam4PierceDetonate.handleHit(this);
            };
        }
        return _hitCallback;
    }

    private static function getMapCallback():Function {
        if (_mapCallback == null) {
            _mapCallback = function():Boolean {
                return Sam4PierceDetonate.handleMapHit(this);
            };
        }
        return _mapCallback;
    }

    private static function getFlightFrame():Function {
        if (_flightFrame == null) {
            _flightFrame = function():Boolean {
                if (_root.暂停 || _root.gameworld.__stageIntroExecutionHeld === true
                        || this._samDetonated === true || Sam4PierceDetonate.advanceTimeout(this)) return false;
                return this.__sam4Precheck();
            };
        }
        return _flightFrame;
    }

    /** Call on a single shot's props before BulletFactory prepares or attaches the projectile. */
    public static function attachToProps(prop:Object, pierceLimit:Number, timeoutMs:Number, chargeStage:Number):Void {
        var isDevastator:Boolean = prop.子弹种类 == DEVASTATOR_BULLET;
        var limit:Number = pierceLimit > 0 && isFinite(pierceLimit) ? Math.floor(pierceLimit) : 0;
        if (isDevastator && limit > MAX_PIERCE) limit = MAX_PIERCE;
        prop.sam4PierceLimit = limit;
        prop.pierceLimit = prop.sam4PierceLimit;
        prop.sam4TimeoutMs = timeoutMs > 0 && isFinite(timeoutMs) ? timeoutMs : 0;
        prop.samChargeStage = chargeStage >= 1 && isFinite(chargeStage) ? Math.min(3, Math.floor(chargeStage)) : 1;
        prop.击中时触发函数 = getHitCallback();
        prop.击中地图时触发函数 = getMapCallback();
        if (isDevastator || prop.子弹种类 == SBC_BULLET) {
            var basePower:Number = Number(prop.子弹威力);
            if (isDevastator) {
                prop.sam4BasePower = basePower > 0 && isFinite(basePower) ? basePower : DEVASTATOR_BASE_POWER;
            } else {
                prop.__sam4SbcBasePower = basePower > 0 && isFinite(basePower) ? basePower : SBC_BASE_POWER;
            }
            prop.命中前伤害参数函数 = getPreHitCallback();
        }
    }

    /** Factory seam after attachMovie and bindLifecycle. XML may have supplied its own pierceLimit. */
    public static function bindFlight(bullet:Object):Void {
        if (bullet.__sam4PierceFlight === true) return;
        bullet.__sam4PierceFlight = true;
        bullet.pierceLimit = bullet.sam4PierceLimit;
        bullet.__sam4HitsRemaining = bullet.sam4PierceLimit;
        if (bullet.子弹种类 == SBC_BULLET) {
            // 以蓄力档位结算后的最终弹体威力为基准（含蓄力倍率、升级/加成，不含穿透 1.2× 补足）。
            var sbcStage:Number = Number(bullet.samChargeStage);
            if (!isFinite(sbcStage) || sbcStage < 1 || sbcStage > 3) sbcStage = 1;
            var sbcPower:Number = Number(bullet.子弹威力);
            if (!(sbcPower > 0) || !isFinite(sbcPower)) sbcPower = SBC_BASE_POWER * sbcStage;
            bullet.__sam4BasePower = sbcPower;
            if (typeof bullet.命中前伤害参数函数 != "function") bullet.命中前伤害参数函数 = getPreHitCallback();
            org.flashNight.arki.bullet.BulletComponent.Lifecycle.Sam4SbcProjectile.bind(bullet);
            return;
        }
        if (bullet.子弹种类 == DEVASTATOR_BULLET) {
            // 以工厂生成的最终弹体威力为本次射击基准（含命中前投影的升级/加成，不含本类 1.5× 补足）。
            var basePower:Number = Number(bullet.子弹威力);
            bullet.__sam4BasePower = basePower > 0 && isFinite(basePower) ? basePower : DEVASTATOR_BASE_POWER;
            if (typeof bullet.命中前伤害参数函数 != "function") bullet.命中前伤害参数函数 = getPreHitCallback();
            if (typeof bullet.击中时触发函数 != "function") bullet.击中时触发函数 = getHitCallback();
        }
        if (!(bullet.sam4TimeoutMs > 0)) return;

        #include "../macros/STATE_LONG_RANGE.as"
        bullet.stateFlags |= STATE_LONG_RANGE;
        var fps:Number = _root.帧计时器.帧率;
        if (!(fps > 0) || !isFinite(fps)) fps = 30;
        bullet.__sam4FramesLeft = Math.ceil(bullet.sam4TimeoutMs * (fps / 1000));
        bullet.__sam4Precheck = bullet.onEnterFrame;
        bullet.onEnterFrame = getFlightFrame();
    }

    public static function advanceTimeout(bullet:Object):Boolean {
        if (_root.暂停 || bullet._samDetonated === true || !(bullet.__sam4FramesLeft > 0)) return false;
        bullet.__sam4FramesLeft--;
        return bullet.__sam4FramesLeft == 0 && triggerVanish(bullet);
    }

    /** 挑战人形 Boss（主角-男模板的 BPK 三人、Blue、Andy）识别。 */
    private static function isChallengeHumanBoss(target:Object):Boolean {
        if (target.兵种 != "主角-男") return false;
        var name:String = target.名字 == undefined ? "" : String(target.名字);
        for (var i:Number = 0; i < CHALLENGE_HUMAN_BOSSES.length; i++) {
            if (CHALLENGE_HUMAN_BOSSES[i] == name) return true;
        }
        return false;
    }

    /**
     * SBC 大炮分档穿透判定（不含剩余次数）：
     * 首领、挑战人形 Boss、武装JK、狙击女仆、医疗女仆不可穿透；
     * 角斗场佣兵一律可穿透（1× 伤害）；
     * 精英基础生命值 > 13500×档位倍率（1/1.5/3）不可穿透；
     * 普通巨体：一档无条件不可穿透，二/三档生命值 > 13500×(1.5/3) 不可穿透；
     * 普通非巨体：基础生命值 > 13500×(1.8/3/6) 不可穿透。
     */
    public static function canSbcPierceTarget(target:Object, stage:Number):Boolean {
        if (target == null) return false;
        if (target.__mercArenaOpponent === true) return true;
        if (isChallengeHumanBoss(target)) return false;
        var kind:String = target.兵种;
        if (kind == "敌人-武装JK" || kind == "敌人-狙击女仆" || kind == "敌人-医疗女仆") return false;

        var resist:Object = target.魔法抗性;
        var elite:Number = 0;
        if (resist != null) {
            if (!isNaN(resist.首领)) return false;
            if (!isNaN(resist.精英)) elite = 1;
        }

        var s:Number = Math.floor(Number(stage));
        if (!isFinite(s) || s < 1) s = 1;
        if (s > 3) s = 3;

        var baseHp:Number = Number(target.hp_min);
        if (!isFinite(baseHp)) baseHp = Number(target.hp满血值);
        if (!isFinite(baseHp)) baseHp = 0;

        if (elite == 1) {
            return !(baseHp > SBC_BASE_POWER * SBC_ELITE_LIMIT_MULT[s]);
        }

        var giant:Number = resist != null ? Number(resist.巨体) : NaN;
        if (giant > 0) {
            var giantMult:Number = SBC_GIANT_LIMIT_MULT[s];
            if (!(giantMult > 0)) return false;
            return !(baseHp > SBC_BASE_POWER * giantMult);
        }
        return !(baseHp > SBC_BASE_POWER * SBC_NORMAL_LIMIT_MULT[s]);
    }

    /**
     * A-24 穿透判定（不含剩余次数）：
     * 角斗场佣兵一律可穿透（1× 伤害）；挑战人形 Boss（BPK 三人、Blue、Andy）不可穿透；
     * 特殊 boss 武装JK/狙击女仆/医疗女仆、首领、普通巨体、普通基础生命值 ≥21000、
     * 精英基础生命值 > 2800×3.25 时不可穿透；其余可穿透。
     */
    public static function canPierceTarget(target:Object):Boolean {
        if (target == null) return false;
        // 角斗场佣兵优先：全部可穿透（命中前投影会将其伤害倍率压回 1×）。
        if (target.__mercArenaOpponent === true) return true;
        if (isChallengeHumanBoss(target)) return false;
        var kind:String = target.兵种;
        if (kind == "敌人-武装JK" || kind == "敌人-狙击女仆" || kind == "敌人-医疗女仆") return false;

        var resist:Object = target.魔法抗性;
        var elite:Number = 0;
        if (resist != null) {
            if (!isNaN(resist.首领)) elite = 2;
            else if (!isNaN(resist.精英)) elite = 1;
        }
        if (elite == 2) return false;

        var baseHp:Number = Number(target.hp_min);
        if (!isFinite(baseHp)) baseHp = Number(target.hp满血值);
        if (!isFinite(baseHp)) baseHp = 0;

        if (elite == 1) {
            // 精英：基础生命值大于毁灭者基础威力 3.25 倍时无法穿透（等于时仍可穿透）。
            return !(baseHp > DEVASTATOR_BASE_POWER * ELITE_POWER_MULTIPLIER);
        }

        var giant:Number = resist != null ? Number(resist.巨体) : NaN;
        if (giant > 0) return false;
        // 普通：非巨体但基础生命值 21000 以上无法穿透。
        return baseHp < NORMAL_BASE_HP_LIMIT;
    }

    /**
     * 命中前按目标是否可穿透投影本次直击威力：
     * A-24 可穿透 1.5×；SBC 可穿透 1.2×；角斗场佣兵与不可穿透目标维持 1×。
     */
    private static function beforeHit(bullet:Object, target:Object):Object {
        var isSbc:Boolean = bullet.子弹种类 == SBC_BULLET;
        var basePower:Number = Number(bullet.__sam4BasePower);
        if (!(basePower > 0) || !isFinite(basePower)) basePower = isSbc ? Number(bullet.__sam4SbcBasePower) : DEVASTATOR_BASE_POWER;
        if (!(basePower > 0) || !isFinite(basePower)) basePower = isSbc ? SBC_BASE_POWER : DEVASTATOR_BASE_POWER;
        var arenaMerc:Boolean = target != null && target.__mercArenaOpponent === true;
        var pierceable:Boolean = isSbc ? canSbcPierceTarget(target, bullet.samChargeStage) : canPierceTarget(target);
        var multiplier:Number = isSbc ? SBC_PIERCE_POWER_MULTIPLIER : PIERCE_POWER_MULTIPLIER;
        var power:Number = (pierceable && !arenaMerc) ? basePower * multiplier : basePower;
        return {子弹威力: power};
    }

    public static function handleHit(bullet:Object):Boolean {
        if (bullet._samDetonated === true) return false;
        // The queue also increments hitCount on MISS/NULL. Only actual hits reach this callback.
        // 旧“击杀后继续穿透、未击杀引爆”规则已移除：是否继续只由目标能否穿透与剩余次数决定。
        if (bullet.hitTarget == null || !canPierceTarget(bullet.hitTarget)) return triggerVanish(bullet);
        if (bullet.__sam4HitsRemaining > 0) {
            bullet.__sam4HitsRemaining--;
            if (bullet.__sam4HitsRemaining == 0) return triggerVanish(bullet);
        }
        return false;
    }

    public static function handleMapHit(bullet:Object):Boolean {
        return triggerVanish(bullet);
    }

    /** Claim the transition before jumping. The XFL's 消失 frame owns the blast and removal. */
    public static function triggerVanish(bullet:Object):Boolean {
        if (bullet == null || bullet._samDetonated === true || typeof bullet.gotoAndPlay != "function") return false;
        bullet._samDetonated = true;
        if (bullet.子弹种类 == DEVASTATOR_BULLET || bullet.子弹种类 == SBC_BULLET) {
            // 消失帧按当前子弹威力生成爆炸/引爆；引爆时恢复本次档位基础威力，避免把 1.5×/1.2× 投影带入爆炸。
            var basePower:Number = Number(bullet.__sam4BasePower);
            if (basePower > 0 && isFinite(basePower)) bullet.子弹威力 = basePower;
        }
        bullet.击中时触发函数 = false;
        bullet.命中前伤害参数函数 = false;
        bullet.击中地图时触发函数 = false;
        delete bullet.onEnterFrame;
        delete bullet.__sam4Precheck;
        bullet.gotoAndPlay("消失");
        return true;
    }

    public static function initDevastator(ref:Object, param:Object):Void {
        var unit:MovieClip = ref.自机;
        ref.devastatorSlot = ref.装备类型 || "长枪";
        ref.item = unit[ref.devastatorSlot];
        var requestedLimit:Number = param.pierceLimit !== undefined ? Number(param.pierceLimit) : MAX_PIERCE;
        if (!isFinite(requestedLimit) || requestedLimit <= 0) requestedLimit = MAX_PIERCE;
        requestedLimit = Math.floor(requestedLimit);
        ref.pierceLimit = requestedLimit > MAX_PIERCE ? MAX_PIERCE : requestedLimit;
        ref.kickUntil = 0;
        if (ref.devastatorSlot != "长枪") {
            org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.configureShot(ref, prepareDualDevastator, commitDualDevastator);
            return;
        }
        if (unit.__sam4A24 != null) disposeDevastator(unit.__sam4A24);
        ref.originalFire = unit.长枪射击;
        ref.fire = createDevastatorFire(ref);
        unit.__sam4A24 = ref;
        unit.长枪射击 = ref.fire;
        ref.生命周期函数列表.push({动作:disposeDevastator, 额外参数:ref});
    }

    private static function prepareDualDevastator(ref:Object, muzzle:MovieClip, props:Object):Object {
        if (props.子弹种类 != DEVASTATOR_BULLET) return null;
        var shot:Object = _root.对象浅拷贝(props);
        attachToProps(shot, ref.pierceLimit, 0, 1);
        return {props:shot};
    }

    private static function commitDualDevastator(ref:Object, shot:Object):Void {
        ref.kickUntil = _root.帧计时器.当前帧数 + 2;
        tickDevastator(ref);
    }

    private static function createDevastatorFire(ref:Object):Function {
        return function(muzzle:MovieClip, props:Object):Boolean {
            var unit:MovieClip = ref.自机;
            if (!Sam4PierceDetonate.ownsDevastator(ref) || unit.攻击模式 != "长枪"
                    || props.子弹种类 != Sam4PierceDetonate.DEVASTATOR_BULLET) return ref.originalFire.call(this, muzzle, props);
            var shot:Object = _root.对象浅拷贝(props);
            Sam4PierceDetonate.attachToProps(shot, ref.pierceLimit, 0, 1);
            var fired:Boolean = ref.originalFire.call(this, muzzle, shot);
            if (fired && Sam4PierceDetonate.ownsDevastator(ref)) {
                ref.kickUntil = _root.帧计时器.当前帧数 + 2;
                Sam4PierceDetonate.tickDevastator(ref);
            }
            return fired;
        };
    }

    private static function ownsDevastator(ref:Object):Boolean {
        var unit:MovieClip = ref.自机;
        if (ref.devastatorSlot != "长枪") return org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding.isLive(ref.gunBinding);
        return unit.__sam4A24 === ref && unit.长枪 === ref.item && unit.version === ref.版本号;
    }

    public static function tickDevastator(ref:Object):Void {
        if (!ownsDevastator(ref)) {
            disposeDevastator(ref);
            return;
        }
        var unit:MovieClip = ref.自机;
        if (_root.暂停 || !(unit.hp > 0) || !org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.EquipmentFireIntent.isHeld(unit, ref.devastatorSlot)) ref.kickUntil = 0;
        poseDevastator(ref, _root.帧计时器.当前帧数 < ref.kickUntil ? 2 : 1);
    }

    private static function poseDevastator(ref:Object, frame:Number):Void {
        var animation:MovieClip = ref.自机[ref.devastatorSlot + "_引用"].动画;
        if (animation && animation._currentframe != frame) animation.gotoAndStop(frame);
    }

    public static function disposeDevastator(ref:Object):Void {
        var unit:MovieClip = ref.自机;
        ref.kickUntil = 0;
        if (unit.__sam4A24 !== ref) return;
        if (unit.长枪射击 === ref.fire) unit.长枪射击 = ref.originalFire;
        if (unit.长枪 === ref.item) poseDevastator(ref, 1);
        delete unit.__sam4A24;
    }
}
