import org.flashNight.arki.component.Buff.*;
import org.flashNight.arki.component.Buff.Component.TimeLimitComponent;
import org.flashNight.arki.unit.Action.Skill.ComboEligibility;
import org.flashNight.arki.unit.Action.Skill.ComboExecution;

/**
 * #396 D1/D2：每个实例持有最长无重复后缀（最多五招），所有合法计层出招续 600 游戏帧。
 * 常态每层 +2% 刀属性.power；D4 引爆在同一实例上改为每层 +4%，不与常态相叠。
 * 引爆存活由 ComboExecution 的真实执行身份负责，旧倒计时暂停且不投影为爆发时长。
 */
class org.flashNight.arki.unit.Action.Skill.BladeCombo extends MetaBuff {
    private static var ID:String = "skill.weapon.bladeCombo";
    private static var RATE:Number = 0.02;
    private static var DETONATE_RATE:Number = 0.04;
    private static var MAX_STACKS:Number = 20;
    private static var DURATION:Number = 600;
    private static var DAMAGE_REDUCTION_BUFF_ID:String = "skill.weapon.bladeCombo.damageReduction";
    private static var DAMAGE_REDUCTION_RATE:Number = 0.9;
    private static var DAMAGE_REDUCTION_EXT_FRAMES:Number = 60;
    /** 额外剑气飞行速度：对齐疾影剑气（75~80）。 */
    private static var SWORD_QI_SPEED:Number = 80;
    /** 剑气释放额外剑气的上下扩散步长（度）：负值为前上方，正值为前下方。 */
    private static var SWORD_QI_SPREAD_STEP:Number = 15;

    public var count:Number;
    private var first:String;
    private var second:String;
    private var third:String;
    private var fourth:String;
    private var streak:Number;
    private var detonated:Boolean;
    private var consumed:Boolean;
    private var comboTimer:TimeLimitComponent;
    private var injectedPodId:String;

    public function BladeCombo(stacks:Number, perStackRate:Number, isDetonate:Boolean) {
        super([new PodBuff("刀属性.power", BuffCalculationType.MULTIPLY,
                          1 + stacks * (isDetonate ? DETONATE_RATE : RATE))],
              [new TimeLimitComponent(DURATION)], 0);
        count = stacks;
        streak = 0;
        detonated = isDetonate === true;
        consumed = false;
        comboTimer = super.getPrimaryTimer();
        if (detonated) comboTimer.pause();
        refreshHud();
    }

    /** 爆发没有固定 600/700 帧上限；HUD 不得把暂停的常态倒计时冒充技能时长。 */
    public function getPrimaryTimer():TimeLimitComponent {
        return detonated ? null : super.getPrimaryTimer();
    }

    public function isDetonated():Boolean { return detonated; }

    private function refreshHud():Void {
        if (detonated) {
            hudInfo = {name:"冷兵器连携·引爆", polarity:"benefit", stacks:count, icon:"buff_combo_blade_detonate",
                description:"本次技能刀威力 +" + (count * 4) + "%（" + count + " 层，每层 4%，替代常态加成）。执行结束或中断后清空。"};
        } else {
            hudInfo = {name:"冷兵器连携", polarity:"benefit", stacks:count, icon:"buff_combo_blade",
                description:"刀威力 +" + (count * 2) + "%（" + count + " 层，每层 2%，上限 20 层）。连续不同招式越多叠层越快，单次最多 +4；同招不加层，合法计层出招均续时 20 秒。"};
        }
    }

    /** 到期的 PENDING_DEACTIVATE 也已失效，不允许因仍能按 ID 查到而续活旧历史。 */
    public static function getCurrent(unit:Object):BladeCombo {
        var manager:BuffManager = unit.buffManager;
        if (!manager) return null;
        var current:BladeCombo = BladeCombo(manager.getBuffById(ID));
        if (current && current.consumed && manager.canCommitImmediately()) {
            manager.update(0);
            current = BladeCombo(manager.getBuffById(ID));
        }
        if (!current || current.consumed || current.isDestroyed() || current.getCurrentState() != 1) return null;
        if (!current.detonated && !(current.comboTimer.getRemaining() > 0)) return null;
        return current;
    }

    /** 火凤虚拟刀只投影本 Buff 已提交的 Pod 权威值，不复制叠层/爆发公式。 */
    public static function virtualPowerMultiplier(unit:Object):Number {
        var current:BladeCombo = getCurrent(unit);
        return current ? PodBuff(current.getChildBuff(0)).getValue() : 1;
    }

    // ==================== 冷兵器搓招叠层：初始层数与层级特性 ====================

    /** 冷兵器/刀剑攻击被动等级（未配置按 0 处理，旧存档与测试夹具保持首层 1）。 */
    public static function bladeLevel(unit:Object):Number {
        if (!unit) return 0;
        var passive:Object = unit.被动技能;
        if (!passive) return 0;
        var skill:Object = passive["刀剑攻击"];
        if (!skill) return 0;
        var lv:Number = Number(skill.等级);
        return isFinite(lv) ? lv : 0;
    }

    /** 首次搓招初始层数：刀剑攻击 ≥5/10/15/20 级对应 2/3/4/5 层。 */
    private static function initialStacks(unit:Object):Number {
        var lv:Number = bladeLevel(unit);
        if (lv >= 20) return 5;
        if (lv >= 15) return 4;
        if (lv >= 10) return 3;
        if (lv >= 5) return 2;
        return 1;
    }

    /**
     * 当前生效的连携层级（0/10/15/20）。
     * 层数达到 10/15/20 的同时，冷兵器攻击被动等级也必须达到对应门槛，否则不适用新增特性。
     */
    public static function effectiveTier(unit:Object):Number {
        var current:BladeCombo = getCurrent(unit);
        if (!current || current.isDetonated()) return 0;
        var stacks:Number = current.count;
        var lv:Number = bladeLevel(unit);
        if (stacks >= 20 && lv >= 20) return 20;
        if (stacks >= 15 && lv >= 15) return 15;
        if (stacks >= 10 && lv >= 10) return 10;
        return 0;
    }

    /** 层级对应的额外次数：10/15/20 层 → 1/2/3，其余 0。 */
    public static function tierBonus(unit:Object):Number {
        var tier:Number = effectiveTier(unit);
        if (tier >= 20) return 3;
        if (tier >= 15) return 2;
        if (tier >= 10) return 1;
        return 0;
    }

    public static function isMaxTier(unit:Object):Boolean {
        return effectiveTier(unit) >= 20;
    }

    /** 十六夜月华等复读招式上限：原上限 + 10/15/20 层对应 1/2/3 次。 */
    public static function repeatLimit(unit:Object, base:Number):Number {
        var n:Number = Number(base);
        if (!(n > 0)) n = 1;
        return n + tierBonus(unit);
    }

    private static function createDamageReductionBuff(paused:Boolean):MetaBuff {
        var pod:PodBuff = new PodBuff("damageTakenMultiplier", BuffCalculationType.MULT_NEGATIVE,
                                      1 - DAMAGE_REDUCTION_RATE);
        var timer:TimeLimitComponent = new TimeLimitComponent(DAMAGE_REDUCTION_EXT_FRAMES);
        if (paused) timer.pause();
        var buff:MetaBuff = new MetaBuff([pod], [timer], 0);
        buff.hudInfo = {name:"冷兵器连携·减伤", description:"见切族/贯穿突刺族满层连携：受到伤害降低90%；技能结束后额外延续2秒。", polarity:"benefit", stacks:0, icon:"buff_def_superarmor"};
        return buff;
    }

    /** 20 层见切/贯穿起手：挂出 90% 减伤 Buff，容器播放期间保持激活但不计时。 */
    private static function startDamageReductionBuff(unit:Object):Void {
        unit.__连携减伤待续 = true;
        var manager:BuffManager = unit.buffManager;
        if (manager) manager.addBuffImmediate(createDamageReductionBuff(true), DAMAGE_REDUCTION_BUFF_ID);
    }

    /** 容器正常结束：减伤 Buff 续接 2 秒并恢复倒计时。 */
    private static function resumeDamageReductionBuff(unit:Object):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager) return;
        var current:MetaBuff = MetaBuff(manager.getBuffById(DAMAGE_REDUCTION_BUFF_ID));
        var timer:TimeLimitComponent = current ? current.getPrimaryTimer() : null;
        if (timer) {
            timer.setRemaining(DAMAGE_REDUCTION_EXT_FRAMES);
            timer.resume();
        } else {
            manager.addBuffImmediate(createDamageReductionBuff(false), DAMAGE_REDUCTION_BUFF_ID);
        }
    }

    /** 容器正常结束时，把 20 层 90% 减伤 Buff 额外延续 2 秒。 */
    public static function onContainerEnd(unit:Object):Void {
        if (!unit) return;
        if (unit.__连携减伤待续 === true) {
            unit.__连携减伤待续 = false;
            resumeDamageReductionBuff(unit);
        }
    }

    private static var SKILL_GROUPS:Object = {
        次元斩:"次元", 追地祀:"次元",
        粉碎切割:"粉碎", 双旋轮切:"粉碎", 狂乱龙卷:"粉碎", 疾空旋风破:"粉碎",
        百万突刺:"百万", 百裂刺:"百万", 迷踪连刺:"百万", 回旋刃:"百万",
        剑气释放:"剑气", 双剑气:"剑气", 飞沙走石:"剑气", 疾影剑气:"剑气",
        十六夜月华:"月华", 日曜三段突:"月华", 千山破晓钟:"月华", 双龙连斩:"月华", 迅捷连斩:"月华",
        猎影十字:"猎影", 空坠强袭:"猎影", 交叉斩:"猎影", 疾影十字:"猎影",
        月光斩:"月光", 全垒打:"月光", 无双击:"月光", 外斩劈裂:"月光", 疾影上挑:"月光",
        幻影剑舞:"剑舞", 狂暴切割:"剑舞", 疾影剑舞:"剑舞",
        见切:"见切", 见切后撤:"见切", 微风拂柳:"见切", 重架:"见切", 疾影后撤:"见切", 交叠:"见切",
        贯穿突刺:"贯穿", 飞跃砸击:"贯穿", 疾影突进:"贯穿"
    };

    public static function skillGroup(skill:String):String {
        if (!skill) return "";
        var g = SKILL_GROUPS[skill];
        return typeof g == "string" ? String(g) : "";
    }

    /**
     * 次元斩/追地祀额外目标伤害倍率：
     * 10/15/20 层（额外 1/2/3 个目标）每个额外目标分别减少 80%/60%/40%，
     * 即保留原伤害的 20%/40%/60%；主目标不受影响。
     */
    public static function extraTargetDamageMultiplier(tier:Number):Number {
        if (tier >= 20) return 0.6;
        if (tier >= 15) return 0.4;
        if (tier >= 10) return 0.2;
        return 1;
    }

    /**
     * 技能起手蓝耗。
     *  - 20 层满层额外蓝耗（追地祀/粉碎/百万/剑气/月华/猎影/月光/见切）：0.5% 最大 MP，单次上限 200。
     *  - 空坠强袭 20 层：额外蓝耗提高至 5% 最大 MP，且不受单次 200 上限限制。
     *  - 幻影剑舞族：按 10/15/20 层额外消耗 0.5%/1%/1.5% 最大 MP（基础 5% 仍由容器首帧扣除）。
     * MP 不足时返回 false，由路由取消本次技能。
     */
    public static function prepareSkillCost(unit:Object, actionName:String):Boolean {
        if (!unit) return true;
        var tier:Number = effectiveTier(unit);
        if (!(tier >= 10)) return true;
        var grp:String = skillGroup(actionName);
        var maxMp:Number = Number(unit.mp满血值);
        if (!isFinite(maxMp) || maxMp <= 0) return true;
        var cost:Number = 0;
        if (grp == "剑舞") {
            var ratio:Number = tier >= 20 ? 0.015 : (tier >= 15 ? 0.01 : 0.005);
            cost = maxMp * ratio;
        } else if (tier >= 20 && hasExtraSkillCost(grp, actionName)) {
            if (actionName == "空坠强袭") {
                cost = maxMp * 0.05;
            } else {
                cost = Math.min(maxMp * 0.005, 200);
            }
        }
        if (!(cost > 0)) return true;
        var mp:Number = Number(unit.mp);
        if (!isFinite(mp)) mp = 0;
        if (mp < cost) {
            if (typeof _root.发布消息 == "function") _root.发布消息("蓝量不足");
            return false;
        }
        unit.mp = mp - cost;
        return true;
    }

    /** 20 层需要额外蓝耗的搓招族（幻影剑舞另算）。 */
    private static function hasExtraSkillCost(grp:String, actionName:String):Boolean {
        if (grp == "次元") return actionName == "追地祀";
        return grp == "粉碎" || grp == "百万" || grp == "剑气" || grp == "月华"
            || grp == "猎影" || grp == "月光" || grp == "见切";
    }

    private static function retreatFrames(skill:String):Number {
        if (skill == "微风拂柳" || skill == "重架" || skill == "交叠") return 19;
        return 13;
    }

    /** 容器挂载后、首帧执行前调用：见切后撤减伤与 20 层 90% 减伤，贯穿突刺 20 层 90% 减伤。 */
    public static function onWeaponSkillStart(unit:Object, actionName:String):Void {
        if (!unit) return;
        var tier:Number = effectiveTier(unit);
        if (!(tier >= 10)) return;
        var grp:String = skillGroup(actionName);
        if (tier >= 20) {
            if (grp == "粉碎" || grp == "月光") refreshShield(unit);
            if (grp == "百万" || grp == "月光") clearBulletsAround(unit);
        }
        if (grp == "见切") {
            if (tier >= 20) {
                if (typeof _root.技能函数.移除霸体减伤 == "function") _root.技能函数.移除霸体减伤(unit, "连携见切");
                startDamageReductionBuff(unit);
            } else {
                if (typeof _root.技能函数.移除霸体减伤 == "function") _root.技能函数.移除霸体减伤(unit, "连携见切");
                if (typeof _root.技能函数.霸体减伤 == "function") {
                    _root.技能函数.霸体减伤(unit, tier >= 15 ? 60 : 50, retreatFrames(actionName), "连携见切");
                }
            }
        } else if (grp == "贯穿" && tier >= 20) {
            startDamageReductionBuff(unit);
        }
    }

    // ==================== 技能弹体强化（中央拦截） ====================

    private static function copyShot(Obj:Object):Object {
        var out:Object = {};
        for (var k:String in Obj) {
            out[k] = Obj[k];
        }
        return out;
    }

    private static function setImpact(Obj:Object):Void {
        Obj.伤害类型 = "魔法";
        Obj.魔法伤害属性 = "冲";
    }

    private static function addCrumble(Obj:Object, delta:Number):Void {
        var cur:Number = Number(Obj.血量上限击溃);
        if (!isFinite(cur) || cur < 0) cur = 0;
        Obj.血量上限击溃 = cur + delta;
    }

    private static function targetsOf(unit:Object):Array {
        var out:Array = [];
        if (!unit) return out;
        var list:Array = unit.索敌目标列表;
        if (list != null && list.length > 0) {
            for (var i:Number = 0; i < list.length; i++) {
                var item:Object = list[i];
                var e:Object = item != null && item.敌人 != undefined ? item.敌人 : item;
                if (e != null && e.hp > 0) out.push(e);
            }
        }
        if (out.length == 0) {
            var timer:Object = _root.帧计时器;
            if (timer != undefined && timer != null && typeof timer.获取敌人缓存 == "function") {
                var raw:Array = timer.获取敌人缓存(unit, 30);
                if (raw != null) {
                    for (var j:Number = 0; j < raw.length; j++) {
                        var c:Object = raw[j];
                        if (c != null && c.hp > 0) out.push(c);
                    }
                }
            }
        }
        return out;
    }

    private static function primaryTargetOf(unit:Object):Object {
        var man:Object = unit ? unit.man : null;
        if (man != null && man.追踪目标 != undefined && man.追踪目标 != null) return man.追踪目标;
        if (unit != null && unit.索敌目标列表 != null && unit.索敌目标列表.length > 0) {
            var item:Object = unit.索敌目标列表[0];
            if (item != null) return item.敌人 != undefined ? item.敌人 : item;
        }
        if (unit != null && unit.攻击目标 != undefined && _root.gameworld != null) {
            return _root.gameworld[unit.攻击目标];
        }
        return undefined;
    }

    /**
     * 剑气释放额外剑气的扇形扩散角度：负值偏前上、正值偏前下，与原剑气 0° 不重叠；
     * 1/2/3 道按 ±15°、±30° 交替展开，单道时逐次在上下之间轮换。
     */
    public static function swordQiSpreadOffsets(unit:Object, count:Number):Array {
        var out:Array = [];
        if (!(count > 0)) return out;
        var startSign:Number = -1;
        var man:Object = unit != null ? unit.man : null;
        if (man != null) {
            if (Number(man.__连携剑气扩散侧) == 1) startSign = 1;
            man.__连携剑气扩散侧 = -startSign;
        }
        for (var i:Number = 0; i < count; i++) {
            var pair:Number = Math.floor(i / 2) + 1;
            var side:Number = (i % 2 == 0) ? startSign : -startSign;
            out.push(side * pair * SWORD_QI_SPREAD_STEP);
        }
        return out;
    }

    private static function spawnClone(Obj:Object, speed:Number, angleOffset:Number):Void {
        var clone:Object = copyShot(Obj);
        clone.__连携生成 = true;
        if (speed > 0) clone.子弹速度 = speed;
        if (isFinite(angleOffset)) {
            var baseOffset:Number = Number(clone.角度偏移);
            if (!isFinite(baseOffset)) baseOffset = 0;
            clone.角度偏移 = baseOffset + angleOffset;
        }
        _root.子弹区域shoot传递(clone);
    }

    /**
     * 剑气发射高度：优先复用当次攻击子弹的手臂/刀口高度；无来源时回退到玩家手臂高度。
     */
    public static function swordQiOriginY(unit:Object, source:Object):Number {
        if (source != null) {
            var sourceY:Number = Number(source.shootY);
            if (isFinite(sourceY)) return sourceY;
        }
        var base:Number = Number(unit != null ? unit._y : 0);
        if (!isFinite(base)) base = 0;
        var height:Number = Number(unit != null ? unit.身高 : NaN);
        var offset:Number = 60;
        if (isFinite(height) && height > 0) offset = 60 * height / 175;
        return base - offset;
    }

    private static function spawnExtraTargetBullets(Obj:Object, shooter:MovieClip, skill:String, count:Number, powerMultiplier:Number):Void {
        if (!(count > 0)) return;
        var powerRatio:Number = Number(powerMultiplier);
        if (!(powerRatio > 0) || isNaN(powerRatio)) powerRatio = 1;
        var primary:Object = primaryTargetOf(shooter);
        var candidates:Array = targetsOf(shooter);
        var spawned:Number = 0;
        var world:Object = _root.gameworld;
        for (var i:Number = 0; i < candidates.length && spawned < count; i++) {
            var t:Object = candidates[i];
            if (t == null || t === shooter || t === primary) continue;
            if (!(t.hp > 0)) continue;
            if (world != null && t._parent !== world) continue;
            var clone:Object = copyShot(Obj);
            clone.__连携生成 = true;
            clone.子弹威力 = Number(clone.子弹威力) * powerRatio;
            clone.shootX = t._x;
            clone.shootY = t._y;
            clone.shootZ = t.Z轴坐标;
            clone.区域定位area = undefined;
            if (skill == "空坠强袭") {
                clone.子弹种类 = "强烈地爆";
                clone.霰弹值 = 1;
                clone.子弹速度 = 0;
            }
            _root.子弹区域shoot传递(clone);
            spawned++;
        }
    }

    private static function swordQiPower(unit:Object):Number {
        var unarmed:Number = Number(unit.空手攻击力);
        if (!isFinite(unarmed)) unarmed = 0;
        var blade:Number = 0;
        if (unit.刀属性 != undefined && unit.刀属性 != null) {
            blade = Number(unit.刀属性.power);
            if (!isFinite(blade)) blade = 0;
        }
        var force:Number = Number(unit.内力);
        if (!isFinite(force)) force = 0;
        var power:Number = unarmed / 5 + blade + force;
        if (unit.mp攻击加成) {
            var bonus:Number = Number(unit.mp攻击加成);
            if (isFinite(bonus)) power += bonus;
        }
        var lv:Number = bladeLevel(unit);
        if (lv > 0) power += blade * lv / 13;
        return power;
    }

    /** 飞沙走石同款弹种：普通可见飞行弹，使用素材自带 area 与速度 5。 */
    private static function convertToSandBullet(Obj:Object):Void {
        Obj.子弹种类 = "飞沙走石";
        Obj.子弹速度 = 5;
        Obj.Z轴攻击范围 = 30;
        Obj.击倒率 = 1;
        Obj.水平击退速度 = 15;
        Obj.击中后子弹的效果 = "斩打命中特效";
        // 原近战子弹的碰撞区域属于容器内代理，转为飞沙走石自己的素材区域。
        delete Obj.区域定位area;
        delete Obj.子弹区域area;
        Obj.不硬直 = false;
    }

    /**
     * 见切长/重武器变种的反击砸地命中：
     * 重架命中帧带血量上限击溃=1；微风拂柳未设该字段，需按容器进入追击斩（第19帧起）判定，
     * 排除第1帧后撤/招架用的弱判定子弹。
     */
    private static function isJianqieSandSlam(skill:String, Obj:Object, shooter:Object):Boolean {
        if (skill != "重架" && skill != "微风拂柳") return false;
        var v:Number = Number(Obj.血量上限击溃);
        if (isFinite(v) && v > 0) return true;
        var man:Object = shooter != null ? shooter.man : null;
        var f:Number = Number(man != null ? man._currentframe : NaN);
        return skill == "微风拂柳" && isFinite(f) && f >= 19;
    }

    /** 回旋刃砸地中心帧：血量上限击溃=1（其它挥刃/边缘帧分别为 0.2/0.5）。 */
    private static function isHuixuanrenSandSlam(skill:String, Obj:Object):Boolean {
        if (skill != "回旋刃") return false;
        var v:Number = Number(Obj.血量上限击溃);
        return isFinite(v) && Math.abs(v - 1) < 0.000001;
    }

    /** 生成一枚飞沙走石同款子弹（保留原终结追击的伤害倍率），沿发射者朝向飞行。 */
    private static function spawnSandSlam(unit:Object, power:Number, source:Object):Void {
        if (!(power > 0) || isNaN(power)) return;
        var sx:Number = Number(source != null ? source.shootX : NaN);
        if (!isFinite(sx)) sx = Number(unit._x) + (unit.方向 == "右" ? 60 : -60);
        var sy:Number = Number(source != null ? source.shootY : NaN);
        if (!isFinite(sy)) sy = swordQiOriginY(unit, null);
        var sz:Number = Number(source != null ? source.shootZ : NaN);
        if (!isFinite(sz)) sz = Number(unit.Z轴坐标);
        var props:Object = {
            声音:"", 霰弹值:1, 子弹散射度:0, 发射效果:"",
            子弹种类:"飞沙走石",
            子弹威力: power,
            子弹速度: 5,
            Z轴攻击范围: 30,
            击中地图效果:"火花",
            发射者: unit._name,
            shootX: sx,
            shootY: sy,
            shootZ: sz,
            击倒率: 1,
            击中后子弹的效果:"斩打命中特效",
            水平击退速度: 15,
            垂直击退速度: undefined,
            命中率: undefined,
            固伤: undefined,
            百分比伤害: undefined,
            血量上限击溃: undefined,
            防御粉碎: undefined,
            区域定位area: undefined,
            吸血: undefined,
            毒: undefined,
            最小霰弹值: undefined,
            不硬直: false,
            伤害类型: undefined,
            魔法伤害属性: undefined,
            速度X: undefined,
            速度Y: undefined,
            ZY比例: undefined,
            斩杀: undefined,
            暴击: undefined,
            水平击退反向: undefined,
            角度偏移: undefined,
            __连携生成: true
        };
        _root.子弹区域shoot传递(props);
    }

    private static function buildSwordQi(unit:Object, power:Number, tracking:Boolean, impact:Boolean, originY:Number, vertical:Boolean, visualStyle:String, angleOffset:Number):Object {
        var bulletKind:String;
        if (tracking) {
            bulletKind = vertical ? "连携追踪剑气竖" : "连携追踪剑气";
        } else {
            bulletKind = vertical ? "剑气波竖" : "剑气波";
        }
        var props:Object = {
            声音:"", 霰弹值:1, 子弹散射度:0, 发射效果:"",
            子弹种类: bulletKind,
            子弹威力: power,
            子弹速度: SWORD_QI_SPEED,
            Z轴攻击范围: 30,
            击中地图效果:"",
            发射者: unit._name,
            shootX: Number(unit._x) + (unit.方向 == "右" ? 60 : -60),
            shootY: originY,
            shootZ: Number(unit.Z轴坐标),
            击倒率: 50,
            击中后子弹的效果:"斩打命中特效",
            水平击退速度: 13,
            垂直击退速度: undefined,
            命中率: undefined,
            固伤: undefined,
            百分比伤害: undefined,
            血量上限击溃: undefined,
            防御粉碎: undefined,
            区域定位area: undefined,
            吸血: undefined,
            毒: undefined,
            最小霰弹值: undefined,
            不硬直: false,
            伤害类型: impact ? "魔法" : undefined,
            魔法伤害属性: impact ? "冲" : undefined,
            速度X: undefined,
            速度Y: undefined,
            ZY比例: undefined,
            斩杀: undefined,
            暴击: undefined,
            水平击退反向: undefined,
            角度偏移: angleOffset,
            剑气滤镜: visualStyle,
            __连携生成: true
        };
        return props;
    }

    private static function spawnSwordQi(unit:Object, count:Number, tracking:Boolean, impact:Boolean, originY:Number, vertical:Boolean, randomVertical:Boolean, visualStyle:String, angleOffset:Number):Void {
        if (!(count > 0)) return;
        var power:Number = swordQiPower(unit);
        if (!(power > 0) || isNaN(power)) return;
        for (var i:Number = 0; i < count; i++) {
            var useVertical:Boolean = vertical;
            if (randomVertical) useVertical = Math.random() < 0.5;
            _root.子弹区域shoot传递(buildSwordQi(unit, power, tracking, impact, originY, useVertical, visualStyle, angleOffset));
        }
    }

    private static function spawnFinalSword(unit:Object, power:Number, originY:Number):Void {
        if (!(power > 0) || isNaN(power)) return;
        // 无锁定目标时同样发射：追踪剑气会保持初始朝向向前飞行。
        var props:Object = buildSwordQi(unit, power, true, false, originY, false, "", 0);
        props.击倒率 = 10;
        _root.子弹区域shoot传递(props);
    }

    private static function refreshShield(unit:Object):Void {
        if (typeof _root.技能函数.迅驰腿护盾释放 != "function") return;
        var stage:Number = 1;
        if (unit.man != undefined && unit.man != null) {
            var cf:Number = Number(unit.man._currentframe);
            if (isFinite(cf) && cf > 0) stage = Math.ceil(cf / 7);
        }
        if (!(stage >= 1)) stage = 1;
        if (stage > 5) stage = 5;
        _root.技能函数.迅驰腿护盾释放(unit, stage);
    }

    /** 与火舞旋风同款聚怪：横向 <500 / 纵深 <200 的敌人按 1/3 距离强制拉近。 */
    private static function gatherEnemies(unit:Object, stepX:Number, stepY:Number):Void {
        var timer:Object = _root.帧计时器;
        if (timer == undefined || timer == null || typeof timer.获取敌人缓存 != "function") return;
        var list:Array = timer.获取敌人缓存(unit, 5);
        if (list == null) return;
        var ux:Number = Number(unit._x);
        var uy:Number = Number(unit._y);
        if (!isFinite(ux) || !isFinite(uy)) return;
        for (var i:Number = 0; i < list.length; i++) {
            var target:Object = list[i];
            if (target == null || !(target.hp > 0)) continue;
            if (typeof target.强制移动 != "function") continue;
            var dx:Number = ux - target._x;
            var dy:Number = uy - target._y;
            var ax:Number = Math.abs(dx);
            var ay:Number = Math.abs(dy);
            if (!(ax < 500 && ay < 200)) continue;
            var dirX:String = dx < 0 ? "左" : "右";
            var dirY:String = dy < 0 ? "上" : "下";
            var mx:Number = ax / 3;
            if (mx < stepX) mx = stepX;
            if (mx > ax) mx = ax;
            var my:Number = ay / 3;
            if (my < stepY) my = stepY;
            if (my > ay) my = ay;
            target.强制移动(dirX, mx);
            target.强制移动(dirY, my);
        }
    }

    private static function clearBulletsAround(unit:Object):Void {
        if (typeof _root.消除子弹 != "function" || !unit || typeof unit.getRect != "function") return;
        var p:Object = {
            shooter: unit._name,
            shootZ: Number(unit.Z轴坐标),
            消弹敌我属性: unit.是否为敌人,
            消弹方向: unit.方向 == "右" ? "左" : "右",
            Z轴攻击范围: 40,
            区域定位area: unit,
            强力: true
        };
        _root.消除子弹(p);
    }

    /**
     * 子弹区域shoot传递中央入口：只处理玩家冷兵器攻击容器内、由相关搓招技能发出的攻击弹。
     * 生成的额外弹/剑气均带 __连携生成 标记，不递归叠加。
     */
    public static function beforeShoot(Obj:Object, shooter:MovieClip):Object {
        if (!Obj || !shooter || Obj.__连携生成 === true) return Obj;
        if (String(shooter._name) != String(_root.控制目标)) return Obj;
        var st:String = String(shooter.状态);
        if (st != "兵器攻击容器" && st != "兵器攻击") return Obj;
        var rawSkill:Object = shooter.兵器攻击名;
        var skill:String = rawSkill == undefined || rawSkill == null ? "" : String(rawSkill);
        var grp:String = skillGroup(skill);
        if (grp == "") return Obj;
        // 见切/贯穿等：仅真实攻击/反击帧提交一次层数；后撤/闪避与纯位移阶段不计。
        // 注意放在层级早退之前：普通层数下也应正常叠层。
        if (ComboEligibility.attackPhaseOnly(skill) && ComboExecution.isAttackPhaseShot(skill, shooter)) {
            ComboExecution.recordFollowup(shooter, skill);
        }
        // 见切长武器（微风拂柳）与重武器（重架）变种的反击砸地：改为飞沙走石同款子弹。
        // 放在层数门槛之前，10/15/20 层的伤害倍率与斩杀仍由后续连携分支继续叠加。
        if (grp == "见切" && isJianqieSandSlam(skill, Obj, shooter)) {
            convertToSandBullet(Obj);
        }
        var tier:Number = effectiveTier(shooter);
        if (!(tier >= 10)) return Obj;
        var atMax:Boolean = tier >= 20;
        var bonus:Number = atMax ? 3 : (tier >= 15 ? 2 : 1);
        var power:Number = Number(Obj.子弹威力);
        var originY:Number = swordQiOriginY(shooter, Obj);

        // 见切：反击伤害 +100%/200%/300%，20 层额外 5% 斩杀
        if (grp == "见切") {
            if (!isNaN(power)) Obj.子弹威力 = power * (atMax ? 4 : (tier >= 15 ? 3 : 2));
            if (atMax) {
                var exec:Number = Number(Obj.斩杀);
                if (!isFinite(exec) || exec < 0) exec = 0;
                Obj.斩杀 = exec + 5;
            }
        }

        // 20 层满层特性
        if (atMax) {
            if (grp == "剑气") {
                // 飞沙走石保留原本的攻击子弹；只有额外追加的剑气在 20 层附带追踪并转为冲击伤害。
                if (skill != "飞沙走石") {
                    Obj.子弹种类 = "连携追踪剑气";
                    Obj.子弹速度 = SWORD_QI_SPEED;
                    setImpact(Obj);
                }
            } else if (grp == "猎影") {
                setImpact(Obj);
            } else if (grp == "百万") {
                var sandSlam:Boolean = isHuixuanrenSandSlam(skill, Obj);
                var finalHit:Boolean = (Number(Obj.击倒率) === 1) || sandSlam;
                Obj.击倒率 = 0;
                addCrumble(Obj, 0.01);
                clearBulletsAround(shooter);
                if (finalHit && shooter.man != undefined && shooter.man != null
                        && shooter.man.__连携终结剑气已放 !== true) {
                    shooter.man.__连携终结剑气已放 = true;
                    if (sandSlam) {
                        // 回旋刃最后砸地：原终结追击的额外剑气改为飞沙走石同款子弹，伤害仍为 500%。
                        spawnSandSlam(shooter, power * 5, Obj);
                    } else {
                        spawnFinalSword(shooter, power * 5, originY);
                    }
                }
            } else if (grp == "粉碎") {
                refreshShield(shooter);
                gatherEnemies(shooter, 100, 70);
            } else if (grp == "月光") {
                clearBulletsAround(shooter);
                refreshShield(shooter);
            }
        }

        // 次元/追地：额外锁定目标；追地祀附带 0.05% 击溃
        // 追加限制：额外目标按层级降低伤害（10/15/20层 → 减伤80%/60%/40%）
        if (grp == "次元") {
            if (skill == "追地祀") addCrumble(Obj, 0.05);
            spawnExtraTargetBullets(Obj, shooter, skill, bonus, extraTargetDamageMultiplier(tier));
        } else if (grp == "猎影") {
            // 空坠强袭保持 5 发本体弹 + 额外目标转换强烈地爆的现特性，
            // 但额外目标副本套用与次元斩同款的层级衰减：10/15/20层 → 20%/40%/60%。
            // 其余猎影变体维持原 100% 额外目标倍率。
            var extraTargetMultiplier:Number = skill == "空坠强袭"
                ? extraTargetDamageMultiplier(tier) : 1;
            spawnExtraTargetBullets(Obj, shooter, skill, bonus, extraTargetMultiplier);
        }

        // 每段额外剑气
        if (grp == "月华") {
            spawnSwordQi(shooter, 1, atMax, false, originY,
                skill == "日曜三段突" || skill == "千山破晓钟", false, "", 0);
        } else if (grp == "剑舞") {
            // 幻影剑舞族：在横向剑气与竖向剑气之间随机，套用猎影十字同款深蓝白滤镜。
            spawnSwordQi(shooter, bonus, atMax, atMax, originY, true, true, "猎影蓝白", 0);
        }

        // 每次技能额外攻击段/额外剑气（每个容器仅补一次，避免重复乘算）
        if (grp == "剑气" || grp == "粉碎" || grp == "百万" || grp == "月光" || grp == "贯穿") {
            if (shooter.man != undefined && shooter.man != null && shooter.man.__连携额外段已发 !== true) {
                shooter.man.__连携额外段已发 = true;
                if (grp == "剑气" && skill == "飞沙走石") {
                    // 飞沙走石保留原始飞沙走石子弹，额外追加 1/2/3 道剑气；
                    // 20 层追加剑气附带追踪并转为冲击伤害，发射高度取玩家手臂高度；
                    // 额外剑气按前上/前下均匀扇形展开，不与原剑气轨迹重叠。
                    var sandAngles:Array = swordQiSpreadOffsets(shooter, bonus);
                    for (var j:Number = 0; j < sandAngles.length; j++) {
                        spawnSwordQi(shooter, 1, atMax, atMax, swordQiOriginY(shooter, null), true, false, "", sandAngles[j]);
                    }
                } else {
                    var cloneSpeed:Number = grp == "剑气" ? SWORD_QI_SPEED : 0;
                    var spreadAngles:Array = grp == "剑气" ? swordQiSpreadOffsets(shooter, bonus) : [];
                    for (var i:Number = 0; i < bonus; i++) {
                        spawnClone(Obj, cloneSpeed, grp == "剑气" ? spreadAngles[i] : 0);
                    }
                }
            }
        }
        return Obj;
    }

    /** 资格由入口提交；此方法每次调用代表一次已经成功的计层动作。 */
    public static function record(unit:Object, skill:String):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !skill || !manager.canCommitImmediately()) return;
        var old:BladeCombo = getCurrent(unit);
        if (old && old.detonated) return;
        var suffix:Number = 1;
        var stacks:Number = initialStacks(unit);
        if (old) {
            // 最近四招标量槽；最多四次名称比较，不为历史分配 Array/Map。
            var gap:Number = skill == old.first ? 1 : skill == old.second ? 2 : skill == old.third ? 3 : skill == old.fourth ? 4 : 5;
            suffix = old.streak + 1;
            if (suffix > gap) suffix = gap;
            if (suffix > 5) suffix = 5;
            stacks = old.count + suffix - 1;
            if (stacks > MAX_STACKS) stacks = MAX_STACKS;
        }
        var next:BladeCombo = old && old.count == stacks ? old : new BladeCombo(stacks, RATE, false);
        if (old) {
            // 逆序写入保证 next === old（同招或满层）时也保留正确历史。
            next.fourth = old.third;
            next.third = old.second;
            next.second = old.first;
        }
        next.first = skill;
        next.streak = suffix;
        if (next !== old) manager.addBuffImmediate(next, ID);
        else next.comboTimer.setRemaining(DURATION);
    }

    /** 只在执行提交边界调用；原位切换使 attach 失败可恢复同一正常实例。 */
    public static function beginDetonation(unit:Object):BladeCombo {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !manager.canCommitImmediately()) return null;
        var current:BladeCombo = getCurrent(unit);
        if (!current || current.detonated || !(current.count > 0)) return null;
        current.detonated = true;
        current.comboTimer.pause();
        if (!current.setRate(manager, DETONATE_RATE)) {
            current.detonated = false;
            current.comboTimer.resume();
            return null;
        }
        if (manager.getBuffById(ID) !== current || current.consumed || current.isDestroyed()) return null;
        current.refreshHud();
        return current;
    }

    /** 同一 Meta 的模板与注入 Pod 同步，保留现役 BuffManager 的乘区聚合/路径回绑。 */
    private function setRate(manager:BuffManager, rate:Number):Boolean {
        if (injectedPodId == null) {
            var ids:Array = manager.getInjectedPodIds(getId());
            if (ids.length != 1) return false;
            injectedPodId = ids[0];
        }
        if (manager.getBuffById(injectedPodId) == null) return false;
        var value:Number = 1 + count * rate;
        PodBuff(getChildBuff(0)).setValue(value);
        return manager.setPodBuffValue(injectedPodId, value);
    }

    /** 仅撤销尚未提交的同一次执行；不重置层数、四槽历史或常态剩余时间。 */
    public static function rollbackDetonation(unit:Object, expected:BladeCombo):Boolean {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !manager.canCommitImmediately() || !expected || expected.consumed
            || expected.isDestroyed() || !expected.detonated || manager.getBuffById(ID) !== expected) return false;
        expected.detonated = false;
        expected.comboTimer.resume();
        if (!expected.setRate(manager, RATE)) return false;
        if (manager.getBuffById(ID) !== expected || expected.consumed || expected.isDestroyed()) return false;
        expected.refreshHud();
        return true;
    }

    /** 迟到旧回调只可消费捕获的实例，不能按 ID 清掉新一轮叠层。 */
    public static function finish(unit:Object, expected:BladeCombo):Boolean {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !expected || expected.consumed || manager.getBuffById(ID) !== expected) return false;
        expected.consumed = true;
        return manager.removeBuffIfCurrent(ID, expected);
    }

    public static function clear(unit:Object):Void {
        var manager:BuffManager = unit.buffManager;
        if (manager) finish(unit, BladeCombo(manager.getBuffById(ID)));
    }
}
